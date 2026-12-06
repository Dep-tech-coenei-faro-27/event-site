import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { usePageMeta } from '../utils/usePageMeta';
import AdminCard, { CARD_TITLE } from './AdminCard';
import { redirectDelay } from './redirectDelay';

/** Cada quanto tempo muda o número de pontos de «A redirecionar…». */
export const DOTS_INTERVAL_MS = 400;

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false);

/**
 * Página de transição para quem abre o painel sem conta iniciada no site: diz porquê numa frase e
 * segue sozinha para o início de sessão do site depois de uns segundos. Os pontos do título vão de
 * um a três (. → .. → ... → .) só para mostrar que está a acontecer; com «reduzir movimento» ficam
 * fixos.
 *
 * O destino é o do primeiro desenho da página: se quem a chama voltar a desenhar-se com outros
 * valores, o tempo não recomeça.
 */
export default function AdminRedirectNotice({
  to,
  state,
  delayMs = redirectDelay.ms,
}: {
  to: string;
  state?: unknown;
  delayMs?: number;
}) {
  usePageMeta('A redirecionar · Painel ENEI 2027', 'Login necessário para aceder a esta página.');
  const navigate = useNavigate();
  const [destination] = useState(() => ({ to, state }));
  const [dots, setDots] = useState(() => (prefersReducedMotion() ? 3 : 1));

  useEffect(() => {
    const timer = window.setTimeout(
      () => navigate(destination.to, { replace: true, state: destination.state }),
      delayMs,
    );
    return () => window.clearTimeout(timer);
  }, [navigate, destination, delayMs]);

  useEffect(() => {
    if (prefersReducedMotion()) return;
    const interval = window.setInterval(() => setDots((n) => (n % 3) + 1), DOTS_INTERVAL_MS);
    return () => window.clearInterval(interval);
  }, []);

  return (
    <AdminCard>
      {/* Os pontos são decoração: um leitor de ecrã lê «A redirecionar» uma só vez. */}
      <h1 className={CARD_TITLE}>
        A redirecionar
        <span aria-hidden="true" style={{ display: 'inline-block', width: '1.1em', textAlign: 'left' }}>
          {'.'.repeat(dots)}
        </span>
      </h1>
      <p role="status" className="hint" style={{ margin: '8px 0 0' }}>
        Login necessário para aceder a esta página.
      </p>
    </AdminCard>
  );
}
