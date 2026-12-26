import { useCallback, useEffect, useState } from 'react';
import { usePageMeta } from '../../utils/usePageMeta';
import { formatDateTime } from '../format';
import { adminLoadErrorMessage } from '../loadError';
import PageHero from '../PageHero';
import { InvalidResponseError } from '../parse';
import { getSetting, parseDateSetting, resetSettingValue, saveDateValue, type DateSetting } from '../settingsApi';
import DateDialog from '../ui/DateDialog';
import DateRow from '../ui/DateRow';
import ResetDateDialog from '../ui/ResetDateDialog';
import { useDateEditor } from '../useDateEditor';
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
  const editor = useDateEditor<typeof KEY>();
  const { open, busy } = editor;

  const load = useCallback(() => {
    getSetting(KEY)
      .then(parse)
      .then(
        (setting) => setState({ status: 'ready', setting }),
        (error: unknown) => setState({ status: 'error', error }),
      );
  }, []);

  useEffect(load, [load]);

  const change = (request: () => ReturnType<typeof getSetting>, done: string) =>
    editor.run(async () => {
      setState({ status: 'ready', setting: parse(await request()) });
    }, done);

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
            <StatusMessage kind="success" message={editor.success} />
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
                onEdit={() => editor.show(KEY, 'edit')}
                onReset={() => editor.show(KEY, 'reset')}
                editRef={(button) => editor.rowButton(KEY, button)}
              />
            </ul>
          </section>
        </>
      )}

      {setting && open?.mode === 'edit' && (
        <DateDialog
          title={LABEL}
          setting={setting}
          inclusive
          busy={busy}
          error={editor.error}
          onEdit={editor.clearError}
          onCancel={editor.cancel}
          onSave={(value) => void change(() => saveDateValue(KEY, value), 'Data guardada.')}
        />
      )}

      {setting && open?.mode === 'reset' && (
        <ResetDateDialog
          label={LABEL}
          current={formatDateTime(setting.value!)}
          fallback={formatDateTime(setting.fallback!)}
          busy={busy}
          error={editor.error}
          onCancel={editor.cancel}
          onConfirm={() => {
            editor.focusRowAfter(KEY);
            void change(() => resetSettingValue(KEY), 'Data reposta.');
          }}
        />
      )}
    </>
  );
}
