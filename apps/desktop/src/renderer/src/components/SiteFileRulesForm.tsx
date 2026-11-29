import { SITE_MAX_FILE_RULES, type SiteFileRule } from '@assetforge/contracts';
import { SITE_FILE_RULE_TEXT } from '../labels';
import { BUTTON, FOCUS, LABEL } from '../ui';
import { Field } from './SiteProfileField';

/** Editable detail rules and the legacy direct expression used until rules are enabled. */
interface Props {
  rules: readonly SiteFileRule[];
  file: string;
  locked: boolean;
  onChange(rules: SiteFileRule[]): void;
}

/** Independent extraction cards with an optional click step and a result used as the wait condition. */
export function SiteFileRulesForm({ rules, file, locked, onChange }: Props) {
  /** Changes one card without mutating the saved profile. */
  function change(index: number, patch: Partial<SiteFileRule>): void {
    onChange(rules.map((rule, position) => (position === index ? { ...rule, ...patch } : rule)));
  }
  return (
    <div className="flex flex-col gap-3">
      {rules.length > 0 && <p className="text-xs text-muted">{SITE_FILE_RULE_TEXT.hint}</p>}
      {rules.map((rule, index) => (
        <fieldset key={index} className="flex min-w-0 flex-col gap-2 rounded-lg border border-line p-3">
          <legend className={LABEL}>Extraction rule {index + 1}</legend>
          <Field
            label={SITE_FILE_RULE_TEXT.result}
            title={SITE_FILE_RULE_TEXT.resultHint}
            value={rule.xpath}
            readOnly={locked}
            onChange={(xpath) => change(index, { xpath })}
          />
          <label className="inline-flex items-center gap-2 text-sm text-text" title={SITE_FILE_RULE_TEXT.clickHint}>
            <input
              type="checkbox"
              className={FOCUS}
              checked={rule.clickBeforeExtraction}
              disabled={locked}
              onChange={(event) => change(index, { clickBeforeExtraction: event.target.checked })}
            />
            {SITE_FILE_RULE_TEXT.click}
          </label>
          {rule.clickBeforeExtraction && (
            <Field
              label={SITE_FILE_RULE_TEXT.clickXPath}
              title={SITE_FILE_RULE_TEXT.clickHint}
              value={rule.clickXPath}
              readOnly={locked}
              onChange={(clickXPath) => change(index, { clickXPath })}
            />
          )}
          <button
            type="button"
            className={`${BUTTON} self-end`}
            disabled={locked}
            onClick={() => onChange(rules.filter((_, position) => position !== index))}
          >
            {SITE_FILE_RULE_TEXT.remove}
          </button>
        </fieldset>
      ))}
      <button
        type="button"
        className={`${BUTTON} self-start`}
        disabled={locked || rules.length >= SITE_MAX_FILE_RULES}
        onClick={() =>
          onChange([...rules, { xpath: rules.length === 0 ? file : '', clickBeforeExtraction: false, clickXPath: '' }])
        }
      >
        {SITE_FILE_RULE_TEXT.add}
      </button>
    </div>
  );
}
