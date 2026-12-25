import { useCallback, useEffect, useRef, useState } from 'react';
import { usePageMeta } from '../../utils/usePageMeta';
import { AdminError } from '../adminApi';
import { adminLoadErrorMessage } from '../loadError';
import PageHero from '../PageHero';
import ConfirmDialog from '../ui/ConfirmDialog';
import LoadStatus from '../ui/LoadStatus';
import StatusMessage from '../ui/StatusMessage';
import { BTN_PRIMARY, BTN_SECONDARY, H2, PANEL } from '../ui/styles';
import PartnerDialog from './PartnerDialog';
import {
  TIERS,
  addPartner,
  listPartners,
  removePartner,
  reorderTier,
  updatePartner,
  type Partner,
  type PartnerDraft,
  type PartnerList,
  type Tier,
} from './partnersApi';

type State = { status: 'loading' } | { status: 'error'; error: unknown } | ({ status: 'ready' } & PartnerList);
type Open = { mode: 'add' } | { mode: 'edit' | 'remove'; partner: Partner };

const message = (error: unknown) =>
  error instanceof AdminError ? error.message : 'Não foi possível guardar. Verifica a ligação e tenta novamente.';

const Chevron = ({ path }: { path: string }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d={path} />
  </svg>
);

/** As empresas da página inicial, por nível. Só quem tem `content.partners` chega aqui. */
export default function PartnersPage() {
  usePageMeta('Parceiros · Painel ENEI 2027', 'Os patrocinadores e parceiros do site.');
  const [state, setState] = useState<State>({ status: 'loading' });
  const [open, setOpen] = useState<Open | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const latest = useRef(0);

  const load = useCallback(() => {
    const mine = ++latest.current;
    return listPartners().then(
      (list) => {
        if (mine === latest.current) setState({ status: 'ready', ...list });
      },
      (error: unknown) => {
        if (mine === latest.current) setState({ status: 'error', error });
      },
    );
  }, []);

  useEffect(() => {
    void load();
    return () => {
      latest.current += 1;
    };
  }, [load]);

  const show = (next: Open) => {
    setDialogError(null);
    setPageError(null);
    setSuccess(null);
    setOpen(next);
  };

  const close = () => {
    setOpen(null);
    setDialogError(null);
  };

  /** Faz o pedido e volta a ler a lista (a ordem é do servidor). */
  const run = async (request: () => Promise<unknown>, done: string, onError: (text: string) => void) => {
    if (busy) return;
    setBusy(true);
    setDialogError(null);
    setPageError(null);
    setSuccess(null);
    try {
      await request();
      await load();
      close();
      setSuccess(done);
    } catch (error) {
      onError(message(error));
      // Outra pessoa pode ter mudado a lista: mostra-se a de agora.
      if (error instanceof AdminError && (error.status === 404 || error.status === 409)) await load();
    } finally {
      setBusy(false);
    }
  };

  const save = (draft: PartnerDraft) => {
    const editing = open?.mode === 'edit' ? open.partner : null;
    void run(
      () => (editing ? updatePartner(editing.id, draft) : addPartner(draft)),
      'Guardado. Já aparece no site.',
      setDialogError,
    );
  };

  const move = (tier: Tier, ids: number[], index: number, step: -1 | 1) => {
    const next = [...ids];
    [next[index], next[index + step]] = [next[index + step], next[index]];
    void run(() => reorderTier(tier, next), 'Ordem guardada.', setPageError);
  };

  const list = state.status === 'ready' ? state : null;

  return (
    <>
      <PageHero title="Parceiros">Os patrocinadores e parceiros da página inicial, por nível e pela ordem em que aparecem.</PageHero>
      <div className="adm">
        <section aria-labelledby="partners-list" className={PANEL}>
          <div className="adm-cfp-head">
            <h2 id="partners-list" className={H2}>
              Empresas
            </h2>
            {list && (
              <button type="button" className={BTN_PRIMARY} onClick={() => show({ mode: 'add' })}>
                Adicionar empresa
              </button>
            )}
          </div>

          <div className="contents">
            <StatusMessage kind="success" message={success} />
            <StatusMessage kind="error" message={pageError} />
          </div>

          {state.status === 'loading' && <LoadStatus state="loading" />}
          {state.status === 'error' && (
            <LoadStatus
              state="error"
              title="Não foi possível carregar as empresas."
              message={adminLoadErrorMessage(state.error)}
              onRetry={() => {
                setState({ status: 'loading' });
                void load();
              }}
            />
          )}

          {list?.partners.length === 0 && <p className="note">Ainda não há empresas: a secção não aparece no site.</p>}

          {TIERS.map((tier) => {
            const companies = list?.partners.filter((partner) => partner.tier === tier.key) ?? [];
            if (companies.length === 0) return null;
            const ids = companies.map((partner) => partner.id);
            return (
              <div key={tier.key} className="adm-cfp-group">
                <h3>
                  {tier.label} <span>({companies.length})</span>
                </h3>
                <ul className="adm-cfp-people">
                  {companies.map((partner, index) => (
                    <li key={partner.id} className="adm-partner-row">
                      <div className="adm-order">
                        <button
                          type="button"
                          aria-label={`Subir: ${partner.name}`}
                          disabled={busy || index === 0}
                          onClick={() => move(tier.key, ids, index, -1)}
                        >
                          <Chevron path="M6 15l6-6 6 6" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Descer: ${partner.name}`}
                          disabled={busy || index === companies.length - 1}
                          onClick={() => move(tier.key, ids, index, 1)}
                        >
                          <Chevron path="M6 9l6 6 6-6" />
                        </button>
                      </div>
                      <div className="adm-partner-logo">
                        <img src={partner.imageUrl} alt="" width={partner.width} height={partner.height} />
                      </div>
                      <div className="adm-cfp-what">
                        <strong>{partner.name}</strong>
                        <span>
                          {partner.width} × {partner.height} píxeis
                        </span>
                      </div>
                      <div className="adm-cfp-actions">
                        <button
                          type="button"
                          className="adm-link adm-link-button"
                          aria-label={`Remover: ${partner.name}`}
                          onClick={() => show({ mode: 'remove', partner })}
                        >
                          Remover
                        </button>
                        <button
                          type="button"
                          className={BTN_SECONDARY}
                          aria-label={`Alterar: ${partner.name}`}
                          onClick={() => show({ mode: 'edit', partner })}
                        >
                          Alterar
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </section>
      </div>

      {list && (open?.mode === 'add' || open?.mode === 'edit') && (
        <PartnerDialog
          partner={open.mode === 'edit' ? open.partner : null}
          maxBytes={list.maxBytes}
          maxSide={list.maxSide}
          busy={busy}
          error={dialogError}
          onSave={save}
          onEdit={() => setDialogError(null)}
          onCancel={close}
        />
      )}

      {open?.mode === 'remove' && (
        <ConfirmDialog
          title="Remover empresa"
          confirmLabel="Remover"
          danger
          busy={busy}
          error={dialogError}
          onCancel={close}
          onConfirm={() => void run(() => removePartner(open.partner.id), 'Empresa removida.', setDialogError)}
          description={<p className="m-0">{open.partner.name} e o logótipo deixam de aparecer no site.</p>}
        />
      )}
    </>
  );
}
