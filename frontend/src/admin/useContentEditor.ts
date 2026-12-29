import { useCallback, useEffect, useRef, useState } from 'react';
import { AdminError } from './adminApi';

type State<List> = { status: 'loading' } | { status: 'error'; error: unknown } | { status: 'ready'; list: List };

const message = (error: unknown) =>
  error instanceof AdminError ? error.message : 'Não foi possível guardar. Verifica a ligação e tenta novamente.';

/**
 * Um ecrã que lê uma lista do servidor e a muda com pedidos: o carregamento, o diálogo aberto e os
 * avisos. Depois de cada mudança volta a ler (a ordem é do servidor). `read` tem de ser estável.
 */
export function useContentEditor<List, Open>(read: () => Promise<List>) {
  const [state, setState] = useState<State<List>>({ status: 'loading' });
  const [open, setOpen] = useState<Open | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const latest = useRef(0);

  const load = useCallback(() => {
    const mine = ++latest.current;
    return read().then(
      (list) => {
        if (mine === latest.current) setState({ status: 'ready', list });
      },
      (error: unknown) => {
        if (mine === latest.current) setState({ status: 'error', error });
      },
    );
  }, [read]);

  useEffect(() => {
    void load();
    return () => {
      latest.current += 1;
    };
  }, [load]);

  const show = (next: Open) => {
    setDialogError(null);
    setPageError(null);
    setSuccess(null);
    setOpen(next);
  };

  const close = () => {
    setOpen(null);
    setDialogError(null);
  };

  /** Faz o pedido; o erro aparece no diálogo ou na página, conforme de onde veio. */
  const run = async (request: () => Promise<unknown>, done: string, where: 'dialog' | 'page' = 'dialog') => {
    if (busy) return;
    setBusy(true);
    setDialogError(null);
    setPageError(null);
    setSuccess(null);
    try {
      await request();
      await load();
      close();
      setSuccess(done);
    } catch (error) {
      (where === 'dialog' ? setDialogError : setPageError)(message(error));
      // Outra pessoa pode ter mudado a lista: mostra-se a de agora.
      if (error instanceof AdminError && (error.status === 404 || error.status === 409)) await load();
    } finally {
      setBusy(false);
    }
  };

  const retry = () => {
    setState({ status: 'loading' });
    void load();
  };

  return {
    state,
    list: state.status === 'ready' ? state.list : null,
    retry,
    open,
    show,
    close,
    busy,
    dialogError,
    clearDialogError: () => setDialogError(null),
    pageError,
    success,
    run,
  };
}
