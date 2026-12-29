import { useCallback, useEffect, useState } from 'react';
import { formatDateTime } from '../format';
import { adminLoadErrorMessage } from '../loadError';
import { InvalidResponseError } from '../parse';
import { getSetting, parseDateSetting, resetSettingValue, saveDateValue, type DateSetting } from '../settingsApi';
import DateDialog from './DateDialog';
import DateRow from './DateRow';
import ResetDateDialog from './ResetDateDialog';
import { useDateEditor } from '../useDateEditor';
import LoadStatus from './LoadStatus';
import StatusMessage from './StatusMessage';
import { H2, PANEL } from './styles';

type State = { status: 'loading' } | { status: 'error'; error: unknown } | { status: 'ready'; setting: DateSetting };

/** O prazo existe sempre (há um por omissão). */
function parse(raw: Parameters<typeof parseDateSetting>[0], key: string): DateSetting {
  const setting = parseDateSetting(raw, key);
  if (!setting.value || !setting.fallback) throw new InvalidResponseError(key);
  return setting;
}

interface DeadlineSectionProps {
  settingKey: string;
  label: string;
}

/** A secção «Datas» de uma página: um prazo que se muda no painel. */
export default function DeadlineSection({ settingKey, label }: DeadlineSectionProps) {
  const [state, setState] = useState<State>({ status: 'loading' });
  const editor = useDateEditor<string>();
  const { open, busy } = editor;

  const load = useCallback(() => {
    getSetting(settingKey)
      .then((raw) => parse(raw, settingKey))
      .then(
        (setting) => setState({ status: 'ready', setting }),
        (error: unknown) => setState({ status: 'error', error }),
      );
  }, [settingKey]);

  useEffect(load, [load]);

  const change = (request: () => ReturnType<typeof getSetting>, done: string) =>
    editor.run(async () => {
      setState({ status: 'ready', setting: parse(await request(), settingKey) });
    }, done);

  const setting = state.status === 'ready' ? state.setting : null;

  return (
    <>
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
          <section aria-labelledby="deadline-dates" className={PANEL}>
            <h2 id="deadline-dates" className={H2}>
              Datas
            </h2>
            <p className="adm-cfp-hint">Sempre na hora de Lisboa.</p>
            <ul className="adm-cfp-dates">
              <DateRow
                setting={setting}
                label={label}
                note="Inclui o minuto indicado"
                onEdit={() => editor.show(settingKey, 'edit')}
                onReset={() => editor.show(settingKey, 'reset')}
                editRef={(button) => editor.rowButton(settingKey, button)}
              />
            </ul>
          </section>
        </>
      )}

      {setting && open?.mode === 'edit' && (
        <DateDialog
          title={label}
          setting={setting}
          inclusive
          busy={busy}
          error={editor.error}
          onEdit={editor.clearError}
          onCancel={editor.cancel}
          onSave={(value) => void change(() => saveDateValue(settingKey, value), 'Data guardada.')}
        />
      )}

      {setting && open?.mode === 'reset' && (
        <ResetDateDialog
          label={label}
          current={formatDateTime(setting.value!)}
          fallback={formatDateTime(setting.fallback!)}
          busy={busy}
          error={editor.error}
          onCancel={editor.cancel}
          onConfirm={() => {
            editor.focusRowAfter(settingKey);
            void change(() => resetSettingValue(settingKey), 'Data reposta.');
          }}
        />
      )}
    </>
  );
}
