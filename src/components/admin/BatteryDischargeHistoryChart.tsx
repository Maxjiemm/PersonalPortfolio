import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Battery,
  BatteryCharging,
  BatteryWarning,
  RefreshCw,
} from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { fetchAdminNasTelemetry } from '../../lib/api';
import type { BatteryDischargeHistoryPoint, NasTelemetryResponse } from '../../types';

interface BatteryDischargeHistoryChartProps {
  /** When passed (e.g. from NasTelemetryModal), reuses live telemetry without extra fetches */
  telemetry?: NasTelemetryResponse | null;
  /** Compact embedded mode for the NAS Telemetry modal */
  compact?: boolean;
}

type HistoryRange = '24h' | '7d' | '30d' | 'all';

const RANGE_OPTIONS: Array<{ value: HistoryRange; label: string; ms: number | null }> = [
  { value: '24h', label: '24H', ms: 24 * 3_600_000 },
  { value: '7d', label: '7D', ms: 7 * 24 * 3_600_000 },
  { value: '30d', label: '30D', ms: 30 * 24 * 3_600_000 },
  { value: 'all', label: 'All', ms: null },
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

function formatAxisTime(tMs: number, spanMs: number): string {
  const d = new Date(tMs);
  if (spanMs <= 36 * 3_600_000) {
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function formatFullTimestamp(tMs: number): string {
  const d = new Date(tMs);
  return d.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatDurationShort(totalMinutes: number): string {
  const mins = Math.max(1, Math.round(totalMinutes));
  const days = Math.floor(mins / 1440);
  const hours = Math.floor((mins % 1440) / 60);
  const remMins = mins % 60;
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  if (hours > 0) return remMins > 0 ? `${hours}h ${remMins}m` : `${hours}h`;
  return `${remMins}m`;
}

function getChargingState(battery: NasTelemetryResponse['termux']['battery']): boolean | null {
  if (!battery) return null;
  const status = (battery.status || '').toUpperCase().trim();
  const plugged = (battery.plugged || '').toUpperCase().trim();
  if (status.includes('DISCHARG') || status.includes('NOT_CHARG')) return false;
  if (status.includes('CHARG') || status === 'FULL') return true;
  if (plugged === 'UNPLUGGED' || plugged === 'NONE') return false;
  if (plugged.includes('AC') || plugged.includes('USB') || plugged.includes('WIRELESS') || plugged.includes('PLUGGED')) {
    return true;
  }
  return null;
}

interface ChartDatum extends BatteryDischargeHistoryPoint {
  timeLabel: string;
  fullTime: string;
}

function CustomDischargeTooltip({
  active,
  payload,
  showBatteryOverlay,
}: {
  active?: boolean;
  payload?: Array<{ payload: ChartDatum }>;
  showBatteryOverlay: boolean;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0]?.payload;
  if (!point) return null;

  return (
    <div className="border border-[#2C2C32] bg-[#141416] px-3 py-2.5 text-xs text-[#F5F3EE] shadow-lg">
      <p className="font-mono text-[10px] text-[#9A958C]">{point.fullTime}</p>
      <div className="mt-1.5 space-y-1 font-mono tabular-nums">
        <p className="flex items-center justify-between gap-4">
          <span className="text-[#C4BEB4]">Huber Rate</span>
          <span className="font-semibold text-[#F5F3EE]">{point.ratePctPerHour.toFixed(1)} %/hr</span>
        </p>
        <p className="flex items-center justify-between gap-4">
          <span className="text-[#C4BEB4]">Battery Level</span>
          <span className={showBatteryOverlay ? 'font-semibold text-[#D4A359]' : 'text-[#E9E4DB]'}>
            {point.batteryPct}%
          </span>
        </p>
        <p className="flex items-center justify-between gap-4 text-[10px] text-[#9A958C]">
          <span>Fit Window</span>
          <span>{point.sampleCount} discharge pts</span>
        </p>
      </div>
    </div>
  );
}

export function BatteryDischargeHistoryChart({
  telemetry: externalTelemetry,
  compact = false,
}: BatteryDischargeHistoryChartProps) {
  const isDark = useIsDarkMode();
  const isControlled = externalTelemetry !== undefined;

  const [internalTelemetry, setInternalTelemetry] = useState<NasTelemetryResponse | null>(null);
  const [loading, setLoading] = useState(!isControlled);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [range, setRange] = useState<HistoryRange>('7d');
  const [showBatteryOverlay, setShowBatteryOverlay] = useState(true);

  const loadTelemetry = useCallback(async (silent = false) => {
    if (silent) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError('');
    try {
      const res = await fetchAdminNasTelemetry();
      setInternalTelemetry(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load battery telemetry');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (isControlled) return;
    void loadTelemetry(false);
    const timer = window.setInterval(() => {
      void loadTelemetry(true);
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [isControlled, loadTelemetry]);

  const data = isControlled ? externalTelemetry : internalTelemetry;
  const rawHistory = data?.batteryDischargeHistory ?? [];
  const batteryEstimate = data?.batteryEstimate ?? null;
  const termux = data?.termux;
  const chargingState = termux?.available ? getChargingState(termux.battery) : null;
  const liveBatteryPct =
    termux?.available && termux.battery?.percentage !== null && termux.battery?.percentage !== undefined
      ? Math.round(termux.battery.percentage)
      : null;

  const filteredHistory = useMemo(() => {
    const opt = RANGE_OPTIONS.find((r) => r.value === range);
    if (!opt || opt.ms === null) return rawHistory;
    const cutoff = Date.now() - opt.ms;
    return rawHistory.filter((pt) => pt.tMs >= cutoff);
  }, [rawHistory, range]);

  const chartData: ChartDatum[] = useMemo(() => {
    if (filteredHistory.length === 0) return [];
    const spanMs = filteredHistory[filteredHistory.length - 1].tMs - filteredHistory[0].tMs;
    return filteredHistory.map((pt) => ({
      ...pt,
      timeLabel: formatAxisTime(pt.tMs, spanMs),
      fullTime: formatFullTimestamp(pt.tMs),
    }));
  }, [filteredHistory]);

  const stats = useMemo(() => {
    if (filteredHistory.length === 0) {
      return { latestRate: null as number | null, avgRate: null as number | null, peakRate: null as number | null, sessions: 0 };
    }
    let sum = 0;
    let peak = -Infinity;
    const sessionSet = new Set<number>();
    for (const pt of filteredHistory) {
      sum += pt.ratePctPerHour;
      if (pt.ratePctPerHour > peak) peak = pt.ratePctPerHour;
      sessionSet.add(pt.sessionStartedAtMs);
    }
    return {
      latestRate: filteredHistory[filteredHistory.length - 1].ratePctPerHour,
      avgRate: Math.round((sum / filteredHistory.length) * 10) / 10,
      peakRate: Math.round(peak * 10) / 10,
      sessions: sessionSet.size,
    };
  }, [filteredHistory]);

  // Theme-synced editorial palette matching GalleryAnalyticsView
  const primaryStroke = isDark ? '#F5F3EE' : '#181715';
  const secondaryStroke = isDark ? '#D4A359' : '#9A6B2F';
  const gridStroke = isDark ? '#242429' : '#E6E0D6';
  const axisTickColor = isDark ? '#9A958C' : '#6E685F';

  const chartSection = (
    <div className={compact ? 'border border-[#E6E0D6] p-4 dark:border-[#26262A]' : 'border border-[#E6E0D6] bg-[#FAF8F5] p-5 dark:border-[#26262A] dark:bg-[#111113]'}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Activity className="h-3.5 w-3.5 text-[#181715] dark:text-[#F5F3EE]" />
          <div>
            <h3 className={compact ? 'text-xs font-medium text-[#181715] dark:text-[#F5F3EE]' : 'font-serif text-xl font-normal text-[#181715] dark:text-[#F5F3EE]'}>
              Historical Battery Discharge Rate (Huber Regression)
            </h3>
            {!compact && (
              <p className="mt-0.5 text-xs text-[#6E685F] dark:text-[#9A958C]">
                IRLS Huber decay rate (%/hr) recorded strictly during active discharging (2%–100%); excludes charging and dead states.
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowBatteryOverlay((v) => !v)}
            aria-pressed={showBatteryOverlay}
            className={`h-8 whitespace-nowrap shrink-0 border px-2.5 text-[11px] font-medium transition-colors ${
              showBatteryOverlay
                ? 'border-[#B79D7B] bg-[#B79D7B]/15 text-[#181715] dark:border-[#D4A359]/60 dark:bg-[#D4A359]/12 dark:text-[#F5F3EE]'
                : 'border-[#DCD5CA] text-[#6E685F] hover:text-[#181715] dark:border-[#2C2C32] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]'
            }`}
          >
            Overlay Battery %
          </button>

          <div
            role="group"
            aria-label="Battery discharge history time range"
            className="flex items-center gap-0.5 border border-[#DCD5CA] bg-[#F3EFE9] p-0.5 dark:border-[#2C2C32] dark:bg-[#18181B]"
          >
            {RANGE_OPTIONS.map((opt) => {
              const active = range === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setRange(opt.value)}
                  className={`whitespace-nowrap shrink-0 px-2 py-1 font-mono text-[11px] tabular-nums transition-colors ${
                    active
                      ? 'bg-[#181715] text-[#FAF8F5] dark:bg-[#F5F3EE] dark:text-[#0B0B0C]'
                      : 'text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Legend Bar */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#6E685F] dark:text-[#9A958C]">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-3.5 bg-[#181715] dark:bg-[#F5F3EE]" />
            <span>Discharge Rate (%/hr)</span>
          </span>
          {showBatteryOverlay && (
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-0.5 w-3.5 border-t border-dashed border-[#9A6B2F] dark:border-[#D4A359]" />
              <span>Battery Level (%)</span>
            </span>
          )}
          {stats.avgRate !== null && (
            <span className="font-mono tabular-nums">
              Avg: {stats.avgRate.toFixed(1)} %/hr
            </span>
          )}
        </div>
        <span className="font-mono tabular-nums">
          {filteredHistory.length} point{filteredHistory.length === 1 ? '' : 's'}
          {stats.sessions > 0 ? ` · ${stats.sessions} unplug session${stats.sessions === 1 ? '' : 's'}` : ''}
        </span>
      </div>

      {/* Recharts Line Chart */}
      {loading && !data ? (
        <div className={`flex ${compact ? 'h-48' : 'h-72'} items-center justify-center text-xs text-[#6E685F] dark:text-[#9A958C]`}>
          Loading Termux battery discharge history…
        </div>
      ) : chartData.length === 0 ? (
        <div className={`flex ${compact ? 'h-48' : 'h-72'} flex-col items-center justify-center border border-dashed border-[#DCD5CA] bg-[#F3EFE9]/35 px-6 text-center dark:border-[#2C2C32] dark:bg-[#161619]`}>
          {chargingState === true ? (
            <BatteryCharging className="h-5 w-5 text-[#15803D] dark:text-[#34D399]" />
          ) : (
            <Battery className="h-5 w-5 text-[#6E685F] dark:text-[#9A958C]" />
          )}
          <p className="mt-2.5 text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">
            {rawHistory.length > 0
              ? `No discharge points recorded in the last ${range.toUpperCase()}`
              : 'No Huber discharge points recorded yet'}
          </p>
          <p className="mt-1 max-w-md text-[11px] leading-relaxed text-[#6E685F] dark:text-[#9A958C]">
            {rawHistory.length > 0
              ? 'Switch the range to "All" to view earlier unplug sessions.'
              : chargingState === false && batteryEstimate
                ? `Phone is unplugged (${liveBatteryPct}%) — collecting live discharging points (${batteryEstimate.sampleCount} pt${batteryEstimate.sampleCount === 1 ? '' : 's'} so far). The first Huber curve point appears after a 1% drop over at least 1 minute.`
                : 'Your phone is currently charging or hasn’t completed a measured discharge drop yet. Data points are logged strictly while discharging (2%–100%).'}
          </p>
        </div>
      ) : (
        <div className={compact ? 'h-52 w-full' : 'h-72 w-full'}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={chartData} margin={{ top: 8, right: showBatteryOverlay ? 6 : 14, left: -12, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
              <XAxis
                dataKey="timeLabel"
                tick={{ fontSize: 10, fill: axisTickColor }}
                tickLine={false}
                axisLine={{ stroke: gridStroke }}
                minTickGap={24}
              />
              <YAxis
                yAxisId="rate"
                tick={{ fontSize: 10, fill: axisTickColor }}
                tickLine={false}
                axisLine={false}
                unit="%"
                domain={[0, (dataMax: number) => Math.max(10, Math.ceil(dataMax * 1.2))]}
              />
              {showBatteryOverlay && (
                <YAxis
                  yAxisId="pct"
                  orientation="right"
                  tick={{ fontSize: 10, fill: secondaryStroke }}
                  tickLine={false}
                  axisLine={false}
                  domain={[0, 100]}
                  unit="%"
                />
              )}
              <Tooltip
                content={<CustomDischargeTooltip showBatteryOverlay={showBatteryOverlay} />}
                cursor={{ stroke: axisTickColor, strokeWidth: 1, strokeDasharray: '3 3' }}
              />
              {stats.avgRate !== null && (
                <ReferenceLine
                  yAxisId="rate"
                  y={stats.avgRate}
                  stroke={axisTickColor}
                  strokeDasharray="4 4"
                  strokeOpacity={0.65}
                />
              )}
              <Line
                yAxisId="rate"
                type="monotone"
                dataKey="ratePctPerHour"
                name="Huber Discharge Rate (%/hr)"
                stroke={primaryStroke}
                strokeWidth={2}
                dot={{ r: chartData.length <= 24 ? 3 : 2, fill: primaryStroke, strokeWidth: 0 }}
                activeDot={{ r: 5, fill: primaryStroke, stroke: isDark ? '#111113' : '#FAF8F5', strokeWidth: 2 }}
                isAnimationActive={false}
              />
              {showBatteryOverlay && (
                <Line
                  yAxisId="pct"
                  type="monotone"
                  dataKey="batteryPct"
                  name="Battery %"
                  stroke={secondaryStroke}
                  strokeWidth={1.5}
                  strokeDasharray="4 3"
                  dot={false}
                  activeDot={{ r: 4, fill: secondaryStroke }}
                  isAnimationActive={false}
                />
              )}
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );

  if (compact) {
    return chartSection;
  }

  return (
    <div className="space-y-6">
      {/* Header Toolbar */}
      <div className="flex flex-col justify-between gap-4 border-b border-[#E6E0D6] pb-5 lg:flex-row lg:items-end dark:border-[#26262A]">
        <div>
          <p className="text-xs text-[#6E685F] dark:text-[#9A958C]">
            Termux Bridge Power Analytics · Discharging-Only IRLS Huber Regression
          </p>
          <h2 className="mt-1 font-serif text-3xl font-normal text-[#181715] dark:text-[#F5F3EE]">
            Phone Battery Discharge Rate
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex h-10 items-center gap-2 border border-[#DCD5CA] bg-[#F3EFE9]/60 px-3 font-mono text-xs tabular-nums text-[#181715] dark:border-[#2C2C32] dark:bg-[#161619] dark:text-[#F5F3EE]">
            {chargingState === true ? (
              <BatteryCharging className="h-3.5 w-3.5 text-[#15803D] dark:text-[#34D399]" />
            ) : chargingState === false && liveBatteryPct !== null && liveBatteryPct <= 30 ? (
              <BatteryWarning className="h-3.5 w-3.5 text-[#9F4A54] dark:text-[#E18993]" />
            ) : (
              <Battery className="h-3.5 w-3.5" />
            )}
            <span>
              {liveBatteryPct !== null ? `${liveBatteryPct}%` : '—'}
              {chargingState === true
                ? ' · Charging'
                : chargingState === false
                  ? batteryEstimate
                    ? ` · ~${formatDurationShort(batteryEstimate.remainingMinutes)} left`
                    : ' · Discharging'
                  : ' · Standby'}
            </span>
          </div>

          <button
            type="button"
            disabled={refreshing}
            onClick={() => void loadTelemetry(true)}
            aria-label="Refresh battery discharge history"
            className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[#DCD5CA] px-3 text-xs font-medium text-[#181715] whitespace-nowrap shrink-0 transition-colors hover:bg-[#EFEAE2] disabled:opacity-50 dark:border-[#2C2C32] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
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
          <p className="text-xs text-[#6E685F] dark:text-[#9A958C]">Latest Huber Rate</p>
          <p className="mt-1.5 font-mono text-2xl font-medium tabular-nums text-[#181715] dark:text-[#F5F3EE]">
            {stats.latestRate !== null ? `${stats.latestRate.toFixed(1)}%/hr` : '—'}
          </p>
        </div>
        <div className="px-5 py-4">
          <p className="text-xs text-[#6E685F] dark:text-[#9A958C]">Average ({range.toUpperCase()})</p>
          <p className="mt-1.5 font-mono text-2xl font-medium tabular-nums text-[#181715] dark:text-[#F5F3EE]">
            {stats.avgRate !== null ? `${stats.avgRate.toFixed(1)}%/hr` : '—'}
          </p>
        </div>
        <div className="px-5 py-4">
          <p className="text-xs text-[#6E685F] dark:text-[#9A958C]">Peak Drain ({range.toUpperCase()})</p>
          <p className="mt-1.5 font-mono text-2xl font-medium tabular-nums text-[#181715] dark:text-[#F5F3EE]">
            {stats.peakRate !== null ? `${stats.peakRate.toFixed(1)}%/hr` : '—'}
          </p>
        </div>
        <div className="px-5 py-4">
          <p className="text-xs text-[#6E685F] dark:text-[#9A958C]">Verified Discharge Pts</p>
          <p className="mt-1.5 font-mono text-2xl font-medium tabular-nums text-[#181715] dark:text-[#F5F3EE]">
            {filteredHistory.length}
          </p>
        </div>
      </div>

      {/* Main Recharts Line Chart */}
      {chartSection}

      {/* Recent Huber Discharge Observations Table */}
      {filteredHistory.length > 0 && (
        <div className="border border-[#E6E0D6] bg-[#FAF8F5] dark:border-[#26262A] dark:bg-[#111113]">
          <div className="flex items-center justify-between border-b border-[#E6E0D6] px-5 py-3.5 dark:border-[#26262A]">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6E685F] dark:text-[#9A958C]">
              Recent Huber Discharge Snapshots
            </h3>
            <span className="font-mono text-[11px] tabular-nums text-[#6E685F] dark:text-[#9A958C]">
              Latest {Math.min(12, filteredHistory.length)} of {filteredHistory.length}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#E6E0D6] bg-[#F3EFE9]/55 text-[10px] uppercase tracking-wider text-[#6E685F] dark:border-[#26262A] dark:bg-[#161619] dark:text-[#9A958C]">
                  <th className="px-5 py-2.5 font-medium">Timestamp</th>
                  <th className="px-5 py-2.5 font-medium">Huber Rate</th>
                  <th className="px-5 py-2.5 font-medium">Battery %</th>
                  <th className="px-5 py-2.5 font-medium text-right">Session Samples</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6E0D6] dark:divide-[#26262A]">
                {[...filteredHistory]
                  .reverse()
                  .slice(0, 12)
                  .map((pt) => (
                    <tr key={`${pt.tMs}-${pt.batteryPct}`}>
                      <td className="whitespace-nowrap px-5 py-2.5 font-mono text-[11px] tabular-nums text-[#6E685F] dark:text-[#9A958C]">
                        {formatFullTimestamp(pt.tMs)}
                      </td>
                      <td className="whitespace-nowrap px-5 py-2.5 font-mono font-medium tabular-nums text-[#181715] dark:text-[#F5F3EE]">
                        {pt.ratePctPerHour.toFixed(1)} %/hr
                      </td>
                      <td className="whitespace-nowrap px-5 py-2.5 font-mono tabular-nums text-[#181715] dark:text-[#F5F3EE]">
                        {pt.batteryPct}%
                      </td>
                      <td className="whitespace-nowrap px-5 py-2.5 text-right font-mono tabular-nums text-[#6E685F] dark:text-[#9A958C]">
                        {pt.sampleCount} pts
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
