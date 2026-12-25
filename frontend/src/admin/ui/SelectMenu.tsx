import { useEffect, useRef } from 'react';
import { useSelectOnlyCombobox } from '../../utils/useSelectOnlyCombobox';
import { LABEL } from './styles';

interface SelectMenuProps<T extends string> {
  label: string;
  value: T;
  options: readonly { key: T; label: string }[];
  onChange: (value: T) => void;
}

/** Uma lista de escolha desenhada por nós, em vez da do sistema, quadrada como os campos do site. */
export default function SelectMenu<T extends string>({ label, value, options, onChange }: SelectMenuProps<T>) {
  const selected = Math.max(0, options.findIndex((option) => option.key === value));
  const { rootRef, open, buttonId, listId, buttonProps, optionProps } = useSelectOnlyCombobox(options.length, selected, (index) =>
    onChange(options[index].key),
  );
  const list = useRef<HTMLUListElement>(null);
  const labelId = `${listId}-label`;

  // Dentro de um diálogo que desliza, a lista aberta tem de ficar à vista.
  useEffect(() => {
    if (open) list.current?.scrollIntoView?.({ block: 'nearest' });
  }, [open]);

  return (
    <div className="grid gap-1.5">
      <label id={labelId} htmlFor={buttonId} className={LABEL}>
        {label}
      </label>
      <div ref={rootRef} className={`adm-select${open ? ' is-open' : ''}`}>
        <button {...buttonProps} className="adm-select-button">
          {options[selected].label}
        </button>
        <ul ref={list} id={listId} role="listbox" aria-labelledby={labelId} className="adm-select-list" hidden={!open}>
          {options.map((option, index) => (
            <li key={option.key} {...optionProps(index)}>
              <span>{option.label}</span>
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path d="m5 12.5 4.5 4.5L19 7.5" />
              </svg>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
