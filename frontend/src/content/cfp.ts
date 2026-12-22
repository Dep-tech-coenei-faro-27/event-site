// Conteúdo da página «Call for Papers» (/call-for-papers). Em inglês, como a submissão no Microsoft CMT.
// O que ainda não está decidido fica vazio aqui e a página diz que será anunciado: não inventar valores.

/** Endereço de submissão no Microsoft CMT. Enquanto for `null`, o botão fica indisponível. */
export const CMT_SUBMISSION_URL: string | null = null;

/**
 * As datas do Call for Papers. A equipa muda-as nas definições do painel (`cfp_*`), sem deploy, e o site
 * lê-as em `GET /api/cfp/dates`. `null`: ainda por decidir, a página diz que será anunciada.
 */
export interface CfpDates {
  opensAt: Date;
  closesAt: Date;
  notificationAt: Date | null;
  cameraReadyAt: Date | null;
  registrationAt: Date | null;
}

/** A resposta da API, ou `null` se não for uma lista de datas completa e válida. */
export function parseCfpDates(body: unknown): CfpDates | null {
  const raw = (body ?? {}) as Record<string, unknown>;
  const read = (value: unknown): Date | null | undefined => {
    if (value === null) return null;
    if (typeof value !== 'string') return undefined;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? undefined : date;
  };
  const opensAt = read(raw.opens_at);
  const closesAt = read(raw.closes_at);
  const notificationAt = read(raw.notification_at);
  const cameraReadyAt = read(raw.camera_ready_at);
  const registrationAt = read(raw.registration_at);
  if (!opensAt || !closesAt) return null;
  if (notificationAt === undefined || cameraReadyAt === undefined || registrationAt === undefined) return null;
  return { opensAt, closesAt, notificationAt, cameraReadyAt, registrationAt };
}

const DATE_FORMAT = new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'Europe/Lisbon' });
const DAY_FORMAT = new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', timeZone: 'Europe/Lisbon' });

/** «January 31, 2027», no dia de Lisboa. */
export const formatCfpDate = (date: Date): string => DATE_FORMAT.format(date);
/** «January 31»: para o meio de uma frase. */
export const formatCfpDay = (date: Date): string => DAY_FORMAT.format(date);

export const CONTACT_EMAIL = 'coenei@aaualg.pt';

export const CMT_ACCOUNT_HELP_URL = 'https://cmt3.research.microsoft.com/docs/help/general/account-creation.html';
export const CMT_AUTHOR_HELP_URL = 'https://cmt3.research.microsoft.com/docs/help/author/author-submission-form.html';

/** Texto exigido pela Microsoft. Não traduzir, encurtar nem reescrever. */
export const CMT_ACKNOWLEDGMENT =
  'The Microsoft CMT service was used for managing the peer-reviewing process for this conference. This service was provided for free by Microsoft and they bore all expenses, including costs for Azure cloud services as well as for software development and support.';

export type CfpPeriod = 'before' | 'open' | 'closed';

export function cfpPeriod(now: Date, dates: CfpDates): CfpPeriod {
  if (now < dates.opensAt) return 'before';
  return now <= dates.closesAt ? 'open' : 'closed';
}

export const TOPICS = [
  'Artificial Intelligence and Machine Learning',
  'Cybersecurity and Information Security',
  'Software Engineering',
  'Data Science and Big Data',
  'Computer Networks and Distributed Systems',
  'Human-Computer Interaction',
  'Emerging Technologies',
  'Other relevant areas of Computer Science and Information Technology',
];

export const REQUIREMENTS = [
  'Present original scientific work in Computer Science or related areas',
  'Be written in English, in clear academic language',
  'Be anonymized: no names, affiliations, revealing acknowledgements or other identifying details',
  'Follow the official formatting guidelines and template, where applicable',
  'Comply with the conference’s originality and publication policies',
  'Be submitted through Microsoft CMT',
];

export const TO_BE_ANNOUNCED = [
  'Document format and maximum paper length',
  'Accepted file formats (before submissions open)',
  'Paper template',
  'Rules on previously published and simultaneous submissions',
  'Detailed anonymization instructions',
];

/** Modelos e guias oficiais. Só aparece botão para os ficheiros que existirem (em `public/`). */
export const TEMPLATES: { label: string; href: string }[] = [];

/** Os grupos da comissão, pela ordem em que aparecem. A lista mantém-se no painel (`GET /api/cfp/committee`). */
export const COMMITTEE_SECTIONS = [
  { key: 'organizing', title: 'Organizing Committee' },
  { key: 'program', title: 'Program Committee' },
] as const;

export type CommitteeSection = (typeof COMMITTEE_SECTIONS)[number]['key'];

export interface CommitteeMember {
  name: string;
  affiliation: string;
  role: string | null;
  section: CommitteeSection;
}

/** A resposta da API (já vem por ordem), ou `null` se não for uma lista de pessoas completa. */
export function parseCommittee(body: unknown): CommitteeMember[] | null {
  if (!Array.isArray(body)) return null;
  const members: CommitteeMember[] = [];
  for (const item of body) {
    const raw = (item ?? {}) as Record<string, unknown>;
    const { name, affiliation, role, section } = raw;
    if (typeof name !== 'string' || typeof affiliation !== 'string') return null;
    if (role !== null && typeof role !== 'string') return null;
    if (!COMMITTEE_SECTIONS.some((group) => group.key === section)) return null;
    members.push({ name, affiliation, role, section: section as CommitteeSection });
  }
  return members;
}

export const REVIEW_STEPS = [
  { title: 'Prepare', text: 'Authors prepare their scientific papers according to the submission requirements.' },
  { title: 'Submit', text: 'Authors submit their manuscripts through the Microsoft CMT platform.' },
  { title: 'Assignment', text: 'Submissions are assigned to reviewers for evaluation under double-blind review.' },
  { title: 'Review', text: 'Reviewers assess the papers based on the conference’s evaluation criteria.' },
  { title: 'Decision', text: 'Authors are notified of the acceptance or rejection decision.' },
  { title: 'Final version', text: 'Accepted papers follow the final instructions provided by the organizing committee.' },
];

/** O último instante da conferência: depois disto nenhuma data fica em destaque. */
const CONFERENCE_END = new Date('2027-04-04T23:59:59+01:00');

export interface ImportantDate {
  label: string;
  /** O que se escreve; `null`: ainda não há data para mostrar. */
  date: string | null;
  /** A data em destaque: a abertura antes de abrir, o prazo com as submissões abertas e, depois, a
   * primeira das seguintes que ainda não passou (uma por anunciar não passou). */
  current: boolean;
}

/** `dates: null`: as datas não chegaram da API, e nenhuma fica em destaque. */
export function importantDates(dates: CfpDates | null, now: Date): ImportantDate[] {
  const rows = [
    { label: 'Call for Papers Opens', at: dates?.opensAt ?? null },
    { label: 'Paper Submission Deadline', at: dates?.closesAt ?? null },
    { label: 'Acceptance Notification', at: dates?.notificationAt ?? null },
    { label: 'Camera-Ready Submission Deadline', at: dates?.cameraReadyAt ?? null },
    { label: 'Author Registration Deadline', at: dates?.registrationAt ?? null },
    { label: 'Conference Dates', at: CONFERENCE_END, text: 'April 1–4, 2027' },
  ];
  let current = -1;
  if (dates) {
    const period = cfpPeriod(now, dates);
    if (period === 'before') current = 0;
    else if (period === 'open') current = 1;
    else current = rows.findIndex((row, index) => index > 1 && (!row.at || row.at >= now));
  }
  return rows.map((row, index) => ({
    label: row.label,
    date: row.text ?? (row.at ? formatCfpDate(row.at) : null),
    current: index === current,
  }));
}

export const cfpFaq = (dates: CfpDates | null) => [
  {
    question: 'Who can submit a paper?',
    answer:
      'ENEI 2027 welcomes scientific paper submissions from anyone interested in Computer Science and related fields, regardless of academic or professional background.',
  },
  {
    question: 'When can I submit my paper?',
    answer: `${
      dates
        ? `Paper submissions will officially open on ${formatCfpDate(dates.opensAt)}, and close on ${formatCfpDate(dates.closesAt)}.`
        : 'The submission dates will be confirmed on this page.'
    } All submissions must be completed before the official deadline through Microsoft CMT.`,
  },
  { question: 'In which language should papers be written?', answer: 'All submitted papers must be written in English.' },
  {
    question: 'How will submitted papers be evaluated?',
    answer:
      'All submissions will undergo a double-blind peer-review process. Both authors and reviewers will remain anonymous throughout the evaluation process.',
  },
  {
    question: 'Where should I submit my paper?',
    answer:
      'All papers must be submitted through the official ENEI 2027 Microsoft CMT submission page. Please use the “Submit Your Paper” button available on this page.',
  },
  {
    question: 'Can I submit more than one paper?',
    answer: 'Information regarding multiple submissions will be provided in the official submission guidelines.',
  },
  {
    question: 'Can I submit a previously published paper?',
    answer:
      'Please refer to the conference’s originality and publication policies for information regarding previously published work and simultaneous submissions.',
  },
  {
    question: 'What happens after I submit my paper?',
    answer:
      'After submission, your paper will enter the conference’s double-blind peer-review process. Authors will be notified of the evaluation results according to the Important Dates published on this page.',
  },
  {
    question: 'Will accepted papers be published or presented at the conference?',
    answer:
      'Information regarding publication arrangements and presentation requirements will be announced by the organizing committee.',
  },
  {
    question: 'What should I do if I experience problems with Microsoft CMT?',
    answer:
      'If you encounter technical difficulties while submitting your paper, please contact the ENEI 2027 organizing committee using the contact information provided below.',
  },
];
