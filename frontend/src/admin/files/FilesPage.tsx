import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { usePageMeta } from '../../utils/usePageMeta';
import { AdminError } from '../adminApi';
import { formatDateTime } from '../format';
import { adminLoadErrorMessage } from '../loadError';
import PageHero from '../PageHero';
import ConfirmDialog from '../ui/ConfirmDialog';
import LoadStatus from '../ui/LoadStatus';
import StatusMessage from '../ui/StatusMessage';
import { BTN_PRIMARY, BTN_SECONDARY } from '../ui/styles';
import { useAdmin } from '../useAdmin';
import { ChevronIcon, CopyIcon, DocIcon, EditIcon, FolderIcon, FolderPlusIcon, OpenIcon, TrashIcon, UpIcon, UploadIcon } from './icons';
import NewFolderDialog from './NewFolderDialog';
import { FILES_PATH, FOLDER_PATTERN, baseName, deleteFile, folderPath, formatSize, type PublicFile } from './filesApi';
import UploadDialog from './UploadDialog';
import { useFiles } from './useFiles';

// Erros em que o que se vê no ecrã já não é verdade: fecha-se o diálogo e recarrega-se a lista.
const STALE = new Set(['not_found', 'name_taken']);

type Dialog = { kind: 'upload' } | { kind: 'new-folder' } | { kind: 'edit'; file: PublicFile } | { kind: 'delete'; file: PublicFile };

/** O que se vê na lista: as pastas (só na raiz) e os ficheiros da pasta aberta. */
type Item = { kind: 'folder'; key: string; name: string; count: number } | { kind: 'file'; key: string; file: PublicFile };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function itemsOf(files: PublicFile[], folder: string | null): Item[] {
  if (folder !== null) {
    return files.filter((f) => f.folder === folder).map((file) => ({ kind: 'file', key: file.name, file }));
  }
  const names = [...new Set(files.flatMap((f) => (f.folder ? [f.folder] : [])))].sort();
  return [
    ...names.map((name): Item => ({ kind: 'folder', key: `${name}/`, name, count: files.filter((f) => f.folder === name).length })),
    ...files.filter((f) => f.folder === null).map((file): Item => ({ kind: 'file', key: file.name, file })),
  ];
}

/**
 * Ficheiros: PDFs com endereço próprio no site (`/brochura.pdf`), na raiz ou numa pasta, vistos como num
 * explorador: barra de endereço com a pasta, uma barra de ações que vale para o item selecionado e a
 * lista. A pasta aberta vai no endereço da página. Só quem tem `content.files` chega aqui.
 */
export default function FilesPage() {
  usePageMeta('Ficheiros · Painel ENEI 2027', 'Enviar e remover os PDFs públicos do site.');
  const { folder: folderParam } = useParams();
  const navigate = useNavigate();
  const { profile } = useAdmin();
  const { state, reload, retry } = useFiles();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  // O item selecionado e a pasta em que foi selecionado: noutra pasta já não vale.
  const [selection, setSelection] = useState<{ folder: string | null; key: string } | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  if (!profile) return null;
  const origin = window.location.origin;
  const folder = folderParam ?? null;
  const reserved = state.status === 'ready' ? state.reservedFolders : [];
  const folderOk = folder === null || (FOLDER_PATTERN.test(folder) && !reserved.includes(folder));

  const files = state.status === 'ready' ? state.files : [];
  const items = folderOk ? itemsOf(files, folder) : [];
  const selected = selection && selection.folder === folder ? (items.find((i) => i.key === selection.key) ?? null) : null;
  const selectedFile = selected?.kind === 'file' ? selected.file : null;
  const allFolders = [...new Set(files.flatMap((f) => (f.folder ? [f.folder] : [])))];

  const close = () => {
    setDialog(null);
    setDialogError(null);
  };

  const finished = (message: string) => {
    close();
    setProblem(null);
    setSuccess(message);
    setSelection(null);
    void reload();
  };

  const openFolder = (name: string | null) => navigate(folderPath(name));

  const select = (item: Item) => {
    setSelection({ folder, key: item.key });
    setCopied(null);
  };

  const remove = async (file: PublicFile) => {
    if (busy) return;
    setBusy(true);
    setDialogError(null);
    try {
      await deleteFile(file.name);
      finished(`Apagaste ${file.name}.pdf.`);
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
    void navigator.clipboard?.writeText(`${origin}${file.urlPath}`).then(
      () => setCopied(file.name),
      () => setCopied(null),
    );
  };

  const ask = (next: Dialog) => {
    setDialogError(null);
    setDialog(next);
  };

  const hint = selectedFile
    ? `${origin}${selectedFile.urlPath}`
    : selected
      ? `${origin}/${selected.kind === 'folder' ? selected.name : ''}/`
      : null;
  const status = `${plural(items.length, 'item', 'itens')}${selected ? ' · 1 selecionado' : ''}`;

  const upload = folder ? `Carregar para ${folder}` : 'Carregar ficheiro';

  return (
    <>
      <PageHero title="Ficheiros">Envia e remove os PDFs públicos do site. Cada alteração fica no registo de ações.</PageHero>

      <div className="contents">
        <StatusMessage kind="success" message={success} />
        <StatusMessage kind="error" message={problem} />
      </div>

      <section aria-label="Explorador de ficheiros" className="adm-fx">
        <div className="adm-fx-bar">
          <button
            type="button"
            onClick={() => openFolder(null)}
            disabled={folder === null}
            aria-label="Subir para a raiz do site"
            className="adm-fx-iconbtn"
          >
            <UpIcon />
          </button>
          <nav aria-label="Pasta atual" className="adm-fx-crumbs">
            <FolderIcon />
            <ol>
              <li>
                {folder === null ? (
                  <span aria-current="page">~</span>
                ) : (
                  <Link to={FILES_PATH} title={window.location.host}>~</Link>
                )}
              </li>
              {folder !== null && (
                <li>
                  <ChevronIcon />
                  <span aria-current="page">{folder}</span>
                </li>
              )}
            </ol>
          </nav>
          <button
            type="button"
            onClick={() => ask({ kind: 'new-folder' })}
            disabled={state.status !== 'ready' || folder !== null}
            title={folder !== null ? 'As pastas só se criam na raiz do site.' : 'Nova pasta'}
            className={`${BTN_SECONDARY} adm-fx-btn`}
          >
            <FolderPlusIcon />
            <span className="adm-fx-lbl">Nova pasta</span>
          </button>
          <button
            type="button"
            onClick={() => ask({ kind: 'upload' })}
            disabled={state.status !== 'ready' || !folderOk}
            title={upload}
            className={`${BTN_PRIMARY} adm-fx-btn`}
          >
            <UploadIcon />
            <span className="adm-fx-lbl">{upload}</span>
          </button>
        </div>

        <div role="toolbar" aria-label="Ações do item selecionado" className="adm-fx-cmds">
          {selectedFile ? (
            <a href={selectedFile.urlPath} target="_blank" rel="noopener noreferrer" className="adm-fx-cmd">
              <OpenIcon />
              Abrir<span className="sr-only"> (abre noutro separador)</span>
            </a>
          ) : (
            <button
              type="button"
              disabled={selected?.kind !== 'folder'}
              onClick={() => selected?.kind === 'folder' && openFolder(selected.name)}
              className="adm-fx-cmd"
            >
              <OpenIcon />
              Abrir
            </button>
          )}
          <button type="button" disabled={!selectedFile} onClick={() => selectedFile && copy(selectedFile)} className="adm-fx-cmd">
            <CopyIcon />
            {selectedFile && copied === selectedFile.name ? 'Copiado' : 'Copiar endereço'}
          </button>
          <button
            type="button"
            disabled={!selectedFile}
            onClick={() => selectedFile && ask({ kind: 'edit', file: selectedFile })}
            className="adm-fx-cmd"
          >
            <EditIcon />
            Editar
          </button>
          <button
            type="button"
            disabled={!selectedFile}
            onClick={() => selectedFile && ask({ kind: 'delete', file: selectedFile })}
            className="adm-fx-cmd is-danger"
          >
            <TrashIcon />
            Apagar
          </button>
        </div>
        <p className="adm-fx-hint" style={{ overflowWrap: 'anywhere' }}>
          {hint ?? 'Escolhe um item para ver as ações. Duplo clique abre uma pasta.'}
        </p>

        {state.status === 'loading' && <LoadStatus state="loading" />}
        {state.status === 'error' && (
          <LoadStatus
            state="error"
            title="Não foi possível carregar os ficheiros."
            message={adminLoadErrorMessage(state.error)}
            onRetry={() => void retry()}
          />
        )}
        {state.status === 'ready' && !folderOk && (
          <p className="empty">
            Esta pasta não existe nem se pode criar. <Link to={FILES_PATH}>Voltar à raiz do site</Link>
          </p>
        )}
        {state.status === 'ready' && folderOk && items.length === 0 && (
          <p className="empty">Esta pasta está vazia. Só existe enquanto tiver ficheiros: carrega o primeiro.</p>
        )}
        {state.status === 'ready' && folderOk && items.length > 0 && (
          <table className="adm-fx-table">
            <caption className="sr-only">{folder ? `Ficheiros da pasta ${folder}` : 'Ficheiros e pastas na raiz do site'}</caption>
            <thead>
              <tr>
                <th scope="col">Nome</th>
                <th scope="col" className="adm-fx-hide">
                  Atualizado
                </th>
                <th scope="col" className="adm-fx-hide">
                  Tipo
                </th>
                <th scope="col" className="adm-fx-num">
                  Tamanho
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => {
                const on = selected?.key === item.key;
                const isFolder = item.kind === 'folder';
                // Dentro de uma pasta a migalha já diz onde se está: só o nome do ficheiro.
                const label = isFolder ? item.name : `${baseName(item.file.name)}.pdf`;
                return (
                  <tr key={item.key} className={on ? 'is-selected' : undefined}>
                    <th scope="row">
                      <button
                        type="button"
                        className={isFolder ? 'adm-fx-name is-folder' : 'adm-fx-name'}
                        aria-pressed={on}
                        onClick={() => select(item)}
                        onDoubleClick={() => (isFolder ? openFolder(item.name) : window.open(item.file.urlPath, '_blank', 'noopener'))}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' && isFolder) {
                            event.preventDefault();
                            openFolder(item.name);
                          }
                        }}
                      >
                        {isFolder ? <FolderIcon /> : <DocIcon />}
                        <span>{label}</span>
                        {isFolder && <span className="sr-only">(pasta)</span>}
                      </button>
                    </th>
                    <td className="adm-fx-hide">
                      {item.kind === 'file' ? (
                        <>
                          <span>{formatDateTime(item.file.updatedAt)}</span>
                          {item.file.byName && <span className="adm-sub">{item.file.byName}</span>}
                        </>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="adm-fx-hide">{isFolder ? 'Pasta' : 'PDF'}</td>
                    <td className="adm-fx-num">
                      {isFolder ? plural(item.count, 'ficheiro', 'ficheiros') : formatSize(item.file.sizeBytes)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}

        {state.status === 'ready' && (
          <div className="adm-fx-status">
            <span>{status}</span>
            <span>Só PDF, até {Math.floor(state.maxBytes / (1024 * 1024))} MB cada. Uma pasta existe enquanto tiver ficheiros.</span>
          </div>
        )}
      </section>

      {state.status === 'ready' && dialog?.kind === 'upload' && (
        <UploadDialog
          folder={folder}
          folders={allFolders}
          reservedFolders={state.reservedFolders}
          maxBytes={state.maxBytes}
          origin={origin}
          onDone={finished}
          onClose={close}
        />
      )}
      {state.status === 'ready' && dialog?.kind === 'new-folder' && (
        <NewFolderDialog
          reservedFolders={state.reservedFolders}
          origin={origin}
          onClose={close}
          onCreate={(name) => {
            close();
            navigate(folderPath(name));
            setDialog({ kind: 'upload' });
          }}
        />
      )}
      {state.status === 'ready' && dialog?.kind === 'edit' && (
        <UploadDialog
          editing={dialog.file}
          folders={allFolders}
          reservedFolders={state.reservedFolders}
          maxBytes={state.maxBytes}
          origin={origin}
          onDone={finished}
          onClose={close}
        />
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
                O endereço{' '}
                <strong className="text-branco" style={{ overflowWrap: 'anywhere' }}>
                  {origin}
                  {dialog.file.urlPath}
                </strong>{' '}
                deixa de mostrar este ficheiro.
              </p>
              <p className="m-0">Vamos pedir-te a palavra-passe outra vez.</p>
            </>
          }
        />
      )}
    </>
  );
}
