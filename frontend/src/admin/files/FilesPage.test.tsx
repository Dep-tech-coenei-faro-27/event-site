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

const file = (name: string, extra: Record<string, unknown> = {}) => ({
  name,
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
  'GET /admin/files': () => json(200, { items: [BROCHURA, PARCEIROS], max_bytes: MAX }),
};

async function openPage(routes: Record<string, Handler | Response> = {}) {
  const view = openAdmin('/admin/ficheiros', { 'GET /admin/me': meWith(['content.files']), ...LIST, ...routes });
  await screen.findByRole('heading', { level: 1, name: 'Ficheiros' }, SLOW);
  await screen.findByRole('table');
  return view;
}

const pdf = (name = 'Brochura Final (2).pdf') => new File(['%PDF-1.7 conteudo'], name, { type: 'application/pdf' });
const dialog = (name: string | RegExp) => screen.findByRole('dialog', { name });
const choose = (box: HTMLElement, chosen: File) =>
  fireEvent.change(within(box).getByLabelText(/^Ficheiro PDF/), { target: { files: [chosen] } });

describe('Ficheiros: a lista', () => {
  it('mostra o endereço, o tamanho e quem enviou cada ficheiro', async () => {
    await openPage();
    const rows = within(screen.getByRole('table', { name: /Ficheiros enviados/ })).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    expect(within(rows[0]).getByText('brochura.pdf', { selector: 'strong' })).toBeTruthy();
    expect(within(rows[0]).getByText(`${window.location.origin}/brochura.pdf`)).toBeTruthy();
    expect(within(rows[0]).getByText('2,4 MB')).toBeTruthy();
    expect(within(rows[0]).getByText('Rita Tech')).toBeTruthy();
    expect(within(rows[1]).getByText('800 B')).toBeTruthy();
    const open = within(rows[0]).getByRole('link', { name: /Abrir brochura.pdf/ });
    expect(open.getAttribute('href')).toBe('/brochura.pdf');
    expect(open.getAttribute('target')).toBe('_blank');
  });

  it('sem ficheiros diz que os do site continuam a funcionar', async () => {
    openAdmin('/admin/ficheiros', { 'GET /admin/me': meWith(['content.files']), 'GET /admin/files': () => json(200, { items: [], max_bytes: MAX }) });
    expect(await screen.findByText(/Ainda não enviaste nenhum ficheiro/, {}, SLOW)).toBeTruthy();
  });

  it('se a lista falhar, explica e deixa tentar outra vez', async () => {
    let attempts = 0;
    openAdmin('/admin/ficheiros', {
      'GET /admin/me': meWith(['content.files']),
      'GET /admin/files': () => (++attempts === 1 ? json(500, {}) : json(200, { items: [BROCHURA], max_bytes: MAX })),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Tentar novamente' }, SLOW));
    expect(await screen.findByText('brochura.pdf')).toBeTruthy();
  });

  it('quem não tem a permissão não vê a página', async () => {
    openAdmin('/admin/ficheiros', { 'GET /admin/me': meWith(['audit.read']) });
    expect(await screen.findByRole('heading', { level: 1, name: /Sem permissão/ }, SLOW)).toBeTruthy();
  });

  it('o menu tem «Ficheiros» para quem tem a permissão', async () => {
    openAdmin('/admin', { 'GET /admin/me': meWith(['content.files', 'audit.read']) });
    const nav = await screen.findByRole('navigation', { name: 'Painel' }, SLOW);
    expect(within(nav).getByRole('link', { name: 'Ficheiros' }).getAttribute('href')).toBe('/admin/ficheiros');
  });

  it('e não o tem para quem não a tem', async () => {
    openAdmin('/admin', { 'GET /admin/me': meWith(['audit.read']) });
    const nav = await screen.findByRole('navigation', { name: 'Painel' }, SLOW);
    expect(within(nav).queryByRole('link', { name: 'Ficheiros' })).toBeNull();
  });

  it('copia o endereço completo', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await openPage();
    fireEvent.click(screen.getByRole('button', { name: /Copiar endereço de brochura.pdf/ }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/brochura.pdf`));
    expect(await screen.findByRole('button', { name: /Copiado/ })).toBeTruthy();
  });

  it('a página e os diálogos não têm violações do axe', async () => {
    const { container } = await openPage();
    expect((await axe(container, AXE)).violations.map((v) => v.id)).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Carregar ficheiro…' }));
    expect((await axe(await dialog('Carregar ficheiro'), AXE)).violations.map((v) => v.id)).toEqual([]);
  });
});

describe('Ficheiros: enviar', () => {
  it('o nome vem do ficheiro, o .pdf é acrescentado e o pedido leva o nome e o ficheiro', async () => {
    const { calls } = await openPage({ 'POST /admin/files': () => json(201, { file: file('brochura-final-2'), unchanged: false }) });
    fireEvent.click(screen.getByRole('button', { name: 'Carregar ficheiro…' }));
    const box = await dialog('Carregar ficheiro');
    expect(within(box).getByRole('button', { name: 'Enviar' }).hasAttribute('disabled')).toBe(true);

    const chosen = pdf();
    choose(box, chosen);
    const name = within(box).getByLabelText('Nome no site') as HTMLInputElement;
    expect(name.value).toBe('brochura-final-2');
    expect(within(box).getByText(`${window.location.origin}/brochura-final-2.pdf`)).toBeTruthy();

    fireEvent.click(within(box).getByRole('button', { name: 'Enviar' }));
    expect(await screen.findByText(`Ficheiro enviado: ${window.location.origin}/brochura-final-2.pdf`)).toBeTruthy();

    const sent = calls.find((c) => c.method === 'POST' && c.path === '/admin/files')!;
    const body = sent.body as FormData;
    expect(body).toBeInstanceOf(FormData);
    expect(body.get('name')).toBe('brochura-final-2');
    expect((body.get('file') as File).name).toBe(chosen.name);
    expect(sent.headers['Content-Type']).toBeUndefined();
    expect(countCalls(calls, 'GET /admin/files')).toBe(2);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('depois de a pessoa mudar o nome, escolher outro ficheiro já não o muda', async () => {
    await openPage();
    fireEvent.click(screen.getByRole('button', { name: 'Carregar ficheiro…' }));
    const box = await dialog('Carregar ficheiro');
    choose(box, pdf('primeiro.pdf'));
    const name = within(box).getByLabelText('Nome no site') as HTMLInputElement;
    expect(name.value).toBe('primeiro');
    fireEvent.change(name, { target: { value: 'Brochura' } });
    expect(name.value).toBe('brochura');
    choose(box, pdf('segundo.pdf'));
    expect(name.value).toBe('brochura');
  });

  it('um nome que não pode ser um endereço bloqueia o envio e diz porquê', async () => {
    await openPage();
    fireEvent.click(screen.getByRole('button', { name: 'Carregar ficheiro…' }));
    const box = await dialog('Carregar ficheiro');
    choose(box, pdf('a.pdf'));
    fireEvent.change(within(box).getByLabelText('Nome no site'), { target: { value: '-mau nome' } });
    expect(within(box).getByText(/Só letras minúsculas/)).toBeTruthy();
    expect(within(box).getByRole('button', { name: 'Enviar' }).hasAttribute('disabled')).toBe(true);
    expect(within(box).getByLabelText('Nome no site').getAttribute('aria-invalid')).toBe('true');
  });

  it('um ficheiro que não é PDF, vazio ou grande demais é recusado antes de enviar', async () => {
    const { calls } = await openPage();
    fireEvent.click(screen.getByRole('button', { name: 'Carregar ficheiro…' }));
    const box = await dialog('Carregar ficheiro');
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
    await openPage({ 'POST /admin/files': () => error(409, 'name_taken') });
    fireEvent.click(screen.getByRole('button', { name: 'Carregar ficheiro…' }));
    const box = await dialog('Carregar ficheiro');
    choose(box, pdf('brochura.pdf'));
    fireEvent.click(within(box).getByRole('button', { name: 'Enviar' }));
    const alert = await within(box).findByRole('alert');
    expect(alert.textContent).toBe('Já existe um ficheiro com esse nome. Escolhe outro, ou usa «Editar» para trocar o conteúdo desse.');
    expect(screen.queryByText(/texto do servidor/)).toBeNull();
  });

  it('o limite por minuto diz quanto esperar', async () => {
    await openPage({ 'POST /admin/files': () => error(429, 'rate_limited') });
    fireEvent.click(screen.getByRole('button', { name: 'Carregar ficheiro…' }));
    const box = await dialog('Carregar ficheiro');
    choose(box, pdf('a.pdf'));
    fireEvent.click(within(box).getByRole('button', { name: 'Enviar' }));
    expect((await within(box).findByRole('alert')).textContent).toMatch(/Já enviaste vários ficheiros seguidos/);
  });

  it('cancelar não envia nada', async () => {
    const { calls } = await openPage();
    fireEvent.click(screen.getByRole('button', { name: 'Carregar ficheiro…' }));
    const box = await dialog('Carregar ficheiro');
    fireEvent.click(within(box).getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });
});

describe('Ficheiros: editar e apagar', () => {
  const row = () => within(screen.getByRole('table')).getAllByRole('row')[1];
  const open = async () => {
    fireEvent.click(within(row()).getByRole('button', { name: /Editar brochura.pdf/ }));
    return dialog('Editar brochura.pdf');
  };
  const sentForm = (calls: { method: string; body?: unknown }[]) => calls.find((c) => c.method === 'PUT')!.body as FormData;

  it('editar traz o nome preenchido, o ficheiro é opcional e nada se envia sem mudar algo', async () => {
    const { calls } = await openPage();
    const box = await open();
    expect((within(box).getByLabelText('Nome no site') as HTMLInputElement).value).toBe('brochura');
    expect(within(box).getByText(/Sem escolher nada, fica o ficheiro que já lá está/)).toBeTruthy();
    expect(within(box).getByRole('button', { name: 'Guardar' }).hasAttribute('disabled')).toBe(true);
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
  });

  it('trocar só o ficheiro mantém o nome e não envia nome novo', async () => {
    const { calls } = await openPage({ 'PUT /admin/files/brochura': () => json(200, { file: BROCHURA, unchanged: false }) });
    const box = await open();
    choose(box, pdf('qualquer-nome.pdf'));
    expect((within(box).getByLabelText('Nome no site') as HTMLInputElement).value).toBe('brochura');
    fireEvent.click(within(box).getByRole('button', { name: 'Guardar' }));
    expect(await screen.findByText(/Substituíste o ficheiro/)).toBeTruthy();
    const body = sentForm(calls);
    expect(body.get('new_name')).toBeNull();
    expect((body.get('file') as File).name).toBe('qualquer-nome.pdf');
    expect(countCalls(calls, 'GET /admin/files')).toBe(2);
  });

  it('mudar só o nome avisa que o endereço antigo deixa de funcionar e não envia ficheiro', async () => {
    const { calls } = await openPage({
      'PUT /admin/files/brochura': () => json(200, { file: file('brochura-2027'), unchanged: false }),
    });
    const box = await open();
    fireEvent.change(within(box).getByLabelText('Nome no site'), { target: { value: 'Brochura-2027' } });
    expect((within(box).getByLabelText('Nome no site') as HTMLInputElement).value).toBe('brochura-2027');
    expect(within(box).getByText(/O endereço antigo \(\/brochura\.pdf\) deixa de mostrar este ficheiro/)).toBeTruthy();
    fireEvent.click(within(box).getByRole('button', { name: 'Guardar' }));
    expect(await screen.findByText(/está agora em .*\/brochura-2027\.pdf/)).toBeTruthy();
    const body = sentForm(calls);
    expect(body.get('new_name')).toBe('brochura-2027');
    expect(body.get('file')).toBeNull();
    expect(countCalls(calls, 'GET /admin/files')).toBe(2);
  });

  it('mudar o nome e o ficheiro vai num só pedido', async () => {
    const { calls } = await openPage({
      'PUT /admin/files/brochura': () => json(200, { file: file('guia'), unchanged: false }),
    });
    const box = await open();
    fireEvent.change(within(box).getByLabelText('Nome no site'), { target: { value: 'guia' } });
    choose(box, pdf('novo.pdf'));
    fireEvent.click(within(box).getByRole('button', { name: 'Guardar' }));
    expect(await screen.findByText(/está agora em/)).toBeTruthy();
    expect(calls.filter((c) => c.method === 'PUT')).toHaveLength(1);
    const body = sentForm(calls);
    expect(body.get('new_name')).toBe('guia');
    expect((body.get('file') as File).name).toBe('novo.pdf');
  });

  it('um nome inválido não deixa guardar', async () => {
    const { calls } = await openPage();
    const box = await open();
    fireEvent.change(within(box).getByLabelText('Nome no site'), { target: { value: '-x' } });
    expect(within(box).getByText(/Só letras minúsculas/)).toBeTruthy();
    expect(within(box).getByRole('button', { name: 'Guardar' }).hasAttribute('disabled')).toBe(true);
    expect(calls.some((c) => c.method === 'PUT')).toBe(false);
  });

  it('um nome que já existe fica no diálogo com a frase em português', async () => {
    await openPage({ 'PUT /admin/files/brochura': () => error(409, 'name_taken') });
    const box = await open();
    fireEvent.change(within(box).getByLabelText('Nome no site'), { target: { value: 'parceiros' } });
    fireEvent.click(within(box).getByRole('button', { name: 'Guardar' }));
    expect((await within(box).findByRole('alert')).textContent).toBe(
      'Já existe um ficheiro com esse nome. Escolhe outro, ou usa «Editar» para trocar o conteúdo desse.',
    );
    expect(screen.getByRole('dialog', { name: 'Editar brochura.pdf' })).toBeTruthy();
  });

  it('o mesmo ficheiro outra vez diz que não mudou nada', async () => {
    await openPage({ 'PUT /admin/files/brochura': () => json(200, { file: BROCHURA, unchanged: true }) });
    const box = await open();
    choose(box, pdf());
    fireEvent.click(within(box).getByRole('button', { name: 'Guardar' }));
    expect(await screen.findByText(/Não foi alterado nada/)).toBeTruthy();
  });

  it('apagar pede confirmação, avisa o que acontece e volta a ler a lista', async () => {
    const { calls } = await openPage({ 'DELETE /admin/files/brochura': () => json(200, { name: 'brochura' }) });
    fireEvent.click(within(row()).getByRole('button', { name: /Apagar brochura.pdf/ }));
    const box = await dialog('Apagar brochura.pdf');
    expect(within(box).getByText(/volta a aparecer esse/)).toBeTruthy();
    fireEvent.click(within(box).getByRole('button', { name: 'Apagar' }));
    expect(await screen.findByText(/Apagaste brochura.pdf/)).toBeTruthy();
    expect(countCalls(calls, 'DELETE /admin/files/brochura')).toBe(1);
    expect(countCalls(calls, 'GET /admin/files')).toBe(2);
  });

  it('apagar algo que já não existe fecha o diálogo, avisa e recarrega', async () => {
    const { calls } = await openPage({ 'DELETE /admin/files/brochura': () => error(404, 'not_found') });
    fireEvent.click(within(row()).getByRole('button', { name: /Apagar brochura.pdf/ }));
    fireEvent.click(within(await dialog('Apagar brochura.pdf')).getByRole('button', { name: 'Apagar' }));
    expect(await screen.findByText(/Não encontrámos o que procuras/)).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(countCalls(calls, 'GET /admin/files')).toBe(2));
  });
});
