/// <reference types="vite/client" />
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import Footer from "../components/Footer";
import Navbar from "../components/Navbar";
import PartnersSection from "../components/PartnersSection";
import { renderRoute } from "../test/routes";

vi.mock("../utils/useAuth", () => ({
  useAuth: () => ({ user: null, loading: false, refresh: vi.fn(), logout: vi.fn() }),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Parcerias passa para a página inicial", () => {
  it("/parcerias leva à secção de parceiros da página inicial", async () => {
    await renderRoute("/parcerias");
    expect(document.getElementById("parceiros")).not.toBeNull();
    expect(screen.getByRole("heading", { name: /quem apoia o enei/i })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /quero ser parceiro/i })).toBeNull();
  });

  it("a barra de topo já não tem Parcerias e o rodapé liga à secção de parceiros", () => {
    render(
      <MemoryRouter>
        <Navbar />
        <Footer />
      </MemoryRouter>,
    );
    const nav = screen.getByRole("navigation", { name: "Principal" });
    expect(within(nav).queryByRole("link", { name: "Parcerias" })).toBeNull();
    expect(screen.getByRole("link", { name: "Parceiros" })).toHaveAttribute("href", "/#parceiros");
  });
});

const stubPartners = (response: () => Response) =>
  vi.stubGlobal("fetch", vi.fn(async () => response()));

const company = (name: string, tier: string) => ({ name, tier, image_url: `/api/content/media/${name}.webp`, width: 300, height: 100 });

const answer = (status: number, body: unknown) => () =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const levels = () => screen.queryAllByRole("heading", { level: 3 }).map((h) => h.textContent);

describe("a secção de parceiros por nível", () => {
  it("mostra os níveis que têm empresas, por ordem, e o nome como texto alternativo", async () => {
    stubPartners(answer(200, [company("Bitora", "gold"), company("UAlg", "partner"), company("Nimbus", "diamond")]));
    render(<PartnersSection />);

    expect(await screen.findByRole("img", { name: "Nimbus" })).toHaveAttribute("src", "/api/content/media/Nimbus.webp");
    expect(levels()).toEqual(["<DIAMOND />", "<GOLD />", "<PARCEIROS />"]);
    expect(within(screen.getByRole("list", { name: "<GOLD />" })).getByRole("img", { name: "Bitora" })).toBeInTheDocument();
  });

  it.each([
    ["a API falha", answer(500, { detail: "boom" })],
    ["a resposta não tem a forma combinada", answer(200, [{ name: "Sem nível" }])],
  ])("se %s, fica a cópia que vai no site", async (_case, response) => {
    stubPartners(response);
    render(<PartnersSection />);

    expect(await screen.findByRole("img", { name: "Universidade do Algarve" })).toBeInTheDocument();
    expect(screen.getAllByRole("img")).toHaveLength(8);
    expect(levels()).toEqual(["<PARCEIROS />"]);
  });

  it("sem empresas não há secção, nem título nem logótipos antigos", async () => {
    stubPartners(answer(200, []));
    const { container } = render(<PartnersSection />);

    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });
});

describe("endereços de contacto", () => {
  it("nenhum endereço @enei.pt sobrou no código (o domínio do evento é eneiconf.pt)", () => {
    const sources = import.meta.glob("../**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
    const offenders = Object.entries(sources)
      .filter(([file]) => !file.includes(".test."))
      .filter(([, text]) => /@enei\.pt/.test(text))
      .map(([file]) => file);
    expect(offenders).toEqual([]);
  });
});
