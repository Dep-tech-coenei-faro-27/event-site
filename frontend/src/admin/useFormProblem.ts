import { useState } from 'react';

/** O erro de um formulário antes de enviar; mudar um campo apaga-o (e o que o servidor disse). */
export function useFormProblem(onEdit: () => void) {
  const [problem, setProblem] = useState<string | null>(null);
  const edited = () => {
    setProblem(null);
    onEdit();
  };
  return { problem, setProblem, edited };
}
