// A lista de permissões do painel, igual ao `Permission` do backend
// (`backend/app/domains/admin/permissions.py`). Um teste do backend compara as duas listas:
// se uma mudar sem a outra, falha. O frontend só usa isto para decidir o que mostrar;
// quem decide é sempre o servidor, a cada pedido.
export const PERMISSIONS = [
  'overview.full',
  'stats.read',
  'seats.read',
  'people.search',
  'people.contact',
  'billing.read',
  'people.fix_name',
  'people.resend_email',
  'tickets.read',
  'tickets.cancel',
  'tickets.courtesy',
  'payments.read',
  'payments.refund',
  'payments.reconcile',
  'sales.manual',
  'billing.export',
  'reports.revenue',
  'pricing.read',
  'pricing.write',
  'sales.control',
  'codes.read',
  'codes.write',
  'students.review',
  'participants.read',
  'shirts.read',
  'shirts.ask',
  'shirts.manage',
  'meals.read',
  'meals.manage',
  'lodging.read',
  'lists.export',
  'checkin.scan',
  'attendance.read',
  'badges.manage',
  'certificates.manage',
  'content.agenda',
  'content.site',
  'content.partners',
  'content.files',
  'content.cfp',
  'support.manage',
  'campaigns.write',
  'campaigns.approve',
  'system.status',
  'audit.read',
  'access.manage',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const KNOWN: ReadonlySet<string> = new Set(PERMISSIONS);

export const isPermission = (value: unknown): value is Permission =>
  typeof value === 'string' && KNOWN.has(value);
