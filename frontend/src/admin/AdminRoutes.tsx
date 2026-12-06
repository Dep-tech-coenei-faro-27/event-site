import { Route, Routes } from 'react-router-dom';
import { useAuth } from '../utils/useAuth';
import { AdminProvider } from './AdminContext';
import AccessPage from './access/AccessPage';
import AuditPage from './audit/AuditPage';
import AdminEntry from './AdminEntry';
import AdminGate from './AdminGate';
import AdminHome from './AdminHome';
import AdminLayout from './AdminLayout';
import AdminNoAccess from './AdminNoAccess';
import AdminNotFound from './AdminNotFound';
import RequirePermission from './RequirePermission';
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
            path="estudantes"
            element={
              <RequirePermission permission="students.review">
                <StudentsPage />
              </RequirePermission>
            }
          />
          <Route path="*" element={<AdminNotFound />} />
        </Route>
      </Routes>
    </AdminProvider>
  );
}
