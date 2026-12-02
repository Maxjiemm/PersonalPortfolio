import React, { useCallback, useEffect, useState } from 'react';
import { Battery, BatteryCharging, Cpu, HardDrive, Thermometer, WifiOff } from 'lucide-react';
import { fetchAdminNasTelemetry, formatBytes } from '../../lib/api';
import type { NasOverviewStatus, NasTelemetryResponse } from '../../types';
import { NasTelemetryModal } from './NasTelemetryModal';

interface StudioAdminNasBadgeProps {
  /** Fallback overview telemetry while initial background probe completes */
  overviewNas?: NasOverviewStatus;
  storageUsedBytes?: number;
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
  const isCharging = Boolean(
    termux?.battery?.status?.toUpperCase().includes('CHARG') &&
      !termux?.battery?.status?.toUpperCase().includes('DISCHARG')
  );

  return (
    <>
      <button
        type="button"
        onClick={() => setModalOpen(true)}
        title="Inspect Buffalo NAS connection & Termux phone hardware telemetry"
        className="group inline-flex items-center gap-2.5 border border-[#DCD5CA] bg-[#F3EFE9]/75 px-3 py-1.5 text-left transition-colors hover:border-[#181715] hover:bg-[#EFEAE2] dark:border-[#2C2C32] dark:bg-[#161619] dark:hover:border-[#F5F3EE] dark:hover:bg-[#1E1E22]"
      >
        {/* Live NAS Status Indicator + Icon */}
        <span className="relative flex h-6 w-6 shrink-0 items-center justify-center border border-[#DCD5CA] bg-[#FAF8F5] dark:border-[#2C2C32] dark:bg-[#111113]">
          {online || isLocal ? (
            <HardDrive className="h-3.5 w-3.5 text-[#181715] dark:text-[#F5F3EE]" />
          ) : (
            <WifiOff className="h-3.5 w-3.5 text-[#9F4A54]" />
          )}
          <span
            aria-hidden="true"
            className={`absolute -right-1 -top-1 h-2 w-2 rounded-full border border-[#FAF8F5] dark:border-[#111113] ${
              isLocal
                ? 'bg-amber-500'
                : online
                  ? 'bg-[#15803D] dark:bg-[#34D399]'
                  : 'bg-[#9F4A54]'
            }`}
          />
        </span>

        {/* Primary Status & Tracked Storage */}
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-[11px] font-medium leading-none text-[#181715] dark:text-[#F5F3EE]">
            <span>{isLocal ? 'Local Disk' : online ? 'Buffalo NAS' : 'NAS Offline'}</span>
            <span className="text-[#B8B1A6] dark:text-[#3A3A42]">·</span>
            <span className="font-mono text-[11px] tabular-nums text-[#6E685F] dark:text-[#9A958C]">
              {formatBytes(totalBytes)}
            </span>
          </div>

          {/* Real-time inline Termux hardware mini-strip (only renders real reported sensors) */}
          <div className="mt-1 flex items-center gap-2 font-mono text-[10px] leading-none tabular-nums text-[#6E685F] dark:text-[#9A958C]">
            {cpuPct !== null || peakTemp !== null || batteryPct !== null ? (
              <>
                {cpuPct !== null && (
                  <span className="inline-flex items-center gap-0.5" title="Termux Phone CPU Load">
                    <Cpu className="h-2.5 w-2.5" />
                    {cpuPct}%
                  </span>
                )}
                {peakTemp !== null && (
                  <span
                    className={`inline-flex items-center gap-0.5 ${
                      peakTemp >= 60 ? 'text-[#9F4A54] dark:text-[#E18993]' : ''
                    }`}
                    title="Peak Thermal Sensor"
                  >
                    <Thermometer className="h-2.5 w-2.5" />
                    {peakTemp}°C
                  </span>
                )}
                {batteryPct !== null && (
                  <span className="inline-flex items-center gap-0.5" title="Phone Battery">
                    {isCharging ? (
                      <BatteryCharging className="h-2.5 w-2.5 text-[#15803D] dark:text-[#34D399]" />
                    ) : (
                      <Battery className="h-2.5 w-2.5" />
                    )}
                    {batteryPct}%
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

      <NasTelemetryModal open={modalOpen} onClose={() => setModalOpen(false)} />
    </>
  );
}
