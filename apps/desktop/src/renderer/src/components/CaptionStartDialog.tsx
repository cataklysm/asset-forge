import { useRef, useState, type FormEvent, type MutableRefObject } from 'react';
import type { AnalysisTarget, CaptionPreview, EnqueueCaptionResult } from '@assetforge/contracts';
import {
  effectivePromptId,
  recoverMissingChoice,
  startErrorMessage,
  useAnalysisPrompts,
  type AnalysisPromptsState,
} from '../analysis-prompts-context';
import { call } from '../api';
import { useCaptionPreview } from '../hooks/useCaptionPreview';
import { useJobs } from '../jobs-context';
import {
  CANCEL_LABEL,
  CAPTION_COUNTS,
  CAPTION_FORCE_LABEL,
  CAPTION_FORCE_TITLE,
  CAPTION_NOTHING_TO_DO,
  CAPTION_START_TITLE,
  START_COUNTING,
  START_LABEL,
  START_PREVIEW_FAILED,
} from '../labels';
import { useProviderChoice } from '../provider-choice';
import { useProviders, type ProvidersState } from '../provider-context';
import { promptGate, providerGate } from '../provider-gate';
import { ALERT, BUTTON, LABEL, MUTED } from '../ui';
import { PreviewFailure } from './AnalysisStartDialog';
import { Dialog } from './Dialog';
import { ModelSelect } from './ModelSelect';
import { ProviderSelect } from './ProviderSelect';
import { Spinner } from './Spinner';
import { PromptSelect } from './PromptSelect';
import { SettingsButton } from './SettingsButton';

/** The props of `CaptionStartDialog`. */
interface Props {
  open: boolean;
  /** What to caption; nothing is previewed or started without one. */
  target: AnalysisTarget | null;
  onClose(): void;
  /** The counts of a successful start; the dialog closes right after. */
  onStarted(result: EnqueueCaptionResult): void;
  /** Shows the settings screen; the dialog closes first. */
  onOpenSettings(): void;
  /** Why the settings screen cannot be shown now (Settings is disabled with it); null when it can. */
  settingsBlocked?: string | null;
}

/**
 * How many caption jobs a start would queue: the counts already follow `force`.
 *
 * @param preview the preview counts
 * @returns the number of jobs
 */
export function captionsToQueue(preview: CaptionPreview): number {
  return preview.toCaption + preview.toReplace + preview.toPropose;
}

/**
 * Why the counts keep Start disabled.
 *
 * @param previewError the failure of the preview; null for none
 * @param counting whether the counts are not there yet
 * @param nothingToDo whether a start would queue nothing
 * @returns the reason, or null when the counts allow a start
 */
function countsBlocked(previewError: string | null, counting: boolean, nothingToDo: boolean): string | null {
  if (previewError !== null) return START_PREVIEW_FAILED;
  if (counting) return START_COUNTING;
  return nothingToDo ? CAPTION_NOTHING_TO_DO : null;
}

/** The request of one caption start. */
interface StartRequest {
  target: AnalysisTarget;
  model: string;
  providerId: string;
  force: boolean;
  promptId: string;
}

/** What a start sets and tells. */
interface StartEffects {
  startingRef: MutableRefObject<boolean>;
  setStarting(starting: boolean): void;
  setError(message: string | null): void;
  /** Drops the owner's prompt pick. */
  dropPromptChoice(): void;
  prompts: AnalysisPromptsState;
  providers: ProvidersState;
  /** Makes the jobs context poll at once. */
  refreshJobs(): void;
  onStarted(result: EnqueueCaptionResult): void;
  onClose(): void;
}

/**
 * Queues the caption jobs; on success the start is recorded and the dialog closes.
 *
 * @param effects the setters and handlers
 * @param request the request
 * @returns resolves once done; never rejects
 */
async function startCaptions(effects: StartEffects, request: StartRequest): Promise<void> {
  effects.startingRef.current = true;
  effects.setStarting(true);
  effects.setError(null);
  const { target, model, providerId, force, promptId } = request;
  try {
    const result = await call('captions:enqueue', { target, providerId, model, promptId, force });
    effects.prompts.noteUsed('caption', promptId);
    effects.providers.noteUsed(providerId);
    effects.refreshJobs();
    effects.onStarted(result);
    effects.onClose();
  } catch (error) {
    effects.setError(startErrorMessage(error));
    recoverMissingChoice(error, effects.prompts, effects.providers, effects.dropPromptChoice);
  } finally {
    effects.startingRef.current = false;
    effects.setStarting(false);
  }
}

/** The props of `CaptionCounts`. */
interface CaptionCountsProps {
  preview: CaptionPreview | null;
  previewing: boolean;
}

/**
 * The preview counts; a dash for each while they are not there, the counts read before (dimmed) while new ones
 * are read, and a spinner beside them meanwhile.
 *
 * @param props the counts and whether they are read
 * @returns the counts and the spinner
 */
function CaptionCounts({ preview, previewing }: CaptionCountsProps) {
  return (
    <div className="flex items-start gap-3">
      <dl className="grid flex-1 grid-cols-2 gap-x-4 gap-y-2">
        {CAPTION_COUNTS.map(({ key, label, title }) => (
          <div key={key} className="flex flex-col" title={title}>
            <dt className={LABEL}>{label}</dt>
            <dd className={`text-lg tabular-nums ${preview === null || previewing ? MUTED : 'text-text'}`}>
              {preview === null ? '–' : preview[key]}
            </dd>
          </div>
        ))}
      </dl>
      <Spinner busy={previewing} />
    </div>
  );
}

/**
 * Starts caption jobs for a target: a vision provider (the one used last preselected), its Image to prompt
 * model, a caption prompt (the one used last preselected), the preview counts, "Replace existing captions"
 * (`force`) and Start, which sends `captions:enqueue`.
 *
 * @param props the target, whether it is open and the handlers
 * @returns the dialog
 */
export function CaptionStartDialog({
  open,
  target,
  onClose,
  onStarted,
  onOpenSettings,
  settingsBlocked = null,
}: Props) {
  const providers = useProviders();
  const prompts = useAnalysisPrompts();
  const jobs = useJobs();
  // A caption is prose like Image to prompt: the entry's Image to prompt model is preselected.
  const choice = useProviderChoice('prompt', open ? 'open' : null);
  const { providerId, model } = choice;
  const [promptChoice, setPromptChoice] = useState<string | null>(null);
  const [force, setForce] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const startingRef = useRef(false);

  // Every opening starts from the stored defaults with nothing carried over.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setPromptChoice(null);
      setForce(false);
      setError(null);
    }
  }

  const promptId = effectivePromptId(prompts, 'caption', promptChoice);
  const { preview, previewing, previewError, retry } = useCaptionPreview(open, target, providerId, force);

  const nothingToDo = preview !== null && captionsToQueue(preview) === 0;
  const { blocked: providerBlocked, offerSettings } = providerGate(providers, providerId, model, 'prompt');
  const blocked =
    providerBlocked ??
    promptGate(prompts, promptId, 'caption') ??
    countsBlocked(previewError, previewing || preview === null, nothingToDo);
  const canStart = blocked === null && !starting && target !== null;

  /**
   * Starts the jobs unless a start is in flight or cannot start.
   *
   * @param event the form submit
   */
  function start(event?: FormEvent) {
    event?.preventDefault();
    if (startingRef.current || !canStart || target === null) return;
    if (providerId === null || model === null || promptId === null) return;
    const effects: StartEffects = {
      startingRef,
      setStarting,
      setError,
      dropPromptChoice: () => setPromptChoice(null),
      prompts,
      providers,
      refreshJobs: jobs.refresh,
      onStarted,
      onClose,
    };
    void startCaptions(effects, { target, model, providerId, force, promptId });
  }

  /** Cancel, Esc and the backdrop; ignored while a start is in flight, which closes by itself. */
  function close() {
    if (startingRef.current) return;
    onClose();
  }

  /** Ignored while a start is in flight or the settings cannot be shown. */
  function openSettings() {
    if (startingRef.current || settingsBlocked !== null) return;
    onClose();
    onOpenSettings();
  }

  return (
    <Dialog open={open} title={CAPTION_START_TITLE} onClose={close}>
      <form className="flex flex-col gap-4" onSubmit={(event) => start(event)}>
        {error !== null && (
          <p role="alert" className={ALERT}>
            {error}
          </p>
        )}
        {previewError !== null && <PreviewFailure message={previewError} starting={starting} onRetry={retry} />}
        <ProviderSelect value={providerId} onChange={choice.setProvider} disabled={starting} />
        <ModelSelect
          providerId={providerId}
          purpose="prompt"
          value={model}
          onChange={choice.setModel}
          disabled={starting || providerId === null}
        />
        <PromptSelect purpose="caption" value={promptId} onChange={setPromptChoice} disabled={starting} />
        <CaptionCounts preview={preview} previewing={previewing} />
        <label className="flex items-center gap-2 text-sm" title={CAPTION_FORCE_TITLE}>
          <input
            type="checkbox"
            checked={force}
            disabled={starting}
            onChange={(event) => setForce(event.target.checked)}
          />
          {CAPTION_FORCE_LABEL}
        </label>
        <div className="flex justify-end gap-2">
          {offerSettings && <SettingsButton blocked={settingsBlocked} onClick={openSettings} />}
          <button type="button" className={BUTTON} disabled={starting} onClick={close}>
            {CANCEL_LABEL}
          </button>
          <button type="submit" className={BUTTON} disabled={!canStart} title={blocked ?? undefined}>
            {START_LABEL}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
