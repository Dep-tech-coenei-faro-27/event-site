/**
 * Região viva para o resultado de uma ação. O sucesso é «educado» (`role="status"`, lido quando o
 * leitor de ecrã pode); o erro é «assertivo» (`role="alert"`, lido logo). A região do sucesso existe
 * sempre, vazia, para que o texto novo seja anunciado quando aparece.
 */
export default function StatusMessage({ message, kind }: { message: string | null; kind: 'success' | 'error' }) {
  if (kind === 'error') {
    return message ? (
      <p role="alert" className="note bad">
        {message}
      </p>
    ) : null;
  }
  return (
    <p
      role="status"
      aria-live="polite"
      className={message ? 'note ok' : 'sr-only'}
    >
      {message ?? ''}
    </p>
  );
}
