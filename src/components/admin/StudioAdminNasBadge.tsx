import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  Battery,
  BatteryCharging,
  BatteryWarning,
  Cpu,
  HardDrive,
  Thermometer,
  WifiOff,
} from 'lucide-react';
import { fetchAdminNasTelemetry, formatBytes } from '../../lib/api';
import type { NasOverviewStatus, NasTelemetryResponse } from '../../types';
import { NasTelemetryModal } from './NasTelemetryModal';

interface StudioAdminNasBadgeProps {
  /** Fallback overview telemetry while initial background probe completes */
  overviewNas?: NasOverviewStatus;
  storageUsedBytes?: number;
}

function formatShortDuration(totalMinutes: number): string {
  const mins = Math.max(1, Math.round(totalMinutes));
  const days = Math.floor(mins / 1440);
  const hours = Math.floor((mins % 1440) / 60);
  const remMins = mins % 60;
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  if (hours > 0) return remMins > 0 ? `${hours}h ${remMins}m` : `${hours}h`;
  return `${remMins}m`;
}

function getChargingState(battery: NonNullable<NasTelemetryResponse['termux']['battery']>): boolean | null {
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

/**
 * Dedicated Studio Admin header icon & live telemetry control.
 * Connects to `/api/admin/nas/telemetry` (which probes Buffalo NAS `/health` and
 * Termux `/api/system` using non-blocking try/catch + timeout fallbacks) and opens
 * the reactive `NasTelemetryModal` on click.
 */
export function StudioAdminNasBadge({ overviewNas, storageUsedBytes = 0 }: StudioAdminNasBadgeProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const [telemetry, setTelemetry] = useState<NasTelemetryResponse | null>(null);
  const [probeError, setProbeError] = useState(false);

  const probe = useCallback(async () => {
    try {
      const res = await fetchAdminNasTelemetry();
      setTelemetry(res);
      setProbeError(false);
    } catch {
      // Non-blocking fallback: keep overview status without crashing header
      setProbeError(true);
    }
  }, []);

  useEffect(() => {
    void probe();
    const timer = window.setInterval(() => {
      void probe();
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [probe]);

  const mode = telemetry?.mode ?? overviewNas?.mode ?? 'nas';
  const isLocal = mode === 'local';
  const online = telemetry
    ? Boolean(telemetry.health.online && telemetry.health.nasConnected)
    : overviewNas
      ? Boolean(overviewNas.online && overviewNas.nasConnected)
      : !probeError;
  const totalBytes = telemetry?.storage?.totalBytes ?? storageUsedBytes;

  const termux = telemetry?.termux;
  const cpuPct =
    termux?.available && termux.cpuUsagePercent !== null && termux.cpuUsagePercent !== undefined
      ? Math.round(termux.cpuUsagePercent)
      : null;
  const peakTemp =
    termux?.available && termux.temperatures.length > 0
      ? Math.round(Math.max(...termux.temperatures.map((t) => t.celsius)))
      : termux?.battery?.temperatureC !== null && termux?.battery?.temperatureC !== undefined
        ? Math.round(termux.battery.temperatureC)
        : null;
  const batteryPct =
    termux?.available && termux.battery?.percentage !== null && termux.battery?.percentage !== undefined
      ? Math.round(termux.battery.percentage)
      : null;
  const chargingState = termux?.battery ? getChargingState(termux.battery) : null;
  const isCharging = chargingState === true;
  const isUnplugged = chargingState === false;

  const lowBatteryThreshold = telemetry?.alertConfig?.lowBatteryPercent ?? 30;
  const tempWarnThreshold = telemetry?.alertConfig?.tempWarningC ?? 48;
  const isLowUnpluggedBattery = batteryPct !== null && isUnplugged && batteryPct <= lowBatteryThreshold;
  const isHotTemp = peakTemp !== null && peakTemp >= tempWarnThreshold;

  const activeWarnings = (telemetry?.alerts || []).filter(
    (a) => a.severity === 'critical' || a.severity === 'warning'
  );
  const hasCritical = activeWarnings.some((a) => a.severity === 'critical');
  const hasWarning = activeWarnings.length > 0;

  const borderToneClass = hasCritical
    ? 'border-[#9F4A54]/70 bg-[#9F4A54]/8 hover:border-[#9F4A54] dark:border-[#E18993]/55 dark:bg-[#9F4A54]/14 dark:hover:border-[#E18993]'
    : hasWarning
      ? 'border-amber-600/60 bg-amber-500/8 hover:border-amber-700 dark:border-amber-400/50 dark:bg-amber-500/10 dark:hover:border-amber-300'
      : 'border-[#DCD5CA] bg-[#F3EFE9]/75 hover:border-[#181715] hover:bg-[#EFEAE2] dark:border-[#2C2C32] dark:bg-[#161619] dark:hover:border-[#F5F3EE] dark:hover:bg-[#1E1E22]';

  return (
    <>
      <button
        type="button"
        onClick={() => setModalOpen(true)}
        title="Inspect Buffalo NAS connection, Termux phone health, and email alerts"
        className={`group inline-flex items-center gap-2.5 border px-3 py-1.5 text-left transition-colors ${borderToneClass}`}
      >
        {/* Status Icon */}
        <span className="flex h-6 w-6 shrink-0 items-center justify-center border border-[#DCD5CA] bg-[#FAF8F5] dark:border-[#2C2C32] dark:bg-[#111113]">
          {!online && !isLocal ? (
            <WifiOff className="h-3.5 w-3.5 text-[#9F4A54] dark:text-[#E18993]" />
          ) : hasCritical ? (
            <AlertOctagon className="h-3.5 w-3.5 text-[#9F4A54] dark:text-[#E18993]" />
          ) : hasWarning ? (
            <AlertTriangle className="h-3.5 w-3.5 text-amber-700 dark:text-amber-300" />
          ) : (
            <HardDrive className="h-3.5 w-3.5 text-[#181715] dark:text-[#F5F3EE]" />
          )}
        </span>

        {/* Primary Status & Tracked Storage */}
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[11px] font-medium leading-none text-[#181715] dark:text-[#F5F3EE]">
            <span className="whitespace-nowrap">
              {isLocal ? 'Local Disk' : online ? 'Buffalo NAS' : 'NAS Offline'}
            </span>
            {hasWarning ? (
              <>
                <span className="text-[#B8B1A6] dark:text-[#3A3A42]">·</span>
                <span
                  className={`inline-flex items-center gap-1 whitespace-nowrap font-mono text-[10px] font-semibold uppercase tracking-wide ${
                    hasCritical
                      ? 'text-[#8A2F3A] dark:text-[#E18993]'
                      : 'text-amber-800 dark:text-amber-300'
                  }`}
                >
                  {activeWarnings.length} {activeWarnings.length === 1 ? 'Alert' : 'Alerts'}
                </span>
              </>
            ) : (
              <>
                <span className="text-[#B8B1A6] dark:text-[#3A3A42]">·</span>
                <span className="font-mono text-[11px] tabular-nums text-[#6E685F] dark:text-[#9A958C]">
                  {formatBytes(totalBytes)}
                </span>
              </>
            )}
          </div>

          {/* Real-time inline Termux hardware mini-strip */}
          <div className="mt-1 flex items-center gap-2 font-mono text-[10px] leading-none tabular-nums text-[#6E685F] dark:text-[#9A958C]">
            {cpuPct !== null || peakTemp !== null || batteryPct !== null ? (
              <>
                {batteryPct !== null && (
                  <span
                    className={`inline-flex items-center gap-0.5 ${
                      isLowUnpluggedBattery
                        ? 'font-semibold text-[#8A2F3A] dark:text-[#E18993]'
                        : isUnplugged
                          ? 'text-amber-800 dark:text-amber-300'
                          : ''
                    }`}
                    title={
                      isCharging
                        ? 'Phone Battery (Charging)'
                        : isUnplugged && telemetry?.batteryEstimate
                          ? `Not charging · ~${formatShortDuration(telemetry.batteryEstimate.remainingMinutes)} left (est. empty around ${new Date(telemetry.batteryEstimate.estimatedEmptyAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} via ${telemetry.batteryEstimate.source === 'huber' ? `Huber regression, ${telemetry.batteryEstimate.drainRatePctPerHour}%/hr` : `${telemetry.batteryEstimate.drainRatePctPerHour}%/hr est.`})`
                          : isUnplugged
                            ? 'Phone Battery (Not Charging)'
                            : 'Phone Battery'
                    }
                  >
                    {isCharging ? (
                      <BatteryCharging className="h-2.5 w-2.5 text-[#15803D] dark:text-[#34D399]" />
                    ) : isLowUnpluggedBattery ? (
                      <BatteryWarning className="h-2.5 w-2.5" />
                    ) : (
                      <Battery className="h-2.5 w-2.5" />
                    )}
                    {batteryPct}%
                    {isUnplugged
                      ? telemetry?.batteryEstimate
                        ? ` · ~${formatShortDuration(telemetry.batteryEstimate.remainingMinutes)}`
                        : ' unplugged'
                      : ''}
                  </span>
                )}
                {peakTemp !== null && (
                  <span
                    className={`inline-flex items-center gap-0.5 ${
                      isHotTemp ? 'font-semibold text-[#8A2F3A] dark:text-[#E18993]' : ''
                    }`}
                    title="Peak Thermal Sensor"
                  >
                    <Thermometer className="h-2.5 w-2.5" />
                    {peakTemp}°C
                  </span>
                )}
                {cpuPct !== null && (
                  <span className="inline-flex items-center gap-0.5" title="Termux Phone CPU Load">
                    <Cpu className="h-2.5 w-2.5" />
                    {cpuPct}%
                  </span>
                )}
              </>
            ) : (
              <span>
                {telemetry?.health.latencyMs
                  ? `${telemetry.health.latencyMs}ms · Termux Telemetry`
                  : 'Inspect Termux Telemetry'}
              </span>
            )}
          </div>
        </div>
      </button>

      <NasTelemetryModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        onTelemetryUpdated={(next) => setTelemetry(next)}
      />
    </>
  );
}
