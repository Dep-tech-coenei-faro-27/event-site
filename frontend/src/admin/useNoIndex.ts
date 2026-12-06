import { useEffect } from 'react';

/** O painel não aparece em pesquisas: `noindex` enquanto uma página dele está aberta. */
export function useNoIndex() {
  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow';
    document.head.appendChild(meta);
    return () => meta.remove();
  }, []);
}
