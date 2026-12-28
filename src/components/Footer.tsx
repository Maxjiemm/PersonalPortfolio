import { Link } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';

export function Footer() {
  return (
    <footer className="border-t border-[#E6E0D6] bg-[#FAF8F5] transition-colors duration-200 dark:border-[#26262A] dark:bg-[#0B0B0C]">
      <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-6 px-5 py-10 sm:flex-row sm:items-center sm:px-8">
        <div className="flex flex-col gap-1.5">
          <Link
            to="/"
            className="font-serif text-lg font-medium tracking-[0.02em] text-[#181715] dark:text-[#F5F3EE]"
          >
            max_with_a_camera
          </Link>
          <p className="text-xs text-[#6E685F] dark:text-[#9A958C]">
            Editorial photography &amp; private client delivery
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-[#6E685F] dark:text-[#9A958C]">
          <Link to="/" className="transition-colors hover:text-[#181715] dark:hover:text-[#F5F3EE]">
            Portfolio
          </Link>
          <Link to="/about" className="transition-colors hover:text-[#181715] dark:hover:text-[#F5F3EE]">
            About
          </Link>
          <Link to="/galleries" className="transition-colors hover:text-[#181715] dark:hover:text-[#F5F3EE]">
            Client Galleries
          </Link>
          <Link to="/bookings" className="transition-colors hover:text-[#181715] dark:hover:text-[#F5F3EE]">
            Bookings
          </Link>
          <a
            href="https://instagram.com/max_with_a_camera"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 transition-colors hover:text-[#181715] dark:hover:text-[#F5F3EE]"
          >
            <span>@max_with_a_camera</span>
            <ArrowUpRight className="h-3 w-3" />
          </a>
          <Link to="/admin" className="transition-colors hover:text-[#181715] dark:hover:text-[#F5F3EE]">
            Studio Admin
          </Link>
        </div>
      </div>
    </footer>
  );
}
