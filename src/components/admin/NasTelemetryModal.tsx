import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Battery,
  BatteryCharging,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Cpu,
  HardDrive,
  Loader2,
  MemoryStick,
  RefreshCw,
  Server,
  Smartphone,
  Terminal,
  Thermometer,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { fetchAdminNasTelemetry, formatBytes } from '../../lib/api';
import type { NasTelemetryResponse } from '../../types';
import { useToast } from '../Toast';

interface NasTelemetryModalProps {
  open: boolean;
  onClose: () => void;
}

interface LatencyPoint {
  time: string;
  ms: number;
}

const TERMUX_SYSTEM_SNIPPET = `// Add to ~/nas-gateway/server.js (after your auth middleware)
// Safe on unrooted Android: wraps /sys/class/thermal & termux-battery-status in 2s try/catch fallbacks.
const os = require('os');
const fs = require('fs');
const { execFile } = require('child_process');

function readBatterySafe() {
  return new Promise((resolve) => {
    try {
      execFile('termux-battery-status', [], { timeout: 2000 }, (err, stdout) => {
        if (err || !stdout) return resolve(null);
        try {
          const b = JSON.parse(stdout);
          resolve({
            percentage: typeof b.percentage === 'number' ? b.percentage : null,
            status: b.status || null,
            plugged: b.plugged || null,
            health: b.health || null,
            temperatureC: typeof b.temperature === 'number' ? b.temperature : null,
          });
        } catch {
          resolve(null);
        }
      });
    } catch {
      resolve(null);
    }
  });
}

function readThermalsSafe() {
  const sensors = [];
  try {
    const base = '/sys/class/thermal';
    if (!fs.existsSync(base)) return sensors;
    const dirs = fs.readdirSync(base).filter((d) => d.startsWith('thermal_zone')).slice(0, 12);
    for (const dir of dirs) {
      try {
        const rawTemp = Number(fs.readFileSync(\`\${base}/\${dir}/temp\`, 'utf8').trim());
        if (!Number.isFinite(rawTemp) || rawTemp <= 0) continue;
        const celsius = rawTemp > 1000 ? rawTemp / 1000 : rawTemp;
        if (celsius < 5 || celsius > 130) continue;
        let label = dir;
        try {
          label = fs.readFileSync(\`\${base}/\${dir}/type\`, 'utf8').trim() || dir;
        } catch {}
        sensors.push({ label, celsius: Math.round(celsius * 10) / 10 });
      } catch {
        // Unrooted Android SELinux may block individual zones — skip cleanly
      }
    }
  } catch {}
  return sensors;
}

app.get('/api/system', requireAuth, async (req, res) => {
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = Math.max(0, totalMem - freeMem);
  const cpus = os.cpus() || [];
  const loadAvg = os.loadavg();
  const [battery, temperatures] = await Promise.all([
    readBatterySafe(),
    Promise.resolve(readThermalsSafe()),
  ]);

  res.json({
    hostname: os.hostname(),
    platform: os.platform(),
    arch: os.arch(),
    nodeVersion: process.version,
    uptimeSeconds: Math.floor(os.uptime()),
    processUptimeSeconds: Math.floor(process.uptime()),
    cpuCores: cpus.length || 1,
    cpuModel: cpus[0]?.model || null,
    loadAvg,
    memory: { totalBytes: totalMem, usedBytes: usedMem, freeBytes: freeMem },
    battery,
    temperatures,
  });
});`;

const FTP_QUEUE_SNIPPET = `// Drop-in 3-connection concurrency limiter for withFtp() in ~/nas-gateway/server.js
// Prevents simultaneous gallery thumbnail loads from hitting your Buffalo NAS FTP limit.
const FTP_MAX_CONCURRENT = 3;
let ftpActiveCount = 0;
const ftpWaitQueue = [];

function acquireFtpSlot() {
  return new Promise((resolve) => {
    if (ftpActiveCount < FTP_MAX_CONCURRENT) {
      ftpActiveCount++;
      resolve();
    } else {
      ftpWaitQueue.push(resolve);
    }
  });
}

function releaseFtpSlot() {
  const next = ftpWaitQueue.shift();
  if (next) next();
  else ftpActiveCount = Math.max(0, ftpActiveCount - 1);
}

// Wrap your existing withFtp(fn) body with acquireFtpSlot / releaseFtpSlot:
async function withFtp(fn) {
  await acquireFtpSlot();
  const client = new ftp.Client();
  try {
    await client.access({ host: NAS_HOST, user: NAS_USER, password: NAS_PASS, secure: false });
    return await fn(client);
  } finally {
    client.close();
    releaseFtpSlot();
  }
}`;

function formatUptime(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '—';
  const total = Math.max(0, Math.floor(seconds));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const mins = Math.floor((total % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m ${total % 60}s`;
}

function thermalColor(celsius: number): string {
  if (celsius >= 65) return '#B91C1C';
  if (celsius >= 48) return '#D97706';
  return '#15803D';
}

export function NasTelemetryModal({ open, onClose }: NasTelemetryModalProps) {
  const { showToast } = useToast();
  const [data, setData] = useState<NasTelemetryResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [autoPoll, setAutoPoll] = useState(true);
  const [latencyHistory, setLatencyHistory] = useState<LatencyPoint[]>([]);
  const [showHelpers, setShowHelpers] = useState(false);
  const [helperTab, setHelperTab] = useState<'system' | 'ftp'>('system');
  const [copiedTab, setCopiedTab] = useState<'system' | 'ftp' | null>(null);

  const loadTelemetry = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError('');
    try {
      const res = await fetchAdminNasTelemetry();
      setData(res);
      const stamp = new Date(res.checkedAt || Date.now()).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      setLatencyHistory((prev) => [...prev.slice(-14), { time: stamp, ms: res.health.latencyMs }]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach NAS telemetry endpoint');
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void loadTelemetry(false);
  }, [open, loadTelemetry]);

  useEffect(() => {
    if (!open || !autoPoll) return;
    const timer = window.setInterval(() => {
      void loadTelemetry(true);
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [open, autoPoll, loadTelemetry]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const isLocalFallback = data?.mode === 'local';
  const isOnline = Boolean(data?.health.online && data?.health.nasConnected);
  const termux = data?.termux;
  const storage = data?.storage;

  const totalTracked = storage?.totalBytes || 0;
  const originalsPct = totalTracked > 0 ? Math.round(((storage?.originalsBytes || 0) / totalTracked) * 100) : 0;
  const previewsPct = totalTracked > 0 ? Math.round(((storage?.previewsBytes || 0) / totalTracked) * 100) : 0;
  const portfolioPct = totalTracked > 0 ? Math.max(0, 100 - originalsPct - previewsPct) : 0;

  const handleCopySnippet = async (which: 'system' | 'ftp') => {
    const content = which === 'system' ? TERMUX_SYSTEM_SNIPPET : FTP_QUEUE_SNIPPET;
    try {
      await navigator.clipboard.writeText(content);
      setCopiedTab(which);
      showToast(
        which === 'system' ? 'Termux /api/system snippet copied' : 'withFtp() concurrency queue patch copied',
        'success'
      );
      window.setTimeout(() => setCopiedTab(null), 2200);
    } catch {
      showToast('Clipboard blocked by browser', 'error');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div onClick={onClose} className="fixed inset-0 bg-black/60 backdrop-blur-xs" />

      <div
        role="dialog"
        aria-modal="true"
        aria-label="Buffalo NAS and Termux Bridge Telemetry"
        className="relative z-10 flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden border border-[#DCD5CA] bg-[#FAF8F5] shadow-2xl dark:border-[#26262A] dark:bg-[#111113]"
      >
        {/* Top Modal Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E6E0D6] px-6 py-4 dark:border-[#26262A]">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center border border-[#DCD5CA] bg-[#F3EFE9] dark:border-[#2C2C32] dark:bg-[#18181B]">
              <Smartphone className="h-4.5 w-4.5 text-[#181715] dark:text-[#F5F3EE]" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="font-serif text-2xl font-normal text-[#181715] dark:text-[#F5F3EE]">
                  Buffalo NAS &amp; Termux Bridge
                </h2>
                <span
                  className={`inline-flex items-center gap-1.5 border px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider ${
                    isLocalFallback
                      ? 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300'
                      : isOnline
                        ? 'border-[#15803D]/35 bg-[#15803D]/10 text-[#15803D] dark:text-[#34D399]'
                        : 'border-[#9F4A54]/40 bg-[#9F4A54]/10 text-[#8A2F3A] dark:text-[#E18993]'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      isLocalFallback
                        ? 'bg-amber-500'
                        : isOnline
                          ? 'bg-[#15803D] dark:bg-[#34D399]'
                          : 'bg-[#9F4A54]'
                    }`}
                  />
                  {isLocalFallback ? 'Local Fallback' : isOnline ? 'Online' : 'Offline'}
                </span>
              </div>
              <p className="mt-0.5 font-mono text-[11px] text-[#6E685F] dark:text-[#9A958C]">
                {data ? `${data.gatewayUrl} · project: ${data.projectName}` : 'Connecting to gateway…'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setAutoPoll((v) => !v)}
              className={`inline-flex h-8 items-center gap-1.5 border px-2.5 font-mono text-[11px] transition-colors ${
                autoPoll
                  ? 'border-[#181715] bg-[#181715] text-[#FAF8F5] dark:border-[#F5F3EE] dark:bg-[#F5F3EE] dark:text-[#0B0B0C]'
                  : 'border-[#DCD5CA] text-[#6E685F] hover:text-[#181715] dark:border-[#2C2C32] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]'
              }`}
            >
              <Activity className="h-3 w-3" />
              <span>{autoPoll ? 'Live 10s' : 'Paused'}</span>
            </button>

            <button
              type="button"
              disabled={loading}
              onClick={() => void loadTelemetry(false)}
              className="inline-flex h-8 items-center gap-1.5 border border-[#DCD5CA] px-2.5 text-xs font-medium text-[#181715] transition-colors hover:bg-[#EFEAE2] disabled:opacity-45 dark:border-[#2C2C32] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close telemetry modal"
              className="inline-flex h-8 w-8 items-center justify-center border border-[#DCD5CA] text-[#6E685F] hover:bg-[#EFEAE2] hover:text-[#181715] dark:border-[#2C2C32] dark:text-[#9A958C] dark:hover:bg-[#1E1E22] dark:hover:text-[#F5F3EE]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5">
          {error && (
            <div className="border border-[#9F4A54]/40 bg-[#9F4A54]/8 px-4 py-3 text-xs text-[#8A2F3A] dark:text-[#E18993]">
              {error}
            </div>
          )}

          {loading && !data ? (
            <div className="flex min-h-[220px] flex-col items-center justify-center gap-2 text-xs text-[#6E685F] dark:text-[#9A958C]">
              <Loader2 className="h-5 w-5 animate-spin" />
              <span>Probing Buffalo NAS Gateway &amp; Termux bridge…</span>
            </div>
          ) : data ? (
            <>
              {/* Row 1: Live NAS Link Metrics */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="border border-[#E6E0D6] bg-[#F3EFE9]/45 p-3.5 dark:border-[#26262A] dark:bg-[#161619]">
                  <div className="flex items-center justify-between text-[11px] text-[#6E685F] dark:text-[#9A958C]">
                    <span>Gateway Link</span>
                    {data.health.online ? <Wifi className="h-3.5 w-3.5 text-[#15803D] dark:text-[#34D399]" /> : <WifiOff className="h-3.5 w-3.5 text-[#9F4A54]" />}
                  </div>
                  <p className="mt-2 font-mono text-lg font-medium tabular-nums text-[#181715] dark:text-[#F5F3EE]">
                    {data.health.online ? 'Connected' : 'Unreachable'}
                  </p>
                  <p className="mt-0.5 font-mono text-[10px] text-[#6E685F] dark:text-[#9A958C]">
                    NAS mount: {data.health.nasConnected ? 'mounted' : 'offline'}
                  </p>
                </div>

                <div className="border border-[#E6E0D6] bg-[#F3EFE9]/45 p-3.5 dark:border-[#26262A] dark:bg-[#161619]">
                  <div className="flex items-center justify-between text-[11px] text-[#6E685F] dark:text-[#9A958C]">
                    <span>Round-Trip Ping</span>
                    <Activity className="h-3.5 w-3.5" />
                  </div>
                  <p className="mt-2 font-mono text-lg font-medium tabular-nums text-[#181715] dark:text-[#F5F3EE]">
                    {data.health.latencyMs} ms
                  </p>
                  <p className="mt-0.5 font-mono text-[10px] text-[#6E685F] dark:text-[#9A958C]">
                    {data.health.itemsInRoot !== null ? `${data.health.itemsInRoot} root item(s)` : `status: ${data.health.status}`}
                  </p>
                </div>

                <div className="border border-[#E6E0D6] bg-[#F3EFE9]/45 p-3.5 dark:border-[#26262A] dark:bg-[#161619]">
                  <div className="flex items-center justify-between text-[11px] text-[#6E685F] dark:text-[#9A958C]">
                    <span>Tracked Storage</span>
                    <HardDrive className="h-3.5 w-3.5" />
                  </div>
                  <p className="mt-2 font-mono text-lg font-medium tabular-nums text-[#181715] dark:text-[#F5F3EE]">
                    {formatBytes(totalTracked)}
                  </p>
                  <p className="mt-0.5 font-mono text-[10px] text-[#6E685F] dark:text-[#9A958C]">
                    {storage?.photoCount ?? 0} gallery · {storage?.portfolioCount ?? 0} portfolio
                  </p>
                </div>

                <div className="border border-[#E6E0D6] bg-[#F3EFE9]/45 p-3.5 dark:border-[#26262A] dark:bg-[#161619]">
                  <div className="flex items-center justify-between text-[11px] text-[#6E685F] dark:text-[#9A958C]">
                    <span>API Secret</span>
                    <Server className="h-3.5 w-3.5" />
                  </div>
                  <p className="mt-2 font-mono text-lg font-medium text-[#181715] dark:text-[#F5F3EE]">
                    {data.configured ? 'Configured' : 'Local Disk'}
                  </p>
                  <p className="mt-0.5 font-mono text-[10px] text-[#6E685F] dark:text-[#9A958C]">
                    {data.configured ? 'NAS_API_KEY active' : 'Set NAS_API_KEY to enable'}
                  </p>
                </div>
              </div>

              {/* Row 2: D1 Storage Breakdown + Rolling Ping Latency Chart */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                <div className="border border-[#E6E0D6] bg-[#FAF8F5] p-4 lg:col-span-6 dark:border-[#26262A] dark:bg-[#141416]">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6E685F] dark:text-[#9A958C]">
                      D1 Storage Allocation
                    </h3>
                    <span className="font-mono text-xs tabular-nums text-[#181715] dark:text-[#F5F3EE]">
                      {formatBytes(totalTracked)}
                    </span>
                  </div>

                  {/* Stacked Allocation Bar */}
                  <div className="mt-3 flex h-2.5 w-full overflow-hidden bg-[#E6E0D6] dark:bg-[#26262A]">
                    <div
                      style={{ width: `${originalsPct}%` }}
                      className="h-full bg-[#181715] transition-all dark:bg-[#F5F3EE]"
                      title={`Clean Originals: ${formatBytes(storage?.originalsBytes || 0)}`}
                    />
                    <div
                      style={{ width: `${previewsPct}%` }}
                      className="h-full bg-[#6E685F] transition-all dark:bg-[#9A958C]"
                      title={`Watermarked Previews: ${formatBytes(storage?.previewsBytes || 0)}`}
                    />
                    <div
                      style={{ width: `${portfolioPct}%` }}
                      className="h-full bg-[#B79D7B] transition-all"
                      title={`Public Portfolio: ${formatBytes(storage?.portfolioBytes || 0)}`}
                    />
                  </div>

                  <div className="mt-4 grid grid-cols-3 gap-2 text-xs">
                    <div>
                      <div className="flex items-center gap-1.5 text-[11px] text-[#6E685F] dark:text-[#9A958C]">
                        <span className="h-2 w-2 bg-[#181715] dark:bg-[#F5F3EE]" />
                        <span>Originals</span>
                      </div>
                      <p className="mt-1 font-mono font-medium tabular-nums text-[#181715] dark:text-[#F5F3EE]">
                        {formatBytes(storage?.originalsBytes || 0)}
                      </p>
                    </div>
                    <div>
                      <div className="flex items-center gap-1.5 text-[11px] text-[#6E685F] dark:text-[#9A958C]">
                        <span className="h-2 w-2 bg-[#6E685F] dark:bg-[#9A958C]" />
                        <span>Previews</span>
                      </div>
                      <p className="mt-1 font-mono font-medium tabular-nums text-[#181715] dark:text-[#F5F3EE]">
                        {formatBytes(storage?.previewsBytes || 0)}
                      </p>
                    </div>
                    <div>
                      <div className="flex items-center gap-1.5 text-[11px] text-[#6E685F] dark:text-[#9A958C]">
                        <span className="h-2 w-2 bg-[#B79D7B]" />
                        <span>Portfolio</span>
                      </div>
                      <p className="mt-1 font-mono font-medium tabular-nums text-[#181715] dark:text-[#F5F3EE]">
                        {formatBytes(storage?.portfolioBytes || 0)}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Live Gateway Latency Sparkline */}
                <div className="border border-[#E6E0D6] bg-[#FAF8F5] p-4 lg:col-span-6 dark:border-[#26262A] dark:bg-[#141416]">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-[#6E685F] dark:text-[#9A958C]">
                      Gateway Ping Latency
                    </h3>
                    <span className="font-mono text-[11px] tabular-nums text-[#6E685F] dark:text-[#9A958C]">
                      {latencyHistory.length} sample{latencyHistory.length === 1 ? '' : 's'}
                    </span>
                  </div>
                  <div className="mt-2 h-24 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={latencyHistory} margin={{ top: 4, right: 6, left: -24, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(128,128,128,0.18)" vertical={false} />
                        <XAxis dataKey="time" tick={{ fontSize: 9, fill: '#888' }} tickLine={false} axisLine={false} />
                        <YAxis tick={{ fontSize: 9, fill: '#888' }} tickLine={false} axisLine={false} unit="ms" />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#141416',
                            borderColor: '#2C2C32',
                            fontSize: '11px',
                            color: '#F5F3EE',
                          }}
                          formatter={(value: unknown) => [`${String(value)} ms`, 'Latency']}
                        />
                        <Area
                          type="monotone"
                          dataKey="ms"
                          stroke="#B79D7B"
                          fill="#B79D7B"
                          fillOpacity={0.22}
                          strokeWidth={1.75}
                          isAnimationActive={false}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>

              {/* Row 3: Termux Phone Hardware Telemetry */}
              <div className="border border-[#E6E0D6] bg-[#FAF8F5] p-5 dark:border-[#26262A] dark:bg-[#141416]">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E6E0D6] pb-3 dark:border-[#26262A]">
                  <div className="flex items-center gap-2">
                    <Cpu className="h-4 w-4 text-[#181715] dark:text-[#F5F3EE]" />
                    <h3 className="font-serif text-xl font-normal text-[#181715] dark:text-[#F5F3EE]">
                      Termux Bridge Phone Hardware
                    </h3>
                  </div>
                  {termux?.available && (
                    <span className="font-mono text-[11px] text-[#6E685F] dark:text-[#9A958C]">
                      {[termux.hostname, termux.platform && termux.arch ? `${termux.platform}/${termux.arch}` : null, termux.nodeVersion]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  )}
                </div>

                {termux?.available ? (
                  <div className="mt-4 space-y-5">
                    {/* Hardware KPI Grid */}
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      {/* CPU Load */}
                      <div className="border border-[#E6E0D6] bg-[#F3EFE9]/35 p-3.5 dark:border-[#26262A] dark:bg-[#18181B]">
                        <div className="flex items-center justify-between text-[11px] text-[#6E685F] dark:text-[#9A958C]">
                          <span>CPU Load</span>
                          <Cpu className="h-3.5 w-3.5" />
                        </div>
                        <p className="mt-2 font-mono text-lg font-medium tabular-nums text-[#181715] dark:text-[#F5F3EE]">
                          {termux.cpuUsagePercent !== null && termux.cpuUsagePercent !== undefined
                            ? `${termux.cpuUsagePercent.toFixed(1)}%`
                            : termux.loadAvg
                              ? termux.loadAvg[0].toFixed(2)
                              : '—'}
                        </p>
                        {termux.loadAvg && (
                          <p className="mt-0.5 font-mono text-[10px] tabular-nums text-[#6E685F] dark:text-[#9A958C]">
                            1m/5m/15m: {termux.loadAvg.map((v) => v.toFixed(2)).join(' · ')}
                          </p>
                        )}
                        {termux.cpuUsagePercent !== null && termux.cpuUsagePercent !== undefined && (
                          <div className="mt-2 h-1.5 w-full overflow-hidden bg-[#E6E0D6] dark:bg-[#26262A]">
                            <div
                              className="h-full bg-[#181715] dark:bg-[#F5F3EE]"
                              style={{ width: `${Math.min(100, Math.max(2, termux.cpuUsagePercent))}%` }}
                            />
                          </div>
                        )}
                      </div>

                      {/* RAM */}
                      <div className="border border-[#E6E0D6] bg-[#F3EFE9]/35 p-3.5 dark:border-[#26262A] dark:bg-[#18181B]">
                        <div className="flex items-center justify-between text-[11px] text-[#6E685F] dark:text-[#9A958C]">
                          <span>Phone Memory (RAM)</span>
                          <MemoryStick className="h-3.5 w-3.5" />
                        </div>
                        <p className="mt-2 font-mono text-lg font-medium tabular-nums text-[#181715] dark:text-[#F5F3EE]">
                          {termux.memory ? `${termux.memory.usedPercent.toFixed(1)}%` : '—'}
                        </p>
                        <p className="mt-0.5 font-mono text-[10px] tabular-nums text-[#6E685F] dark:text-[#9A958C]">
                          {termux.memory
                            ? `${formatBytes(termux.memory.usedBytes)} / ${formatBytes(termux.memory.totalBytes)}`
                            : 'Not reported'}
                        </p>
                        {termux.memory && (
                          <div className="mt-2 h-1.5 w-full overflow-hidden bg-[#E6E0D6] dark:bg-[#26262A]">
                            <div
                              className="h-full bg-[#181715] dark:bg-[#F5F3EE]"
                              style={{ width: `${Math.min(100, Math.max(2, termux.memory.usedPercent))}%` }}
                            />
                          </div>
                        )}
                      </div>

                      {/* Battery */}
                      <div className="border border-[#E6E0D6] bg-[#F3EFE9]/35 p-3.5 dark:border-[#26262A] dark:bg-[#18181B]">
                        <div className="flex items-center justify-between text-[11px] text-[#6E685F] dark:text-[#9A958C]">
                          <span>Battery</span>
                          {termux.battery?.status?.toUpperCase().includes('CHARG') &&
                          !termux.battery?.status?.toUpperCase().includes('DISCHARG') ? (
                            <BatteryCharging className="h-3.5 w-3.5 text-[#15803D] dark:text-[#34D399]" />
                          ) : (
                            <Battery className="h-3.5 w-3.5" />
                          )}
                        </div>
                        <p className="mt-2 font-mono text-lg font-medium tabular-nums text-[#181715] dark:text-[#F5F3EE]">
                          {termux.battery?.percentage !== null && termux.battery?.percentage !== undefined
                            ? `${termux.battery.percentage}%`
                            : '—'}
                        </p>
                        <p className="mt-0.5 font-mono text-[10px] text-[#6E685F] dark:text-[#9A958C]">
                          {termux.battery
                            ? [
                                termux.battery.status,
                                termux.battery.temperatureC !== null ? `${termux.battery.temperatureC}°C` : null,
                                termux.battery.health,
                              ]
                                .filter(Boolean)
                                .join(' · ') || 'Available'
                            : 'Termux:API not reporting'}
                        </p>
                      </div>

                      {/* Uptime */}
                      <div className="border border-[#E6E0D6] bg-[#F3EFE9]/35 p-3.5 dark:border-[#26262A] dark:bg-[#18181B]">
                        <div className="flex items-center justify-between text-[11px] text-[#6E685F] dark:text-[#9A958C]">
                          <span>Uptime</span>
                          <Clock className="h-3.5 w-3.5" />
                        </div>
                        <p className="mt-2 font-mono text-lg font-medium tabular-nums text-[#181715] dark:text-[#F5F3EE]">
                          {formatUptime(termux.uptimeSeconds)}
                        </p>
                        <p className="mt-0.5 font-mono text-[10px] tabular-nums text-[#6E685F] dark:text-[#9A958C]">
                          Gateway proc: {formatUptime(termux.processUptimeSeconds)}
                        </p>
                      </div>
                    </div>

                    {/* Thermal Sensors Bar Chart (Recharts) */}
                    {termux.temperatures.length > 0 && (
                      <div className="border border-[#E6E0D6] p-4 dark:border-[#26262A]">
                        <div className="mb-3 flex items-center justify-between">
                          <div className="flex items-center gap-1.5 text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">
                            <Thermometer className="h-3.5 w-3.5" />
                            <span>Thermal Sensors (°C)</span>
                          </div>
                          <span className="font-mono text-[11px] tabular-nums text-[#6E685F] dark:text-[#9A958C]">
                            Peak: {Math.max(...termux.temperatures.map((t) => t.celsius)).toFixed(1)}°C
                          </span>
                        </div>
                        <div className="h-44 w-full">
                          <ResponsiveContainer width="100%" height="100%">
                            <BarChart
                              data={termux.temperatures}
                              margin={{ top: 6, right: 12, left: -16, bottom: 4 }}
                            >
                              <CartesianGrid strokeDasharray="3 3" stroke="rgba(128,128,128,0.18)" vertical={false} />
                              <XAxis
                                dataKey="label"
                                tick={{ fontSize: 10, fill: '#888' }}
                                tickLine={false}
                                axisLine={false}
                              />
                              <YAxis
                                domain={[0, 90]}
                                tick={{ fontSize: 10, fill: '#888' }}
                                tickLine={false}
                                axisLine={false}
                                unit="°C"
                              />
                              <Tooltip
                                contentStyle={{
                                  backgroundColor: '#141416',
                                  borderColor: '#2C2C32',
                                  fontSize: '11px',
                                  color: '#F5F3EE',
                                }}
                                formatter={(value: unknown) => [`${String(value)} °C`, 'Temperature']}
                              />
                              <Bar dataKey="celsius" radius={[2, 2, 0, 0]} isAnimationActive={false}>
                                {termux.temperatures.map((sensor) => (
                                  <Cell key={sensor.label} fill={thermalColor(sensor.celsius)} />
                                ))}
                              </Bar>
                            </BarChart>
                          </ResponsiveContainer>
                        </div>
                      </div>
                    )}

                    {/* Optional Phone / Mount Disk Usage */}
                    {termux.disk && (
                      <div className="border border-[#E6E0D6] p-3.5 dark:border-[#26262A]">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-[#6E685F] dark:text-[#9A958C]">
                            Host Disk {termux.disk.mount ? `(${termux.disk.mount})` : ''}
                          </span>
                          <span className="font-mono tabular-nums text-[#181715] dark:text-[#F5F3EE]">
                            {formatBytes(termux.disk.usedBytes)} / {formatBytes(termux.disk.totalBytes)} ({termux.disk.usedPercent}%)
                          </span>
                        </div>
                        <div className="mt-2 h-1.5 w-full overflow-hidden bg-[#E6E0D6] dark:bg-[#26262A]">
                          <div
                            className="h-full bg-[#181715] dark:bg-[#F5F3EE]"
                            style={{ width: `${Math.min(100, Math.max(2, termux.disk.usedPercent))}%` }}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="mt-4 border border-dashed border-[#DCD5CA] bg-[#F3EFE9]/40 p-5 text-xs dark:border-[#2C2C32] dark:bg-[#161619]">
                    <p className="font-medium text-[#181715] dark:text-[#F5F3EE]">
                      Phone hardware telemetry endpoint not yet enabled on Termux
                    </p>
                    <p className="mt-1.5 leading-relaxed text-[#6E685F] dark:text-[#9A958C]">
                      Your Buffalo NAS gateway is live and reporting connection health above, but{' '}
                      <code className="font-mono text-[#181715] dark:text-[#F5F3EE]">GET /api/system</code> is not
                      exposed on your Termux server yet. Expand the Termux setup helper below to add real CPU load,
                      RAM, battery, and unrooted-safe thermal readings in ~1 minute.
                    </p>
                  </div>
                )}
              </div>

              {/* Row 4: Collapsible Copyable Termux Gateway Snippets */}
              <div className="border border-[#E6E0D6] bg-[#FAF8F5] dark:border-[#26262A] dark:bg-[#141416]">
                <button
                  type="button"
                  onClick={() => setShowHelpers((v) => !v)}
                  className="flex w-full items-center justify-between px-4 py-3 text-left text-xs font-medium text-[#181715] transition-colors hover:bg-[#F3EFE9]/60 dark:text-[#F5F3EE] dark:hover:bg-[#1B1B1F]"
                >
                  <span className="inline-flex items-center gap-2">
                    <Terminal className="h-3.5 w-3.5 text-[#6E685F] dark:text-[#9A958C]" />
                    <span>Termux Gateway Snippets (/api/system Telemetry &amp; FTP Concurrency Queue)</span>
                  </span>
                  {showHelpers ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                </button>

                {showHelpers && (
                  <div className="border-t border-[#E6E0D6] p-4 dark:border-[#26262A]">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1 bg-[#F3EFE9] p-1 dark:bg-[#1A1A1E]">
                        <button
                          type="button"
                          onClick={() => setHelperTab('system')}
                          className={`px-3 py-1.5 text-[11px] font-medium transition-colors ${
                            helperTab === 'system'
                              ? 'bg-[#FAF8F5] text-[#181715] shadow-xs dark:bg-[#26262C] dark:text-[#F5F3EE]'
                              : 'text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]'
                          }`}
                        >
                          /api/system Telemetry (Unrooted Safe)
                        </button>
                        <button
                          type="button"
                          onClick={() => setHelperTab('ftp')}
                          className={`px-3 py-1.5 text-[11px] font-medium transition-colors ${
                            helperTab === 'ftp'
                              ? 'bg-[#FAF8F5] text-[#181715] shadow-xs dark:bg-[#26262C] dark:text-[#F5F3EE]'
                              : 'text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]'
                          }`}
                        >
                          withFtp() 3-Connection Queue
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => void handleCopySnippet(helperTab)}
                        className="inline-flex h-8 items-center gap-1.5 border border-[#DCD5CA] px-3 text-[11px] font-medium text-[#181715] hover:bg-[#EFEAE2] dark:border-[#2C2C32] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
                      >
                        {copiedTab === helperTab ? <Check className="h-3.5 w-3.5 text-[#15803D]" /> : <Copy className="h-3.5 w-3.5" />}
                        <span>{copiedTab === helperTab ? 'Copied' : 'Copy Snippet'}</span>
                      </button>
                    </div>

                    <pre className="max-h-64 overflow-auto border border-[#E6E0D6] bg-[#141416] p-3.5 font-mono text-[11px] leading-relaxed text-[#E9E4DB] dark:border-[#26262A]">
                      <code>{helperTab === 'system' ? TERMUX_SYSTEM_SNIPPET : FTP_QUEUE_SNIPPET}</code>
                    </pre>
                  </div>
                )}
              </div>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
