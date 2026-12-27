import { useEffect } from 'react';
import { Route, Routes } from 'react-router-dom';
import { useAuth } from '../utils/useAuth';
import { AdminProvider } from './AdminContext';
import AccessPage from './access/AccessPage';
import AuditPage from './audit/AuditPage';
import AgendaPage from './agenda/AgendaPage';
import MealsPage from './meals/MealsPage';
import LogisticsPage from './shirts/LogisticsPage';
import CfpPage from './cfp/CfpPage';
import AdminEntry from './AdminEntry';
import AdminGate from './AdminGate';
import AdminHome from './AdminHome';
import AdminLayout from './AdminLayout';
import AdminNoAccess from './AdminNoAccess';
import AdminNotFound from './AdminNotFound';
import FilesPage from './files/FilesPage';
import PartnersPage from './partners/PartnersPage';
import TeamPage from './team/TeamPage';
import RequirePermission from './RequirePermission';
import PaymentPage from './payments/PaymentPage';
import PaymentsPage from './payments/PaymentsPage';
import ReconcilePage from './payments/ReconcilePage';
import PeoplePage from './people/PeoplePage';
import { forgetScrolls } from './backLink';
import { clearView as clearPaymentsView } from './payments/paymentsView';
import { clearView } from './people/peopleView';
import PersonPage from './people/PersonPage';
import StudentsPage from './students/StudentsPage';
import { useNoIndex } from './useNoIndex';
import './admin.css';

/**
 * Tudo o que está sob `/admin`. Carrega sob pedido (`React.lazy` em App.tsx): quem visita o site
 * público não descarrega nem uma linha do painel. As áreas novas entram dentro da casca
 * (`AdminLayout`), atrás do `AdminGate`.
 */
export default function AdminRoutes() {
  const { user } = useAuth();
  useNoIndex();
  // Sair do painel esquece as listas (Pessoas, Pagamentos) e as posições que estavam guardadas para o «Voltar».
  useEffect(
    () => () => {
      clearView();
      clearPaymentsView();
      forgetScrolls();
    },
    [],
  );

  // `key` = a conta: outra pessoa a entrar no mesmo separador nunca vê o estado da anterior.
  return (
    <AdminProvider key={user ? String(user.id) : 'anonymous'}>
      <Routes>
        <Route path="entrar" element={<AdminEntry />} />
        <Route path="sem-permissao" element={<AdminNoAccess />} />
        <Route
          element={
            <AdminGate>
              <AdminLayout />
            </AdminGate>
          }
        >
          <Route index element={<AdminHome />} />
          <Route
            path="acessos"
            element={
              <RequirePermission permission="access.manage">
                <AccessPage />
              </RequirePermission>
            }
          />
          <Route
            path="registo"
            element={
              <RequirePermission permission="audit.read">
                <AuditPage />
              </RequirePermission>
            }
          />
          <Route
            path="pessoas"
            element={
              <RequirePermission permission="people.search">
                <PeoplePage />
              </RequirePermission>
            }
          />
          <Route
            path="pessoas/:id"
            element={
              <RequirePermission permission="people.search">
                <PersonPage />
              </RequirePermission>
            }
          />
          <Route
            path="pagamentos"
            element={
              <RequirePermission permission="payments.read">
                <PaymentsPage />
              </RequirePermission>
            }
          />
          <Route
            path="pagamentos/conferencia"
            element={
              <RequirePermission permission="payments.reconcile">
                <ReconcilePage />
              </RequirePermission>
            }
          />
          <Route
            path="pagamentos/:reference"
            element={
              <RequirePermission permission="payments.read">
                <PaymentPage />
              </RequirePermission>
            }
          />
          <Route
            path="estudantes"
            element={
              <RequirePermission permission="students.review">
                <StudentsPage />
              </RequirePermission>
            }
          />
          {/* A pasta aberta vai no endereço (`/admin/ficheiros/documentos`): o «Voltar» do browser e os links funcionam. */}
          {['ficheiros', 'ficheiros/:folder'].map((path) => (
            <Route
              key={path}
              path={path}
              element={
                <RequirePermission permission="content.files">
                  <FilesPage />
                </RequirePermission>
              }
            />
          ))}
          <Route
            path="call-for-papers"
            element={
              <RequirePermission permission="content.cfp">
                <CfpPage />
              </RequirePermission>
            }
          />
          <Route
            path="logistica"
            element={
              <RequirePermission permission="shirts.read">
                <LogisticsPage />
              </RequirePermission>
            }
          />
          <Route
            path="refeicoes"
            element={
              <RequirePermission permission="meals.read">
                <MealsPage />
              </RequirePermission>
            }
          />
          <Route
            path="agenda"
            element={
              <RequirePermission permission="content.agenda">
                <AgendaPage />
              </RequirePermission>
            }
          />
          <Route
            path="equipa"
            element={
              <RequirePermission permission="content.site">
                <TeamPage />
              </RequirePermission>
            }
          />
          <Route
            path="parceiros"
            element={
              <RequirePermission permission="content.partners">
                <PartnersPage />
              </RequirePermission>
            }
          />
          <Route path="*" element={<AdminNotFound />} />
        </Route>
      </Routes>
    </AdminProvider>
  );
}
