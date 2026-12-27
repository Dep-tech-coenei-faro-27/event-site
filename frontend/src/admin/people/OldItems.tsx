import type { ReactNode } from 'react';

/** O que já não vale (bilhetes cancelados, pagamentos antigos) fica recolhido, para não se confundir com o atual. */
export default function OldItems({ label, count, children }: { label: string; count: number; children: ReactNode }) {
  if (count === 0) return null;
  return (
    <details className="adm-old">
      <summary className="adm-toggle">
        {label} ({count})
      </summary>
      {children}
    </details>
  );
}
