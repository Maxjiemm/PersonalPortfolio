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

/**
 * Evaluates live NAS + Termux phone metrics against configured warning thresholds.
 */
export function evaluateNasAlerts(
  health: NasHealthResult,
  termux: TermuxSystemMetrics,
  config: NasAlertConfig,
  mode: 'nas' | 'local'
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
      if (pct <= config.criticalBatteryPercent) {
        alerts.push({
          code: 'battery_critical_unplugged',
          severity: 'critical',
          title: `Critical Battery (${Math.round(pct)}%) — Not Charging`,
          message: `The Termux bridge phone is unplugged and down to ${Math.round(pct)}%. Plug it in immediately before the NAS tunnel powers off.`,
          metricValue: `${Math.round(pct)}% (Discharging)`,
          thresholdLabel: `≤ ${config.criticalBatteryPercent}% unplugged`,
          shouldEmail: true,
        });
      } else if (pct <= config.lowBatteryPercent) {
        alerts.push({
          code: 'battery_low_unplugged',
          severity: 'warning',
          title: `Low Battery (${Math.round(pct)}%) — Not Charging`,
          message: `The Termux bridge phone is not charging and battery dropped below ${config.lowBatteryPercent}% (${Math.round(pct)}%).`,
          metricValue: `${Math.round(pct)}% (Discharging)`,
          thresholdLabel: `≤ ${config.lowBatteryPercent}% unplugged`,
          shouldEmail: true,
        });
      } else if (config.notifyWhenUnplugged) {
        alerts.push({
          code: 'phone_unplugged',
          severity: 'info',
          title: `Bridge Phone Running on Battery (${Math.round(pct)}%)`,
          message: `Charger is disconnected (${termux.battery.status || 'Discharging'}). Email alert will trigger automatically if it drops below ${config.lowBatteryPercent}%.`,
          metricValue: `${Math.round(pct)}% (Unplugged)`,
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
  isTest?: boolean;
}): { subject: string; text: string; html: string } {
  const { alerts, health, termux, gatewayUrl, isTest = false } = params;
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
