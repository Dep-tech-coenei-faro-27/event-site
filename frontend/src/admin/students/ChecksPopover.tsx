import { useEffect, useId, useRef, useState } from 'react';
import { checkLines } from './proofText';
import type { ProofChecks } from './studentsApi';

const WIDTH = 300;
const MARGIN = 8;

/**
 * «Ver as 6 verificações»: abre uma caixa por cima da tabela (não a estica; `position: fixed`, por isso
 * o `overflow` da tabela não a corta) mas logo a seguir ao botão no DOM, para quem usa leitor de ecrã.
 * Fecha ao clicar fora, com Esc ou ao rolar a página, e leva o foco de volta ao botão.
 */
export default function ChecksPopover({ checks }: { checks: ProofChecks }) {
  const [place, setPlace] = useState<{ left: number; top?: number; bottom?: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const id = useId();
  const open = place !== null;
  const lines = checkLines(checks);
  const none = lines.every(({ ok }) => ok === null);

  const toggle = () => {
    if (open) return setPlace(null);
    const rect = button.current!.getBoundingClientRect();
    const left = Math.max(MARGIN, Math.min(rect.left, window.innerWidth - WIDTH - MARGIN));
    // Por baixo do botão; se não couber, por cima.
    setPlace(
      rect.bottom + 230 > window.innerHeight && rect.top > 230
        ? { left, bottom: window.innerHeight - rect.top + 6 }
        : { left, top: rect.bottom + 6 },
    );
  };

  useEffect(() => {
    if (!open) return;
    const close = () => setPlace(null);
    const onPointer = (event: Event) => {
      const target = event.target as Node;
      if (!box.current?.contains(target) && !button.current?.contains(target)) close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      close();
      button.current?.focus();
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);

  return (
    <>
      <button
        ref={button}
        type="button"
        className="adm-checks-toggle"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={toggle}
      >
        <span aria-hidden="true">{open ? '▾' : '▸'}</span> Ver as 6 verificações
      </button>
      {open && (
        <div
          ref={box}
          id={id}
          role="group"
          aria-label="Verificações automáticas"
          className="adm-checks-pop"
          style={{ left: place.left, top: place.top, bottom: place.bottom, width: WIDTH }}
        >
          {none ? (
            <p className="adm-checks-none">Não foram feitas: a leitura não chegou a elas.</p>
          ) : (
            <ul className="adm-checks">
              {lines.map(({ label, ok }) => (
                <li key={label} data-ok={ok === null ? 'unknown' : String(ok)}>
                  <span aria-hidden="true">{ok === true ? '✓' : ok === false ? '✗' : '–'}</span> {label}
                  <span className="sr-only">{ok === true ? ': sim' : ok === false ? ': não' : ': não verificado'}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </>
  );
}
