const BASE = '/api';

export class ApiError extends Error {
  status: number;
  detail: unknown;
  retryAfter: string | null;

  constructor(status: number, message: string, detail?: unknown, retryAfter: string | null = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.detail = detail;
    this.retryAfter = retryAfter;
  }
}

export class NetworkError extends Error {
  constructor() {
    super('network');
    this.name = 'NetworkError';
  }
}

type HttpOptions = Omit<RequestInit, 'body'> & {
  body?: unknown;
  /** `blob`: a resposta é um ficheiro (um CSV), devolvido com o nome que o servidor lhe deu. */
  responseType?: 'blob';
};

export interface Download {
  blob: Blob;
  filename: string;
  /** Quantas linhas leva (o servidor diz em `X-Rows`), se disser. */
  rows: number | null;
}

let onUnauthorized: () => void = () => {};
export const setUnauthorizedHandler = (fn: () => void) => {
  onUnauthorized = fn;
};

// Dentro do painel um 401 não leva ao login do site: o painel regista aqui o seu próprio
// tratador (e retira-o ao sair), que tem prioridade sobre o geral.
let onAdminUnauthorized: (() => void) | null = null;
export const setAdminUnauthorizedHandler = (fn: (() => void) | null) => {
  onAdminUnauthorized = fn;
};

// 401 do painel que dizem «a sessão do painel não existe ou terminou»: a sessão do site
// pode continuar, por isso não são «sessão terminada» (quem os trata é o painel).
const ADMIN_SESSION_CODES = new Set(['admin_login_required', 'admin_session_expired']);

export async function http<T = unknown>(path: string, options: HttpOptions = {}): Promise<T> {
  const { body, headers, responseType, ...rest } = options;

  // Um ficheiro vai em multipart: o browser põe o Content-Type com o boundary.
  const isForm = body instanceof FormData;

  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      credentials: 'include', // envia sempre o cookie de sessão
      ...rest,
      headers: isForm ? headers : { 'Content-Type': 'application/json', ...headers },
      body: body === undefined || typeof body === 'string' || isForm ? body : JSON.stringify(body),
    });
  } catch {
    throw new NetworkError(); // nunca chama onUnauthorized
  }

  if (!res.ok) {
    const data = await res.json().catch(() => null);
    const detail = data?.detail;
    const message =
      typeof detail === 'string'
        ? detail
        : typeof detail?.message === 'string'
          ? detail.message
          : `HTTP ${res.status}`;

    // 401 que não significa «sessão terminada»: erro do próprio formulário (login, palavra-passe
    // atual errada), visitante sem sessão (sem cookie) ou a verificação inicial da sessão em
    // `/auth/me`, que não deve atirar para o login quem só está a ver páginas públicas.
    const isFormError401 =
      path === '/auth/login' ||
      path === '/auth/me' ||
      // a entrada do painel: um 401 aqui é «sem sessão no site», e o ecrã de entrada decide
      path === '/admin/session' ||
      (path === '/auth/password' && data?.detail === 'Current password is incorrect');
    const noSession = data?.detail === 'Not authenticated. Missing access token cookie.';
    const adminSessionEnded = typeof detail?.code === 'string' && ADMIN_SESSION_CODES.has(detail.code);
    if (res.status === 401 && !isFormError401 && !noSession && !adminSessionEnded) {
      (onAdminUnauthorized ?? onUnauthorized)();
    }

    throw new ApiError(res.status, message, detail, res.headers.get('Retry-After'));
  }

  if (responseType === 'blob') {
    const named = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '');
    const rows = Number(res.headers.get('X-Rows'));
    return { blob: await res.blob(), filename: named?.[1] ?? 'ficheiro.csv', rows: Number.isInteger(rows) && rows > 0 ? rows : null } as T;
  }
  return (res.status === 204 ? null : await res.json()) as T;
}