/** Quanto tempo a página «A redirecionar» fica à vista antes de seguir sozinha: o suficiente para ler a frase. */
export const REDIRECT_DELAY_MS = 2500;

/**
 * O tempo em vigor. Existe só para os testes da aplicação inteira o encurtarem (com relógios falsos
 * o React e o `waitFor` não avançam); o código nunca o altera.
 */
export const redirectDelay = { ms: REDIRECT_DELAY_MS };
