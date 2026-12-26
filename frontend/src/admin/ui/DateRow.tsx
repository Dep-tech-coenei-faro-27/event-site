import { formatDateTime } from '../format';
import type { DateSetting } from '../settingsApi';
import { BTN_SECONDARY } from './styles';

interface DateRowProps {
  setting: DateSetting;
  label: string;
  /** O que se diz por baixo do nome enquanto ninguém a mudou no painel. */
  note: string;
  onEdit: () => void;
  onReset: () => void;
  editRef: (button: HTMLButtonElement | null) => void;
}

/** Uma data que se muda no painel: o que vale agora, «Repor» (se foi mudada) e «Alterar». */
export default function DateRow({ setting, label, note, onEdit, onReset, editRef }: DateRowProps) {
  const action = setting.value ? 'Alterar' : 'Definir';
  return (
    <li>
      <div className="adm-cfp-what">
        <strong>{label}</strong>
        <span>
          {!setting.changed
            ? note
            : setting.updatedAt
              ? `Alterada no painel a ${formatDateTime(setting.updatedAt)}`
              : 'Alterada no painel'}
        </span>
      </div>
      <span className={setting.value ? 'adm-cfp-when' : 'adm-cfp-when adm-cfp-none'}>
        {setting.value ? formatDateTime(setting.value) : 'Por anunciar'}
      </span>
      {setting.canWrite && (
        <div className="adm-cfp-actions">
          {setting.changed && (
            <button type="button" className="adm-link adm-link-button" aria-label={`Repor: ${label}`} onClick={onReset}>
              Repor
            </button>
          )}
          <button type="button" className={BTN_SECONDARY} aria-label={`${action}: ${label}`} ref={editRef} onClick={onEdit}>
            {action}
          </button>
        </div>
      )}
    </li>
  );
}
