/** O fecho de um resumo: o que fica de fora das linhas e o total. */
export default function Totals({ label, value, total }: { label: string; value: number; total: number }) {
  return (
    <dl className="adm-list-summary">
      <div>
        <dt>{label}</dt>
        <dd>{value}</dd>
      </div>
      <div className="adm-list-total">
        <dt>Total</dt>
        <dd>{total}</dd>
      </div>
    </dl>
  );
}
