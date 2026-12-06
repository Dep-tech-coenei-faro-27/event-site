import { useEffect, useState } from 'react';
import { fetchAuditFilterOptions, type AuditFilterOptions } from './auditApi';

type Loaded = { version: number; options: AuditFilterOptions | null };

/**
 * As ações e as pessoas dos menus de filtro, lidas do servidor (do registo inteiro). Volta a ler
 * quando `version` muda (o «Atualizar» da página). Se falhar, `options` é `null`: a página oferece só
 * as ações que conhece e avisa, em vez de deixar de funcionar.
 */
export function useAuditFilterOptions(version: number) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetchAuditFilterOptions(controller.signal).then(
      (options) => setLoaded({ version, options }),
      () => {
        if (!controller.signal.aborted) setLoaded({ version, options: null });
      },
    );
    return () => controller.abort();
  }, [version]);

  // Enquanto volta a ler, o que já havia fica (os menus não piscam).
  return { options: loaded?.options ?? null, failed: loaded !== null && loaded.options === null };
}
