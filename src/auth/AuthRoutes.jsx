import { lazy, Suspense } from 'react';
import { Link, Navigate, Outlet, useLocation } from 'react-router-dom';
import { AuthCard } from './AuthForm';
import { useAuth } from './useAuth';

const AdminApiAccessCheck = import.meta.env.DEV ? lazy(() => import('./AdminApiAccessCheck')) : null;

function SessionLoading() {
  return (
    <AuthCard title="SafeRoad account">
      <p role="status">Checking your session…</p>
    </AuthCard>
  );
}

export function RequireAuth() {
  const { user, loading } = useAuth();
  const { pathname, search, hash } = useLocation();

  if (loading) return <SessionLoading />;
  if (!user) {
    return <Navigate to="/login" replace state={{ from: pathname + search + hash }} />;
  }

  return <Outlet />;
}

export function RequireAdmin() {
  const { user } = useAuth();

  if (user.isAdmin) return <Outlet />;

  return (
    <AuthCard title="Access denied" description="This page is available to SafeRoad administrators.">
      {AdminApiAccessCheck && (
        <Suspense fallback={null}>
          <AdminApiAccessCheck key={user.id} accountId={user.id} />
        </Suspense>
      )}
      <Link to="/dashboard" className="back-home">← Back to Dashboard</Link>
    </AuthCard>
  );
}

const privatePaths = new Set([
  '/dashboard', '/report-accident', '/report-hazard', '/live-map', '/emergency-sos',
  '/admin', '/analytics', '/profile', '/notifications'
]);

export function SignedOutOnly() {
  const { user, loading } = useAuth();
  const { state } = useLocation();

  if (loading) return <SessionLoading />;
  if (!user) return <Outlet />;

  const from = state?.from;
  const pathname = typeof from === 'string' ? from.split(/[?#]/, 1)[0].toLowerCase() : '';
  return <Navigate to={privatePaths.has(pathname.replace(/\/$/, '')) ? from : '/dashboard'} replace />;
}
