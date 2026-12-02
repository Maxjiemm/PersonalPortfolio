import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, KeyRound, Lock } from 'lucide-react';
import { fetchListedGalleries, type ListedGalleryItem } from '../lib/api';
import { EditorialImage } from '../components/WatermarkFrame';
import { NasOfflineBanner, useNasOfflineMonitor } from '../components/NasOfflineBanner';

export function GalleriesDirectoryPage() {
  const navigate = useNavigate();
  const [galleries, setGalleries] = useState<ListedGalleryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [slugInput, setSlugInput] = useState('');
  const { nasOffline, retrying, retryKey, reportImageError, handleRetry } = useNasOfflineMonitor();

  useEffect(() => {
    let active = true;
    fetchListedGalleries()
      .then((list) => {
        if (active) setGalleries(list);
      })
      .catch(() => {
        // graceful fallback
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleDirectLookup = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = slugInput
      .trim()
      .replace(/^https?:\/\/[^/]+\/(g|deliver)\//i, '')
      .replace(/^\/?(g|deliver)\//i, '')
      .replace(/[^a-zA-Z0-9_-]+/g, '');
    if (!cleaned) return;
    if (slugInput.includes('/deliver/')) {
      navigate(`/deliver/${cleaned}`);
    } else {
      navigate(`/g/${cleaned.toLowerCase()}`);
    }
  };

  return (
    <div className="min-h-[calc(100vh-4rem)]">
      <section className="mx-auto max-w-7xl px-5 pb-12 pt-12 sm:px-8 sm:pt-16">
        <div className="grid grid-cols-1 gap-10 border-b border-[#E6E0D6] pb-12 lg:grid-cols-12 lg:items-end dark:border-[#26262A]">
          <div className="lg:col-span-7">
            <p className="text-xs font-medium tracking-[0.04em] text-[#6E685F] dark:text-[#9A958C]">
              Client Delivery Portal · Proofing &amp; Selection
            </p>
            <h1 className="mt-3 font-serif text-4xl font-normal leading-tight text-[#181715] sm:text-5xl dark:text-[#F5F3EE]">
              Active Client Galleries
            </h1>
            <p className="mt-3 max-w-xl text-sm leading-relaxed text-[#57524B] dark:text-[#A8A39B]">
              Most client shoots are shared directly via private link. Enter your gallery code below, or open one of
              the currently listed proofing galleries.
            </p>
          </div>

          <form onSubmit={handleDirectLookup} className="lg:col-span-5">
            <label
              htmlFor="gallery-code-input"
              className="block text-xs font-medium text-[#181715] dark:text-[#F5F3EE]"
            >
              Have a private gallery link or code?
            </label>
            <div className="mt-2 flex gap-2">
              <div className="relative flex-1">
                <KeyRound className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6E685F] dark:text-[#9A958C]" />
                <input
                  id="gallery-code-input"
                  type="text"
                  value={slugInput}
                  onChange={(e) => setSlugInput(e.target.value)}
                  placeholder="e.g. villa-dusk-editorial"
                  className="h-11 w-full rounded-lg border border-[#DCD5CA] bg-[#FAF8F5] pl-10 pr-3 text-sm text-[#181715] placeholder:text-[#6E685F]/60 focus:border-[#181715] focus:outline-none dark:border-[#26262A] dark:bg-[#141416] dark:text-[#F5F3EE] dark:focus:border-[#F5F3EE]"
                />
              </div>
              <button
                type="submit"
                className="inline-flex h-11 items-center gap-2 rounded-lg bg-[#181715] px-5 text-xs font-semibold text-[#FAF8F5] whitespace-nowrap shrink-0 transition-colors hover:bg-[#312E2A] dark:bg-[#F5F3EE] dark:text-[#0B0B0C] dark:hover:bg-[#E2DFD7]"
              >
                <span>Open</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </form>
        </div>

        {/* Active Listed Galleries */}
        <div className="pt-12">
          {nasOffline && (
            <div className="mb-8">
              <NasOfflineBanner compact onRetry={handleRetry} retrying={retrying} />
            </div>
          )}
          {loading ? (
            <div className="grid grid-cols-1 gap-8 md:grid-cols-2 lg:grid-cols-3">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="aspect-[4/3] animate-pulse bg-[#EFEAE2] dark:bg-[#141416]" />
              ))}
            </div>
          ) : galleries.length === 0 ? (
            <div className="border border-[#E6E0D6] py-16 text-center dark:border-[#26262A]">
              <p className="font-serif text-2xl text-[#181715] dark:text-[#F5F3EE]">No publicly listed galleries</p>
              <p className="mt-2 text-sm text-[#6E685F] dark:text-[#9A958C]">
                Private galleries remain accessible directly via the link sent by Max.
              </p>
            </div>
          ) : (
            <div key={`listed-${retryKey}`} className="grid grid-cols-1 gap-8 md:grid-cols-2 lg:grid-cols-3">
              {galleries.map((g) => (
                <Link
                  key={g.id}
                  to={`/g/${g.slug}`}
                  className="group flex flex-col border border-[#E6E0D6] bg-[#FAF8F5] transition-colors hover:border-[#181715]/40 dark:border-[#26262A] dark:bg-[#111113] dark:hover:border-[#F5F3EE]/35"
                >
                  {!nasOffline && (
                    <div className="aspect-[4/3] w-full overflow-hidden">
                      <EditorialImage
                        src={g.coverUrl || ''}
                        alt={g.title}
                        className="h-full w-full"
                        imgClassName="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.025]"
                        onImageError={reportImageError}
                      />
                    </div>
                  )}
                  <div className="flex flex-1 flex-col justify-between p-5">
                    <div>
                      <div className="flex items-center justify-between gap-2 text-xs text-[#6E685F] dark:text-[#9A958C]">
                        <span>
                          {g.clientName} · {g.shootDate}
                        </span>
                        {g.hasPin && (
                          <span className="inline-flex items-center gap-1 text-[#181715] dark:text-[#F5F3EE]">
                            <Lock className="h-3 w-3" />
                            PIN
                          </span>
                        )}
                      </div>
                      <h2 className="mt-2 font-serif text-2xl font-normal text-[#181715] dark:text-[#F5F3EE]">
                        {g.title}
                      </h2>
                    </div>

                    <div className="mt-5 flex items-center justify-between border-t border-[#E6E0D6] pt-3.5 text-xs dark:border-[#26262A]">
                      <span className="font-mono tabular-nums text-[#6E685F] dark:text-[#9A958C]">
                        {g.photoCount} photographs
                      </span>
                      <span className="inline-flex items-center gap-1 font-medium text-[#181715] group-hover:translate-x-0.5 transition-transform dark:text-[#F5F3EE]">
                        <span>Open Proofing</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </span>
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
