import { AGENDA_DAYS, AGENDA_ICONS, type AgendaCategory, type AgendaDay, type AgendaIcon } from '../../content/agenda';
import { adminApi } from '../adminApi';
import { parseImageLimits, type ImageLimits } from '../content';
import { InvalidResponseError, boolean, date, isObject, number, oneOf, optionalText, parseList, text } from '../parse';

export const TITLE_MAX_LENGTH = 100;
export const KIND_MAX_LENGTH = 30;
export const DETAIL_MAX_LENGTH = 80;

export const DAY_OPTIONS = AGENDA_DAYS.map(({ key, label }) => ({ key, label }));

export const CATEGORY_OPTIONS: readonly { key: AgendaCategory; label: string }[] = [
  { key: 'encontro', label: 'Momento (refeição, noite, convívio)' },
  { key: 'palestras', label: 'Palestra' },
  { key: 'workshops', label: 'Workshop' },
];

export const ICON_OPTIONS: readonly { key: AgendaIcon; label: string }[] = [
  { key: 'portrait', label: 'Silhueta' },
  { key: 'meal', label: 'Talheres' },
  { key: 'toast', label: 'Copos' },
  { key: 'music', label: 'Música' },
  { key: 'route', label: 'Percurso' },
  { key: 'trophy', label: 'Troféu' },
  { key: 'welcome', label: 'Entrada' },
  { key: 'shower', label: 'Chuveiro' },
  { key: 'discussion', label: 'Conversa' },
  { key: 'talk', label: 'Microfone' },
  { key: 'activity', label: 'Ecrã' },
];

/** O que se escreve no formulário: um texto vazio é «sem valor». */
export interface SessionFields {
  day: AgendaDay['key'];
  /** `HH:MM`. */
  start: string;
  end: string;
  title: string;
  kind: string;
  category: AgendaCategory;
  location: string;
  speaker: string;
  company: string;
  announce: string;
  /** Vazio: o ícone de origem do cartão. */
  icon: AgendaIcon | '';
  paid: boolean;
  hidden: boolean;
}

export interface Session extends SessionFields {
  id: number;
  imageUrl: string | null;
  updatedAt: Date;
}

export interface AgendaList extends ImageLimits {
  /** Pela hora de início. */
  items: Session[];
}

export interface SessionDraft extends SessionFields {
  /** Só quando se envia uma imagem nova. */
  image: File | null;
  /** Tirar a imagem que lá está. */
  removeImage: boolean;
}

const parseSession = (raw: unknown): Session => {
  if (!isObject(raw)) throw new InvalidResponseError('session');
  return {
    id: number(raw.id, 'id'),
    day: oneOf(DAY_OPTIONS, raw.day, 'day'),
    start: text(raw.start, 'start'),
    end: optionalText(raw.end, 'end') ?? '',
    title: text(raw.title, 'title'),
    kind: text(raw.kind, 'kind'),
    category: oneOf(CATEGORY_OPTIONS, raw.category, 'category'),
    location: optionalText(raw.location, 'location') ?? '',
    speaker: optionalText(raw.speaker, 'speaker') ?? '',
    company: optionalText(raw.company, 'company') ?? '',
    announce: optionalText(raw.announce, 'announce') ?? '',
    icon: AGENDA_ICONS.find((key) => key === raw.icon) ?? '',
    paid: boolean(raw.paid, 'paid'),
    hidden: boolean(raw.hidden, 'hidden'),
    imageUrl: optionalText(raw.image_url, 'image_url'),
    updatedAt: date(raw.updated_at, 'updated_at'),
  };
};

export async function listAgenda(): Promise<AgendaList> {
  const raw = await adminApi.get<unknown>('/content/agenda');
  if (!isObject(raw)) throw new InvalidResponseError('agenda');
  return { items: parseList(raw.items, parseSession, 'agenda'), ...parseImageLimits(raw) };
}

const form = ({ image, removeImage, paid, hidden, ...fields }: SessionDraft): FormData => {
  const body = new FormData();
  for (const [name, value] of Object.entries(fields)) if (value) body.append(name, value);
  body.append('paid', String(paid));
  body.append('hidden', String(hidden));
  if (image) body.append('image', image);
  else if (removeImage) body.append('remove_image', 'true');
  return body;
};

export async function addSession(draft: SessionDraft): Promise<void> {
  await adminApi.post('/content/agenda', form(draft));
}

export async function updateSession(id: number, draft: SessionDraft): Promise<void> {
  await adminApi.put(`/content/agenda/${id}`, form(draft));
}

export async function removeSession(id: number): Promise<void> {
  await adminApi.delete(`/content/agenda/${id}`);
}
