import { useCallback, useEffect, useMemo, useState } from 'react';
import { Copy, ExternalLink, Eye, RefreshCw } from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { fetchGalleryViewsAnalytics } from '../../lib/api';
import type {
  AnalyticsRangeDays,
  GallerySummary,
  GalleryViewsAnalyticsResponse,
} from '../../types';
import { useToast } from '../Toast';

interface GalleryAnalyticsViewProps {
  galleries: GallerySummary[];
  initialGalleryId?: string;
  onManageGallery: (galleryId: string) => void;
}

const RANGE_OPTIONS: Array<{ value: AnalyticsRangeDays; label: string }> = [
  { value: 7, label: '7D' },
  { value: 14, label: '14D' },
  { value: 30, label: '30D' },
  { value: 90, label: '90D' },
];

function useIsDarkMode(): boolean {
  const [dark, setDark] = useState(() =>
    typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
  );

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    const update = () => setDark(root.classList.contains('dark'));
    update();
    const observer = new MutationObserver(update);
    observer.observe(root, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  return dark;
}

function formatLastVisit(iso: string | null): string {
  if (!iso) return 'No visits yet';
  const normalized = iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`;
  const parsed = new Date(normalized);
  if (Number.isNaN(parsed.getTime())) return iso;

  const diffMs = Date.now() - parsed.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  if (diffMins < 1) return 'Just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours}h ago`;

  return parsed.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: parsed.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined,
  });
}

export function GalleryAnalyticsView({
  galleries,
  initialGalleryId = 'all',
  onManageGallery,
}: GalleryAnalyticsViewProps) {
  const { showToast } = useToast();
  const isDark = useIsDarkMode();

  const [selectedGalleryId, setSelectedGalleryId] = useState<string>(initialGalleryId);
  const [days, setDays] = useState<AnalyticsRangeDays>(30);
  const [showUniqueLine, setShowUniqueLine] = useState(false);
  const [analytics, setAnalytics] = useState<GalleryViewsAnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (initialGalleryId) {
      setSelectedGalleryId(initialGalleryId);
    }
  }, [initialGalleryId]);

  const loadAnalytics = useCallback(
    async (silent = false) => {
      if (silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError('');
      try {
        const res = await fetchGalleryViewsAnalytics(selectedGalleryId, days);
        setAnalytics(res);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load gallery view analytics');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [selectedGalleryId, days]
  );

  useEffect(() => {
    void loadAnalytics(false);
  }, [loadAnalytics]);

  const activeGallery = useMemo(
    () => galleries.find((g) => g.id === selectedGalleryId) || null,
    [galleries, selectedGalleryId]
  );

  const copyProofingLink = async (slug: string, title: string) => {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    try {
      await navigator.clipboard.writeText(`${origin}/g/${slug}`);
      showToast(`Proofing link for "${title}" copied`, 'success');
    } catch {
      showToast('Clipboard blocked by browser', 'error');
    }
  };

  // Theme-synced editorial chart palette
  const primaryStroke = isDark ? '#F5F3EE' : '#181715';
  const secondaryStroke = isDark ? '#D4A359' : '#9A6B2F';
  const gridStroke = isDark ? '#242429' : '#E6E0D6';
  const axisTickColor = isDark ? '#9A958C' : '#6E685F';

  const hasAnyViewsInRange = (analytics?.summary.viewsInRange ?? 0) > 0;
  const xTickInterval = days <= 7 ? 0 : days <= 14 ? 1 : days <= 30 ? 4 : 13;

  return (
    <div className="space-y-6">
      {/* Header & Filter Toolbar */}
      <div className="flex flex-col justify-between gap-4 border-b border-[#E6E0D6] pb-5 lg:flex-row lg:items-end dark:border-[#26262A]">
        <div>
          <p className="text-xs text-[#6E685F] dark:text-[#9A958C]">
            Client Engagement · Private Proofing &amp; Delivery Visits
          </p>
          <h2 className="mt-1 font-serif text-3xl font-normal text-[#181715] dark:text-[#F5F3EE]">
            {activeGallery ? activeGallery.title : 'Client Gallery Views'}
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            aria-label="Filter analytics by client gallery"
            value={selectedGalleryId}
            onChange={(e) => setSelectedGalleryId(e.target.value)}
            className="h-10 max-w-[260px] rounded-lg border border-[#DCD5CA] bg-[#FAF8F5] px-3 text-xs font-medium text-[#181715] focus:border-[#181715] focus:outline-none dark:border-[#26262A] dark:bg-[#141416] dark:text-[#F5F3EE]"
          >
            <option value="all">All Client Galleries ({galleries.length})</option>
            {galleries.map((g) => (
              <option key={g.id} value={g.id}>
                {g.title} — {g.clientName}
              </option>
            ))}
          </select>

          <div
            role="group"
            aria-label="Select analytics time range"
            className="flex items-center gap-0.5 rounded-lg bg-[#F3EFE9] p-1 dark:bg-[#141416]"
          >
            {RANGE_OPTIONS.map((opt) => {
              const active = days === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setDays(opt.value)}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-medium font-mono tabular-nums whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? 'bg-[#FAF8F5] text-[#181715] shadow-xs dark:bg-[#242429] dark:text-[#F5F3EE]'
                      : 'text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            disabled={refreshing}
            onClick={() => void loadAnalytics(true)}
            aria-label="Refresh gallery views data"
            className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[#DCD5CA] px-3 text-xs font-medium text-[#181715] whitespace-nowrap shrink-0 transition-colors hover:bg-[#EFEAE2] disabled:opacity-50 dark:border-[#2C2C32] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="border border-[#9F4A54]/30 bg-[#9F4A54]/5 p-4 text-xs text-[#8A2F3A] dark:text-[#E18993]">
          {error}
        </div>
      )}

      {/* Flat Hairline-Divided 4-Metric Summary Strip */}
      <div className="grid grid-cols-2 divide-y divide-[#E6E0D6] border border-[#E6E0D6] bg-[#FAF8F5] sm:grid-cols-4 sm:divide-x sm:divide-y-0 dark:divide-[#26262A] dark:border-[#26262A] dark:bg-[#111113]">
        <div className="px-5 py-4">
          <p className="text-xs text-[#6E685F] dark:text-[#9A958C]">Views (Last {days}d)</p>
          <p className="mt-1.5 font-mono text-2xl font-medium tabular-nums text-[#181715] dark:text-[#F5F3EE]">
            {loading ? '—' : (analytics?.summary.viewsInRange ?? 0)}
          </p>
        </div>

        <div className="px-5 py-4">
          <p className="text-xs text-[#6E685F] dark:text-[#9A958C]">All-Time Views</p>
          <p className="mt-1.5 font-mono text-2xl font-medium tabular-nums text-[#181715] dark:text-[#F5F3EE]">
            {loading ? '—' : (analytics?.summary.totalViews ?? 0)}
          </p>
        </div>

        <div className="px-5 py-4">
          <p className="text-xs text-[#6E685F] dark:text-[#9A958C]">Unique Visitors ({days}d)</p>
          <p className="mt-1.5 font-mono text-2xl font-medium tabular-nums text-[#181715] dark:text-[#F5F3EE]">
            {loading ? '—' : (analytics?.summary.uniqueVisitors ?? 0)}
          </p>
        </div>

        <div className="px-5 py-4">
          <p className="text-xs text-[#6E685F] dark:text-[#9A958C]">Last Client Visit</p>
          <p className="mt-1.5 font-mono text-base font-medium tabular-nums leading-8 text-[#181715] dark:text-[#F5F3EE]">
            {loading ? '—' : formatLastVisit(analytics?.summary.lastViewedAt ?? null)}
          </p>
        </div>
      </div>

      {/* Primary Focal Anchor: Simple Recharts Line Chart */}
      <section className="border border-[#E6E0D6] bg-[#FAF8F5] p-5 sm:p-6 dark:border-[#26262A] dark:bg-[#111113]">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-serif text-xl font-normal text-[#181715] dark:text-[#F5F3EE]">
              Daily Gallery Views
            </h3>
            <p className="mt-0.5 text-xs text-[#6E685F] dark:text-[#9A958C]">
              {activeGallery
                ? `Tracking private visits to ${activeGallery.clientName}'s gallery over the last ${days} days`
                : `Combined client visits across all private galleries over the last ${days} days`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-4 text-xs text-[#6E685F] dark:text-[#9A958C]">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-0.5 w-3.5 bg-[#181715] dark:bg-[#F5F3EE]" />
                <span>Total Views</span>
              </span>
              {showUniqueLine && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-0.5 w-3.5 bg-[#9A6B2F] dark:bg-[#D4A359]" />
                  <span>Unique Sessions</span>
                </span>
              )}
            </div>

            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[#6E685F] select-none hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]">
              <input
                type="checkbox"
                checked={showUniqueLine}
                onChange={(e) => setShowUniqueLine(e.target.checked)}
                className="h-3.5 w-3.5 accent-[#181715] dark:accent-[#F5F3EE]"
              />
              <span>Compare unique visitors</span>
            </label>
          </div>
        </div>

        {loading ? (
          <div className="h-[300px] w-full animate-pulse bg-[#EFEAE2]/70 dark:bg-[#18181B]" />
        ) : (
          <div className="relative h-[300px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart
                data={analytics?.series || []}
                margin={{ top: 10, right: 16, left: -12, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={gridStroke} />
                <XAxis
                  dataKey="label"
                  interval={xTickInterval}
                  tick={{ fill: axisTickColor, fontSize: 11 }}
                  axisLine={{ stroke: gridStroke }}
                  tickLine={false}
                  dy={6}
                />
                <YAxis
                  allowDecimals={false}
                  domain={[0, (dataMax: number) => Math.max(4, dataMax + 1)]}
                  tick={{ fill: axisTickColor, fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  width={42}
                />
                <Tooltip
                  cursor={{ stroke: gridStroke, strokeWidth: 1 }}
                  content={({ active, payload }) => {
                    if (!active || !payload || payload.length === 0) return null;
                    const point = payload[0]?.payload as
                      | { date: string; label: string; views: number; uniqueVisitors: number }
                      | undefined;
                    if (!point) return null;
                    return (
                      <div className="rounded-lg border border-[#DCD5CA] bg-[#FAF8F5] px-3.5 py-2.5 text-xs shadow-lg dark:border-[#2C2C32] dark:bg-[#18181B]">
                        <p className="font-medium text-[#181715] dark:text-[#F5F3EE]">
                          {point.label} ({point.date})
                        </p>
                        <div className="mt-1.5 space-y-0.5 font-mono tabular-nums text-[#6E685F] dark:text-[#9A958C]">
                          <p>
                            Views:{' '}
                            <span className="font-semibold text-[#181715] dark:text-[#F5F3EE]">
                              {point.views}
                            </span>
                          </p>
                          <p>
                            Unique visitors:{' '}
                            <span className="font-semibold text-[#181715] dark:text-[#F5F3EE]">
                              {point.uniqueVisitors}
                            </span>
                          </p>
                        </div>
                      </div>
                    );
                  }}
                />
                <Line
                  type="monotone"
                  dataKey="views"
                  name="Total Views"
                  stroke={primaryStroke}
                  strokeWidth={2}
                  dot={days <= 14 ? { r: 3, fill: primaryStroke, strokeWidth: 0 } : false}
                  activeDot={{ r: 5, fill: primaryStroke, strokeWidth: 0 }}
                  isAnimationActive={false}
                />
                {showUniqueLine && (
                  <Line
                    type="monotone"
                    dataKey="uniqueVisitors"
                    name="Unique Visitors"
                    stroke={secondaryStroke}
                    strokeWidth={1.75}
                    strokeDasharray="4 3"
                    dot={false}
                    activeDot={{ r: 4, fill: secondaryStroke, strokeWidth: 0 }}
                    isAnimationActive={false}
                  />
                )}
              </LineChart>
            </ResponsiveContainer>

            {!hasAnyViewsInRange && (
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-4 text-center">
                <div className="pointer-events-auto max-w-sm rounded-lg border border-[#E6E0D6] bg-[#FAF8F5]/95 px-5 py-4 backdrop-blur-xs dark:border-[#26262A] dark:bg-[#141416]/95">
                  <Eye className="mx-auto h-4 w-4 text-[#6E685F] dark:text-[#9A958C]" />
                  <p className="mt-2 text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">
                    No client visits recorded in the last {days} days
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed text-[#6E685F] dark:text-[#9A958C]">
                    Views appear here automatically as soon as a client opens their proofing or delivery link.
                  </p>
                  {activeGallery && (
                    <button
                      type="button"
                      onClick={() => void copyProofingLink(activeGallery.slug, activeGallery.title)}
                      className="mt-3 inline-flex h-8 items-center gap-1.5 rounded-md bg-[#181715] px-3 text-[11px] font-medium text-[#FAF8F5] transition-colors hover:bg-[#312E2A] dark:bg-[#F5F3EE] dark:text-[#0B0B0C] dark:hover:bg-[#E2DFD7]"
                    >
                      <Copy className="h-3 w-3" />
                      <span>Copy Proofing Link</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Per-Gallery Breakdown Table */}
      <section className="border border-[#E6E0D6] bg-[#FAF8F5] dark:border-[#26262A] dark:bg-[#111113]">
        <div className="flex items-center justify-between border-b border-[#E6E0D6] px-5 py-4 dark:border-[#26262A]">
          <div>
            <h3 className="font-serif text-xl font-normal text-[#181715] dark:text-[#F5F3EE]">
              Breakdown by Client Gallery
            </h3>
            <p className="mt-0.5 text-xs text-[#6E685F] dark:text-[#9A958C]">
              Click any gallery row to isolate its trend line above
            </p>
          </div>
          {selectedGalleryId !== 'all' && (
            <button
              type="button"
              onClick={() => setSelectedGalleryId('all')}
              className="text-xs font-medium text-[#181715] underline underline-offset-4 hover:opacity-75 dark:text-[#F5F3EE]"
            >
              Show all galleries
            </button>
          )}
        </div>

        {loading ? (
          <div className="space-y-2 p-5">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-11 w-full animate-pulse bg-[#EFEAE2]/70 dark:bg-[#18181B]" />
            ))}
          </div>
        ) : !analytics || analytics.byGallery.length === 0 ? (
          <div className="px-5 py-12 text-center text-xs text-[#6E685F] dark:text-[#9A958C]">
            Create your first client gallery to start tracking client visits.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#E6E0D6] text-[11px] font-medium text-[#6E685F] dark:border-[#26262A] dark:text-[#9A958C]">
                  <th className="px-5 py-3 font-medium">Gallery &amp; Client</th>
                  <th className="px-4 py-3 text-right font-medium">Views ({days}d)</th>
                  <th className="px-4 py-3 text-right font-medium">All-Time</th>
                  <th className="px-4 py-3 text-right font-medium">Unique ({days}d)</th>
                  <th className="px-4 py-3 text-right font-medium">Liked</th>
                  <th className="px-4 py-3 font-medium">Last Viewed</th>
                  <th className="px-5 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6E0D6]/70 dark:divide-[#26262A]/70">
                {analytics.byGallery.map((row) => {
                  const isFocused = selectedGalleryId === row.galleryId;
                  return (
                    <tr
                      key={row.galleryId}
                      onClick={() =>
                        setSelectedGalleryId((curr) => (curr === row.galleryId ? 'all' : row.galleryId))
                      }
                      className={`cursor-pointer transition-colors ${
                        isFocused
                          ? 'bg-[#F3EFE9]/90 dark:bg-[#1A1A20]'
                          : 'hover:bg-[#F3EFE9]/45 dark:hover:bg-[#16161A]'
                      }`}
                    >
                      <td className="px-5 py-3.5">
                        <p className="font-medium text-[#181715] dark:text-[#F5F3EE]">{row.title}</p>
                        <p className="mt-0.5 text-[11px] text-[#6E685F] dark:text-[#9A958C]">
                          {row.clientName} · /g/{row.slug}
                        </p>
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono font-medium tabular-nums text-[#181715] dark:text-[#F5F3EE]">
                        {row.viewsInRange}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono tabular-nums text-[#6E685F] dark:text-[#9A958C]">
                        {row.totalViews}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono tabular-nums text-[#6E685F] dark:text-[#9A958C]">
                        {row.uniqueVisitors}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono tabular-nums text-[#6E685F] dark:text-[#9A958C]">
                        {row.likedPhotoCount}/{row.photoCount}
                      </td>
                      <td className="px-4 py-3.5 font-mono text-[11px] tabular-nums text-[#6E685F] dark:text-[#9A958C]">
                        {formatLastVisit(row.lastViewedAt)}
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <div
                          className="inline-flex items-center justify-end gap-1.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => void copyProofingLink(row.slug, row.title)}
                            title="Copy client proofing link"
                            aria-label={`Copy proofing link for ${row.title}`}
                            className="inline-flex h-8 items-center gap-1 rounded-md border border-[#DCD5CA] px-2.5 text-[11px] font-medium text-[#181715] whitespace-nowrap transition-colors hover:bg-[#EFEAE2] dark:border-[#2C2C32] dark:text-[#F5F3EE] dark:hover:bg-[#222228]"
                          >
                            <Copy className="h-3 w-3" />
                            <span>Copy</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onManageGallery(row.galleryId)}
                            className="inline-flex h-8 items-center gap-1 rounded-md border border-[#DCD5CA] px-2.5 text-[11px] font-medium text-[#181715] whitespace-nowrap transition-colors hover:bg-[#EFEAE2] dark:border-[#2C2C32] dark:text-[#F5F3EE] dark:hover:bg-[#222228]"
                          >
                            <span>Manage</span>
                            <ExternalLink className="h-3 w-3" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
