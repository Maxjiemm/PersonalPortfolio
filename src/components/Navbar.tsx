import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Menu, Moon, Sun, X } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';

export function Navbar() {
  const { theme, toggleTheme } = useTheme();
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);

  const isActive = (path: string) => {
    if (path === '/') return location.pathname === '/';
    return location.pathname.startsWith(path);
  };

  const navLinkClass = (active: boolean) =>
    `whitespace-nowrap shrink-0 text-sm transition-colors duration-150 ${
      active
        ? 'text-[#181715] dark:text-[#F5F3EE] underline underline-offset-8 decoration-[#181715]/50 dark:decoration-[#F5F3EE]/50'
        : 'text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]'
    }`;

  return (
    <header className="sticky top-0 z-40 border-b border-[#E6E0D6] bg-[#FAF8F5]/92 backdrop-blur-md transition-colors duration-200 dark:border-[#26262A] dark:bg-[#0B0B0C]/92">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-8 px-5 sm:px-8">
        {/* Zone 1: Single-line brand wordmark */}
        <Link
          to="/"
          className="font-serif text-xl font-medium tracking-[0.02em] text-[#181715] whitespace-nowrap shrink-0 dark:text-[#F5F3EE]"
        >
          max_with_a_camera
        </Link>

        {/* Zone 2: Clean single-line navigation links */}
        <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-7">
          <Link to="/" className={navLinkClass(isActive('/'))}>
            Portfolio
          </Link>
          <Link to="/galleries" className={navLinkClass(isActive('/galleries') || isActive('/g/'))}>
            Client Galleries
          </Link>
          <Link to="/bookings" className={navLinkClass(isActive('/bookings'))}>
            Bookings
          </Link>
          <a
            href="https://instagram.com/max_with_a_camera"
            target="_blank"
            rel="noopener noreferrer"
            className={navLinkClass(false)}
          >
            Instagram
          </a>
          <Link to="/admin" className={navLinkClass(isActive('/admin'))}>
            Admin
          </Link>
        </nav>

        {/* Zone 3: Single primary header action — Dark Studio Mode toggle */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Switch to Warm Alabaster light mode' : 'Switch to Dark Studio mode'}
            className="inline-flex h-10 items-center gap-2 rounded-full border border-[#E6E0D6] bg-[#F3EFE9]/70 px-4 text-xs font-medium text-[#181715] whitespace-nowrap shrink-0 transition-colors duration-150 hover:bg-[#ECE6DC] dark:border-[#26262A] dark:bg-[#141416] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
          >
            {theme === 'dark' ? (
              <>
                <Sun className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden sm:inline">Light Editorial</span>
              </>
            ) : (
              <>
                <Moon className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden sm:inline">Dark Studio</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-[#E6E0D6] text-[#181715] md:hidden dark:border-[#26262A] dark:text-[#F5F3EE]"
          >
            {mobileOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <nav
          aria-label="Mobile navigation"
          className="flex flex-col gap-3 border-t border-[#E6E0D6] bg-[#FAF8F5] px-6 py-4 md:hidden dark:border-[#26262A] dark:bg-[#0B0B0C]"
        >
          <Link to="/" onClick={() => setMobileOpen(false)} className={navLinkClass(isActive('/'))}>
            Portfolio
          </Link>
          <Link
            to="/galleries"
            onClick={() => setMobileOpen(false)}
            className={navLinkClass(isActive('/galleries') || isActive('/g/'))}
          >
            Client Galleries
          </Link>
          <Link to="/bookings" onClick={() => setMobileOpen(false)} className={navLinkClass(isActive('/bookings'))}>
            Bookings
          </Link>
          <a
            href="https://instagram.com/max_with_a_camera"
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => setMobileOpen(false)}
            className={navLinkClass(false)}
          >
            Instagram
          </a>
          <Link to="/admin" onClick={() => setMobileOpen(false)} className={navLinkClass(isActive('/admin'))}>
            Admin
          </Link>
        </nav>
      )}
    </header>
  );
}
