import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import FaqItem from '../components/informacao-ajuda/FaqItem';
import {
  CMT_ACCOUNT_HELP_URL,
  CMT_ACKNOWLEDGMENT,
  CMT_AUTHOR_HELP_URL,
  CMT_SUBMISSION_URL,
  COMMITTEE_SECTIONS,
  CONTACT_EMAIL,
  REQUIREMENTS,
  REVIEW_STEPS,
  TEMPLATES,
  TO_BE_ANNOUNCED,
  TOPICS,
  cfpFaq,
  cfpPeriod,
  formatCfpDate,
  formatCfpDay,
  importantDates,
  type CfpDates,
  type CfpPeriod,
} from '../content/cfp';
import { useBodyPage } from '../utils/useBodyPage';
import { useCfpCommittee, useCfpDates } from '../utils/useCfp';
import { usePageMeta } from '../utils/usePageMeta';
import '../cfp.css';

const TABS = [
  { key: 'topics', label: 'Topics' },
  { key: 'requirements', label: 'Requirements' },
  { key: 'how-to-submit', label: 'How to submit' },
  { key: 'review', label: 'Review' },
  { key: 'dates', label: 'Important dates' },
  { key: 'committee', label: 'Committee' },
  { key: 'faq', label: 'FAQ' },
] as const;

type TabKey = (typeof TABS)[number]['key'];

const tabFromQuery = (value: string | null): TabKey => TABS.find((tab) => tab.key === value)?.key ?? 'topics';

/** A página só se abre por ligação direta: não deve aparecer em pesquisas (o nginx manda o mesmo cabeçalho). */
function useNoIndex() {
  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow';
    document.head.appendChild(meta);
    return () => meta.remove();
  }, []);
}

/** Guarda o lugar de um texto que ainda não chegou, para a página não saltar. */
const BLANK = '\u00a0';

function statusText(dates: CfpDates, period: CfpPeriod, url: string | null): string {
  if (period === 'before') return `Submissions are not yet open. They open on ${formatCfpDate(dates.opensAt)}.`;
  if (period === 'closed') return 'Submissions are closed.';
  return url ? 'Submissions are open.' : 'The CMT submission link will be coming shortly.';
}

/** O botão que leva ao Microsoft CMT: só é ligação com as submissões abertas e o endereço conhecido. */
function SubmitButton({ period, url, children }: { period: CfpPeriod | null; url: string | null; children: ReactNode }) {
  if (period === 'open' && url) {
    return (
      <a className="btn btn--primary" href={url} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    );
  }
  return (
    <button type="button" className="btn btn--primary" disabled>
      {children}
    </button>
  );
}

function Heading({ eyebrow, title, lead }: { eyebrow: string; title: string; lead?: string }) {
  return (
    <div className="cfp-heading">
      <p className="eyebrow">&lt;{eyebrow} /&gt;</p>
      <h2>{title}</h2>
      {lead && <p className="cfp-muted">{lead}</p>}
    </div>
  );
}

interface CallForPapersProps {
  now?: Date;
  submissionUrl?: string | null;
}

export default function CallForPapers({ now, submissionUrl = CMT_SUBMISSION_URL }: CallForPapersProps) {
  useBodyPage('call-for-papers');
  usePageMeta('Call for Papers · ENEI 2027', 'Submit your original research in Computer Science to ENEI 2027, in Faro.');
  useNoIndex();

  const [openedAt] = useState(() => new Date());
  const at = now ?? openedAt;
  const { status: datesStatus, data: dates } = useCfpDates();
  const committee = useCfpCommittee();
  const period = dates && cfpPeriod(at, dates);
  const unknown = datesStatus === 'failed' ? 'To be confirmed' : BLANK;
  const status =
    dates && period
      ? statusText(dates, period, submissionUrl)
      : datesStatus === 'failed'
        ? 'The submission dates are to be confirmed. Please check back soon.'
        : BLANK;
  const opening = dates ? formatCfpDate(dates.opensAt) : unknown;
  const deadline = dates ? formatCfpDate(dates.closesAt) : unknown;

  // Sem escolha da pessoa, mostra o cartão da fase em que estamos (que muda quando as datas chegam).
  const [picked, setCard] = useState<'open' | 'deadline' | null>(null);
  const card = picked ?? (period === 'before' || period === null ? 'open' : 'deadline');

  const [params, setParams] = useSearchParams();
  const tab = tabFromQuery(params.get('tab'));
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const tabsRef = useRef<HTMLDivElement>(null);

  const selectTab = (key: TabKey) => setParams({ tab: key }, { replace: true, preventScrollReset: true });

  // Das ligações fora da barra das abas: escolhe a aba e desce até ela.
  const openTab = (key: TabKey) => {
    selectTab(key);
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    tabsRef.current?.scrollIntoView?.({ block: 'start', behavior: reduced ? 'auto' : 'smooth' });
  };

  const onTabKey = (event: KeyboardEvent, index: number) => {
    const target = {
      ArrowRight: (index + 1) % TABS.length,
      ArrowLeft: (index - 1 + TABS.length) % TABS.length,
      Home: 0,
      End: TABS.length - 1,
    }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    selectTab(TABS[target].key);
    tabRefs.current[TABS[target].key]?.focus();
  };

  return (
    <>
      <header className="page-hero" lang="en">
        <div className="container cfp-narrow">
          <div className="cfp-intro">
            <p className="eyebrow">&lt;ENEI 2027 · Faro, Portugal · April 1–4 /&gt;</p>
            <h1>Call for Papers</h1>
            <p className="lead">
              Share your original research in Computer Science. Open to students, researchers, professionals and everyone
              curious about the field.
            </p>
          </div>

          <div className="cfp-cards" role="group" aria-label="Paper submission period">
            <button type="button" className="cfp-card" aria-pressed={card === 'open'} onClick={() => setCard('open')}>
              <small>{period === 'closed' ? 'Submissions opened' : 'Submissions open'}</small>
              <strong>{opening}</strong>
            </button>
            <button
              type="button"
              className="cfp-card cfp-card--deadline"
              aria-pressed={card === 'deadline'}
              onClick={() => setCard('deadline')}
            >
              <small>Submission deadline</small>
              <strong>{deadline}</strong>
            </button>
          </div>
          <div className="cfp-card-text">
            {dates && period === 'closed' ? (
              <p>
                {card === 'open'
                  ? `Submissions ran from ${formatCfpDate(dates.opensAt)} to ${formatCfpDate(dates.closesAt)} and are now closed. If you submitted a paper, you can follow it in Microsoft CMT.`
                  : 'Submissions are closed. Manuscripts are assigned to reviewers and evaluated under double-blind review, and authors are notified of the decision. Publication and presentation details will be announced.'}{' '}
                <button type="button" className="cfp-link" onClick={() => openTab('review')}>
                  See the review process
                </button>
              </p>
            ) : card === 'open' ? (
              <p>
                We are looking for original research in Computer Science and related areas, written in English and
                anonymized. {dates ? `From ${formatCfpDay(dates.opensAt)}` : 'Once submissions open'}, create a Microsoft
                CMT account and upload your paper there.{' '}
                <button type="button" className="cfp-link" onClick={() => openTab('how-to-submit')}>
                  See how to submit
                </button>
              </p>
            ) : (
              <p>
                Submit before the deadline. Your manuscript is then assigned to reviewers and evaluated under
                double-blind review, and you are notified of the decision. Publication and presentation details, and the
                exact closing time, will be announced.{' '}
                <button type="button" className="cfp-link" onClick={() => openTab('review')}>
                  See the review process
                </button>
              </p>
            )}
          </div>

          <div className="cfp-submit">
            <p>{status}</p>
            <SubmitButton period={period} url={submissionUrl}>
              Submit Your Paper
            </SubmitButton>
          </div>
        </div>
      </header>

      <section className="section" lang="en" aria-label="Call for Papers details">
        <div className="container cfp-narrow">
          <div ref={tabsRef} className="cfp-tabs" role="tablist" aria-label="Call for Papers sections">
            {TABS.map((item, index) => (
              <button
                key={item.key}
                ref={(element) => {
                  tabRefs.current[item.key] = element;
                }}
                type="button"
                role="tab"
                id={`cfp-tab-${item.key}`}
                className="cfp-tab"
                aria-selected={item.key === tab}
                aria-controls="cfp-panel"
                tabIndex={item.key === tab ? 0 : -1}
                onClick={() => selectTab(item.key)}
                onKeyDown={(event) => onTabKey(event, index)}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="cfp-panel" id="cfp-panel" role="tabpanel" aria-labelledby={`cfp-tab-${tab}`}>
            {tab === 'topics' && (
              <>
                <Heading
                  eyebrow="TOPICS"
                  title="Topics of Interest"
                  lead="ENEI 2027 welcomes original scientific contributions covering a broad range of topics related to Computer Science, Information Technology, and technological innovation. Topics of interest include, but are not limited to:"
                />
                <ul className="cfp-topics">
                  {TOPICS.map((topic) => (
                    <li key={topic}>{topic}</li>
                  ))}
                </ul>
              </>
            )}

            {tab === 'requirements' && (
              <>
                <Heading
                  eyebrow="AUTHORS"
                  title="Submission Requirements"
                  lead="All papers must be written in English and will undergo a double-blind peer-review process: authors and reviewers remain anonymous."
                />
                <div className="cfp-columns">
                  <div>
                    <h3>Your paper must</h3>
                    <ul className="cfp-check">
                      {REQUIREMENTS.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                    <p className="cfp-muted">Anyone can submit, regardless of academic status or professional background.</p>
                  </div>
                  <div>
                    <h3>Still to be announced</h3>
                    <ul className="cfp-pending">
                      {TO_BE_ANNOUNCED.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>
                </div>
                <div className="cfp-block">
                  <h3>Paper Templates and Guidelines</h3>
                  {TEMPLATES.length === 0 ? (
                    <p className="cfp-muted">The official templates and submission guidelines will be published here.</p>
                  ) : (
                    <div className="actions">
                      {TEMPLATES.map((file) => (
                        <a key={file.href} className="btn btn--secondary" href={file.href} download>
                          {file.label}
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}

            {tab === 'how-to-submit' && (
              <>
                <Heading eyebrow="SUBMIT" title="How to Submit" lead="Papers are submitted exclusively through Microsoft CMT, in three steps." />
                <ol className="cfp-steps">
                  <li>
                    <h3>Create your account</h3>
                    <p className="cfp-muted">You need a Microsoft CMT account before you can submit.</p>
                    <a href={CMT_ACCOUNT_HELP_URL} target="_blank" rel="noopener noreferrer">
                      How to create it
                    </a>
                  </li>
                  <li>
                    <h3>Prepare your paper</h3>
                    <p className="cfp-muted">In English, anonymized and following the submission requirements.</p>
                    <button type="button" className="cfp-link" onClick={() => openTab('requirements')}>
                      Check the requirements
                    </button>
                  </li>
                  <li>
                    <h3>Upload it in CMT</h3>
                    <p className="cfp-muted">Upload your manuscript before {dates ? deadline : 'the deadline'}.</p>
                    <a href={CMT_AUTHOR_HELP_URL} target="_blank" rel="noopener noreferrer">
                      How to submit as an author
                    </a>
                  </li>
                </ol>

                <div className="cfp-ready">
                  <div className="cfp-ready__list">
                    <h3>Before you submit</h3>
                    <ul>
                      {[
                        'My paper is original and written in English',
                        'I removed names, affiliations and revealing acknowledgements',
                        'I followed the official formatting guidelines',
                        'I have my Microsoft CMT account',
                      ].map((label) => (
                        <li key={label}>{label}</li>
                      ))}
                    </ul>
                  </div>
                  <div className="cfp-ready__action">
                    <p className="eyebrow">Deadline</p>
                    <p className="cfp-ready__date">{deadline}</p>
                    <SubmitButton period={period} url={submissionUrl}>
                      Open Microsoft CMT
                    </SubmitButton>
                    <p className="cfp-status">{status}</p>
                    <p className="cfp-muted">Files are uploaded directly to Microsoft CMT, not to this website.</p>
                  </div>
                </div>
              </>
            )}

            {tab === 'review' && (
              <>
                <Heading
                  eyebrow="REVIEW"
                  title="Submission and Review Process"
                  lead="Every paper goes through double-blind peer review: authors and reviewers stay anonymous."
                />
                <ol className="cfp-timeline">
                  {REVIEW_STEPS.map((step) => (
                    <li key={step.title}>
                      <h3>{step.title}</h3>
                      <p className="cfp-muted">{step.text}</p>
                    </li>
                  ))}
                </ol>
                <div className="cfp-block">
                  <h3>What reviewers look at</h3>
                  <p className="cfp-muted">Scientific quality · Originality · Relevance to the conference · Clarity · Contribution to the field</p>
                </div>
                <div className="cfp-block">
                  <h3>Publication and Presentation</h3>
                  <p className="cfp-muted">
                    Information regarding the publication of accepted papers, conference proceedings, and presentation
                    requirements will be announced by the organizing committee.
                  </p>
                </div>
              </>
            )}

            {tab === 'dates' && (
              <>
                <Heading eyebrow="DATES" title="Important Dates" />
                <dl className="cfp-dates">
                  {importantDates(dates, at).map((item) => (
                    <div key={item.label} className="cfp-date" aria-current={item.current ? 'step' : undefined}>
                      <dt>
                        {item.label}
                        {item.current && <span>{period === 'open' ? 'Open now' : 'Up next'}</span>}
                      </dt>
                      <dd className={item.date ? undefined : 'cfp-date__pending'}>
                        {item.date ?? (dates ? 'To be announced' : unknown)}
                      </dd>
                    </div>
                  ))}
                </dl>
                <p className="cfp-place">ENEI 2027 – April 1–4, 2027 – Faro, Portugal.</p>
              </>
            )}

            {tab === 'committee' && (
              <>
                <Heading eyebrow="COMMITTEE" title="Committee" />
                {committee.status === 'failed' && (
                  <p className="cfp-muted">The committee list could not be loaded. Please try again later.</p>
                )}
                {committee.data?.length === 0 && (
                  <p className="cfp-muted">The members of the Program Committee will be announced by the organizing committee.</p>
                )}
                {COMMITTEE_SECTIONS.map((group) => {
                  const members = committee.data?.filter((member) => member.section === group.key) ?? [];
                  if (members.length === 0) return null;
                  return (
                    <div key={group.key} className="cfp-group">
                      <h3 id={`cfp-group-${group.key}`}>{group.title}</h3>
                      {/* Os `role` repõem a semântica de tabela, que alguns navegadores perdem no telemóvel (`display`). */}
                      <table className="cfp-people" role="table" aria-labelledby={`cfp-group-${group.key}`}>
                        <thead role="rowgroup">
                          <tr role="row">
                            <th role="columnheader" scope="col">Name</th>
                            <th role="columnheader" scope="col">Affiliation</th>
                            <th role="columnheader" scope="col">Role</th>
                          </tr>
                        </thead>
                        <tbody role="rowgroup">
                          {members.map((member) => (
                            <tr key={member.name} role="row">
                              <th role="rowheader" scope="row">{member.name}</th>
                              <td role="cell" className="cfp-muted">{member.affiliation}</td>
                              <td role="cell" className="cfp-people__role">{member.role}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  );
                })}
              </>
            )}

            {tab === 'faq' && (
              <>
                <Heading eyebrow="FAQ" title="Frequently Asked Questions" />
                {cfpFaq(dates).map((item, index) => (
                  <FaqItem key={item.question} question={item.question} answer={item.answer} category="cfp" defaultOpen={index === 0} />
                ))}
              </>
            )}
          </div>
        </div>
      </section>

      <section className="section cfp-closing" lang="en" aria-labelledby="cfp-contact-title">
        <div className="container">
          <div className="cta">
            <h2 id="cfp-contact-title">Questions about your paper?</h2>
            <p>
              For questions regarding paper submissions, formatting requirements, or the review process, contact the ENEI
              2027 organizing committee.
            </p>
            <div className="actions">
              <a className="btn btn--dark" href={`mailto:${CONTACT_EMAIL}`}>
                Contact us
              </a>
              <button type="button" className="btn btn--secondary" onClick={() => openTab('faq')}>
                Read the FAQ
              </button>
            </div>
          </div>
          <p className="cfp-acknowledgment">{CMT_ACKNOWLEDGMENT}</p>
        </div>
      </section>
    </>
  );
}
