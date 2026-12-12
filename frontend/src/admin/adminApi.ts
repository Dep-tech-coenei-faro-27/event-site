import { ApiError, http, type Download } from '../utils/http';
import { CODE, PERMISSIONS_MAY_HAVE_CHANGED, SESSION_ENDED_CODES, messageFor } from './errors';

/** Um erro do painel já traduzido: `message` está em português e pode ir direto ao ecrã. */
export class AdminError extends Error {
  /** O código estável do backend (`detail.code`), ou `null` quando só há o estado HTTP. */
  code: string | null;
  status: number;
  retryAfter: string | null;

  constructor(status: number, code: string | null, retryAfter: string | null = null) {
    super(messageFor(code, status));
    this.name = 'AdminError';
    this.code = code;
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

function toAdminError(error: ApiError): AdminError {
  const detail = error.detail as { code?: unknown } | null | undefined;
  const code = typeof detail?.code === 'string' ? detail.code : null;
  return new AdminError(error.status, code, error.retryAfter);
}

// ── Avisos para o AdminContext ────────────────────────────────────────────────────────────────
type Listener = (error: AdminError) => void;
const sessionEnded = new Set<Listener>();
const maybeChanged = new Set<Listener>();

const subscribe = (set: Set<Listener>, fn: Listener) => {
  set.add(fn);
  return () => {
    set.delete(fn);
  };
};

/** Chamado quando a sessão do painel não existe ou terminou (401 do painel). */
export const onAdminSessionEnded = (fn: Listener) => subscribe(sessionEnded, fn);
/** Chamado num 403 depois do qual o que a pessoa pode fazer pode ter mudado. */
export const onAdminForbidden = (fn: Listener) => subscribe(maybeChanged, fn);

// ── Palavra-passe outra vez ───────────────────────────────────────────────────────────────────
// Quem desenha o diálogo (passo 3) regista uma função que o abre e responde `true` se a pessoa
// confirmou. Vários pedidos ao mesmo tempo partilham **um só** diálogo.
type ReauthPrompt = () => Promise<boolean>;
let reauthPrompt: ReauthPrompt | null = null;
let reauthPending: { promise: Promise<boolean>; cancel: () => void } | null = null;

/** Desiste do diálogo aberto (conta como «cancelado»), para nenhum pedido ficar à espera dele. */
function cancelReauth() {
  reauthPending?.cancel();
}

export const setReauthPrompt = (fn: ReauthPrompt | null) => {
  reauthPrompt = fn;
  // Quem desenhava o diálogo saiu: os pedidos à espera não podem ficar pendurados para sempre.
  if (!fn) cancelReauth();
};

function askForPassword(): Promise<boolean> {
  if (!reauthPrompt) return Promise.resolve(false);
  if (!reauthPending) {
    let cancel: () => void = () => {};
    const cancelled = new Promise<boolean>((resolve) => {
      cancel = () => resolve(false);
    });
    const promise: Promise<boolean> = Promise.race([reauthPrompt().catch(() => false), cancelled]).finally(() => {
      if (reauthPending?.promise === promise) reauthPending = null;
    });
    reauthPending = { promise, cancel };
  }
  return reauthPending.promise;
}

// ── Pedidos ───────────────────────────────────────────────────────────────────────────────────
export interface AdminRequestOptions {
  body?: unknown;
  signal?: AbortSignal;
  /** A resposta é um ficheiro (ver `adminApi.download`). */
  download?: boolean;
  /** Não avisa o AdminContext (é o próprio contexto a pedir `/admin/me`: evita ciclos). */
  quiet?: boolean;
  /** A chave que torna uma escrita repetível sem a fazer duas vezes (cabeçalho `Idempotency-Key`). */
  idempotencyKey?: string;
}

async function send<T>(method: string, path: string, options: AdminRequestOptions, mayRetry: boolean): Promise<T> {
  try {
    return await http<T>(`/admin${path}`, {
      method,
      body: options.body,
      signal: options.signal,
      responseType: options.download ? 'blob' : undefined,
      // A verificação das escritas do servidor exige este cabeçalho: é posto aqui, num só sítio.
      headers: {
        'X-Admin-Request': '1',
        ...(options.idempotencyKey ? { 'Idempotency-Key': options.idempotencyKey } : {}),
      },
    });
  } catch (err) {
    if (!(err instanceof ApiError)) throw err; // falha de rede: quem chamou decide
    const error = toAdminError(err);

    // O servidor devolve `reauth_required` ANTES de fazer o que quer que seja: repetir uma vez,
    // depois de a pessoa confirmar a palavra-passe, não pode duplicar nada.
    if (error.code === CODE.REAUTH_REQUIRED && mayRetry && (await askForPassword())) {
      return send<T>(method, path, options, false);
    }

    if (!options.quiet) {
      if (error.status === 401 && error.code && SESSION_ENDED_CODES.has(error.code)) {
        cancelReauth(); // sem sessão do painel não há palavra-passe a confirmar
        sessionEnded.forEach((fn) => fn(error));
      } else if (error.status === 403 && PERMISSIONS_MAY_HAVE_CHANGED.has(error.code)) {
        maybeChanged.forEach((fn) => fn(error));
      }
    }
    throw error;
  }
}

export const adminApi = {
  get: <T = unknown>(path: string, options: AdminRequestOptions = {}) => send<T>('GET', path, options, true),
  post: <T = unknown>(path: string, body?: unknown, options: AdminRequestOptions = {}) =>
    send<T>('POST', path, { ...options, body }, true),
  put: <T = unknown>(path: string, body?: unknown, options: AdminRequestOptions = {}) =>
    send<T>('PUT', path, { ...options, body }, true),
  patch: <T = unknown>(path: string, body?: unknown, options: AdminRequestOptions = {}) =>
    send<T>('PATCH', path, { ...options, body }, true),
  /** Um `POST` cuja resposta é um ficheiro: o mesmo tratamento de erros e de palavra-passe que os outros pedidos. */
  download: (path: string, body?: unknown, options: AdminRequestOptions = {}) =>
    send<Download>('POST', path, { ...options, body, download: true }, true),
  delete: <T = unknown>(path: string, options: AdminRequestOptions = {}) => send<T>('DELETE', path, options, true),
};
