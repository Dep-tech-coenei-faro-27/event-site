import { Link } from 'react-router-dom';
import { usePageMeta } from '../utils/usePageMeta';
import PageHero from './PageHero';
import { ADMIN_HOME } from './routes';

export default function AdminNotFound() {
  usePageMeta('Página não encontrada · Painel ENEI 2027', 'Esta página não existe no painel.');
  return (
    <>
      <PageHero title="Esta página não existe no painel.">
        O endereço pode estar errado, ou a área ainda não está disponível.
      </PageHero>
      <div className="card">
        <Link to={ADMIN_HOME} className="btn primary">
          Voltar ao início do painel
        </Link>
      </div>
    </>
  );
}
