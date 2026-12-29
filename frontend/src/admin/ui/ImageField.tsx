import { useId } from 'react';
import { FILE_INPUT_CLASS } from '../../utils/fileInputClass';
import { HINT, LABEL } from './styles';

interface ImageFieldProps {
  label: string;
  hint: string;
  onChange: (file: File | null) => void;
}

/** A escolha de uma imagem WebP, com o que se aceita por baixo. */
export default function ImageField({ label, hint, onChange }: ImageFieldProps) {
  const id = useId();
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      <input
        id={id}
        type="file"
        accept="image/webp,.webp"
        aria-describedby={`${id}-hint`}
        onChange={(event) => onChange(event.target.files?.[0] ?? null)}
        className={FILE_INPUT_CLASS}
      />
      <span id={`${id}-hint`} className={HINT}>
        {hint}
      </span>
    </div>
  );
}
