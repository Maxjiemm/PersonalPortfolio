import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { LayoutGroup, motion, useReducedMotion } from 'motion/react';
import { ArrowRight, RefreshCw } from 'lucide-react';
import { fetchPortfolio } from '../lib/api';
import { hasCategory, mergeUniqueCategories } from '../lib/categories';
import type { PortfolioItem } from '../types';
import { EditorialImage } from '../components/WatermarkFrame';
import { LightboxModal, type LightboxPhoto } from '../components/LightboxModal';
import { NasOfflineBanner, useNasOfflineMonitor } from '../components/NasOfflineBanner';

const GALLERY_GAP = 6;

interface JustifiedBox {
  item: PortfolioItem;
  globalIndex: number;
  width: number;
  height: number;
}

interface JustifiedRow {
  boxes: JustifiedBox[];
  hasCaption: boolean;
}

function getTargetRowHeight(containerWidth: number): number {
  if (containerWidth < 480) return 195;
  if (containerWidth < 768) return 240;
  if (containerWidth < 1080) return 285;
  if (containerWidth < 1360) return 320;
  return 345;
}

function getInitialContainerWidth(): number {
  if (typeof window === 'undefined') return 1216;
  const horizontalPadding = window.innerWidth >= 640 ? 64 : 40;
  return Math.max(280, Math.min(window.innerWidth, 1280) - horizontalPadding);
}

function getItemAspectRatio(item: PortfolioItem, ratioOverrides: Record<string, number>): number {
  const override = ratioOverrides[item.id];
  const raw =
    override && Number.isFinite(override)
      ? override
      : item.width > 0 && item.height > 0
        ? item.width / item.height
        : 4 / 3;
  return Math.min(2.8, Math.max(0.45, raw));
}

function computeJustifiedRows(
  items: PortfolioItem[],
  containerWidth: number,
  ratioOverrides: Record<string, number>,
  gap = GALLERY_GAP
): JustifiedRow[] {
  if (items.length === 0 || containerWidth <= 0) return [];

  const targetHeight = getTargetRowHeight(containerWidth);
  const rows: JustifiedRow[] = [];

  type PendingEntry = { item: PortfolioItem; globalIndex: number; ar: number };
  let currentRow: PendingEntry[] = [];
  let sumAR = 0;

  const commitRow = (entries: PendingEntry[], justify: boolean) => {
    if (entries.length === 0) return;
    const totalGap = gap * (entries.length - 1);
    const availableWidth = Math.max(1, containerWidth - totalGap);
    const rowSumAR = entries.reduce((acc, e) => acc + e.ar, 0);

    let rowHeight: number;
    let shouldStretchFlush = justify;

    if (justify) {
      rowHeight = availableWidth / rowSumAR;
    } else {
      const flushHeight = availableWidth / rowSumAR;
      // Justify trailing row cleanly if it already fills most of the row width without over-zooming
      if (flushHeight <= targetHeight * 1.28) {
        rowHeight = flushHeight;
        shouldStretchFlush = true;
      } else {
        rowHeight = Math.min(targetHeight, availableWidth / rowSumAR);
        shouldStretchFlush = false;
      }
    }

    const roundedHeight = Math.max(96, Math.round(rowHeight));
    let usedWidth = 0;

    const boxes: JustifiedBox[] = entries.map((entry, idx) => {
      const isLast = idx === entries.length - 1;
      let boxWidth: number;
      if (isLast && shouldStretchFlush) {
        boxWidth = Math.max(48, Math.round(availableWidth - usedWidth));
      } else {
        boxWidth = Math.max(48, Math.round(rowHeight * entry.ar));
      }
      usedWidth += boxWidth;
      return {
        item: entry.item,
        globalIndex: entry.globalIndex,
        width: boxWidth,
        height: roundedHeight,
      };
    });

    const hasCaption = entries.some(
      (e) => e.item.clientName.trim().length > 0 || e.item.location.trim().length > 0
    );

    rows.push({ boxes, hasCaption });
  };

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const ar = getItemAspectRatio(item, ratioOverrides);
    const entry: PendingEntry = { item, globalIndex: i, ar };

    if (currentRow.length === 0) {
      currentRow.push(entry);
      sumAR = ar;
      continue;
    }

    const nextSumAR = sumAR + ar;
    const heightWith = (containerWidth - gap * currentRow.length) / nextSumAR;
    const heightWithout = (containerWidth - gap * (currentRow.length - 1)) / sumAR;

    // On compact mobile widths, avoid cramming tiny thumbnails into a single row
    if (containerWidth < 520 && heightWith < 135) {
      commitRow(currentRow, true);
      currentRow = [entry];
      sumAR = ar;
      continue;
    }

    if (heightWith <= targetHeight) {
      const diffWith = Math.abs(heightWith - targetHeight);
      const diffWithout = Math.abs(heightWithout - targetHeight);

      if (diffWith <= diffWithout || heightWithout > targetHeight * 1.45) {
        currentRow.push(entry);
        commitRow(currentRow, true);
        currentRow = [];
        sumAR = 0;
      } else {
        commitRow(currentRow, true);
        currentRow = [entry];
        sumAR = ar;
      }
    } else {
      currentRow.push(entry);
      sumAR = nextSumAR;
    }
  }

  if (currentRow.length > 0) {
    commitRow(currentRow, false);
  }

  return rows;
}

function PhotoCaption({ clientName, location }: { clientName: string; location: string }) {
  const client = clientName.trim();
  const loc = location.trim();
  if (!client && !loc) return null;

  return (
    <div className="mt-2 flex items-baseline gap-1.5 pr-3 text-xs leading-snug text-[#6E685F] dark:text-[#9A958C]">
      {client && (
        <span className="truncate font-medium text-[#181715]/85 dark:text-[#F5F3EE]/85">
          {client}
        </span>
      )}
      {client && loc && (
        <span aria-hidden="true" className="shrink-0 text-[#6E685F]/50 dark:text-[#9A958C]/50">
          ·
        </span>
      )}
      {loc && <span className="truncate">{loc}</span>}
    </div>
  );
}

export function PortfolioPage() {
  const [items, setItems] = useState<PortfolioItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [searchParams, setSearchParams] = useSearchParams();
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [containerWidth, setContainerWidth] = useState<number>(getInitialContainerWidth);
  const [ratioOverrides, setRatioOverrides] = useState<Record<string, number>>({});
  const galleryRef = useRef<HTMLDivElement | null>(null);
  const photoButtonRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const requestIdRef = useRef(0);
  const prefersReducedMotion = useReducedMotion();
  const { nasOffline, retrying, retryKey, lastFailedCheckAt, reportImageError, handleRetry } = useNasOfflineMonitor();

  const getPhotoOriginRect = useCallback(
    (photoId: string) => photoButtonRefs.current[photoId]?.getBoundingClientRect() ?? null,
    []
  );

  const loadPortfolio = useCallback(() => {
    const reqId = ++requestIdRef.current;
    setLoading(true);
    setError('');
    fetchPortfolio()
      .then((data) => {
        if (requestIdRef.current === reqId) setItems(data);
      })
      .catch(() => {
        if (requestIdRef.current === reqId) {
          setError('Unable to load the portfolio right now. Please try again in a moment.');
        }
      })
      .finally(() => {
        if (requestIdRef.current === reqId) setLoading(false);
      });
  }, []);

  useEffect(() => {
    loadPortfolio();
    return () => {
      requestIdRef.current += 1;
    };
  }, [loadPortfolio]);

  useLayoutEffect(() => {
    const el = galleryRef.current;
    if (!el) return;

    const measure = () => {
      const next = Math.floor(el.getBoundingClientRect().width);
      if (next > 0) {
        setContainerWidth((prev) => (prev === next ? prev : next));
      }
    };

    measure();
    const observer = new ResizeObserver(() => measure());
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const handleImageNaturalSize = useCallback((id: string, storedW: number, storedH: number, natW: number, natH: number) => {
    const realRatio = natW / natH;
    const storedRatio = storedW > 0 && storedH > 0 ? storedW / storedH : 0;
    if (Math.abs(realRatio - storedRatio) > 0.025) {
      setRatioOverrides((prev) => {
        if (prev[id] && Math.abs(prev[id] - realRatio) < 0.01) return prev;
        return { ...prev, [id]: realRatio };
      });
    }
  }, []);

  const categories = useMemo(() => {
    const unique = mergeUniqueCategories(...items.map((item) => item.category));
    return ['All', ...unique];
  }, [items]);

  const rawCategory = searchParams.get('category')?.trim() || 'All';
  const selectedCategory = useMemo(() => {
    if (!rawCategory || rawCategory.toLowerCase() === 'all') return 'All';
    const exact = categories.find((c) => c.toLowerCase() === rawCategory.toLowerCase());
    return exact ?? 'All';
  }, [rawCategory, categories]);

  const handleSelectCategory = useCallback(
    (cat: string) => {
      const next = new URLSearchParams(searchParams);
      if (cat === 'All') {
        next.delete('category');
      } else {
        next.set('category', cat);
      }
      setSearchParams(next);
    },
    [searchParams, setSearchParams]
  );

  const filteredItems = useMemo(() => {
    const base =
      selectedCategory === 'All'
        ? items
        : items.filter((item) => hasCategory(item.category, selectedCategory));

    return [...base].sort((a, b) => {
      const weightDiff = (b.priority || 0) - (a.priority || 0);
      if (weightDiff !== 0) return weightDiff;
      if (Boolean(b.featured) !== Boolean(a.featured)) return b.featured ? 1 : -1;
      return (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
    });
  }, [items, selectedCategory]);

  const effectiveWidth = containerWidth > 0 ? containerWidth : getInitialContainerWidth();

  const justifiedRows = useMemo(
    () => computeJustifiedRows(filteredItems, effectiveWidth, ratioOverrides, GALLERY_GAP),
    [filteredItems, effectiveWidth, ratioOverrides]
  );

  const lightboxPhotos: LightboxPhoto[] = useMemo(
    () =>
      filteredItems.map((item) => {
        const title = item.title?.trim() || '';
        const client = item.clientName.trim();
        const loc = item.location.trim();
        const primaryTitle = title || client || loc || 'max_with_a_camera';
        const subtitleParts = [
          client && client !== primaryTitle ? client : '',
          loc && loc !== primaryTitle ? loc : '',
        ].filter(Boolean);
        return {
          id: item.id,
          src: item.imageUrl,
          title: primaryTitle,
          subtitle: subtitleParts.length > 0 ? subtitleParts.join(' · ') : undefined,
        };
      }),
    [filteredItems]
  );

  return (
    <div className="min-h-[calc(100vh-4rem)] pb-20">
      <div className="mx-auto max-w-7xl px-5 pt-6 sm:px-8 sm:pt-8">
        <h1 className="sr-only">max_with_a_camera — Photography Portfolio</h1>
        {/* Clean Category Filter Bar + Book a Shoot Link */}
        <div className="mb-6 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          {categories.length > 1 ? (
            <LayoutGroup id="portfolio-filters">
              <div
                role="group"
                aria-label="Filter portfolio by category"
                className="no-scrollbar flex max-w-full flex-nowrap items-center gap-1 overflow-x-auto rounded-lg bg-[#F3EFE9] p-1 sm:flex-wrap dark:bg-[#141416]"
              >
                {categories.map((cat) => {
                  const active = selectedCategory === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      aria-pressed={active}
                      onClick={() => handleSelectCategory(cat)}
                      className={`relative min-h-11 rounded-md px-3.5 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors sm:min-h-8 sm:px-3 sm:py-1.5 ${
                        active
                          ? 'text-[#181715] dark:text-[#F5F3EE]'
                          : 'text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]'
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="portfolio-filter-pill"
                          aria-hidden="true"
                          transition={
                            prefersReducedMotion
                              ? { duration: 0.01 }
                              : { duration: 0.28, ease: [0.16, 1, 0.3, 1] }
                          }
                          className="pointer-events-none absolute inset-0 rounded-md border border-[#E6E0D6] bg-[#FAF8F5] shadow-xs dark:border-[#34343B] dark:bg-[#242429]"
                        />
                      )}
                      <span className="relative z-10">{cat}</span>
                    </button>
                  );
                })}
              </div>
            </LayoutGroup>
          ) : (
            <span className="text-xs text-[#6E685F] dark:text-[#9A958C]">Selected Works</span>
          )}

          <div className="flex items-center justify-between gap-4 sm:justify-end">
            {!loading && !error && !nasOffline && items.length > 0 && (
              <motion.span
                key={filteredItems.length}
                aria-live="polite"
                initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -3 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                className="font-mono text-xs tabular-nums text-[#6E685F] dark:text-[#9A958C]"
              >
                {filteredItems.length} {filteredItems.length === 1 ? 'work' : 'works'}
              </motion.span>
            )}
            <Link
              to="/bookings"
              className="inline-flex min-h-11 items-center gap-1.5 text-xs font-medium text-[#181715] transition-opacity hover:opacity-70 whitespace-nowrap shrink-0 sm:min-h-0 dark:text-[#F5F3EE]"
            >
              <span>Book a Shoot</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>

        <div ref={galleryRef} className="w-full">
          {nasOffline && items.some((i) => !i.isSeeded) ? (
            <NasOfflineBanner
              context="portfolio"
              onRetry={handleRetry}
              retrying={retrying}
              lastCheckedAt={lastFailedCheckAt}
            />
          ) : loading ? (
            <div className="space-y-1.5">
              <div className="flex gap-1.5">
                <div className="h-64 flex-[1.5] animate-pulse bg-[#EFEAE2] dark:bg-[#141416]" />
                <div className="h-64 flex-[1.5] animate-pulse bg-[#EFEAE2] dark:bg-[#141416]" />
                <div className="hidden h-64 flex-[1.5] animate-pulse bg-[#EFEAE2] sm:block dark:bg-[#141416]" />
              </div>
              <div className="flex gap-1.5">
                <div className="h-72 flex-[1.3] animate-pulse bg-[#EFEAE2] dark:bg-[#141416]" />
                <div className="h-72 flex-[0.7] animate-pulse bg-[#EFEAE2] dark:bg-[#141416]" />
                <div className="hidden h-72 flex-[1.4] animate-pulse bg-[#EFEAE2] sm:block dark:bg-[#141416]" />
              </div>
            </div>
          ) : error ? (
            <div
              role="alert"
              className="border border-[#9F4A54]/30 bg-[#9F4A54]/5 px-6 py-16 text-center dark:border-[#E18993]/25 dark:bg-[#E18993]/5"
            >
              <p className="font-serif text-2xl font-normal text-[#181715] dark:text-[#F5F3EE]">
                Unable to load portfolio
              </p>
              <p className="mx-auto mt-2 max-w-md text-xs leading-relaxed text-[#8A2F3A] dark:text-[#E18993]">
                {error}
              </p>
              <button
                type="button"
                onClick={loadPortfolio}
                className="mt-6 inline-flex h-10 items-center gap-2 rounded-lg bg-[#181715] px-5 text-xs font-semibold text-[#FAF8F5] transition-colors hover:bg-[#312E2A] dark:bg-[#F5F3EE] dark:text-[#0B0B0C] dark:hover:bg-[#E2DFD7]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Try Again</span>
              </button>
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="border border-[#E6E0D6] py-24 text-center dark:border-[#26262A]">
              <p className="font-serif text-2xl text-[#181715] dark:text-[#F5F3EE]">
                No photographs in this category
              </p>
              {selectedCategory !== 'All' && (
                <button
                  type="button"
                  onClick={() => handleSelectCategory('All')}
                  className="mt-3 text-xs font-medium text-[#181715] underline underline-offset-4 dark:text-[#F5F3EE]"
                >
                  Show all work
                </button>
              )}
            </div>
          ) : (
            /* Dynamic Justified Row Gallery */
            <LayoutGroup id="portfolio-grid">
              <div key={`portfolio-rows-${retryKey}`} className="portfolio-grid w-full">
                {justifiedRows.map((row, rowIdx) => (
                  <div
                    key={`row-${rowIdx}`}
                    className="flex items-start"
                    style={{
                      gap: `${GALLERY_GAP}px`,
                      marginBottom:
                        rowIdx === justifiedRows.length - 1
                          ? 0
                          : `${row.hasCaption ? 20 : GALLERY_GAP}px`,
                    }}
                  >
                    {row.boxes.map(({ item, globalIndex, width, height }, boxIdx) => {
                      const accessibleLabel =
                        item.title?.trim() || item.clientName.trim() || item.location.trim() || 'photograph';
                      const isAboveFold = globalIndex < 6;
                      return (
                        <motion.figure
                          key={item.id}
                          layout={!prefersReducedMotion}
                          layoutId={prefersReducedMotion ? undefined : `portfolio-frame-${item.id}`}
                          initial={
                            prefersReducedMotion
                              ? { opacity: 0 }
                              : { opacity: 0, y: isAboveFold ? 12 : 14, clipPath: 'inset(0% 0% 4% 0%)' }
                          }
                          animate={
                            isAboveFold
                              ? { opacity: 1, y: 0, clipPath: 'inset(0% 0% 0% 0%)' }
                              : undefined
                          }
                          whileInView={
                            isAboveFold
                              ? undefined
                              : { opacity: 1, y: 0, clipPath: 'inset(0% 0% 0% 0%)' }
                          }
                          viewport={isAboveFold ? undefined : { once: true, amount: 0.1 }}
                          transition={{
                            duration: prefersReducedMotion ? 0.18 : isAboveFold ? 0.42 : 0.44,
                            delay: prefersReducedMotion
                              ? 0
                              : isAboveFold
                                ? Math.min(globalIndex * 0.045, 0.22)
                                : Math.min(boxIdx * 0.045, 0.18),
                            ease: [0.16, 1, 0.3, 1],
                            layout: { duration: 0.34, ease: [0.16, 1, 0.3, 1] },
                          }}
                          className="portfolio-card group shrink-0"
                          style={{ width: `${width}px` }}
                        >
                          <button
                            ref={(el) => {
                              photoButtonRefs.current[item.id] = el;
                            }}
                            type="button"
                            onClick={() => setLightboxIndex(globalIndex)}
                            aria-label={`Open ${accessibleLabel} in lightbox (${globalIndex + 1} of ${filteredItems.length})`}
                            style={{ width: `${width}px`, height: `${height}px` }}
                            className="block overflow-hidden text-left focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2"
                          >
                            <EditorialImage
                              src={item.imageUrl}
                              alt={
                                item.title?.trim() ||
                                item.clientName.trim() ||
                                item.location.trim() ||
                                'Selected photograph'
                              }
                              loading={isAboveFold ? 'eager' : 'lazy'}
                              className="h-full w-full"
                              imgClassName="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.025]"
                              onImageLoad={(natW, natH) =>
                                handleImageNaturalSize(item.id, item.width, item.height, natW, natH)
                              }
                              onImageError={reportImageError}
                            />
                          </button>
                          <figcaption className="transition-colors duration-200">
                            <PhotoCaption clientName={item.clientName} location={item.location} />
                          </figcaption>
                        </motion.figure>
                      );
                    })}
                  </div>
                ))}
              </div>
            </LayoutGroup>
          )}
        </div>

        {!loading && !error && !nasOffline && filteredItems.length > 0 && (
          <section
            aria-label="Booking inquiry"
            className="mt-16 flex flex-col items-start justify-between gap-5 border-t border-[#E6E0D6] pt-8 sm:flex-row sm:items-center dark:border-[#26262A]"
          >
            <div>
              <p className="font-serif text-xl font-normal text-[#181715] sm:text-2xl dark:text-[#F5F3EE]">
                Available for automotive, event, portrait &amp; travel shoots
              </p>
              <p className="mt-1 text-xs text-[#6E685F] dark:text-[#9A958C]">
                Inquiries are handled directly by email — or open an active client proofing gallery.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <Link
                to="/bookings"
                className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#181715] px-5 text-xs font-semibold text-[#FAF8F5] transition-colors hover:bg-[#312E2A] dark:bg-[#F5F3EE] dark:text-[#0B0B0C] dark:hover:bg-[#E2DFD7]"
              >
                <span>Book a Shoot</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
              <Link
                to="/galleries"
                className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[#DCD5CA] px-4 text-xs font-medium text-[#181715] transition-colors hover:bg-[#EFEAE2] dark:border-[#2C2C32] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
              >
                <span>Client Galleries</span>
              </Link>
            </div>
          </section>
        )}
      </div>

      <LightboxModal
        photos={lightboxPhotos}
        currentIndex={lightboxIndex}
        mode="portfolio"
        getOriginRect={getPhotoOriginRect}
        onClose={() => setLightboxIndex(null)}
        onNavigate={(next) => setLightboxIndex(next)}
      />
    </div>
  );
}

