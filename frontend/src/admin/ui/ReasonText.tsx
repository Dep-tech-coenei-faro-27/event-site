import { useId, type Ref } from 'react';
import { ERROR_TEXT, HINT, LABEL, TEXTAREA } from './styles';

interface ReasonTextProps {
  label: string;
  hint: string;
  maxLength: number;
  value: string;
  onChange: (value: string) => void;
  ref?: Ref<HTMLTextAreaElement>;
}

/** Um motivo escrito, obrigatório, com o limite e a contagem à vista. */
export default function ReasonText({ label, hint, maxLength, value, onChange, ref }: ReasonTextProps) {
  const id = useId();
  return (
    <div className="grid gap-1.5">
      <label htmlFor={`${id}-reason`} className={LABEL}>
        {label}
      </label>
      <textarea
        id={`${id}-reason`}
        ref={ref}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        maxLength={maxLength}
        required
        aria-describedby={`${id}-hint`}
        className={TEXTAREA}
      />
      <span id={`${id}-hint`} className={HINT}>
        {hint}{' '}
        <span className={value.length >= maxLength ? ERROR_TEXT : undefined}>
          {value.length}/{maxLength}
        </span>
      </span>
    </div>
  );
}
