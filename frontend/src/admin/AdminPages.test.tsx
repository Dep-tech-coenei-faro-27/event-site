// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ME, countCalls, json } from '../test/adminApiStub';
import { LOGIN_REQUIRED, SLOW, meWith, openAdmin } from '../test/adminRender';
import { AREAS } from './areas';
import { PERMISSIONS } from './permissions';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const cards = () => within(screen.getByRole('list')).getAllByRole('listitem').map((li) => li.querySelector('h2')!.textContent);

describe('início do painel', () => {
  it('cumprimenta pelo primeiro nome e diz o departamento', async () => {
    openAdmin('/admin', { 'GET /admin/me': meWith(['students.review'], ['tesoureiro', 'mesa']) });
    await screen.findByRole('heading', { level: 1, name: 'Olá, Rita.' }, SLOW);
    expect(screen.getByText(/Entraste como Tesoureiro e Mesa do evento/)).toBeTruthy();
  });

  it('mostra só as áreas a que as permissões dão acesso', async () => {
    openAdmin('/admin', { 'GET /admin/me': meWith(['students.review', 'checkin.scan'], ['mesa']) });
    await screen.findByRole('heading', { level: 1 }, SLOW);
    expect(cards()).toEqual(['Estudantes', 'No evento']);
  });

  it('quem tem tudo vê todas as áreas', async () => {
    openAdmin('/admin', { 'GET /admin/me': meWith([...PERMISSIONS], ['presidente']) });
    await screen.findByRole('heading', { level: 1 }, SLOW);
    expect(cards()).toHaveLength(AREAS.length);
  });

  it('as áreas que ainda não têm página dizem «Em breve» e não têm ligação', async () => {
    openAdmin('/admin', { 'GET /admin/me': meWith(['checkin.scan']) });
    await screen.findByRole('heading', { level: 1 }, SLOW);
    expect(screen.getByText('Em breve')).toBeTruthy();
    expect(within(screen.getByRole('list')).queryByRole('link')).toBeNull();
  });

  it('um departamento que este frontend desconhece não parte o ecrã', async () => {
    openAdmin('/admin', { 'GET /admin/me': meWith(['students.review', 'coisa.nova'], ['tech', 'novo']) });
    await screen.findByRole('heading', { level: 1, name: /Olá/ }, SLOW);
    expect(screen.getByText(/Entraste como Tech\./)).toBeTruthy();
  });

  it('o nome vem escapado: HTML num nome aparece como texto, nunca como elemento', async () => {
    const evil = '<img src=x onerror=alert(1)> Rita';
    const { container } = openAdmin('/admin', { 'GET /admin/me': json(200, { ...ME, name: evil, permissions: ['audit.read'] }) });
    await screen.findByRole('heading', { level: 1 }, SLOW);
    expect(container.querySelector('img[src="x"]')).toBeNull();
    expect(within(screen.getByRole('complementary')).getByText(evil)).toBeTruthy();
  });
});

describe('casca do painel', () => {
  it('o menu desliza até à área onde se está (no telemóvel não cabe todo)', async () => {
    // Sem desenho no jsdom: a ligação atual fica a 500 px do início da barra, que tem 300 de largo.
    const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return { left: this.getAttribute('aria-current') === 'page' ? 500 : 0 } as DOMRect;
    });
    const width = vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(300);
    const item = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(100);

    openAdmin('/admin/registo', { 'GET /admin/me': meWith(['audit.read'], ['tech']) });
    const nav = await screen.findByRole('navigation', { name: 'Painel' }, SLOW);
    await waitFor(() => expect(nav.scrollLeft).toBe(400), SLOW);

    rect.mockRestore();
    width.mockRestore();
    item.mockRestore();
  });

  it('o menu tem o início, o nome, o departamento e as ligações «Voltar ao site» e «Sair»', async () => {
    openAdmin('/admin', { 'GET /admin/me': meWith(['audit.read'], ['tech']) });
    const nav = await screen.findByRole('navigation', { name: 'Painel' }, SLOW);
    expect(within(nav).getByRole('link', { name: 'Início' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: 'Voltar ao site' }).getAttribute('href')).toBe('/');
    expect(screen.getByRole('button', { name: 'Sair' })).toBeTruthy();
    expect(within(screen.getByRole('complementary')).getByText('Rita Chefe')).toBeTruthy();
  });

  it('«Saltar para o conteúdo» é o primeiro elemento focável e leva o foco ao <main>', async () => {
    openAdmin('/admin');
    await screen.findByRole('heading', { level: 1 }, SLOW);
    const skip = screen.getByRole('link', { name: 'Saltar para o conteúdo' });
    const focusable = [...document.querySelectorAll<HTMLElement>('a[href], button, input')];
    expect(focusable[0]).toBe(skip);
    fireEvent.click(skip);
    expect(document.activeElement).toBe(document.querySelector('main'));
    expect(document.querySelector('main')?.getAttribute('tabindex')).toBe('-1');
  });

  it('«Sair» termina a sessão (a do site e a do painel são a mesma)', async () => {
    const { calls } = openAdmin('/admin');
    fireEvent.click(await screen.findByRole('button', { name: 'Sair' }, SLOW));
    await waitFor(() => expect(countCalls(calls, 'POST /auth/logout')).toBe(1));
  });

  describe('menu da conta (telemóvel)', () => {
    const openMenu = async () => {
      const { calls } = openAdmin('/admin');
      const button = await screen.findByRole('button', { name: 'Menu da conta de Rita Chefe' }, SLOW);
      return { calls, button };
    };

    it('começa fechado e abre com o botão do avatar, com nome, «Voltar ao site» e «Sair»', async () => {
      const { button } = await openMenu();
      expect(button.getAttribute('aria-expanded')).toBe('false');
      expect(screen.queryByRole('navigation', { name: 'Conta' })).toBeNull();
      fireEvent.click(button);
      expect(button.getAttribute('aria-expanded')).toBe('true');
      const menu = screen.getByRole('navigation', { name: 'Conta' });
      expect(within(menu).getByText('Rita Chefe')).toBeTruthy();
      expect(within(menu).getByRole('link', { name: 'Voltar ao site' }).getAttribute('href')).toBe('/');
      expect(within(menu).getByRole('button', { name: 'Sair' })).toBeTruthy();
    });

    it('Escape fecha-o e devolve o foco ao botão', async () => {
      const { button } = await openMenu();
      fireEvent.click(button);
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.queryByRole('navigation', { name: 'Conta' })).toBeNull();
      expect(document.activeElement).toBe(button);
    });

    it('fecha ao tocar fora e ao mudar de página', async () => {
      const { button } = await openMenu();
      fireEvent.click(button);
      fireEvent.click(document.querySelector('.adm-acct-scrim')!);
      expect(screen.queryByRole('navigation', { name: 'Conta' })).toBeNull();
      fireEvent.click(button);
      fireEvent.click(within(screen.getByRole('navigation', { name: 'Painel' })).getByRole('link', { name: 'Registo de ações' }));
      await waitFor(() => expect(screen.queryByRole('navigation', { name: 'Conta' })).toBeNull());
    });

    it('«Sair» dentro do menu termina a sessão', async () => {
      const { calls, button } = await openMenu();
      fireEvent.click(button);
      fireEvent.click(within(screen.getByRole('navigation', { name: 'Conta' })).getByRole('button', { name: 'Sair' }));
      await waitFor(() => expect(countCalls(calls, 'POST /auth/logout')).toBe(1));
    });
  });

  it('ao mudar de página o foco vai para o conteúdo', async () => {
    openAdmin('/admin/nada');
    const link = await screen.findByRole('link', { name: 'Voltar ao início do painel' }, SLOW);
    const main = document.querySelector('main')!;
    expect(document.activeElement).not.toBe(main);
    fireEvent.click(link);
    await screen.findByRole('heading', { level: 1, name: /Olá, Rita/ });
    await waitFor(() => expect(document.activeElement).toBe(main));
  });
});

describe('página «Sem permissão»', () => {
  it('quem tem departamento e abre esta página sem sessão do painel vai à entrada (não ouve uma mentira)', async () => {
    openAdmin('/admin/sem-permissao', { 'GET /admin/me': LOGIN_REQUIRED });
    await screen.findByLabelText('Palavra-passe', {}, SLOW);
    expect(screen.getByTestId('where').textContent).toBe('/admin/entrar');
  });

  it('quem não tem departamento vê a explicação, sem ciclo com a entrada', async () => {
    const { calls } = openAdmin('/admin/sem-permissao', {
      'GET /admin/me': LOGIN_REQUIRED,
      'GET /admin/session': json(200, { eligible: false, active: false }),
    });
    await screen.findByRole('heading', { level: 1, name: /Sem permissão para entrar/ }, SLOW);
    await new Promise((r) => setTimeout(r, 200));
    expect(screen.getByTestId('where').textContent).toBe('/admin/sem-permissao');
    expect(countCalls(calls, 'GET /admin/session')).toBe(1);
  });

  it('se não conseguir confirmar, mostra o erro com «Tentar novamente»', async () => {
    openAdmin('/admin/sem-permissao', { 'GET /admin/me': LOGIN_REQUIRED, 'GET /admin/session': json(500, {}) });
    await screen.findByRole('alert', {}, SLOW);
    expect(screen.getByRole('button', { name: /tentar novamente/i })).toBeTruthy();
  });
});
