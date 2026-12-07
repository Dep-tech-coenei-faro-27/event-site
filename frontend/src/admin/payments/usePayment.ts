import { useCallback, useEffect, useState } from 'react';
import { AdminError } from '../adminApi';
import { fetchPayment, type PaymentDetail } from './paymentsApi';

export type PaymentState =
  | { status: 'loading' }
  | { status: 'ready'; payment: PaymentDetail }
  | { status: 'missing' }
  | { status: 'error'; error: unknown };

/** A página de um pagamento. Trocar de pagamento mostra «a carregar» (nunca o de outro). */
export function usePayment(reference: string | null) {
  const [loaded, setLoaded] = useState<{ reference: string | null; state: PaymentState } | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (reference === null) return;
    const controller = new AbortController();
    fetchPayment(reference, controller.signal).then(
      (payment) => {
        if (!controller.signal.aborted) setLoaded({ reference, state: { status: 'ready', payment } });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        const missing = error instanceof AdminError && error.status === 404;
        setLoaded((previous) =>
          // Ao atualizar uma página que já estava à vista, uma falha não a apaga.
          !missing && previous?.reference === reference && previous.state.status === 'ready'
            ? previous
            : { reference, state: missing ? { status: 'missing' } : { status: 'error', error } },
        );
      },
    );
    return () => controller.abort();
  }, [reference, version]);

  const state: PaymentState =
    reference === null ? { status: 'missing' } : loaded?.reference === reference ? loaded.state : { status: 'loading' };
  const retry = useCallback(() => {
    setLoaded(null);
    setVersion((v) => v + 1);
  }, []);
  // Recarrega sem apagar o que está à vista (depois de uma ação).
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  return { state, retry, reload };
}
