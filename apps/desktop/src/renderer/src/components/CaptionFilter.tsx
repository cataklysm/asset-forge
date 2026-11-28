import type { FileListFilter } from '@assetforge/contracts';
import { CAPTION_FILTER_LABEL, CAPTION_FILTER_OPTIONS, type CaptionFilterValue } from '../labels';
import { SELECT } from '../ui';

// The Caption filter of a file list: any, missing, present or a caption proposal waiting.

export type { CaptionFilterValue };

/**
 * The part of a `files:list` request a Caption filter value adds; also part of the read of chosen ids.
 *
 * @param value the chosen value
 * @returns `caption` for missing and present, `hasCaptionProposal` for a proposal, nothing for any
 */
export function captionListRequest(value: CaptionFilterValue): {
  caption?: 'missing' | 'present';
  hasCaptionProposal?: true;
} {
  if (value === 'proposal') return { hasCaptionProposal: true };
  return value === '' ? {} : { caption: value };
}

/**
 * The part of a target filter a Caption filter value adds: the proposal filter is a list filter only, never part of
 * a target.
 *
 * @param value the chosen value
 * @returns `caption` for missing and present, else nothing
 */
export function captionTargetFilter(value: CaptionFilterValue): Pick<FileListFilter, 'caption'> {
  return value === 'missing' || value === 'present' ? { caption: value } : {};
}

/** The props of the Caption filter. */
interface CaptionFilterProps {
  /** The chosen value. */
  value: CaptionFilterValue;
  /** Receives another value. */
  onChange(value: CaptionFilterValue): void;
}

/**
 * The Caption filter select.
 *
 * @param props the value and the change handler
 * @returns the select
 */
export function CaptionFilter({ value, onChange }: CaptionFilterProps) {
  const chosen = CAPTION_FILTER_OPTIONS.find((option) => option.value === value);
  return (
    <select
      className={SELECT}
      aria-label={CAPTION_FILTER_LABEL}
      title={`${CAPTION_FILTER_LABEL}: ${chosen?.title ?? ''}`}
      value={value}
      onChange={(event) =>
        onChange(CAPTION_FILTER_OPTIONS.find((option) => option.value === event.target.value)?.value ?? '')
      }
    >
      {CAPTION_FILTER_OPTIONS.map((option) => (
        <option key={option.value} value={option.value} title={option.title}>
          {option.label}
        </option>
      ))}
    </select>
  );
}
