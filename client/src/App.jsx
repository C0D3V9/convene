import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './lib/auth.jsx';
import HomePage from './pages/HomePage.jsx';
import AuthPage from './pages/AuthPage.jsx';

const MeetingRoute = lazy(() => import('./pages/MeetingRoute.jsx'));
const HistoryPage = lazy(() => import('./pages/HistoryPage.jsx'));
const SummaryPage = lazy(() => import('./pages/SummaryPage.jsx'));
const DataStudioPage = lazy(() => import('./pages/DataStudioPage.jsx'));
const BotPage = lazy(() => import('./pages/BotPage.jsx'));

const Loading = () => <div className="center-screen"><div className="spinner spinner-lg" aria-label="Loading" /></div>;

function RequireUser({ children }) {
  const { user, ready } = useAuth();
  const loc = useLocation();
  if (!ready) return <Loading />;
  if (!user || user.guest) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname)}`} replace />;
  return children;
}

export default function App() {
  const { ready } = useAuth();
  if (!ready) return <Loading />;
  return (
    <Suspense fallback={<Loading />}>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/login" element={<AuthPage mode="login" />} />
        <Route path="/register" element={<AuthPage mode="register" />} />
        <Route path="/m/:code" element={<MeetingRoute />} />
        <Route path="/bot/:code" element={<BotPage />} />
        <Route path="/history" element={<RequireUser><HistoryPage /></RequireUser>} />
        <Route path="/history/:code" element={<RequireUser><SummaryPage /></RequireUser>} />
        <Route path="/studio" element={<DataStudioPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}
