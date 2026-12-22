import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { usePageMeta } from '../../utils/usePageMeta';
import { AdminError } from '../adminApi';
import { formatDateTime } from '../format';
import { adminLoadErrorMessage } from '../loadError';
import PageHero from '../PageHero';
import ConfirmDialog from '../ui/ConfirmDialog';
import LoadStatus from '../ui/LoadStatus';
import StatusMessage from '../ui/StatusMessage';
import { BTN_SECONDARY, H2, PANEL } from '../ui/styles';
import { CFP_KEYS, getCfpSetting, resetCfpSetting, saveCfpSetting, type CfpKey, type CfpSetting } from './cfpApi';
import { CFP_DATES, CMT_WARNING, orderProblem, phaseAt, showDate } from './cfpText';
import CommitteePanel from './CommitteePanel';
import DateDialog from './DateDialog';
import { useCfpSettings } from './useCfpSettings';

interface Open {
  key: CfpKey;
  mode: 'edit' | 'reset';
}

/** Call for Papers: as datas e a comissão da página pública. Só quem tem `content.cfp` chega aqui. */
export default function CfpPage() {
  usePageMeta('Call for Papers · Painel ENEI 2027', 'As datas e a comissão do Call for Papers.');
  const { state, retry, replace } = useCfpSettings();
  const [open, setOpen] = useState<Open | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const editButtons = useRef<Partial<Record<CfpKey, HTMLButtonElement | null>>>({});
  // Depois de repor, o botão «Repor» desaparece: o foco passa para o da mesma linha.
  const focusAfter = useRef<CfpKey | null>(null);

  useEffect(() => {
    if (open || !focusAfter.current) return;
    editButtons.current[focusAfter.current]?.focus();
    focusAfter.current = null;
  }, [open]);

  const show = (next: Open) => {
    setDialogError(null);
    setSuccess(null);
    setOpen(next);
  };

  const close = () => {
    setOpen(null);
    setDialogError(null);
  };

  /** Guarda (ou repõe) `key`, depois de confirmar que a abertura continua antes do prazo. */
  const change = async (key: CfpKey, next: Date | null, request: () => Promise<CfpSetting>, done: string) => {
    if (busy) return;
    setBusy(true);
    setDialogError(null);
    try {
      // A abertura e o prazo comparam-se com o que está guardado agora, não com o que estava quando a
      // página abriu: outra pessoa pode ter mudado a outra data entretanto.
      if (next && (key === 'cfp_opens_at' || key === 'cfp_closes_at')) {
        const other = await getCfpSetting(key === 'cfp_opens_at' ? 'cfp_closes_at' : 'cfp_opens_at');
        replace(other);
        const problem = orderProblem(key, next, other.value!);
        if (problem) {
          setDialogError(problem);
          return;
        }
      }
      replace(await request());
      close();
      setSuccess(done);
    } catch (error) {
      setDialogError(error instanceof AdminError ? error.message : 'Não foi possível guardar. Verifica a ligação e tenta novamente.');
    } finally {
      setBusy(false);
    }
  };

  const settings = state.status === 'ready' ? state.settings : null;
  const editing = settings && open ? settings[open.key] : null;
  const phase = settings ? phaseAt(new Date(), settings) : null;
  const brokenOrder = settings ? settings.cfp_closes_at.value! <= settings.cfp_opens_at.value! : false;

  return (
    <>
      <PageHero title="Call for Papers">
        As datas e a comissão que a página pública mostra. Uma alteração aparece no site em poucos segundos.
      </PageHero>

      {state.status === 'loading' && <LoadStatus state="loading" />}
      {state.status === 'error' && (
        <LoadStatus
          state="error"
          title="Não foi possível carregar as datas."
          message={adminLoadErrorMessage(state.error)}
          onRetry={retry}
        />
      )}

      {settings && phase && (
        <>
          <section aria-labelledby="cfp-phase" className={`${PANEL} adm-cfp-phase`}>
            <div>
              <span className={`badge ${phase.tone}`}>{phase.badge}</span>
              <h2 id="cfp-phase">{phase.title}</h2>
            </div>
            <Link to="/call-for-papers" className={BTN_SECONDARY}>
              Ver a página
            </Link>
          </section>

          {brokenOrder && (
            <p role="alert" className="note bad">
              O prazo está antes da abertura. Corrige uma das duas datas.
            </p>
          )}

          <div className="contents">
            <StatusMessage kind="success" message={success} />
          </div>

          <section aria-labelledby="cfp-dates" className={PANEL}>
            <h2 id="cfp-dates" className={H2}>
              Datas
            </h2>
            <p className="adm-cfp-hint">Sempre na hora de Lisboa. A página pública mostra só o dia.</p>
            <ul className="adm-cfp-dates">
              {CFP_KEYS.map((key) => {
                const setting = settings[key];
                const { label, note } = CFP_DATES[key];
                const action = setting.value ? 'Alterar' : 'Definir';
                return (
                  <li key={key}>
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
                    <span className={setting.value ? 'adm-cfp-when' : 'adm-cfp-when adm-cfp-none'}>{showDate(setting.value)}</span>
                    {setting.canWrite && (
                      <div className="adm-cfp-actions">
                        {setting.changed && (
                          <button
                            type="button"
                            className="adm-link adm-link-button"
                            aria-label={`Repor: ${label}`}
                            onClick={() => show({ key, mode: 'reset' })}
                          >
                            Repor
                          </button>
                        )}
                        <button
                          type="button"
                          className={BTN_SECONDARY}
                          aria-label={`${action}: ${label}`}
                          ref={(button) => {
                            editButtons.current[key] = button;
                          }}
                          onClick={() => show({ key, mode: 'edit' })}
                        >
                          {action}
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>

          <CommitteePanel />

          <section aria-labelledby="cfp-elsewhere" className="adm-cfp-elsewhere">
            <h2 id="cfp-elsewhere">O que ainda não se muda aqui</h2>
            <p>O link do Microsoft CMT e os modelos de artigo são alterados pela equipa Tech.</p>
          </section>
        </>
      )}

      {editing && open?.mode === 'edit' && (
        <DateDialog
          setting={editing}
          busy={busy}
          error={dialogError}
          onEdit={() => setDialogError(null)}
          onCancel={close}
          onSave={(value) =>
            void change(
              editing.key,
              value,
              () => saveCfpSetting(editing.key, value),
              'Data guardada. Aparece no site em poucos segundos.',
            )
          }
        />
      )}

      {editing && open?.mode === 'reset' && (
        <ConfirmDialog
          title={`Repor: ${CFP_DATES[editing.key].label}`}
          confirmLabel="Repor"
          busy={busy}
          error={dialogError}
          onCancel={() => {
            focusAfter.current = null;
            close();
          }}
          onConfirm={() => {
            focusAfter.current = editing.key;
            void change(editing.key, editing.fallback, () => resetCfpSetting(editing.key), 'Data reposta.');
          }}
          description={
            <>
              <p className="m-0">Hoje está: {showDate(editing.value)}</p>
              <p className="m-0">Volta a ficar: {showDate(editing.fallback)}</p>
              {editing.key === 'cfp_closes_at' && (
                <div className="mt-3">
                  <p className="note">{CMT_WARNING}</p>
                </div>
              )}
            </>
          }
        />
      )}
    </>
  );
}
