import CopyButton from '../ui/CopyButton';
import type { Meals } from './mealsApi';
import { kitchenSummary, summaryText } from './restrictions';

/** O resumo sem nomes, para enviar a quem prepara as refeições. */
export default function KitchenView({ meals }: { meals: Meals }) {
  const summary = kitchenSummary(meals);
  const { regimes, notes, none, total } = summary;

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
      <CopyButton text={summaryText(summary)} label="Copiar resumo" done="Resumo copiado." failed="Não foi possível copiar o resumo." />
    </div>
  );
}
