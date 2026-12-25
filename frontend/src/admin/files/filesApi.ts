import { adminApi } from '../adminApi';
import { InvalidResponseError, date, isObject, optionalText, parseList, text } from '../parse';

export { InvalidResponseError };

/**
 * Um PDF com endereço próprio no site: `name` é o nome no site, sem o `.pdf` e com a pasta à frente se a
 * tiver (`brochura` → `/brochura.pdf`, `documentos/guia` → `/documentos/guia.pdf`).
 */
export interface PublicFile {
  name: string;
  /** A pasta (`documentos`); `null` na raiz do site. */
  folder: string | null;
  urlPath: string;
  sizeBytes: number;
  createdAt: Date;
  updatedAt: Date;
  /** Quem o enviou por último; `null` se essa conta já não existe (ou se veio com o site: brochura e parceiros). */
  byName: string | null;
}

export interface FileList {
  files: PublicFile[];
  maxBytes: number;
  /** As pastas que o site já usa (páginas, API…): não se podem criar. */
  reservedFolders: string[];
}

export interface FileSaved {
  file: PublicFile;
  /** Era o mesmo ficheiro que já lá estava: nada mudou. */
  unchanged: boolean;
}

/** O mesmo que o backend aceita (`files.py`) e que o nginx deixa passar: o nome do ficheiro e o da pasta. */
export const NAME_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/;
export const FOLDER_PATTERN = NAME_PATTERN;
/** O nome inteiro (pasta, barra e ficheiro) cabe nisto: é o que o registo de ações guarda. */
export const FULL_NAME_MAX_LENGTH = 64;
export const NAME_MAX_LENGTH = 60;

/** A página dos ficheiros, na raiz ou numa pasta (`/admin/ficheiros/documentos`). */
export const FILES_PATH = '/admin/ficheiros';
export const folderPath = (folder: string | null): string => (folder ? `${FILES_PATH}/${folder}` : FILES_PATH);

/** `joinName('documentos', 'guia')` → `documentos/guia`; sem pasta fica só o nome. */
export const joinName = (folder: string | null, base: string): string => (folder ? `${folder}/${base}` : base);
/** O nome sem a pasta: `documentos/guia` → `guia`. */
export const baseName = (name: string): string => name.slice(name.lastIndexOf('/') + 1);

const number = (value: unknown, what: string): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new InvalidResponseError(what);
  return value;
};

export function parseFile(raw: unknown): PublicFile {
  if (!isObject(raw)) throw new InvalidResponseError('file');
  return {
    name: text(raw.name, 'file name'),
    folder: optionalText(raw.folder, 'file folder'),
    urlPath: text(raw.url_path, 'file url_path'),
    sizeBytes: number(raw.size_bytes, 'file size_bytes'),
    createdAt: date(raw.created_at, 'file created_at'),
    updatedAt: date(raw.updated_at, 'file updated_at'),
    byName: optionalText(raw.by_name, 'file by_name'),
  };
}

function parseSaved(raw: unknown): FileSaved {
  if (!isObject(raw) || typeof raw.unchanged !== 'boolean') throw new InvalidResponseError('file saved');
  return { file: parseFile(raw.file), unchanged: raw.unchanged };
}

export async function listFiles(): Promise<FileList> {
  const raw = await adminApi.get<unknown>('/files');
  if (!isObject(raw)) throw new InvalidResponseError('files');
  return {
    files: parseList(raw.items, parseFile, 'files items'),
    maxBytes: number(raw.max_bytes, 'files max_bytes'),
    reservedFolders: parseList(raw.reserved_folders, (item) => text(item, 'reserved folder'), 'files reserved_folders'),
  };
}

/** O nome pode ter uma pasta: a barra fica, o resto codifica-se. */
const encodePath = (name: string): string => name.split('/').map(encodeURIComponent).join('/');

const form = (file: File, name?: string): FormData => {
  const body = new FormData();
  if (name !== undefined) body.append('name', name);
  body.append('file', file);
  return body;
};

/** Um ficheiro novo, com o nome que terá no site. */
export async function uploadFile(name: string, file: File): Promise<FileSaved> {
  return parseSaved(await adminApi.post<unknown>('/files', form(file, name)));
}

/**
 * Edita um ficheiro que já existe: troca o conteúdo (o endereço fica igual), muda o nome (o endereço muda) ou as
 * duas coisas, num só pedido. Tem de haver pelo menos uma.
 */
export async function editFile(name: string, changes: { newName?: string; file?: File }): Promise<FileSaved> {
  const body = new FormData();
  if (changes.newName !== undefined) body.append('new_name', changes.newName);
  if (changes.file) body.append('file', changes.file);
  return parseSaved(await adminApi.put<unknown>(`/files/${encodePath(name)}`, body));
}

export async function deleteFile(name: string): Promise<void> {
  await adminApi.delete(`/files/${encodePath(name)}`);
}

/**
 * O nome sugerido a partir do ficheiro escolhido: sem o `.pdf`, sem acentos, em minúsculas e com
 * hífenes (`Brochura Final (2).pdf` → `brochura-final-2`). Vazio se não sobrar nada aproveitável.
 */
export function suggestName(filename: string): string {
  return filename
    .replace(/\.pdf$/i, '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, NAME_MAX_LENGTH)
    .replace(/-+$/, '');
}

/** O que o servidor também recusa, dito antes de enviar: o ficheiro tem de parecer um PDF. */
export const looksLikePdf = (file: File): boolean => file.type === 'application/pdf' || /\.pdf$/i.test(file.name);

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toLocaleString('pt-PT', { maximumFractionDigits: 0 })} kB`;
  return `${(bytes / (1024 * 1024)).toLocaleString('pt-PT', { maximumFractionDigits: 1 })} MB`;
}
