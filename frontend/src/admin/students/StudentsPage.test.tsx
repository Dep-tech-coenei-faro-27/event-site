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

const CHECKS = {
  signed: true,
  signature_intact: true,
  qualified_seal: true,
  institution_known: true,
  name_found: false,
  school_year_current: true,
  file_not_reused: true,
};

const proof = (id: number, name: string, extra: Record<string, unknown> = {}) => ({
  id,
  submitted_at: '2026-12-05T10:00:00Z',
  file_kind: 'pdf',
  name,
  signer_organization: 'Universidade do Algarve',
  suggested_institution: 'UALG',
  new_nipc: false,
  checks: CHECKS,
  reasons: ['name_not_found'],
  file_available: true,
  own: false,
  ...extra,
});

const ANA = proof(31, 'Ana Silva');
const BRUNO = proof(32, 'Bruno Reis', {
  new_nipc: true,
  suggested_institution: null,
  signer_organization: 'Instituto Novo',
  checks: { ...CHECKS, institution_known: false, name_found: true },
  reasons: ['new_nipc'],
});
const OWN = proof(33, 'Rita Chefe', { own: true });

const error = (status: number, code: string) =>
  new Response(JSON.stringify({ detail: { code, message: 'texto do servidor que nunca se mostra' } }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const QUEUE: Record<string, Handler> = {
  'GET /admin/students/proofs': () => json(200, { items: [ANA, BRUNO, OWN] }),
  'GET /admin/students/institutions': () =>
    json(200, [
      { key: 'ISCTE', name: 'ISCTE – Instituto Universitário de Lisboa' },
      { key: 'UALG', name: 'Universidade do Algarve' },
    ]),
};

async function openPage(routes: Record<string, Handler | Response> = {}) {
  const view = openAdmin('/admin/estudantes', { 'GET /admin/me': meWith(['students.review'], ['mesa']), ...QUEUE, ...routes });
  await screen.findByRole('heading', { level: 1, name: 'Estudantes' }, SLOW);
  await screen.findByRole('table');
  return view;
}

const dialog = (name: string | RegExp) => screen.findByRole('dialog', { name });
const decided = (id: number, status: string) => json(200, { id, status, decided_at: '2026-12-06T10:00:00Z' });

describe('Estudantes: a fila', () => {
  it('mostra quem enviou, o que a leitura viu em palavras e as verificações', async () => {
    await openPage();
    const table = screen.getByRole('table', { name: /Comprovativos de estudante/ });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(3);
    expect(within(rows[0]).getByText('Ana Silva')).toBeTruthy();
    expect(within(rows[0]).getByText('Universidade do Algarve')).toBeTruthy();
    expect(within(rows[0]).getByText('O nome da conta não está no documento')).toBeTruthy();
    // As seis verificações abrem numa caixa por cima, não dentro da tabela.
    expect(screen.queryByRole('group', { name: 'Verificações automáticas' })).toBeNull();
    const toggle = within(rows[0]).getByRole('button', { name: /Ver as 6 verificações/ });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const box = screen.getByRole('group', { name: 'Verificações automáticas' });
    expect(within(box).getByText(/Nome da conta no documento/)).toBeTruthy();
    expect(within(box).getByText(': não')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('group', { name: 'Verificações automáticas' })).toBeNull();
    fireEvent.click(toggle);
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('group', { name: 'Verificações automáticas' })).toBeNull();
    expect(within(rows[1]).getByText('NIPC novo')).toBeTruthy();
    expect(within(rows[1]).getByText('NIPC novo (instituição por confirmar)')).toBeTruthy();
  });

  it('uma imagem sem verificações diz que não foram feitas, em vez de seis traços', async () => {
    await openPage({
      'GET /admin/students/proofs': () =>
        json(200, {
          items: [
            proof(31, 'Ana Silva', {
              file_kind: 'jpg',
              reasons: ['not_a_pdf'],
              checks: {
                signature_intact: null,
                qualified_seal: null,
                institution_known: null,
                name_found: null,
                school_year_current: null,
                file_not_reused: null,
              },
            }),
          ],
        }),
    });
    expect(screen.getByText('É uma imagem: não tem assinatura')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Ver as 6 verificações/ }));
    expect(screen.getByText(/Não foram feitas/)).toBeTruthy();
    expect(screen.queryByRole('listitem', { name: /Assinatura/ })).toBeNull();
  });

  it('o comprovativo da própria pessoa não tem botões', async () => {
    await openPage();
    const own = within(screen.getByRole('table')).getByText('Rita Chefe').closest('tr')!;
    expect(within(own).getByText('Tu')).toBeTruthy();
    expect(within(own).getByText(/outra pessoa tem de o rever/)).toBeTruthy();
    expect(within(own).queryByRole('button', { name: /Aprovar|Recusar/ })).toBeNull();
    expect(within(own).queryByRole('link')).toBeNull();
  });

  it('«Abrir ficheiro» abre noutro separador, sem deixar o painel com a página aberta', async () => {
    await openPage();
    const link = screen.getByRole('link', { name: 'Abrir o ficheiro de Ana Silva (abre noutro separador)' });
    expect(link.getAttribute('href')).toBe('/api/admin/students/proofs/31/file');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('sem ficheiro (já não existe) não há ligação para abrir', async () => {
    await openPage({ 'GET /admin/students/proofs': () => json(200, { items: [proof(31, 'Ana Silva', { file_available: false })] }) });
    expect(screen.queryByRole('link', { name: /Abrir o ficheiro/ })).toBeNull();
  });

  it('sem pedidos diz que não há nada à espera', async () => {
    openAdmin('/admin/estudantes', { 'GET /admin/me': meWith(['students.review']), 'GET /admin/students/proofs': () => json(200, { items: [] }) });
    expect(await screen.findByText('Nenhum comprovativo à espera.', {}, SLOW)).toBeTruthy();
  });

  it('se a fila falhar, explica e deixa tentar outra vez', async () => {
    let attempts = 0;
    openAdmin('/admin/estudantes', {
      'GET /admin/me': meWith(['students.review']),
      'GET /admin/students/proofs': () => (++attempts === 1 ? json(500, {}) : json(200, { items: [ANA] })),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Tentar novamente' }, SLOW));
    expect(await screen.findByText('Ana Silva')).toBeTruthy();
  });

  it('quem não tem a permissão não vê a página', async () => {
    openAdmin('/admin/estudantes', { 'GET /admin/me': meWith(['audit.read']) });
    expect(await screen.findByRole('heading', { level: 1, name: /Sem permissão/ }, SLOW)).toBeTruthy();
  });

  it('a página e os diálogos não têm violações do axe', async () => {
    const { container } = await openPage();
    expect((await axe(container, AXE)).violations.map((v) => v.id)).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Recusar o comprovativo de Ana Silva' }));
    const box = await dialog('Recusar o comprovativo');
    expect((await axe(box, AXE)).violations.map((v) => v.id)).toEqual([]);
  });
});

describe('Estudantes: aprovar', () => {
  it('confirma, pede o servidor, mostra o resultado e volta a ler a fila', async () => {
    const { calls } = await openPage({ 'POST /admin/students/proofs/31/approve': () => decided(31, 'verified') });
    fireEvent.click(screen.getByRole('button', { name: 'Aprovar o comprovativo de Ana Silva' }));
    const box = await dialog('Aprovar o comprovativo');
    expect(within(box).getByText(/preço de estudante/)).toBeTruthy();
    fireEvent.click(within(box).getByRole('button', { name: 'Aprovar' }));
    expect(await screen.findByText('Aprovaste o comprovativo de Ana Silva.')).toBeTruthy();
    expect(calls.find((c) => c.path === '/admin/students/proofs/31/approve')?.body).toEqual({});
    expect(countCalls(calls, 'GET /admin/students/proofs')).toBe(2);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('um NIPC novo pede a instituição: vem a sugerida e vai no pedido', async () => {
    const { calls } = await openPage({
      'GET /admin/students/proofs': () => json(200, { items: [proof(32, 'Bruno Reis', { new_nipc: true, reasons: ['new_nipc'] })] }),
      'POST /admin/students/proofs/32/approve': () => decided(32, 'verified'),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Aprovar o comprovativo de Bruno Reis' }));
    const box = await dialog('Aprovar o comprovativo');
    const select = (await within(box).findByLabelText('Instituição do selo')) as HTMLSelectElement;
    await waitFor(() => expect(select.value).toBe('UALG'));
    fireEvent.click(within(box).getByRole('button', { name: 'Aprovar' }));
    await screen.findByText('Aprovaste o comprovativo de Bruno Reis.');
    expect(calls.find((c) => c.path === '/admin/students/proofs/32/approve')?.body).toEqual({ institution: 'UALG' });
  });

  it('se a lista de instituições falhar, volta a pedir-se quando se abre o diálogo outra vez', async () => {
    let attempts = 0;
    const { calls } = await openPage({
      'GET /admin/students/proofs': () => json(200, { items: [proof(32, 'Bruno Reis', { new_nipc: true, reasons: ['new_nipc'] })] }),
      'GET /admin/students/institutions': () =>
        ++attempts === 1 ? json(500, {}) : json(200, [{ key: 'UALG', name: 'Universidade do Algarve' }]),
    });
    const open = () => fireEvent.click(screen.getByRole('button', { name: 'Aprovar o comprovativo de Bruno Reis' }));
    open();
    // O diálogo volta a desenhar-se quando a lista chega (ou falha): procura-se sempre no ecrã. Conforme a
    // primeira resposta (a falha) chegue antes ou depois de o abrir, vê-se o erro ou já a segunda lista.
    const failure = () => screen.queryByText(/Não foi possível carregar a lista de instituições/);
    const option = () => screen.queryByRole('option', { name: 'Universidade do Algarve' });
    await waitFor(() => expect(failure() ?? option()).toBeTruthy(), SLOW);
    if (failure()) {
      fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
      open();
    }
    expect(await screen.findByRole('option', { name: 'Universidade do Algarve' }, SLOW)).toBeTruthy();
    expect(failure()).toBeNull();
    expect(countCalls(calls, 'GET /admin/students/institutions')).toBe(2);
  });

  it('sem instituição sugerida, o botão só se acende depois de escolher', async () => {
    await openPage();
    fireEvent.click(screen.getByRole('button', { name: 'Aprovar o comprovativo de Bruno Reis' }));
    // O diálogo volta a desenhar-se quando a lista chega: só depois disso se guardam os elementos.
    await screen.findByRole('option', { name: 'Universidade do Algarve' }, SLOW);
    const box = await dialog('Aprovar o comprovativo');
    const confirm = within(box).getByRole('button', { name: 'Aprovar' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(within(box).getByLabelText('Instituição do selo'), { target: { value: 'ISCTE' } });
    expect(confirm.disabled).toBe(false);
  });

  it('a palavra-passe outra vez: confirma e o pedido repete-se uma vez', async () => {
    let attempts = 0;
    const { calls } = await openPage({
      'POST /admin/students/proofs/31/approve': () => (++attempts === 1 ? error(403, 'reauth_required') : decided(31, 'verified')),
      'POST /admin/reauth': () => json(200, { valid_until: '2026-12-06T11:00:00Z', valid_for_seconds: 300 }),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Aprovar o comprovativo de Ana Silva' }));
    fireEvent.click(within(await dialog('Aprovar o comprovativo')).getByRole('button', { name: 'Aprovar' }));
    const reauth = await dialog('Confirma a tua palavra-passe');
    fireEvent.change(within(reauth).getByLabelText('Palavra-passe'), { target: { value: 'Password123!' } });
    fireEvent.click(within(reauth).getByRole('button', { name: 'Confirmar' }));
    expect(await screen.findByText('Aprovaste o comprovativo de Ana Silva.')).toBeTruthy();
    expect(calls.filter((c) => c.path === '/admin/students/proofs/31/approve')).toHaveLength(2);
  });

  it('se outra pessoa decidiu primeiro, fecha, avisa e volta a ler a fila', async () => {
    const { calls } = await openPage({ 'POST /admin/students/proofs/31/approve': () => error(409, 'already_decided') });
    fireEvent.click(screen.getByRole('button', { name: 'Aprovar o comprovativo de Ana Silva' }));
    fireEvent.click(within(await dialog('Aprovar o comprovativo')).getByRole('button', { name: 'Aprovar' }));
    expect(await screen.findByText('Este comprovativo já foi decidido por outra pessoa.')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(countCalls(calls, 'GET /admin/students/proofs')).toBe(2);
  });

  it('um erro que se pode corrigir fica dentro do diálogo, em português', async () => {
    await openPage({ 'POST /admin/students/proofs/31/approve': () => error(409, 'file_reused') });
    fireEvent.click(screen.getByRole('button', { name: 'Aprovar o comprovativo de Ana Silva' }));
    const box = await dialog('Aprovar o comprovativo');
    fireEvent.click(within(box).getByRole('button', { name: 'Aprovar' }));
    expect((await within(box).findByRole('alert')).textContent).toBe('O mesmo ficheiro já verificou outra conta. Recusa este comprovativo.');
    expect(screen.queryByText(/texto do servidor/)).toBeNull();
  });
});

describe('Estudantes: recusar', () => {
  it('pede o motivo de uma lista e só então deixa recusar', async () => {
    const { calls } = await openPage({ 'POST /admin/students/proofs/31/reject': () => decided(31, 'rejected') });
    fireEvent.click(screen.getByRole('button', { name: 'Recusar o comprovativo de Ana Silva' }));
    const box = await dialog('Recusar o comprovativo');
    expect(within(box).getByText(/não recebe nenhum email/)).toBeTruthy();
    const confirm = within(box).getByRole('button', { name: 'Recusar' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(within(box).getByLabelText('Motivo'), { target: { value: 'name_differs' } });
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    expect(await screen.findByText('Recusaste o comprovativo de Ana Silva (o nome é diferente do da conta).')).toBeTruthy();
    expect(calls.find((c) => c.path === '/admin/students/proofs/31/reject')?.body).toEqual({ reason_code: 'name_differs' });
    expect(countCalls(calls, 'GET /admin/students/proofs')).toBe(2);
  });

  it('Cancelar fecha sem pedir nada', async () => {
    const { calls } = await openPage();
    fireEvent.click(screen.getByRole('button', { name: 'Recusar o comprovativo de Ana Silva' }));
    fireEvent.click(within(await dialog('Recusar o comprovativo')).getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('um erro do servidor não mostra o texto dele nem fecha o diálogo', async () => {
    await openPage({ 'POST /admin/students/proofs/31/reject': () => json(500, { detail: 'boom' }) });
    fireEvent.click(screen.getByRole('button', { name: 'Recusar o comprovativo de Ana Silva' }));
    const box = await dialog('Recusar o comprovativo');
    fireEvent.change(within(box).getByLabelText('Motivo'), { target: { value: 'unreadable' } });
    fireEvent.click(within(box).getByRole('button', { name: 'Recusar' }));
    expect((await within(box).findByRole('alert')).textContent).toBe('Não foi possível concluir. Tenta novamente.');
  });
});

describe('Estudantes: no menu e no início', () => {
  it('quem pode rever vê a ligação no menu e no início', async () => {
    openAdmin('/admin', { 'GET /admin/me': meWith(['students.review'], ['mesa']), ...QUEUE });
    await screen.findByRole('heading', { level: 1, name: /Olá/ }, SLOW);
    expect(within(screen.getByRole('navigation', { name: 'Painel' })).getByRole('link', { name: 'Estudantes' }).getAttribute('href')).toBe('/admin/estudantes');
    expect(screen.getByRole('link', { name: 'Abrir Estudantes' })).toBeTruthy();
  });
});
