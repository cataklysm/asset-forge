import { useId } from 'react';
import { INPUT, LABEL } from '../ui';

/** Props of one labelled profile input. */
interface Props {
  label: string;
  title?: string;
  value: string;
  readOnly: boolean;
  numeric?: boolean;
  onChange(value: string): void;
}

/** A labelled profile input with stable identity and optional numeric keyboard hints. */
export function Field({ label, title, value, readOnly, numeric = false, onChange }: Props) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      <input
        id={id}
        type="text"
        className={INPUT}
        title={title}
        spellCheck={false}
        inputMode={numeric ? 'decimal' : undefined}
        value={value}
        readOnly={readOnly}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}
