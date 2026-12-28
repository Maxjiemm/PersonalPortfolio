import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Menu, Moon, Sun, X } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';

export function Navbar() {
  const { theme, toggleTheme } = useTheme();
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const headerRef = useRef<HTMLElement | null>(null);
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!mobileOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileOpen(false);
        menuButtonRef.current?.focus();
      }
    };

    const handlePointerDown = (e: PointerEvent) => {
      if (headerRef.current && !headerRef.current.contains(e.target as Node)) {
        setMobileOpen(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    document.addEventListener('pointerdown', handlePointerDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [mobileOpen]);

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
    <header
      ref={headerRef}
      className="sticky top-0 z-40 border-b border-[#E6E0D6] bg-[#FAF8F5]/92 backdrop-blur-md transition-colors duration-200 dark:border-[#26262A] dark:bg-[#0B0B0C]/92"
    >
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
          <Link to="/about" className={navLinkClass(isActive('/about'))}>
            About
          </Link>
          <Link to="/galleries" className={navLinkClass(isActive('/galleries') || isActive('/g/'))}>
            Client Galleries
          </Link>
          <Link to="/bookings" className={navLinkClass(isActive('/bookings'))}>
            Bookings
          </Link>
        </nav>

        {/* Zone 3: Single primary header action — Dark Studio Mode toggle */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            aria-pressed={theme === 'dark'}
            className="inline-flex h-10 items-center gap-2 rounded-full border border-[#E6E0D6] bg-[#F3EFE9]/70 px-4 text-xs font-medium text-[#181715] whitespace-nowrap shrink-0 transition-colors duration-150 hover:bg-[#ECE6DC] dark:border-[#26262A] dark:bg-[#141416] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
          >
            {theme === 'dark' ? (
              <>
                <Sun className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden sm:inline">Light</span>
              </>
            ) : (
              <>
                <Moon className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden sm:inline">Dark</span>
              </>
            )}
          </button>

          <button
            ref={menuButtonRef}
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileOpen}
            aria-controls="mobile-nav"
            className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-[#E6E0D6] text-[#181715] md:hidden dark:border-[#26262A] dark:text-[#F5F3EE]"
          >
            {mobileOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <nav
          id="mobile-nav"
          aria-label="Mobile navigation"
          className="flex flex-col gap-1 border-t border-[#E6E0D6] bg-[#FAF8F5] px-5 py-2 md:hidden dark:border-[#26262A] dark:bg-[#0B0B0C]"
        >
          <Link
            to="/"
            onClick={() => setMobileOpen(false)}
            className={`${navLinkClass(isActive('/'))} flex min-h-11 items-center`}
          >
            Portfolio
          </Link>
          <Link
            to="/about"
            onClick={() => setMobileOpen(false)}
            className={`${navLinkClass(isActive('/about'))} flex min-h-11 items-center`}
          >
            About
          </Link>
          <Link
            to="/galleries"
            onClick={() => setMobileOpen(false)}
            className={`${navLinkClass(isActive('/galleries') || isActive('/g/'))} flex min-h-11 items-center`}
          >
            Client Galleries
          </Link>
          <Link
            to="/bookings"
            onClick={() => setMobileOpen(false)}
            className={`${navLinkClass(isActive('/bookings'))} flex min-h-11 items-center`}
          >
            Bookings
          </Link>
        </nav>
      )}
    </header>
  );
}
