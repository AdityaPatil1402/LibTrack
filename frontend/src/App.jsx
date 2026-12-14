import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './auth/AuthContext.jsx';
<<<<<<< HEAD
import { ProtectedRoute, PublicOnlyRoute, RoleRoute } from './components/Layouts.jsx';
import { useAuth } from './auth/AuthContext.jsx';
=======
import { ProtectedRoute, PublicOnlyRoute } from './components/Layouts.jsx';
>>>>>>> 0d0f83b7c123d68fd51876797d558934ee37b72e
import LoginPage from './pages/LoginPage.jsx';
import SignupPage from './pages/SignupPage.jsx';
import DashboardPage from './pages/DashboardPage.jsx';
import ProfilePage from './pages/ProfilePage.jsx';
import SearchPage from './pages/SearchPage.jsx';
import BookDetailsPage from './pages/BookDetailsPage.jsx';
import IssueBookPage from './pages/IssueBookPage.jsx';
import ComingSoonPage from './pages/ComingSoonPage.jsx';
import MyBooksPage from './pages/MyBooksPage.jsx';
<<<<<<< HEAD
import LibrarianDashboard from './pages/staff/LibrarianDashboard.jsx';
import AdminDashboard from './pages/staff/AdminDashboard.jsx';
import InventoryPage from './pages/staff/InventoryPage.jsx';
import InspectionsPage from './pages/staff/InspectionsPage.jsx';
import CirculationPage from './pages/staff/CirculationPage.jsx';
import QueuesPage from './pages/staff/QueuesPage.jsx';
import ActivityPage from './pages/staff/ActivityPage.jsx';
import UsersPage from './pages/admin/UsersPage.jsx';
import CataloguePage from './pages/admin/CataloguePage.jsx';
import ReportsPage from './pages/admin/ReportsPage.jsx';
import AuditPage from './pages/admin/AuditPage.jsx';
import SettingsPage from './pages/admin/SettingsPage.jsx';

/** One /dashboard URL; the screen depends on the signed-in role. */
function RoleDashboard() {
  const { user } = useAuth();
  if (user.role === 'ADMIN') return <AdminDashboard />;
  if (user.role === 'LIBRARIAN') return <LibrarianDashboard />;
  return <DashboardPage />;
}
=======
>>>>>>> 0d0f83b7c123d68fd51876797d558934ee37b72e

// There is deliberately no public landing page: visitors go straight to sign in.
export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route element={<PublicOnlyRoute />}>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/signup" element={<SignupPage />} />
          </Route>

          <Route element={<ProtectedRoute />}>
<<<<<<< HEAD
            <Route path="/dashboard" element={<RoleDashboard />} />
            <Route path="/profile" element={<ProfilePage />} />

            <Route element={<RoleRoute roles={['STUDENT']} />}>
              <Route path="/search" element={<SearchPage />} />
              <Route path="/books/:id" element={<BookDetailsPage />} />
              <Route path="/issue/:id" element={<IssueBookPage />} />
              <Route path="/my-books" element={<MyBooksPage />} />
              <Route
                path="/reservations"
                element={
                  <ComingSoonPage
                    title="Reservations"
                    phase="Phase 6"
                    description="Your reservations, queue positions and collection holds will appear here."
                  />
                }
              />
              <Route
                path="/reservation-history"
                element={
                  <ComingSoonPage
                    title="Reservation History"
                    phase="Phase 6"
                    description="Past reservations and how each one ended will appear here."
                  />
                }
              />
            </Route>

            <Route element={<RoleRoute roles={['LIBRARIAN', 'ADMIN']} />}>
              <Route path="/staff/inventory" element={<InventoryPage />} />
              <Route path="/staff/circulation" element={<CirculationPage />} />
              <Route path="/staff/reservations" element={<QueuesPage />} />
            </Route>
            <Route element={<RoleRoute roles={['LIBRARIAN']} />}>
              <Route path="/staff/inspections" element={<InspectionsPage />} />
              <Route path="/staff/activity" element={<ActivityPage />} />
            </Route>
            <Route element={<RoleRoute roles={['ADMIN']} />}>
              <Route path="/admin/users" element={<UsersPage />} />
              <Route path="/admin/catalogue" element={<CataloguePage />} />
              <Route path="/admin/reports" element={<ReportsPage />} />
              <Route path="/admin/audit" element={<AuditPage />} />
              <Route path="/admin/settings" element={<SettingsPage />} />
            </Route>
=======
            <Route path="/dashboard" element={<DashboardPage />} />
            <Route path="/search" element={<SearchPage />} />
            <Route path="/books/:id" element={<BookDetailsPage />} />
            <Route path="/issue/:id" element={<IssueBookPage />} />
            <Route path="/my-books" element={<MyBooksPage />} />
            <Route
              path="/reservations"
              element={
                <ComingSoonPage
                  title="Reservations"
                  phase="Phase 6"
                  description="Your reservations, queue positions and collection holds will appear here."
                />
              }
            />
            <Route
              path="/reservation-history"
              element={
                <ComingSoonPage
                  title="Reservation History"
                  phase="Phase 6"
                  description="Past reservations and how each one ended will appear here."
                />
              }
            />
            <Route path="/profile" element={<ProfilePage />} />
>>>>>>> 0d0f83b7c123d68fd51876797d558934ee37b72e
          </Route>

          <Route path="*" element={<Navigate to="/dashboard" replace />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}
