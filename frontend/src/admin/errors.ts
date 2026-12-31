// Os códigos de erro do painel (`detail.code` do backend) e as frases em português que lhes
// correspondem, num só ficheiro. Nenhum ecrã mostra «403», nomes de campos nem texto do servidor.

export const CODE = {
  LOGIN_REQUIRED: 'admin_login_required',
  SESSION_EXPIRED: 'admin_session_expired',
  REAUTH_REQUIRED: 'reauth_required',
  PASSWORD_INCORRECT: 'password_incorrect',
  ADMIN_REQUIRED: 'admin_required',
  PERMISSION_LOST: 'permission_lost',
} as const;

/** 401: a sessão do painel não existe ou terminou (a do site pode continuar). */
export const SESSION_ENDED_CODES: ReadonlySet<string> = new Set([CODE.LOGIN_REQUIRED, CODE.SESSION_EXPIRED]);

/**
 * Os 403 em que o que a pessoa pode fazer pode ter mudado (acesso retirado, departamento novo):
 * o painel volta a ler `/admin/me`. Os 403 de palavra-passe errada ou de confirmação não contam.
 */
export const PERMISSIONS_MAY_HAVE_CHANGED: ReadonlySet<string | null> = new Set([
  null,
  CODE.ADMIN_REQUIRED,
  CODE.PERMISSION_LOST,
]);

/**
 * O 403 de «esta conta não tem nenhum departamento» vem do backend como texto solto, sem código.
 * Está aqui uma só vez; proposta para depois: o backend devolver um código estável.
 */
export const NO_DEPARTMENT_MESSAGE = 'Administrator access is required.';

const MESSAGES: Record<string, string> = {
  [CODE.LOGIN_REQUIRED]: 'Entra no painel com a tua palavra-passe.',
  [CODE.SESSION_EXPIRED]: 'A sessão do painel terminou. Entra outra vez.',
  [CODE.REAUTH_REQUIRED]: 'Confirma a tua palavra-passe para continuar.',
  [CODE.PASSWORD_INCORRECT]: 'Palavra-passe errada.',
  [CODE.ADMIN_REQUIRED]: 'Esta conta não tem acesso ao painel.',
  [CODE.PERMISSION_LOST]: 'O teu acesso foi retirado entretanto. Não foi alterado nada.',
  own_access: 'Ninguém altera o próprio acesso.',
  permissions_changed: 'As permissões mudaram entretanto. Não foi gravado nada: vê como estão agora e marca outra vez.',
  permission_fixed: 'Essa linha não se muda aqui.',
  permission_unknown: 'Essa permissão não existe. Atualiza a página.',
  permission_repeated: 'A mesma linha foi enviada duas vezes. Atualiza a página.',
  user_not_found: 'Não encontrámos essa conta.',
  user_not_eligible: 'Só uma conta ativa e com o email verificado pode receber acesso.',
  already_has_access: 'Essa pessoa já tem este acesso.',
  access_not_found: 'Não encontrámos esse acesso.',
  already_revoked: 'Esse acesso já foi retirado.',
  reason_invalid: 'Escreve um motivo curto, sem emails, telefones nem NIF.',
  note_required: 'Escreve o motivo.',
  note_invalid: 'O motivo não pode ter dados pessoais (emails, telemóveis ou NIF).',
  note_unexpected: 'Só «Outro motivo» leva texto.',
  note_too_long: 'O motivo é demasiado longo.',
  last_full_access: 'O painel não pode ficar sem uma pessoa com acesso total.',
  query_too_short: 'Escreve pelo menos 3 letras.',
  query_invalid: 'Escreve pelo menos uma letra ou um número, e no máximo 8 termos.',
  search_too_slow: 'A pesquisa demorou demasiado. Tenta com menos palavras ou com uma data.',
  query_field_unknown: 'Esse campo não existe nesta pesquisa.',
  query_field_not_allowed: 'O teu departamento não pesquisa por esse campo.',
  invalid_value: 'Esse valor não é válido.',
  unknown_setting: 'Essa definição não existe.',
  member_exists: 'Essa pessoa já está nesse grupo.',
  member_not_found: 'Essa pessoa já não está na lista.',
  committee_full: 'A lista chegou ao limite de pessoas.',
  dates_out_of_order: 'As datas têm de seguir a ordem: abertura, prazo, resposta aos autores, versão final.',
  already_decided: 'Este comprovativo já foi decidido por outra pessoa.',
  own_proof: 'Não podes rever o teu próprio comprovativo.',
  contact_required: 'Sem ver os contactos desta conta não podes corrigir-lhe o nome.',
  already_verified: 'Esta conta já tem o email verificado.',
  account_inactive: 'Esta conta está desativada.',
  no_paid_ticket: 'Esta pessoa não tem um bilhete pago.',
  resend_too_soon: 'Este email já foi enviado há pouco.',
  range_invalid: 'O primeiro dia tem de ser anterior ou igual ao último.',
  range_too_long: 'O intervalo pode ter no máximo um ano. Escolhe menos dias.',
  too_many_rows: 'Há demasiados pagamentos neste intervalo. Escolhe menos dias.',
  nothing_to_export: 'Não há pagamentos neste intervalo.',
  own_payment: 'Não podes tratar de um pagamento da tua própria conta. Pede a outra pessoa com acesso.',
  no_ticket_to_cancel: 'Este pagamento não tem nenhum bilhete para retirar.',
  nothing_to_refund: 'Este pagamento não chegou a ser pago: não há dinheiro para devolver.',
  not_refundable_here: 'Este pagamento não se reembolsa daqui: faz-se no painel do fornecedor.',
  invalid_amount: 'O valor tem de ser maior que zero e menor que o total pago.',
  request_in_future: 'O dia do pedido não pode ser no futuro.',
  request_too_late: 'Já passou o prazo para pedir um reembolso parcial.',
  not_partially_refundable: 'Só se devolve parte de um pagamento confirmado com bilhete ativo.',
  refund_in_progress: 'Há um reembolso a meio neste pagamento: retoma-o primeiro.',
  refund_outcome_unknown:
    'Não sabemos se o Stripe devolveu o dinheiro. Confirma no painel do Stripe e usa «Retomar reembolso» nesta página.',
  idempotency_key_invalid: 'O pedido não ficou bem identificado. Fecha o diálogo e tenta outra vez.',
  idempotency_key_reused: 'Este pedido já foi usado noutro pagamento. Fecha o diálogo e tenta outra vez.',
  not_syncable_here: 'Este pagamento não é do Stripe: não há nada para sincronizar.',
  amount_differs: 'O Stripe recebeu um valor diferente do que o site cobrou: não se sincroniza. Vê o pagamento no painel do Stripe.',
  refunded_at_stripe: 'O Stripe já devolveu dinheiro deste pagamento: não se sincroniza. Vê o pagamento no painel do Stripe.',
  provider_error: 'O fornecedor não conseguiu devolver o dinheiro. O pagamento ficou como estava: tenta outra vez daqui a pouco.',
  payments_off: 'Os pagamentos estão desligados: não há como devolver o dinheiro.',
  invalid_page: 'Não foi possível carregar essa página da lista. Atualiza e tenta outra vez.',
  name_taken: 'Já existe um ficheiro com esse nome. Escolhe outro, ou usa «Editar» para trocar o conteúdo desse.',
  nothing_to_change: 'Escolhe um ficheiro novo ou muda o nome.',
  invalid_name: 'O nome só pode ter letras minúsculas (sem acentos), números e hífenes.',
  not_a_pdf: 'Só se aceitam ficheiros PDF.',
  partner_name_invalid: 'Escreve o nome, até 120 caracteres.',
  partner_exists: 'Já existe uma empresa com esse nome.',
  partner_not_found: 'Essa empresa já não está na lista.',
  partners_full: 'A lista chegou ao limite de empresas.',
  member_name_invalid: 'Escreve o nome, até 120 caracteres.',
  member_role_invalid: 'O cargo tem até 60 caracteres.',
  team_member_not_found: 'Essa pessoa já não está na equipa.',
  team_full: 'A equipa chegou ao limite de pessoas.',
  departments_invalid: 'A ordem dos departamentos não ficou completa. Atualiza a página e tenta outra vez.',
  image_rotated: 'A fotografia está rodada pelos metadados. Exporta-a já direita e envia outra vez.',
  order_outdated: 'A lista mudou entretanto. Já mostra a de agora: tenta outra vez.',
  agenda_time_invalid: 'Escreve a hora como 14:30.',
  agenda_end_invalid: 'O fim tem de ser depois do início; só uma noite passa da meia-noite, até às 06:00.',
  agenda_day_invalid: 'Antes das 06:00 conta como a noite do dia: para a noite de sábado escolhe sábado.',
  agenda_title_invalid: 'Escreve o título, até 100 caracteres.',
  agenda_kind_invalid: 'Escreve o tipo, até 30 caracteres.',
  agenda_location_invalid: 'O local tem até 80 caracteres.',
  agenda_speaker_invalid: 'O orador e a organização têm até 80 caracteres.',
  agenda_announce_invalid: 'O texto enquanto não há orador tem até 80 caracteres.',
  agenda_session_not_found: 'Essa atividade já não está na agenda.',
  agenda_full: 'A agenda chegou ao limite de atividades.',
  not_a_webp: 'Só se aceitam imagens WebP.',
  image_too_large: 'A imagem é demasiado pesada.',
  image_dimensions: 'A imagem tem píxeis a mais: reduz o tamanho.',
  image_animated: 'A imagem não pode ser animada.',
  empty_file: 'O ficheiro está vazio.',
  file_too_large: 'O ficheiro passa o tamanho máximo.',
  file_gone: 'O ficheiro já não existe.',
  not_found: 'Não encontrámos o que procuras. Pode já não existir.',
  institution_required: 'Escolhe a instituição a que pertence este NIPC.',
  institution_unknown: 'Essa instituição não existe.',
  nipc_conflict: 'Este NIPC já pertence a outra instituição. Escolhe essa ou fala com a equipa Tech.',
  file_reused: 'O mesmo ficheiro já verificou outra conta. Recusa este comprovativo.',
  stripe_read_failed: 'Não foi possível ler o Stripe. Não ficou nada guardado: tenta outra vez daqui a pouco.',
  stripe_not_configured: 'Não há ligação ao Stripe neste ambiente: não há nada para conferir.',
  // Só aparecem por engano de configuração: a equipa Tech tem de ser avisada.
  origin_not_allowed: 'O painel não está bem configurado neste endereço. Avisa a equipa Tech.',
  admin_header_missing: 'O painel não está bem configurado neste endereço. Avisa a equipa Tech.',
};

export const GENERIC_ERROR = 'Não foi possível concluir. Tenta novamente.';
export const FORBIDDEN_ERROR = 'Não tens permissão para fazer isto.';
export const TOO_MANY_REQUESTS = 'Demasiados pedidos. Espera um pouco e tenta novamente.';

/** A frase para um erro do painel, a partir do código (e, sem código, do estado HTTP). */
export function messageFor(code: string | null, status: number): string {
  if (code && MESSAGES[code]) return MESSAGES[code];
  if (status === 429) return TOO_MANY_REQUESTS;
  if (status === 403) return FORBIDDEN_ERROR;
  return GENERIC_ERROR;
}
