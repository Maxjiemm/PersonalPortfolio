import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ThemeProvider } from './context/ThemeContext';
import { ToastProvider } from './components/Toast';
import { Navbar } from './components/Navbar';
import { Footer } from './components/Footer';
import { PortfolioPage } from './pages/PortfolioPage';
import { GalleriesDirectoryPage } from './pages/GalleriesDirectoryPage';
import { BookingsPage } from './pages/BookingsPage';
import { ProofingGalleryPage } from './pages/ProofingGalleryPage';
import { DeliveryGalleryPage } from './pages/DeliveryGalleryPage';
import { AdminDashboardPage } from './pages/AdminDashboardPage';
import { SharedEventPage } from './pages/SharedEventPage';

export default function App() {
  return (
    <ThemeProvider>
      <ToastProvider>
        <BrowserRouter>
          <div className="flex min-h-screen flex-col bg-[#FAF8F5] text-[#181715] transition-colors duration-200 dark:bg-[#0B0B0C] dark:text-[#F5F3EE]">
            <Navbar />
            <main className="flex-1">
              <Routes>
                <Route path="/" element={<PortfolioPage />} />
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
        </BrowserRouter>
      </ToastProvider>
    </ThemeProvider>
  );
}
