import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import {
  CAPTION_CHANGED_MESSAGE,
  type CaptionView,
  type FileCaption,
  type FileRecord,
  type JobSummary,
} from '@assetforge/contracts';
import { afterEach, expect, it, vi } from 'vitest';
import type { ViewerList } from '../../src/renderer/src/components/FileBrowser';
import { FileDetailDialog } from '../../src/renderer/src/components/FileDetailDialog';
import type { FileActionContext } from '../../src/renderer/src/file-actions';
import { JOB_POLL_MS, JobsProvider } from '../../src/renderer/src/jobs-context';
import { fakeCaptions, fakeError, installFakeApi, noChanges, type FakeHandlers } from './fake-api';
import { fileRecord, nonImageRecord, trashedRecord } from './fixtures';

afterEach(() => {
  vi.useRealTimers();
});

const IDLE: JobSummary = {
  queued: 0,
  running: 0,
  waiting: 0,
  failed: 0,
  cancelled: 0,
  succeeded: 0,
  changes: 1,
  paused: [],
  pausedHosts: [],
};

function aiCaption(p: Partial<CaptionView> = {}): CaptionView {
  return {
    text: 'A red fox in the snow',
    origin: 'ai',
    providerName: 'Local',
    model: 'qwen-vl',
    promptName: 'Default',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...p,
  };
}

function manualCaption(text = 'My own words'): CaptionView {
  return {
    text,
    origin: 'manual',
    providerName: null,
    model: null,
    promptName: null,
    updatedAt: '2026-01-02T00:00:00.000Z',
  };
}

const PROPOSAL: FileCaption['proposal'] = {
  text: 'A fox',
  providerName: 'Local',
  model: 'qwen-vl',
  promptName: 'Default',
  createdAt: '2026-01-03T00:00:00.000Z',
};

/** The dialog over `files`, stepping through them; Delete moves the shown file out and shows the next one. */
function Harness(props: { files: FileRecord[]; actions?: Partial<FileActionContext>; onClosed?(): void }) {
  const [files, setFiles] = useState(props.files);
  const [index, setIndex] = useState(0);
  const [open, setOpen] = useState(true);
  const file = files[index];
  if (!open || file === undefined) return <p>closed</p>;
  const list: ViewerList = {
    total: files.length,
    index,
    slot: (i) => (files[i] === undefined ? { kind: 'placeholder' } : { kind: 'loaded', item: files[i]! }),
    show: (i) => setIndex(Math.max(0, Math.min(files.length - 1, i))),
    want: () => {},
  };
  const actions: FileActionContext = {
    cover: null,
    onDelete: () => setFiles((current) => current.filter((f) => f.id !== file.id)),
    ...props.actions,
  };
  return (
    <FileDetailDialog
      file={file}
      asset={null}
      actions={actions}
      roleControl={null}
      onFileChange={() => {}}
      onMeasured={() => {}}
      list={list}
      onClose={() => {
        setOpen(false);
        props.onClosed?.();
      }}
    />
  );
}

function install(seed: Record<string, Partial<FileCaption>> = {}, handlers: FakeHandlers = {}) {
  const captions = fakeCaptions(seed);
  const api = installFakeApi({ 'tags:suggest': () => [], ...captions.handlers, ...handlers });
  return { api, captions };
}

const field = () => screen.getByRole('textbox', { name: 'Caption' }) as HTMLTextAreaElement;
const section = () => screen.getByRole('region', { name: 'Caption' });

it('the section shows only for files that can carry a caption; read-only for a trashed file', async () => {
  const image = fileRecord({ originalName: 'a.png' });
  const { api } = install({ [image.id]: { caption: aiCaption() } });
  const { unmount } = render(<Harness files={[image]} />);
  await waitFor(() => expect(field().value).toBe('A red fox in the snow'));
  expect(field().readOnly).toBe(false);
  unmount();

  for (const file of [
    nonImageRecord('notes.pdf'),
    fileRecord({ status: 'pending' }),
    fileRecord({ status: 'failed', error: 'Import failed' }),
  ]) {
    api.calls.length = 0;
    const { unmount: drop } = render(<Harness files={[file]} />);
    await screen.findByRole('dialog');
    expect(screen.queryByRole('region', { name: 'Caption' })).toBeNull();
    expect(api.calls.some((c) => c.channel === 'captions:get')).toBe(false);
    drop();
  }

  const trashed = trashedRecord({ originalName: 't.png' });
  install({ [trashed.id]: { caption: aiCaption(), proposal: PROPOSAL } });
  render(<Harness files={[trashed]} />);
  await waitFor(() => expect(field().value).toBe('A red fox in the snow'));
  expect(field().readOnly).toBe(true);
  const buttons = within(section())
    .getAllByRole('button')
    .map((b) => b.textContent);
  expect(buttons).toEqual(['Copy']);
});

it('Save is enabled only when the text changed and sends the base of the loaded caption', async () => {
  const user = userEvent.setup();
  const file = fileRecord();
  const { api, captions } = install({ [file.id]: { caption: aiCaption() } });
  render(<Harness files={[file]} />);
  await waitFor(() => expect(field().value).toBe('A red fox in the snow'));
  const save = within(section()).getByRole('button', { name: 'Save' });
  expect(save).toHaveProperty('disabled', true);
  expect(save.title).toBe('Save the caption; an empty text removes it');

  await user.type(field(), ', at dusk');
  expect(save).toHaveProperty('disabled', false);
  await user.click(save);
  await waitFor(() => expect(save).toHaveProperty('disabled', true));
  expect(api.calls.find((c) => c.channel === 'captions:save')?.request).toEqual({
    fileId: file.id,
    text: 'A red fox in the snow, at dusk',
    baseUpdatedAt: '2026-01-01T00:00:00.000Z',
  });
  expect(captions.state.captions[file.id]?.caption?.origin).toBe('manual');
  await within(section()).findByText('Manual');

  // An empty text removes the caption.
  await user.clear(field());
  await user.click(save);
  await waitFor(() => expect(captions.state.captions[file.id]?.caption).toBeNull());
  const saves = api.calls.filter((c) => c.channel === 'captions:save');
  expect(saves.at(-1)?.request).toMatchObject({ text: '' });
  expect((saves.at(-1)?.request as { baseUpdatedAt: string }).baseUpdatedAt).not.toBe('2026-01-01T00:00:00.000Z');
  await waitFor(() => expect(within(section()).queryByText('Manual')).toBeNull());
});

it('a file without a caption saves against null', async () => {
  const user = userEvent.setup();
  const file = fileRecord();
  const { api } = install();
  render(<Harness files={[file]} />);
  await waitFor(() => expect(field().disabled).toBe(false));
  await user.type(field(), 'New words');
  await user.click(within(section()).getByRole('button', { name: 'Save' }));
  await waitFor(() =>
    expect(api.calls.find((c) => c.channel === 'captions:save')?.request).toEqual({
      fileId: file.id,
      text: 'New words',
      baseUpdatedAt: null,
    }),
  );
});

it('a failed first read shows Retry beside the alert; Retry reads again and loads the caption', async () => {
  const user = userEvent.setup();
  const file = fileRecord();
  const captions = fakeCaptions({ [file.id]: { caption: aiCaption() } });
  let fail = true;
  const api = installFakeApi({
    'tags:suggest': () => [],
    ...captions.handlers,
    'captions:get': (request) => {
      if (fail) throw fakeError('storage_unreachable');
      return captions.handlers['captions:get'](request);
    },
  });
  render(<Harness files={[file]} />);
  expect((await within(section()).findByRole('alert')).textContent).not.toBe('');
  expect(field().disabled).toBe(true);
  const retry = within(section()).getByRole('button', { name: 'Retry' });

  fail = false;
  await user.click(retry);
  await waitFor(() => expect(field().value).toBe('A red fox in the snow'));
  expect(within(section()).queryByRole('alert')).toBeNull();
  expect(within(section()).queryByRole('button', { name: 'Retry' })).toBeNull();
  expect(api.calls.filter((c) => c.channel === 'captions:get')).toHaveLength(2);
});

it('a save refused as changed keeps the text and shows the message', async () => {
  const user = userEvent.setup();
  const file = fileRecord();
  install(
    { [file.id]: { caption: aiCaption() } },
    {
      'captions:save': () => {
        throw fakeError('invalid_operation', CAPTION_CHANGED_MESSAGE);
      },
    },
  );
  render(<Harness files={[file]} />);
  await waitFor(() => expect(field().value).toBe('A red fox in the snow'));
  await user.type(field(), '!');
  await user.click(within(section()).getByRole('button', { name: 'Save' }));
  expect((await within(section()).findByRole('alert')).textContent).toBe(CAPTION_CHANGED_MESSAGE);
  expect(field().value).toBe('A red fox in the snow!');
  expect(within(section()).getByRole('button', { name: 'Save' })).toHaveProperty('disabled', false);
});

it('after a refused save the next Save sends the new base', async () => {
  const user = userEvent.setup();
  const file = fileRecord();
  const { api, captions } = install({ [file.id]: { caption: aiCaption() } });
  render(<Harness files={[file]} />);
  await waitFor(() => expect(field().value).toBe('A red fox in the snow'));
  // A caption job writes a new caption while the owner types.
  const written = manualCaption('Written meanwhile');
  captions.state.captions[file.id] = { caption: written, proposal: PROPOSAL };
  await user.type(field(), '!');
  await user.click(within(section()).getByRole('button', { name: 'Save' }));
  expect((await within(section()).findByRole('alert')).textContent).toBe(CAPTION_CHANGED_MESSAGE);
  // The base follows the stored caption (origin mark, proposal), the typed text and the message stay.
  await within(section()).findByText('Manual');
  await within(section()).findByRole('button', { name: 'Review caption' });
  expect(field().value).toBe('A red fox in the snow!');
  expect(within(section()).getByRole('alert').textContent).toBe(CAPTION_CHANGED_MESSAGE);

  await user.click(within(section()).getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(captions.state.captions[file.id]?.caption?.text).toBe('A red fox in the snow!'));
  const saves = api.calls.filter((c) => c.channel === 'captions:save');
  expect(saves.map((c) => (c.request as { baseUpdatedAt: string | null }).baseUpdatedAt)).toEqual([
    '2026-01-01T00:00:00.000Z',
    written.updatedAt,
  ]);
});

it('the origin mark: AI in the AI colour with provider, model and prompt in the tooltip; Manual', async () => {
  const ai = fileRecord();
  install({ [ai.id]: { caption: aiCaption() } });
  const { unmount } = render(<Harness files={[ai]} />);
  const mark = await within(section()).findByText('AI');
  expect(mark.className).toContain('text-ai');
  expect(mark.title).toBe('Written by Local with qwen-vl, prompt Default');
  unmount();

  const manual = fileRecord();
  install({ [manual.id]: { caption: manualCaption() } });
  render(<Harness files={[manual]} />);
  const marks = await screen.findAllByText('Manual');
  expect(marks.at(-1)!.title).toBe('Written or edited by hand');
  expect(marks.at(-1)!.className).not.toContain('text-ai');
});

it('copy writes the text to the clipboard', async () => {
  const user = userEvent.setup();
  const write = vi.spyOn(navigator.clipboard, 'writeText');
  const file = fileRecord();
  install({ [file.id]: { caption: aiCaption() } });
  render(<Harness files={[file]} />);
  await waitFor(() => expect(field().value).toBe('A red fox in the snow'));
  await user.click(within(section()).getByRole('button', { name: 'Copy' }));
  expect(write).toHaveBeenCalledWith('A red fox in the snow');
});

it('Generate opens the caption start dialog for this one file; Review caption shows while a proposal waits', async () => {
  const user = userEvent.setup();
  const onCaption = vi.fn();
  const plain = fileRecord();
  const waiting = fileRecord({ hasCaptionProposal: true });
  install({ [waiting.id]: { caption: manualCaption(), proposal: PROPOSAL } });
  const { unmount } = render(<Harness files={[plain]} actions={{ onCaption }} />);
  await waitFor(() => expect(field().disabled).toBe(false));
  expect(within(section()).queryByRole('button', { name: 'Review caption' })).toBeNull();
  await user.click(within(section()).getByRole('button', { name: 'Generate' }));
  expect(onCaption).toHaveBeenCalledTimes(1);
  unmount();

  render(<Harness files={[waiting]} actions={{ onCaption, analysisBlocked: 'No vision provider' }} />);
  const review = await within(section()).findByRole('button', { name: 'Review caption' });
  expect(review.title).toBe('Compare the caption proposal with the caption');
  const generate = within(section()).getByRole('button', { name: 'Generate' });
  expect(generate).toHaveProperty('disabled', true);
  expect(generate.title).toBe('No vision provider');
  // The header carries the caption marker.
  expect(within(screen.getByRole('heading', { level: 2 })).getByRole('img', { name: 'Caption proposal' })).toBeTruthy();
});

it('Review caption opens the review; Accept puts the proposal into the field', async () => {
  const user = userEvent.setup();
  const waiting = fileRecord({ hasCaptionProposal: true });
  install({ [waiting.id]: { caption: manualCaption(), proposal: PROPOSAL } });
  render(<Harness files={[waiting]} />);
  await waitFor(() => expect(field().value).toBe('My own words'));
  await user.click(within(section()).getByRole('button', { name: 'Review caption' }));
  const review = await screen.findByRole('dialog', { name: 'Review caption' });
  await user.click(within(review).getByRole('button', { name: 'Accept' }));
  await waitFor(() => expect(field().value).toBe('A fox'));
  expect(screen.queryByRole('dialog', { name: 'Review caption' })).toBeNull();
  expect(within(section()).queryByRole('button', { name: 'Review caption' })).toBeNull();
});

it('Accept/Discard removes the caption marker from the dialog header', async () => {
  const user = userEvent.setup();
  const marker = () =>
    within(screen.getByRole('heading', { level: 2 })).queryByRole('img', { name: 'Caption proposal' });
  for (const decision of ['Accept', 'Discard']) {
    // The record keeps saying "proposal"; the list patch may come later or not at all under a filter.
    const waiting = fileRecord({ hasCaptionProposal: true });
    install({ [waiting.id]: { caption: manualCaption(), proposal: PROPOSAL } });
    const { unmount } = render(<Harness files={[waiting]} />);
    await waitFor(() => expect(field().value).toBe('My own words'));
    expect(marker()).not.toBeNull();
    await user.click(within(section()).getByRole('button', { name: 'Review caption' }));
    const review = await screen.findByRole('dialog', { name: 'Review caption' });
    await user.click(within(review).getByRole('button', { name: decision }));
    await waitFor(() => expect(marker(), decision).toBeNull());
    unmount();
  }
});

it('Review caption with unsaved text asks first', async () => {
  const user = userEvent.setup();
  const waiting = fileRecord({ hasCaptionProposal: true });
  install({ [waiting.id]: { caption: manualCaption(), proposal: PROPOSAL } });
  render(<Harness files={[waiting]} />);
  await waitFor(() => expect(field().value).toBe('My own words'));
  await user.type(field(), ' and more');
  await user.click(within(section()).getByRole('button', { name: 'Review caption' }));
  const question = await screen.findByRole('dialog', { name: 'Discard the unsaved changes?' });
  expect(screen.queryByRole('dialog', { name: 'Review caption' })).toBeNull();
  await user.click(within(question).getByRole('button', { name: 'Discard' }));
  expect(await screen.findByRole('dialog', { name: 'Review caption' })).toBeTruthy();
  expect(field().value).toBe('My own words');
});

it('an in-place update never replaces unsaved text', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  let summary = IDLE;
  let changes = noChanges();
  const file = fileRecord();
  const { api, captions } = install(
    { [file.id]: { caption: aiCaption() } },
    { 'jobs:summary': () => summary, 'changes:since': () => changes },
  );
  render(
    <JobsProvider>
      <Harness files={[file]} />
    </JobsProvider>,
  );
  await waitFor(() => expect(field().value).toBe('A red fox in the snow'));
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  const poll = async (fileIds: string[]) => {
    summary = { ...summary, changes: summary.changes + 1 };
    changes = noChanges({ fileIds });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(JOB_POLL_MS);
    });
  };

  // A job wrote a new AI caption: the clean field follows.
  captions.state.captions[file.id] = {
    caption: aiCaption({ text: 'A fox', updatedAt: '2026-01-05T00:00:00.000Z' }),
    proposal: null,
  };
  await poll([file.id]);
  await waitFor(() => expect(field().value).toBe('A fox'));

  // While the field holds unsaved text the update is not read at all.
  await user.type(field(), ' running');
  captions.state.captions[file.id] = {
    caption: aiCaption({ text: 'Other', updatedAt: '2026-01-06T00:00:00.000Z' }),
    proposal: null,
  };
  api.calls.length = 0;
  await poll([file.id]);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(api.calls.some((c) => c.channel === 'captions:get')).toBe(false);
  expect(field().value).toBe('A fox running');
});

it('Previous, Next, the film strip and closing ask Discard the unsaved changes? through ConfirmDialog', async () => {
  const user = userEvent.setup();
  const files = [
    fileRecord({ originalName: 'a.png' }),
    fileRecord({ originalName: 'b.png' }),
    fileRecord({ originalName: 'c.png' }),
  ];
  const onClosed = vi.fn();
  install({ [files[0]!.id]: { caption: aiCaption() } });
  render(<Harness files={files} onClosed={onClosed} />);
  await waitFor(() => expect(field().value).toBe('A red fox in the snow'));
  await user.type(field(), '!');
  const question = () => screen.queryByRole('dialog', { name: 'Discard the unsaved changes?' });

  // Next, cancelled: the text stays.
  await user.click(screen.getByRole('button', { name: 'Next file' }));
  expect(question()).not.toBeNull();
  await user.click(within(question()!).getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(question()).toBeNull());
  expect(screen.getByText('1 / 3')).toBeTruthy();
  expect(field().value).toBe('A red fox in the snow!');

  // The arrow key outside the field asks too.
  screen.getByRole('button', { name: 'Close' }).focus();
  await user.keyboard('{ArrowRight}');
  expect(question()).not.toBeNull();
  await user.keyboard('{Escape}');
  await waitFor(() => expect(question()).toBeNull());
  // Esc of the question closes only the question.
  expect(screen.getByText('1 / 3')).toBeTruthy();

  // The film strip asks; Discard steps on.
  await user.click(within(screen.getByRole('group', { name: 'Files' })).getByRole('button', { name: 'c.png' }));
  await user.click(within(question()!).getByRole('button', { name: 'Discard' }));
  await waitFor(() => expect(screen.getByText('3 / 3')).toBeTruthy());

  // Previous and Close ask on the new file only once it holds unsaved text.
  await waitFor(() => expect(field().disabled).toBe(false));
  await user.type(field(), 'typed');
  await user.click(screen.getByRole('button', { name: 'Previous file' }));
  expect(question()).not.toBeNull();
  await user.click(within(question()!).getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(question()).toBeNull());
  await user.click(screen.getByRole('button', { name: 'Close' }));
  expect(question()).not.toBeNull();
  expect(onClosed).not.toHaveBeenCalled();
  await user.click(within(question()!).getByRole('button', { name: 'Discard' }));
  await waitFor(() => expect(onClosed).toHaveBeenCalledTimes(1));
});

it('Escape on the dialog asks before unsaved text is dropped; a clean field closes at once', async () => {
  const user = userEvent.setup();
  const onClosed = vi.fn();
  const file = fileRecord();
  install();
  render(<Harness files={[file]} onClosed={onClosed} />);
  await waitFor(() => expect(field().disabled).toBe(false));
  await user.type(field(), 'x');
  screen.getByRole('button', { name: 'Close' }).focus();
  await user.keyboard('{Escape}');
  expect(screen.getByRole('dialog', { name: 'Discard the unsaved changes?' })).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Discard the unsaved changes?' })).toBeNull());
  await user.clear(field());
  screen.getByRole('button', { name: 'Close' }).focus();
  await user.keyboard('{Escape}');
  await waitFor(() => expect(onClosed).toHaveBeenCalledTimes(1));
});

it('deleting the file does not ask', async () => {
  const user = userEvent.setup();
  const files = [fileRecord({ originalName: 'a.png' }), fileRecord({ originalName: 'b.png' })];
  install();
  render(<Harness files={files} />);
  await waitFor(() => expect(field().disabled).toBe(false));
  await user.type(field(), 'unsaved');
  await user.click(screen.getByRole('button', { name: 'More' }));
  await user.click(screen.getByRole('menuitem', { name: 'Delete' }));
  await waitFor(() => expect(screen.getByRole('heading', { level: 2 }).textContent).toContain('b.png'));
  expect(screen.queryByRole('dialog', { name: 'Discard the unsaved changes?' })).toBeNull();
  await waitFor(() => expect(field().value).toBe(''));
});
