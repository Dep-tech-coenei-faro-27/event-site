// A API simulada para os testes do painel: responde por caminho e guarda os pedidos feitos.
import { vi } from "vitest";

export const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

export const SITE_USER = {
  id: 7, name: "Rita Chefe", email: "rita@example.com", role: "user", is_verified: true,
  qr_code: null, ticket: null, pending_payment: null, refund_due: null,
};

export const ME = {
  id: 7, name: "Rita Chefe", email: "rita@example.com", role: "user", is_verified: true,
  student_verification_status: "none", phone: null,
  departments: ["tech"], permissions: ["access.manage", "audit.read"],
  password_confirmed_until: null,
};

export type Handler = (init: RequestInit | undefined, url: string) => Response | Promise<Response>;

export interface Call { method: string; path: string; headers: Record<string, string>; body: unknown }

/** `routes`: «MÉTODO /caminho» → resposta. O que não estiver na lista devolve 404. */
export function stubFetch(routes: Record<string, Handler | Response>) {
  const calls: Call[] = [];
  const mock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const path = url.replace(/^\/api/, "");
    const method = (init?.method ?? "GET").toUpperCase();
    const headers = Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>));
    let body: unknown = init?.body;
    if (typeof body === "string") { try { body = JSON.parse(body); } catch { /* texto */ } }
    calls.push({ method, path, headers, body });
    const handler = routes[`${method} ${path}`];
    if (!handler) return json(404, { detail: "Not found" });
    return handler instanceof Response ? handler.clone() : handler(init, url);
  });
  vi.stubGlobal("fetch", mock);
  return { calls, mock };
}

export const countCalls = (calls: Call[], key: string) =>
  calls.filter((c) => `${c.method} ${c.path}` === key).length;
