// Monta a aplicação inteira (com o painel) num MemoryRouter, com a API simulada do painel.
import { render } from "@testing-library/react";
import { BrowserRouter, MemoryRouter } from "react-router-dom";
import { vi } from "vitest";
import { AppShell } from "../App";
import { ME, SITE_USER, json, stubFetch, type Handler } from "./adminApiStub";
import Where from "./Where";

/** O primeiro teste de cada ficheiro carrega o painel (import dinâmico): com a máquina ocupada passa de 1 s. */
export const SLOW = { timeout: 8000 };

export const NOT_SIGNED_IN = json(401, { detail: "Not authenticated. Missing access token cookie." });
export const LOGIN_REQUIRED = json(401, { detail: { code: "admin_login_required", message: "x" } });
export const SESSION_EXPIRED = json(401, { detail: { code: "admin_session_expired", message: "x" } });
export const NO_DEPARTMENT = json(403, { detail: "Administrator access is required." });
export const meWith = (permissions: string[], departments: string[] = ["tech"]) => json(200, { ...ME, permissions, departments });

/**
 * Abre `path` com a API simulada. Por omissão: sessão no site e sessão do painel válida
 * (`/admin/me` 200); `routes` substitui o que cada teste precisa.
 */
export function openAdmin(path: string, routes: Record<string, Handler | Response> = {}, state?: unknown) {
  const stub = stubAdmin(routes);
  const view = render(
    <MemoryRouter initialEntries={[{ pathname: path.split("?")[0], search: path.includes("?") ? "?" + path.split("?")[1] : "", state }]}>
      <AppShell />
      <Where />
    </MemoryRouter>,
  );
  return { ...stub, ...view };
}

/** Como `openAdmin`, mas com o router do browser, para o «Voltar» e o «Avançar» a sério. */
export function openAdminInBrowser(path: string, routes: Record<string, Handler | Response> = {}) {
  const stub = stubAdmin(routes);
  window.history.replaceState(null, "", path);
  const view = render(
    <BrowserRouter>
      <AppShell />
      <Where />
    </BrowserRouter>,
  );
  return { ...stub, ...view };
}

function stubAdmin(routes: Record<string, Handler | Response>) {
  const stub = stubFetch({
    "GET /auth/me": json(200, SITE_USER),
    "POST /auth/logout": json(200, {}),
    "GET /admin/me": json(200, ME),
    "GET /admin/session": json(200, { eligible: true, active: false }),
    ...routes,
  });
  vi.stubGlobal("scrollTo", () => {});
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("reduce"), media: query,
    addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {},
  }));
  return stub;
}
