/** Sem maiúsculas nem acentos, para uma pesquisa por «ines» encontrar «Inês». */
export const plainText = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
