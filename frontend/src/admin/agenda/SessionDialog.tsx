import { useRef, useState } from 'react';
import { imageProblem, type ImageLimits } from '../content';
import ContentDialog from '../ui/ContentDialog';
import ImageField from '../ui/ImageField';
import SelectMenu from '../ui/SelectMenu';
import TextField from '../ui/TextField';
import { useFormProblem } from '../useFormProblem';
import {
  CATEGORY_OPTIONS,
  DAY_OPTIONS,
  DETAIL_MAX_LENGTH,
  KIND_MAX_LENGTH,
  TITLE_MAX_LENGTH,
  type Session,
  type SessionDraft,
  type SessionFields,
} from './agendaApi';

const EMPTY: SessionFields = {
  day: DAY_OPTIONS[0].key,
  start: '',
  end: '',
  title: '',
  kind: '',
  category: 'encontro',
  location: '',
  speaker: '',
  company: '',
  announce: '',
  paid: false,
  hidden: false,
};

const CLOCK = /^([01]?\d|2[0-3]):[0-5]\d$/;

function fieldsProblem({ title, start, end, kind }: SessionFields): string | null {
  if (!title.trim()) return 'Escreve o título.';
  if (!CLOCK.test(start.trim())) return 'Escreve a hora de início como 14:30.';
  if (end.trim() && !CLOCK.test(end.trim())) return 'Escreve a hora de fim como 14:30.';
  if (!kind.trim()) return 'Escreve o tipo.';
  return null;
}

interface SessionDialogProps {
  /** `null`: uma atividade nova. */
  session: Session | null;
  limits: ImageLimits;
  busy: boolean;
  /** O que o servidor recusou. */
  error: string | null;
  onSave: (draft: SessionDraft) => void;
  onEdit: () => void;
  onCancel: () => void;
}

/** Uma atividade, com o que o cartão da Agenda mostra. */
export default function SessionDialog({ session, limits, busy, error, onSave, onEdit, onCancel }: SessionDialogProps) {
  const [fields, setFields] = useState<SessionFields>(session ?? EMPTY);
  const [image, setImage] = useState<File | null>(null);
  const [removeImage, setRemoveImage] = useState(false);
  const { problem, setProblem, edited } = useFormProblem(onEdit);
  const titleField = useRef<HTMLInputElement>(null);

  // Só as palestras e os workshops têm orador no cartão; a imagem é então o retrato.
  const speaks = fields.category !== 'encontro';
  const portrait = speaks && fields.speaker.trim() !== '';

  const set =
    <K extends keyof SessionFields>(name: K) =>
    (value: SessionFields[K]) => {
      setFields((current) => ({ ...current, [name]: value }));
      edited();
    };

  const submit = () => {
    const refused = fieldsProblem(fields) ?? (image && imageProblem(image, 'A imagem', limits));
    if (refused) return setProblem(refused);
    const { day, start, end, title, kind, category, location, speaker, company, announce, paid, hidden } = fields;
    onSave({
      day,
      start: start.trim(),
      end: end.trim(),
      title: title.trim(),
      kind: kind.trim(),
      category,
      location: location.trim(),
      speaker: speaks ? speaker.trim() : '',
      company: portrait ? company.trim() : '',
      announce: speaks ? announce.trim() : '',
      paid,
      hidden,
      image,
      removeImage,
    });
  };

  return (
    <ContentDialog
      title={session ? 'Alterar atividade' : 'Adicionar atividade'}
      busy={busy}
      error={problem ?? error}
      initialFocus={titleField}
      onSubmit={submit}
      onCancel={onCancel}
    >
      <TextField label="Título" value={fields.title} maxLength={TITLE_MAX_LENGTH} inputRef={titleField} onChange={set('title')} />
      <SelectMenu label="Dia" value={fields.day} options={DAY_OPTIONS} onChange={set('day')} />
      <div className="grid grid-cols-2 gap-3">
        <TextField label="Início" value={fields.start} maxLength={5} placeholder="14:30" onChange={set('start')} />
        <TextField label="Fim (opcional)" value={fields.end} maxLength={5} placeholder="15:30" onChange={set('end')} />
      </div>
      <TextField label="Tipo" value={fields.kind} maxLength={KIND_MAX_LENGTH} placeholder="Palestra, Refeição, Noite…" onChange={set('kind')} />
      <SelectMenu label="Cartão" value={fields.category} options={CATEGORY_OPTIONS} onChange={set('category')} />
      <TextField label="Local (opcional)" value={fields.location} maxLength={DETAIL_MAX_LENGTH} onChange={set('location')} />
      {speaks && <TextField label="Orador (opcional)" value={fields.speaker} maxLength={DETAIL_MAX_LENGTH} onChange={set('speaker')} />}
      {portrait && <TextField label="Organização (opcional)" value={fields.company} maxLength={DETAIL_MAX_LENGTH} onChange={set('company')} />}
      {speaks && !portrait && (
        <TextField
          label="Texto enquanto não há orador (opcional)"
          value={fields.announce}
          maxLength={DETAIL_MAX_LENGTH}
          onChange={set('announce')}
        />
      )}
      <ImageField
        label={`${portrait ? 'Fotografia do orador' : 'Imagem da atividade'}${session?.imageUrl ? ' nova' : ''} (opcional)`}
        hint={`Só WebP, até ${Math.floor(limits.maxBytes / 1024)} KB e ${limits.maxSide} píxeis de lado.`}
        onChange={(file) => {
          setImage(file);
          edited();
        }}
      />
      {session?.imageUrl && !image && (
        <label className="adm-check">
          <input
            type="checkbox"
            checked={removeImage}
            onChange={(event) => {
              setRemoveImage(event.target.checked);
              edited();
            }}
          />
          Tirar a imagem atual
        </label>
      )}
      <label className="adm-check">
        <input type="checkbox" checked={fields.paid} onChange={(event) => set('paid')(event.target.checked)} />
        Atividade paga à parte
      </label>
      <label className="adm-check">
        <input type="checkbox" checked={fields.hidden} onChange={(event) => set('hidden')(event.target.checked)} />
        Esconder do site
      </label>
    </ContentDialog>
  );
}
