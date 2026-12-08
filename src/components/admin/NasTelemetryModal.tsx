import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  Battery,
  BatteryCharging,
  BatteryWarning,
  Bell,
  BellOff,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Cpu,
  HardDrive,
  Info,
  Loader2,
  Mail,
  MemoryStick,
  RefreshCw,
  Send,
  Server,
  ShieldCheck,
  SlidersHorizontal,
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
import {
  fetchAdminNasTelemetry,
  formatBytes,
  sendAdminNasTestAlert,
  updateAdminNasAlertConfig,
} from '../../lib/api';
import { TERMUX_CHUNK_UPLOAD_SNIPPET } from '../../lib/nasSnippets';
import type { NasActiveAlert, NasAlertConfig, NasAlertLogItem, NasTelemetryResponse } from '../../types';
import { useToast } from '../Toast';
import { BatteryDischargeHistoryChart } from './BatteryDischargeHistoryChart';

interface NasTelemetryModalProps {
  open: boolean;
  onClose: () => void;
  onTelemetryUpdated?: (telemetry: NasTelemetryResponse) => void;
}

interface LatencyPoint {
  time: string;
  ms: number;
}

type ViewMode = 'simple' | 'advanced';
type HelperTab = 'system' | 'ftp' | 'chunks' | 'watchdog';

const VIEW_MODE_STORAGE_KEY = 'mwac_nas_view_mode';

const DEFAULT_ALERT_FORM: NasAlertConfig = {
  enabled: true,
  recipientEmail: 'maxim.klinkhamer@gmail.com',
  lowBatteryPercent: 30,
  criticalBatteryPercent: 15,
  notifyWhenUnplugged: true,
  tempWarningC: 48,
  tempCriticalC: 60,
  cpuWarningPercent: 85,
  memoryWarningPercent: 90,
  diskWarningPercent: 90,
  notifyOnNasOffline: true,
  cooldownMinutes: 30,
};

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
// Tip: Also set res.setHeader('Cache-Control', 'no-store') on 404 image responses so Cloudflare never caches missing files.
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

const WATCHDOG_SNIPPET = `# Run this inside Termux (e.g. in a tmux/screen tab or cron) to trigger 24/7 email alerts
# even when your browser admin dashboard is closed.
# Replace https://maxwithacamera.date with your live domain if different.

cd ~/nas-gateway && source .env
while true; do
  curl -fsS -X POST "https://maxwithacamera.date/api/nas/watchdog" \\
    -H "Authorization: Bearer \${PROJECT_1_KEY}" \\
    -H "Content-Type: application/json" >/dev/null 2>&1 || true
  sleep 300
done`;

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
  if (celsius >= 60) return '#B91C1C';
  if (celsius >= 48) return '#D97706';
  return '#15803D';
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

function getPeakThermal(termux: NasTelemetryResponse['termux'] | undefined): { celsius: number; label: string } | null {
  if (!termux?.available) return null;
  let peak: { celsius: number; label: string } | null = null;
  for (const s of termux.temperatures || []) {
    if (Number.isFinite(s.celsius) && (!peak || s.celsius > peak.celsius)) {
      peak = { celsius: s.celsius, label: s.label };
    }
  }
  const batTemp = termux.battery?.temperatureC;
  if (batTemp !== null && batTemp !== undefined && Number.isFinite(batTemp)) {
    if (!peak || batTemp > peak.celsius) {
      peak = { celsius: batTemp, label: 'Battery' };
    }
  }
  return peak;
}

function formatDurationLeft(totalMinutes: number): string {
  const mins = Math.max(1, Math.round(totalMinutes));
  const days = Math.floor(mins / 1440);
  const hours = Math.floor((mins % 1440) / 60);
  const remMins = mins % 60;
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  if (hours > 0) return remMins > 0 ? `${hours}h ${remMins}m` : `${hours}h`;
  return `${remMins}m`;
}

function formatDieTime(iso: string): string {
  const target = new Date(iso);
  if (Number.isNaN(target.getTime())) return '';
  const now = new Date();
  const timeStr = target.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const sameDay =
    target.getFullYear() === now.getFullYear() &&
    target.getMonth() === now.getMonth() &&
    target.getDate() === now.getDate();
  if (sameDay) return timeStr;
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  const isTomorrow =
    target.getFullYear() === tomorrow.getFullYear() &&
    target.getMonth() === tomorrow.getMonth() &&
    target.getDate() === tomorrow.getDate();
  if (isTomorrow) return `tmrw ${timeStr}`;
  return `${target.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${timeStr}`;
}

function formatLogTimestamp(iso: string): string {
  const parsed = new Date(iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function AlertRow({ alert }: { alert: NasActiveAlert }) {
  const isCritical = alert.severity === 'critical';
  const isWarning = alert.severity === 'warning';

  const containerClass = isCritical
    ? 'border-[#9F4A54]/50 bg-[#9F4A54]/8 dark:border-[#E18993]/40 dark:bg-[#9F4A54]/14'
    : isWarning
      ? 'border-amber-600/45 bg-amber-500/8 dark:border-amber-400/40 dark:bg-amber-500/12'
      : 'border-[#DCD5CA] bg-[#F3EFE9]/70 dark:border-[#2C2C32] dark:bg-[#18181C]';

  const labelClass = isCritical
    ? 'text-[#8A2F3A] dark:text-[#E18993]'
    : isWarning
      ? 'text-amber-800 dark:text-amber-300'
      : 'text-[#6E685F] dark:text-[#9A958C]';

  return (
    <div className={`border px-4 py-3 ${containerClass}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className={`inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider ${labelClass}`}>
          {isCritical ? (
            <AlertOctagon className="h-3.5 w-3.5 shrink-0" />
          ) : isWarning ? (
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <Info className="h-3.5 w-3.5 shrink-0" />
          )}
          <span>{isCritical ? 'Critical' : isWarning ? 'Warning' : 'Notice'}</span>
          <span className="opacity-50">·</span>
          <span className="tabular-nums">{alert.metricValue}</span>
        </div>
        <span className="font-mono text-[10px] text-[#6E685F] dark:text-[#9A958C]">
          Rule: {alert.thresholdLabel}
        </span>
      </div>
      <p className="mt-1 text-xs font-semibold text-[#181715] dark:text-[#F5F3EE]">{alert.title}</p>
      <p className="mt-0.5 text-xs leading-relaxed text-[#4A4640] dark:text-[#C4BEB4]">{alert.message}</p>
    </div>
  );
}

export function NasTelemetryModal({ open, onClose, onTelemetryUpdated }: NasTelemetryModalProps) {
  const { showToast } = useToast();
  const [viewMode, setViewMode] = useState<ViewMode>(() => {
    try {
      const saved = window.localStorage.getItem(VIEW_MODE_STORAGE_KEY);
      return saved === 'advanced' ? 'advanced' : 'simple';
    } catch {
      return 'simple';
    }
  });
  const [data, setData] = useState<NasTelemetryResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [autoPoll, setAutoPoll] = useState(true);
  const [latencyHistory, setLatencyHistory] = useState<LatencyPoint[]>([]);
  const [showHelpers, setShowHelpers] = useState(false);
  const [helperTab, setHelperTab] = useState<HelperTab>('system');
  const [copiedTab, setCopiedTab] = useState<HelperTab | null>(null);

  // Alert configuration form state
  const [alertForm, setAlertForm] = useState<NasAlertConfig>(DEFAULT_ALERT_FORM);
  const [formDirty, setFormDirty] = useState(false);
  const [savingAlerts, setSavingAlerts] = useState(false);
  const [sendingTest, setSendingTest] = useState(false);

  const handleChangeViewMode = (mode: ViewMode) => {
    setViewMode(mode);
    try {
      window.localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode);
    } catch {
      // ignore storage errors
    }
  };

  const loadTelemetry = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setError('');
      try {
        const res = await fetchAdminNasTelemetry();
        setData(res);
        onTelemetryUpdated?.(res);
        if (res.alertConfig && !formDirty) {
          setAlertForm(res.alertConfig);
        }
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
    },
    [formDirty, onTelemetryUpdated]
  );

  useEffect(() => {
    if (!open) return;
    setFormDirty(false);
    void loadTelemetry(false);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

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
  const batteryEstimate = data?.batteryEstimate ?? null;
  const alerts = data?.alerts || [];
  const recentAlerts: NasAlertLogItem[] = data?.recentAlerts || [];
  const emailConfigured = Boolean(data?.emailConfigured);

  const totalTracked = storage?.totalBytes || 0;
  const originalsPct = totalTracked > 0 ? Math.round(((storage?.originalsBytes || 0) / totalTracked) * 100) : 0;
  const previewsPct = totalTracked > 0 ? Math.round(((storage?.previewsBytes || 0) / totalTracked) * 100) : 0;
  const portfolioPct = totalTracked > 0 ? Math.max(0, 100 - originalsPct - previewsPct) : 0;

  const chargingState = termux?.available ? getChargingState(termux.battery) : null;
  const batteryPct =
    termux?.available && termux.battery?.percentage !== null && termux.battery?.percentage !== undefined
      ? Math.round(termux.battery.percentage)
      : null;
  const isUnpluggedLow =
    batteryPct !== null && chargingState === false && batteryPct <= alertForm.lowBatteryPercent;
  const peakThermal = getPeakThermal(termux);
  const isTempCritical = peakThermal !== null && peakThermal.celsius >= alertForm.tempCriticalC;
  const isTempWarning = peakThermal !== null && peakThermal.celsius >= alertForm.tempWarningC;

  const updateField = <K extends keyof NasAlertConfig>(key: K, value: NasAlertConfig[K]) => {
    setFormDirty(true);
    setAlertForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleSaveAlertConfig = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setSavingAlerts(true);
    try {
      const res = await updateAdminNasAlertConfig(alertForm);
      setAlertForm(res.alertConfig);
      setFormDirty(false);
      showToast('Alert thresholds and email settings saved', 'success');
      await loadTelemetry(true);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save alert settings', 'error');
    } finally {
      setSavingAlerts(false);
    }
  };

  const handleSendTestAlert = async () => {
    setSendingTest(true);
    try {
      if (formDirty) {
        const saved = await updateAdminNasAlertConfig(alertForm);
        setAlertForm(saved.alertConfig);
        setFormDirty(false);
      }
      const res = await sendAdminNasTestAlert();
      setData((prev) => (prev ? { ...prev, recentAlerts: res.recentAlerts } : prev));
      if (res.emailStatus === 'sent') {
        showToast(`Test alert email sent to ${res.recipientEmail}`, 'success');
      } else if (res.emailStatus === 'not_configured') {
        showToast('RESEND_API_KEY is not set on the server yet — add it to enable email delivery', 'error');
      } else {
        showToast('Resend rejected the test email — verify RESEND_API_KEY and RESEND_FROM_EMAIL', 'error');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to send test alert email', 'error');
    } finally {
      setSendingTest(false);
    }
  };

  const handleCopySnippet = async (which: HelperTab) => {
    const content =
      which === 'system'
        ? TERMUX_SYSTEM_SNIPPET
        : which === 'ftp'
          ? FTP_QUEUE_SNIPPET
          : which === 'chunks'
            ? TERMUX_CHUNK_UPLOAD_SNIPPET
            : WATCHDOG_SNIPPET;
    try {
      await navigator.clipboard.writeText(content);
      setCopiedTab(which);
      showToast(
        which === 'system'
          ? 'Termux /api/system snippet copied'
          : which === 'ftp'
            ? 'withFtp() concurrency queue patch copied'
            : which === 'chunks'
              ? 'Termux /api/upload-chunk snippet copied'
              : '24/7 Termux watchdog script copied',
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
            <div className="flex h-10 w-10 shrink-0 items-center justify-center border border-[#DCD5CA] bg-[#F3EFE9] dark:border-[#2C2C32] dark:bg-[#18181B]">
              <Smartphone className="h-4.5 w-4.5 text-[#181715] dark:text-[#F5F3EE]" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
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
                  {isOnline || isLocalFallback ? <Wifi className="h-2.5 w-2.5" /> : <WifiOff className="h-2.5 w-2.5" />}
                  {isLocalFallback ? 'Local Fallback' : isOnline ? 'Online' : 'Offline'}
                </span>
              </div>
              <p className="mt-0.5 font-mono text-[11px] text-[#6E685F] dark:text-[#9A958C]">
                {data ? `${data.gatewayUrl} · project: ${data.projectName}` : 'Connecting to gateway…'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Simple / Advanced View Mode Segmented Control */}
            <div
              role="group"
              aria-label="Telemetry detail level"
              className="inline-flex h-8 shrink-0 items-center border border-[#DCD5CA] bg-[#F3EFE9] p-0.5 dark:border-[#2C2C32] dark:bg-[#18181B]"
            >
              <button
                type="button"
                onClick={() => handleChangeViewMode('simple')}
                aria-pressed={viewMode === 'simple'}
                className={`h-full whitespace-nowrap px-2.5 text-[11px] font-medium transition-colors ${
                  viewMode === 'simple'
                    ? 'bg-[#181715] text-[#FAF8F5] dark:bg-[#F5F3EE] dark:text-[#0B0B0C]'
                    : 'text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]'
                }`}
              >
                Simple
              </button>
              <button
                type="button"
                onClick={() => handleChangeViewMode('advanced')}
                aria-pressed={viewMode === 'advanced'}
                className={`h-full whitespace-nowrap px-2.5 text-[11px] font-medium transition-colors ${
                  viewMode === 'advanced'
                    ? 'bg-[#181715] text-[#FAF8F5] dark:bg-[#F5F3EE] dark:text-[#0B0B0C]'
                    : 'text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]'
                }`}
              >
                Advanced
              </button>
            </div>

            <button
              type="button"
              onClick={() => setAutoPoll((v) => !v)}
              className={`inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap border px-2.5 font-mono text-[11px] transition-colors ${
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
              className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap border border-[#DCD5CA] px-2.5 text-xs font-medium text-[#181715] transition-colors hover:bg-[#EFEAE2] disabled:opacity-45 dark:border-[#2C2C32] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close telemetry modal"
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center border border-[#DCD5CA] text-[#6E685F] hover:bg-[#EFEAE2] hover:text-[#181715] dark:border-[#2C2C32] dark:text-[#9A958C] dark:hover:bg-[#1E1E22] dark:hover:text-[#F5F3EE]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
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
              {/* Active Warnings & Health Summary (Always visible in both Simple & Advanced) */}
              {alerts.length > 0 ? (
                <div className="space-y-2.5">
                  {alerts.map((alert) => (
                    <AlertRow key={alert.code} alert={alert} />
                  ))}
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2 border border-[#15803D]/30 bg-[#15803D]/8 px-4 py-2.5 text-xs text-[#15803D] dark:border-[#34D399]/30 dark:bg-[#34D399]/10 dark:text-[#34D399]">
                  <span className="inline-flex items-center gap-2 font-medium">
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    <span>All monitored NAS &amp; Termux health checks are nominal</span>
                  </span>
                  <span className="font-mono text-[10px] opacity-80">
                    Checked {new Date(data.checkedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                  </span>
                </div>
              )}

              {/* ================================================================
                  SIMPLE VIEW — Essential Status + Quick Email Alert Controls
              ================================================================ */}
              {viewMode === 'simple' ? (
                <>
                  {/* 4 Essential KPI Cards */}
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    {/* 1. Connection */}
                    <div className="border border-[#E6E0D6] bg-[#F3EFE9]/45 p-4 dark:border-[#26262A] dark:bg-[#161619]">
                      <div className="flex items-center justify-between text-[11px] text-[#6E685F] dark:text-[#9A958C]">
                        <span>Connection</span>
                        {isOnline ? (
                          <Wifi className="h-3.5 w-3.5 text-[#15803D] dark:text-[#34D399]" />
                        ) : (
                          <WifiOff className="h-3.5 w-3.5 text-[#9F4A54] dark:text-[#E18993]" />
                        )}
                      </div>
                      <p className="mt-2 font-mono text-xl font-medium tabular-nums text-[#181715] dark:text-[#F5F3EE]">
                        {isLocalFallback ? 'Local Mode' : isOnline ? 'Online' : 'Offline'}
                      </p>
                      <p className="mt-1 font-mono text-[11px] tabular-nums text-[#6E685F] dark:text-[#9A958C]">
                        {data.health.online ? `${data.health.latencyMs} ms ping` : 'Bridge unreachable'}
                      </p>
                    </div>

                    {/* 2. Phone Battery */}
                    <div
                      className={`border p-4 ${
                        isUnpluggedLow
                          ? 'border-[#9F4A54]/55 bg-[#9F4A54]/8 dark:border-[#E18993]/45 dark:bg-[#9F4A54]/14'
                          : chargingState === false
                            ? 'border-amber-600/45 bg-amber-500/8 dark:border-amber-400/40 dark:bg-amber-500/10'
                            : 'border-[#E6E0D6] bg-[#F3EFE9]/45 dark:border-[#26262A] dark:bg-[#161619]'
                      }`}
                    >
                      <div className="flex items-center justify-between text-[11px] text-[#6E685F] dark:text-[#9A958C]">
                        <span>Phone Battery</span>
                        {chargingState === true ? (
                          <BatteryCharging className="h-3.5 w-3.5 text-[#15803D] dark:text-[#34D399]" />
                        ) : isUnpluggedLow ? (
                          <BatteryWarning className="h-3.5 w-3.5 text-[#9F4A54] dark:text-[#E18993]" />
                        ) : (
                          <Battery className="h-3.5 w-3.5" />
                        )}
                      </div>
                      <p className="mt-2 font-mono text-xl font-medium tabular-nums text-[#181715] dark:text-[#F5F3EE]">
                        {batteryPct !== null ? `${batteryPct}%` : '—'}
                      </p>
                      <p
                        className={`mt-1 font-mono text-[11px] ${
                          isUnpluggedLow
                            ? 'font-semibold text-[#8A2F3A] dark:text-[#E18993]'
                            : chargingState === false
                              ? 'text-amber-800 dark:text-amber-300'
                              : chargingState === true
                                ? 'text-[#15803D] dark:text-[#34D399]'
                                : 'text-[#6E685F] dark:text-[#9A958C]'
                        }`}
                      >
                        {batteryPct === null
                          ? 'Termux:API unavailable'
                          : chargingState === true
                            ? 'Charging'
                            : chargingState === false
                              ? batteryEstimate
                                ? `~${formatDurationLeft(batteryEstimate.remainingMinutes)} left · dies ~${formatDieTime(batteryEstimate.estimatedEmptyAt)}`
                                : isUnpluggedLow
                                  ? 'Not charging — Low'
                                  : 'Not charging'
                              : termux?.battery?.status || 'Reported'}
                      </p>
                      {chargingState === false && batteryEstimate && (
                        <p className="mt-0.5 font-mono text-[10px] text-[#6E685F] dark:text-[#9A958C]">
                          {batteryEstimate.source === 'huber'
                            ? `Huber · ${batteryEstimate.drainRatePctPerHour}%/hr (${batteryEstimate.sampleCount} pts)`
                            : batteryEstimate.source === 'learned'
                              ? `Huber prior · ~${batteryEstimate.drainRatePctPerHour}%/hr`
                              : `Unplugged · calibrating Huber (${batteryEstimate.sampleCount} pt${batteryEstimate.sampleCount === 1 ? '' : 's'})`}
                        </p>
                      )}
                    </div>

                    {/* 3. Peak Temperature */}
                    <div
                      className={`border p-4 ${
                        isTempCritical
                          ? 'border-[#9F4A54]/55 bg-[#9F4A54]/8 dark:border-[#E18993]/45 dark:bg-[#9F4A54]/14'
                          : isTempWarning
                            ? 'border-amber-600/45 bg-amber-500/8 dark:border-amber-400/40 dark:bg-amber-500/10'
                            : 'border-[#E6E0D6] bg-[#F3EFE9]/45 dark:border-[#26262A] dark:bg-[#161619]'
                      }`}
                    >
                      <div className="flex items-center justify-between text-[11px] text-[#6E685F] dark:text-[#9A958C]">
                        <span>Peak Temp</span>
                        <Thermometer
                          className={`h-3.5 w-3.5 ${
                            isTempCritical
                              ? 'text-[#9F4A54] dark:text-[#E18993]'
                              : isTempWarning
                                ? 'text-amber-700 dark:text-amber-300'
                                : ''
                          }`}
                        />
                      </div>
                      <p className="mt-2 font-mono text-xl font-medium tabular-nums text-[#181715] dark:text-[#F5F3EE]">
                        {peakThermal ? `${peakThermal.celsius.toFixed(1)}°C` : '—'}
                      </p>
                      <p
                        className={`mt-1 truncate font-mono text-[11px] ${
                          isTempCritical
                            ? 'font-semibold text-[#8A2F3A] dark:text-[#E18993]'
                            : isTempWarning
                              ? 'text-amber-800 dark:text-amber-300'
                              : 'text-[#6E685F] dark:text-[#9A958C]'
                        }`}
                      >
                        {peakThermal
                          ? `${isTempCritical ? 'Critical' : isTempWarning ? 'Warm' : 'Normal'} · ${peakThermal.label}`
                          : 'No sensor reported'}
                      </p>
                    </div>

                    {/* 4. Tracked Storage */}
                    <div className="border border-[#E6E0D6] bg-[#F3EFE9]/45 p-4 dark:border-[#26262A] dark:bg-[#161619]">
                      <div className="flex items-center justify-between text-[11px] text-[#6E685F] dark:text-[#9A958C]">
                        <span>Tracked Storage</span>
                        <HardDrive className="h-3.5 w-3.5" />
                      </div>
                      <p className="mt-2 font-mono text-xl font-medium tabular-nums text-[#181715] dark:text-[#F5F3EE]">
                        {formatBytes(totalTracked)}
                      </p>
                      <p className="mt-1 font-mono text-[11px] tabular-nums text-[#6E685F] dark:text-[#9A958C]">
                        {storage?.photoCount ?? 0} gallery · {storage?.portfolioCount ?? 0} portfolio
                      </p>
                    </div>
                  </div>

                  {/* Quick Email Warnings Configuration Card */}
                  <form
                    onSubmit={(e) => void handleSaveAlertConfig(e)}
                    className="border border-[#E6E0D6] bg-[#FAF8F5] p-5 dark:border-[#26262A] dark:bg-[#141416]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E6E0D6] pb-3 dark:border-[#26262A]">
                      <div className="flex items-center gap-2">
                        {alertForm.enabled ? (
                          <Bell className="h-4 w-4 text-[#181715] dark:text-[#F5F3EE]" />
                        ) : (
                          <BellOff className="h-4 w-4 text-[#6E685F] dark:text-[#9A958C]" />
                        )}
                        <h3 className="font-serif text-xl font-normal text-[#181715] dark:text-[#F5F3EE]">
                          Email Health Warnings
                        </h3>
                      </div>

                      <div className="flex items-center gap-3">
                        <span
                          className={`inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider ${
                            emailConfigured
                              ? 'text-[#15803D] dark:text-[#34D399]'
                              : 'text-amber-800 dark:text-amber-300'
                          }`}
                        >
                          <Mail className="h-3 w-3" />
                          {emailConfigured ? 'Resend Connected' : 'RESEND_API_KEY Missing'}
                        </span>
                        <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">
                          <input
                            type="checkbox"
                            checked={alertForm.enabled}
                            onChange={(e) => updateField('enabled', e.target.checked)}
                            className="h-4 w-4 accent-[#181715] dark:accent-[#F5F3EE]"
                          />
                          <span>Enabled</span>
                        </label>
                      </div>
                    </div>

                    <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
                      <div>
                        <label className="block text-[11px] font-medium text-[#6E685F] dark:text-[#9A958C]">
                          Alert Email Recipient
                        </label>
                        <input
                          type="email"
                          value={alertForm.recipientEmail}
                          onChange={(e) => updateField('recipientEmail', e.target.value)}
                          placeholder="maxim.klinkhamer@gmail.com"
                          className="mt-1.5 h-9 w-full border border-[#DCD5CA] bg-[#FAF8F5] px-3 text-xs text-[#181715] outline-none focus:border-[#181715] dark:border-[#2C2C32] dark:bg-[#111113] dark:text-[#F5F3EE] dark:focus:border-[#F5F3EE]"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium text-[#6E685F] dark:text-[#9A958C]">
                          Low Battery Alert (Not Charging)
                        </label>
                        <div className="mt-1.5 flex items-center border border-[#DCD5CA] bg-[#FAF8F5] dark:border-[#2C2C32] dark:bg-[#111113]">
                          <input
                            type="number"
                            min={10}
                            max={80}
                            value={alertForm.lowBatteryPercent}
                            onChange={(e) => updateField('lowBatteryPercent', Number(e.target.value))}
                            className="h-9 w-full bg-transparent px-3 font-mono text-xs tabular-nums text-[#181715] outline-none dark:text-[#F5F3EE]"
                          />
                          <span className="pr-3 font-mono text-xs text-[#6E685F] dark:text-[#9A958C]">%</span>
                        </div>
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium text-[#6E685F] dark:text-[#9A958C]">
                          High Temperature Alert
                        </label>
                        <div className="mt-1.5 flex items-center border border-[#DCD5CA] bg-[#FAF8F5] dark:border-[#2C2C32] dark:bg-[#111113]">
                          <input
                            type="number"
                            min={35}
                            max={80}
                            value={alertForm.tempWarningC}
                            onChange={(e) => updateField('tempWarningC', Number(e.target.value))}
                            className="h-9 w-full bg-transparent px-3 font-mono text-xs tabular-nums text-[#181715] outline-none dark:text-[#F5F3EE]"
                          />
                          <span className="pr-3 font-mono text-xs text-[#6E685F] dark:text-[#9A958C]">°C</span>
                        </div>
                      </div>
                    </div>

                    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[#E6E0D6] pt-4 dark:border-[#26262A]">
                      <button
                        type="button"
                        onClick={() => handleChangeViewMode('advanced')}
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-[#6E685F] underline-offset-4 hover:text-[#181715] hover:underline dark:text-[#9A958C] dark:hover:text-[#F5F3EE]"
                      >
                        <SlidersHorizontal className="h-3.5 w-3.5" />
                        <span>Open Advanced Charts, All Thresholds &amp; 24/7 Watchdog</span>
                      </button>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={sendingTest}
                          onClick={() => void handleSendTestAlert()}
                          className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap border border-[#DCD5CA] px-3 text-xs font-medium text-[#181715] transition-colors hover:bg-[#EFEAE2] disabled:opacity-50 dark:border-[#2C2C32] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
                        >
                          {sendingTest ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                          <span>Send Test Email</span>
                        </button>
                        <button
                          type="submit"
                          disabled={savingAlerts}
                          className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap border border-[#181715] bg-[#181715] px-4 text-xs font-medium text-[#FAF8F5] transition-colors hover:bg-[#2C2A27] disabled:opacity-50 dark:border-[#F5F3EE] dark:bg-[#F5F3EE] dark:text-[#0B0B0C] dark:hover:bg-[#E4E0D8]"
                        >
                          {savingAlerts ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                          <span>Save Alert Settings</span>
                        </button>
                      </div>
                    </div>
                  </form>
                </>
              ) : (
                /* ================================================================
                   ADVANCED VIEW — Full Hardware Telemetry, Charts, Rules & History
                ================================================================ */
                <>
                  {/* Row 1: Live NAS Link Metrics */}
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div className="border border-[#E6E0D6] bg-[#F3EFE9]/45 p-3.5 dark:border-[#26262A] dark:bg-[#161619]">
                      <div className="flex items-center justify-between text-[11px] text-[#6E685F] dark:text-[#9A958C]">
                        <span>Gateway Link</span>
                        {data.health.online ? (
                          <Wifi className="h-3.5 w-3.5 text-[#15803D] dark:text-[#34D399]" />
                        ) : (
                          <WifiOff className="h-3.5 w-3.5 text-[#9F4A54]" />
                        )}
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
                        {data.health.itemsInRoot !== null
                          ? `${data.health.itemsInRoot} root item(s)`
                          : `status: ${data.health.status}`}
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
                          {[
                            termux.hostname,
                            termux.platform && termux.arch ? `${termux.platform}/${termux.arch}` : null,
                            termux.nodeVersion,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                      )}
                    </div>

                    {termux?.available ? (
                      <div className="mt-4 space-y-5">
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
                          <div
                            className={`border p-3.5 ${
                              isUnpluggedLow
                                ? 'border-[#9F4A54]/55 bg-[#9F4A54]/8 dark:border-[#E18993]/45 dark:bg-[#9F4A54]/14'
                                : 'border-[#E6E0D6] bg-[#F3EFE9]/35 dark:border-[#26262A] dark:bg-[#18181B]'
                            }`}
                          >
                            <div className="flex items-center justify-between text-[11px] text-[#6E685F] dark:text-[#9A958C]">
                              <span>Battery</span>
                              {chargingState === true ? (
                                <BatteryCharging className="h-3.5 w-3.5 text-[#15803D] dark:text-[#34D399]" />
                              ) : isUnpluggedLow ? (
                                <BatteryWarning className="h-3.5 w-3.5 text-[#9F4A54] dark:text-[#E18993]" />
                              ) : (
                                <Battery className="h-3.5 w-3.5" />
                              )}
                            </div>
                            <p className="mt-2 font-mono text-lg font-medium tabular-nums text-[#181715] dark:text-[#F5F3EE]">
                              {batteryPct !== null ? `${batteryPct}%` : '—'}
                            </p>
                            <p className="mt-0.5 font-mono text-[10px] text-[#6E685F] dark:text-[#9A958C]">
                              {termux.battery
                                ? [
                                    termux.battery.status,
                                    termux.battery.plugged,
                                    termux.battery.temperatureC !== null ? `${termux.battery.temperatureC}°C` : null,
                                    termux.battery.health,
                                  ]
                                    .filter(Boolean)
                                    .join(' · ') || 'Available'
                                : 'Termux:API not reporting'}
                            </p>
                            {chargingState === false && batteryEstimate && (
                              <p
                                className={`mt-1.5 border-t border-[#E6E0D6] pt-1.5 font-mono text-[10px] tabular-nums dark:border-[#26262A] ${
                                  isUnpluggedLow
                                    ? 'font-semibold text-[#8A2F3A] dark:text-[#E18993]'
                                    : 'text-amber-800 dark:text-amber-300'
                                }`}
                              >
                                ~{formatDurationLeft(batteryEstimate.remainingMinutes)} left · dies ~
                                {formatDieTime(batteryEstimate.estimatedEmptyAt)}
                                <span className="block text-[9.5px] font-normal text-[#6E685F] dark:text-[#9A958C]">
                                  {batteryEstimate.drainRatePctPerHour}%/hr ·{' '}
                                  {batteryEstimate.source === 'huber'
                                    ? `Huber regression (${batteryEstimate.sampleCount} discharge pts)`
                                    : batteryEstimate.source === 'learned'
                                      ? 'prior Huber slope'
                                      : `calibrating Huber (${batteryEstimate.sampleCount} pt${batteryEstimate.sampleCount === 1 ? '' : 's'})`}
                                </span>
                              </p>
                            )}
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

                        {/* Thermal Sensors Bar Chart */}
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

                        {/* Historical Huber Battery Discharge Rate Line Chart */}
                        <BatteryDischargeHistoryChart telemetry={data} compact />

                        {/* Optional Host Disk Usage */}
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
                          exposed on your Termux server yet. Expand the Termux setup snippets below to add CPU, RAM,
                          battery, and thermal readings.
                        </p>
                      </div>
                    )}
                  </div>

                  {/* Row 4: Full Alert Rules & Email Dispatch History */}
                  <form
                    onSubmit={(e) => void handleSaveAlertConfig(e)}
                    className="border border-[#E6E0D6] bg-[#FAF8F5] p-5 dark:border-[#26262A] dark:bg-[#141416]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E6E0D6] pb-3 dark:border-[#26262A]">
                      <div className="flex items-center gap-2">
                        <Bell className="h-4 w-4 text-[#181715] dark:text-[#F5F3EE]" />
                        <h3 className="font-serif text-xl font-normal text-[#181715] dark:text-[#F5F3EE]">
                          Alert Thresholds &amp; Email Notifications
                        </h3>
                      </div>

                      <div className="flex items-center gap-3">
                        <span
                          className={`inline-flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider ${
                            emailConfigured
                              ? 'text-[#15803D] dark:text-[#34D399]'
                              : 'text-amber-800 dark:text-amber-300'
                          }`}
                        >
                          <ShieldCheck className="h-3 w-3" />
                          {emailConfigured ? 'Resend Email Ready' : 'Set RESEND_API_KEY to Email'}
                        </span>
                        <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">
                          <input
                            type="checkbox"
                            checked={alertForm.enabled}
                            onChange={(e) => updateField('enabled', e.target.checked)}
                            className="h-4 w-4 accent-[#181715] dark:accent-[#F5F3EE]"
                          />
                          <span>Enable Emails</span>
                        </label>
                      </div>
                    </div>

                    <div className="mt-4 grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-medium text-[#6E685F] dark:text-[#9A958C]">
                          Recipient Email
                        </label>
                        <input
                          type="email"
                          value={alertForm.recipientEmail}
                          onChange={(e) => updateField('recipientEmail', e.target.value)}
                          className="mt-1 h-9 w-full border border-[#DCD5CA] bg-[#FAF8F5] px-3 text-xs text-[#181715] outline-none focus:border-[#181715] dark:border-[#2C2C32] dark:bg-[#111113] dark:text-[#F5F3EE] dark:focus:border-[#F5F3EE]"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium text-[#6E685F] dark:text-[#9A958C]">
                          Low Battery (Unplugged)
                        </label>
                        <div className="mt-1 flex items-center border border-[#DCD5CA] bg-[#FAF8F5] dark:border-[#2C2C32] dark:bg-[#111113]">
                          <input
                            type="number"
                            min={10}
                            max={80}
                            value={alertForm.lowBatteryPercent}
                            onChange={(e) => updateField('lowBatteryPercent', Number(e.target.value))}
                            className="h-9 w-full bg-transparent px-3 font-mono text-xs tabular-nums text-[#181715] outline-none dark:text-[#F5F3EE]"
                          />
                          <span className="pr-3 font-mono text-xs text-[#6E685F] dark:text-[#9A958C]">%</span>
                        </div>
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium text-[#6E685F] dark:text-[#9A958C]">
                          Critical Battery (Unplugged)
                        </label>
                        <div className="mt-1 flex items-center border border-[#DCD5CA] bg-[#FAF8F5] dark:border-[#2C2C32] dark:bg-[#111113]">
                          <input
                            type="number"
                            min={5}
                            max={50}
                            value={alertForm.criticalBatteryPercent}
                            onChange={(e) => updateField('criticalBatteryPercent', Number(e.target.value))}
                            className="h-9 w-full bg-transparent px-3 font-mono text-xs tabular-nums text-[#181715] outline-none dark:text-[#F5F3EE]"
                          />
                          <span className="pr-3 font-mono text-xs text-[#6E685F] dark:text-[#9A958C]">%</span>
                        </div>
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium text-[#6E685F] dark:text-[#9A958C]">
                          Temp Warning (°C)
                        </label>
                        <input
                          type="number"
                          min={35}
                          max={80}
                          value={alertForm.tempWarningC}
                          onChange={(e) => updateField('tempWarningC', Number(e.target.value))}
                          className="mt-1 h-9 w-full border border-[#DCD5CA] bg-[#FAF8F5] px-3 font-mono text-xs tabular-nums text-[#181715] outline-none focus:border-[#181715] dark:border-[#2C2C32] dark:bg-[#111113] dark:text-[#F5F3EE] dark:focus:border-[#F5F3EE]"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium text-[#6E685F] dark:text-[#9A958C]">
                          Temp Critical (°C)
                        </label>
                        <input
                          type="number"
                          min={45}
                          max={95}
                          value={alertForm.tempCriticalC}
                          onChange={(e) => updateField('tempCriticalC', Number(e.target.value))}
                          className="mt-1 h-9 w-full border border-[#DCD5CA] bg-[#FAF8F5] px-3 font-mono text-xs tabular-nums text-[#181715] outline-none focus:border-[#181715] dark:border-[#2C2C32] dark:bg-[#111113] dark:text-[#F5F3EE] dark:focus:border-[#F5F3EE]"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium text-[#6E685F] dark:text-[#9A958C]">
                          High CPU / RAM (%)
                        </label>
                        <div className="mt-1 grid grid-cols-2 gap-1.5">
                          <input
                            type="number"
                            min={50}
                            max={99}
                            title="High CPU %"
                            value={alertForm.cpuWarningPercent}
                            onChange={(e) => updateField('cpuWarningPercent', Number(e.target.value))}
                            className="h-9 w-full border border-[#DCD5CA] bg-[#FAF8F5] px-2 font-mono text-xs tabular-nums text-[#181715] outline-none focus:border-[#181715] dark:border-[#2C2C32] dark:bg-[#111113] dark:text-[#F5F3EE]"
                          />
                          <input
                            type="number"
                            min={60}
                            max={99}
                            title="High RAM %"
                            value={alertForm.memoryWarningPercent}
                            onChange={(e) => updateField('memoryWarningPercent', Number(e.target.value))}
                            className="h-9 w-full border border-[#DCD5CA] bg-[#FAF8F5] px-2 font-mono text-xs tabular-nums text-[#181715] outline-none focus:border-[#181715] dark:border-[#2C2C32] dark:bg-[#111113] dark:text-[#F5F3EE]"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium text-[#6E685F] dark:text-[#9A958C]">
                          Host Disk (%) / Cooldown (m)
                        </label>
                        <div className="mt-1 grid grid-cols-2 gap-1.5">
                          <input
                            type="number"
                            min={60}
                            max={99}
                            title="Host Disk %"
                            value={alertForm.diskWarningPercent}
                            onChange={(e) => updateField('diskWarningPercent', Number(e.target.value))}
                            className="h-9 w-full border border-[#DCD5CA] bg-[#FAF8F5] px-2 font-mono text-xs tabular-nums text-[#181715] outline-none focus:border-[#181715] dark:border-[#2C2C32] dark:bg-[#111113] dark:text-[#F5F3EE]"
                          />
                          <input
                            type="number"
                            min={5}
                            max={1440}
                            title="Email Cooldown Minutes"
                            value={alertForm.cooldownMinutes}
                            onChange={(e) => updateField('cooldownMinutes', Number(e.target.value))}
                            className="h-9 w-full border border-[#DCD5CA] bg-[#FAF8F5] px-2 font-mono text-xs tabular-nums text-[#181715] outline-none focus:border-[#181715] dark:border-[#2C2C32] dark:bg-[#111113] dark:text-[#F5F3EE]"
                          />
                        </div>
                      </div>
                    </div>

                    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[#E6E0D6] pt-4 dark:border-[#26262A]">
                      <div className="flex flex-wrap items-center gap-4 text-xs text-[#4A4640] dark:text-[#C4BEB4]">
                        <label className="inline-flex cursor-pointer items-center gap-2">
                          <input
                            type="checkbox"
                            checked={alertForm.notifyOnNasOffline}
                            onChange={(e) => updateField('notifyOnNasOffline', e.target.checked)}
                            className="h-3.5 w-3.5 accent-[#181715] dark:accent-[#F5F3EE]"
                          />
                          <span>Email when NAS offline</span>
                        </label>
                        <label className="inline-flex cursor-pointer items-center gap-2">
                          <input
                            type="checkbox"
                            checked={alertForm.notifyWhenUnplugged}
                            onChange={(e) => updateField('notifyWhenUnplugged', e.target.checked)}
                            className="h-3.5 w-3.5 accent-[#181715] dark:accent-[#F5F3EE]"
                          />
                          <span>Show notice when phone unplugged</span>
                        </label>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={sendingTest}
                          onClick={() => void handleSendTestAlert()}
                          className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap border border-[#DCD5CA] px-3 text-xs font-medium text-[#181715] transition-colors hover:bg-[#EFEAE2] disabled:opacity-50 dark:border-[#2C2C32] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
                        >
                          {sendingTest ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                          <span>Send Test Email</span>
                        </button>
                        <button
                          type="submit"
                          disabled={savingAlerts}
                          className="inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap border border-[#181715] bg-[#181715] px-4 text-xs font-medium text-[#FAF8F5] transition-colors hover:bg-[#2C2A27] disabled:opacity-50 dark:border-[#F5F3EE] dark:bg-[#F5F3EE] dark:text-[#0B0B0C] dark:hover:bg-[#E4E0D8]"
                        >
                          {savingAlerts ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                          <span>Save Alert Rules</span>
                        </button>
                      </div>
                    </div>

                    {/* Alert History Table */}
                    {recentAlerts.length > 0 && (
                      <div className="mt-5 border-t border-[#E6E0D6] pt-4 dark:border-[#26262A]">
                        <h4 className="text-[11px] font-semibold uppercase tracking-wider text-[#6E685F] dark:text-[#9A958C]">
                          Recent Alert &amp; Email Log
                        </h4>
                        <div className="mt-2.5 overflow-x-auto border border-[#E6E0D6] dark:border-[#26262A]">
                          <table className="w-full text-left text-xs">
                            <thead>
                              <tr className="border-b border-[#E6E0D6] bg-[#F3EFE9]/60 text-[10px] uppercase tracking-wider text-[#6E685F] dark:border-[#26262A] dark:bg-[#18181B] dark:text-[#9A958C]">
                                <th className="px-3 py-2 font-medium">Time</th>
                                <th className="px-3 py-2 font-medium">Severity</th>
                                <th className="px-3 py-2 font-medium">Event</th>
                                <th className="px-3 py-2 font-medium text-right">Email</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#E6E0D6] dark:divide-[#26262A]">
                              {recentAlerts.slice(0, 8).map((item) => (
                                <tr key={item.id} className="bg-[#FAF8F5] dark:bg-[#141416]">
                                  <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] tabular-nums text-[#6E685F] dark:text-[#9A958C]">
                                    {formatLogTimestamp(item.createdAt)}
                                  </td>
                                  <td className="whitespace-nowrap px-3 py-2 font-mono text-[10px] uppercase">
                                    <span
                                      className={
                                        item.severity === 'critical'
                                          ? 'font-semibold text-[#8A2F3A] dark:text-[#E18993]'
                                          : item.severity === 'warning'
                                            ? 'font-semibold text-amber-800 dark:text-amber-300'
                                            : 'text-[#6E685F] dark:text-[#9A958C]'
                                      }
                                    >
                                      {item.severity}
                                    </span>
                                  </td>
                                  <td className="px-3 py-2 text-[#181715] dark:text-[#F5F3EE]">
                                    <span className="font-medium">{item.title}</span>
                                  </td>
                                  <td className="whitespace-nowrap px-3 py-2 text-right font-mono text-[10px] uppercase">
                                    <span
                                      className={
                                        item.emailStatus === 'sent'
                                          ? 'text-[#15803D] dark:text-[#34D399]'
                                          : item.emailStatus === 'failed'
                                            ? 'text-[#8A2F3A] dark:text-[#E18993]'
                                            : 'text-[#6E685F] dark:text-[#9A958C]'
                                      }
                                    >
                                      {item.emailStatus === 'sent'
                                        ? 'Sent'
                                        : item.emailStatus === 'not_configured'
                                          ? 'No API key'
                                          : item.emailStatus === 'failed'
                                            ? 'Failed'
                                            : 'Cooldown'}
                                    </span>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </form>

                  {/* Row 5: Collapsible Copyable Termux Gateway Snippets */}
                  <div className="border border-[#E6E0D6] bg-[#FAF8F5] dark:border-[#26262A] dark:bg-[#141416]">
                    <button
                      type="button"
                      onClick={() => setShowHelpers((v) => !v)}
                      className="flex w-full items-center justify-between px-4 py-3 text-left text-xs font-medium text-[#181715] transition-colors hover:bg-[#F3EFE9]/60 dark:text-[#F5F3EE] dark:hover:bg-[#1B1B1F]"
                    >
                      <span className="inline-flex items-center gap-2">
                        <Terminal className="h-3.5 w-3.5 text-[#6E685F] dark:text-[#9A958C]" />
                        <span>Termux Gateway Snippets (/api/system, Chunked Uploads, FTP Queue &amp; Watchdog)</span>
                      </span>
                      {showHelpers ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                    </button>

                    {showHelpers && (
                      <div className="border-t border-[#E6E0D6] p-4 dark:border-[#26262A]">
                        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1 bg-[#F3EFE9] p-1 dark:bg-[#1A1A1E]">
                            <button
                              type="button"
                              onClick={() => setHelperTab('system')}
                              className={`whitespace-nowrap px-3 py-1.5 text-[11px] font-medium transition-colors ${
                                helperTab === 'system'
                                  ? 'bg-[#FAF8F5] text-[#181715] shadow-xs dark:bg-[#26262C] dark:text-[#F5F3EE]'
                                  : 'text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]'
                              }`}
                            >
                              /api/system Telemetry
                            </button>
                            <button
                              type="button"
                              onClick={() => setHelperTab('chunks')}
                              className={`whitespace-nowrap px-3 py-1.5 text-[11px] font-medium transition-colors ${
                                helperTab === 'chunks'
                                  ? 'bg-[#FAF8F5] text-[#181715] shadow-xs dark:bg-[#26262C] dark:text-[#F5F3EE]'
                                  : 'text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]'
                              }`}
                            >
                              /api/upload-chunk (&gt;90 MB)
                            </button>
                            <button
                              type="button"
                              onClick={() => setHelperTab('ftp')}
                              className={`whitespace-nowrap px-3 py-1.5 text-[11px] font-medium transition-colors ${
                                helperTab === 'ftp'
                                  ? 'bg-[#FAF8F5] text-[#181715] shadow-xs dark:bg-[#26262C] dark:text-[#F5F3EE]'
                                  : 'text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]'
                              }`}
                            >
                              withFtp() 3-Slot Queue
                            </button>
                            <button
                              type="button"
                              onClick={() => setHelperTab('watchdog')}
                              className={`whitespace-nowrap px-3 py-1.5 text-[11px] font-medium transition-colors ${
                                helperTab === 'watchdog'
                                  ? 'bg-[#FAF8F5] text-[#181715] shadow-xs dark:bg-[#26262C] dark:text-[#F5F3EE]'
                                  : 'text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]'
                              }`}
                            >
                              24/7 Email Watchdog
                            </button>
                          </div>

                          <button
                            type="button"
                            onClick={() => void handleCopySnippet(helperTab)}
                            className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap border border-[#DCD5CA] px-3 text-[11px] font-medium text-[#181715] hover:bg-[#EFEAE2] dark:border-[#2C2C32] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
                          >
                            {copiedTab === helperTab ? (
                              <Check className="h-3.5 w-3.5 text-[#15803D]" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            <span>{copiedTab === helperTab ? 'Copied' : 'Copy Snippet'}</span>
                          </button>
                        </div>

                        <pre className="max-h-64 overflow-auto border border-[#E6E0D6] bg-[#141416] p-3.5 font-mono text-[11px] leading-relaxed text-[#E9E4DB] dark:border-[#26262A]">
                          <code>
                            {helperTab === 'system'
                              ? TERMUX_SYSTEM_SNIPPET
                              : helperTab === 'chunks'
                                ? TERMUX_CHUNK_UPLOAD_SNIPPET
                                : helperTab === 'ftp'
                                  ? FTP_QUEUE_SNIPPET
                                  : WATCHDOG_SNIPPET}
                          </code>
                        </pre>
                      </div>
                    )}
                  </div>
                </>
              )}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
