/**
 * O browser não conseguiu carregar uma parte do site (um `import()` dinâmico) porque já não existe:
 * saiu uma versão nova e este separador ainda tem a antiga. O texto do erro depende do browser.
 */
const CHUNK_ERROR =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS|ChunkLoadError/i;

export const isChunkLoadError = (error: unknown): boolean =>
  error instanceof Error && (error.name === 'ChunkLoadError' || CHUNK_ERROR.test(error.message));
