import { useEffect, useMemo, useRef, useState } from 'react';
import { usePageMeta } from '../../utils/usePageMeta';
import { AdminError } from '../adminApi';
import { adminLoadErrorMessage } from '../loadError';
import PageHero from '../PageHero';
import ChoiceDialog from '../ui/ChoiceDialog';
import ConfirmDialog from '../ui/ConfirmDialog';
import LoadStatus from '../ui/LoadStatus';
import StatusMessage from '../ui/StatusMessage';
import { H2 } from '../ui/styles';
import { useAdmin } from '../useAdmin';
import { REJECT_REASONS, rejectReasonLabel } from './proofText';
import ProofTable from './ProofTable';
import { approveProof, listInstitutions, rejectProof, type Institution, type StudentProof } from './studentsApi';
import { useProofQueue } from './useProofQueue';

// Erros em que o que se vê no ecrã já não é verdade: fecha-se o diálogo e recarrega-se a fila.
const STALE = new Set(['already_decided', 'not_found', 'own_proof', 'file_gone']);

// `null` enquanto não chegou; `'failed'` se o pedido falhou.
type Institutions = Institution[] | 'failed' | null;

/** Estudantes: os comprovativos de matrícula à espera de uma pessoa. Só quem tem `students.review` chega aqui. */
export default function StudentsPage() {
  usePageMeta('Estudantes · Painel ENEI 2027', 'Rever os comprovativos de matrícula dos estudantes.');
  const { profile } = useAdmin();
  const { state, reload, retry } = useProofQueue();
  const [success, setSuccess] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [approving, setApproving] = useState<StudentProof | null>(null);
  const [rejecting, setRejecting] = useState<StudentProof | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [institutions, setInstitutions] = useState<Institutions>(null);
  const loadingInstitutions = useRef(false);
  const listTitle = useRef<HTMLHeadingElement>(null);

  // Quando a linha onde se carregou desaparece, o foco não pode cair no vazio.
  const checkFocus = useRef(false);
  const proofs = state.status === 'ready' ? state.proofs : null;
  useEffect(() => {
    if (!checkFocus.current || proofs === null) return;
    checkFocus.current = false;
    if (document.activeElement === document.body || document.activeElement === null) listTitle.current?.focus();
  }, [proofs]);

  // A lista de instituições só se pede quando há um NIPC novo à espera (é rara e comprida). Se falhar,
  // volta a pedir-se quando se abre outra vez o diálogo (`institutions` volta a `null`).
  const needsInstitutions = proofs?.some((proof) => proof.newNipc) ?? false;
  useEffect(() => {
    if (!needsInstitutions || institutions !== null || loadingInstitutions.current) return;
    loadingInstitutions.current = true;
    listInstitutions()
      .then(
        (list) => setInstitutions(list),
        () => setInstitutions('failed'),
      )
      .finally(() => {
        loadingInstitutions.current = false;
      });
  }, [needsInstitutions, institutions]);

  const institutionOptions = useMemo(
    () =>
      Array.isArray(institutions)
        ? [...institutions].sort((a, b) => a.name.localeCompare(b.name, 'pt')).map(({ key, name }) => ({ value: key, label: name }))
        : [],
    [institutions],
  );

  if (!profile) return null;

  const say = (message: string) => {
    setProblem(null);
    setSuccess(message);
  };
  const complain = (message: string) => {
    setSuccess(null);
    setProblem(message);
  };

  const closeDialogs = () => {
    setApproving(null);
    setRejecting(null);
    setDialogError(null);
  };

  const reloadAndFocus = async () => {
    checkFocus.current = true;
    await reload();
  };

  /** Faz o pedido de uma decisão e trata do que o servidor responde. */
  const decide = async (request: () => Promise<unknown>, done: string) => {
    if (busy) return;
    setBusy(true);
    setDialogError(null);
    try {
      await request();
      closeDialogs();
      say(done);
      await reloadAndFocus();
    } catch (error) {
      if (error instanceof AdminError && error.code && STALE.has(error.code)) {
        closeDialogs();
        complain(error.message);
        await reloadAndFocus();
      } else {
        setDialogError(error instanceof AdminError ? error.message : 'Não foi possível guardar a decisão. Tenta novamente.');
      }
    } finally {
      setBusy(false);
    }
  };

  const approvalNeedsInstitution = approving?.newNipc === true;

  return (
    <>
      <PageHero title="Estudantes">
        Os comprovativos de matrícula que a leitura automática não aprovou sozinha. Abre o ficheiro, confirma que o nome é o da
        conta e decide. Cada abertura e cada decisão ficam no registo de ações.
      </PageHero>

      <div className="contents">
        <StatusMessage kind="success" message={success} />
        <StatusMessage kind="error" message={problem} />
      </div>

      <section aria-labelledby="proofs-title" className="card">
        <h2 id="proofs-title" ref={listTitle} tabIndex={-1} className={H2}>
          Comprovativos à espera
        </h2>

        {state.status === 'loading' && <LoadStatus state="loading" />}
        {state.status === 'error' && (
          <LoadStatus
            state="error"
            title="Não foi possível carregar os comprovativos."
            message={adminLoadErrorMessage(state.error)}
            onRetry={() => void retry()}
          />
        )}
        {state.status === 'ready' && (
          <ProofTable
            proofs={state.proofs}
            onApprove={(proof) => {
              setDialogError(null);
              if (institutions === 'failed') setInstitutions(null);
              setApproving(proof);
            }}
            onReject={(proof) => {
              setDialogError(null);
              setRejecting(proof);
            }}
          />
        )}
      </section>

      {approving && !approvalNeedsInstitution && (
        <ConfirmDialog
          title="Aprovar o comprovativo"
          confirmLabel="Aprovar"
          busy={busy}
          error={dialogError}
          onConfirm={() => void decide(() => approveProof(approving.id), `Aprovaste o comprovativo de ${approving.name}.`)}
          onCancel={closeDialogs}
          description={
            <>
              <p className="m-0 mb-2">
                Vais aprovar o comprovativo de <strong className="text-branco" style={{ overflowWrap: 'anywhere' }}>{approving.name}</strong>.
                A pessoa passa a poder comprar o bilhete com o preço de estudante.
              </p>
              <p className="m-0">Vamos pedir-te a palavra-passe outra vez.</p>
            </>
          }
        />
      )}

      {approving && approvalNeedsInstitution && (
        <ChoiceDialog
          // Se a lista chegar com o diálogo já aberto, volta a desenhar-se para ficar com a instituição sugerida.
          key={institutions === null ? 'waiting' : 'ready'}
          title="Aprovar o comprovativo"
          confirmLabel="Aprovar"
          busy={busy}
          error={dialogError ?? (institutions === 'failed' ? 'Não foi possível carregar a lista de instituições. Fecha e tenta novamente.' : null)}
          field={{
            label: 'Instituição do selo',
            placeholder: institutions === null ? 'A carregar…' : 'Escolhe a instituição',
            options: institutionOptions,
            initial: approving.suggestedInstitution ?? undefined,
            hint: 'O NIPC deste selo é novo: fica lembrado para esta instituição, e os próximos comprovativos com ele passam sozinhos.',
          }}
          onConfirm={(institution) =>
            void decide(() => approveProof(approving.id, institution), `Aprovaste o comprovativo de ${approving.name}.`)
          }
          onCancel={closeDialogs}
          description={
            <>
              <p className="m-0 mb-2">
                Vais aprovar o comprovativo de <strong className="text-branco" style={{ overflowWrap: 'anywhere' }}>{approving.name}</strong>
                {approving.signerOrganization ? (
                  <>
                    , assinado por <strong className="text-branco">{approving.signerOrganization}</strong>
                  </>
                ) : null}
                .
              </p>
              <p className="m-0">Vamos pedir-te a palavra-passe outra vez.</p>
            </>
          }
        />
      )}

      {rejecting && (
        <ChoiceDialog
          title="Recusar o comprovativo"
          confirmLabel="Recusar"
          danger
          busy={busy}
          error={dialogError}
          field={{
            label: 'Motivo',
            placeholder: 'Escolhe o motivo',
            options: REJECT_REASONS,
            hint: 'Fica no registo de ações. A pessoa não recebe nenhum email: vê no site que o comprovativo foi recusado e pode enviar outro.',
          }}
          onConfirm={(reason) =>
            void decide(
              () => rejectProof(rejecting.id, reason),
              `Recusaste o comprovativo de ${rejecting.name} (${rejectReasonLabel(reason).toLowerCase()}).`,
            )
          }
          onCancel={closeDialogs}
          description={
            <p className="m-0">
              Vais recusar o comprovativo de <strong className="text-branco" style={{ overflowWrap: 'anywhere' }}>{rejecting.name}</strong>.
            </p>
          }
        />
      )}
    </>
  );
}
