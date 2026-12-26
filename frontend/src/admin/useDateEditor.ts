import { useEffect, useRef, useState } from 'react';
import { AdminError } from './adminApi';

interface OpenDate<Key extends string> {
  key: Key;
  mode: 'edit' | 'reset';
}

/** O que é comum a mudar datas no painel: o diálogo aberto, o pedido em curso, as mensagens e o foco. */
export function useDateEditor<Key extends string>() {
  const [open, setOpen] = useState<OpenDate<Key> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const editButtons = useRef<Partial<Record<Key, HTMLButtonElement | null>>>({});
  // Depois de repor, o botão «Repor» desaparece: o foco passa para o da mesma linha.
  const focusAfter = useRef<Key | null>(null);

  useEffect(() => {
    if (open || !focusAfter.current) return;
    editButtons.current[focusAfter.current]?.focus();
    focusAfter.current = null;
  }, [open]);

  const show = (key: Key, mode: OpenDate<Key>['mode']) => {
    setError(null);
    setSuccess(null);
    setOpen({ key, mode });
  };

  const cancel = () => {
    focusAfter.current = null;
    setOpen(null);
    setError(null);
  };

  /** `request` devolve o que impede guardar (fica no diálogo), ou nada quando guardou. */
  const run = async (request: () => Promise<string | void>, done: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const problem = await request();
      if (problem) {
        setError(problem);
        return;
      }
      setOpen(null);
      setSuccess(done);
    } catch (caught) {
      setError(caught instanceof AdminError ? caught.message : 'Não foi possível guardar. Verifica a ligação e tenta novamente.');
    } finally {
      setBusy(false);
    }
  };

  return {
    open,
    busy,
    error,
    success,
    show,
    cancel,
    run,
    clearError: () => setError(null),
    focusRowAfter: (key: Key) => {
      focusAfter.current = key;
    },
    rowButton: (key: Key, button: HTMLButtonElement | null) => {
      editButtons.current[key] = button;
    },
  };
}
