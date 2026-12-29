import { DRAWINGS, type Drawing } from './agendaDrawings';

export default function AgendaVisual({ icon }: { icon: Drawing }) {
  return <div className="ag-visual" data-symbol={icon} aria-hidden="true">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" focusable="false">
      {DRAWINGS[icon]}
    </svg>
  </div>;
}
