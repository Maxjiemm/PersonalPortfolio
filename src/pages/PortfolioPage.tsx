import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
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
    <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] leading-tight text-[#6E685F] dark:text-[#9A958C]">
      {client ? (
        <span className="truncate text-[#181715]/80 dark:text-[#F5F3EE]/80">{client}</span>
      ) : (
        <span />
      )}
      {loc && <span className="shrink-0 truncate max-w-[55%]">{loc}</span>}
    </div>
  );
}

export function PortfolioPage() {
  const [items, setItems] = useState<PortfolioItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [containerWidth, setContainerWidth] = useState<number>(0);
  const [ratioOverrides, setRatioOverrides] = useState<Record<string, number>>({});
  const galleryRef = useRef<HTMLDivElement | null>(null);
  const { nasOffline, retrying, retryKey, reportImageError, handleRetry } = useNasOfflineMonitor();

  useEffect(() => {
    let active = true;
    fetchPortfolio()
      .then((data) => {
        if (active) setItems(data);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load portfolio');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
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

  const effectiveWidth = containerWidth || 1200;

  const justifiedRows = useMemo(
    () => computeJustifiedRows(filteredItems, effectiveWidth, ratioOverrides, GALLERY_GAP),
    [filteredItems, effectiveWidth, ratioOverrides]
  );

  const lightboxPhotos: LightboxPhoto[] = useMemo(
    () =>
      filteredItems.map((item) => {
        const client = item.clientName.trim();
        const loc = item.location.trim();
        return {
          id: item.id,
          src: item.imageUrl,
          title: client || loc || 'max_with_a_camera',
          subtitle: client && loc ? loc : undefined,
        };
      }),
    [filteredItems]
  );

  return (
    <div className="min-h-[calc(100vh-4rem)] pb-20">
      <div className="mx-auto max-w-[1440px] px-4 pt-6 sm:px-6 sm:pt-8">
        {/* Clean Category Filter Bar + Client Galleries Link */}
        <div className="mb-6 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          {categories.length > 1 ? (
            <div
              role="tablist"
              aria-label="Filter portfolio by category"
              className="flex flex-wrap items-center gap-1 rounded-lg bg-[#F3EFE9] p-1 dark:bg-[#141416]"
            >
              {categories.map((cat) => {
                const active = selectedCategory === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setSelectedCategory(cat)}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                      active
                        ? 'bg-[#FAF8F5] text-[#181715] shadow-xs dark:bg-[#242429] dark:text-[#F5F3EE]'
                        : 'text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]'
                    }`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>
          ) : (
            <span className="text-xs text-[#6E685F] dark:text-[#9A958C]">Selected Works</span>
          )}

          <Link
            to="/galleries"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#181715] transition-opacity hover:opacity-70 whitespace-nowrap shrink-0 dark:text-[#F5F3EE]"
          >
            <span>Client Galleries</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        {error && (
          <div className="mb-8 border border-[#9F4A54]/30 bg-[#9F4A54]/5 p-5 text-sm text-[#8A2F3A] dark:text-[#E18993]">
            {error}
          </div>
        )}

        <div ref={galleryRef} className="w-full">
          {nasOffline && items.some((i) => !i.isSeeded) ? (
            <NasOfflineBanner onRetry={handleRetry} retrying={retrying} />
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
          ) : filteredItems.length === 0 ? (
            <div className="border border-[#E6E0D6] py-24 text-center dark:border-[#26262A]">
              <p className="font-serif text-2xl text-[#181715] dark:text-[#F5F3EE]">
                No photographs in this category
              </p>
              {selectedCategory !== 'All' && (
                <button
                  type="button"
                  onClick={() => setSelectedCategory('All')}
                  className="mt-3 text-xs font-medium text-[#181715] underline underline-offset-4 dark:text-[#F5F3EE]"
                >
                  Show all work
                </button>
              )}
            </div>
          ) : (
            /* Dynamic Justified Row Gallery */
            <div key={`portfolio-rows-${retryKey}`} className="w-full">
              {justifiedRows.map((row, rowIdx) => (
                <div
                  key={row.boxes.map((b) => b.item.id).join('_')}
                  className="flex items-start"
                  style={{
                    gap: `${GALLERY_GAP}px`,
                    marginBottom:
                      rowIdx === justifiedRows.length - 1
                        ? 0
                        : `${row.hasCaption ? 16 : GALLERY_GAP}px`,
                  }}
                >
                  {row.boxes.map(({ item, globalIndex, width, height }) => (
                    <figure
                      key={item.id}
                      className="group shrink-0"
                      style={{ width: `${width}px` }}
                    >
                      <button
                        type="button"
                        onClick={() => setLightboxIndex(globalIndex)}
                        style={{ width: `${width}px`, height: `${height}px` }}
                        className="block overflow-hidden text-left focus-visible:outline-2"
                      >
                        <EditorialImage
                          src={item.imageUrl}
                          alt={item.clientName || item.location || 'Selected photograph'}
                          loading={globalIndex < 6 ? 'eager' : 'lazy'}
                          className="h-full w-full"
                          imgClassName="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.02]"
                          onImageLoad={(natW, natH) =>
                            handleImageNaturalSize(item.id, item.width, item.height, natW, natH)
                          }
                          onImageError={reportImageError}
                        />
                      </button>
                      <figcaption>
                        <PhotoCaption clientName={item.clientName} location={item.location} />
                      </figcaption>
                    </figure>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <LightboxModal
        photos={lightboxPhotos}
        currentIndex={lightboxIndex}
        mode="portfolio"
        onClose={() => setLightboxIndex(null)}
        onNavigate={(next) => setLightboxIndex(next)}
      />
    </div>
  );
}

