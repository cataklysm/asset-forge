import { VISION_TIMEOUT_MAX_SECONDS, VISION_TIMEOUT_MIN_SECONDS } from '@assetforge/contracts';
import { TIMEOUT_LABEL, TIMEOUT_TITLE } from '../labels';
import {
  extraMessageOf,
  maxTokensOf,
  parallelRequestsOf,
  temperatureOf,
  timeoutOf,
  type ProviderDraft,
} from '../provider-draft';
import { BORDER, FOCUS } from '../ui';
import { NumberField } from './NumberField';
import { VisionOptions } from './ProviderFields';

/** Advanced controls edit the same draft as the connection and model fields. */
interface Props {
  draft: ProviderDraft;
  locked: boolean;
  update(patch: Partial<ProviderDraft>): void;
}

/** Request tuning stays out of the initial setup, but invalid stored options remain visible.
 * @param props the draft and its update handler
 * @returns the advanced disclosure
 */
export function ProviderAdvanced(props: Props) {
  const { draft, locked, update } = props;
  const extraMessage = extraMessageOf(draft);
  const invalid =
    timeoutOf(draft.timeout) === null ||
    (draft.kind !== 'venice' &&
      (temperatureOf(draft.temperature) === null ||
        parallelRequestsOf(draft.parallelRequests) === null ||
        maxTokensOf(draft.maxTokens) === undefined ||
        extraMessage !== null));
  return (
    <details className={`rounded-control border ${BORDER}`} open={invalid || undefined}>
      <summary className={`cursor-pointer rounded-control px-3 py-2.5 text-sm font-medium ${FOCUS}`}>
        Advanced options
      </summary>
      <div className={`grid gap-4 border-t p-3 min-[1100px]:grid-cols-2 ${BORDER}`}>
        <NumberField
          title={TIMEOUT_TITLE}
          label={TIMEOUT_LABEL}
          min={VISION_TIMEOUT_MIN_SECONDS}
          max={VISION_TIMEOUT_MAX_SECONDS}
          step={1}
          value={draft.timeout}
          disabled={locked}
          invalid={timeoutOf(draft.timeout) === null}
          onChange={(timeout) => update({ timeout })}
        />
        {draft.kind !== 'venice' && (
          <VisionOptions draft={draft} locked={locked} extraMessage={extraMessage} update={update} />
        )}
      </div>
    </details>
  );
}
