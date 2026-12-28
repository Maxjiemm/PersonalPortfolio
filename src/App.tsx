import { lazy, Suspense, useEffect, useRef } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { ThemeProvider } from './context/ThemeContext';
import { ToastProvider } from './components/Toast';
import { Navbar } from './components/Navbar';
import { Footer } from './components/Footer';
import { recordSiteVisit } from './lib/api';
import { PortfolioPage } from './pages/PortfolioPage';
import { AboutPage } from './pages/AboutPage';
import { GalleriesDirectoryPage } from './pages/GalleriesDirectoryPage';
import { BookingsPage } from './pages/BookingsPage';
import { ProofingGalleryPage } from './pages/ProofingGalleryPage';
import { DeliveryGalleryPage } from './pages/DeliveryGalleryPage';
import { AdminDashboardPage } from './pages/AdminDashboardPage';
import { SharedEventPage } from './pages/SharedEventPage';
import { AppsHubPage } from './apps/AppsHubPage';

const SlideStudioPage = lazy(() => import('./studio/SlideStudioApp'));
const RouteStudioPage = lazy(() => import('./apps/route/RouteStudioApp'));

function SiteVisitTracker() {
  const location = useLocation();
  const lastTrackedRef = useRef<{ path: string; at: number } | null>(null);

  useEffect(() => {
    const path = location.pathname;
    if (path === '/admin' || path.startsWith('/admin/')) return;
    const now = Date.now();
    const prev = lastTrackedRef.current;
    if (prev && prev.path === path && now - prev.at < 1500) return;
    lastTrackedRef.current = { path, at: now };
    recordSiteVisit(path);
  }, [location.pathname]);

  return null;
}

function AppShell() {
  const location = useLocation();
  const isStandaloneApps =
    location.pathname === '/apps' ||
    location.pathname.startsWith('/apps/') ||
    location.pathname === '/studio' ||
    location.pathname.startsWith('/studio/');

  if (isStandaloneApps) {
    return (
      <Suspense
        fallback={
          <div className="flex min-h-screen items-center justify-center bg-[#FAF8F5] font-serif text-xl text-[#6E685F] dark:bg-[#0B0B0C] dark:text-[#9A958C]">
            Loading…
          </div>
        }
      >
        <Routes>
          <Route path="/apps" element={<AppsHubPage />} />
          <Route path="/apps/studio" element={<SlideStudioPage />} />
          <Route path="/apps/studio/*" element={<Navigate to="/apps/studio" replace />} />
          <Route path="/apps/route" element={<RouteStudioPage />} />
          <Route path="/apps/route/*" element={<Navigate to="/apps/route" replace />} />
          <Route path="/studio" element={<SlideStudioPage />} />
          <Route path="/studio/*" element={<Navigate to="/studio" replace />} />
          <Route path="/apps/*" element={<Navigate to="/apps" replace />} />
        </Routes>
      </Suspense>
    );
  }

  return (
    <div className="flex min-h-screen flex-col bg-[#FAF8F5] text-[#181715] transition-colors duration-200 dark:bg-[#0B0B0C] dark:text-[#F5F3EE]">
      <Navbar />
      <main className="flex-1">
        <Routes>
          <Route path="/" element={<PortfolioPage />} />
          <Route path="/about" element={<AboutPage />} />
          <Route path="/galleries" element={<GalleriesDirectoryPage />} />
          <Route path="/bookings" element={<BookingsPage />} />
          <Route path="/g/:slug" element={<ProofingGalleryPage />} />
          <Route path="/deliver/:deliveryToken" element={<DeliveryGalleryPage />} />
          <Route path="/share/:token" element={<SharedEventPage />} />
          <Route path="/admin" element={<AdminDashboardPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
      <Footer />
    </div>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <ToastProvider>
        <BrowserRouter>
          <SiteVisitTracker />
          <AppShell />
        </BrowserRouter>
      </ToastProvider>
    </ThemeProvider>
  );
}
