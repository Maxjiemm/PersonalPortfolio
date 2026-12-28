import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Moon, Sparkles, Sun } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import { PERSONAL_APPS } from './registry';

export function AppsHubPage() {
  const { theme, toggleTheme } = useTheme();

  // Keep the unlisted hub out of search engines and give it its own title
  useEffect(() => {
    const previousTitle = document.title;
    document.title = 'Apps — max_with_a_camera';

    const existing = document.querySelector('meta[name="robots"]') as HTMLMetaElement | null;
    const prevContent = existing?.content ?? null;
    let created = false;
    let meta = existing;
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'robots';
      document.head.appendChild(meta);
      created = true;
    }
    meta.content = 'noindex, nofollow';

    return () => {
      document.title = previousTitle;
      if (created && meta) {
        meta.remove();
      } else if (meta && prevContent !== null) {
        meta.content = prevContent;
      }
    };
  }, []);

  return (
    <div className="flex min-h-screen flex-col bg-[#FAF8F5] text-[#181715] transition-colors duration-200 dark:bg-[#0B0B0C] dark:text-[#F5F3EE]">
      {/* Minimal standalone header — quiet link back to the main portfolio */}
      <header className="sticky top-0 z-30 border-b border-[#E6E0D6] bg-[#FAF8F5]/92 backdrop-blur-md dark:border-[#26262A] dark:bg-[#0B0B0C]/92">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-4 px-5 sm:px-8">
          <div className="flex items-center gap-3">
            <Link
              to="/"
              aria-label="Back to Portfolio"
              className="inline-flex min-h-11 items-center gap-1.5 text-xs font-medium text-[#6E685F] transition-colors hover:text-[#181715] sm:min-h-0 dark:text-[#9A958C] dark:hover:text-[#F5F3EE]"
            >
              <ArrowLeft aria-hidden="true" className="h-3.5 w-3.5" />
              <span>Portfolio</span>
            </Link>
            <span aria-hidden="true" className="h-4 w-px bg-[#E6E0D6] dark:bg-[#26262A]" />
            <span className="font-serif text-xl font-medium tracking-[0.02em] text-[#181715] dark:text-[#F5F3EE]">
              Apps
            </span>
            <span className="rounded-full border border-[#E6E0D6] bg-[#F3EFE9] px-2.5 py-0.5 font-mono text-xs text-[#6E685F] dark:border-[#26262A] dark:bg-[#141416] dark:text-[#9A958C]">
              unlisted
            </span>
          </div>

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
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-5 py-14 sm:px-8 sm:py-20">
        <div className="max-w-xl">
          <h1 className="font-serif text-4xl font-normal tracking-tight text-[#181715] sm:text-5xl dark:text-[#F5F3EE]">
            Personal Tools &amp; Experiments
          </h1>
          <p className="mt-4 text-sm leading-relaxed text-[#6E685F] dark:text-[#9A958C]">
            Small web apps I built for myself and friends — free to use, no accounts, and kept separate from the main
            photography site.
          </p>
        </div>

        {/* App Card Grid */}
        <section
          aria-label="Available apps"
          className="mt-12 grid grid-cols-1 gap-5 sm:grid-cols-2"
        >
          {PERSONAL_APPS.map((app) => {
            const Icon = app.icon;
            return (
              <Link
                key={app.id}
                to={app.route}
                className="group flex h-full flex-col justify-between rounded-2xl border border-[#E6E0D6] bg-[#FAF8F5] p-6 transition-all duration-200 hover:-translate-y-0.5 hover:border-[#181715]/35 hover:bg-[#F7F3ED] dark:border-[#26262A] dark:bg-[#111113] dark:hover:border-[#F5F3EE]/30 dark:hover:bg-[#151518]"
              >
                <div>
                  <div className="flex items-start justify-between gap-4">
                    <div
                      className={`inline-flex h-11 w-11 items-center justify-center rounded-xl border border-[#E6E0D6] transition-transform duration-200 group-hover:scale-105 dark:border-[#2C2C32] ${app.accentLight} ${app.accentDark}`}
                    >
                      <Icon className="h-5 w-5" strokeWidth={1.75} />
                    </div>
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-[#15803D]/25 bg-[#15803D]/8 px-2.5 py-0.5 font-mono text-xs text-[#15803D] dark:border-[#34D399]/25 dark:bg-[#34D399]/10 dark:text-[#34D399]">
                      Live
                    </span>
                  </div>

                  <h2 className="mt-5 font-serif text-2xl font-normal text-[#181715] sm:text-3xl dark:text-[#F5F3EE]">
                    {app.name}
                  </h2>

                  <p className="mt-2.5 text-sm leading-relaxed text-[#6E685F] dark:text-[#9A958C]">
                    {app.description}
                  </p>
                </div>

                <div className="mt-6 flex items-center justify-between gap-3 border-t border-[#E6E0D6] pt-4 dark:border-[#26262A]">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {app.tags.map((tag) => (
                      <span
                        key={tag}
                        className="rounded-md bg-[#F3EFE9] px-2 py-0.5 text-xs text-[#6E685F] dark:bg-[#1B1B1F] dark:text-[#9A958C]"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>

                  <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-[#181715] transition-transform duration-200 group-hover:translate-x-0.5 dark:text-[#F5F3EE]">
                    <span>Open</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </span>
                </div>
              </Link>
            );
          })}

          {/* Subtle placeholder slot for upcoming tools */}
          <div className="flex min-h-[240px] flex-col justify-between rounded-2xl border border-dashed border-[#DCD5CA] bg-[#F3EFE9]/40 p-6 dark:border-[#2C2C32] dark:bg-[#111113]/50">
            <div>
              <div className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-dashed border-[#DCD5CA] text-[#6E685F] dark:border-[#2C2C32] dark:text-[#9A958C]">
                <Sparkles className="h-5 w-5" strokeWidth={1.6} />
              </div>

              <h2 className="mt-5 font-serif text-2xl font-normal text-[#6E685F] sm:text-3xl dark:text-[#9A958C]">
                More coming soon
              </h2>
              <p className="mt-2.5 text-sm leading-relaxed text-[#6E685F]/85 dark:text-[#9A958C]/85">
                I&apos;ll drop new little tools and experiments here as I build them.
              </p>
            </div>

            <div className="mt-6 border-t border-dashed border-[#DCD5CA] pt-4 text-xs text-[#6E685F]/75 dark:border-[#2C2C32] dark:text-[#9A958C]/75">
              Bookmark this page to check back later.
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#E6E0D6] dark:border-[#26262A]">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-5 py-6 text-xs text-[#6E685F] sm:px-8 dark:text-[#9A958C]">
          <span>Unlisted friends hub · made by Maxim</span>
          <span className="font-mono">
            {PERSONAL_APPS.length} {PERSONAL_APPS.length === 1 ? 'app' : 'apps'}
          </span>
        </div>
      </footer>
    </div>
  );
}
