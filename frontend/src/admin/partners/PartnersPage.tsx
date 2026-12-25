import { usePageMeta } from '../../utils/usePageMeta';
import { adminLoadErrorMessage } from '../loadError';
import { moved } from '../moved';
import PageHero from '../PageHero';
import ConfirmDialog from '../ui/ConfirmDialog';
import LoadStatus from '../ui/LoadStatus';
import OrderButtons from '../ui/OrderButtons';
import StatusMessage from '../ui/StatusMessage';
import { BTN_PRIMARY, BTN_SECONDARY, H2, PANEL } from '../ui/styles';
import { useContentEditor } from '../useContentEditor';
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

type Open = { mode: 'add' } | { mode: 'edit' | 'remove'; partner: Partner };

/** As empresas da página inicial, por nível. Só quem tem `content.partners` chega aqui. */
export default function PartnersPage() {
  usePageMeta('Parceiros · Painel ENEI 2027', 'Os patrocinadores e parceiros do site.');
  const editor = useContentEditor<PartnerList, Open>(listPartners);
  const { state, list, open, show, close, busy, dialogError, run } = editor;

  const save = (draft: PartnerDraft) => {
    const editing = open?.mode === 'edit' ? open.partner : null;
    void run(() => (editing ? updatePartner(editing.id, draft) : addPartner(draft)), 'Guardado. Já aparece no site.');
  };

  const move = (tier: Tier, ids: number[], index: number, step: -1 | 1) =>
    void run(() => reorderTier(tier, moved(ids, index, step)), 'Ordem guardada.', 'page');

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
            <StatusMessage kind="success" message={editor.success} />
            <StatusMessage kind="error" message={editor.pageError} />
          </div>

          {state.status === 'loading' && <LoadStatus state="loading" />}
          {state.status === 'error' && (
            <LoadStatus
              state="error"
              title="Não foi possível carregar as empresas."
              message={adminLoadErrorMessage(state.error)}
              onRetry={editor.retry}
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
                    <li key={partner.id} className="adm-media-row">
                      <OrderButtons
                        name={partner.name}
                        busy={busy}
                        first={index === 0}
                        last={index === companies.length - 1}
                        onMove={(step) => move(tier.key, ids, index, step)}
                      />
                      <div className="adm-media-thumb">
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
          onEdit={editor.clearDialogError}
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
          onConfirm={() => void run(() => removePartner(open.partner.id), 'Empresa removida.')}
          description={<p className="m-0">{open.partner.name} e o logótipo deixam de aparecer no site.</p>}
        />
      )}
    </>
  );
}
