import { formatDateTime } from '../format';
import DataTable, { type Column } from '../ui/DataTable';
import { BADGE, BADGE_INFO, BTN_DANGER, BTN_SECONDARY, BTN_SMALL, HINT } from '../ui/styles';
import ChecksPopover from './ChecksPopover';
import { reasonText } from './proofText';
import { proofFileUrl, type StudentProof } from './studentsApi';

/**
 * Os comprovativos à espera, o mais antigo primeiro: quem enviou (o nome da conta, para comparar com
 * o documento), quando, o que a leitura automática viu e as ações. No telemóvel cada pedido é um cartão.
 */
export default function ProofTable({
  proofs,
  onApprove,
  onReject,
}: {
  proofs: StudentProof[];
  onApprove: (proof: StudentProof) => void;
  onReject: (proof: StudentProof) => void;
}) {
  const columns: Column<StudentProof>[] = [
    {
      header: 'Pessoa',
      rowHeader: true,
      cell: (proof) => (
        <>
          <strong className="adm-name">
            {proof.name}
            {proof.own && <span className={`${BADGE} ml-2 align-middle`}>Tu</span>}
          </strong>
          {proof.signerOrganization && <span className="adm-sub">{proof.signerOrganization}</span>}
        </>
      ),
    },
    {
      header: 'Enviado',
      cell: (proof) => (
        <>
          <span>{formatDateTime(proof.submittedAt)}</span>
          <span className="adm-sub">{proof.fileKind.toUpperCase()}</span>
        </>
      ),
    },
    {
      header: 'O que a leitura viu',
      cell: (proof) => (
        <>
          {proof.newNipc && <span className={`${BADGE_INFO} mb-1`}>NIPC novo</span>}
          {proof.reasons.length > 0 ? (
            <ul className="adm-list" style={{ gap: 2 }}>
              {proof.reasons.map((code) => (
                <li key={code}>{reasonText(code)}</li>
              ))}
            </ul>
          ) : (
            <span className={HINT}>Passou todas as verificações.</span>
          )}
          <ChecksPopover checks={proof.checks} />
        </>
      ),
    },
    {
      header: 'Ações',
      cell: (proof) =>
        proof.own ? (
          <div className="adm-proof-actions">
            <span className={HINT}>É o teu comprovativo: outra pessoa tem de o rever.</span>
          </div>
        ) : (
          <div className="adm-proof-actions">
            {proof.fileAvailable && (
              <a
                href={proofFileUrl(proof.id)}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`Abrir o ficheiro de ${proof.name} (abre noutro separador)`}
                className={`${BTN_SECONDARY} ${BTN_SMALL}`}
              >
                Abrir ficheiro
              </a>
            )}
            <div className="adm-proof-decide">
              <button
                type="button"
                onClick={() => onApprove(proof)}
                aria-label={`Aprovar o comprovativo de ${proof.name}`}
                className={`btn primary ${BTN_SMALL}`}
              >
                Aprovar
              </button>
              <button
                type="button"
                onClick={() => onReject(proof)}
                aria-label={`Recusar o comprovativo de ${proof.name}`}
                className={`${BTN_DANGER} ${BTN_SMALL}`}
              >
                Recusar
              </button>
            </div>
          </div>
        ),
    },
  ];

  return (
    <DataTable
      caption="Comprovativos de estudante à espera de decisão"
      columns={columns}
      rows={proofs}
      rowKey={(proof) => proof.id}
      empty="Nenhum comprovativo à espera."
    />
  );
}
