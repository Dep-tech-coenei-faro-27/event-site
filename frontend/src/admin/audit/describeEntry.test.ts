import { describe, expect, it } from 'vitest';
import { parseAuditEntry, parseAuditFilterOptions, parseAuditPage, type AuditEntry } from './auditApi';
import { ACTION_LABELS, describeEntry } from './describeEntry';
import { InvalidResponseError } from '../parse';

const entry = (over: Partial<AuditEntry> = {}): AuditEntry => ({
  id: 1,
  at: new Date('2026-12-05T10:00:00Z'),
  actorUserId: 7,
  actorName: 'Rita Chefe',
  actorLabel: 'user:7',
  action: 'access.grant',
  targetType: 'user',
  targetId: '20',
  targetName: 'Maria Silva',
  detail: {},
  ...over,
});

describe('describeEntry: cada ação numa frase', () => {
  it('dar um acesso', () => {
    const text = describeEntry(entry({ detail: { department: 'mesa', access_id: 4 } }));
    expect(text).toEqual({ who: 'Rita Chefe', whoHint: null, what: 'Deu o departamento Mesa do evento a Maria Silva', note: null });
  });

  it('tirar um acesso traz o motivo à parte', () => {
    const text = describeEntry(entry({ action: 'access.revoke', detail: { department: 'tech', reason: 'Saiu da equipa' } }));
    expect(text.what).toBe('Tirou o departamento Tech a Maria Silva');
    expect(text.note).toBe('Motivo: Saiu da equipa');
  });

  it('um departamento desconhecido aparece com o código', () => {
    expect(describeEntry(entry({ detail: { department: 'novo' } })).what).toBe('Deu o departamento novo a Maria Silva');
  });

  it('sem nome da pessoa visada usa o número da conta, nunca «null»', () => {
    const text = describeEntry(entry({ targetName: null, detail: { department: 'mesa' } }));
    expect(text.what).toBe('Deu o departamento Mesa do evento a «conta n.º 20»');
    expect(describeEntry(entry({ targetName: null, targetId: null })).what).toBe('Deu acesso a «conta desconhecida»');
  });

  it('comprovativos de estudante: aprovar, recusar com o motivo e abrir o ficheiro', () => {
    const base = { targetType: 'student_proof', targetId: '31', targetName: null };
    const approve = describeEntry(entry({ ...base, action: 'students.proof_approve', detail: { institution: 'UALG' } }));
    expect(approve.what).toBe('Aprovou o comprovativo de estudante n.º 31');
    expect(approve.note).toBe('NIPC novo registado para UALG');
    expect(describeEntry(entry({ ...base, action: 'students.proof_approve', detail: { institution: null } })).note).toBeNull();
    const reject = describeEntry(entry({ ...base, action: 'students.proof_reject', detail: { reason_code: 'looks_altered' } }));
    expect(reject.what).toBe('Recusou o comprovativo de estudante n.º 31');
    expect(reject.note).toBe('Motivo: Parece alterado');
    const open = describeEntry(entry({ ...base, action: 'data.sensitive_read', detail: { fields: ['student_proof_file'] } }));
    expect(open.what).toBe('Abriu o ficheiro do comprovativo de estudante n.º 31');
  });

  it('corrigir o nome e abrir a faturação de uma pessoa', () => {
    const fix = describeEntry(entry({ action: 'people.fix_name', targetType: 'user', detail: { fields: ['name'] } }));
    expect(fix.what).toBe('Corrigiu o nome de Maria Silva');
    expect(fix.note).toBeNull();
    const billing = describeEntry(
      entry({ action: 'data.sensitive_read', targetType: 'user', detail: { fields: ['billing_address', 'billing_nif'] } }),
    );
    expect(billing.what).toBe('Abriu dados sensíveis (morada de faturação, NIF de faturação) de Maria Silva');
  });

  it('exportar os pagamentos diz o intervalo e quantos levava, sem dados pessoais', () => {
    const out = describeEntry(
      entry({ action: 'billing.export', targetType: 'billing_export', targetId: '2026-11-01..2026-11-30', detail: { from: '2026-11-01', to: '2026-11-30', rows: 128 } }),
    );
    expect(out.what).toBe('Exportou os pagamentos de 2026-11-01 a 2026-11-30, com nome, contactos e NIF');
    expect(out.note).toBe('128 pagamentos');
    expect(ACTION_LABELS['billing.export']).toBe('Pagamentos exportados');
  });

  it('reenviar um email: o tipo diz-se em palavras', () => {
    const resend = (kind: unknown) =>
      describeEntry(entry({ action: 'people.resend_email', targetType: 'user', detail: { kind } })).what;
    expect(resend('ticket')).toBe('Reenviou o email do bilhete a Maria Silva');
    expect(resend('verification')).toBe('Reenviou o email de verificação a Maria Silva');
  });

  it('retirar um bilhete: o motivo diz-se em palavras e nunca se fala em dinheiro devolvido', () => {
    const cancel = describeEntry(entry({ action: 'tickets.cancel', targetType: 'payment', targetId: 'ENEI-0000000401', detail: { reason: 'dispute_lost' } }));
    expect(cancel.what).toBe('Retirou o bilhete do pagamento ENEI-0000000401, sem devolver dinheiro');
    expect(cancel.note).toBe('Motivo: Disputa perdida');
  });

  it('com «Outro motivo», diz o que foi escrito', () => {
    const note = 'Pedido da direção';
    const of = (action: string, detail: Record<string, unknown>) => describeEntry(entry({ action, targetType: 'payment', targetId: 'ENEI-0000000401', detail })).note;
    expect(of('tickets.cancel', { reason: 'other', note })).toBe(`Motivo: ${note}`);
    expect(of('payments.refund_failed', { reason: 'other', note })).toBe(`Motivo: ${note}`);
    expect(of('payments.partial_refund_failed', { reason: 'other', note })).toBe(`Motivo: ${note}`);
    expect(of('students.proof_reject', { reason_code: 'other', note })).toBe(`Motivo: ${note}`);
    // Os de antes não têm texto.
    expect(of('tickets.cancel', { reason: 'other' })).toBe('Motivo: Outro motivo');
  });

  it('conferir com o Stripe: diz-se quantos não batem', () => {
    const run = (problems: unknown) => describeEntry(entry({ action: 'payments.reconcile', targetType: 'reconcile_run', targetId: '4', detail: { problems, infos: 0 } }));
    expect(run(0).what).toBe('Conferiu os pagamentos com o Stripe');
    expect(run(0).note).toBe('Tudo bateu');
    expect(run(1).note).toBe('1 pagamento não bate');
    expect(run(6).note).toBe('6 pagamentos não batem');
    expect(run('x').note).toBeNull();
  });

  it('um reembolso: o valor, o motivo e o bilhete; uma falha do Stripe diz-se', () => {
    const base = { targetType: 'payment', targetId: 'ENEI-0000000202' };
    const done = describeEntry(
      entry({ ...base, action: 'payments.refund', detail: { reason: 'site_error', amount_cents: 4594, ticket_cancelled: true } }),
    );
    expect(done.what).toBe('Reembolsou o pagamento ENEI-0000000202 (45,94\u00a0€)');
    expect(done.note).toBe('Motivo: Erro do site · O bilhete ficou cancelado');
    const noTicket = describeEntry(entry({ ...base, action: 'payments.refund', detail: { reason: 'no_seat', amount_cents: 5000, ticket_cancelled: false } }));
    expect(noTicket.note).toBe('Motivo: Sem lugar (já tinha bilhete ou esgotou)');
    const failed = describeEntry(entry({ ...base, action: 'payments.refund_failed', detail: { reason: 'duplicate', amount_cents: 5000 } }));
    expect(failed.what).toBe('Tentou reembolsar o pagamento ENEI-0000000202 (50,00\u00a0€), mas o Stripe falhou');
    expect(describeEntry(entry({ ...base, action: 'payments.refund', detail: {} })).what).toBe('Reembolsou o pagamento ENEI-0000000202');
  });

  it('um reembolso parcial: valor, motivo, dia do pedido e bilhete; a falha diz-se', () => {
    const base = { targetType: 'payment', targetId: 'ENEI-0000000202' };
    const detail = { reason: 'personal_or_health', amount_cents: 2000, requested_on: '2027-01-05', ticket_cancelled: true };
    const done = describeEntry(entry({ ...base, action: 'payments.partial_refund', detail }));
    expect(done.what).toBe('Reembolsou em parte o pagamento ENEI-0000000202 (20,00\u00a0€)');
    expect(done.note).toBe('Motivo: Motivo pessoal ou de saúde · Pedido a 05/01/2027 · O bilhete ficou retirado');
    const failed = describeEntry(entry({ ...base, action: 'payments.partial_refund_failed', detail }));
    expect(failed.what).toBe('Tentou reembolsar em parte o pagamento ENEI-0000000202 (20,00\u00a0€), mas o Stripe falhou');
    expect(failed.note).toBe('Motivo: Motivo pessoal ou de saúde · Pedido a 05/01/2027');
  });

  it('sincronizar um pagamento: o valor e de que estado vinha', () => {
    const done = describeEntry(
      entry({ targetType: 'payment', targetId: 'ENEI-0000000202', action: 'payments.sync', detail: { from_status: 'expired', amount_cents: 4594 } }),
    );
    expect(done.what).toBe('Sincronizou o pagamento ENEI-0000000202 (45,94\u00a0€) com o Stripe');
    expect(done.note).toBe('Estava «Expirou»');
    expect(describeEntry(entry({ action: 'payments.sync', detail: {} })).note).toBeNull();
  });

  it('alterar uma definição: sim/não, números, datas de Lisboa e repor', () => {
    const set = (old: unknown, value: unknown) =>
      describeEntry(entry({ action: 'settings.update', targetType: 'setting', targetId: 'sales_open', detail: { key: 'sales_open', old, new: value } })).what;
    expect(set(false, true)).toBe('Mudou a definição «sales_open» de não para sim');
    expect(set(100, 150)).toBe('Mudou a definição «sales_open» de 100 para 150');
    expect(set(null, '2026-11-01T00:00:00Z')).toMatch(/^Mudou a definição «sales_open» de nada para 01\/11\/2026, 00:00$/);
    expect(set({ a: 1 }, ['x'])).toBe('Mudou a definição «sales_open» de (valor) para (valor)');
    const reset = describeEntry(entry({ action: 'settings.update', targetType: 'setting', targetId: 'x', detail: { key: 'x', old: 5, new: 3, reset: true } }));
    expect(reset.what).toBe('Repôs a definição «x» ao valor por omissão (era 5)');
  });

  it('as datas do Call for Papers aparecem pelo nome, nunca pela chave', () => {
    const what = (key: string, detail: Record<string, unknown>) =>
      describeEntry(entry({ action: 'settings.update', targetType: 'setting', targetId: key, detail: { key, ...detail } })).what;
    expect(what('cfp_closes_at', { old: '2027-01-31T23:59:59Z', new: '2027-02-14T23:59:59Z' })).toBe(
      'Mudou a data «Prazo das submissões» do Call for Papers de 31/01/2027, 23:59 para 14/02/2027, 23:59',
    );
    expect(what('cfp_notification_at', { old: null, new: '2027-04-10T17:00:00Z' })).toBe(
      'Mudou a data «Resposta aos autores» do Call for Papers de por anunciar para 10/04/2027, 18:00',
    );
    expect(what('cfp_opens_at', { old: '2027-01-02T00:00:00Z', new: '2027-01-01T00:00:00Z', reset: true })).toBe(
      'Repôs a data «Abertura das submissões» do Call for Papers ao valor por omissão (era 02/01/2027, 00:00)',
    );
  });

  it('a comissão do Call for Papers diz o grupo e o registo, sem nomes', () => {
    const say = (action: string, detail: Record<string, unknown>) =>
      describeEntry(entry({ action, targetType: 'cfp_member', targetId: '3', detail }));
    expect(say('cfp.committee_add', { section: 'program' }).what).toBe(
      'Adicionou uma pessoa à Comissão do Programa do Call for Papers (registo n.º 3)',
    );
    const changed = say('cfp.committee_update', { section: 'organizing', changed: ['name', 'role'] });
    expect(changed.what).toBe('Alterou uma pessoa da Comissão Organizadora do Call for Papers (registo n.º 3)');
    expect(changed.note).toBe('Mudou: nome, função');
    expect(say('cfp.committee_remove', {}).what).toBe('Retirou uma pessoa da comissão do Call for Papers (registo n.º 3)');
  });

  it('um texto comprido de uma definição corta-se', () => {
    const long = 'a'.repeat(200);
    const what = describeEntry(entry({ action: 'settings.update', detail: { key: 'k', old: long, new: 1 } })).what;
    expect(what.length).toBeLessThan(160);
    expect(what).toContain('…');
  });

  it('entradas e falhas de entrada', () => {
    expect(describeEntry(entry({ action: 'session.login' })).what).toBe('Entrou no painel');
    expect(describeEntry(entry({ action: 'session.login_failed' })).what).toBe('Errou a palavra-passe ao entrar no painel');
    expect(describeEntry(entry({ action: 'session.login_denied' })).what).toBe('Tentou entrar no painel sem ter acesso');
    expect(describeEntry(entry({ action: 'session.reauth_failed' })).what).toBe('Errou a palavra-passe ao confirmar uma ação');
  });

  it('abrir dados sensíveis diz o campo (nunca o valor) e de quem', () => {
    expect(describeEntry(entry({ action: 'data.sensitive_read', detail: { fields: ['nif'] } })).what).toBe('Abriu dados sensíveis (NIF) de Maria Silva');
    expect(describeEntry(entry({ action: 'data.sensitive_read', targetType: 'order', detail: { fields: ['coisa'] } })).what).toBe('Abriu dados sensíveis (coisa)');
    expect(describeEntry(entry({ action: 'data.sensitive_read', detail: {} })).what).toBe('Abriu dados sensíveis de Maria Silva');
  });

  it('uma ação de uma fase futura aparece pelo nome técnico e sem despejar o detalhe', () => {
    const text = describeEntry(entry({ action: 'tickets.refund', detail: { order: 12, secret: 'x' } }));
    expect(text.what).toBe('Ação «tickets.refund»');
    expect(JSON.stringify(text)).not.toContain('secret');
  });
});

describe('describeEntry: quem fez', () => {
  it('uma pessoa: o nome', () => {
    expect(describeEntry(entry()).who).toBe('Rita Chefe');
  });

  it('um comando da VPS não tem nome de pessoa: «Comando da VPS», com o operador se existir', () => {
    const cli = { actorUserId: null, actorName: null, actorLabel: 'cli:ubuntu' };
    expect(describeEntry(entry({ ...cli, detail: { department: 'tech', operator: 'diogo' } }))).toMatchObject({ who: 'Comando da VPS', whoHint: 'Por diogo' });
    expect(describeEntry(entry({ ...cli, detail: { department: 'tech' } }))).toMatchObject({ who: 'Comando da VPS', whoHint: 'Sem nome de pessoa' });
    expect(JSON.stringify(describeEntry(entry(cli)))).not.toContain('ubuntu');
  });

  it('uma conta sem nome aparece pelo número; sem nada, «Desconhecido»', () => {
    expect(describeEntry(entry({ actorName: null })).who).toBe('Conta n.º 7');
    expect(describeEntry(entry({ actorUserId: null, actorName: null, actorLabel: '???' })).who).toBe('Desconhecido');
  });
});

describe('parseAuditFilterOptions', () => {
  it('lê as ações e as pessoas (só id e nome)', () => {
    expect(parseAuditFilterOptions({ actions: ['access.grant'], actors: [{ id: 7, name: 'Rita' }] })).toEqual({
      actions: ['access.grant'],
      actors: [{ id: 7, name: 'Rita' }],
    });
    expect(parseAuditFilterOptions({ actions: [], actors: [] })).toEqual({ actions: [], actors: [] });
  });

  it.each([
    ['sem objeto', null],
    ['ações que não são lista', { actions: 'x', actors: [] }],
    ['ação que não é texto', { actions: [1], actors: [] }],
    ['pessoa sem id', { actions: [], actors: [{ name: 'Rita' }] }],
    ['pessoa com id em texto', { actions: [], actors: [{ id: '7', name: 'Rita' }] }],
    ['pessoa sem nome', { actions: [], actors: [{ id: 7 }] }],
  ])('recusa %s', (_name, bad) => {
    expect(() => parseAuditFilterOptions(bad)).toThrow(InvalidResponseError);
  });
});

describe('parseAuditEntry / parseAuditPage', () => {
  const raw = {
    id: 3, at: '2026-12-05T10:00:00Z', actor_user_id: 7, actor_name: 'Rita', actor_label: 'user:7', action: 'access.grant',
    target_type: 'user', target_id: '20', target_name: 'Maria', detail: { department: 'mesa' },
  };

  it('lê uma entrada completa e uma de comando (sem pessoa)', () => {
    expect(parseAuditEntry(raw)).toMatchObject({ id: 3, actorUserId: 7, targetId: '20', detail: { department: 'mesa' } });
    const cli = parseAuditEntry({ ...raw, actor_user_id: null, actor_name: null, actor_label: 'cli:x', target_type: null, target_id: null, target_name: null });
    expect(cli.actorUserId).toBeNull();
    expect(cli.targetType).toBeNull();
  });

  it.each([
    ['sem id', { ...raw, id: undefined }],
    ['data inválida', { ...raw, at: 'ontem' }],
    ['detalhe que não é objeto', { ...raw, detail: 'x' }],
    ['detalhe em lista', { ...raw, detail: [] }],
    ['id da pessoa em texto', { ...raw, actor_user_id: '7' }],
    ['ação em falta', { ...raw, action: undefined }],
    ['não é um objeto', null],
  ])('recusa %s', (_name, bad) => {
    expect(() => parseAuditEntry(bad)).toThrow(InvalidResponseError);
  });

  it('a página: itens e próximo id; uma entrada má estraga a página toda', () => {
    expect(parseAuditPage({ items: [raw], next_before_id: 3 })).toMatchObject({ nextBeforeId: 3 });
    expect(parseAuditPage({ items: [], next_before_id: null }).nextBeforeId).toBeNull();
    expect(() => parseAuditPage({ items: [raw, { id: 'x' }], next_before_id: null })).toThrow(InvalidResponseError);
    expect(() => parseAuditPage({ items: {}, next_before_id: null })).toThrow(InvalidResponseError);
    expect(() => parseAuditPage([])).toThrow(InvalidResponseError);
  });
});

describe('describeEntry: ficheiros do site', () => {
  const base = { targetType: 'public_file', targetId: 'brochura', targetName: null };
  it('enviar, substituir e apagar dizem o nome e o tamanho', () => {
    expect(describeEntry(entry({ ...base, action: 'files.upload', detail: { name: 'brochura', size_bytes: 2048 } })).what).toBe(
      'Enviou o ficheiro brochura.pdf (2 kB)',
    );
    expect(
      describeEntry(entry({ ...base, action: 'files.replace', detail: { name: 'brochura', size_bytes: 3 * 1024 * 1024, previous_size_bytes: 10 } })).what,
    ).toBe('Substituiu o ficheiro brochura.pdf (3 MB)');
    expect(describeEntry(entry({ ...base, action: 'files.delete', detail: { name: 'brochura', size_bytes: 500 } })).what).toBe(
      'Apagou o ficheiro brochura.pdf (500 B)',
    );
  });
  it('sem detalhe usa o alvo, e as três ações têm nome no filtro', () => {
    expect(describeEntry(entry({ ...base, action: 'files.delete', detail: {} })).what).toBe('Apagou o ficheiro brochura.pdf');
    for (const action of ['files.upload', 'files.replace', 'files.rename', 'files.delete']) expect(ACTION_LABELS[action]).toBeTruthy();
  });
  it('mudar o nome diz o nome de antes e o de agora', () => {
    expect(
      describeEntry(entry({ ...base, targetId: 'guia', action: 'files.rename', detail: { name: 'guia', previous_name: 'brochura' } })).what,
    ).toBe('Mudou o nome do ficheiro brochura.pdf para guia.pdf');
    expect(describeEntry(entry({ ...base, targetId: 'guia', action: 'files.rename', detail: {} })).what).toBe(
      'Mudou o nome do ficheiro para guia.pdf',
    );
  });
});

describe('describeEntry: a equipa', () => {
  const base = { targetType: 'member', targetId: '12', targetName: null };

  it('diz que atividade da agenda mudou, de que dia e hora, e o quê', () => {
    const detail = { day: 'sabado', start: '21:30', title: 'Peddy Paper' };
    expect(describeEntry(entry({ action: 'content.agenda_add', detail })).what).toBe('Adicionou «Peddy Paper» na agenda (Sábado, 21:30)');
    const update = describeEntry(entry({ action: 'content.agenda_update', detail: { ...detail, changed: ['location', 'speaker'] } }));
    expect([update.what, update.note]).toEqual(['Alterou «Peddy Paper» na agenda (Sábado, 21:30)', 'Mudou: o local, o orador']);
    expect(describeEntry(entry({ action: 'content.agenda_remove' })).what).toBe('Removeu uma atividade na agenda');
  });

  it('adicionar, alterar e remover dizem o departamento e o que mudou, nunca um nome', () => {
    const add = describeEntry(entry({ ...base, action: 'content.member_add', detail: { department: 'logistica' } }));
    expect(add.what).toBe('Adicionou uma pessoa da equipa (Logística)');
    const update = describeEntry(
      entry({ ...base, action: 'content.member_update', detail: { department: 'direcao', changed: ['role', 'image'] } }),
    );
    expect([update.what, update.note]).toEqual(['Alterou uma pessoa da equipa (Direção)', 'Mudou: o cargo, a fotografia']);
    expect(describeEntry(entry({ ...base, action: 'content.member_remove' })).what).toBe('Removeu uma pessoa da equipa');
  });

  it('as duas ordens', () => {
    const people = describeEntry(entry({ ...base, action: 'content.member_reorder', detail: { department: 'comercial', count: 3 } }));
    expect(people.what).toBe('Mudou a ordem das pessoas de Comercial');
    expect(describeEntry(entry({ ...base, action: 'content.team_order' })).what).toBe('Mudou a ordem dos departamentos da equipa');
  });
});

describe('describeEntry: permissões', () => {
  const base = { action: 'access.permissions', targetType: 'department', targetId: 'comercial', targetName: null };

  it('diz o departamento e cada linha que mudou, pelo nome', () => {
    const text = describeEntry(entry({ ...base, detail: { department: 'comercial', changes: { people: [0, 1], codes: [2, 0] } } }));
    expect(text.what).toBe('Mudou as permissões do departamento Comercial');
    expect(text.note).toBe('Pessoas e contactos: sem acesso → ver · Códigos de desconto: ver e alterar → sem acesso');
    expect(ACTION_LABELS['access.permissions']).toBe('Permissões alteradas');
  });

  it('uma linha desconhecida ou mal formada nunca parte o registo', () => {
    const text = describeEntry(entry({ ...base, detail: { changes: { outra: [0, 1], agenda: 'x' } } }));
    expect([text.what, text.note]).toEqual(['Mudou permissões', 'outra: 0 → 1']);
    expect(describeEntry(entry({ ...base, detail: {} })).note).toBeNull();
  });
});
