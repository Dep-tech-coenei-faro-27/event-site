import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { axe } from "vitest-axe";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Dietary, DietaryChoices } from "../../utils/dietary";
import { ApiError, NetworkError } from "../../utils/http";
import DietarySection from "./DietarySection";

const mocks = vi.hoisted(() => ({ getDietary: vi.fn(), saveDietary: vi.fn(), deleteDietary: vi.fn() }));
vi.mock("../../utils/dietary", async (original) => ({ ...(await original<object>()), ...mocks }));

const choices = (extra: Partial<DietaryChoices> = {}): DietaryChoices => ({
  vegetarian: false,
  vegan: false,
  gluten_free: false,
  lactose_free: false,
  other: null,
  ...extra,
});

const dietary = (extra: Partial<Dietary> = {}): Dietary => ({
  applies: true,
  can_change: true,
  change_until: "2027-03-18T23:59:59Z",
  preferences: null,
  ...extra,
});

const show = async (data: Dietary) => {
  mocks.getDietary.mockResolvedValue(data);
  const view = render(
    <MemoryRouter>
      <DietarySection />
    </MemoryRouter>,
  );
  await waitFor(() => expect(mocks.getDietary).toHaveBeenCalled());
  return view;
};

const save = () => screen.getByRole("button", { name: "Guardar" });

beforeEach(() => Object.values(mocks).forEach((mock) => mock.mockReset()));
afterEach(cleanup);

describe("alimentação na área pessoal", () => {
  it("sem refeições no bilhete não aparece nada", async () => {
    const { container } = await show(dietary({ applies: false, can_change: false }));
    expect(container).toBeEmptyDOMElement();
  });

  it("fechada é uma pergunta; só guarda com uma opção e o consentimento", async () => {
    mocks.saveDietary.mockResolvedValue(dietary({ preferences: choices({ vegan: true, other: "Frutos secos" }) }));
    const { container } = await show(dietary());
    expect(await screen.findByText("Tens alguma restrição alimentar?")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Indicar" }));
    expect(screen.getByRole("checkbox", { name: "Vegetariano" })).toHaveFocus();
    expect(save()).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: /autorizo/i }));
    expect(save()).toBeDisabled(); // ainda não disse nada
    fireEvent.change(screen.getByLabelText("Outras ou alergias"), { target: { value: "   " } });
    expect(save()).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Outras ou alergias"), { target: { value: "Frutos secos" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Vegano" }));
    expect((await axe(container)).violations).toEqual([]);
    fireEvent.click(save());

    expect(await screen.findByText("Vegano · Frutos secos")).toBeInTheDocument();
    expect(mocks.saveDietary).toHaveBeenCalledWith(choices({ vegan: true, other: "Frutos secos" }));
    expect(screen.getByRole("status")).toHaveTextContent("Guardado.");
    // O foco muda num efeito, que pode correr já depois de o texto novo aparecer.
    await waitFor(() => expect(screen.getByRole("button", { name: "Alterar" })).toHaveFocus());
  });

  it("sem consentimento não guarda", async () => {
    await show(dietary());
    fireEvent.click(await screen.findByRole("button", { name: "Indicar" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Sem glúten" }));
    expect(save()).toBeDisabled();
    fireEvent.submit(save().closest("form")!);
    expect(mocks.saveDietary).not.toHaveBeenCalled();
  });

  it("o que já está guardado aparece, muda-se e apaga-se", async () => {
    mocks.deleteDietary.mockResolvedValue(null);
    await show(dietary({ preferences: choices({ vegetarian: true, lactose_free: true }) }));
    expect(await screen.findByText("Vegetariano · Sem lactose")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Alterar" }));
    expect(screen.getByRole("checkbox", { name: "Vegetariano" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: /autorizo/i })).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Apagar" }));

    expect(await screen.findByText("Apagado.")).toBeInTheDocument();
    expect(mocks.deleteDietary).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Indicar" })).toBeInTheDocument();
  });

  it("cancelar não guarda nada", async () => {
    await show(dietary());
    fireEvent.click(await screen.findByRole("button", { name: "Indicar" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(mocks.saveDietary).not.toHaveBeenCalled();
  });

  it("depois do prazo só se apaga, e com um segundo toque", async () => {
    mocks.deleteDietary.mockResolvedValue(null);
    await show(dietary({ can_change: false, preferences: choices({ vegan: true }) }));
    expect(await screen.findByText("O prazo para alterar já passou.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Alterar" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Apagar" }));
    expect(mocks.deleteDietary).not.toHaveBeenCalled();
    expect(screen.getByText("Já não podes voltar a indicar.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Confirmar" }));

    expect(await screen.findByText("Apagado.")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("se o prazo fechar com a página aberta, diz e volta a perguntar ao servidor", async () => {
    mocks.saveDietary.mockRejectedValue(new ApiError(409, "closed"));
    await show(dietary());
    fireEvent.click(await screen.findByRole("button", { name: "Indicar" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Vegano" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /autorizo/i }));
    mocks.getDietary.mockResolvedValue(dietary({ can_change: false }));
    fireEvent.click(save());

    expect(await screen.findByRole("alert")).toHaveTextContent("O prazo para alterar já passou.");
    await waitFor(() => expect(screen.queryByRole("button", { name: "Indicar" })).toBeNull());
  });

  it("uma falha a guardar mantém o que se escreveu", async () => {
    mocks.saveDietary.mockRejectedValue(new NetworkError());
    await show(dietary());
    fireEvent.click(await screen.findByRole("button", { name: "Indicar" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Vegano" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /autorizo/i }));
    fireEvent.click(save());

    expect(await screen.findByRole("alert")).toHaveTextContent(/sem ligação/i);
    expect(screen.getByRole("checkbox", { name: "Vegano" })).toBeChecked();
  });

  it("uma falha a apagar diz que não apagou", async () => {
    mocks.deleteDietary.mockRejectedValue(new ApiError(500, "x"));
    await show(dietary({ preferences: choices({ vegan: true }) }));
    fireEvent.click(await screen.findByRole("button", { name: "Alterar" }));
    fireEvent.click(screen.getByRole("button", { name: "Apagar" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível apagar.");
  });

  it("se o bilhete deixar de ter refeições com a página aberta, a secção sai", async () => {
    mocks.saveDietary.mockRejectedValue(new ApiError(404, "no ticket"));
    const { container } = await show(dietary());
    fireEvent.click(await screen.findByRole("button", { name: "Indicar" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Vegano" }));
    fireEvent.click(screen.getByRole("checkbox", { name: /autorizo/i }));
    mocks.getDietary.mockResolvedValue(dietary({ applies: false, can_change: false }));
    fireEvent.click(save());

    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it("se não carregar, deixa tentar outra vez", async () => {
    mocks.getDietary.mockRejectedValueOnce(new NetworkError()).mockResolvedValue(dietary());
    render(
      <MemoryRouter>
        <DietarySection />
      </MemoryRouter>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Tentar outra vez" }));
    expect(await screen.findByRole("button", { name: "Indicar" })).toBeInTheDocument();
  });
});
