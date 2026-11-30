import { openFileFilters } from './file-filter-flow';
import { chooseImport, importRoleField, openImportOptions } from './import-flow';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect } from 'react';
import {
  JOB_ERROR_MESSAGES,
  type FileRecord,
  type Generation,
  type JobSummary,
  type PausedProvider,
} from '@assetforge/contracts';
import { expect, it, vi } from 'vitest';
import { call } from '../../src/renderer/src/api';
import { AppShell, type Section } from '../../src/renderer/src/components/AppShell';
import {
  JobsAppShell,
  leaveTo,
  WorkspaceShell,
  type LeaveTarget,
} from '../../src/renderer/src/components/WorkspaceShell';
import type { View } from '../../src/renderer/src/nav';
import { JOB_POLL_MS, JobsProvider, sameSummary } from '../../src/renderer/src/jobs-context';
import { ProviderSettingsProvider } from '../../src/renderer/src/provider-context';
import {
  deferred,
  fakeCaptions,
  fakeError,
  fakePrompts,
  installFakeApi,
  promptDetail,
  type FakeHandlers,
} from './fake-api';
import { assetSummary, fileRecord, nextId, pageOf, tagOf, trashedRecord } from './fixtures';
import { renameHandlers, renameThroughDialog } from './rename-flow';
import { readySiteCrawl } from './site-crawl-fixtures';

function shell(
  props: {
    section?: Section | null;
    busy?: boolean;
    trashCount?: number | null;
    onNavigate?(s: Section): void;
    onClose?(): void;
  },
  child = <p>content</p>,
) {
  return (
    <AppShell
      workspaceName="Studio"
      rootPath="D:/work/studio"
      section={props.section === undefined ? 'assets' : props.section}
      busy={props.busy ?? false}
      activeJobs={0}
      trashCount={props.trashCount}
      onNavigate={props.onNavigate ?? (() => {})}
      onClose={props.onClose ?? (() => {})}
    >
      {child}
    </AppShell>
  );
}

it('keeps the workspace return action in the sidebar and its context in a tooltip without a top header', async () => {
  const user = userEvent.setup();
  const onClose = vi.fn();
  render(shell({ onClose }));
  expect(screen.queryByRole('banner')).toBeNull();
  const close = within(screen.getByRole('complementary')).getByRole('button', { name: /Workspaces/ });
  expect(close.getAttribute('title')).toBe('Studio\nD:/work/studio');
  await user.click(close);
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('the active section is marked and nav is disabled while busy', async () => {
  const user = userEvent.setup();
  const onNavigate = vi.fn();
  const onClose = vi.fn();
  const { rerender } = render(shell({ section: 'projects', onNavigate, onClose }));
  expect(screen.getByRole('link', { name: /Projects/ }).getAttribute('aria-current')).toBe('page');
  expect(screen.getByRole('link', { name: /Assets/ }).getAttribute('aria-current')).toBeNull();
  await user.click(screen.getByRole('link', { name: /Inbox/ }));
  expect(onNavigate).toHaveBeenCalledWith('inbox');

  onNavigate.mockClear();
  rerender(shell({ section: 'projects', busy: true, onNavigate, onClose }));
  const assets = screen.getByRole('link', { name: /Assets/ });
  expect(assets.getAttribute('aria-disabled')).toBe('true');
  expect(assets.getAttribute('title')).toBe('Import in progress');
  await user.click(assets);
  await user.click(screen.getByRole('button', { name: /Workspaces/ }));
  expect(onNavigate).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: /Workspaces/ }).getAttribute('aria-disabled')).toBe('true');
});

it('a storage_unreachable failure shows the banner and Retry remounts the page', async () => {
  const user = userEvent.setup();
  let attempts = 0;
  installFakeApi({
    'assets:list': () => {
      attempts += 1;
      if (attempts === 1) throw fakeError('storage_unreachable');
      return { items: [], total: 0 };
    },
  });
  let mounts = 0;
  function Child() {
    useEffect(() => {
      mounts += 1;
      void call('assets:list', { limit: 1, offset: 0 }).catch(() => {});
    }, []);
    return <p>child</p>;
  }
  render(shell({}, <Child />));
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain('cannot be reached');
  await user.click(screen.getByRole('button', { name: 'Retry' }));
  await waitFor(() => expect(mounts).toBe(2));
  expect(screen.queryByRole('alert')).toBeNull();
});

it('while an import runs Retry on the storage banner is disabled and keeps the page', async () => {
  const user = userEvent.setup();
  installFakeApi({
    'assets:list': () => {
      throw fakeError('storage_unreachable');
    },
  });
  let mounts = 0;
  function Child() {
    useEffect(() => {
      mounts += 1;
      void call('assets:list', { limit: 1, offset: 0 }).catch(() => {});
    }, []);
    return <p>child</p>;
  }
  render(shell({ busy: true }, <Child />));
  await screen.findByRole('alert');
  const retry = screen.getByRole('button', { name: 'Retry' });
  expect(retry.getAttribute('aria-disabled')).toBe('true');
  expect(retry.getAttribute('title')).toBe('Import in progress');
  await user.click(retry);
  expect(mounts).toBe(1);
  expect(screen.getByRole('alert')).toBeTruthy();
});

it('Ctrl+F focuses the page search field', async () => {
  const user = userEvent.setup();
  render(shell({}, <input aria-label="Search" data-search-field="" />));
  await user.keyboard('{Control>}f{/Control}');
  expect(document.activeElement).toBe(screen.getByLabelText('Search'));
});

it('Ctrl+F leaves the page search field alone while a dialog is open', async () => {
  const user = userEvent.setup();
  render(
    shell(
      {},
      <>
        <input aria-label="Search" data-search-field="" />
        <dialog open>
          <input aria-label="Dialog field" />
        </dialog>
      </>,
    ),
  );
  const inside = screen.getByLabelText('Dialog field');
  inside.focus();
  await user.keyboard('{Control>}f{/Control}');
  expect(document.activeElement).toBe(inside);
});

const IDLE: JobSummary = {
  queued: 0,
  running: 0,
  waiting: 0,
  failed: 0,
  cancelled: 0,
  succeeded: 4,
  changes: 9,
  paused: [],
  pausedHosts: [],
};

function workspaceShell(summary: () => JobSummary, onResume: () => void = () => {}, handlers: FakeHandlers = {}) {
  const api = installFakeApi({
    'jobs:summary': summary,
    'jobs:resume': () => {
      onResume();
      return {};
    },
    'jobs:waitingByProvider': () => [],
    'assets:list': () => ({ items: [], total: 0 }),
    'trash:summary': () => ({ count: 0, assetCount: 0, projectCount: 0 }),
    'assetTypes:list': () => [],
    'projects:list': () => ({ items: [], total: 0 }),
    ...handlers,
  });
  render(
    <WorkspaceShell
      workspace={{
        id: '00000000-0000-4000-8000-00000000f001',
        name: 'W',
        rootPath: 'root',
        lastOpenedAt: '2026-01-01T00:00:00.000Z',
      }}
      onClosed={() => {}}
    />,
  );
  return api;
}

it('the Jobs entry shows no number while idle and the active count otherwise', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    let summary = IDLE;
    const api = workspaceShell(() => summary);
    await waitFor(() => expect(api.calls.some((c) => c.channel === 'jobs:summary')).toBe(true));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByRole('link', { name: 'Jobs' }).textContent).toBe('Jobs');

    summary = { ...IDLE, queued: 2, running: 1, changes: 10 };
    await act(async () => {
      await vi.advanceTimersByTimeAsync(JOB_POLL_MS);
    });
    const busy = await screen.findByRole('link', { name: 'Jobs, 3 active' });
    expect(busy.textContent).toBe('Jobs3');
    expect(screen.queryByRole('link', { name: 'Jobs' })).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

const LOCAL_ID = '00000000-0000-4000-8000-00000000a001';
const RUNPOD_ID = '00000000-0000-4000-8000-00000000b001';
const PAUSED_LOCAL: PausedProvider = {
  providerId: LOCAL_ID,
  providerName: 'Local Ollama',
  kind: 'ollama',
  reason: 'provider_unreachable',
};
const PAUSED_RUNPOD: PausedProvider = {
  providerId: RUNPOD_ID,
  providerName: 'RunPod',
  kind: 'ollama',
  reason: 'provider_unauthorized',
};

/** The app frame of the workspace shell inside its job and provider state, without the screens. */
function jobsShell(summary: () => JobSummary, handlers: FakeHandlers = {}) {
  const onNavigate = vi.fn();
  const api = installFakeApi({
    'jobs:summary': summary,
    'jobs:resume': () => ({}),
    'jobs:waitingByProvider': () => [
      { providerId: LOCAL_ID, providerName: 'Local Ollama', waiting: 12 },
      { providerId: RUNPOD_ID, providerName: 'RunPod', waiting: 3 },
    ],
    ...handlers,
  });
  render(
    <JobsProvider>
      <ProviderSettingsProvider>
        <JobsAppShell
          workspaceName="W"
          rootPath="root"
          section="assets"
          busy={false}
          onNavigate={onNavigate}
          onClose={() => {}}
        >
          <p>content</p>
        </JobsAppShell>
      </ProviderSettingsProvider>
    </JobsProvider>,
  );
  return { api, onNavigate };
}

it('one line per paused provider; Resume on the second resumes that provider only', async () => {
  const user = userEvent.setup();
  let summary: JobSummary = { ...IDLE, queued: 2, paused: [PAUSED_LOCAL, PAUSED_RUNPOD] };
  const { api } = jobsShell(() => summary, {
    'jobs:resume': ({ providerId }) => {
      summary = {
        ...summary,
        paused: summary.paused.filter((p) => p.providerId !== providerId),
        changes: summary.changes + 1,
      };
      return {};
    },
  });
  const banner = await screen.findByRole('alert');
  const local = within(banner).getByRole('group', { name: 'Local Ollama' });
  const runpod = within(banner).getByRole('group', { name: 'RunPod' });
  expect(local.textContent).toContain(JOB_ERROR_MESSAGES.provider_unreachable);
  expect(runpod.textContent).toContain(JOB_ERROR_MESSAGES.provider_unauthorized);
  await user.click(within(runpod).getByRole('button', { name: 'Resume' }));
  await waitFor(() => expect(within(screen.getByRole('alert')).queryByRole('group', { name: 'RunPod' })).toBeNull());
  expect(api.calls.filter((c) => c.channel === 'jobs:resume').map((c) => c.request)).toEqual([
    { providerId: RUNPOD_ID },
  ]);
  expect(within(screen.getByRole('alert')).getByRole('group', { name: 'Local Ollama' })).toBeTruthy();
});

it('Settings is offered only on the line paused for a settings reason', async () => {
  const user = userEvent.setup();
  const { onNavigate } = jobsShell(() => ({ ...IDLE, paused: [PAUSED_LOCAL, PAUSED_RUNPOD] }));
  const banner = await screen.findByRole('alert');
  expect(
    within(within(banner).getByRole('group', { name: 'Local Ollama' })).queryByRole('button', { name: 'Settings' }),
  ).toBeNull();
  await user.click(
    within(within(banner).getByRole('group', { name: 'RunPod' })).getByRole('button', { name: 'Settings' }),
  );
  expect(onNavigate).toHaveBeenCalledWith('settings');
});

it('Move jobs on a line opens the move dialog with that provider as the fixed source', async () => {
  const user = userEvent.setup();
  jobsShell(() => ({ ...IDLE, paused: [PAUSED_LOCAL, PAUSED_RUNPOD] }));
  const banner = await screen.findByRole('alert');
  await user.click(
    within(within(banner).getByRole('group', { name: 'RunPod' })).getByRole('button', { name: 'Move jobs' }),
  );
  const dialog = await screen.findByRole('dialog', { name: 'Move jobs' });
  expect(await within(dialog).findByText('3 waiting')).toBeTruthy();
  expect(within(dialog).getByText('RunPod')).toBeTruthy();
  expect(within(dialog).queryByRole('combobox', { name: 'From' })).toBeNull();
  await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByRole('dialog', { name: 'Move jobs' })).toBeNull();
});

it('the line of a paused Venice lane offers Resume and Settings but no Move jobs', async () => {
  const user = userEvent.setup();
  const VENICE_ID = '00000000-0000-4000-8000-00000000c001';
  const venice: PausedProvider = {
    providerId: VENICE_ID,
    providerName: 'Venice',
    kind: 'venice',
    reason: 'provider_unauthorized',
  };
  const { api, onNavigate } = jobsShell(() => ({ ...IDLE, paused: [venice, PAUSED_LOCAL] }));
  const banner = await screen.findByRole('alert');
  const line = within(banner).getByRole('group', { name: 'Venice' });
  expect(within(line).queryByRole('button', { name: 'Move jobs' })).toBeNull();
  expect(
    within(within(banner).getByRole('group', { name: 'Local Ollama' })).getByRole('button', { name: 'Move jobs' }),
  ).toBeTruthy();
  await user.click(within(line).getByRole('button', { name: 'Settings' }));
  expect(onNavigate).toHaveBeenCalledWith('settings');
  await user.click(within(line).getByRole('button', { name: 'Resume' }));
  await waitFor(() => expect(api.calls.some((c) => c.channel === 'jobs:resume')).toBe(true));
  expect(api.calls.find((c) => c.channel === 'jobs:resume')?.request).toEqual({ providerId: VENICE_ID });
});

it('the line of a paused OpenAI-compatible entry offers Move jobs, a Venice one does not', async () => {
  const VLLM_ID = '00000000-0000-4000-8000-00000000d001';
  const VENICE_ID = '00000000-0000-4000-8000-00000000c001';
  const vllm: PausedProvider = {
    providerId: VLLM_ID,
    providerName: 'vLLM',
    kind: 'openai',
    reason: 'provider_unreachable',
  };
  const venice: PausedProvider = {
    providerId: VENICE_ID,
    providerName: 'Venice',
    kind: 'venice',
    reason: 'provider_unreachable',
  };
  jobsShell(() => ({ ...IDLE, paused: [vllm, venice] }));
  const banner = await screen.findByRole('alert');
  expect(
    within(within(banner).getByRole('group', { name: 'vLLM' })).getByRole('button', { name: 'Move jobs' }),
  ).toBeTruthy();
  expect(
    within(within(banner).getByRole('group', { name: 'Venice' })).queryByRole('button', { name: 'Move jobs' }),
  ).toBeNull();
});

it('no paused provider shows no banner', async () => {
  const { api } = jobsShell(() => IDLE);
  await waitFor(() => expect(api.calls.some((c) => c.channel === 'jobs:summary')).toBe(true));
  await act(async () => {});
  expect(screen.queryByRole('alert')).toBeNull();
});

it('a paused line without a name shows Removed provider, and No provider for the jobs without one', () => {
  render(
    <AppShell
      workspaceName="Studio"
      rootPath="D:/work/studio"
      section="assets"
      busy={false}
      activeJobs={0}
      paused={[
        { providerId: LOCAL_ID, providerName: null, kind: 'ollama', reason: 'provider_not_configured' },
        { providerId: null, providerName: null, kind: 'ollama', reason: 'provider_not_configured' },
      ]}
      onNavigate={() => {}}
      onClose={() => {}}
    >
      <p>content</p>
    </AppShell>,
  );
  const banner = screen.getByRole('alert');
  expect(within(banner).getByRole('group', { name: 'Removed provider' }).textContent).toContain(
    JOB_ERROR_MESSAGES.provider_not_configured,
  );
  expect(within(banner).getByRole('group', { name: 'No provider' })).toBeTruthy();
});

it('the banner shows a failed resume in its line and keeps the pause', async () => {
  const user = userEvent.setup();
  const onResume = vi.fn((_providerId: string | null) => {
    throw fakeError('internal_error');
  });
  const onMove = vi.fn();
  render(
    <AppShell
      workspaceName="Studio"
      rootPath="D:/work/studio"
      section="assets"
      busy={false}
      activeJobs={0}
      paused={[PAUSED_LOCAL]}
      onResume={async (id) => onResume(id)}
      onMove={onMove}
      onNavigate={() => {}}
      onClose={() => {}}
    >
      <p>content</p>
    </AppShell>,
  );
  await user.click(screen.getByRole('button', { name: 'Resume' }));
  await waitFor(() =>
    expect(screen.getByRole('alert').textContent).not.toContain(JOB_ERROR_MESSAGES.provider_unreachable),
  );
  expect(onResume).toHaveBeenCalledWith(LOCAL_ID);
  expect(screen.getByRole('button', { name: 'Resume' })).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Move jobs' }));
  expect(onMove).toHaveBeenCalledWith(LOCAL_ID);
});

it('after the provider lines one line per paused host; Resume resumes that host and refreshes the jobs', async () => {
  const user = userEvent.setup();
  let summary: JobSummary = {
    ...IDLE,
    paused: [PAUSED_LOCAL],
    pausedHosts: [
      { host: 'cdn.example.com', reason: 'download_blocked' },
      { host: 'img.example.org:8443', reason: 'download_throttled' },
    ],
  };
  const { api } = jobsShell(() => summary, {
    'jobs:resumeHost': ({ host }) => {
      summary = {
        ...summary,
        pausedHosts: summary.pausedHosts.filter((h) => h.host !== host),
        changes: summary.changes + 1,
      };
      return {};
    },
  });
  const banner = await screen.findByRole('alert');
  const groups = within(banner)
    .getAllByRole('group')
    .map((g) => g.getAttribute('aria-label'));
  expect(groups).toEqual(['Local Ollama', 'cdn.example.com', 'img.example.org:8443']);
  const blocked = within(banner).getByRole('group', { name: 'cdn.example.com' });
  const throttled = within(banner).getByRole('group', { name: 'img.example.org:8443' });
  expect(blocked.textContent).toContain(JOB_ERROR_MESSAGES.download_blocked);
  expect(throttled.textContent).toContain(JOB_ERROR_MESSAGES.download_throttled);
  expect(
    within(throttled)
      .getAllByRole('button')
      .map((b) => b.textContent),
  ).toEqual(['Resume']);
  await user.click(within(throttled).getByRole('button', { name: 'Resume' }));
  await waitFor(() =>
    expect(within(screen.getByRole('alert')).queryByRole('group', { name: 'img.example.org:8443' })).toBeNull(),
  );
  expect(api.calls.filter((c) => c.channel === 'jobs:resumeHost').map((c) => c.request)).toEqual([
    { host: 'img.example.org:8443' },
  ]);
  expect(api.calls.some((c) => c.channel === 'jobs:resume')).toBe(false);
  expect(within(screen.getByRole('alert')).getByRole('group', { name: 'cdn.example.com' })).toBeTruthy();
});

it('a paused host alone shows the banner, and a failed resume shows in its line and keeps it', async () => {
  const user = userEvent.setup();
  const onResumeHost = vi.fn((_host: string) => {
    throw fakeError('internal_error');
  });
  render(
    <AppShell
      workspaceName="Studio"
      rootPath="D:/work/studio"
      section="assets"
      busy={false}
      activeJobs={0}
      pausedHosts={[{ host: 'cdn.example.com', reason: 'download_unreachable' }]}
      onResumeHost={async (host) => onResumeHost(host)}
      onNavigate={() => {}}
      onClose={() => {}}
    >
      <p>content</p>
    </AppShell>,
  );
  const line = within(screen.getByRole('alert')).getByRole('group', { name: 'cdn.example.com' });
  expect(line.textContent).toContain(JOB_ERROR_MESSAGES.download_unreachable);
  await user.click(within(line).getByRole('button', { name: 'Resume' }));
  await waitFor(() => expect(line.textContent).not.toContain(JOB_ERROR_MESSAGES.download_unreachable));
  expect(onResumeHost).toHaveBeenCalledWith('cdn.example.com');
  expect(line.textContent).toContain('cdn.example.com');
  expect(within(line).getByRole('button', { name: 'Resume' })).toBeTruthy();
});

it('offers Open site only for a browser check on the site of a profile; it sends the host only and is disabled while it runs', async () => {
  const user = userEvent.setup();
  const summary: JobSummary = {
    ...IDLE,
    pausedHosts: [
      { host: 'example.com', reason: 'download_browser_check' },
      { host: 'cdn.example.org', reason: 'download_browser_check' },
      { host: 'shop.example.net', reason: 'download_blocked' },
    ],
  };
  const opening = deferred<Record<string, never>>();
  const { api } = jobsShell(() => summary, {
    'sites:list': () => ({
      profiles: [
        {
          id: '00000000-0000-4000-8000-000000000001',
          name: 'Shop',
          site: 'example.com',
          thumbnails: '//a',
          pagination: '',
          file: '',
          kinds: ['image'],
          minBytes: 0,
          urlContains: '',
          maxPages: 20,
          maxFiles: 1000,
        },
        {
          id: '00000000-0000-4000-8000-000000000002',
          name: 'Other shop',
          site: 'shop.example.net',
          thumbnails: '//a',
          pagination: '',
          file: '',
          kinds: ['image'],
          minBytes: 0,
          urlContains: '',
          maxPages: 20,
          maxFiles: 1000,
        },
      ],
    }),
    'sites:openCheck': () => opening.promise,
  });
  const banner = await screen.findByRole('alert');
  const site = within(banner).getByRole('group', { name: 'example.com' });
  expect(site.textContent).toContain(JOB_ERROR_MESSAGES.download_browser_check);
  const open = await within(site).findByRole('button', { name: 'Open site' });
  expect(
    within(site)
      .getAllByRole('button')
      .map((b) => b.textContent),
  ).toEqual(['Open site', 'Resume']);
  expect(open.getAttribute('title')).toBe(
    'Opens the site so you can pass its check; Resume then repeats the refused downloads',
  );
  // No profile for that host, or another reason: Resume only.
  expect(
    within(within(banner).getByRole('group', { name: 'cdn.example.org' }))
      .getAllByRole('button')
      .map((b) => b.textContent),
  ).toEqual(['Resume']);
  expect(
    within(within(banner).getByRole('group', { name: 'shop.example.net' }))
      .getAllByRole('button')
      .map((b) => b.textContent),
  ).toEqual(['Resume']);

  await user.click(open);
  await waitFor(() => expect((open as HTMLButtonElement).disabled).toBe(true));
  expect(api.calls.filter((c) => c.channel === 'sites:openCheck').map((c) => c.request)).toEqual([
    { host: 'example.com' },
  ]);
  await act(async () => opening.resolve({}));
  await waitFor(() => expect((open as HTMLButtonElement).disabled).toBe(false));
  expect(api.calls.some((c) => c.channel === 'jobs:resumeHost')).toBe(false);
});

it('a failed Open site shows in its line and keeps it', async () => {
  const user = userEvent.setup();
  const onOpenCheck = vi.fn((_host: string) => {
    throw fakeError('invalid_operation', 'Another login window is open');
  });
  render(
    <AppShell
      workspaceName="Studio"
      rootPath="D:/work/studio"
      section="assets"
      busy={false}
      activeJobs={0}
      pausedHosts={[{ host: 'example.com', reason: 'download_browser_check' }]}
      checkHosts={new Set(['example.com'])}
      onOpenCheck={async (host) => onOpenCheck(host)}
      onNavigate={() => {}}
      onClose={() => {}}
    >
      <p>content</p>
    </AppShell>,
  );
  const line = within(screen.getByRole('alert')).getByRole('group', { name: 'example.com' });
  await user.click(within(line).getByRole('button', { name: 'Open site' }));
  await waitFor(() => expect(line.textContent).toContain('Another login window is open'));
  expect(line.textContent).not.toContain(JOB_ERROR_MESSAGES.download_browser_check);
  expect(onOpenCheck).toHaveBeenCalledWith('example.com');
  expect(within(line).getByRole('button', { name: 'Open site' })).toBeTruthy();
});

it('sameSummary compares the pause list entry by entry', () => {
  expect(sameSummary({ ...IDLE, paused: [PAUSED_LOCAL] }, { ...IDLE, paused: [{ ...PAUSED_LOCAL }] })).toBe(true);
  expect(
    sameSummary(
      { ...IDLE, paused: [PAUSED_LOCAL] },
      { ...IDLE, paused: [{ ...PAUSED_LOCAL, reason: 'provider_unauthorized' }] },
    ),
  ).toBe(false);
  expect(
    sameSummary({ ...IDLE, paused: [PAUSED_LOCAL] }, { ...IDLE, paused: [{ ...PAUSED_LOCAL, providerName: 'Local' }] }),
  ).toBe(false);
  expect(sameSummary({ ...IDLE, paused: [PAUSED_LOCAL] }, { ...IDLE, paused: [PAUSED_LOCAL, PAUSED_RUNPOD] })).toBe(
    false,
  );
  expect(sameSummary(IDLE, { ...IDLE, paused: [PAUSED_LOCAL] })).toBe(false);
  expect(sameSummary(IDLE, { ...IDLE, failed: 1 })).toBe(false);
  const host = { host: 'example.com', reason: 'download_blocked' } as const;
  expect(sameSummary({ ...IDLE, pausedHosts: [host] }, { ...IDLE, pausedHosts: [{ ...host }] })).toBe(true);
  expect(
    sameSummary(
      { ...IDLE, pausedHosts: [host] },
      { ...IDLE, pausedHosts: [{ ...host, reason: 'download_throttled' }] },
    ),
  ).toBe(false);
  expect(sameSummary(IDLE, { ...IDLE, pausedHosts: [host] })).toBe(false);
});

/** The inbox of the workspace shell with one image that has a tag proposal; the provider is not configured. */
async function inboxWithProposal(handlers: FakeHandlers = {}) {
  const user = userEvent.setup();
  const file = fileRecord({ originalName: 'fox.png', hasProposal: true });
  const api = workspaceShell(
    () => IDLE,
    () => {},
    {
      'files:list': () => pageOf([file]),
      'tags:suggest': () => [],
      'analysis:getProposal': () => ({ proposal: null, job: null }),
      ...handlers,
    },
  );
  await user.click(screen.getByRole('link', { name: /Inbox/ }));
  const listbox = await screen.findByRole('listbox', { name: 'Files' });
  const tile = within(listbox).getByText('fox.png').closest<HTMLElement>('[data-index]')!;
  return { user, api, tile };
}

it('Settings in a dialog closes it and the detail dialog beneath, then shows the settings screen', async () => {
  const { user, tile } = await inboxWithProposal();
  await user.click(tile);
  const detail = await screen.findByRole('dialog', { name: 'fox.png' });
  await user.click(within(detail).getByRole('button', { name: 'More' }));
  await user.click(screen.getByRole('menuitem', { name: 'Review tags' }));
  await waitFor(() => expect(screen.getAllByRole('dialog', { name: 'fox.png' })).toHaveLength(2));
  const [, result] = screen.getAllByRole('dialog', { name: 'fox.png' });
  await user.click(await within(result!).findByRole('button', { name: 'Settings' }));
  expect(await screen.findByRole('heading', { level: 2, name: 'Settings' })).toBeTruthy();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByRole('link', { name: 'Settings' }).getAttribute('aria-current')).toBe('page');
});

it('a training set link in the detail dialog opens that set on the Training sets screen', async () => {
  const set = { id: '00000000-0000-4000-8000-0000000000e1', name: 'Oak set' };
  const { user, api } = await inboxWithProposal({
    'trainingSets:forFile': () => [set],
    'trainingSets:list': () => pageOf([]),
    'trainingSets:get': () => ({
      id: set.id,
      name: set.name,
      description: '',
      memberCount: 0,
      withoutCaption: 0,
      unavailable: 0,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    }),
  }).then(async (opened) => {
    await opened.user.click(opened.tile);
    return opened;
  });
  const detail = await screen.findByRole('dialog', { name: 'fox.png' });
  await user.click(await within(detail).findByText('Oak set'));

  await waitFor(() =>
    expect(
      api.calls.some((c) => c.channel === 'trainingSets:get' && (c.request as { setId: string }).setId === set.id),
    ).toBe(true),
  );
  expect(
    screen.getAllByRole('link', { name: 'Training sets' }).some((link) => link.getAttribute('aria-current') === 'page'),
  ).toBe(true);
  expect(screen.queryByRole('dialog', { name: 'fox.png' })).toBeNull();
});

/**
 * Types into the caption field of the open detail dialog, so it holds unsaved text.
 *
 * @param user the user
 * @param detail the detail dialog
 */
async function typeCaption(user: ReturnType<typeof userEvent.setup>, detail: HTMLElement) {
  const field = (await within(detail).findByRole('textbox', { name: 'Caption' })) as HTMLTextAreaElement;
  await waitFor(() => expect(field.disabled).toBe(false));
  await user.type(field, 'Unsaved words');
  return field;
}

it('Settings in a dialog over unsaved caption text asks first; Cancel keeps the detail dialog and the text', async () => {
  const { user, tile } = await inboxWithProposal(fakeCaptions().handlers);
  await user.click(tile);
  const detail = await screen.findByRole('dialog', { name: 'fox.png' });
  const field = await typeCaption(user, detail);
  const settingsOfResult = async () => {
    await user.click(within(detail).getByRole('button', { name: 'More' }));
    await user.click(screen.getByRole('menuitem', { name: 'Review tags' }));
    await waitFor(() => expect(screen.getAllByRole('dialog', { name: 'fox.png' })).toHaveLength(2));
    const [, result] = screen.getAllByRole('dialog', { name: 'fox.png' });
    await user.click(await within(result!).findByRole('button', { name: 'Settings' }));
  };
  await settingsOfResult();
  const question = await screen.findByRole('dialog', { name: 'Discard the unsaved changes?' });
  await user.click(within(question).getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Discard the unsaved changes?' })).toBeNull());
  // The result dialog closed itself on Settings; the detail dialog and its text stay.
  expect(screen.getByRole('dialog', { name: 'fox.png' })).toBe(detail);
  expect(field.value).toBe('Unsaved words');
  expect(screen.queryByRole('heading', { level: 2, name: 'Settings' })).toBeNull();

  await settingsOfResult();
  const again = await screen.findByRole('dialog', { name: 'Discard the unsaved changes?' });
  await user.click(within(again).getByRole('button', { name: 'Discard' }));
  expect(await screen.findByRole('heading', { level: 2, name: 'Settings' })).toBeTruthy();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it('while an import runs Settings in a dialog is disabled like the navigation and nothing closes', async () => {
  const pick = deferred<string[]>();
  const { user, tile } = await inboxWithProposal({ 'dialog:pickFiles': () => pick.promise });
  await chooseImport(user, 'Import files');
  await waitFor(() => expect(screen.getByRole('link', { name: /Assets/ }).getAttribute('aria-disabled')).toBe('true'));
  await user.click(within(tile).getByRole('button', { name: 'File actions' }));
  await user.click(screen.getByRole('menuitem', { name: 'Review tags' }));
  const result = await screen.findByRole('dialog', { name: 'fox.png' });
  const settings = (await within(result).findByRole('button', { name: 'Settings' })) as HTMLButtonElement;
  expect(settings.disabled).toBe(true);
  expect(settings.title).toBe(screen.getByRole('link', { name: /Assets/ }).getAttribute('title'));
  await user.click(settings);
  expect(screen.getByRole('dialog', { name: 'fox.png' })).toBe(result);
  expect(screen.queryByRole('heading', { level: 2, name: 'Settings' })).toBeNull();
  await act(async () => pick.resolve([]));
});

/** A generation file entry for a record. */
function generationFile(record: FileRecord): Generation['inputs'][number] {
  return { fileId: record.id, name: record.originalName, sha256: 'a'.repeat(64), trashed: false };
}

/** A succeeded edit of `source` into `result`, started from version 3 of the library prompt `promptId`. */
function libraryEdit(source: FileRecord, result: FileRecord, promptId: string): Generation {
  return {
    id: '00000000-0000-4000-8000-00000000e001',
    kind: 'edit',
    status: 'succeeded',
    errorCode: null,
    providerId: '00000000-0000-4000-8000-00000000e002',
    providerName: 'Venice',
    providerKind: 'venice',
    model: 'mock-edit',
    prompt: 'Turn the tree',
    parameters: { v: 1, aspectRatio: null, resolution: null, safeMode: true },
    jobId: null,
    jobStatus: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    finishedAt: '2026-01-01T00:01:00.000Z',
    inputs: [generationFile(source)],
    outputs: [generationFile(result)],
    promptId,
    promptVersionId: '00000000-0000-4000-8000-00000000e003',
    promptTitle: 'Turnaround',
    promptVersionNumber: 3,
    promptVariables: {},
  };
}

it('the library prompt link of a generated file closes the dialogs and shows that prompt on the Prompts page', async () => {
  const prompt = promptDetail({ title: 'Turnaround' });
  const source = fileRecord({ originalName: 'oak.png' });
  const result = fileRecord({ originalName: 'oak edit 1.png' });
  const made = libraryEdit(source, result, prompt.id);
  const user = userEvent.setup();
  const api = workspaceShell(
    () => IDLE,
    () => {},
    {
      'files:list': () => pageOf([result]),
      'tags:suggest': () => [],
      'generations:forFile': ({ fileId }) => ({ madeBy: fileId === result.id ? made : null, results: [] }),
      'files:measure': () => result,
      ...fakePrompts([prompt]).handlers,
    },
  );
  await user.click(screen.getByRole('link', { name: /Inbox/ }));
  const listbox = await screen.findByRole('listbox', { name: 'Files' });
  await user.click(within(listbox).getByText('oak edit 1.png').closest<HTMLElement>('[data-index]')!);
  const detail = await screen.findByRole('dialog', { name: 'oak edit 1.png' });
  const block = await within(detail).findByRole('region', { name: 'Generated from' });
  await user.click(within(block).getByRole('link', { name: 'Turnaround v3' }));
  expect(await screen.findByRole('heading', { level: 2, name: 'Prompts' })).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Prompts' }).getAttribute('aria-current')).toBe('page');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(await screen.findByDisplayValue('Turnaround')).toBeTruthy();
  expect(api.calls.filter((c) => c.channel === 'prompts:get').map((c) => c.request)).toContainEqual({
    promptId: prompt.id,
  });
});

it('the library prompt link over unsaved caption text asks first; Cancel stays, Discard shows the prompt', async () => {
  const prompt = promptDetail({ title: 'Turnaround' });
  const source = fileRecord({ originalName: 'oak.png' });
  const result = fileRecord({ originalName: 'oak edit 1.png' });
  const made = libraryEdit(source, result, prompt.id);
  const user = userEvent.setup();
  workspaceShell(
    () => IDLE,
    () => {},
    {
      'files:list': () => pageOf([result]),
      'tags:suggest': () => [],
      'generations:forFile': ({ fileId }) => ({ madeBy: fileId === result.id ? made : null, results: [] }),
      'files:measure': () => result,
      ...fakePrompts([prompt]).handlers,
      ...fakeCaptions().handlers,
    },
  );
  await user.click(screen.getByRole('link', { name: /Inbox/ }));
  const listbox = await screen.findByRole('listbox', { name: 'Files' });
  await user.click(within(listbox).getByText('oak edit 1.png').closest<HTMLElement>('[data-index]')!);
  const detail = await screen.findByRole('dialog', { name: 'oak edit 1.png' });
  const field = await typeCaption(user, detail);
  const block = await within(detail).findByRole('region', { name: 'Generated from' });
  await user.click(within(block).getByRole('link', { name: 'Turnaround v3' }));
  const question = await screen.findByRole('dialog', { name: 'Discard the unsaved changes?' });
  await user.click(within(question).getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Discard the unsaved changes?' })).toBeNull());
  expect(screen.getByRole('dialog', { name: 'oak edit 1.png' })).toBe(detail);
  expect(field.value).toBe('Unsaved words');
  expect(screen.queryByRole('heading', { level: 2, name: 'Prompts' })).toBeNull();

  await user.click(within(block).getByRole('link', { name: 'Turnaround v3' }));
  const again = await screen.findByRole('dialog', { name: 'Discard the unsaved changes?' });
  await user.click(within(again).getByRole('button', { name: 'Discard' }));
  expect(await screen.findByRole('heading', { level: 2, name: 'Prompts' })).toBeTruthy();
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it('choosing Jobs shows the Jobs page', async () => {
  const user = userEvent.setup();
  workspaceShell(() => IDLE);
  await user.click(screen.getByRole('link', { name: /Jobs/ }));
  expect(await screen.findByRole('heading', { level: 2, name: /^Jobs/ })).toBeTruthy();
  expect(screen.getByRole('link', { name: /Jobs/ }).getAttribute('aria-current')).toBe('page');
});

it('choosing Settings shows the Settings page, also without a configured provider', async () => {
  const user = userEvent.setup();
  workspaceShell(() => IDLE);
  await user.click(screen.getByRole('link', { name: 'Settings' }));
  expect(await screen.findByRole('heading', { level: 2, name: 'Settings' })).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Settings' }).getAttribute('aria-current')).toBe('page');
  expect((screen.getByLabelText('Base URL') as HTMLInputElement).value).toBe('');
});

it('Settings on a line paused as not configured shows the Settings page of the workspace shell', async () => {
  const user = userEvent.setup();
  const notConfigured: PausedProvider = { ...PAUSED_LOCAL, reason: 'provider_not_configured' };
  workspaceShell(() => ({ ...IDLE, queued: 1, paused: [notConfigured] }));
  const line = within(await screen.findByRole('alert')).getByRole('group', { name: 'Local Ollama' });
  expect(line.textContent).toContain(JOB_ERROR_MESSAGES.provider_not_configured);
  await user.click(within(line).getByRole('button', { name: 'Settings' }));
  expect(await screen.findByRole('heading', { level: 2, name: 'Settings' })).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Settings' }).getAttribute('aria-current')).toBe('page');
});

it('Extractions follows Jobs in the workspace navigation', () => {
  render(shell({}));
  const names = within(screen.getByRole('navigation', { name: 'Main' }))
    .getAllByRole('link')
    .map((link) => link.textContent);
  expect(names).toEqual([
    'Assets',
    'Inbox',
    'Projects',
    'Prompts',
    'Training sets',
    'Duplicates',
    'Jobs',
    'Extractions',
    'Trash',
    'Settings',
  ]);
});

it('opens saved extractions directly from navigation without entering an asset', async () => {
  const user = userEvent.setup();
  const profile = {
    id: '22222222-2222-4222-8222-222222222222',
    name: 'Gallery',
    site: 'example.com',
    thumbnails: '//a/@href',
    pagination: '',
    file: '',
    kinds: ['image' as const],
    minBytes: 0,
    urlContains: '',
    maxPages: 20,
    maxFiles: 1000,
  };
  const task = readySiteCrawl(profile, { assetId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', role: 'reference' });
  task.targetAssetName = 'Captured asset';
  const api = workspaceShell(
    () => IDLE,
    () => {},
    {
      'sites:list': () => ({ profiles: [profile] }),
      'sites:listCrawls': () => ({ items: [task], total: 1 }),
      'sites:getCrawl': () => structuredClone(task),
      'sites:import': () => ({ queued: 1, alreadyImported: 0, alreadyQueued: 0, invalid: [] }),
    },
  );
  await user.click(screen.getByRole('link', { name: 'Extractions' }));
  expect(await screen.findByRole('list', { name: 'Extractions' })).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Extractions' }).getAttribute('aria-current')).toBe('page');
  expect(screen.queryByRole('dialog')).toBeNull();
  await user.click(await screen.findByRole('button', { name: `Select extraction ${task.galleryUrl}` }));
  expect(await screen.findByText('Target: Captured asset · reference')).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Import selected' }));
  await waitFor(() => expect(api.calls.filter((call) => call.channel === 'sites:import')).toHaveLength(1));
  expect(api.calls.find((call) => call.channel === 'sites:import')?.request).toMatchObject({ crawlId: task.crawlId });
  expect(api.calls.filter((call) => call.channel === 'assets:get')).toHaveLength(0);
  await user.click(screen.getByRole('link', { name: /^Jobs/ }));
  await screen.findByRole('heading', { name: /^Jobs/, level: 2 });
  await user.click(screen.getByRole('link', { name: 'Extractions' }));
  expect(await screen.findByRole('button', { name: `Select extraction ${task.galleryUrl}` })).toBeTruthy();
  expect(api.calls.filter((call) => call.channel === 'sites:cancelCrawl')).toHaveLength(0);
});

it('the trash entry shows its count and names it "Trash, 3 files"', async () => {
  const user = userEvent.setup();
  const onNavigate = vi.fn();
  const { rerender } = render(shell({ trashCount: 3, onNavigate }));
  const entry = screen.getByRole('link', { name: 'Trash, 3 files' });
  expect(entry.textContent).toBe('Trash3');
  await user.click(entry);
  expect(onNavigate).toHaveBeenCalledWith('trash');
  rerender(shell({ trashCount: 1, onNavigate }));
  expect(screen.getByRole('link', { name: 'Trash, 1 file' })).toBeTruthy();
});

it('no badge for an empty trash', () => {
  const { rerender } = render(shell({ trashCount: 0 }));
  expect(screen.getByRole('link', { name: 'Trash' }).textContent).toBe('Trash');
  rerender(shell({ trashCount: null }));
  expect(screen.getByRole('link', { name: 'Trash' }).textContent).toBe('Trash');
});

it('navigating to Trash renders the trash screen', async () => {
  const user = userEvent.setup();
  const api = workspaceShell(
    () => IDLE,
    () => {},
    {
      'trash:summary': () => ({ count: 1, assetCount: 0, projectCount: 0 }),
      'files:list': () => pageOf([trashedRecord({ originalName: 'gone.png' })]),
      'tags:suggest': () => [],
    },
  );
  await user.click(await screen.findByRole('link', { name: 'Trash, 1 file' }));
  await screen.findByText('1 file · 0 assets · 0 projects');
  expect(screen.getByRole('heading', { level: 2, name: 'Trash' })).toBeTruthy();
  expect(await screen.findByText('gone.png')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Trash, 1 file' }).getAttribute('aria-current')).toBe('page');
  const scopes = api.calls
    .filter((c) => c.channel === 'files:list')
    .map((c) => (c.request as { scope: unknown }).scope);
  expect(scopes.length).toBeGreaterThan(0);
  expect(scopes.every((scope) => (scope as { kind: string }).kind === 'trash')).toBe(true);
});

it('the trash filters survive leaving and returning', async () => {
  const user = userEvent.setup();
  const api = workspaceShell(
    () => IDLE,
    () => {},
    {
      'files:list': () => pageOf([]),
      'tags:suggest': () => [],
    },
  );
  await user.click(screen.getByRole('link', { name: 'Trash' }));
  await user.type(await screen.findByRole('searchbox', { name: 'Search files' }), 'hero');
  await waitFor(() =>
    expect(api.calls.filter((c) => c.channel === 'files:list').at(-1)?.request).toMatchObject({
      scope: { kind: 'trash' },
      query: 'hero',
    }),
  );
  await user.click(screen.getByRole('link', { name: /Assets/ }));
  await screen.findByRole('heading', { level: 2, name: /Assets/ });
  await user.click(screen.getByRole('link', { name: 'Trash' }));
  expect(((await screen.findByRole('searchbox', { name: 'Search files' })) as HTMLInputElement).value).toBe('hero');
});

it('deleting a file in the inbox raises the count in the navigation', async () => {
  const user = userEvent.setup();
  const file = fileRecord({ originalName: 'fox.png' });
  let count = 0;
  let inbox = [file];
  workspaceShell(
    () => IDLE,
    () => {},
    {
      'trash:summary': () => ({ count, assetCount: 0, projectCount: 0 }),
      'files:list': () => pageOf(inbox),
      'tags:suggest': () => [],
      'files:trashMany': ({ fileIds }) => {
        count += fileIds.length;
        inbox = inbox.filter((f) => !fileIds.includes(f.id));
        return {
          items: fileIds.map((fileId) => ({
            fileId,
            file: { ...file, deletedAt: '2026-01-02T00:00:00.000Z' },
            error: null,
          })),
        };
      },
    },
  );
  await user.click(screen.getByRole('link', { name: /Inbox/ }));
  const listbox = await screen.findByRole('listbox', { name: 'Files' });
  const tile = within(listbox).getByText('fox.png').closest<HTMLElement>('[data-index]')!;
  expect(screen.getByRole('link', { name: 'Trash' }).textContent).toBe('Trash');
  await user.click(within(tile).getByRole('button', { name: 'File actions' }));
  await user.click(screen.getByRole('menuitem', { name: 'Delete' }));
  expect(await screen.findByRole('link', { name: 'Trash, 1 file' })).toBeTruthy();
});

it('a rename on the asset screen rewrites the gallery filter that is not mounted', async () => {
  const user = userEvent.setup();
  const summary = assetSummary({ name: 'Oak tree', tags: [tagOf('Front View')] });
  const { projectCount: _p, fileCount: _f, workflowProgress: _w, coverTags: _c, ...detail } = summary;
  const api = workspaceShell(
    () => IDLE,
    () => {},
    {
      'assets:list': () => pageOf([summary]),
      'assets:get': () => ({ ...detail, coverIsChosen: false, sources: [] }),
      'assignments:listByAsset': () => [],
      'relations:list': () => [],
      'files:list': () => pageOf([]),
      'workflows:get': () => null,
      'workflowTemplates:list': () => [],
      'tags:suggest': () => [],
      ...renameHandlers({ 'front view': 'Front View' }),
    },
  );
  await openFileFilters();
  await user.type(await screen.findByRole('combobox', { name: 'Tags' }), 'front view{Enter}');
  expect(await screen.findByRole('button', { name: 'Remove front view' })).toBeTruthy();
  const grid = await screen.findByRole('grid', { name: 'Assets' });
  await user.click((await within(grid).findByText('Oak tree')).closest<HTMLElement>('[data-index]')!);
  await screen.findByRole('group', { name: 'Asset tags' });
  await renameThroughDialog(user, 'Front View', 'Front');
  await user.click(screen.getAllByRole('link', { name: 'Assets' })[0]!);
  expect(await screen.findByRole('button', { name: 'Remove Front' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Remove front view' })).toBeNull();
  await waitFor(() =>
    expect(
      api.calls.some(
        (c) => c.channel === 'assets:list' && (c.request as { tagNames?: string[] }).tagNames?.join() === 'front',
      ),
    ).toBe(true),
  );
});

it('a dirty prompt draft asks before the main navigation leaves; cancel stays, discard leaves', async () => {
  const user = userEvent.setup();
  workspaceShell(
    () => IDLE,
    () => {},
    { 'tags:suggest': () => [], ...fakePrompts([promptDetail({ title: 'Hero' })]).handlers },
  );
  await user.click(screen.getByRole('link', { name: 'Prompts' }));
  expect(screen.getByRole('link', { name: 'Prompts' }).getAttribute('aria-current')).toBe('page');
  const listbox = await screen.findByRole('listbox', { name: 'Prompts' });
  await user.click(await within(listbox).findByText('Hero'));
  const editor = screen.getByRole('region', { name: 'Prompt' });
  const title = await within(editor).findByDisplayValue('Hero');
  await user.type(title, ' shot');

  await user.click(screen.getByRole('link', { name: 'Assets' }));
  const ask = await screen.findByRole('dialog', { name: 'Discard the unsaved changes?' });
  await user.click(within(ask).getByRole('button', { name: 'Cancel' }));
  expect(screen.getByRole('link', { name: 'Prompts' }).getAttribute('aria-current')).toBe('page');
  expect(within(editor).getByDisplayValue('Hero shot')).toBeTruthy();

  await user.click(screen.getByRole('link', { name: 'Assets' }));
  await user.click(
    within(await screen.findByRole('dialog', { name: 'Discard the unsaved changes?' })).getByRole('button', {
      name: 'Discard',
    }),
  );
  await waitFor(() => expect(screen.getByRole('link', { name: 'Assets' }).getAttribute('aria-current')).toBe('page'));
});

/** A leave target on `current` whose guard answers `agree`, recording what it was asked. */
function leaveTarget(current: View, agree = true) {
  const target = {
    current,
    confirmLeave: vi.fn(async () => agree),
    setError: vi.fn(),
    setView: vi.fn(),
  } satisfies LeaveTarget;
  return target;
}

it('opening prompt A again after the Prompts screen moved from A to B by itself asks the guard and shows A', async () => {
  // The shell still holds A: the screen switched to B internally.
  const target = leaveTarget({ name: 'prompts', id: 'A' });
  expect(await leaveTo(target, { name: 'prompts', id: 'A' })).toBe(true);
  expect(target.confirmLeave).toHaveBeenCalledTimes(1);
  expect(target.setView).toHaveBeenCalledWith({ name: 'prompts', id: 'A' });

  const held = leaveTarget({ name: 'prompts', id: 'A' }, false);
  expect(await leaveTo(held, { name: 'prompts', id: 'A' })).toBe(false);
  expect(held.setView).not.toHaveBeenCalled();
});

it('a navigation without an item to the screen shown already changes nothing and asks nothing', async () => {
  for (const current of [{ name: 'prompts' }, { name: 'prompts', id: 'A' }, { name: 'jobs' }] as View[]) {
    const target = leaveTarget(current);
    const view = { name: current.name } as View;
    expect(await leaveTo(target, view)).toBe(true);
    expect(target.confirmLeave).not.toHaveBeenCalled();
    expect(target.setView).not.toHaveBeenCalled();
    expect(target.setError).toHaveBeenCalledWith(null);
  }
});

it('choosing Prompts while the prompts screen shows asks nothing and keeps the draft', async () => {
  const user = userEvent.setup();
  workspaceShell(
    () => IDLE,
    () => {},
    { 'tags:suggest': () => [], ...fakePrompts([promptDetail({ title: 'Hero' })]).handlers },
  );
  await user.click(screen.getByRole('link', { name: 'Prompts' }));
  const listbox = await screen.findByRole('listbox', { name: 'Prompts' });
  await user.click(await within(listbox).findByText('Hero'));
  const editor = screen.getByRole('region', { name: 'Prompt' });
  await user.type(await within(editor).findByDisplayValue('Hero'), ' shot');

  await user.click(screen.getByRole('link', { name: 'Prompts' }));
  expect(screen.queryByRole('dialog', { name: 'Discard the unsaved changes?' })).toBeNull();
  expect(within(editor).getByDisplayValue('Hero shot')).toBeTruthy();
});

it('merging an asset opened from the gallery shows the target and leaves no selection on the source', async () => {
  const user = userEvent.setup();
  const type = {
    id: nextId(),
    key: 'prop',
    name: 'Prop',
    sortOrder: 0,
    builtIn: true,
    defaultWorkflowTemplateId: null,
  };
  const oak = assetSummary({ name: 'Oak tree', typeId: type.id, fileCount: 2 });
  const pine = assetSummary({ name: 'Pine', typeId: type.id });
  const detail = (id: string) => {
    const summary = id === oak.id ? oak : pine;
    return { ...summary, coverIsChosen: false, sources: [], tags: [] };
  };
  let merged = false;
  workspaceShell(
    () => IDLE,
    () => {},
    {
      'assets:list': () => pageOf(merged ? [pine] : [oak, pine]),
      'assetTypes:list': () => [type],
      'assets:get': (request: { id: string }) => detail(request.id),
      'assets:merge': () => {
        merged = true;
        return { merged: true, moved: 2, failed: 0, cancelled: false };
      },
      'assignments:listByAsset': () => [],
      'relations:list': () => [],
      'files:list': () => pageOf([]),
      'workflows:get': () => null,
      'workflowTemplates:list': () => [],
      'tags:suggest': () => [],
      'assets:findByName': () => ({ matches: [] }),
    },
  );
  await user.click(await screen.findByRole('checkbox', { name: 'Select Oak tree' }));
  expect(screen.getByText('1 selected')).toBeTruthy();
  await user.click(screen.getByText('Oak tree', { selector: '[data-index] *' }));
  await user.click(await screen.findByRole('button', { name: 'Asset actions' }));
  await user.click(screen.getByRole('menuitem', { name: 'Merge into…' }));
  const dialog = await screen.findByRole('dialog');
  await user.click(within(dialog).getByRole('combobox'));
  await user.click(await screen.findByRole('option', { name: /Pine/ }));
  await user.click(within(dialog).getByRole('button', { name: 'Merge' }));
  await screen.findByRole('heading', { name: 'Pine' });
  await user.click(screen.getAllByRole('link', { name: 'Assets' })[0]!);
  await screen.findByText('Pine', { selector: '[data-index] *' });
  expect(screen.queryByText('1 selected')).toBeNull();
});
