import { useLocation } from "react-router-dom";

/** Mostra o caminho atual, para os testes dizerem para onde a aplicação foi. */
export default function Where() {
  const { pathname, search, state } = useLocation();
  return (
    <output data-testid="where" data-state={JSON.stringify(state ?? null)}>
      {pathname + search}
    </output>
  );
}
