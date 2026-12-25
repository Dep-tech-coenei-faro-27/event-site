// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import { countCalls, json, type Handler } from '../../test/adminApiStub';
import { SLOW, meWith, openAdmin } from '../../test/adminRender';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.body.style.overflow = '';
});

const AXE = { rules: { 'color-contrast': { enabled: false }, 'target-size': { enabled: false } } };
const MAX = 25 * 1024 * 1024;
const RESERVED = ['admin', 'agenda', 'api', 'assets'];

const file = (name: string, extra: Record<string, unknown> = {}) => ({
  name,
  folder: name.includes('/') ? name.slice(0, name.indexOf('/')) : null,
  url_path: `/${name}.pdf`,
  size_bytes: 2_500_000,
  created_at: '2026-12-10T10:00:00Z',
  updated_at: '2026-12-11T12:30:00Z',
  by_name: 'Rita Tech',
  ...extra,
});

const BROCHURA = file('brochura');
const PARCEIROS = file('parceiros', { size_bytes: 800, by_name: null });

const error = (status: number, code: string) =>
  new Response(JSON.stringify({ detail: { code, message: 'texto do servidor que nunca se mostra' } }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const LIST: Record<string, Handler> = {
  'GET /admin/files': () => json(200, { items: [BROCHURA, PARCEIROS], max_bytes: MAX, reserved_folders: RESERVED }),
};

async function openPage(routes: Record<string, Handler | Response> = {}) {
  const view = openAdmin('/admin/ficheiros', { 'GET /admin/me': meWith(['content.files']), ...LIST, ...routes });
  await screen.findByRole('heading', { level: 1, name: 'Ficheiros' }, SLOW);
  await screen.findByRole('table');
  return view;
}

const where = () => screen.getByTestId('where').textContent;
/** Seleciona um item da lista pelo nome (as pastas levam «(pasta)» no nome acessível). */
const pick = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const bar = () => within(screen.getByRole('toolbar', { name: 'Ações do item selecionado' }));
const enabled = (name: string | RegExp) => !bar().getByRole('button', { name }).hasAttribute('disabled');

const pdf = (name = 'Brochura Final (2).pdf') => new File(['%PDF-1.7 conteudo'], name, { type: 'application/pdf' });
const dialog = (name: string | RegExp) => screen.findByRole('dialog', { name });
const choose = (box: HTMLElement, chosen: File) =>
  fireEvent.change(within(box).getByLabelText(/^Ficheiro PDF/), { target: { files: [chosen] } });

const EXPLORER = {
  'GET /admin/files': () =>
    json(200, {
      items: [
        file('brochura', { by_name: null }),
        file('parceiros', { by_name: null }),
        file('regras', { size_bytes: 184_000 }),
        file('alfa/a'),
        file('alfa/b'),
        file('zeta/c'),
      ],
      max_bytes: MAX,
      reserved_folders: RESERVED,
    }),
};

describe('Ficheiros: o explorador', () => {
  it('na raiz mostra as pastas primeiro, com o número de ficheiros, e depois os ficheiros', async () => {
    await openPage(EXPLORER);
    const rows = within(screen.getByRole('table', { name: /raiz do site/ }))
      .getAllByRole('row')
      .slice(1);
    expect(rows.map((r) => within(r).getAllByRole('button')[0].textContent)).toEqual([
      'alfa(pasta)',
      'zeta(pasta)',
      'brochura.pdf',
      'parceiros.pdf',
      'regras.pdf',
    ]);
    expect(within(rows[0]).getByText('2 ficheiros')).toBeTruthy();
    expect(within(rows[1]).getByText('1 ficheiro')).toBeTruthy();
    expect(within(rows[4]).getByText('180 kB')).toBeTruthy();
    expect(within(rows[4]).getByText('Rita Tech')).toBeTruthy();
    expect(screen.getByText('5 itens')).toBeTruthy();
  });

  it('sem nada selecionado as ações estão desligadas e há uma dica', async () => {
    await openPage(EXPLORER);
    for (const name of ['Abrir', 'Copiar endereço', 'Editar', 'Apagar']) expect(enabled(name)).toBe(false);
    expect(screen.getByText(/Escolhe um item para ver as ações/)).toBeTruthy();
  });

  it('a brochura e o guia de parceiros são ficheiros como os outros: abrem-se, copiam-se, editam-se e apagam-se', async () => {
    await openPage(EXPLORER);
    pick('brochura.pdf');
    expect(screen.getByText(`${window.location.origin}/brochura.pdf`)).toBeTruthy();
    expect(screen.getByText('1 selecionado', { exact: false })).toBeTruthy();
    const open = bar().getByRole('link', { name: /Abrir/ });
    expect(open.getAttribute('href')).toBe('/brochura.pdf');
    expect(open.getAttribute('target')).toBe('_blank');
    for (const name of ['Copiar endereço', 'Editar', 'Apagar']) expect(enabled(name)).toBe(true);
    expect(bar().queryByRole('button', { name: 'Substituir' })).toBeNull();
    const row = screen.getByRole('button', { name: 'brochura.pdf' }).closest('tr')!;
    expect(within(row).getByText('PDF')).toBeTruthy();
    expect(within(row).getByText('2,4 MB')).toBeTruthy();
    expect(within(row).queryByText('Vem com o site')).toBeNull();
  });

  it('selecionar outro item muda a seleção; uma pasta só se abre', async () => {
    await openPage(EXPLORER);
    pick('regras.pdf');
    pick(/^alfa/);
    expect(screen.getByRole('button', { name: /^alfa/ }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'regras.pdf' }).getAttribute('aria-pressed')).toBe('false');
    expect(enabled('Abrir')).toBe(true);
    expect(enabled('Copiar endereço')).toBe(false);
    expect(enabled('Editar')).toBe(false);
    expect(screen.getByText(`${window.location.origin}/alfa/`)).toBeTruthy();
  });

  it('abre uma pasta com «Abrir», com duplo clique ou com Enter, e a pasta fica no endereço', async () => {
    await openPage(EXPLORER);
    pick(/^alfa/);
    fireEvent.click(bar().getByRole('button', { name: 'Abrir' }));
    expect(where()).toBe('/admin/ficheiros/alfa');
    expect(await screen.findByRole('table', { name: 'Ficheiros da pasta alfa' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Subir para a raiz do site' }));
    expect(where()).toBe('/admin/ficheiros');
    fireEvent.doubleClick(await screen.findByRole('button', { name: /^zeta/ }));
    expect(where()).toBe('/admin/ficheiros/zeta');
    fireEvent.click(screen.getByRole('link', { name: '~' }));
    fireEvent.keyDown(await screen.findByRole('button', { name: /^alfa/ }), { key: 'Enter' });
    expect(where()).toBe('/admin/ficheiros/alfa');
  });

  it('dentro de uma pasta só há os ficheiros dela, a migalha mostra onde se está e envia-se para lá', async () => {
    await openPage(EXPLORER);
    pick(/^alfa/);
    fireEvent.click(bar().getByRole('button', { name: 'Abrir' }));
    await screen.findByRole('table', { name: 'Ficheiros da pasta alfa' });
    const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1);
    expect(rows.map((r) => within(r).getAllByRole('button')[0].textContent)).toEqual(['a.pdf', 'b.pdf']);
    expect(
      within(screen.getByRole('navigation', { name: 'Pasta atual' }))
        .getByText('alfa')
        .getAttribute('aria-current'),
    ).toBe('page');
    expect(screen.getByRole('button', { name: 'Carregar para alfa' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Nova pasta/ }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: 'Subir para a raiz do site' }).hasAttribute('disabled')).toBe(false);
  });

  it('uma pasta que ninguém usa mostra que está vazia; uma que o site já usa não existe', async () => {
    openAdmin('/admin/ficheiros/vazia', { 'GET /admin/me': meWith(['content.files']), ...EXPLORER });
    expect(await screen.findByText(/Esta pasta está vazia/, {}, SLOW)).toBeTruthy();
    cleanup();
    openAdmin('/admin/ficheiros/agenda', { 'GET /admin/me': meWith(['content.files']), ...EXPLORER });
    expect(await screen.findByText(/Esta pasta não existe nem se pode criar/, {}, SLOW)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Voltar à raiz do site' }).getAttribute('href')).toBe('/admin/ficheiros');
    expect(screen.getByRole('button', { name: /^Carregar/ }).hasAttribute('disabled')).toBe(true);
  });

  it('se a lista falhar, explica e deixa tentar outra vez', async () => {
    let attempts = 0;
    openAdmin('/admin/ficheiros', {
      'GET /admin/me': meWith(['content.files']),
      'GET /admin/files': () =>
        ++attempts === 1 ? json(500, {}) : json(200, { items: [BROCHURA], max_bytes: MAX, reserved_folders: RESERVED }),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Tentar novamente' }, SLOW));
    expect(await screen.findByRole('button', { name: 'brochura.pdf' })).toBeTruthy();
  });

  it('quem não tem a permissão não vê a página', async () => {
    openAdmin('/admin/ficheiros', { 'GET /admin/me': meWith(['audit.read']) });
    expect(await screen.findByRole('heading', { level: 1, name: /Sem permissão/ }, SLOW)).toBeTruthy();
    cleanup();
    openAdmin('/admin/ficheiros/alfa', { 'GET /admin/me': meWith(['audit.read']) });
    expect(await screen.findByRole('heading', { level: 1, name: /Sem permissão/ }, SLOW)).toBeTruthy();
  });

  it('o menu tem «Ficheiros» para quem tem a permissão, e não para quem não a tem', async () => {
    openAdmin('/admin', { 'GET /admin/me': meWith(['content.files', 'audit.read']) });
    const nav = await screen.findByRole('navigation', { name: 'Painel' }, SLOW);
    expect(within(nav).getByRole('link', { name: 'Ficheiros' }).getAttribute('href')).toBe('/admin/ficheiros');
    cleanup();
    openAdmin('/admin', { 'GET /admin/me': meWith(['audit.read']) });
    const other = await screen.findByRole('navigation', { name: 'Painel' }, SLOW);
    expect(within(other).queryByRole('link', { name: 'Ficheiros' })).toBeNull();
  });

  it('copia o endereço completo do ficheiro selecionado', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await openPage();
    pick('brochura.pdf');
    fireEvent.click(bar().getByRole('button', { name: 'Copiar endereço' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/brochura.pdf`));
    expect(await bar().findByRole('button', { name: 'Copiado' })).toBeTruthy();
  });

  it('a página, a lista e os diálogos não têm violações do axe', async () => {
    const { container } = await openPage(EXPLORER);
    pick('regras.pdf');
    expect((await axe(container, AXE)).violations.map((v) => v.id)).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Carregar ficheiro' }));
    expect((await axe(await dialog('Carregar ficheiro'), AXE)).violations.map((v) => v.id)).toEqual([]);
  });
});

describe('Ficheiros: enviar', () => {
  const openUpload = async (routes: Record<string, Handler | Response> = {}, path = '/admin/ficheiros') => {
    const view = openAdmin(path, { 'GET /admin/me': meWith(['content.files']), ...EXPLORER, ...routes });
    await screen.findByRole('toolbar', { name: 'Ações do item selecionado' }, SLOW);
    await waitFor(() => expect(screen.getByRole('button', { name: /^Carregar/ }).hasAttribute('disabled')).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: /^Carregar/ }));
    return { ...view, box: await dialog(/^Carregar/) };
  };

  it('o nome vem do ficheiro, o .pdf é acrescentado e o pedido leva o nome e o ficheiro', async () => {
    const { calls, box } = await openUpload({ 'POST /admin/files': () => json(201, { file: file('brochura-final-2'), unchanged: false }) });
    expect(within(box).getByRole('button', { name: 'Enviar' }).hasAttribute('disabled')).toBe(true);
    expect(within(box).queryByLabelText('Pasta')).toBeNull();

    const chosen = pdf();
    choose(box, chosen);
    const name = within(box).getByLabelText('Nome no site') as HTMLInputElement;
    expect(name.value).toBe('brochura-final-2');
    expect(within(box).getByText(`${window.location.origin}/brochura-final-2.pdf`)).toBeTruthy();

    fireEvent.click(within(box).getByRole('button', { name: 'Enviar' }));
    expect(await screen.findByText("Ficheiro enviado: /brochura-final-2.pdf")).toBeTruthy();

    const sent = calls.find((c) => c.method === 'POST' && c.path === '/admin/files')!;
    const body = sent.body as FormData;
    expect(body).toBeInstanceOf(FormData);
    expect(body.get('name')).toBe('brochura-final-2');
    expect((body.get('file') as File).name).toBe(chosen.name);
    expect(sent.headers['Content-Type']).toBeUndefined();
    expect(countCalls(calls, 'GET /admin/files')).toBe(2);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('dentro de uma pasta o ficheiro vai para essa pasta, sem escolher', async () => {
    const { calls, box } = await openUpload(
      { 'POST /admin/files': () => json(201, { file: file('alfa/guia'), unchanged: false }) },
      '/admin/ficheiros/alfa',
    );
    expect(box.getAttribute('aria-label') ?? box.textContent).toContain('Carregar para alfa');
    expect(within(box).queryByLabelText('Pasta')).toBeNull();
    choose(box, pdf('Guia.pdf'));
    expect(within(box).getByText(`${window.location.origin}/alfa/guia.pdf`)).toBeTruthy();
    fireEvent.click(within(box).getByRole('button', { name: 'Enviar' }));
    expect(await screen.findByText("Ficheiro enviado: /alfa/guia.pdf")).toBeTruthy();
    expect((calls.find((c) => c.method === 'POST')!.body as FormData).get('name')).toBe('alfa/guia');
  });

  it('o nome inteiro com a pasta não passa dos 64 caracteres', async () => {
    const { box } = await openUpload({}, `/admin/ficheiros/${'x'.repeat(40)}`);
    choose(box, pdf('guia.pdf'));
    const name = within(box).getByLabelText('Nome no site') as HTMLInputElement;
    expect(name.maxLength).toBe(23);
    fireEvent.change(name, { target: { value: 'y'.repeat(24) } });
    expect(within(box).getByRole('button', { name: 'Enviar' }).hasAttribute('disabled')).toBe(true);
  });

  it('depois de a pessoa mudar o nome, escolher outro ficheiro já não o muda', async () => {
    const { box } = await openUpload();
    choose(box, pdf('primeiro.pdf'));
    const name = within(box).getByLabelText('Nome no site') as HTMLInputElement;
    expect(name.value).toBe('primeiro');
    fireEvent.change(name, { target: { value: 'Brochura' } });
    expect(name.value).toBe('brochura');
    choose(box, pdf('segundo.pdf'));
    expect(name.value).toBe('brochura');
  });

  it('um nome que não pode ser um endereço bloqueia o envio e diz porquê', async () => {
    const { box } = await openUpload();
    choose(box, pdf('a.pdf'));
    fireEvent.change(within(box).getByLabelText('Nome no site'), { target: { value: '-mau nome' } });
    expect(within(box).getByText(/Só letras minúsculas/)).toBeTruthy();
    expect(within(box).getByRole('button', { name: 'Enviar' }).hasAttribute('disabled')).toBe(true);
    expect(within(box).getByLabelText('Nome no site').getAttribute('aria-invalid')).toBe('true');
  });

  it('um ficheiro que não é PDF, vazio ou grande demais é recusado antes de enviar', async () => {
    const { calls, box } = await openUpload();
    choose(box, new File(['x'], 'foto.png', { type: 'image/png' }));
    expect(within(box).getByText('Só se aceitam ficheiros PDF.')).toBeTruthy();
    choose(box, new File([], 'vazio.pdf', { type: 'application/pdf' }));
    expect(within(box).getByText('O ficheiro está vazio.')).toBeTruthy();
    const big = pdf('grande.pdf');
    Object.defineProperty(big, 'size', { value: MAX + 1 });
    choose(box, big);
    expect(within(box).getByText(/O máximo é 25 MB|o máximo é 25 MB/)).toBeTruthy();
    expect(within(box).getByRole('button', { name: 'Enviar' }).hasAttribute('disabled')).toBe(true);
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('um nome que já existe fica no diálogo com a frase em português', async () => {
    const { box } = await openUpload({ 'POST /admin/files': () => error(409, 'name_taken') });
    choose(box, pdf('brochura.pdf'));
    fireEvent.click(within(box).getByRole('button', { name: 'Enviar' }));
    const alert = await within(box).findByRole('alert');
    expect(alert.textContent).toBe('Já existe um ficheiro com esse nome. Escolhe outro, ou usa «Editar» para trocar o conteúdo desse.');
    expect(screen.queryByText(/texto do servidor/)).toBeNull();
  });

  it('o limite por minuto diz quanto esperar', async () => {
    const { box } = await openUpload({ 'POST /admin/files': () => error(429, 'rate_limited') });
    choose(box, pdf('a.pdf'));
    fireEvent.click(within(box).getByRole('button', { name: 'Enviar' }));
    expect((await within(box).findByRole('alert')).textContent).toMatch(/Já enviaste vários ficheiros seguidos/);
  });

  it('cancelar não envia nada', async () => {
    const { calls, box } = await openUpload();
    fireEvent.click(within(box).getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });
});

describe('Ficheiros: nova pasta', () => {
  const openNew = async () => {
    const view = await openPage(EXPLORER);
    fireEvent.click(screen.getByRole('button', { name: /Nova pasta/ }));
    return { ...view, box: await dialog('Nova pasta') };
  };

  it('só deixa criar um nome válido e que o site não use, e explica porquê', async () => {
    const { box } = await openNew();
    const create = within(box).getByRole('button', { name: /Criar e carregar ficheiro/ });
    expect(create.hasAttribute('disabled')).toBe(true);
    const field = within(box).getByLabelText('Nome da pasta') as HTMLInputElement;
    fireEvent.change(field, { target: { value: 'Mau nome' } });
    expect(field.value).toBe('mau nome');
    expect(within(box).getByText(/Só letras minúsculas/)).toBeTruthy();
    expect(create.hasAttribute('disabled')).toBe(true);
    for (const taken of RESERVED) {
      fireEvent.change(field, { target: { value: taken } });
      expect(within(box).getByText('Essa pasta já é usada pelo site. Escolhe outro nome.')).toBeTruthy();
      expect(create.hasAttribute('disabled')).toBe(true);
    }
    fireEvent.change(field, { target: { value: 'docs' } });
    expect(within(box).getByText(`Letras minúsculas, números e hífenes. Vai ficar em ${window.location.origin}/docs/`)).toBeTruthy();
    expect(create.hasAttribute('disabled')).toBe(false);
  });

  it('criar leva para dentro da pasta e abre o envio; só aí a pasta passa a existir', async () => {
    const { calls, box } = await openNew();
    fireEvent.change(within(box).getByLabelText('Nome da pasta'), { target: { value: 'docs' } });
    fireEvent.click(within(box).getByRole('button', { name: /Criar e carregar ficheiro/ }));
    expect(where()).toBe('/admin/ficheiros/docs');
    const upload = await dialog('Carregar para docs');
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
    expect(within(upload).getByText(/docs \//)).toBeTruthy();
  });

  it('cancelar fica onde estava', async () => {
    const { box } = await openNew();
    fireEvent.click(within(box).getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(where()).toBe('/admin/ficheiros');
  });
});

describe('Ficheiros: editar e apagar', () => {
  const sentForm = (calls: { method: string; body?: unknown }[]) => calls.find((c) => c.method === 'PUT')!.body as FormData;
  const open = async () => {
    pick('brochura.pdf');
    fireEvent.click(bar().getByRole('button', { name: 'Editar' }));
    return dialog('Editar brochura.pdf');
  };
  const PANEL = {
    'GET /admin/files': () => json(200, { items: [BROCHURA, PARCEIROS, file('alfa/a')], max_bytes: MAX, reserved_folders: RESERVED }),
  };

  it('editar traz o nome preenchido, o ficheiro é opcional e nada se envia sem mudar algo', async () => {
    const { calls } = await openPage(PANEL);
    const box = await open();
    expect((within(box).getByLabelText('Nome no site') as HTMLInputElement).value).toBe('brochura');
    expect((within(box).getByLabelText('Pasta') as HTMLSelectElement).value).toBe('');
    expect(within(box).getByText(/Sem escolher nada, fica o ficheiro que já lá está/)).toBeTruthy();
    expect(within(box).getByRole('button', { name: 'Guardar' }).hasAttribute('disabled')).toBe(true);
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
  });

  it('trocar só o ficheiro mantém o nome e não envia nome novo', async () => {
    const { calls } = await openPage({ ...PANEL, 'PUT /admin/files/brochura': () => json(200, { file: BROCHURA, unchanged: false }) });
    const box = await open();
    choose(box, pdf('qualquer-nome.pdf'));
    expect((within(box).getByLabelText('Nome no site') as HTMLInputElement).value).toBe('brochura');
    fireEvent.click(within(box).getByRole('button', { name: 'Guardar' }));
    expect(await screen.findByText(/Ficheiro substituído/)).toBeTruthy();
    const body = sentForm(calls);
    expect(body.get('new_name')).toBeNull();
    expect((body.get('file') as File).name).toBe('qualquer-nome.pdf');
    expect(countCalls(calls, 'GET /admin/files')).toBe(2);
  });

  it('mudar só o nome avisa que o endereço antigo deixa de funcionar e não envia ficheiro', async () => {
    const { calls } = await openPage({
      ...PANEL,
      'PUT /admin/files/brochura': () => json(200, { file: file('brochura-2027'), unchanged: false }),
    });
    const box = await open();
    fireEvent.change(within(box).getByLabelText('Nome no site'), { target: { value: 'Brochura-2027' } });
    expect((within(box).getByLabelText('Nome no site') as HTMLInputElement).value).toBe('brochura-2027');
    expect(within(box).getByText(/O endereço antigo \(\/brochura\.pdf\) deixa de mostrar este ficheiro/)).toBeTruthy();
    fireEvent.click(within(box).getByRole('button', { name: 'Guardar' }));
    expect(await screen.findByText('Ficheiro renomeado: /brochura.pdf → /brochura-2027.pdf')).toBeTruthy();
    const body = sentForm(calls);
    expect(body.get('new_name')).toBe('brochura-2027');
    expect(body.get('file')).toBeNull();
    expect(countCalls(calls, 'GET /admin/files')).toBe(2);
  });

  it('mudar o nome e o ficheiro vai num só pedido', async () => {
    const { calls } = await openPage({ ...PANEL, 'PUT /admin/files/brochura': () => json(200, { file: file('guia'), unchanged: false }) });
    const box = await open();
    fireEvent.change(within(box).getByLabelText('Nome no site'), { target: { value: 'guia' } });
    choose(box, pdf('novo.pdf'));
    fireEvent.click(within(box).getByRole('button', { name: 'Guardar' }));
    expect(await screen.findByText('Ficheiro renomeado e substituído: /brochura.pdf → /guia.pdf')).toBeTruthy();
    expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(1);
    const body = sentForm(calls);
    expect(body.get('new_name')).toBe('guia');
    expect((body.get('file') as File).name).toBe('novo.pdf');
  });

  it('mover para outra pasta é mudar o nome, com a pasta à frente', async () => {
    const { calls } = await openPage({
      ...PANEL,
      'PUT /admin/files/brochura': () => json(200, { file: file('alfa/brochura'), unchanged: false }),
    });
    const box = await open();
    expect([...(within(box).getByLabelText('Pasta') as HTMLSelectElement).options].map((o) => o.textContent)).toEqual([
      'Raiz do site',
      'alfa',
      'Nova pasta…',
    ]);
    fireEvent.change(within(box).getByLabelText('Pasta'), { target: { value: 'alfa' } });
    expect(within(box).getByText(`${window.location.origin}/alfa/brochura.pdf`)).toBeTruthy();
    fireEvent.click(within(box).getByRole('button', { name: 'Guardar' }));
    await screen.findByText('Ficheiro movido: /brochura.pdf → /alfa/brochura.pdf');
    expect(sentForm(calls).get('new_name')).toBe('alfa/brochura');
  });

  it('mover para uma pasta nova, ou para uma que o site usa', async () => {
    const { calls } = await openPage({
      ...PANEL,
      'PUT /admin/files/brochura': () => json(200, { file: file('docs/brochura'), unchanged: false }),
    });
    const box = await open();
    fireEvent.change(within(box).getByLabelText('Pasta'), { target: { value: '+' } });
    fireEvent.change(within(box).getByLabelText('Nome da pasta nova'), { target: { value: 'agenda' } });
    expect(within(box).getByText('Essa pasta já é usada pelo site. Escolhe outro nome.')).toBeTruthy();
    expect(within(box).getByRole('button', { name: 'Guardar' }).hasAttribute('disabled')).toBe(true);
    fireEvent.change(within(box).getByLabelText('Nome da pasta nova'), { target: { value: 'docs' } });
    fireEvent.click(within(box).getByRole('button', { name: 'Guardar' }));
    await screen.findByText('Ficheiro movido: /brochura.pdf → /docs/brochura.pdf');
    expect(sentForm(calls).get('new_name')).toBe('docs/brochura');
  });

  it('um ficheiro dentro de uma pasta edita-se e apaga-se pela rota com a pasta no caminho', async () => {
    const { calls } = await openPage({
      ...PANEL,
      'PUT /admin/files/alfa/a': () => json(200, { file: file('alfa/a'), unchanged: false }),
      'DELETE /admin/files/alfa/a': () => json(200, { name: 'alfa/a' }),
    });
    fireEvent.doubleClick(screen.getByRole('button', { name: /^alfa/ }));
    await screen.findByRole('table', { name: 'Ficheiros da pasta alfa' });
    pick('a.pdf');
    fireEvent.click(bar().getByRole('button', { name: 'Editar' }));
    const box = await dialog('Editar alfa/a.pdf');
    expect((within(box).getByLabelText('Pasta') as HTMLSelectElement).value).toBe('alfa');
    expect((within(box).getByLabelText('Nome no site') as HTMLInputElement).value).toBe('a');
    choose(box, pdf('novo.pdf'));
    fireEvent.click(within(box).getByRole('button', { name: 'Guardar' }));
    await screen.findByText(/Ficheiro substituído/);
    expect(calls.some((c) => c.method === 'PUT' && c.path === '/admin/files/alfa/a')).toBe(true);

    pick('a.pdf');
    fireEvent.click(bar().getByRole('button', { name: 'Apagar' }));
    fireEvent.click(within(await dialog('Apagar alfa/a.pdf')).getByRole('button', { name: 'Apagar' }));
    expect(await screen.findByText(/Apagaste alfa\/a\.pdf/)).toBeTruthy();
    expect(calls.some((c) => c.method === 'DELETE' && c.path === '/admin/files/alfa/a')).toBe(true);
  });

  it('um nome inválido não deixa guardar', async () => {
    const { calls } = await openPage(PANEL);
    const box = await open();
    fireEvent.change(within(box).getByLabelText('Nome no site'), { target: { value: '-x' } });
    expect(within(box).getByText(/Só letras minúsculas/)).toBeTruthy();
    expect(within(box).getByRole('button', { name: 'Guardar' }).hasAttribute('disabled')).toBe(true);
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
  });

  it('um nome que já existe fica no diálogo com a frase em português', async () => {
    await openPage({ ...PANEL, 'PUT /admin/files/brochura': () => error(409, 'name_taken') });
    const box = await open();
    fireEvent.change(within(box).getByLabelText('Nome no site'), { target: { value: 'parceiros' } });
    fireEvent.click(within(box).getByRole('button', { name: 'Guardar' }));
    expect((await within(box).findByRole('alert')).textContent).toBe(
      'Já existe um ficheiro com esse nome. Escolhe outro, ou usa «Editar» para trocar o conteúdo desse.',
    );
    expect(screen.getByRole('dialog', { name: 'Editar brochura.pdf' })).toBeTruthy();
  });

  it('o mesmo ficheiro outra vez diz que não mudou nada', async () => {
    await openPage({ ...PANEL, 'PUT /admin/files/brochura': () => json(200, { file: BROCHURA, unchanged: true }) });
    const box = await open();
    choose(box, pdf());
    fireEvent.click(within(box).getByRole('button', { name: 'Guardar' }));
    expect(await screen.findByText('Sem alterações: /brochura.pdf já tem este ficheiro.')).toBeTruthy();
  });

  it('apagar pede confirmação, avisa o que acontece e volta a ler a lista', async () => {
    const { calls } = await openPage({ ...PANEL, 'DELETE /admin/files/brochura': () => json(200, { name: 'brochura' }) });
    pick('brochura.pdf');
    fireEvent.click(bar().getByRole('button', { name: 'Apagar' }));
    const box = await dialog('Apagar brochura.pdf');
    expect(within(box).getByText(/deixa de mostrar este ficheiro/)).toBeTruthy();
    fireEvent.click(within(box).getByRole('button', { name: 'Apagar' }));
    expect(await screen.findByText(/Apagaste brochura.pdf/)).toBeTruthy();
    expect(countCalls(calls, 'DELETE /admin/files/brochura')).toBe(1);
    expect(countCalls(calls, 'GET /admin/files')).toBe(2);
    expect(enabled('Editar')).toBe(false);
  });

  it('apagar algo que já não existe fecha o diálogo, avisa e recarrega', async () => {
    const { calls } = await openPage({ ...PANEL, 'DELETE /admin/files/brochura': () => error(404, 'not_found') });
    pick('brochura.pdf');
    fireEvent.click(bar().getByRole('button', { name: 'Apagar' }));
    fireEvent.click(within(await dialog('Apagar brochura.pdf')).getByRole('button', { name: 'Apagar' }));
    expect(await screen.findByText(/Não encontrámos o que procuras/)).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(countCalls(calls, 'GET /admin/files')).toBe(2));
  });
});
