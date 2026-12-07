// @vitest-environment jsdom
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import { json, type Handler } from '../../test/adminApiStub';
import { SLOW, meWith, openAdmin } from '../../test/adminRender';

const AXE = { rules: { 'color-contrast': { enabled: false }, 'target-size': { enabled: false } } };
const PERMS = ['payments.read', 'people.contact', 'people.search'];
const EXPORTER = [...PERMS, 'billing.export'];
const EXPORT = 'POST /admin/billing/export';
const error = (status: number, code: string) => () => json(status, { detail: { code, message: 'x' } });
const csv = (rows = '128') =>
  new Response('﻿referencia;nome\r\n', {
    status: 200,
    headers: { 'Content-Type': 'text/csv', 'Content-Disposition': 'attachment; filename="pagamentos-2026-11-01_2026-11-30.csv"', 'X-Rows': rows },
  });

const LIST: Record<string, Handler> = {
  'GET /admin/payments?limit=50': () => json(200, { items: [], next_before_id: null }),
};

const saved: { download: string; href: string }[] = [];

beforeEach(() => {
  saved.length = 0;
  URL.createObjectURL = vi.fn(() => 'blob:csv');
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    saved.push({ download: this.download, href: this.href });
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.style.overflow = '';
});

async function open(routes: Record<string, Handler | Response> = {}, permissions = EXPORTER) {
  const view = openAdmin('/admin/pagamentos', { 'GET /admin/me': meWith(permissions, ['tesoureiro']), ...LIST, ...routes });
  await screen.findByRole('heading', { level: 1, name: 'Pagamentos' }, SLOW);
  return view;
}

async function fill(from: string, to: string) {
  fireEvent.click(await screen.findByRole('button', { name: 'Exportar CSV…' }, SLOW));
  const dialog = await screen.findByRole('dialog', { name: 'Exportar pagamentos' });
  fireEvent.change(within(dialog).getByLabelText('Primeiro dia'), { target: { value: from } });
  fireEvent.change(within(dialog).getByLabelText('Último dia'), { target: { value: to } });
  return dialog;
}

describe('Pagamentos: exportar CSV', () => {
  it('sem billing.export não há botão', async () => {
    await open({}, PERMS);
    expect(screen.queryByRole('button', { name: /Exportar/ })).toBeNull();
  });

  it('o diálogo avisa dos dados pessoais, só deixa descarregar com as duas datas e não tem falhas de acessibilidade', async () => {
    await open();
    fireEvent.click(await screen.findByRole('button', { name: 'Exportar CSV…' }, SLOW));
    const dialog = await screen.findByRole('dialog', { name: 'Exportar pagamentos' });
    expect(within(dialog).getByText(/dados pessoais/)).toBeTruthy();
    const go = within(dialog).getByRole('button', { name: 'Descarregar CSV' }) as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText('Primeiro dia'), { target: { value: '01/11/2026' } });
    expect(go.disabled).toBe(false);
    expect((await axe(dialog, AXE)).violations.map((v) => v.id)).toEqual([]);
  });

  it('descarrega o ficheiro com o nome do servidor e diz quantos pagamentos leva', async () => {
    const { calls } = await open({ [EXPORT]: () => csv('128') });
    const dialog = await fill('01/11/2026', '30/11/2026');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Descarregar CSV' }));
    await screen.findByText(/Descarregado: 128 pagamentos/);
    const post = calls.find((c) => c.method === 'POST' && c.path === '/admin/billing/export')!;
    expect(post.body).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(post.headers['X-Admin-Request']).toBe('1');
    expect(saved).toEqual([{ download: 'pagamentos-2026-11-01_2026-11-30.csv', href: 'blob:csv' }]);
    expect(within(dialog).getByRole('button', { name: 'Fechar' })).toBeTruthy();
  });

  it('as datas escrevem-se em DD/MM/AAAA e o último dia já vem com hoje', async () => {
    await open();
    fireEvent.click(await screen.findByRole('button', { name: 'Exportar CSV…' }, SLOW));
    const dialog = await screen.findByRole('dialog', { name: 'Exportar pagamentos' });
    expect((within(dialog).getByLabelText('Primeiro dia') as HTMLInputElement).placeholder).toBe('DD/MM/AAAA');
    expect((within(dialog).getByLabelText('Último dia') as HTMLInputElement).value).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);
  });

  it('aceita 1/2/2026 e recusa dias que não existem, sem chegar ao servidor', async () => {
    const { calls } = await open({ [EXPORT]: () => csv() });
    let dialog = await fill('1/11/2026', '30/11/2026');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Descarregar CSV' }));
    await screen.findByText(/Descarregado/);
    expect(calls.find((c) => c.path === '/admin/billing/export')!.body).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    cleanup();
    vi.unstubAllGlobals();
    await open({ [EXPORT]: () => csv() });
    dialog = await fill('31/02/2026', '2026-11-30');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Descarregar CSV' }));
    await within(dialog).findByText('Escreve as datas assim: 31/12/2026.');
  });

  it('um só pagamento fica no singular', async () => {
    await open({ [EXPORT]: () => csv('1') });
    const dialog = await fill('01/11/2026', '30/11/2026');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Descarregar CSV' }));
    await screen.findByText(/Descarregado: 1 pagamento \(/);
  });

  it('o primeiro dia depois do último nem chega ao servidor', async () => {
    const { calls } = await open({ [EXPORT]: () => csv() });
    const dialog = await fill('01/12/2026', '30/11/2026');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Descarregar CSV' }));
    await within(dialog).findByText('O primeiro dia tem de ser anterior ou igual ao último.');
    expect(calls.some((c) => c.path === '/admin/billing/export')).toBe(false);
  });

  it.each([
    [404, 'nothing_to_export', 'Não há pagamentos neste intervalo.'],
    [422, 'range_too_long', 'O intervalo pode ter no máximo um ano. Escolhe menos dias.'],
    [422, 'too_many_rows', 'Há demasiados pagamentos neste intervalo. Escolhe menos dias.'],
    [422, 'range_invalid', 'O primeiro dia tem de ser anterior ou igual ao último.'],
  ])('o erro %s (%s) fica no diálogo, em português, e dá para tentar outra vez', async (status, code, message) => {
    await open({ [EXPORT]: error(status, code) });
    const dialog = await fill('01/11/2026', '30/11/2026');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Descarregar CSV' }));
    await within(dialog).findByText(message);
    expect((within(dialog).getByRole('button', { name: 'Descarregar CSV' }) as HTMLButtonElement).disabled).toBe(false);
    expect(saved).toEqual([]);
  });

  it('um 429 diz quando tentar outra vez', async () => {
    await open({
      [EXPORT]: () => new Response(JSON.stringify({ detail: { code: 'rate_limited', message: 'x' } }), { status: 429, headers: { 'Retry-After': '30' } }),
    });
    const dialog = await fill('01/11/2026', '30/11/2026');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Descarregar CSV' }));
    await within(dialog).findByText(/dentro de 30 segundos/);
  });
});
