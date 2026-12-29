import { useState } from 'react';

/** O erro de um formulário antes de enviar; mudar um campo apaga-o (e o que o servidor disse). */
export function useFormProblem(onEdit: () => void) {
  const [problem, setProblem] = useState<string | null>(null);

  /** O `onChange` de um campo: guarda o valor e apaga o erro. */
  const change =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      set(value);
      setProblem(null);
      onEdit();
    };

  return { problem, setProblem, change };
}
