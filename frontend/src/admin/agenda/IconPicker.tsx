import { useId } from 'react';
import portraitPlaceholder from '../../assets/portrait-placeholder.svg';
import { DRAWINGS } from '../../components/agendaDrawings';
import type { AgendaIcon } from '../../content/agenda';
import { LABEL } from '../ui/styles';
import { ICON_OPTIONS } from './agendaApi';

interface IconPickerProps {
  value: AgendaIcon;
  /** Só os cartões com orador têm a silhueta. */
  speaks: boolean;
  onChange: (icon: AgendaIcon) => void;
}

/** O ícone que o cartão mostra enquanto não há fotografia, à vista. */
export default function IconPicker({ value, speaks, onChange }: IconPickerProps) {
  const name = useId();
  return (
    <fieldset className="adm-icons">
      <legend className={LABEL}>Placeholder (Sem foto)</legend>
      <div>
        {ICON_OPTIONS.filter((option) => speaks || option.key !== 'portrait').map(({ key, label }) => (
          <label key={key}>
            <input type="radio" name={name} value={key} checked={key === value} onChange={() => onChange(key)} />
            {key === 'portrait' ? (
              <img src={portraitPlaceholder} alt="" />
            ) : (
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
                {DRAWINGS[key]}
              </svg>
            )}
            <span>{label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
