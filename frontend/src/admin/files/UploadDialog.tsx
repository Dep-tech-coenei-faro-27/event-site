import { useId, useRef, useState, type ChangeEvent, type SyntheticEvent } from 'react';
import { AdminError } from '../adminApi';
import { FILE_INPUT_CLASS } from '../../utils/fileInputClass';
import { retryAfterMessage } from '../../utils/RetryAfter';
import Dialog from '../ui/Dialog';
import StatusMessage from '../ui/StatusMessage';
import { BTN_PRIMARY, BTN_SECONDARY, HINT, INPUT, LABEL } from '../ui/styles';
import {
  FOLDER_PATTERN,
  FULL_NAME_MAX_LENGTH,
  NAME_MAX_LENGTH,
  NAME_PATTERN,
  baseName,
  editFile,
  formatSize,
  joinName,
  looksLikePdf,
  suggestName,
  uploadFile,
  type PublicFile,
} from './filesApi';

// Valores especiais do menu das pastas; as pastas de verdade são sempre nomes válidos, por isso não colidem.
const ROOT = '';
const NEW_FOLDER = '+';

function failure(error: unknown): string {
  if (error instanceof AdminError) {
    if (error.status === 429) return retryAfterMessage(error.retryAfter, 'Já enviaste vários ficheiros seguidos.');
    return error.message;
  }
  return 'Não foi possível enviar o ficheiro. Tenta outra vez.';
}

interface UploadDialogProps {
  /** Quando se edita um ficheiro que já existe: o nome vem preenchido e o ficheiro novo é opcional. */
  editing?: PublicFile;
  /** Ao enviar: a pasta onde se está (`null` na raiz). Fica fixa; para mudar de pasta usa-se «Editar». */
  folder?: string | null;
  /** As pastas que já têm ficheiros, para escolher ao editar (mudar um ficheiro de pasta). */
  folders: string[];
  /** As pastas que o site já usa: não se podem criar. */
  reservedFolders: string[];
  maxBytes: number;
  /** O endereço do site, sem a barra final (`https://eneiconf.pt`), para mostrar o resultado. */
  origin: string;
  onDone: (message: string) => void;
  onClose: () => void;
}

/**
 * Enviar um PDF novo ou editar um que já existe. No envio, o nome no site vem do nome do ficheiro
 * escolhido (sem `.pdf`, em minúsculas) e pode ser mudado; o `.pdf` é sempre acrescentado. Ao editar,
 * muda-se o nome, troca-se o ficheiro, ou as duas coisas de uma vez.
 */
export default function UploadDialog({
  editing,
  folder: uploadFolder = null,
  folders,
  reservedFolders,
  maxBytes,
  origin,
  onDone,
  onClose,
}: UploadDialogProps) {
  const ids = useId();
  const fileField = useRef<HTMLInputElement>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState(editing ? baseName(editing.name) : '');
  const [folderChoice, setFolderChoice] = useState(editing?.folder ?? ROOT);
  const [newFolder, setNewFolder] = useState('');
  // Enquanto a pessoa não mexe no nome, ele acompanha o ficheiro escolhido.
  const [nameEdited, setNameEdited] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Ao enviar, a pasta é a do sítio onde se está; só ao editar se escolhe (ou se cria) outra.
  const fixedFolder = !editing;
  const folder = fixedFolder ? (uploadFolder ?? '') : folderChoice === NEW_FOLDER ? newFolder : folderChoice;
  const folderValid = fixedFolder || (folder === '' ? folderChoice !== NEW_FOLDER : FOLDER_PATTERN.test(folder));
  const folderReserved = !fixedFolder && folderChoice === NEW_FOLDER && reservedFolders.includes(folder);
  const fullName = joinName(folder === '' ? null : folder, name);
  const nameValid = NAME_PATTERN.test(name) && fullName.length <= FULL_NAME_MAX_LENGTH;
  const renamed = editing !== undefined && fullName !== editing.name;
  const maxMb = Math.floor(maxBytes / (1024 * 1024));

  const choose = (event: ChangeEvent<HTMLInputElement>) => {
    const chosen = event.target.files?.[0] ?? null;
    setFile(chosen);
    setError(null);
    if (chosen && !editing && !nameEdited) setName(suggestName(chosen.name));
  };

  const problem = (): string | null => {
    if (!file) return null;
    if (!looksLikePdf(file)) return 'Só se aceitam ficheiros PDF.';
    if (file.size === 0) return 'O ficheiro está vazio.';
    if (file.size > maxBytes) return `O ficheiro tem ${formatSize(file.size)} e o máximo é ${maxMb} MB.`;
    return null;
  };
  const fileProblem = problem();
  // Ao editar basta mudar uma das duas coisas; ao enviar, o ficheiro é obrigatório.
  const ready = nameValid && folderValid && !folderReserved && fileProblem === null && (editing ? file !== null || renamed : file !== null);

  const submit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || !ready) return;
    const request = editing
      ? editFile(editing.name, {
          newName: renamed ? fullName : undefined,
          file: file ?? undefined,
        })
      : file && uploadFile(fullName, file);
    if (!request) return;
    setBusy(true);
    setError(null);
    request.then(
      (saved) => {
        setBusy(false);
        const path = saved.file.urlPath;
        if (saved.unchanged) {
          onDone(`Sem alterações: ${path} já tem este ficheiro.`);
        } else if (!editing) {
          onDone(`Ficheiro enviado: ${path}`);
        } else if (renamed) {
          const verb = (saved.file.folder ?? null) === (editing.folder ?? null) ? 'renomeado' : 'movido';
          onDone(`Ficheiro ${verb}${file ? ' e substituído' : ''}: ${editing.urlPath} → ${path}`);
        } else {
          onDone(`Ficheiro substituído: ${path}`);
        }
      },
      (failed: unknown) => {
        setBusy(false);
        setError(failure(failed));
      },
    );
  };

  const address = nameValid && folderValid && !folderReserved ? `/${fullName}.pdf` : null;
  const nameLimit = Math.min(NAME_MAX_LENGTH, FULL_NAME_MAX_LENGTH - (folder ? folder.length + 1 : 0));

  return (
    <Dialog
      title={editing ? `Editar ${editing.name}.pdf` : folder ? `Carregar para ${folder}` : 'Carregar ficheiro'}
      description={
        editing
          ? 'Muda o nome ou a pasta, troca o ficheiro, ou tudo de uma vez.'
          : `Um PDF (até ${maxMb} MB) que passa a ter um endereço próprio no site.`
      }
      closable={!busy}
      onClose={onClose}
      initialFocus={editing ? nameField : fileField}
      footer={
        <>
          <button type="button" onClick={onClose} disabled={busy} className={BTN_SECONDARY}>
            Cancelar
          </button>
          <button type="submit" form={`${ids}-form`} disabled={busy || !ready} aria-busy={busy} className={BTN_PRIMARY}>
            {busy ? (editing ? 'A guardar…' : 'A enviar…') : editing ? 'Guardar' : 'Enviar'}
          </button>
        </>
      }
    >
      <form id={`${ids}-form`} onSubmit={submit} noValidate className="grid gap-3">
        <div className="grid gap-1.5">
          <label htmlFor={`${ids}-file`} className={LABEL}>
            {editing ? 'Ficheiro PDF novo (opcional)' : 'Ficheiro PDF'}
          </label>
          <input
            id={`${ids}-file`}
            ref={fileField}
            type="file"
            accept="application/pdf,.pdf"
            onChange={choose}
            aria-describedby={fileProblem ? `${ids}-file-problem` : undefined}
            aria-invalid={fileProblem !== null}
            className={FILE_INPUT_CLASS}
          />
          {file && fileProblem === null && <span className={HINT}>{formatSize(file.size)}</span>}
          {!file && editing && <span className={HINT}>Sem escolher nada, fica o ficheiro que já lá está.</span>}
          {fileProblem && (
            <span id={`${ids}-file-problem`} className="error-text">
              {fileProblem}
            </span>
          )}
        </div>

        {
          <>
            {editing && (
              <div className="grid gap-1.5">
                <label htmlFor={`${ids}-folder`} className={LABEL}>
                  Pasta
                </label>
                <select id={`${ids}-folder`} value={folderChoice} onChange={(e) => setFolderChoice(e.target.value)} className={INPUT}>
                  <option value={ROOT}>Raiz do site</option>
                  {folders.map((existing) => (
                    <option key={existing} value={existing}>
                      {existing}
                    </option>
                  ))}
                  <option value={NEW_FOLDER}>Nova pasta…</option>
                </select>
                {folderChoice === NEW_FOLDER && (
                  <>
                    <input
                      id={`${ids}-new-folder`}
                      type="text"
                      aria-label="Nome da pasta nova"
                      autoComplete="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      maxLength={NAME_MAX_LENGTH}
                      value={newFolder}
                      onChange={(e) => setNewFolder(e.target.value.toLowerCase())}
                      aria-invalid={newFolder !== '' && (!folderValid || folderReserved)}
                      aria-describedby={`${ids}-folder-hint`}
                      className={INPUT}
                    />
                    <span id={`${ids}-folder-hint`} className={newFolder !== '' && (!folderValid || folderReserved) ? 'error-text' : HINT}>
                      {folderReserved
                        ? 'Essa pasta já é usada pelo site. Escolhe outro nome.'
                        : newFolder !== '' && !folderValid
                          ? 'Só letras minúsculas (sem acentos), números e hífenes; não pode começar nem acabar com hífen.'
                          : 'A pasta existe enquanto tiver ficheiros.'}
                    </span>
                  </>
                )}
              </div>
            )}

            <div className="grid gap-1.5">
              <label htmlFor={`${ids}-name`} className={LABEL}>
                Nome no site
              </label>
              <div className="flex items-center gap-2">
                {fixedFolder && folder !== '' && (
                  <span aria-hidden="true" style={{ whiteSpace: 'nowrap' }}>
                    {folder} /
                  </span>
                )}
                <input
                  id={`${ids}-name`}
                  ref={nameField}
                  type="text"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  maxLength={nameLimit}
                  value={name}
                  onChange={(e) => {
                    setNameEdited(true);
                    setName(e.target.value.toLowerCase());
                  }}
                  aria-invalid={name !== '' && !nameValid}
                  aria-describedby={`${ids}-name-hint`}
                  className={INPUT}
                />
                <span aria-hidden="true">.pdf</span>
              </div>
              <span id={`${ids}-name-hint`} className={name !== '' && !nameValid ? 'error-text' : HINT}>
                {name !== '' && !nameValid
                  ? 'Só letras minúsculas (sem acentos), números e hífenes; não pode começar nem acabar com hífen.'
                  : 'Letras minúsculas, números e hífenes. O .pdf é acrescentado.'}
              </span>
            </div>
          </>
        }

        {address && (
          <p className={HINT}>
            {renamed ? 'Passa a ficar em ' : editing ? 'Fica em ' : 'Vai ficar em '}
            <strong style={{ overflowWrap: 'anywhere' }}>
              {origin}
              {address}
            </strong>
            {renamed
              ? `. O endereço antigo (${editing?.urlPath}) deixa de mostrar este ficheiro: quem o tiver guardado deixa de o ver.`
              : editing
                ? '. O endereço fica igual; quem já o tem guardado passa a ver a versão nova.'
                : '.'}
          </p>
        )}
        <StatusMessage kind="error" message={error} />
      </form>
    </Dialog>
  );
}
