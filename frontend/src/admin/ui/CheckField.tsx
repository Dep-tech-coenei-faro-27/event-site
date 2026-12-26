interface CheckFieldProps {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

/** Uma caixa de escolha com o texto à frente. */
export default function CheckField({ label, checked, onChange }: CheckFieldProps) {
  return (
    <label className="adm-check">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      {label}
    </label>
  );
}
