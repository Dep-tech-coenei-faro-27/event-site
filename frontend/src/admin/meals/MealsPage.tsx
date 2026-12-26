import { useCallback, useEffect, useRef, useState } from 'react';
import { usePageMeta } from '../../utils/usePageMeta';
import { AdminError } from '../adminApi';
import { formatDateTime } from '../format';
import { adminLoadErrorMessage } from '../loadError';
import PageHero from '../PageHero';
import { InvalidResponseError } from '../parse';
import { getSetting, parseDateSetting, resetSettingValue, saveDateValue, type DateSetting } from '../settingsApi';
import ConfirmDialog from '../ui/ConfirmDialog';
import DateDialog from '../ui/DateDialog';
import DateRow from '../ui/DateRow';
import LoadStatus from '../ui/LoadStatus';
import StatusMessage from '../ui/StatusMessage';
import { H2, PANEL } from '../ui/styles';

const KEY = 'dietary_closes_at';
const LABEL = 'Data limite das restrições alimentares';

type State = { status: 'loading' } | { status: 'error'; error: unknown } | { status: 'ready'; setting: DateSetting };

/** O prazo existe sempre (há um por omissão). */
function parse(raw: Parameters<typeof parseDateSetting>[0]): DateSetting {
  const setting = parseDateSetting(raw, KEY);
  if (!setting.value || !setting.fallback) throw new InvalidResponseError(KEY);
  return setting;
}

/** Refeições: até quando quem tem refeições no bilhete pode indicar restrições. Quem tem `meals.read`. */
export default function MealsPage() {
  usePageMeta('Refeições · Painel ENEI 2027', 'O prazo das restrições alimentares.');
  const [state, setState] = useState<State>({ status: 'loading' });
  const [open, setOpen] = useState<'edit' | 'reset' | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const editButton = useRef<HTMLButtonElement | null>(null);
  // Depois de repor, o botão «Repor» desaparece: o foco passa para o «Alterar».
  const focusAfter = useRef(false);

  const load = useCallback(() => {
    getSetting(KEY)
      .then(parse)
      .then(
        (setting) => setState({ status: 'ready', setting }),
        (error: unknown) => setState({ status: 'error', error }),
      );
  }, []);

  useEffect(load, [load]);

  useEffect(() => {
    if (open || !focusAfter.current) return;
    editButton.current?.focus();
    focusAfter.current = false;
  }, [open]);

  const show = (mode: 'edit' | 'reset') => {
    setDialogError(null);
    setSuccess(null);
    setOpen(mode);
  };

  const close = () => {
    setOpen(null);
    setDialogError(null);
  };

  const change = async (request: () => ReturnType<typeof getSetting>, done: string) => {
    if (busy) return;
    setBusy(true);
    setDialogError(null);
    try {
      setState({ status: 'ready', setting: parse(await request()) });
      close();
      setSuccess(done);
    } catch (error) {
      setDialogError(error instanceof AdminError ? error.message : 'Não foi possível guardar. Verifica a ligação e tenta novamente.');
    } finally {
      setBusy(false);
    }
  };

  const setting = state.status === 'ready' ? state.setting : null;

  return (
    <>
      <PageHero title="Refeições">Até quando quem tem refeições no bilhete pode indicar restrições alimentares.</PageHero>

      {state.status === 'loading' && <LoadStatus state="loading" />}
      {state.status === 'error' && (
        <LoadStatus
          state="error"
          title="Não foi possível carregar a data."
          message={adminLoadErrorMessage(state.error)}
          onRetry={() => {
            setState({ status: 'loading' });
            load();
          }}
        />
      )}

      {setting && (
        <>
          <div className="contents">
            <StatusMessage kind="success" message={success} />
          </div>
          <section aria-labelledby="meals-dates" className={PANEL}>
            <h2 id="meals-dates" className={H2}>
              Datas
            </h2>
            <p className="adm-cfp-hint">Sempre na hora de Lisboa.</p>
            <ul className="adm-cfp-dates">
              <DateRow
                setting={setting}
                label={LABEL}
                note="Inclui o minuto indicado"
                onEdit={() => show('edit')}
                onReset={() => show('reset')}
                editRef={(button) => {
                  editButton.current = button;
                }}
              />
            </ul>
          </section>
        </>
      )}

      {setting && open === 'edit' && (
        <DateDialog
          title={LABEL}
          setting={setting}
          inclusive
          busy={busy}
          error={dialogError}
          onEdit={() => setDialogError(null)}
          onCancel={close}
          onSave={(value) => void change(() => saveDateValue(KEY, value), 'Data guardada.')}
        />
      )}

      {setting && open === 'reset' && (
        <ConfirmDialog
          title={`Repor: ${LABEL}`}
          confirmLabel="Repor"
          busy={busy}
          error={dialogError}
          onCancel={close}
          onConfirm={() => {
            focusAfter.current = true;
            void change(() => resetSettingValue(KEY), 'Data reposta.');
          }}
          description={
            <>
              <p className="m-0">Hoje está: {formatDateTime(setting.value!)}</p>
              <p className="m-0">Volta a ficar: {formatDateTime(setting.fallback!)}</p>
            </>
          }
        />
      )}
    </>
  );
}
