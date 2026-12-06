import type { ReactNode } from 'react';
import { Link, Outlet } from 'react-router-dom';
import AdminGate from './AdminGate';
import PageHero from './PageHero';
import { ADMIN_HOME } from './routes';
import type { Permission } from './permissions';
import { useAdmin } from './useAdmin';

function Allowed({ permission, children }: { permission: Permission; children?: ReactNode }) {
  const { can } = useAdmin();
  if (can(permission)) return <>{children ?? <Outlet />}</>;
  return (
    <>
      <PageHero title="Sem permissão para esta página">O teu departamento não tem acesso a esta área do painel.</PageHero>
      <section className="card">
        <Link to={ADMIN_HOME} className="btn primary">
          Voltar ao início do painel
        </Link>
      </section>
    </>
  );
}

/**
 * Guarda de rota de uma página do painel. Só decide o que se mostra: o servidor volta a decidir
 * em cada pedido. Tudo o que não é «pronto» trata-se no `AdminGate`; com departamento mas sem esta
 * permissão mostra um aviso dentro do painel.
 */
export default function RequirePermission({ permission, children }: { permission: Permission; children?: ReactNode }) {
  return (
    <AdminGate>
      <Allowed permission={permission}>{children}</Allowed>
    </AdminGate>
  );
}
