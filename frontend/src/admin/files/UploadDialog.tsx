import { useId, useRef, useState, type ChangeEvent, type SyntheticEvent } from 'react';
import { AdminError } from '../adminApi';
import { retryAfterMessage } from '../../utils/RetryAfter';
import Dialog from '../ui/Dialog';
import StatusMessage from '../ui/StatusMessage';
import { BTN_PRIMARY, BTN_SECONDARY, HINT, INPUT, LABEL } from '../ui/styles';
import {
  NAME_MAX_LENGTH,
  NAME_PATTERN,
  formatSize,
  looksLikePdf,
  replaceFile,
  suggestName,
  uploadFile,
  type PublicFile,
} from './filesApi';

function failure(error: unknown): string {
  if (error instanceof AdminError) {
    if (error.status === 429) return retryAfterMessage(error.retryAfter, 'Já enviaste vários ficheiros seguidos.');
    return error.message;
  }
  return 'Não foi possível enviar o ficheiro. Tenta outra vez.';
}

interface UploadDialogProps {
  /** Quando se troca o conteúdo de um ficheiro que já existe, o nome já está escolhido. */
  replacing?: PublicFile;
  maxBytes: number;
  /** O endereço do site, sem a barra final (`https://eneiconf.pt`), para mostrar o resultado. */
  origin: string;
  onDone: (message: string) => void;
  onClose: () => void;
}

/**
 * Enviar um PDF novo ou substituir um que já existe. No envio, o nome no site vem do nome do ficheiro
 * escolhido (sem `.pdf`, em minúsculas) e pode ser mudado; o `.pdf` é sempre acrescentado.
 */
export default function UploadDialog({ replacing, maxBytes, origin, onDone, onClose }: UploadDialogProps) {
  const ids = useId();
  const fileField = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState(replacing?.name ?? '');
  // Enquanto a pessoa não mexe no nome, ele acompanha o ficheiro escolhido.
  const [nameEdited, setNameEdited] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const nameValid = NAME_PATTERN.test(name);
  const maxMb = Math.floor(maxBytes / (1024 * 1024));

  const choose = (event: ChangeEvent<HTMLInputElement>) => {
    const chosen = event.target.files?.[0] ?? null;
    setFile(chosen);
    setError(null);
    if (chosen && !replacing && !nameEdited) setName(suggestName(chosen.name));
  };

  const problem = (): string | null => {
    if (!file) return null;
    if (!looksLikePdf(file)) return 'Só se aceitam ficheiros PDF.';
    if (file.size === 0) return 'O ficheiro está vazio.';
    if (file.size > maxBytes) return `O ficheiro tem ${formatSize(file.size)} e o máximo é ${maxMb} MB.`;
    return null;
  };
  const fileProblem = problem();
  const ready = file !== null && fileProblem === null && (replacing !== undefined || nameValid);

  const submit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || !ready || !file) return;
    setBusy(true);
    setError(null);
    const request = replacing ? replaceFile(replacing.name, file) : uploadFile(name, file);
    request.then(
      (saved) => {
        setBusy(false);
        onDone(
          saved.unchanged
            ? `O ficheiro enviado é igual ao que já estava em ${origin}${saved.file.urlPath}. Não foi alterado nada.`
            : replacing
              ? `Substituíste o ficheiro: ${origin}${saved.file.urlPath} mostra agora a versão nova.`
              : `Ficheiro enviado: ${origin}${saved.file.urlPath}`,
        );
      },
      (failed: unknown) => {
        setBusy(false);
        setError(failure(failed));
      },
    );
  };

  const address = replacing ? replacing.urlPath : nameValid ? `/${name}.pdf` : null;

  return (
    <Dialog
      title={replacing ? `Substituir ${replacing.name}.pdf` : 'Carregar ficheiro'}
      description={
        replacing
          ? 'O endereço fica igual; quem já o tem guardado passa a ver a versão nova.'
          : `Um PDF (até ${maxMb} MB) que passa a ter um endereço próprio no site.`
      }
      closable={!busy}
      onClose={onClose}
      initialFocus={fileField}
      footer={
        <>
          <button type="button" onClick={onClose} disabled={busy} className={BTN_SECONDARY}>
            Cancelar
          </button>
          <button type="submit" form={`${ids}-form`} disabled={busy || !ready} aria-busy={busy} className={BTN_PRIMARY}>
            {busy ? 'A enviar…' : replacing ? 'Substituir' : 'Enviar'}
          </button>
        </>
      }
    >
      <form id={`${ids}-form`} onSubmit={submit} noValidate className="grid gap-3">
        <div className="grid gap-1.5">
          <label htmlFor={`${ids}-file`} className={LABEL}>
            Ficheiro PDF
          </label>
          <input
            id={`${ids}-file`}
            ref={fileField}
            type="file"
            accept="application/pdf,.pdf"
            onChange={choose}
            aria-describedby={fileProblem ? `${ids}-file-problem` : undefined}
            aria-invalid={fileProblem !== null}
            className={INPUT}
          />
          {file && fileProblem === null && <span className={HINT}>{formatSize(file.size)}</span>}
          {fileProblem && (
            <span id={`${ids}-file-problem`} className="error-text">
              {fileProblem}
            </span>
          )}
        </div>

        {!replacing && (
          <div className="grid gap-1.5">
            <label htmlFor={`${ids}-name`} className={LABEL}>
              Nome no site
            </label>
            <div className="flex items-center gap-2">
              <input
                id={`${ids}-name`}
                type="text"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={NAME_MAX_LENGTH}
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
        )}

        {address && (
          <p className={HINT}>
            Vai ficar em{' '}
            <strong style={{ overflowWrap: 'anywhere' }}>
              {origin}
              {address}
            </strong>
            {replacing ? '' : '. Se já existir uma brochura ou outro ficheiro com este nome na imagem do site, este passa à frente.'}
          </p>
        )}
        <StatusMessage kind="error" message={error} />
      </form>
    </Dialog>
  );
}
