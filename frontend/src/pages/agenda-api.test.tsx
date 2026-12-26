import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Agenda, { SAVED_KEY } from "./Agenda";
import Sobre from "./Sobre";
import { AGENDA, parseAgenda } from "../content/agenda";
import { PATIENCE_MS } from "../utils/useSiteContent";

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const session = (over: Record<string, unknown> = {}) => ({
  id: "sex-1000-react",
  day: "sexta",
  start: "2027-04-02T10:00",
  end: "2027-04-02T11:00",
  title: "Workshop de React",
  kind: "Workshop",
  category: "workshops",
  location: "Sala 2.14",
  speaker: "Ana Silva",
  company: "Empresa X",
  announce: null,
  paid: false,
  image_url: "/api/content/media/abc.webp",
  ...over,
});

const answer = (body: unknown) =>
  vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" } }))));

const open = (element: React.ReactElement = <Agenda />) =>
  render(
    <MemoryRouter initialEntries={["/agenda?dia=sexta"]}>
      <main>{element}</main>
    </MemoryRouter>,
  );

const card = (id: string) => document.getElementById(id)!;

describe("Agenda com o programa do painel", () => {
  it("mostra o que o painel tem: hora, local, quem fala e o retrato", async () => {
    answer({ sessions: [session()] });
    open();

    await screen.findByRole("heading", { name: "Workshop de React" });
    expect(card("sex-1000-react")).toHaveTextContent("10:00 – 11:00");
    expect(card("sex-1000-react")).toHaveTextContent("Sala 2.14");
    expect(card("sex-1000-react")).toHaveTextContent("Ana Silva · Empresa X");
    expect(screen.getByRole("img", { name: "Retrato de Ana Silva" })).toHaveAttribute("src", "/api/content/media/abc.webp");
    expect(document.querySelectorAll(".ag-card")).toHaveLength(1);
  });

  it("sem fotografia fica a silhueta; só diz «por anunciar» se não houver orador", async () => {
    answer({
      sessions: [
        session({ id: "com-nome", image_url: null }),
        session({ id: "sem-nome", image_url: null, speaker: null, company: null }),
      ],
    });
    open();

    await screen.findAllByRole("heading", { name: "Workshop de React" });
    expect(card("com-nome").querySelector("img")).toHaveAttribute("alt", "");
    expect(card("sem-nome").querySelector("img")).toHaveAttribute("alt", "Retrato do orador por anunciar");
  });

  it("sem imagem mostra o ícone escolhido; a fotografia ganha-lhe sempre", async () => {
    answer({
      sessions: [
        session({ id: "escolhido", image_url: null, speaker: null, company: null, icon: "talk" }),
        session({ id: "momento", category: "encontro", kind: "Social", image_url: null, speaker: null, company: null, icon: "trophy" }),
        session({ id: "com-foto", icon: "talk" }),
        session({ id: "de-origem", category: "encontro", title: "Banho", image_url: null, speaker: null, company: null, icon: null }),
      ],
    });
    open();

    await screen.findAllByRole("heading", { name: "Workshop de React" });
    const drawing = (id: string) => card(id).querySelector("[data-symbol]")?.getAttribute("data-symbol");
    expect([drawing("escolhido"), drawing("momento"), drawing("com-foto"), drawing("de-origem")]).toEqual(["talk", "trophy", undefined, "activity"]);
    expect(card("com-foto").querySelector("img")).toHaveAttribute("src", "/api/content/media/abc.webp");
    expect(card("escolhido").querySelector("img")).toBeNull();
  });

  it("num momento a imagem é a da atividade; a paga leva o aviso; a quinta é azul", async () => {
    answer({
      sessions: [
        session({ id: "rally", title: "Rally", kind: "Noite", category: "encontro", speaker: null, company: null, paid: true }),
        session({ id: "chegada", day: "quinta", start: "2027-04-01T16:00", end: null, title: "Chegada", image_url: null }),
      ],
    });
    open();

    await screen.findByRole("heading", { name: "Rally" });
    expect(screen.getByRole("img", { name: "Imagem: Rally" })).toBeInTheDocument();
    expect(card("rally")).toHaveTextContent("Atividade paga · Inscrição obrigatória");
    expect(screen.getByRole("button", { name: "Indisponível" })).toBeDisabled();
    expect(card("rally")).not.toHaveClass("ag-card--azul");
    fireEvent.click(screen.getByRole("tab", { name: /QUINTA/ }));
    expect(card("chegada")).toHaveClass("ag-card--azul");
  });

  it("enquanto não há resposta não mostra atividades nem diz que não há", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
    open();

    expect(document.querySelectorAll(".ag-card")).toHaveLength(0);
    expect(document.querySelector("[data-ag-result]")).toHaveTextContent(/^Sexta-feira, 2 de abril$/);
    expect(document.querySelector(".ag-empty")).toHaveAttribute("hidden");
  });

  it.each([
    ["a API falha", () => Promise.reject(new TypeError("offline"))],
    ["a resposta vem com outra forma", () => Promise.resolve(new Response('{"sessions":[{"id":1}]}', { headers: { "Content-Type": "application/json" } }))],
  ])("se %s, fica o programa que vai no site", async (_name, fetch) => {
    vi.stubGlobal("fetch", vi.fn(fetch));
    open();

    await screen.findByRole("heading", { name: "Dr Why" });
  });

  it("se demorar, mostra a cópia e a resposta substitui-a quando chega", async () => {
    vi.useFakeTimers();
    let arrive: (response: Response) => void = () => {};
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => (arrive = resolve))));
    open();

    await act(() => vi.advanceTimersByTimeAsync(PATIENCE_MS));
    expect(screen.getByRole("heading", { name: "Dr Why" })).toBeInTheDocument();
    await act(async () => {
      arrive(new Response(JSON.stringify({ sessions: [session()] }), { headers: { "Content-Type": "application/json" } }));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.queryByRole("heading", { name: "Dr Why" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Workshop de React" })).toBeInTheDocument();
  });

  it("uma sessão guardada que só o painel tem continua guardada", async () => {
    localStorage.setItem(SAVED_KEY, JSON.stringify(["sex-1000-react"]));
    answer({ sessions: [session()] });
    open();

    expect(await screen.findByRole("button", { name: "Remover dos guardados: Workshop de React" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Guardados/ })).toHaveTextContent("Guardados 1");
  });

  it("o Sobre conta as atividades do painel", async () => {
    answer({ sessions: [session(), session({ id: "outra" })] });
    open(<Sobre />);

    expect(await screen.findByText("2", { selector: ".fact strong" })).toBeInTheDocument();
  });
});

describe("parseAgenda", () => {
  it("um programa vazio é um programa; o resto do que não encaixa é recusado", () => {
    expect(parseAgenda({ sessions: [] })).toEqual([]);
    for (const raw of [null, {}, { sessions: [null] }, { sessions: [session({ day: "segunda" })] }, { sessions: [session({ category: "x" })] }]) {
      expect(parseAgenda(raw)).toBeNull();
    }
  });

  it("a cópia do site tem uma atividade paga, o Rally Tascas", () => {
    expect(AGENDA.filter((item) => item.paid).map((item) => item.id)).toEqual(["sab-2130-rally-tascas"]);
  });
});
