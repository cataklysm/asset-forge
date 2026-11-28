import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type {
  AnalysisTarget,
  CaptionPreview,
  EnqueueCaptionResult,
  IpcRequest,
  JobSummary,
  ListModelsResult,
  ProviderView,
} from '@assetforge/contracts';
import { expect, it, vi } from 'vitest';
import { AnalysisPromptsProvider, useAnalysisPrompts } from '../../src/renderer/src/analysis-prompts-context';
import { CaptionStartDialog } from '../../src/renderer/src/components/CaptionStartDialog';
import { JobsProvider } from '../../src/renderer/src/jobs-context';
import { CAPTION_FORCE_TITLE, CAPTION_NOTHING_TO_DO, PROMPTS_LOAD_FAILED } from '../../src/renderer/src/labels';
import { ProviderSettingsProvider } from '../../src/renderer/src/provider-context';
import {
  fakeAnalysisPrompts,
  fakeError,
  fakeProviders,
  installFakeApi,
  providerView,
  type FakeHandlers,
} from './fake-api';
import { captionPrompt, imagePrompt, taggingPrompt } from './fixtures';

const CAPTION_DEFAULT = captionPrompt({ name: 'Default' });
const CAPTION_SHORT = captionPrompt({ name: 'Short' });
const PROMPTS = [taggingPrompt(), imagePrompt(), CAPTION_DEFAULT, CAPTION_SHORT];

const CONFIGURED: ProviderView = providerView({ name: 'Local', taggingModel: 'vision-b', promptModel: 'vision-a' });

const MODELS: ListModelsResult = {
  ok: true,
  models: [
    { name: 'vision-a', vision: true },
    { name: 'vision-b', vision: true },
  ],
};

const IDLE: JobSummary = {
  queued: 0,
  running: 0,
  waiting: 0,
  failed: 0,
  cancelled: 0,
  succeeded: 0,
  changes: 0,
  paused: [],
  pausedHosts: [],
};

const PREVIEW: CaptionPreview = {
  toCaption: 5,
  toReplace: 0,
  toPropose: 0,
  alreadyCaptioned: 4,
  alreadyQueued: 2,
  notAnalysable: 1,
};
const FORCED: CaptionPreview = {
  toCaption: 5,
  toReplace: 3,
  toPropose: 1,
  alreadyCaptioned: 0,
  alreadyQueued: 2,
  notAnalysable: 1,
};
const NOTHING: CaptionPreview = { ...PREVIEW, toCaption: 0 };

const ENQUEUED: EnqueueCaptionResult = {
  enqueued: 5,
  skipped: { notFound: 0, notAnalysable: 1, alreadyQueued: 2, alreadyCaptioned: 4 },
};

const target = (): AnalysisTarget => ({ kind: 'asset', assetId: '00000000-0000-4000-8000-0000000000aa' });

type PreviewRequest = IpcRequest<'captions:preview'>;

function install(handlers: FakeHandlers = {}, lastCaption: string | null = CAPTION_SHORT.id) {
  return installFakeApi({
    ...fakeAnalysisPrompts({ prompts: PROMPTS, lastUsed: { tagging: null, imagePrompt: null, caption: lastCaption } })
      .handlers,
    ...fakeProviders({ providers: [CONFIGURED], lastUsedId: CONFIGURED.id }, { [CONFIGURED.id]: MODELS }).handlers,
    'jobs:summary': () => IDLE,
    'captions:preview': (request: PreviewRequest) => (request.force ? FORCED : PREVIEW),
    'captions:enqueue': () => ENQUEUED,
    ...handlers,
  });
}

const callsOf = (api: ReturnType<typeof installFakeApi>, channel: string) =>
  api.calls.filter((c) => c.channel === channel).map((c) => c.request);

let lastUsedCaption: () => string | null = () => null;

/** Reads the caption prompt used last of the surrounding context. */
function LastUsedProbe() {
  const prompts = useAnalysisPrompts();
  lastUsedCaption = () => prompts.lastUsed.caption;
  return null;
}

function renderDialog() {
  const onClose = vi.fn();
  const onStarted = vi.fn();
  render(
    <JobsProvider>
      <ProviderSettingsProvider>
        <AnalysisPromptsProvider>
          <LastUsedProbe />
          <CaptionStartDialog
            open
            target={target()}
            onClose={onClose}
            onStarted={onStarted}
            onOpenSettings={() => {}}
          />
        </AnalysisPromptsProvider>
      </ProviderSettingsProvider>
    </JobsProvider>,
  );
  return { onClose, onStarted };
}

const modelSelect = () => screen.getByRole('combobox', { name: 'Prompt model' }) as HTMLSelectElement;
const promptSelect = () => screen.getByRole('combobox', { name: 'Prompt' }) as HTMLSelectElement;
const startButton = () => screen.getByRole('button', { name: 'Start' }) as HTMLButtonElement;
const forceBox = () => screen.getByRole('checkbox', { name: 'Replace existing captions' }) as HTMLInputElement;
const count = (label: string) => screen.getByText(label).nextElementSibling?.textContent;

async function shown(preview: CaptionPreview = PREVIEW) {
  await waitFor(() => expect(count('To caption')).toBe(String(preview.toCaption)));
  await waitFor(() => expect(count('To replace')).toBe(String(preview.toReplace)));
}

it('the start dialog preselects the entry’s Image to prompt model and the caption prompt used last', async () => {
  install();
  renderDialog();
  await shown();
  expect(modelSelect().value).toBe('vision-a');
  await waitFor(() => expect(promptSelect().value).toBe(CAPTION_SHORT.id));
  const offered = [...promptSelect().options].map((option) => option.value);
  expect(offered).toEqual([CAPTION_DEFAULT.id, CAPTION_SHORT.id]);
});

it('the counts follow Replace existing captions and show all six', async () => {
  const api = install();
  renderDialog();
  await shown();
  expect(count('Already captioned')).toBe('4');
  expect(count('Already queued')).toBe('2');
  expect(count('Not analysable')).toBe('1');
  await userEvent.click(forceBox());
  await shown(FORCED);
  expect(count('To propose')).toBe('1');
  expect(callsOf(api, 'captions:preview')).toEqual([
    { target: target(), providerId: CONFIGURED.id, force: false },
    { target: target(), providerId: CONFIGURED.id, force: true },
  ]);
});

it('Start is disabled while nothing would be enqueued', async () => {
  install({ 'captions:preview': (request: PreviewRequest) => (request.force ? FORCED : NOTHING) });
  renderDialog();
  await shown(NOTHING);
  expect(startButton().disabled).toBe(true);
  expect(startButton().title).toBe(CAPTION_NOTHING_TO_DO);
  await userEvent.click(forceBox());
  await shown(FORCED);
  expect(startButton().disabled).toBe(false);
});

it('the Replace existing captions tooltip says hand-written ones get a proposal', async () => {
  install();
  renderDialog();
  await shown();
  const label = forceBox().closest('label')!;
  expect(label.title).toBe(CAPTION_FORCE_TITLE);
  expect(label.title).toMatch(/hand-written captions get a proposal/);
});

it('Start sends captions:enqueue with target, providerId, model, promptId and force, notes the prompt with purpose caption and refreshes the jobs', async () => {
  const api = install({}, null);
  const { onClose, onStarted } = renderDialog();
  await shown();
  await waitFor(() => expect(promptSelect().value).toBe(CAPTION_DEFAULT.id));
  await userEvent.selectOptions(promptSelect(), CAPTION_SHORT.id);
  await userEvent.click(forceBox());
  await shown(FORCED);
  const polls = callsOf(api, 'jobs:summary').length;
  await userEvent.click(startButton());
  await waitFor(() => expect(onStarted).toHaveBeenCalledWith(ENQUEUED));
  expect(onClose).toHaveBeenCalled();
  expect(callsOf(api, 'captions:enqueue')).toEqual([
    { target: target(), providerId: CONFIGURED.id, model: 'vision-a', promptId: CAPTION_SHORT.id, force: true },
  ]);
  expect(lastUsedCaption()).toBe(CAPTION_SHORT.id);
  await waitFor(() => expect(callsOf(api, 'jobs:summary').length).toBeGreaterThan(polls));
});

it('a refused start shows its message and keeps the dialog open', async () => {
  install({
    'captions:enqueue': () => {
      throw fakeError('invalid_operation', 'Something is wrong');
    },
  });
  const { onClose, onStarted } = renderDialog();
  await shown();
  await userEvent.click(startButton());
  expect((await screen.findByRole('alert')).textContent).toBe('Something is wrong');
  expect(onStarted).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
});

it('the provider gate blocks the start without a model', async () => {
  installFakeApi({
    ...fakeAnalysisPrompts({ prompts: PROMPTS }).handlers,
    ...fakeProviders(
      { providers: [{ ...CONFIGURED, promptModel: null }], lastUsedId: CONFIGURED.id },
      { [CONFIGURED.id]: MODELS },
    ).handlers,
    'jobs:summary': () => IDLE,
    'captions:preview': () => PREVIEW,
  });
  renderDialog();
  await shown();
  expect(modelSelect().value).toBe('');
  expect(startButton().disabled).toBe(true);
  expect(startButton().title).not.toBe('');
});

it('the prompt gate blocks the start when the prompts cannot be read', async () => {
  install({
    'analysisPrompts:list': () => {
      throw fakeError('internal_error');
    },
  });
  renderDialog();
  await shown();
  await waitFor(() => expect(startButton().title).toBe(PROMPTS_LOAD_FAILED));
  expect(startButton().disabled).toBe(true);
});
