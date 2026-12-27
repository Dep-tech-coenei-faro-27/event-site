interface ViewToggleProps<View extends string> {
  views: readonly { key: View; label: string }[];
  value: View;
  onChange: (view: View) => void;
}

/** Os botões que trocam o que se vê dentro de um cartão. */
export default function ViewToggle<View extends string>({ views, value, onChange }: ViewToggleProps<View>) {
  return (
    <div className="adm-list-views" role="group" aria-label="Vista">
      {views.map(({ key, label }) => (
        <button key={key} type="button" aria-pressed={value === key} onClick={() => onChange(key)}>
          {label}
        </button>
      ))}
    </div>
  );
}
