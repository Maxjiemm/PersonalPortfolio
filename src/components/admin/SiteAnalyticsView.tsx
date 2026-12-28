import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, RefreshCw } from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { fetchSiteAnalytics } from '../../lib/api';
import type { AnalyticsRangeDays, SiteAnalyticsResponse } from '../../types';
import { DottedWorldMap } from './DottedWorldMap';

const RANGE_OPTIONS: Array<{ value: AnalyticsRangeDays; label: string }> = [
  { value: 7, label: 'Last 7 days' },
  { value: 14, label: 'Last 14 days' },
  { value: 30, label: 'Last 30 days' },
  { value: 90, label: 'Last 90 days' },
];

function useIsDarkMode(): boolean {
  const [dark, setDark] = useState(
    () => typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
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

export function SiteAnalyticsView() {
  const isDark = useIsDarkMode();
  const [days, setDays] = useState<AnalyticsRangeDays>(7);
  const [data, setData] = useState<SiteAnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [hoveredCountry, setHoveredCountry] = useState<string | null>(null);

  const loadAnalytics = useCallback(
    async (silent = false) => {
      if (silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError('');
      try {
        const res = await fetchSiteAnalytics(days);
        setData(res);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load site analytics');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [days]
  );

  useEffect(() => {
    void loadAnalytics(false);
  }, [loadAnalytics]);

  const daily = data?.daily || [];
  const summary = data?.summary;
  const pages = data?.pages || [];
  const countries = data?.countries || [];
  const recentErrors = data?.recentErrors || [];

  const maxDailyVisits = useMemo(
    () => Math.max(4, ...daily.map((d) => d.visits)),
    [daily]
  );

  const maxDailyErrors = useMemo(
    () => Math.max(1, ...daily.map((d) => d.errors)),
    [daily]
  );

  const maxPageVisits = useMemo(
    () => Math.max(1, ...pages.map((p) => p.visits)),
    [pages]
  );

  const mappedCountries = useMemo(
    () => countries.filter((c) => c.code !== 'LOCAL' && c.code !== 'UNKNOWN'),
    [countries]
  );

  const onlyLocalOrUnknown = mappedCountries.length === 0 && countries.length > 0;

  const firstDayLabel = daily[0]?.label || '';
  const lastDayLabel = daily[daily.length - 1]?.label || '';

  const rangeLabel = `Last ${days} days`;

  const gridStroke = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(24,23,21,0.08)';
  const tickColor = isDark ? '#9A958C' : '#6E685F';
  const lineColor = isDark ? '#94A8F8' : '#3552B5';
  const tooltipBg = isDark ? '#141416' : '#FAF8F5';
  const tooltipBorder = isDark ? '#2C2C32' : '#E6E0D6';

  return (
    <div className="space-y-5">
      {/* Top Controls Bar */}
      <div className="flex flex-wrap items-center justify-end gap-2.5">
        <select
          value={days}
          onChange={(e) => setDays(Number(e.target.value) as AnalyticsRangeDays)}
          aria-label="Select analytics time window"
          className="h-9 rounded-lg border border-[#DCD5CA] bg-[#FAF8F5] px-3 pr-8 text-xs font-medium text-[#181715] focus:border-[#181715] focus:outline-none dark:border-[#2C2C32] dark:bg-[#141416] dark:text-[#F5F3EE] dark:focus:border-[#F5F3EE]"
        >
          {RANGE_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>

        <button
          type="button"
          onClick={() => void loadAnalytics(true)}
          disabled={loading || refreshing}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#DCD5CA] bg-[#F3EFE9] px-3.5 text-xs font-medium text-[#181715] transition-colors hover:bg-[#E8E2D8] disabled:opacity-50 dark:border-[#2C2C32] dark:bg-[#1E1E22] dark:text-[#F5F3EE] dark:hover:bg-[#28282E]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="border border-[#9F4A54]/30 bg-[#9F4A54]/5 px-4 py-3 text-xs text-[#8A2F3A] dark:border-[#E18993]/30 dark:text-[#E18993]"
        >
          {error}
        </div>
      )}

      {loading && !data ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[0, 1, 2, 3].map((idx) => (
              <div
                key={idx}
                className="h-28 animate-pulse rounded-xl border border-[#E6E0D6] bg-[#F3EFE9]/60 dark:border-[#26262A] dark:bg-[#141416]"
              />
            ))}
          </div>
          <div className="h-64 animate-pulse rounded-xl border border-[#E6E0D6] bg-[#F3EFE9]/60 dark:border-[#26262A] dark:bg-[#141416]" />
        </div>
      ) : (
        <>
          {/* Row 1: 4 Summary KPI Cards */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-[#E6E0D6] bg-[#FAF8F5] p-5 dark:border-[#26262A] dark:bg-[#111113]">
              <p className="text-xs text-[#6E685F] dark:text-[#9A958C]">Visits</p>
              <p className="mt-2 font-sans text-3xl font-semibold tabular-nums text-[#181715] dark:text-[#F5F3EE]">
                {summary?.totalVisits ?? 0}
              </p>
              <p className="mt-2 text-xs text-[#6E685F] dark:text-[#9A958C]">
                {summary && summary.uniqueVisitors > 0
                  ? `${summary.uniqueVisitors} unique ${summary.uniqueVisitors === 1 ? 'session' : 'sessions'}`
                  : `In the last ${days} days`}
              </p>
            </div>

            <div className="rounded-xl border border-[#E6E0D6] bg-[#FAF8F5] p-5 dark:border-[#26262A] dark:bg-[#111113]">
              <p className="text-xs text-[#6E685F] dark:text-[#9A958C]">Errors</p>
              <p className="mt-2 font-sans text-3xl font-semibold tabular-nums text-[#181715] dark:text-[#F5F3EE]">
                {summary?.totalErrors ?? 0}
              </p>
              <p className="mt-2 text-xs text-[#6E685F] dark:text-[#9A958C]">
                {(summary?.totalErrors ?? 0) === 0
                  ? 'No requests failed'
                  : `In the last ${days} days`}
              </p>
            </div>

            <div className="rounded-xl border border-[#E6E0D6] bg-[#FAF8F5] p-5 dark:border-[#26262A] dark:bg-[#111113]">
              <p className="text-xs text-[#6E685F] dark:text-[#9A958C]">Busiest day</p>
              <p className="mt-2 font-sans text-3xl font-semibold tabular-nums text-[#181715] dark:text-[#F5F3EE]">
                {summary?.busiestDay ? summary.busiestDay.label : '—'}
              </p>
              <p className="mt-2 text-xs text-[#6E685F] dark:text-[#9A958C]">
                {summary?.busiestDay
                  ? `${summary.busiestDay.visits} ${summary.busiestDay.visits === 1 ? 'visit' : 'visits'}`
                  : 'No visits yet'}
              </p>
            </div>

            <div className="rounded-xl border border-[#E6E0D6] bg-[#FAF8F5] p-5 dark:border-[#26262A] dark:bg-[#111113]">
              <p className="text-xs text-[#6E685F] dark:text-[#9A958C]">Countries</p>
              <p className="mt-2 font-sans text-3xl font-semibold tabular-nums text-[#181715] dark:text-[#F5F3EE]">
                {summary?.countriesCount ?? 0}
              </p>
              <p className="mt-2 text-xs text-[#6E685F] dark:text-[#9A958C]">
                {summary?.topCountry
                  ? `Top: ${summary.topCountry.name}`
                  : 'No country/region data yet'}
              </p>
            </div>
          </div>

          {/* Row 2: Visits by day + Errors by day */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Visits by day chart */}
            <section className="rounded-xl border border-[#E6E0D6] bg-[#FAF8F5] p-5 lg:col-span-7 dark:border-[#26262A] dark:bg-[#111113]">
              <div className="mb-4 flex items-center justify-between gap-2">
                <h2 className="text-xs font-semibold text-[#181715] dark:text-[#F5F3EE]">
                  Visits by day
                </h2>
                <span className="text-xs text-[#6E685F] dark:text-[#9A958C]">{rangeLabel}</span>
              </div>

              <div className="h-52 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={daily} margin={{ top: 8, right: 8, left: -24, bottom: 0 }}>
                    <defs>
                      <linearGradient id="siteVisitsFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={lineColor} stopOpacity={isDark ? 0.28 : 0.18} />
                        <stop offset="100%" stopColor={lineColor} stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid vertical={false} stroke={gridStroke} />
                    <XAxis
                      dataKey="label"
                      axisLine={false}
                      tickLine={false}
                      minTickGap={24}
                      tick={{ fill: tickColor, fontSize: 11 }}
                    />
                    <YAxis
                      allowDecimals={false}
                      domain={[0, maxDailyVisits]}
                      axisLine={false}
                      tickLine={false}
                      tick={{ fill: tickColor, fontSize: 11 }}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: tooltipBg,
                        borderColor: tooltipBorder,
                        borderRadius: '8px',
                        fontSize: '12px',
                        color: isDark ? '#F5F3EE' : '#181715',
                      }}
                      formatter={(value: unknown, name: unknown) => [
                        String(value ?? 0),
                        name === 'uniqueVisitors' ? 'Unique sessions' : 'Visits',
                      ]}
                    />
                    <Area
                      type="monotone"
                      dataKey="visits"
                      stroke={lineColor}
                      strokeWidth={2}
                      fill="url(#siteVisitsFill)"
                      activeDot={{ r: 4, fill: lineColor, strokeWidth: 0 }}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </section>

            {/* Errors by day status strip */}
            <section className="rounded-xl border border-[#E6E0D6] bg-[#FAF8F5] p-5 lg:col-span-5 dark:border-[#26262A] dark:bg-[#111113]">
              <div className="mb-4 flex items-center justify-between gap-2">
                <h2 className="text-xs font-semibold text-[#181715] dark:text-[#F5F3EE]">
                  Errors by day
                </h2>
                <span className="text-xs text-[#6E685F] dark:text-[#9A958C]">{rangeLabel}</span>
              </div>

              <div
                className="grid gap-1.5"
                style={{
                  gridTemplateColumns:
                    daily.length <= 14
                      ? `repeat(${Math.max(1, daily.length)}, minmax(0, 1fr))`
                      : 'repeat(15, minmax(0, 1fr))',
                }}
              >
                {daily.map((day) => {
                  const hasErrors = day.errors > 0;
                  const intensity = hasErrors ? Math.max(0.35, day.errors / maxDailyErrors) : 0;
                  return (
                    <div
                      key={day.date}
                      title={`${day.label}: ${day.errors} ${day.errors === 1 ? 'error' : 'errors'}`}
                      className={`rounded-sm transition-opacity hover:opacity-80 ${
                        daily.length <= 14 ? 'aspect-square' : 'h-5'
                      } ${
                        hasErrors
                          ? ''
                          : 'bg-[#E6E0D6]/85 dark:bg-[#242429]'
                      }`}
                      style={
                        hasErrors
                          ? {
                              backgroundColor: isDark
                                ? `rgba(225, 137, 147, ${0.4 + intensity * 0.6})`
                                : `rgba(159, 74, 84, ${0.35 + intensity * 0.65})`,
                            }
                          : undefined
                      }
                    />
                  );
                })}
              </div>

              <div className="mt-2.5 flex items-center justify-between text-xs text-[#6E685F] dark:text-[#9A958C]">
                <span>{firstDayLabel}</span>
                <span>{lastDayLabel}</span>
              </div>

              {(summary?.totalErrors ?? 0) === 0 ? (
                <div className="mt-5 flex items-center gap-2 text-xs text-[#6E685F] dark:text-[#9A958C]">
                  <CheckCircle2 className="h-4 w-4 text-[#15803D] dark:text-[#34D399]" />
                  <span>No errors so far</span>
                </div>
              ) : (
                <div className="mt-5 space-y-2 border-t border-[#E6E0D6] pt-3 dark:border-[#26262A]">
                  {recentErrors.slice(0, 4).map((errItem) => (
                    <div
                      key={`${errItem.path}-${errItem.statusCode}`}
                      className="flex items-center justify-between gap-3 text-xs"
                    >
                      <span className="truncate font-mono text-[#181715] dark:text-[#F5F3EE]">
                        {errItem.path}
                      </span>
                      <span className="shrink-0 font-mono tabular-nums text-[#8A2F3A] dark:text-[#E18993]">
                        {errItem.statusCode} · {errItem.count}×
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          {/* Row 3: Visited parts of the website */}
          <section className="rounded-xl border border-[#E6E0D6] bg-[#FAF8F5] p-5 dark:border-[#26262A] dark:bg-[#111113]">
            <div className="mb-4 flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold text-[#181715] dark:text-[#F5F3EE]">
                Pages &amp; sections visited
              </h2>
              <span className="text-xs text-[#6E685F] dark:text-[#9A958C]">
                {pages.length > 0 ? `${pages.length} routes` : rangeLabel}
              </span>
            </div>

            {pages.length === 0 ? (
              <p className="py-6 text-xs text-[#6E685F] dark:text-[#9A958C]">
                No page visits recorded in this window yet. Open your portfolio or share a gallery link to start
                collecting visit stats.
              </p>
            ) : (
              <div className="space-y-2.5">
                {pages.map((page) => {
                  const barPct = Math.max(4, Math.round((page.visits / maxPageVisits) * 100));
                  return (
                    <div key={page.path} className="space-y-1.5">
                      <div className="flex items-center justify-between gap-4 text-xs">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="shrink-0 font-medium text-[#181715] dark:text-[#F5F3EE]">
                            {page.section}
                          </span>
                          <span className="truncate font-mono text-[#6E685F] dark:text-[#9A958C]">
                            {page.path}
                          </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-3 font-mono tabular-nums text-[#6E685F] dark:text-[#9A958C]">
                          <span>
                            {page.visits} {page.visits === 1 ? 'visit' : 'visits'}
                          </span>
                          <span className="hidden sm:inline">{page.uniqueVisitors} uniq</span>
                          <span className="w-10 text-right text-[#181715] dark:text-[#F5F3EE]">
                            {page.sharePct}%
                          </span>
                        </div>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#EFEAE2] dark:bg-[#1E1E22]">
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{
                            width: `${barPct}%`,
                            backgroundColor: lineColor,
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Row 4: Visits by country */}
          <section className="rounded-xl border border-[#E6E0D6] bg-[#FAF8F5] p-5 dark:border-[#26262A] dark:bg-[#111113]">
            <div className="mb-4 flex items-center justify-between gap-2">
              <h2 className="text-xs font-semibold text-[#181715] dark:text-[#F5F3EE]">
                Visits by country
              </h2>
              <span className="text-xs text-[#6E685F] dark:text-[#9A958C]">{rangeLabel}</span>
            </div>

            <div className="grid grid-cols-1 items-center gap-6 lg:grid-cols-12">
              <div className="lg:col-span-8">
                <DottedWorldMap
                  countries={countries}
                  hoveredCode={hoveredCountry}
                  onHoverCountry={setHoveredCountry}
                  isDark={isDark}
                />
              </div>

              <div className="lg:col-span-4">
                {countries.length === 0 ? (
                  <p className="text-xs text-[#6E685F] dark:text-[#9A958C]">
                    No country visits recorded in this window.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {countries.slice(0, 8).map((c) => {
                      const active = hoveredCountry === c.code;
                      return (
                        <div
                          key={c.code}
                          onMouseEnter={() => setHoveredCountry(c.code)}
                          onMouseLeave={() => setHoveredCountry(null)}
                          className={`flex items-center justify-between gap-3 rounded-md px-2.5 py-1.5 text-xs transition-colors ${
                            active
                              ? 'bg-[#EFEAE2] dark:bg-[#1E1E22]'
                              : 'hover:bg-[#F3EFE9] dark:hover:bg-[#18181C]'
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="shrink-0 font-mono text-xs uppercase text-[#6E685F] dark:text-[#9A958C]">
                              {c.code === 'LOCAL' ? 'LOC' : c.code === 'UNKNOWN' ? 'UNK' : c.code}
                            </span>
                            <span className="truncate text-[#181715] dark:text-[#F5F3EE]">
                              {c.name}
                            </span>
                          </div>
                          <div className="flex shrink-0 items-center gap-2.5 font-mono tabular-nums text-[#6E685F] dark:text-[#9A958C]">
                            <span>{c.visits}</span>
                            <span className="w-9 text-right text-[#181715] dark:text-[#F5F3EE]">
                              {c.sharePct}%
                            </span>
                          </div>
                        </div>
                      );
                    })}

                    {onlyLocalOrUnknown && (
                      <p className="pt-2 text-xs leading-relaxed text-[#6E685F] dark:text-[#9A958C]">
                        Live country pins light up automatically once deployed on Cloudflare Workers via{' '}
                        <code className="font-mono">request.cf.country</code>.
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
