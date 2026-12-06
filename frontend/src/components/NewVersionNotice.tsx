import { usePageMeta } from '../utils/usePageMeta';

/**
 * Saiu uma versão nova do site com este separador aberto e uma parte dele já não existe.
 * «Tentar novamente» não resolve (o browser guarda a falha): só recarregar a página.
 * Sem `Link` do router: pode aparecer quando o próprio router falhou.
 */
export default function NewVersionNotice({ standalone = false }: { standalone?: boolean }) {
  usePageMeta('Atualiza a página · ENEI 2027', 'Há uma versão nova do site.');

  const content = (
    <div role="alert" className="mx-auto max-w-[560px] px-5 py-16 text-gelo">
      <h1 className="m-0 font-montserrat text-[26px] font-extrabold leading-tight text-branco">
        Há uma versão nova do site.
      </h1>
      <p className="my-3 text-[15px] text-cinza-texto">
        Atualiza a página para continuar. O que já estava guardado não se perde.
      </p>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="h-[42px] cursor-pointer rounded-[2px] border border-acento-principal bg-acento-principal px-5 font-montserrat text-[13px] font-bold text-texto-de-acao hover:bg-acento-forte focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-branco"
      >
        Atualizar a página
      </button>
    </div>
  );

  return standalone ? <main className="min-h-screen bg-azul-base">{content}</main> : content;
}
