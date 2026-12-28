import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, RefreshCw, WifiOff } from 'lucide-react';
import { fetchPublicNasHealth } from '../lib/api';

interface NasOfflineBannerProps {
  onRetry?: () => void;
  retrying?: boolean;
  compact?: boolean;
  context?: 'portfolio' | 'gallery';
  lastCheckedAt?: string | null;
}

export function NasOfflineBanner({
  onRetry,
  retrying = false,
  compact = false,
  context = 'gallery',
  lastCheckedAt = null,
}: NasOfflineBannerProps) {
  const isPortfolio = context === 'portfolio';

  return (
    <div
      role="status"
      aria-live="polite"
      className={`border border-[#DCD5CA] bg-[#F3EFE9]/70 text-center dark:border-[#26262A] dark:bg-[#141416] ${
        compact ? 'px-5 py-8' : 'px-6 py-16 sm:px-10 sm:py-20'
      }`}
    >
      <div className="mx-auto flex h-12 w-12 items-center justify-center border border-[#DCD5CA] bg-[#FAF8F5] dark:border-[#2C2C32] dark:bg-[#1B1B1F]">
        <WifiOff className="h-5 w-5 text-[#6E685F] dark:text-[#9A958C]" />
      </div>

      <p className="mt-5 font-mono text-xs uppercase tracking-[0.14em] text-[#6E685F] dark:text-[#9A958C]">
        max_with_a_camera · Studio Archive
      </p>

      <h2 className="mx-auto mt-2 max-w-xl font-serif text-2xl font-normal leading-snug text-[#181715] sm:text-3xl dark:text-[#F5F3EE]">
        {isPortfolio
          ? 'Portfolio Archive Temporarily Offline'
          : 'Gallery Temporarily Offline — Please Check Back Shortly'}
      </h2>

      <p className="mx-auto mt-3 max-w-md text-xs leading-relaxed text-[#6E685F] dark:text-[#9A958C]">
        {isPortfolio
          ? 'Our private studio photo archive is briefly reconnecting. You can still send a booking inquiry or browse recent work on Instagram in the meantime.'
          : 'Our private studio photo archive is briefly reconnecting. Your gallery selections, notes, and delivery links remain safely preserved.'}
      </p>

      {onRetry && (
        <button
          type="button"
          disabled={retrying}
          onClick={onRetry}
          className="mt-6 inline-flex h-10 items-center gap-2 border border-[#181715] bg-[#181715] px-5 text-xs font-semibold tracking-wide text-[#FAF8F5] transition-colors hover:bg-[#312E2A] disabled:opacity-50 dark:border-[#F5F3EE] dark:bg-[#F5F3EE] dark:text-[#0B0B0C] dark:hover:bg-[#E2DFD7]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${retrying ? 'animate-spin' : ''}`} />
          <span>{retrying ? 'Checking Connection…' : 'Retry Connection'}</span>
        </button>
      )}

      {lastCheckedAt && !retrying && (
        <p className="mt-3 font-mono text-xs tabular-nums text-[#6E685F] dark:text-[#9A958C]">
          Still offline — checked at {lastCheckedAt}
        </p>
      )}

      {isPortfolio && (
        <div className="mt-5 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs text-[#6E685F] dark:text-[#9A958C]">
          <Link
            to="/bookings"
            className="font-medium text-[#181715] underline underline-offset-4 transition-opacity hover:opacity-75 dark:text-[#F5F3EE]"
          >
            Book a Shoot
          </Link>
          <a
            href="https://instagram.com/max_with_a_camera"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 transition-colors hover:text-[#181715] dark:hover:text-[#F5F3EE]"
          >
            <span>@max_with_a_camera</span>
            <ArrowUpRight className="h-3 w-3" />
          </a>
        </div>
      )}
    </div>
  );
}

/**
 * Monitors live Buffalo NAS Gateway availability across public portfolio,
 * proofing galleries, and clean delivery views so broken images gracefully
 * collapse into a branded offline banner instead of broken image icons.
 */
export function useNasOfflineMonitor() {
  const [nasOffline, setNasOffline] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  const [lastFailedCheckAt, setLastFailedCheckAt] = useState<string | null>(null);
  const probingRef = useRef(false);
  const lastProbeRef = useRef(0);

  const checkHealth = useCallback(async (force = false): Promise<boolean> => {
    const now = Date.now();
    if (!force && (probingRef.current || now - lastProbeRef.current < 4000)) {
      return !nasOffline;
    }
    probingRef.current = true;
    lastProbeRef.current = now;
    try {
      const health = await fetchPublicNasHealth();
      const offline = health.mode === 'nas' && (!health.online || !health.nasConnected);
      setNasOffline(offline);
      return !offline;
    } finally {
      probingRef.current = false;
    }
  }, [nasOffline]);

  useEffect(() => {
    void checkHealth(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const reportImageError = useCallback(
    (src: string) => {
      if (!src) return;
      // Ignore non-NAS external Unsplash demo URLs unless NAS itself is offline
      const looksLikeNasOrProxy =
        src.includes('/public/') || src.includes('/api/deliver/') || src.includes('nas.');
      if (!looksLikeNasOrProxy) return;

      void checkHealth(false).then((healthy) => {
        if (!healthy) {
          setNasOffline(true);
        }
      });
    },
    [checkHealth]
  );

  const markOffline = useCallback(() => {
    setNasOffline(true);
  }, []);

  const handleRetry = useCallback(async () => {
    setRetrying(true);
    try {
      const healthy = await checkHealth(true);
      if (healthy) {
        setNasOffline(false);
        setLastFailedCheckAt(null);
        setRetryKey((k) => k + 1);
      } else {
        setLastFailedCheckAt(
          new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        );
      }
    } finally {
      setRetrying(false);
    }
  }, [checkHealth]);

  return {
    nasOffline,
    retrying,
    retryKey,
    lastFailedCheckAt,
    reportImageError,
    markOffline,
    handleRetry,
  };
}
