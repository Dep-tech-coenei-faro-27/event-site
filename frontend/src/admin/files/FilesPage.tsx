import { useRef, useState } from 'react';
import { usePageMeta } from '../../utils/usePageMeta';
import { AdminError } from '../adminApi';
import { formatDateTime } from '../format';
import { adminLoadErrorMessage } from '../loadError';
import PageHero from '../PageHero';
import ConfirmDialog from '../ui/ConfirmDialog';
import DataTable, { type Column } from '../ui/DataTable';
import LoadStatus from '../ui/LoadStatus';
import StatusMessage from '../ui/StatusMessage';
import { BTN_DANGER, BTN_PRIMARY, BTN_SECONDARY, BTN_SMALL, H2, HINT } from '../ui/styles';
import { useAdmin } from '../useAdmin';
import { deleteFile, formatSize, type PublicFile } from './filesApi';
import UploadDialog from './UploadDialog';
import { useFiles } from './useFiles';

// Erros em que o que se vê no ecrã já não é verdade: fecha-se o diálogo e recarrega-se a lista.
const STALE = new Set(['not_found', 'name_taken']);

type Dialog = { kind: 'upload' } | { kind: 'replace'; file: PublicFile } | { kind: 'delete'; file: PublicFile };

/** Ficheiros: PDFs com endereço próprio no site (`/brochura.pdf`). Só quem tem `content.files` chega aqui. */
export default function FilesPage() {
  usePageMeta('Ficheiros · Painel ENEI 2027', 'Enviar PDFs com endereço próprio no site, como a brochura.');
  const { profile } = useAdmin();
  const { state, reload, retry } = useFiles();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const listTitle = useRef<HTMLHeadingElement>(null);

  if (!profile) return null;
  const origin = window.location.origin;

  const close = () => {
    setDialog(null);
    setDialogError(null);
  };

  const finished = (message: string) => {
    close();
    setProblem(null);
    setSuccess(message);
    void reload();
  };

  const remove = async (file: PublicFile) => {
    if (busy) return;
    setBusy(true);
    setDialogError(null);
    try {
      await deleteFile(file.name);
      finished(`Apagaste ${file.name}.pdf. Se a imagem do site tiver um ficheiro com este nome, é esse que volta a aparecer.`);
    } catch (error) {
      if (error instanceof AdminError && error.code && STALE.has(error.code)) {
        close();
        setSuccess(null);
        setProblem(error.message);
        void reload();
      } else {
        setDialogError(error instanceof AdminError ? error.message : 'Não foi possível apagar. Tenta novamente.');
      }
    } finally {
      setBusy(false);
    }
  };

  const copy = (file: PublicFile) => {
    const address = `${origin}${file.urlPath}`;
    void navigator.clipboard?.writeText(address).then(
      () => setCopied(file.name),
      () => setCopied(null),
    );
  };

  const columns: Column<PublicFile>[] = [
    {
      header: 'Ficheiro',
      rowHeader: true,
      cell: (file) => (
        <>
          <strong className="adm-name">{file.name}.pdf</strong>
          <span className="adm-sub" style={{ overflowWrap: 'anywhere' }}>
            {origin}
            {file.urlPath}
          </span>
        </>
      ),
    },
    {
      header: 'Tamanho',
      cell: (file) => formatSize(file.sizeBytes),
    },
    {
      header: 'Atualizado',
      cell: (file) => (
        <>
          <span>{formatDateTime(file.updatedAt)}</span>
          {file.byName && <span className="adm-sub">{file.byName}</span>}
        </>
      ),
    },
    {
      header: 'Ações',
      cell: (file) => (
        <div className="adm-proof-actions">
          <a
            href={file.urlPath}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Abrir ${file.name}.pdf (abre noutro separador)`}
            className={`btn ${BTN_SMALL}`}
          >
            Abrir
          </a>
          <button
            type="button"
            onClick={() => copy(file)}
            aria-label={`${copied === file.name ? 'Copiado' : 'Copiar endereço'} de ${file.name}.pdf`}
            className={`${BTN_SECONDARY} ${BTN_SMALL}`}
          >
            {copied === file.name ? 'Copiado' : 'Copiar endereço'}
          </button>
          <button
            type="button"
            onClick={() => {
              setDialogError(null);
              setDialog({ kind: 'replace', file });
            }}
            aria-label={`Substituir ${file.name}.pdf`}
            className={`${BTN_SECONDARY} ${BTN_SMALL}`}
          >
            Substituir
          </button>
          <button
            type="button"
            onClick={() => {
              setDialogError(null);
              setDialog({ kind: 'delete', file });
            }}
            aria-label={`Apagar ${file.name}.pdf`}
            className={`${BTN_DANGER} ${BTN_SMALL}`}
          >
            Apagar
          </button>
        </div>
      ),
    },
  ];

  return (
    <>
      <PageHero title="Ficheiros">
        PDFs com endereço próprio no site, como a brochura (<code>/brochura.pdf</code>). Escolhe o ficheiro e o nome que terá no
        endereço. Um ficheiro enviado aqui passa à frente do que vem com o site; se o apagares, volta o que lá estava. Cada envio e
        cada remoção ficam no registo de ações.
      </PageHero>

      <div className="contents">
        <StatusMessage kind="success" message={success} />
        <StatusMessage kind="error" message={problem} />
      </div>

      <section aria-labelledby="files-title" className="card">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 id="files-title" ref={listTitle} tabIndex={-1} className={H2} style={{ margin: 0 }}>
            Ficheiros enviados
          </h2>
          <button
            type="button"
            onClick={() => {
              setDialogError(null);
              setDialog({ kind: 'upload' });
            }}
            disabled={state.status !== 'ready'}
            className={BTN_PRIMARY}
          >
            Carregar ficheiro…
          </button>
        </div>

        {state.status === 'loading' && <LoadStatus state="loading" />}
        {state.status === 'error' && (
          <LoadStatus
            state="error"
            title="Não foi possível carregar os ficheiros."
            message={adminLoadErrorMessage(state.error)}
            onRetry={() => void retry()}
          />
        )}
        {state.status === 'ready' && (
          <>
            <DataTable
              caption="Ficheiros enviados pelo painel"
              columns={columns}
              rows={state.files}
              rowKey={(file) => file.name}
              empty="Ainda não enviaste nenhum ficheiro. A brochura e o guia de parceiros que já estão no site continuam a funcionar."
            />
            <p className={`${HINT} mt-3`} style={{ marginBottom: 0 }}>Só PDF, até {Math.floor(state.maxBytes / (1024 * 1024))} MB cada.</p>
          </>
        )}
      </section>

      {state.status === 'ready' && dialog?.kind === 'upload' && (
        <UploadDialog maxBytes={state.maxBytes} origin={origin} onDone={finished} onClose={close} />
      )}
      {state.status === 'ready' && dialog?.kind === 'replace' && (
        <UploadDialog replacing={dialog.file} maxBytes={state.maxBytes} origin={origin} onDone={finished} onClose={close} />
      )}
      {dialog?.kind === 'delete' && (
        <ConfirmDialog
          title={`Apagar ${dialog.file.name}.pdf`}
          confirmLabel="Apagar"
          danger
          busy={busy}
          error={dialogError}
          onConfirm={() => void remove(dialog.file)}
          onCancel={close}
          description={
            <>
              <p className="m-0 mb-2">
                O endereço <strong className="text-branco" style={{ overflowWrap: 'anywhere' }}>{origin}{dialog.file.urlPath}</strong>{' '}
                deixa de mostrar este ficheiro. Se o site tiver um ficheiro com o mesmo nome de origem, volta a aparecer esse.
              </p>
              <p className="m-0">Vamos pedir-te a palavra-passe outra vez.</p>
            </>
          }
        />
      )}
    </>
  );
}
