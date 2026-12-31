import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigationType } from 'react-router-dom';
import logoEnei from '../assets/ENEI-logo.svg';
import SkipLink, { MAIN_ID } from '../components/SkipLink';
import { useAuth } from '../utils/useAuth';
import { menuAreas } from './areas';
import { DEPARTMENT_LABELS } from './departments';
import { HeroSlotContext } from './heroSlot';
import { ADMIN_HOME } from './routes';
import { LEAVES_PAGE, useKeepScrollOnBack } from './useLeaveGuard';
import ReauthHost from './ui/ReauthHost';
import { useAdmin } from './useAdmin';

/** «Rita Chefe» → «RC»; um só nome → a inicial. */
// Abaixo disto o painel é o do telemóvel (o menu lateral passa a barra deslizante); igual ao `max-width` do CSS.
const MOBILE_QUERY = '(max-width: 900px)';
const ACCOUNT_MENU_ID = 'adm-menu-conta';

const initials = (name: string) => {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? [words[0], words[words.length - 1]] : words.slice(0, 1);
  return letters.map((w) => w[0]?.toUpperCase() ?? '').join('');
};

/**
 * A casca do painel, no desenho do artifact: barra de topo com quem entrou, faixa de título (cada
 * página põe lá o seu `<h1>`, ver `PageHero`), menu lateral (uma barra deslizante no telemóvel) e
 * rodapé. O menu desenha-se a partir das permissões (só as áreas a que a pessoa tem acesso e que já
 * existem). Mantém «Saltar para o conteúdo» e, ao mudar de página, o foco vai para o conteúdo.
 */
export default function AdminLayout() {
  const { profile, can } = useAdmin();
  const { logout } = useAuth();
  const { pathname } = useLocation();
  const main = useRef<HTMLElement>(null);
  const navigationType = useNavigationType();
  const firstRender = useRef(true);
  useKeepScrollOnBack();
  // O sítio da faixa de título: guardado em estado para que as páginas o vejam assim que existe.
  const [heroSlot, setHeroSlot] = useState<HTMLDivElement | null>(null);
  // O menu da conta (só no telemóvel): como o menu do site, um painel que desce da barra de topo.
  const [accountOpen, setAccountOpen] = useState(false);
  const accountButton = useRef<HTMLButtonElement>(null);

  // Muda a página: o menu fecha (o estado ajusta-se na renderização, como na barra do site).
  const [menuPath, setMenuPath] = useState(pathname);
  if (pathname !== menuPath) {
    setMenuPath(pathname);
    setAccountOpen(false);
  }

  // Escape fecha-o e o foco volta ao botão que o abriu; num ecrã grande o menu deixa de existir.
  useEffect(() => {
    if (!accountOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setAccountOpen(false);
      accountButton.current?.focus();
    };
    const mobile = window.matchMedia?.(MOBILE_QUERY);
    const onChange = () => {
      if (mobile && !mobile.matches) setAccountOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    mobile?.addEventListener?.('change', onChange);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      mobile?.removeEventListener?.('change', onChange);
    };
  }, [accountOpen]);

  // Quem usa teclado ou leitor de ecrã não fica no sítio onde estava: o foco acompanha a página,
  // também quando se chega por um redirecionamento (a entrada desaparece e levava o foco consigo).
  // Só no carregamento inicial da página (POP) o foco fica no início, para o «Saltar» ser o 1.º Tab.
  useEffect(() => {
    const initialLoad = firstRender.current && navigationType === 'POP';
    firstRender.current = false;
    if (initialLoad) return;
    main.current?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só quando muda a página, não o tipo
  }, [pathname]);

  // No telemóvel o menu é uma barra que desliza: a área onde se está fica à vista, ao meio. Só mexe
  // na barra (o `scrollIntoView` também arrastava a página).
  const menu = useRef<HTMLElement>(null);
  useEffect(() => {
    const bar = menu.current;
    const current = bar?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!bar || !current) return;
    const offset = current.getBoundingClientRect().left - bar.getBoundingClientRect().left;
    bar.scrollLeft += offset - (bar.clientWidth - current.offsetWidth) / 2;
  }, [pathname, profile]);

  if (!profile) return null;
  const areas = menuAreas(can);
  const roles = profile.departments.map((d) => DEPARTMENT_LABELS[d]).join(' · ');

  return (
    <div className="adm adm-page">
      <SkipLink />

      <header className="adm-navbar">
        <div className="adm-navbar-in">
          <Link to={ADMIN_HOME} className="adm-logo" aria-label="ENEI, início do painel">
            <img src={logoEnei} alt="" />
            <span aria-hidden="true">ENEI</span>
          </Link>
          {/* No computador é só identificação (o menu lateral tem «Voltar ao site» e «Sair»). */}
          <div className="adm-chip-user adm-chip-static" aria-hidden="true">
            <span className="adm-av">{initials(profile.name)}</span>
            <span>
              <strong>{profile.name}</strong>
              <small>{roles}</small>
            </span>
          </div>
          {/* No telemóvel é o botão do menu da conta. */}
          <button
            ref={accountButton}
            type="button"
            className="adm-chip-user adm-chip-button"
            aria-expanded={accountOpen}
            aria-controls={ACCOUNT_MENU_ID}
            aria-label={`Menu da conta de ${profile.name}`}
            onClick={() => setAccountOpen((open) => !open)}
          >
            <span className="adm-av" aria-hidden="true">
              {initials(profile.name)}
            </span>
            <span className="adm-caret" aria-hidden="true" />
          </button>
        </div>
      </header>

      {/* Fora da barra: o `backdrop-filter` dela prenderia o painel (position: fixed) à altura da barra. */}
      {accountOpen && (
        <>
          <div className="adm-acct-scrim" aria-hidden="true" onClick={() => setAccountOpen(false)} />
          <nav id={ACCOUNT_MENU_ID} aria-label="Conta" className="adm-acct-menu">
            <div className="adm-acct-in">
              <p className="adm-acct-who">
                <strong>{profile.name}</strong>
                <small>{roles}</small>
              </p>
              <Link to="/">Voltar ao site</Link>
              <button type="button" {...{ [LEAVES_PAGE]: true }} onClick={() => void logout()}>
                Sair
              </button>
            </div>
          </nav>
        </>
      )}

      <div className="adm-frame">
        {/* Uma região com nome: o título da página não fica fora de nenhum marco de navegação. */}
        <section className="adm-hero" aria-label="Título da página">
          <div className="adm-wrap" ref={setHeroSlot} />
        </section>

        <div className="adm-wrap adm-layout">
          <aside className="adm-sidebar" aria-label="Menu do painel">
            <div className="adm-s-head">
              <span className="adm-s-av" aria-hidden="true">
                {initials(profile.name)}
              </span>
              <div>
                <strong>{profile.name}</strong>
                <p>{roles}</p>
                <span>
                  <i className="adm-dot" aria-hidden="true" /> Sessão do painel ativa
                </span>
              </div>
            </div>

            <nav aria-label="Painel" className="adm-s-nav" ref={menu}>
              <NavLink to={ADMIN_HOME} end>
                Início
              </NavLink>
              {areas.map((area) => (
                <NavLink key={area.id} to={area.path!}>
                  {area.label}
                </NavLink>
              ))}
            </nav>

            <div className="adm-s-foot">
              <Link to="/">Voltar ao site</Link>
              <button type="button" {...{ [LEAVES_PAGE]: true }} onClick={() => void logout()}>
                Sair
              </button>
            </div>
          </aside>

          <main id={MAIN_ID} ref={main} tabIndex={-1} className="adm-content">
            <HeroSlotContext.Provider value={heroSlot}>
              <Outlet />
            </HeroSlotContext.Provider>
          </main>
        </div>

        <div className="adm-wrap adm-footer" role="contentinfo">
          <span>© 2027 ENEI. Painel de administração.</span>
        </div>
      </div>

      <ReauthHost />
    </div>
  );
}
