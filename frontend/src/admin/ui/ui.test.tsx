// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import { json, stubFetch } from '../../test/adminApiStub';
import { adminApi } from '../adminApi';
import ConfirmDialog from './ConfirmDialog';
import DataTable from './DataTable';
import Dialog from './Dialog';
import ReauthHost from './ReauthHost';
import StatusMessage from './StatusMessage';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  // O que um teste puser como largura da página não passa para o seguinte.
  Reflect.deleteProperty(document.documentElement, 'clientWidth');
});

function Opener({ closable = true }: { closable?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>Abrir</button>
      {open && (
        <Dialog title="Título" description="Descrição" closable={closable} onClose={() => setOpen(false)} footer={<button>Fim</button>}>
          <input aria-label="Campo" />
        </Dialog>
      )}
    </>
  );
}

/** `fireEvent` devolve `false` quando alguém travou o que o browser ia fazer. */
const moves = {
  wheel: (target: Element, deltaY = 100) => fireEvent.wheel(target, { deltaY }),
  key: (target: Element, key: string) => fireEvent.keyDown(target, { key }),
};
const open = () => fireEvent.click(screen.getByRole('button', { name: 'Abrir' }));
const close = () => fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
const twoDialogs = (first: boolean, second: boolean) => (
  <>
    {first && <Dialog title="Um" onClose={() => {}} />}
    {second && <Dialog title="Dois" onClose={() => {}} />}
  </>
);

describe('Dialog: a página de trás com a barra de scroll à vista', () => {
  // Sem `clientWidth` falso, o jsdom mede a página a 0: é como se houvesse barra.
  it('não se toca na página: trava-se a roda e as teclas que a fariam andar', () => {
    render(<Opener />);
    open();
    expect(document.documentElement.getAttribute('style') ?? '').toBe('');
    expect(document.body.getAttribute('style') ?? '').toBe('');
    const box = screen.getByRole('dialog');
    const button = within(box).getByRole('button', { name: 'Fim' });
    expect(moves.wheel(document.body)).toBe(false);
    expect(moves.wheel(button)).toBe(false);
    expect(moves.key(button, 'PageDown')).toBe(false);
    expect(moves.key(button, 'ArrowUp')).toBe(false);
    // O espaço carrega no botão e as setas andam dentro de um campo: isso continua.
    expect(moves.key(button, ' ')).toBe(true);
    expect(moves.key(within(box).getByLabelText('Campo'), 'ArrowDown')).toBe(true);
    close();
    expect(moves.wheel(document.body)).toBe(true);
    expect(moves.key(document.body, 'PageDown')).toBe(true);
  });

  it('numa caixa de verificação só o espaço é dela; num botão de opção e num campo as setas também', () => {
    render(
      <Dialog title="Campos" onClose={() => {}}>
        <input type="checkbox" aria-label="caixa" />
        <input type="radio" aria-label="opção" />
        <input type="date" aria-label="dia" />
      </Dialog>,
    );
    const box = screen.getByLabelText('caixa');
    expect(moves.key(box, ' ')).toBe(true);
    expect(moves.key(box, 'ArrowDown')).toBe(false);
    expect(moves.key(box, 'PageDown')).toBe(false);
    expect(moves.key(screen.getByLabelText('opção'), 'ArrowDown')).toBe(true);
    expect(moves.key(screen.getByLabelText('dia'), 'ArrowDown')).toBe(true);
  });

  it('o que tem scroll dentro do diálogo continua a andar, até ao fim', () => {
    render(<Opener />);
    open();
    const box = screen.getByRole('dialog');
    box.style.overflowY = 'auto';
    Object.defineProperties(box, { scrollHeight: { value: 900 }, clientHeight: { value: 300 }, scrollTop: { value: 0, writable: true } });
    const button = within(box).getByRole('button', { name: 'Fim' });
    expect(moves.wheel(button, 100)).toBe(true);
    expect(moves.wheel(button, -100)).toBe(false); // já está no topo: a página não anda em vez dele
    expect(moves.key(button, 'PageDown')).toBe(true);
    box.scrollTop = 600;
    expect(moves.wheel(button, 100)).toBe(false);
    expect(moves.wheel(button, -100)).toBe(true);
  });

  it('com dois abertos, só volta a andar quando fecham os dois, seja qual for a ordem', () => {
    const view = render(twoDialogs(true, false));
    view.rerender(twoDialogs(true, true));
    view.rerender(twoDialogs(false, true)); // fecha primeiro o de baixo
    expect(moves.wheel(document.body)).toBe(false);
    view.rerender(twoDialogs(false, false));
    expect(moves.wheel(document.body)).toBe(true);
  });
});

describe('Dialog: a página de trás onde a barra de scroll não ocupa espaço', () => {
  const noScrollbar = () => Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: window.innerWidth });

  it('o `overflow` vai no `<html>`, e não no `<body>`, que soltaria a barra de topo e o menu', () => {
    noScrollbar();
    render(<Opener />);
    open();
    expect(document.documentElement.style.overflow).toBe('hidden');
    expect(document.body.style.overflow).toBe('');
    close();
    expect(document.documentElement.style.overflow).toBe('');
  });

  it('com dois abertos, só volta a andar quando fecham os dois', () => {
    noScrollbar();
    const view = render(twoDialogs(true, false));
    view.rerender(twoDialogs(true, true));
    view.rerender(twoDialogs(false, true));
    expect(document.documentElement.style.overflow).toBe('hidden');
    view.rerender(twoDialogs(false, false));
    expect(document.documentElement.style.overflow).toBe('');
  });
});

describe('Dialog', () => {
  it('tem papel, título e descrição ligados', () => {
    render(<Opener />);
    fireEvent.click(screen.getByRole('button', { name: 'Abrir' }));
    const box = screen.getByRole('dialog', { name: 'Título' });
    expect(box.getAttribute('aria-modal')).toBe('true');
    expect(box.getAttribute('aria-describedby')).toBeTruthy();
    expect(document.getElementById(box.getAttribute('aria-describedby')!)?.textContent).toBe('Descrição');
  });

  it('o foco entra, dá a volta com Tab e Shift+Tab e fica lá dentro', () => {
    render(<Opener />);
    fireEvent.click(screen.getByRole('button', { name: 'Abrir' }));
    const box = screen.getByRole('dialog');
    const field = within(box).getByLabelText('Campo');
    const last = within(box).getByRole('button', { name: 'Fim' });
    expect(document.activeElement).toBe(field);
    last.focus();
    fireEvent.keyDown(last, { key: 'Tab' });
    expect(document.activeElement).toBe(field); // do último para o primeiro
    fireEvent.keyDown(field, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last); // do primeiro para o último
    act(() => screen.getByRole('button', { name: 'Abrir', hidden: true }).focus()); // fugir para fora
    expect(box.contains(document.activeElement)).toBe(true);
  });

  it('Esc fecha, o foco volta a quem abriu e a página volta a mexer', () => {
    render(<Opener />);
    const opener = screen.getByRole('button', { name: 'Abrir' });
    opener.focus();
    fireEvent.click(opener);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('com closable falso, Esc não fecha', () => {
    render(<Opener closable={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Abrir' }));
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  const veil = () => screen.getByRole('dialog').parentElement!;
  const tap = (from: Element, to: Element = from) => {
    fireEvent.pointerDown(from);
    fireEvent.click(to);
  };

  it('um clique fora fecha; dentro, ou começado lá dentro, não', () => {
    render(<Opener />);
    fireEvent.click(screen.getByRole('button', { name: 'Abrir' }));
    const field = screen.getByLabelText('Campo');
    tap(field);
    tap(screen.getByRole('dialog'));
    tap(field, veil()); // selecionar texto e largar fora
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(fireEvent.mouseDown(veil())).toBe(false); // o foco fica lá dentro
    expect(fireEvent.mouseDown(field)).toBe(true);
    tap(veil());
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('com closable falso, um clique fora não fecha', () => {
    render(<Opener closable={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Abrir' }));
    tap(veil());
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('com uma lista aberta lá dentro, o primeiro clique fora não fecha o diálogo', () => {
    const closed = vi.fn();
    const { rerender } = render(
      <Dialog title="A" onClose={closed}>
        <button aria-expanded="true">Lista</button>
      </Dialog>,
    );
    tap(veil());
    expect(closed).not.toHaveBeenCalled();
    rerender(
      <Dialog title="A" onClose={closed}>
        <button aria-expanded="false">Lista</button>
      </Dialog>,
    );
    tap(veil());
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('com dois abertos, só o de cima responde ao Esc', () => {
    const closed: string[] = [];
    render(
      <>
        <Dialog title="A" onClose={() => closed.push('A')}>
          <button>a</button>
        </Dialog>
        <Dialog title="B" onClose={() => closed.push('B')}>
          <button>b</button>
        </Dialog>
      </>,
    );
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'A' }), { key: 'Escape' });
    expect(closed).toEqual([]); // o de baixo não responde
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'B' }), { key: 'Escape' });
    expect(closed).toEqual(['B']);
  });

  it('axe: sem violações', async () => {
    render(<Opener />);
    fireEvent.click(screen.getByRole('button', { name: 'Abrir' }));
    expect((await axe(document.body, { rules: { 'color-contrast': { enabled: false } } })).violations).toEqual([]);
  });
});

describe('ConfirmDialog', () => {
  const base = { title: 'T', description: 'D', confirmLabel: 'Ok' };

  it('sem motivo: o foco começa em «Cancelar» e confirma sem texto', () => {
    const onConfirm = vi.fn();
    render(<ConfirmDialog {...base} onConfirm={onConfirm} onCancel={() => {}} />);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancelar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ok' }));
    expect(onConfirm).toHaveBeenCalledWith('');
  });

  it('com motivo: obrigatório, aparado, com contador e o nome do campo só diz «Motivo»', () => {
    const onConfirm = vi.fn();
    render(<ConfirmDialog {...base} reason={{ label: 'Motivo', hint: 'Dica', maxLength: 10 }} onConfirm={onConfirm} onCancel={() => {}} />);
    const field = screen.getByLabelText('Motivo') as HTMLTextAreaElement;
    expect(field.maxLength).toBe(10);
    expect((screen.getByRole('button', { name: 'Ok' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(field, { target: { value: '   ' } });
    expect((screen.getByRole('button', { name: 'Ok' }) as HTMLButtonElement).disabled).toBe(true); // só espaços
    fireEvent.change(field, { target: { value: ' abc ' } });
    expect(screen.getByText(/5\/10/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Ok' }));
    expect(onConfirm).toHaveBeenCalledWith('abc');
  });

  it('ocupado: nada se envia nem se cancela; o erro aparece como alerta', () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    const { rerender } = render(<ConfirmDialog {...base} busy onConfirm={onConfirm} onCancel={onCancel} />);
    expect((screen.getByRole('button', { name: /A guardar/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Cancelar' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onCancel).not.toHaveBeenCalled();
    rerender(<ConfirmDialog {...base} error="Correu mal" onConfirm={onConfirm} onCancel={onCancel} />);
    expect(screen.getByRole('alert').textContent).toBe('Correu mal');
  });
});

describe('ReauthHost', () => {
  const needsPassword = () =>
    new Response(JSON.stringify({ detail: { code: 'reauth_required', message: 'x' } }), { status: 403, headers: { 'Content-Type': 'application/json' } });

  it('pedidos em simultâneo partilham UM diálogo e todos se repetem depois de confirmar', async () => {
    const seen: Record<string, number> = { a: 0, b: 0 };
    const { calls } = stubFetch({
      'POST /admin/a': () => (++seen.a === 1 ? needsPassword() : json(200, { ok: 'a' })),
      'POST /admin/b': () => (++seen.b === 1 ? needsPassword() : json(200, { ok: 'b' })),
      'POST /admin/reauth': () => json(200, { valid_until: 'x', valid_for_seconds: 900 }),
    });
    render(<ReauthHost />);
    const a = adminApi.post('/a', {});
    const b = adminApi.post('/b', {});
    const box = await screen.findByRole('dialog', { name: 'Confirma a tua palavra-passe' });
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    fireEvent.change(within(box).getByLabelText('Palavra-passe'), { target: { value: 'pw' } });
    fireEvent.click(within(box).getByRole('button', { name: 'Confirmar' }));
    await expect(Promise.all([a, b])).resolves.toEqual([{ ok: 'a' }, { ok: 'b' }]);
    expect(calls.filter((c) => c.path === '/admin/reauth')).toHaveLength(1);
    expect(calls.filter((c) => c.path === '/admin/a')).toHaveLength(2);
    expect(calls.filter((c) => c.path === '/admin/b')).toHaveLength(2);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('cancelar rejeita os pedidos à espera com reauth_required, sem os repetir', async () => {
    const { calls } = stubFetch({ 'POST /admin/a': () => needsPassword() });
    render(<ReauthHost />);
    const a = adminApi.post('/a', {}).catch((e: unknown) => e);
    fireEvent.click(await screen.findByRole('button', { name: 'Cancelar' }));
    expect(await a).toMatchObject({ code: 'reauth_required' });
    expect(calls.filter((c) => c.path === '/admin/a')).toHaveLength(1);
  });

  it('sem o diálogo montado (ao sair do painel), o pedido não fica à espera para sempre', async () => {
    stubFetch({ 'POST /admin/a': () => needsPassword() });
    const { unmount } = render(<ReauthHost />);
    unmount();
    await expect(adminApi.post('/a', {})).rejects.toMatchObject({ code: 'reauth_required' });
  });

  it('o diálogo não mostra o número de tentativas e não tem a palavra-passe no HTML depois de fechar', async () => {
    stubFetch({
      'POST /admin/a': () => needsPassword(),
      'POST /admin/reauth': () => new Response(JSON.stringify({ detail: { code: 'password_incorrect', message: 'x' } }), { status: 403, headers: { 'Content-Type': 'application/json' } }),
    });
    render(<ReauthHost />);
    void adminApi.post('/a', {}).catch(() => {});
    const box = await screen.findByRole('dialog');
    fireEvent.change(within(box).getByLabelText('Palavra-passe'), { target: { value: 'segredo-123' } });
    fireEvent.click(within(box).getByRole('button', { name: 'Confirmar' }));
    expect((await within(box).findByRole('alert')).textContent).toBe('Palavra-passe errada.');
    fireEvent.click(within(box).getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.body.innerHTML).not.toContain('segredo-123');
  });
});

describe('DataTable', () => {
  const columns = [
    { header: 'Nome', rowHeader: true, cell: (r: { n: string; v: number }) => r.n },
    { header: 'Valor', cell: (r: { n: string; v: number }) => r.v },
  ];

  it('é uma tabela com legenda, cabeçalhos de coluna e de linha', async () => {
    const { container } = render(<DataTable caption="Os dados" columns={columns} rows={[{ n: 'a', v: 1 }]} rowKey={(r) => r.n} empty="Vazio" />);
    const table = screen.getByRole('table', { name: 'Os dados' });
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Nome', 'Valor']);
    expect(within(table).getByRole('rowheader').textContent).toBe('a');
    expect((await axe(container)).violations).toEqual([]);
  });

  it('sem linhas diz o que não há, em vez de uma tabela vazia', () => {
    render(<DataTable caption="Os dados" columns={columns} rows={[]} rowKey={(r) => r.n} empty="Nada por aqui" />);
    expect(screen.getByText('Nada por aqui')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
  });
});

describe('StatusMessage', () => {
  it('erro: só existe com texto, como alerta', () => {
    const { rerender } = render(<StatusMessage kind="error" message={null} />);
    expect(screen.queryByRole('alert')).toBeNull();
    rerender(<StatusMessage kind="error" message="Falhou" />);
    expect(screen.getByRole('alert').textContent).toBe('Falhou');
  });

  it('sucesso: a região existe sempre (vazia) para o texto novo ser anunciado', () => {
    const { rerender } = render(<StatusMessage kind="success" message={null} />);
    const region = screen.getByRole('status');
    expect(region.textContent).toBe('');
    rerender(<StatusMessage kind="success" message="Feito" />);
    expect(screen.getByRole('status')).toBe(region); // o mesmo elemento
    expect(region.textContent).toBe('Feito');
  });
});
