/**
 * Shared Termux / Buffalo NAS Health Alert Evaluation & Email Payload Builder
 * Pure Web Standard TypeScript — runs identically in Cloudflare Workers and Node.js Express.
 */

import type { NasHealthResult, TermuxSystemMetrics } from './nasGateway';

export type NasAlertSeverity = 'info' | 'warning' | 'critical';

export type NasAlertCode =
  | 'nas_offline'
  | 'battery_critical_unplugged'
  | 'battery_low_unplugged'
  | 'phone_unplugged'
  | 'temp_critical'
  | 'temp_warning'
  | 'cpu_high'
  | 'memory_high'
  | 'disk_high';

export interface NasAlertConfig {
  enabled: boolean;
  recipientEmail: string;
  lowBatteryPercent: number;
  criticalBatteryPercent: number;
  notifyWhenUnplugged: boolean;
  tempWarningC: number;
  tempCriticalC: number;
  cpuWarningPercent: number;
  memoryWarningPercent: number;
  diskWarningPercent: number;
  notifyOnNasOffline: boolean;
  cooldownMinutes: number;
}

export interface NasActiveAlert {
  code: NasAlertCode;
  severity: NasAlertSeverity;
  title: string;
  message: string;
  metricValue: string;
  thresholdLabel: string;
  shouldEmail: boolean;
}

export interface NasAlertLogItem {
  id: string;
  code: string;
  severity: NasAlertSeverity;
  title: string;
  message: string;
  emailStatus: 'sent' | 'not_configured' | 'failed' | 'cooldown';
  createdAt: string;
}

export interface BatteryDischargeSample {
  tMs: number;
  pct: number;
}

export interface BatteryDischargeHistoryPoint {
  tMs: number;
  ratePctPerHour: number;
  batteryPct: number;
  sampleCount: number;
  sessionStartedAtMs: number;
}

export interface BatteryDrainState {
  startedAtMs: number;
  startPct: number;
  lastAtMs: number;
  lastPct: number;
  lastRatePctPerHour: number | null;
  samples: BatteryDischargeSample[];
  history: BatteryDischargeHistoryPoint[];
}

export interface BatteryEstimate {
  remainingMinutes: number;
  estimatedEmptyAt: string;
  drainRatePctPerHour: number;
  source: 'huber' | 'learned' | 'baseline';
  sampleCount: number;
  sampleMinutes: number;
  unpluggedSince: string | null;
}

export function formatBatteryDuration(totalMinutes: number): string {
  const mins = Math.max(1, Math.round(totalMinutes));
  const days = Math.floor(mins / 1440);
  const hours = Math.floor((mins % 1440) / 60);
  const remMins = mins % 60;
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  if (hours > 0) return remMins > 0 ? `${hours}h ${remMins}m` : `${hours}h`;
  return `${remMins}m`;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const DEFAULT_ALERT_RECIPIENT = 'maxim.klinkhamer@gmail.com';

export function getDefaultNasAlertConfig(fallbackEmail?: string): NasAlertConfig {
  const emailCandidate = (fallbackEmail || '').trim();
  const recipientEmail = emailCandidate && EMAIL_RE.test(emailCandidate) ? emailCandidate : DEFAULT_ALERT_RECIPIENT;
  return {
    enabled: true,
    recipientEmail,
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
}

function clampInt(val: unknown, fallback: number, min: number, max: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

export function sanitizeNasAlertConfig(
  raw: Record<string, unknown> | null | undefined,
  fallbackEmail?: string
): NasAlertConfig {
  const defaults = getDefaultNasAlertConfig(fallbackEmail);
  if (!raw || typeof raw !== 'object') return defaults;

  const rawEmail = typeof raw.recipientEmail === 'string' ? raw.recipientEmail.trim().slice(0, 160) : '';
  const recipientEmail = rawEmail && EMAIL_RE.test(rawEmail) && !/[\r\n]/.test(rawEmail) ? rawEmail : defaults.recipientEmail;

  const lowBatteryPercent = clampInt(raw.lowBatteryPercent, defaults.lowBatteryPercent, 10, 80);
  const criticalBatteryPercent = Math.min(
    lowBatteryPercent - 5,
    clampInt(raw.criticalBatteryPercent, defaults.criticalBatteryPercent, 5, 50)
  );
  const tempWarningC = clampInt(raw.tempWarningC, defaults.tempWarningC, 35, 80);
  const tempCriticalC = Math.max(
    tempWarningC + 5,
    clampInt(raw.tempCriticalC, defaults.tempCriticalC, 45, 95)
  );

  return {
    enabled: raw.enabled !== undefined ? Boolean(raw.enabled) : defaults.enabled,
    recipientEmail,
    lowBatteryPercent,
    criticalBatteryPercent: Math.max(5, criticalBatteryPercent),
    notifyWhenUnplugged:
      raw.notifyWhenUnplugged !== undefined ? Boolean(raw.notifyWhenUnplugged) : defaults.notifyWhenUnplugged,
    tempWarningC,
    tempCriticalC,
    cpuWarningPercent: clampInt(raw.cpuWarningPercent, defaults.cpuWarningPercent, 50, 99),
    memoryWarningPercent: clampInt(raw.memoryWarningPercent, defaults.memoryWarningPercent, 60, 99),
    diskWarningPercent: clampInt(raw.diskWarningPercent, defaults.diskWarningPercent, 60, 99),
    notifyOnNasOffline:
      raw.notifyOnNasOffline !== undefined ? Boolean(raw.notifyOnNasOffline) : defaults.notifyOnNasOffline,
    cooldownMinutes: clampInt(raw.cooldownMinutes, defaults.cooldownMinutes, 5, 1440),
  };
}

/**
 * Determines whether the Termux bridge phone is actively charging / plugged in.
 * Returns `null` when battery status is unknown.
 */
export function isPhoneCharging(battery: TermuxSystemMetrics['battery']): boolean | null {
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

export function getPeakTemperatureC(termux: TermuxSystemMetrics): { celsius: number; label: string } | null {
  let peak: { celsius: number; label: string } | null = null;
  for (const sensor of termux.temperatures || []) {
    if (Number.isFinite(sensor.celsius) && (!peak || sensor.celsius > peak.celsius)) {
      peak = { celsius: sensor.celsius, label: sensor.label };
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

const MAX_DISCHARGE_SAMPLES = 120;
const MAX_DISCHARGE_HISTORY_POINTS = 200;
const MIN_SAMPLE_INTERVAL_MS = 30_000; // avoid packing duplicate 10s polls at the same %
const MIN_HISTORY_INTERVAL_MS = 5 * 60_000; // cap repeated history points at same %/rate to every 5m
const SESSION_GAP_RESET_MS = 4 * 3_600_000; // reset session if offline/unseen > 4h (may have died or charged)
const HUBER_EPSILON = 1.35; // standard Huber tuning constant (95% Gaussian efficiency, robust to outliers)
const HUBER_MAX_ITERS = 25;

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Fits a robust Huber linear regression (IRLS M-estimator) to discharging-only
 * battery samples: pct(t) = intercept + slope * hoursElapsed.
 *
 * Returns the positive decay rate (% per hour) = -slope, or null if insufficient
 * discharging observations exist. Outliers from brief CPU spikes or sensor jitter
 * are smoothly down-weighted via Huber loss instead of skewing the decay curve.
 */
export function fitHuberDecayRate(samples: BatteryDischargeSample[]): number | null {
  if (samples.length < 2) return null;

  const t0 = samples[0].tMs;
  const tLast = samples[samples.length - 1].tMs;
  const spanMs = tLast - t0;
  if (spanMs < 60_000) return null; // require at least 1 minute of discharging span

  let minPct = Infinity;
  let maxPct = -Infinity;
  const xs: number[] = [];
  const ys: number[] = [];

  for (const s of samples) {
    // Defensive guard: never allow dead (<= 1%) or invalid samples into the fit
    if (!Number.isFinite(s.tMs) || !Number.isFinite(s.pct) || s.pct <= 1 || s.pct > 100) continue;
    const x = (s.tMs - t0) / 3_600_000; // elapsed hours
    xs.push(x);
    ys.push(s.pct);
    if (s.pct < minPct) minPct = s.pct;
    if (s.pct > maxPct) maxPct = s.pct;
  }

  const n = xs.length;
  if (n < 2 || maxPct - minPct < 1) return null;

  // Step 1: Initial Ordinary Least Squares (OLS) fit
  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i++) {
    sumX += xs[i];
    sumY += ys[i];
  }
  const meanX = sumX / n;
  const meanY = sumY / n;

  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - meanX;
    sxx += dx * dx;
    sxy += dx * (ys[i] - meanY);
  }
  if (sxx <= 1e-12) return null;

  let slope = sxy / sxx;
  let intercept = meanY - slope * meanX;

  // Step 2: Iteratively Reweighted Least Squares (IRLS) with Huber weights (when n >= 3)
  if (n >= 3) {
    const weights = new Array<number>(n).fill(1);
    const absResiduals = new Array<number>(n);

    for (let iter = 0; iter < HUBER_MAX_ITERS; iter++) {
      for (let i = 0; i < n; i++) {
        absResiduals[i] = Math.abs(ys[i] - (intercept + slope * xs[i]));
      }

      // Robust MAD scale floored at 0.5% to account for Android's 1% integer battery quantization
      const madScale = Math.max(0.5, 1.4826 * median(absResiduals));
      const delta = HUBER_EPSILON * madScale;

      let sumW = 0;
      let sumWX = 0;
      let sumWY = 0;
      for (let i = 0; i < n; i++) {
        const r = absResiduals[i];
        const w = r <= delta ? 1 : delta / r;
        weights[i] = w;
        sumW += w;
        sumWX += w * xs[i];
        sumWY += w * ys[i];
      }
      if (sumW <= 1e-12) break;

      const wMeanX = sumWX / sumW;
      const wMeanY = sumWY / sumW;
      let wSxx = 0;
      let wSxy = 0;
      for (let i = 0; i < n; i++) {
        const dx = xs[i] - wMeanX;
        wSxx += weights[i] * dx * dx;
        wSxy += weights[i] * dx * (ys[i] - wMeanY);
      }
      if (wSxx <= 1e-12) break;

      const nextSlope = wSxy / wSxx;
      const nextIntercept = wMeanY - nextSlope * wMeanX;
      const converged = Math.abs(nextSlope - slope) < 1e-5 && Math.abs(nextIntercept - intercept) < 1e-4;
      slope = nextSlope;
      intercept = nextIntercept;
      if (converged) break;
    }
  }

  // Discharge slope must be strictly negative (positive decay rate)
  const decayRate = -slope;
  if (!Number.isFinite(decayRate) || decayRate <= 0.1) return null;
  return Math.min(80, Math.max(0.8, decayRate));
}

export function sanitizeBatteryDrainState(raw: unknown): BatteryDrainState | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const startedAtMs = Number(obj.startedAtMs);
  const startPct = Number(obj.startPct);
  const lastAtMs = Number(obj.lastAtMs);
  const lastPct = Number(obj.lastPct);
  const lastRateRaw = obj.lastRatePctPerHour;
  const lastRatePctPerHour =
    lastRateRaw !== null && lastRateRaw !== undefined && Number.isFinite(Number(lastRateRaw)) && Number(lastRateRaw) > 0
      ? Number(lastRateRaw)
      : null;

  if (!Number.isFinite(startedAtMs) || !Number.isFinite(startPct) || !Number.isFinite(lastAtMs) || !Number.isFinite(lastPct)) {
    return null;
  }

  const samples: BatteryDischargeSample[] = [];
  if (Array.isArray(obj.samples)) {
    for (const item of obj.samples) {
      if (!item || typeof item !== 'object') continue;
      const s = item as Record<string, unknown>;
      const tMs = Number(s.tMs);
      const pct = Number(s.pct);
      // Strictly keep only valid alive (> 1%) discharging samples in chronological order
      if (Number.isFinite(tMs) && tMs > 0 && Number.isFinite(pct) && pct > 1 && pct <= 100) {
        if (samples.length === 0 || tMs >= samples[samples.length - 1].tMs) {
          samples.push({ tMs, pct });
        }
      }
    }
  }

  const history: BatteryDischargeHistoryPoint[] = [];
  if (Array.isArray(obj.history)) {
    for (const item of obj.history) {
      if (!item || typeof item !== 'object') continue;
      const h = item as Record<string, unknown>;
      const tMs = Number(h.tMs);
      const ratePctPerHour = Number(h.ratePctPerHour);
      const batteryPct = Number(h.batteryPct);
      const sampleCount = Number(h.sampleCount);
      const sessionStartedAtMs = Number(h.sessionStartedAtMs);
      if (
        Number.isFinite(tMs) &&
        tMs > 0 &&
        Number.isFinite(ratePctPerHour) &&
        ratePctPerHour > 0 &&
        ratePctPerHour <= 80 &&
        Number.isFinite(batteryPct) &&
        batteryPct > 1 &&
        batteryPct <= 100
      ) {
        if (history.length === 0 || tMs >= history[history.length - 1].tMs) {
          history.push({
            tMs,
            ratePctPerHour: Math.round(ratePctPerHour * 10) / 10,
            batteryPct: Math.round(batteryPct),
            sampleCount: Number.isFinite(sampleCount) && sampleCount >= 2 ? Math.round(sampleCount) : 2,
            sessionStartedAtMs: Number.isFinite(sessionStartedAtMs) && sessionStartedAtMs > 0 ? sessionStartedAtMs : tMs,
          });
        }
      }
    }
  }

  return {
    startedAtMs,
    startPct,
    lastAtMs,
    lastPct,
    lastRatePctPerHour,
    samples: samples.slice(-MAX_DISCHARGE_SAMPLES),
    history: history.slice(-MAX_DISCHARGE_HISTORY_POINTS),
  };
}

/**
 * Tracks live discharging-only battery samples and predicts time-to-empty via
 * Huber regression. Strictly ignores charging, unknown, offline, and dead (<= 1%)
 * readings so non-discharge periods never contaminate decay predictions.
 */
export function updateBatteryDrainStateAndEstimate(
  prev: BatteryDrainState | null,
  termux: TermuxSystemMetrics,
  nowMs = Date.now()
): { nextState: BatteryDrainState | null; estimate: BatteryEstimate | null; stateChanged: boolean } {
  // 1. Offline / missing telemetry -> never touch or contaminate discharge samples
  if (!termux.available || !termux.battery) {
    return { nextState: prev, estimate: null, stateChanged: false };
  }

  const pct = termux.battery.percentage;
  if (pct === null || pct === undefined || !Number.isFinite(pct)) {
    return { nextState: prev, estimate: null, stateChanged: false };
  }

  const charging = isPhoneCharging(termux.battery);

  const preservedHistory = prev?.history ?? [];

  // 2. Charging, full, or unknown power state -> clear active discharging buffer
  //    while preserving learned Huber rate & historical discharging curve
  if (charging !== false) {
    const hasActiveSession = Boolean(prev && (prev.startedAtMs > 0 || prev.samples.length > 0));
    if (!hasActiveSession) {
      return { nextState: prev, estimate: null, stateChanged: false };
    }
    const cleared: BatteryDrainState = {
      startedAtMs: 0,
      startPct: pct,
      lastAtMs: nowMs,
      lastPct: pct,
      lastRatePctPerHour: prev?.lastRatePctPerHour ?? null,
      samples: [],
      history: preservedHistory,
    };
    return { nextState: cleared, estimate: null, stateChanged: true };
  }

  const clampedPct = Math.max(0, Math.min(100, pct));

  // 3. Dead / shutting down (<= 1%) -> NEVER record into discharge regression samples or history
  //    so 0%/1% flatlines or shutdown artifacts never pull the Huber slope flat.
  if (clampedPct <= 1) {
    const hasActiveSession = Boolean(prev && (prev.startedAtMs > 0 || prev.samples.length > 0));
    const cleared: BatteryDrainState = {
      startedAtMs: 0,
      startPct: clampedPct,
      lastAtMs: nowMs,
      lastPct: clampedPct,
      lastRatePctPerHour: prev?.lastRatePctPerHour ?? null,
      samples: [],
      history: preservedHistory,
    };
    return {
      nextState: hasActiveSession ? cleared : prev,
      estimate: null,
      stateChanged: hasActiveSession,
    };
  }

  // 4. Active discharging with alive battery (2%..100%)
  //    Break & reset the sample buffer if the battery jumped upward (missed charging period)
  //    or if we lost contact for > 4h (phone could have died or been charged in between).
  const prevSamples = prev?.samples ?? [];
  const lastSample = prevSamples.length > 0 ? prevSamples[prevSamples.length - 1] : null;
  const sessionBroken =
    !prev ||
    prev.startedAtMs <= 0 ||
    prevSamples.length === 0 ||
    clampedPct > prev.startPct + 1 ||
    (lastSample !== null && clampedPct > lastSample.pct + 1) ||
    nowMs - prev.lastAtMs > SESSION_GAP_RESET_MS;

  let samples: BatteryDischargeSample[];
  let startedAtMs: number;
  let startPct: number;
  let appended = false;

  if (sessionBroken) {
    startedAtMs = nowMs;
    startPct = clampedPct;
    samples = [{ tMs: nowMs, pct: clampedPct }];
    appended = true;
  } else {
    startedAtMs = prev.startedAtMs;
    startPct = prev.startPct;
    samples = [...prevSamples];
    const shouldAppend =
      !lastSample ||
      clampedPct !== lastSample.pct ||
      nowMs - lastSample.tMs >= MIN_SAMPLE_INTERVAL_MS;
    if (shouldAppend) {
      // Guard monotonic clock
      const sampleTime = lastSample && nowMs <= lastSample.tMs ? lastSample.tMs + 1 : nowMs;
      samples.push({ tMs: sampleTime, pct: clampedPct });
      if (samples.length > MAX_DISCHARGE_SAMPLES) {
        samples = samples.slice(-MAX_DISCHARGE_SAMPLES);
      }
      appended = true;
    }
  }

  let history = [...preservedHistory];
  const nextState: BatteryDrainState = {
    startedAtMs,
    startPct,
    lastAtMs: nowMs,
    lastPct: clampedPct,
    lastRatePctPerHour: prev?.lastRatePctPerHour ?? null,
    samples,
    history,
  };

  const elapsedMs = Math.max(0, nowMs - startedAtMs);
  const sampleMinutes = Math.round(elapsedMs / 60_000);
  const huberRate = fitHuberDecayRate(samples);

  let drainRatePctPerHour: number;
  let source: BatteryEstimate['source'];
  let historyAppended = false;

  if (huberRate !== null) {
    // Only blend lightly with prior Huber rate while fewer than 4 points / < 3% drop
    const droppedPct = startPct - clampedPct;
    const blended =
      nextState.lastRatePctPerHour && (samples.length < 4 || droppedPct < 3)
        ? huberRate * 0.75 + nextState.lastRatePctPerHour * 0.25
        : huberRate;
    drainRatePctPerHour = Math.round(blended * 10) / 10;
    // Update persistent learned Huber rate once we have a genuine multi-point discharging fit
    if (samples.length >= 3 && droppedPct >= 2) {
      nextState.lastRatePctPerHour = drainRatePctPerHour;
    } else if (!nextState.lastRatePctPerHour) {
      nextState.lastRatePctPerHour = drainRatePctPerHour;
    }
    source = 'huber';

    // Record historical Huber discharge rate point strictly during verified discharging
    const lastHistory = history.length > 0 ? history[history.length - 1] : null;
    const roundedPct = Math.round(clampedPct);
    const shouldLogHistory =
      !lastHistory ||
      lastHistory.sessionStartedAtMs !== startedAtMs ||
      roundedPct !== lastHistory.batteryPct ||
      Math.abs(drainRatePctPerHour - lastHistory.ratePctPerHour) >= 0.2 ||
      nowMs - lastHistory.tMs >= MIN_HISTORY_INTERVAL_MS;

    if (shouldLogHistory) {
      const pointTime = lastHistory && nowMs <= lastHistory.tMs ? lastHistory.tMs + 1 : nowMs;
      history.push({
        tMs: pointTime,
        ratePctPerHour: drainRatePctPerHour,
        batteryPct: roundedPct,
        sampleCount: samples.length,
        sessionStartedAtMs: startedAtMs,
      });
      if (history.length > MAX_DISCHARGE_HISTORY_POINTS) {
        history = history.slice(-MAX_DISCHARGE_HISTORY_POINTS);
      }
      nextState.history = history;
      historyAppended = true;
    }
  } else if (nextState.lastRatePctPerHour && nextState.lastRatePctPerHour > 0) {
    drainRatePctPerHour = Math.round(nextState.lastRatePctPerHour * 10) / 10;
    source = 'learned';
  } else {
    // Initial conservative baseline until discharging drops provide enough points for Huber fit
    const cpuFactor =
      termux.cpuUsagePercent !== null && termux.cpuUsagePercent !== undefined
        ? Math.min(14, Math.max(0, termux.cpuUsagePercent * 0.14))
        : 2;
    drainRatePctPerHour = Math.round((6.5 + cpuFactor) * 10) / 10;
    source = 'baseline';
  }

  const remainingHours = clampedPct / drainRatePctPerHour;
  const remainingMinutes = Math.max(1, Math.min(72 * 60, Math.round(remainingHours * 60)));
  const estimatedEmptyAt = new Date(nowMs + remainingMinutes * 60_000).toISOString();

  const stateChanged =
    sessionBroken ||
    appended ||
    historyAppended ||
    !prev ||
    prev.lastPct !== nextState.lastPct ||
    prev.lastRatePctPerHour !== nextState.lastRatePctPerHour;

  return {
    nextState,
    stateChanged,
    estimate: {
      remainingMinutes,
      estimatedEmptyAt,
      drainRatePctPerHour,
      source,
      sampleCount: samples.length,
      sampleMinutes,
      unpluggedSince: startedAtMs > 0 ? new Date(startedAtMs).toISOString() : null,
    },
  };
}

/**
 * Evaluates live NAS + Termux phone metrics against configured warning thresholds.
 */
export function evaluateNasAlerts(
  health: NasHealthResult,
  termux: TermuxSystemMetrics,
  config: NasAlertConfig,
  mode: 'nas' | 'local',
  batteryEstimate?: BatteryEstimate | null
): NasActiveAlert[] {
  const alerts: NasActiveAlert[] = [];

  // 1. NAS / Gateway Connectivity
  if (mode === 'nas' && (!health.online || !health.nasConnected)) {
    alerts.push({
      code: 'nas_offline',
      severity: 'critical',
      title: health.online ? 'Buffalo NAS Mount Offline' : 'Termux Gateway Unreachable',
      message: health.online
        ? 'Your Termux phone responded, but the Buffalo NAS FTP share is not mounted or reachable.'
        : `Cannot reach the Termux bridge phone (${health.error || health.status}). Check Wi-Fi, Termux wake-lock, and Cloudflare Tunnel.`,
      metricValue: health.online ? 'NAS Disconnected' : 'Offline',
      thresholdLabel: 'Required online',
      shouldEmail: config.notifyOnNasOffline,
    });
  }

  // 2. Battery & Charging State
  if (termux.available && termux.battery) {
    const pct = termux.battery.percentage;
    const charging = isPhoneCharging(termux.battery);
    const isUnplugged = charging === false;

    if (pct !== null && pct !== undefined && isUnplugged) {
      const estSuffix = batteryEstimate
        ? ` (~${formatBatteryDuration(batteryEstimate.remainingMinutes)} left)`
        : '';
      const estSentence = batteryEstimate
        ? ` Estimated ~${formatBatteryDuration(batteryEstimate.remainingMinutes)} remaining (${batteryEstimate.drainRatePctPerHour}%/hr${batteryEstimate.source === 'baseline' ? ' est.' : ''}).`
        : '';

      if (pct <= config.criticalBatteryPercent) {
        alerts.push({
          code: 'battery_critical_unplugged',
          severity: 'critical',
          title: `Critical Battery (${Math.round(pct)}%) — Not Charging`,
          message: `The Termux bridge phone is unplugged and down to ${Math.round(pct)}%.${estSentence} Plug it in immediately before the NAS tunnel powers off.`,
          metricValue: `${Math.round(pct)}%${estSuffix}`,
          thresholdLabel: `≤ ${config.criticalBatteryPercent}% unplugged`,
          shouldEmail: true,
        });
      } else if (pct <= config.lowBatteryPercent) {
        alerts.push({
          code: 'battery_low_unplugged',
          severity: 'warning',
          title: `Low Battery (${Math.round(pct)}%) — Not Charging`,
          message: `The Termux bridge phone is not charging and battery dropped below ${config.lowBatteryPercent}% (${Math.round(pct)}%).${estSentence}`,
          metricValue: `${Math.round(pct)}%${estSuffix}`,
          thresholdLabel: `≤ ${config.lowBatteryPercent}% unplugged`,
          shouldEmail: true,
        });
      } else if (config.notifyWhenUnplugged) {
        alerts.push({
          code: 'phone_unplugged',
          severity: 'info',
          title: `Bridge Phone Running on Battery (${Math.round(pct)}%)`,
          message: `Charger is disconnected (${termux.battery.status || 'Discharging'}).${estSentence} Email alert triggers below ${config.lowBatteryPercent}%.`,
          metricValue: `${Math.round(pct)}%${estSuffix}`,
          thresholdLabel: 'Charger check',
          shouldEmail: false,
        });
      }
    }
  }

  // 3. Temperature Sensors (SoC / Battery)
  if (termux.available) {
    const peak = getPeakTemperatureC(termux);
    if (peak) {
      if (peak.celsius >= config.tempCriticalC) {
        alerts.push({
          code: 'temp_critical',
          severity: 'critical',
          title: `Critical Phone Temperature (${peak.celsius.toFixed(1)}°C)`,
          message: `Sensor "${peak.label}" reached ${peak.celsius.toFixed(1)}°C (critical limit ${config.tempCriticalC}°C). Check phone ventilation and charging heat.`,
          metricValue: `${peak.celsius.toFixed(1)}°C (${peak.label})`,
          thresholdLabel: `≥ ${config.tempCriticalC}°C`,
          shouldEmail: true,
        });
      } else if (peak.celsius >= config.tempWarningC) {
        alerts.push({
          code: 'temp_warning',
          severity: 'warning',
          title: `High Phone Temperature (${peak.celsius.toFixed(1)}°C)`,
          message: `Sensor "${peak.label}" is running warm at ${peak.celsius.toFixed(1)}°C (warning threshold ${config.tempWarningC}°C).`,
          metricValue: `${peak.celsius.toFixed(1)}°C (${peak.label})`,
          thresholdLabel: `≥ ${config.tempWarningC}°C`,
          shouldEmail: true,
        });
      }
    }

    // 4. High CPU Load
    if (
      termux.cpuUsagePercent !== null &&
      termux.cpuUsagePercent !== undefined &&
      termux.cpuUsagePercent >= config.cpuWarningPercent
    ) {
      alerts.push({
        code: 'cpu_high',
        severity: termux.cpuUsagePercent >= 95 ? 'critical' : 'warning',
        title: `High Phone CPU Load (${termux.cpuUsagePercent.toFixed(0)}%)`,
        message: `Termux bridge CPU load reached ${termux.cpuUsagePercent.toFixed(1)}% (limit ${config.cpuWarningPercent}%).`,
        metricValue: `${termux.cpuUsagePercent.toFixed(1)}%`,
        thresholdLabel: `≥ ${config.cpuWarningPercent}%`,
        shouldEmail: true,
      });
    }

    // 5. High Memory Usage
    if (termux.memory && termux.memory.usedPercent >= config.memoryWarningPercent) {
      alerts.push({
        code: 'memory_high',
        severity: termux.memory.usedPercent >= 96 ? 'critical' : 'warning',
        title: `High Phone RAM Usage (${termux.memory.usedPercent.toFixed(0)}%)`,
        message: `Phone memory is ${termux.memory.usedPercent.toFixed(1)}% full. Android may kill Termux if memory runs out.`,
        metricValue: `${termux.memory.usedPercent.toFixed(1)}%`,
        thresholdLabel: `≥ ${config.memoryWarningPercent}%`,
        shouldEmail: true,
      });
    }

    // 6. High Disk Usage
    if (termux.disk && termux.disk.usedPercent >= config.diskWarningPercent) {
      alerts.push({
        code: 'disk_high',
        severity: termux.disk.usedPercent >= 96 ? 'critical' : 'warning',
        title: `Low Host Storage Space (${termux.disk.usedPercent.toFixed(0)}% Full)`,
        message: `Storage mount ${termux.disk.mount || 'host'} is ${termux.disk.usedPercent.toFixed(1)}% full (limit ${config.diskWarningPercent}%).`,
        metricValue: `${termux.disk.usedPercent.toFixed(1)}%`,
        thresholdLabel: `≥ ${config.diskWarningPercent}%`,
        shouldEmail: true,
      });
    }
  }

  // Sort critical -> warning -> info
  const order: Record<NasAlertSeverity, number> = { critical: 0, warning: 1, info: 2 };
  alerts.sort((a, b) => order[a.severity] - order[b.severity]);
  return alerts;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildNasAlertEmail(params: {
  alerts: NasActiveAlert[];
  health: NasHealthResult;
  termux: TermuxSystemMetrics;
  gatewayUrl: string;
  batteryEstimate?: BatteryEstimate | null;
  isTest?: boolean;
}): { subject: string; text: string; html: string } {
  const { alerts, health, termux, gatewayUrl, batteryEstimate, isTest = false } = params;
  const hasCritical = alerts.some((a) => a.severity === 'critical');
  const peak = getPeakTemperatureC(termux);

  const subject = isTest
    ? 'Test Alert — Buffalo NAS & Termux Bridge Monitor'
    : hasCritical
      ? `[CRITICAL] ${alerts[0]?.title || 'Buffalo NAS / Termux Alert'}`
      : `[WARNING] ${alerts[0]?.title || 'Buffalo NAS / Termux Alert'}`;

  const batterySummary =
    termux.available && termux.battery?.percentage !== null && termux.battery?.percentage !== undefined
      ? `${Math.round(termux.battery.percentage)}% (${termux.battery.status || 'Unknown'})`
      : 'Not reported';

  const estBatterySummary = batteryEstimate
    ? `~${formatBatteryDuration(batteryEstimate.remainingMinutes)} left (est. empty ${new Date(batteryEstimate.estimatedEmptyAt).toUTCString().replace(' GMT', ' UTC')} · ${batteryEstimate.drainRatePctPerHour}%/hr)`
    : null;

  const tempSummary = peak ? `${peak.celsius.toFixed(1)}°C (${peak.label})` : 'Not reported';
  const cpuSummary =
    termux.available && termux.cpuUsagePercent !== null && termux.cpuUsagePercent !== undefined
      ? `${termux.cpuUsagePercent.toFixed(1)}%`
      : 'Not reported';
  const memSummary = termux.available && termux.memory ? `${termux.memory.usedPercent.toFixed(1)}%` : 'Not reported';

  const textLines = [
    isTest
      ? 'This is a test notification from your max_with_a_camera Buffalo NAS & Termux Bridge monitor.'
      : 'Automated health alert from your max_with_a_camera Buffalo NAS & Termux Bridge monitor.',
    '',
    ...alerts.map((a) => `[${a.severity.toUpperCase()}] ${a.title}\n  ${a.message} (${a.metricValue})`),
    '',
    'Live Snapshot:',
    `- Gateway: ${gatewayUrl} (${health.online && health.nasConnected ? `Online, ${health.latencyMs}ms` : 'Offline'})`,
    `- Phone Battery: ${batterySummary}`,
    ...(estBatterySummary ? [`- Est. Battery Left: ${estBatterySummary}`] : []),
    `- Peak Temperature: ${tempSummary}`,
    `- Phone CPU Load: ${cpuSummary}`,
    `- Phone Memory: ${memSummary}`,
    `- Checked At: ${new Date().toUTCString()}`,
  ];

  const alertCardsHtml = alerts
    .map((a) => {
      const accent = a.severity === 'critical' ? '#B91C1C' : a.severity === 'warning' ? '#B45309' : '#374151';
      const bg = a.severity === 'critical' ? '#FEF2F2' : a.severity === 'warning' ? '#FFFBEB' : '#F3EFE9';
      return `
        <div style="background: ${bg}; border: 1px solid ${accent}40; padding: 14px 16px; margin-bottom: 12px;">
          <p style="margin: 0 0 4px 0; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.06em; color: ${accent};">${escapeHtml(a.severity)} · ${escapeHtml(a.metricValue)}</p>
          <p style="margin: 0 0 4px 0; font-size: 15px; font-weight: 600; color: #181715;">${escapeHtml(a.title)}</p>
          <p style="margin: 0; font-size: 13px; line-height: 1.5; color: #4A4640;">${escapeHtml(a.message)}</p>
        </div>
      `;
    })
    .join('');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #181715; max-width: 600px; margin: 0 auto; padding: 24px; background: #FAF8F5; border: 1px solid #E6E0D6;">
      <p style="font-size: 12px; color: #6E685F; margin: 0 0 6px 0;">max_with_a_camera · Buffalo NAS &amp; Termux Bridge</p>
      <h2 style="font-family: Georgia, serif; font-weight: 500; font-size: 22px; margin: 0 0 18px 0;">${
        isTest ? 'Health Alert Email Verified' : hasCritical ? 'Critical Hardware Alert' : 'Bridge Warning Notification'
      }</h2>
      ${alertCardsHtml}
      <table style="width: 100%; border-collapse: collapse; font-size: 13px; margin-top: 16px; background: #FFFFFF; border: 1px solid #E6E0D6;">
        <tr><td style="padding: 9px 12px; color: #6E685F; border-bottom: 1px solid #E6E0D6; width: 150px;">Gateway</td><td style="padding: 9px 12px; border-bottom: 1px solid #E6E0D6; font-family: monospace;">${escapeHtml(gatewayUrl)} (${health.online && health.nasConnected ? `Online · ${health.latencyMs}ms` : 'Offline'})</td></tr>
        <tr><td style="padding: 9px 12px; color: #6E685F; border-bottom: 1px solid #E6E0D6;">Phone Battery</td><td style="padding: 9px 12px; border-bottom: 1px solid #E6E0D6; font-family: monospace;">${escapeHtml(batterySummary)}</td></tr>
        ${estBatterySummary ? `<tr><td style="padding: 9px 12px; color: #6E685F; border-bottom: 1px solid #E6E0D6;">Est. Time Left</td><td style="padding: 9px 12px; border-bottom: 1px solid #E6E0D6; font-family: monospace;">${escapeHtml(estBatterySummary)}</td></tr>` : ''}
        <tr><td style="padding: 9px 12px; color: #6E685F; border-bottom: 1px solid #E6E0D6;">Peak Temp</td><td style="padding: 9px 12px; border-bottom: 1px solid #E6E0D6; font-family: monospace;">${escapeHtml(tempSummary)}</td></tr>
        <tr><td style="padding: 9px 12px; color: #6E685F; border-bottom: 1px solid #E6E0D6;">CPU / Memory</td><td style="padding: 9px 12px; border-bottom: 1px solid #E6E0D6; font-family: monospace;">${escapeHtml(cpuSummary)} / ${escapeHtml(memSummary)}</td></tr>
        <tr><td style="padding: 9px 12px; color: #6E685F;">Timestamp</td><td style="padding: 9px 12px; font-family: monospace;">${escapeHtml(new Date().toUTCString())}</td></tr>
      </table>
    </div>
  `;

  return {
    subject,
    text: textLines.join('\n'),
    html,
  };
}
