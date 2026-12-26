import { useCallback, useEffect, useRef, useState, type SyntheticEvent } from "react";
import { Link } from "react-router-dom";
import {
  DIETARY_OPTIONS,
  DIETARY_OTHER_MAX_LENGTH,
  deleteDietary,
  getDietary,
  saveDietary,
  type Dietary,
  type DietaryChoices,
} from "../../utils/dietary";
import { ApiError, NetworkError } from "../../utils/http";
import { BORDER } from "./AccountStyles";

const EMPTY: DietaryChoices = { vegetarian: false, vegan: false, gluten_free: false, lactose_free: false, other: null };

const BUTTON = `h-11 rounded-[2px] border ${BORDER} bg-transparent px-4 text-[12px] font-semibold text-[#d7e3f4] transition-colors hover:bg-white/5 disabled:cursor-default disabled:opacity-60`;

function failure(error: unknown): string {
  if (error instanceof NetworkError) return "Sem ligação. Verifica a rede e tenta outra vez.";
  if (error instanceof ApiError) {
    if (error.status === 409) return "O prazo para alterar já passou.";
    if (error.status === 401) return "A tua sessão terminou. Entra outra vez para continuar.";
  }
  return "Não foi possível guardar. Tenta outra vez.";
}

/** «Vegetariano · Sem lactose · Frutos secos». */
const summary = (choices: DietaryChoices) =>
  [...DIETARY_OPTIONS.filter(({ key }) => choices[key]).map(({ label }) => label), choices.other]
    .filter(Boolean)
    .join(" · ");

/** A caixa quadrada: a verdadeira está por baixo, para o teclado e o leitor de ecrã. */
function Box({ id, checked, onChange }: { id?: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <>
      <input id={id} type="checkbox" className="peer sr-only" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      <span
        aria-hidden="true"
        className="grid size-4 shrink-0 place-items-center border border-cinza-texto/60 text-[11px] leading-none text-transparent peer-checked:border-acento-principal peer-checked:bg-acento-principal peer-checked:text-[#02101c] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-acento-principal"
      >
        ✓
      </span>
    </>
  );
}

/**
 * Restrições alimentares, dentro do cartão do bilhete: só para quem tem refeições (quem decide é o
 * servidor). Fechada é uma linha; aberta, o formulário com o consentimento.
 */
export default function DietarySection() {
  const [data, setData] = useState<Dietary | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [draft, setDraft] = useState<DietaryChoices | null>(null); // `null`: fechada
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const focusOpenButton = useRef(false);

  const load = useCallback((signal?: AbortSignal) => {
    getDietary(signal).then(
      (next) => {
        setData(next);
        setLoadFailed(false);
      },
      () => {
        if (!signal?.aborted) setLoadFailed(true);
      },
    );
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const isOpen = draft !== null;
  useEffect(() => {
    if (isOpen) form.current?.querySelector<HTMLInputElement>("input")?.focus();
    else if (focusOpenButton.current) openButton.current?.focus();
    focusOpenButton.current = false;
  }, [isOpen]);

  if (data && !data.applies) return null;
  if (!data && !loadFailed) return null;

  const saved = data?.preferences ?? null;

  const open = () => {
    setDraft(saved ?? EMPTY);
    setConsent(saved !== null); // já o tinha dado ao guardar
    setMessage(null);
  };

  const close = () => {
    focusOpenButton.current = true;
    setDraft(null);
  };

  const change = (next: Partial<DietaryChoices>) => {
    setDraft((now) => now && { ...now, ...next });
    setMessage(null);
  };

  const run = async (request: () => Promise<Dietary>, done: string) => {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      setData(await request());
      close();
      setConfirmDelete(false);
      setMessage({ ok: true, text: done });
    } catch (error) {
      setMessage({ ok: false, text: failure(error) });
      // O prazo pode ter fechado com a página aberta: volta a perguntar.
      if (error instanceof ApiError && error.status === 409) {
        setDraft(null);
        load();
      }
    } finally {
      setBusy(false);
    }
  };

  const chosen = draft !== null && summary({ ...draft, other: draft.other?.trim() || null }) !== "";

  const submit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draft || !chosen || !consent) return;
    void run(() => saveDietary(draft), "Guardado.");
  };

  const remove = () => {
    // Depois do prazo não se volta a indicar: pede um segundo toque.
    if (data && !data.can_change && !confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    void run(async () => {
      await deleteDietary();
      return { ...data!, preferences: null };
    }, "Apagado.");
  };

  const removeButton = saved && (
    <button type="button" onClick={remove} disabled={busy} className={BUTTON}>
      {confirmDelete ? "Confirmar" : "Apagar"}
    </button>
  );

  return (
    <section id="alimentacao" aria-labelledby="dietary-heading" className={`border-t ${BORDER} px-5 py-4 min-[621px]:px-6 print:hidden`}>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 id="dietary-heading" className="m-0 text-[13px] font-bold text-white">
            Alimentação
          </h3>
          {data && !isOpen && (
            <p className="mb-0 mt-1 break-words text-[12px] text-cinza-texto">
              {saved ? summary(saved) : data.can_change ? "Tens alguma restrição alimentar?" : "Nada indicado."}
              {!data.can_change && <span className="block">O prazo para alterar já passou.</span>}
              {confirmDelete && <span className="block">Já não podes voltar a indicar.</span>}
            </p>
          )}
        </div>
        {data && !isOpen && data.can_change && (
          <button type="button" ref={openButton} onClick={open} className={BUTTON}>
            {saved ? "Alterar" : "Indicar"}
          </button>
        )}
        {data && !data.can_change && removeButton}
        {!data && (
          <button type="button" onClick={() => load()} className={BUTTON}>
            Tentar outra vez
          </button>
        )}
      </div>
      {!data && (
        <p role="alert" className="mb-0 mt-2 text-[12px] text-[#f6d2cd]">
          Não foi possível carregar.
        </p>
      )}

      {draft && (
        <form ref={form} onSubmit={submit} className="mt-3 grid gap-4">
          <fieldset className="m-0 grid grid-cols-2 gap-2 border-0 p-0 min-[621px]:grid-cols-4">
            <legend className="sr-only">Restrições</legend>
            {DIETARY_OPTIONS.map(({ key, label }) => (
              <label
                key={key}
                className={`flex h-11 cursor-pointer items-center gap-2.5 rounded-[2px] border ${BORDER} px-3 text-[13px] font-semibold text-cinza-texto has-checked:border-acento-principal has-checked:bg-[rgba(26,178,255,0.1)] has-checked:text-white`}
              >
                <Box checked={draft[key]} onChange={(checked) => change({ [key]: checked })} />
                {label}
              </label>
            ))}
          </fieldset>
          <div className="grid gap-1.5">
            <label htmlFor="dietary-other" className="text-[12px] text-cinza-texto">
              Outras ou alergias
            </label>
            <input
              id="dietary-other"
              value={draft.other ?? ""}
              maxLength={DIETARY_OTHER_MAX_LENGTH}
              autoComplete="off"
              onChange={(event) => change({ other: event.target.value })}
              className={`h-11 w-full min-w-0 rounded-[2px] border ${BORDER} bg-transparent px-3 text-[13px] text-white`}
            />
          </div>
          {/* A ligação fica a seguir à frase, fora do `label`: segui-la não marca a caixa. */}
          <div className="flex items-start gap-2.5 text-[12px] leading-4 text-cinza-texto">
            <label className="flex cursor-pointer">
              <Box id="dietary-consent" checked={consent} onChange={setConsent} />
            </label>
            <p className="m-0">
              <label htmlFor="dietary-consent" className="cursor-pointer">
                Autorizo o uso destes dados nas minhas refeições.
              </label>{" "}
              <Link to="/privacidade" className="text-acento-principal underline">
                Privacidade
              </Link>
            </p>
          </div>
          <div className="flex flex-wrap gap-2.5">
            <button
              type="submit"
              disabled={busy || !chosen || !consent}
              className="h-11 rounded-[2px] bg-acento-principal px-5 text-[12px] font-bold uppercase tracking-[0.06em] text-[#02101c] disabled:cursor-default disabled:opacity-50"
            >
              {busy ? "A guardar…" : "Guardar"}
            </button>
            <button type="button" onClick={close} disabled={busy} className={BUTTON}>
              Cancelar
            </button>
            {removeButton}
          </div>
        </form>
      )}

      {message && (
        <p role={message.ok ? "status" : "alert"} className={`mb-0 mt-2 text-[12px] ${message.ok ? "text-[#10b981]" : "text-[#f6d2cd]"}`}>
          {message.text}
        </p>
      )}
    </section>
  );
}
