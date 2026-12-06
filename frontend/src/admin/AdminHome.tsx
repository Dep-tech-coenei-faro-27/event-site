import { Link } from 'react-router-dom';
import { usePageMeta } from '../utils/usePageMeta';
import { availableAreas } from './areas';
import { DEPARTMENT_LABELS } from './departments';
import PageHero from './PageHero';
import { useAdmin } from './useAdmin';

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

/** O início: saudação e as áreas a que o departamento tem acesso. */
export default function AdminHome() {
  usePageMeta('Início · Painel ENEI 2027', 'Painel de administração do ENEI 2027.');
  const { profile, can } = useAdmin();
  if (!profile) return null;
  const areas = availableAreas(can);

  return (
    <>
      <PageHero title={`Olá, ${firstName(profile.name)}.`}>
        Entraste como {profile.departments.map((d) => DEPARTMENT_LABELS[d]).join(' e ')}. Estas são as áreas a que tens
        acesso; vão ficando disponíveis por fases.
      </PageHero>

      <ul className="adm-areas">
        {areas.map((area) => (
          <li key={area.id} className="card">
            <h2>{area.label}</h2>
            <p className="adm-area-text">{area.description}</p>
            {area.path ? (
              <Link to={area.path} className="btn sm">
                Abrir {area.label}
              </Link>
            ) : (
              <span className="badge">Em breve</span>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}
