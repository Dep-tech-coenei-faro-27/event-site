import { useState } from 'react';
import StatusMessage from '../ui/StatusMessage';
import { BTN_PRIMARY } from '../ui/styles';
import type { Meals } from './mealsApi';
import { kitchenSummary, summaryText } from './restrictions';

/** O resumo sem nomes, para enviar a quem prepara as refeições. */
export default function KitchenView({ meals }: { meals: Meals }) {
  const [copied, setCopied] = useState<boolean | null>(null);
  const summary = kitchenSummary(meals);
  const { regimes, notes, none, total } = summary;

  const copy = () => {
    // Sem a API da área de transferência (ligação sem HTTPS) também se diz que falhou.
    Promise.resolve()
      .then(() => navigator.clipboard.writeText(summaryText(summary)))
      .then(
        () => setCopied(true),
        () => setCopied(false),
      );
  };

  return (
    <div className="adm-meals-kitchen">
      <p>Sem nomes. Cada pessoa conta uma vez.</p>
      {regimes.length > 0 && (
        <>
          <h3 id="meals-regimes">Regimes</h3>
          <ul aria-labelledby="meals-regimes">
            {regimes.map(({ label, count }) => (
              <li key={label}>
                <span>{label}</span> <strong>{count}</strong>
              </li>
            ))}
          </ul>
        </>
      )}
      {notes.length > 0 && (
        <>
          <h3 id="meals-notes">Com alergias ou outras notas, uma a uma</h3>
          <ul aria-labelledby="meals-notes">
            {notes.map((note, i) => (
              // Duas pessoas podem ter escrito o mesmo.
              <li key={`${i}-${note}`}>{note}</li>
            ))}
          </ul>
        </>
      )}
      <dl>
        <div>
          <dt>Sem restrições</dt>
          <dd>{none}</dd>
        </div>
        <div className="adm-meals-total">
          <dt>Total</dt>
          <dd>{total}</dd>
        </div>
      </dl>
      <div className="adm-meals-copy">
        <button type="button" className={BTN_PRIMARY} onClick={copy}>
          Copiar resumo
        </button>
        <StatusMessage kind="success" message={copied ? 'Resumo copiado.' : null} />
        <StatusMessage kind="error" message={copied === false ? 'Não foi possível copiar o resumo.' : null} />
      </div>
    </div>
  );
}
