import { useId, type Ref } from 'react';
import { INPUT, LABEL } from './styles';

interface TextFieldProps {
  label: string;
  value: string;
  maxLength: number;
  onChange: (value: string) => void;
  inputRef?: Ref<HTMLInputElement>;
  placeholder?: string;
}

/** Uma linha de texto com o rótulo por cima. */
export default function TextField({ label, value, maxLength, onChange, inputRef, placeholder }: TextFieldProps) {
  const id = useId();
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      <input
        id={id}
        ref={inputRef}
        value={value}
        maxLength={maxLength}
        placeholder={placeholder}
        autoComplete="off"
        onChange={(event) => onChange(event.target.value)}
        className={INPUT}
      />
    </div>
  );
}
