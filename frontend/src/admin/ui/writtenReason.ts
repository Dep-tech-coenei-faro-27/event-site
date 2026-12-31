/** O motivo que tem de ser escrito: o valor é o que o servidor aceita em todas as listas. */
export const OTHER_REASON = 'other';

export const WRITTEN_REASON = {
  label: 'Qual é o motivo?',
  hint: 'Fica no registo de ações, que não se apaga. Não escrevas nomes, emails, telemóveis nem NIF.',
  maxLength: 200,
} as const;
