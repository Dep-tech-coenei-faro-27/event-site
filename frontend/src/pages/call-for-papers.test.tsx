import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Footer from "../components/Footer";
import { CMT_ACKNOWLEDGMENT, cfpPeriod, parseCfpDates, parseCommittee, type CfpDates } from "../content/cfp";
import CallForPapers from "./CallForPapers";

const DATES = {
  opens_at: "2027-01-01T00:00:00Z",
  closes_at: "2027-01-31T23:59:59Z",
  notification_at: null,
  camera_ready_at: null,
  registration_at: null,
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** O que a API responde em cada endereço; por omissão as datas anunciadas e nenhuma comissão. */
function answer({ dates = DATES, committee = [] }: { dates?: unknown; committee?: unknown } = {}) {
  const fetchMock = vi.fn(async (url: string) => json(url.endsWith("/committee") ? committee : dates));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const offline = () => vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("offline"))));

beforeEach(() => {
  answer();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const BEFORE = new Date("2026-12-22T12:00:00Z");
const OPEN = new Date("2027-01-15T12:00:00Z");
const CLOSED = new Date("2027-02-02T12:00:00Z");
const CMT = "https://cmt3.research.microsoft.com/EXEMPLO";

function show(props: { now?: Date; submissionUrl?: string | null } = {}, path = "/call-for-papers") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <CallForPapers {...props} />
    </MemoryRouter>,
  );
}

const deadlineCard = () => screen.getByRole("button", { name: /Submission deadline/ });

/** A página com as datas já chegadas. */
async function open(...args: Parameters<typeof show>) {
  const view = show(...args);
  await waitFor(() => expect(deadlineCard()).toHaveTextContent(/2027|To be confirmed/));
  return view;
}

const submitLink = () => screen.queryByRole("link", { name: "Submit Your Paper" });
const submitButton = () => screen.queryByRole("button", { name: "Submit Your Paper" });

describe("Call for Papers: botão de submissão", () => {
  it.each([
    ["antes de abrir", BEFORE, CMT, /not yet open/],
    ["aberta, sem endereço do CMT", OPEN, null, /link will be coming shortly/],
    ["depois do prazo", CLOSED, CMT, "Submissions are closed."],
  ])("%s: botão indisponível", async (_label, now, submissionUrl, status) => {
    await open({ now, submissionUrl });
    expect(submitButton()).toBeDisabled();
    expect(submitLink()).toBeNull();
    expect(screen.getByText(status)).toBeInTheDocument();
  });

  it("aberta e com endereço: liga ao CMT noutro separador", async () => {
    await open({ now: OPEN, submissionUrl: CMT });
    expect(submitLink()).toHaveAttribute("href", CMT);
    expect(submitLink()).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("as fases mudam à meia-noite de Lisboa", () => {
    const dates = parseCfpDates(DATES) as CfpDates;
    expect(cfpPeriod(new Date("2026-12-31T23:59:59Z"), dates)).toBe("before");
    expect(cfpPeriod(new Date("2027-01-01T00:00:00Z"), dates)).toBe("open");
    expect(cfpPeriod(new Date("2027-01-31T23:59:59Z"), dates)).toBe("open");
    expect(cfpPeriod(new Date("2027-02-01T00:00:00Z"), dates)).toBe("closed");
  });
});

describe("Call for Papers: abas e cartões", () => {
  const selected = () => screen.getByRole("tab", { selected: true }).textContent;

  it("abre em Topics; um clique mostra só o conteúdo da aba escolhida", async () => {
    await open({ now: BEFORE });
    expect(selected()).toBe("Topics");
    fireEvent.click(screen.getByRole("tab", { name: "Requirements" }));
    expect(screen.getByRole("heading", { name: "Submission Requirements" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Topics of Interest" })).toBeNull();
  });

  it("a aba vem do endereço e um valor desconhecido cai em Topics", async () => {
    await open({ now: BEFORE }, "/call-for-papers?tab=faq");
    expect(selected()).toBe("FAQ");
    cleanup();
    await open({ now: BEFORE }, "/call-for-papers?tab=xpto");
    expect(selected()).toBe("Topics");
  });

  it("as setas passam à aba seguinte e voltam ao início", async () => {
    await open({ now: BEFORE }, "/call-for-papers?tab=faq");
    fireEvent.keyDown(screen.getByRole("tab", { name: "FAQ" }), { key: "ArrowRight" });
    expect(selected()).toBe("Topics");
    expect(screen.getByRole("tab", { name: "Topics" })).toHaveFocus();
  });

  it("os cartões de datas trocam o texto por baixo", async () => {
    await open({ now: BEFORE });
    expect(screen.getByText(/We are looking for original research/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Submission deadline/ }));
    expect(screen.getByText(/Submit before the deadline/)).toBeInTheDocument();
    expect(screen.queryByText(/We are looking for original research/)).toBeNull();
  });

  it.each([
    [BEFORE, "Call for Papers Opens"],
    [OPEN, "Paper Submission Deadline"],
    [CLOSED, "Acceptance Notification"],
  ])("em %s destaca «%s»", async (now, label) => {
    const { container } = await open({ now }, "/call-for-papers?tab=dates");
    const current = container.querySelectorAll('[aria-current="step"]');
    expect(current).toHaveLength(1);
    expect(current[0]).toHaveTextContent(label);
  });
});

describe("Call for Papers: apresentação", () => {
  it("a lista «Before you submit» é só para ler", async () => {
    await open({ now: BEFORE }, "/call-for-papers?tab=how-to-submit");
    expect(screen.getByText("I have my Microsoft CMT account")).toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("o separador Review é uma linha do tempo com os seis passos por ordem", async () => {
    await open({ now: BEFORE }, "/call-for-papers?tab=review");
    const titles = screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    expect(titles.slice(0, 6)).toEqual(["Prepare", "Submit", "Assignment", "Review", "Decision", "Final version"]);
  });

  it("o contacto é um botão que abre um email, sem o endereço escrito", async () => {
    await open({ now: BEFORE });
    expect(screen.getByRole("link", { name: "Contact us" })).toHaveAttribute("href", "mailto:coenei@aaualg.pt");
    expect(screen.queryByText("coenei@aaualg.pt")).toBeNull();
  });
});

describe("Call for Papers: datas definidas no painel", () => {
  const CHANGED = {
    ...DATES,
    opens_at: "2027-01-05T00:00:00Z",
    closes_at: "2027-02-14T23:59:59Z",
    notification_at: "2027-03-01T12:00:00Z",
  };

  it("mostra as datas da API nos cartões, no estado, nas datas e no FAQ", async () => {
    const fetchMock = answer({ dates: CHANGED });
    await open({ now: BEFORE }, "/call-for-papers?tab=dates");

    expect(screen.getByText(/They open on January 5, 2027/)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith("/api/cfp/dates", expect.anything());
    expect(deadlineCard()).toHaveTextContent("February 14, 2027");
    expect(screen.getByText("March 1, 2027")).toBeInTheDocument();
    expect(screen.getAllByText("To be announced")).toHaveLength(2);
    fireEvent.click(screen.getByRole("tab", { name: "FAQ" }));
    expect(screen.getByText(/open on January 5, 2027, and close on February 14, 2027/)).toBeInTheDocument();
    expect(screen.queryByText(/January 31/)).toBeNull();
  });

  it("um prazo alargado volta a abrir as submissões", async () => {
    answer({ dates: CHANGED });
    await open({ now: CLOSED, submissionUrl: CMT });
    expect(submitLink()).toHaveAttribute("href", CMT);
  });

  it.each([
    ["vazia", {}],
    ["sem prazo", { ...CHANGED, closes_at: null }],
    ["com uma data ilegível", { ...CHANGED, notification_at: "soon" }],
  ])("uma resposta %s não é usada", (_label, body) => {
    expect(parseCfpDates(body)).toBeNull();
  });

  it("enquanto as datas não chegam não mostra nenhuma", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
    const { container } = show({ now: BEFORE }, "/call-for-papers?tab=dates");
    expect(deadlineCard()).not.toHaveTextContent(/\d{4}/);
    expect(screen.queryByText(/January|To be confirmed|To be announced/)).toBeNull();
    expect(container.querySelector('[aria-current="step"]')).toBeNull();
    expect(submitButton()).toBeDisabled();
  });

  it.each([
    ["a API não responde", offline],
    ["a resposta vem estragada", () => answer({ dates: { opens_at: "ontem" } })],
  ])("se %s, diz que as datas estão por confirmar e não inventa nenhuma", async (_label, break_) => {
    break_();
    const { container } = await open({ now: OPEN, submissionUrl: CMT }, "/call-for-papers?tab=dates");
    expect(deadlineCard()).toHaveTextContent("To be confirmed");
    expect(screen.getByText(/dates are to be confirmed/)).toBeInTheDocument();
    expect(screen.queryByText(/January/)).toBeNull();
    expect(container.querySelector('[aria-current="step"]')).toBeNull();
    expect(submitButton()).toBeDisabled();
    expect(submitLink()).toBeNull();
  });
});

describe("Call for Papers: depois do prazo", () => {
  it("os cartões deixam de pedir que se submeta", async () => {
    await open({ now: CLOSED });
    expect(screen.getByText(/Submissions are closed\. Manuscripts are assigned/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Submissions opened/ }));
    expect(screen.getByText(/ran from January 1, 2027 to January 31, 2027 and are now closed/)).toBeInTheDocument();
    expect(screen.queryByText(/Submit before the deadline|upload your paper/)).toBeNull();
  });

  const LATE = {
    ...DATES,
    notification_at: "2027-03-01T12:00:00Z",
    camera_ready_at: "2027-03-20T12:00:00Z",
  };

  it.each([
    ["a resposta aos autores por chegar", "2027-02-15T12:00:00Z", "Acceptance Notification"],
    ["a resposta já dada", "2027-03-02T12:00:00Z", "Camera-Ready Submission Deadline"],
    ["a versão final entregue", "2027-03-25T12:00:00Z", "Author Registration Deadline"],
  ])("com %s, destaca a próxima data", async (_label, now, label) => {
    answer({ dates: LATE });
    const { container } = await open({ now: new Date(now) }, "/call-for-papers?tab=dates");
    expect(container.querySelector('[aria-current="step"]')).toHaveTextContent(label);
  });

  it("acabada a conferência, nenhuma data fica em destaque", async () => {
    answer({ dates: { ...LATE, registration_at: "2027-03-31T12:00:00Z" } });
    const { container } = await open({ now: new Date("2027-04-05T12:00:00Z") }, "/call-for-papers?tab=dates");
    expect(container.querySelector('[aria-current="step"]')).toBeNull();
  });
});

describe("Call for Papers: comissão", () => {
  const PEOPLE = [
    { name: "Olga Exemplo", affiliation: "Universidade do Algarve", role: "General Chair", section: "organizing" },
    { name: "Ana Exemplo", affiliation: "Universidade de Faro", role: null, section: "program" },
  ];
  const tab = "/call-for-papers?tab=committee";

  it("mostra os grupos pela ordem, com nome, função e instituição", async () => {
    answer({ committee: PEOPLE });
    show({ now: BEFORE }, tab);
    expect(await screen.findByText("Olga Exemplo")).toBeInTheDocument();
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual([
      "Organizing Committee",
      "Program Committee",
    ]);
    expect(screen.getByRole("table", { name: "Organizing Committee" })).toBeInTheDocument();
    expect(screen.getByRole("row", { name: "Olga Exemplo Universidade do Algarve General Chair" })).toBeInTheDocument();
    expect(screen.getByRole("row", { name: "Ana Exemplo Universidade de Faro" })).toBeInTheDocument();
    expect(screen.queryByText(/will be announced by the organizing committee/)).toBeNull();
  });

  it("um grupo vazio não aparece", async () => {
    answer({ committee: PEOPLE.slice(1) });
    show({ now: BEFORE }, tab);
    expect(await screen.findByText("Ana Exemplo")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Organizing Committee" })).toBeNull();
  });

  it("sem ninguém, diz que será anunciada", async () => {
    show({ now: BEFORE }, tab);
    expect(await screen.findByText(/members of the Program Committee will be announced/)).toBeInTheDocument();
  });

  it("se a lista não chegar, não diz que está por anunciar", async () => {
    offline();
    show({ now: BEFORE }, tab);
    expect(await screen.findByText(/committee list could not be loaded/)).toBeInTheDocument();
    expect(screen.queryByText(/will be announced by the organizing committee/)).toBeNull();
  });

  it.each([
    ["que não é uma lista", {}],
    ["com um grupo desconhecido", [{ ...PEOPLE[0], section: "x" }]],
    ["sem instituição", [{ name: "Ana", role: null, section: "program" }]],
  ])("uma resposta %s não é usada", (_label, body) => {
    expect(parseCommittee(body)).toBeNull();
  });
});

describe("Call for Papers: regras da Microsoft e página escondida", () => {
  it.each(["topics", "faq", "dates"])("o agradecimento ao CMT está sempre visível (aba %s)", (tab) => {
    show({ now: BEFORE }, `/call-for-papers?tab=${tab}`);
    expect(screen.getByText(CMT_ACKNOWLEDGMENT)).toBeInTheDocument();
  });

  it("pede para não ser indexada e tira o pedido ao sair", () => {
    const view = show({ now: BEFORE });
    expect(document.head.querySelector('meta[name="robots"]')).toHaveAttribute("content", "noindex, nofollow");
    view.unmount();
    expect(document.head.querySelector('meta[name="robots"]')).toBeNull();
  });

  it("o rodapé não liga à página (só se entra por ligação direta)", () => {
    const { container } = render(
      <MemoryRouter>
        <Footer />
      </MemoryRouter>,
    );
    expect(container.querySelector('a[href^="/call-for-papers"]')).toBeNull();
  });
});
