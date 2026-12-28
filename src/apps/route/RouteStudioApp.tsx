import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Download,
  Image as ImageIcon,
  Loader2,
  MapPin,
  Moon,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Route as RouteIcon,
  Search,
  SlidersHorizontal,
  Sun,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';
import { useToast } from '../../components/Toast';
import {
  loadCachedCityNames,
  resolveCityNameViaNominatim,
  saveCachedCityName,
} from './cityLookup';
import {
  POPULAR_CITY_PRESETS,
  buildRouteFromManualStops,
  computeRecapStats,
  getDemoAlpsTrip,
  getDemoYearRecap,
  getTravelProgress,
  getUnresolvedVisitedStops,
  parseGpsFile,
  prepareAnimatedRoute,
  sampleRouteAtProgress,
} from './parsers';
import { renderRouteFrame } from './tileRenderer';
import { exportRoutePng, exportRouteVideo } from './videoExporter';
import {
  ASPECT_FORMATS,
  DEFAULT_ANIMATION_CONFIG,
  MAP_STYLES,
  ROUTE_COLOR_SWATCHES,
  TRANSPORT_LABELS,
  type AnimationConfig,
  type AspectFormatId,
  type CameraMode,
  type ManualStop,
  type MapStyleId,
  type PacingMode,
  type ParsedTrackResult,
  type RouteDetailLevel,
  type RouteFilterMode,
  type RoutePoint,
  type TransportMode,
} from './types';

type InspectorTab = 'route' | 'stops' | 'style';
type RouteSourceMode = 'file' | 'manual';
type RecapPeriodMode = 'month' | 'year' | 'custom';

interface NominatimPlace {
  place_id: number;
  display_name: string;
  lat: string;
  lon: string;
}

const STOP_TRANSPORT_MODES: TransportMode[] = ['car', 'plane', 'train', 'bike', 'walk', 'boat'];
const MARKER_OPTIONS: Array<'auto' | TransportMode> = ['auto', 'car', 'plane', 'train', 'bike', 'walk', 'boat', 'dot'];
const SPEED_OPTIONS = [0.5, 1, 2] as const;

export default function RouteStudioApp() {
  const { theme, toggleTheme } = useTheme();
  const { showToast } = useToast();

  // Keep /apps/route unlisted from search engines
  useEffect(() => {
    const previousTitle = document.title;
    document.title = 'Route Studio — Apps';

    const existing = document.querySelector('meta[name="robots"]') as HTMLMetaElement | null;
    const prevContent = existing?.content ?? null;
    let created = false;
    let meta = existing;
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'robots';
      document.head.appendChild(meta);
      created = true;
    }
    meta.content = 'noindex, nofollow';

    return () => {
      document.title = previousTitle;
      if (created && meta) {
        meta.remove();
      } else if (meta && prevContent !== null) {
        meta.content = prevContent;
      }
    };
  }, []);

  const demo = useMemo(() => getDemoAlpsTrip(), []);
  const yearDemo = useMemo(() => getDemoYearRecap(), []);

  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('route');
  const [sourceMode, setSourceMode] = useState<RouteSourceMode>('manual');
  const [activeDemoKind, setActiveDemoKind] = useState<'alps' | 'year'>('alps');
  const [config, setConfig] = useState<AnimationConfig>(() => ({
    ...DEFAULT_ANIMATION_CONFIG,
    tripTitle: demo.title,
  }));

  // File import & recap period state
  const [parsedTrack, setParsedTrack] = useState<ParsedTrackResult | null>(null);
  const [periodMode, setPeriodMode] = useState<RecapPeriodMode>('custom');
  const [selectedMonth, setSelectedMonth] = useState('');
  const [selectedYear, setSelectedYear] = useState('');
  const [filterMode, setFilterMode] = useState<RouteFilterMode>('recap');
  const [resolvedCities, setResolvedCities] = useState<Record<string, string>>(() =>
    loadCachedCityNames()
  );
  const [resolvingCities, setResolvingCities] = useState(false);
  const [dateStart, setDateStart] = useState('');
  const [dateEnd, setDateEnd] = useState('');
  const [fileError, setFileError] = useState('');
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Manual stops state
  const [manualStops, setManualStops] = useState<ManualStop[]>(demo.stops);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<NominatimPlace[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');

  // Playback state
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0.55);
  const [speed, setSpeed] = useState<number>(1);
  const [tileTick, setTileTick] = useState(0);

  // Export state
  const [exportingPng, setExportingPng] = useState(false);
  const [exportState, setExportState] = useState<{
    active: boolean;
    stage: 'tiles' | 'recording' | 'saving';
    progress: number;
  }>({ active: false, stage: 'tiles', progress: 0 });
  const exportAbortRef = useRef<AbortController | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageContainerRef = useRef<HTMLDivElement | null>(null);
  const progressRef = useRef(progress);
  progressRef.current = progress;

  const activePoints: RoutePoint[] = useMemo(() => {
    if (sourceMode === 'file' && parsedTrack) {
      return prepareAnimatedRoute(parsedTrack.rawPoints, dateStart, dateEnd, {
        filterMode,
        detailLevel: config.routeDetail,
        resolvedCities,
      });
    }
    if (activeDemoKind === 'year') {
      return yearDemo.points;
    }
    return buildRouteFromManualStops(manualStops, '2026-07-14');
  }, [
    sourceMode,
    parsedTrack,
    dateStart,
    dateEnd,
    filterMode,
    config.routeDetail,
    resolvedCities,
    activeDemoKind,
    yearDemo.points,
    manualStops,
  ]);

  // Live reverse-geocode any visited stops without an exact city name match yet
  useEffect(() => {
    if (sourceMode !== 'file' || activePoints.length === 0) {
      setResolvingCities(false);
      return;
    }
    const unresolved = getUnresolvedVisitedStops(activePoints, resolvedCities, 16);
    if (unresolved.length === 0) {
      setResolvingCities(false);
      return;
    }

    const controller = new AbortController();
    let cancelled = false;
    setResolvingCities(true);

    (async () => {
      for (let i = 0; i < unresolved.length; i++) {
        if (cancelled || controller.signal.aborted) break;
        const stop = unresolved[i];
        const name = await resolveCityNameViaNominatim(stop.lat, stop.lng, controller.signal);
        if (cancelled || controller.signal.aborted) break;
        if (name) {
          saveCachedCityName(stop.key, name);
          setResolvedCities((prev) =>
            prev[stop.key] === name ? prev : { ...prev, [stop.key]: name }
          );
        }
        if (i < unresolved.length - 1) {
          await new Promise<void>((resolve) => {
            const tid = window.setTimeout(resolve, 1100);
            controller.signal.addEventListener(
              'abort',
              () => {
                window.clearTimeout(tid);
                resolve();
              },
              { once: true }
            );
          });
        }
      }
      if (!cancelled) setResolvingCities(false);
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [sourceMode, activePoints, resolvedCities]);

  const recapStats = useMemo(() => computeRecapStats(activePoints), [activePoints]);
  const totalDistanceKm = recapStats.totalKm;

  const sampledState = useMemo(
    () =>
      sampleRouteAtProgress(
        activePoints,
        getTravelProgress(progress, config.showEndCard, activePoints.length),
        config.pacingMode
      ),
    [activePoints, progress, config.showEndCard, config.pacingMode]
  );

  // Redraw canvas helper
  const drawPreview = useCallback(
    (p: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const spec = ASPECT_FORMATS[config.format];
      if (canvas.width !== spec.width || canvas.height !== spec.height) {
        canvas.width = spec.width;
        canvas.height = spec.height;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      renderRouteFrame(ctx, spec.width, spec.height, activePoints, p, config, () => {
        setTileTick((t) => t + 1);
      });
    },
    [activePoints, config]
  );

  // Redraw whenever config, points, progress, or streamed tiles update
  useEffect(() => {
    drawPreview(progress);
  }, [drawPreview, progress, tileTick]);

  // Playback rAF loop
  useEffect(() => {
    if (!playing || activePoints.length < 2) return;
    let rafId = 0;
    let lastTime = performance.now();

    const step = (now: number) => {
      const dtSec = Math.min(0.1, (now - lastTime) / 1000);
      lastTime = now;
      const next = progressRef.current + (dtSec * speed) / Math.max(1, config.durationSec);
      if (next >= 1) {
        setProgress(1);
        setPlaying(false);
        return;
      }
      setProgress(next);
      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [playing, speed, config.durationSec, activePoints.length]);

  // Spacebar play/pause shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.code === 'Space' && !exportState.active) {
        e.preventDefault();
        if (progressRef.current >= 0.999) {
          setProgress(0);
          setPlaying(true);
        } else {
          setPlaying((v) => !v);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [exportState.active]);

  const handleTogglePlay = () => {
    if (activePoints.length < 2) return;
    if (playing) {
      setPlaying(false);
    } else {
      if (progress >= 0.999) setProgress(0);
      setPlaying(true);
    }
  };

  const handleRestart = () => {
    setProgress(0);
    setPlaying(true);
  };

  const handleImportFile = useCallback(
    async (file: File) => {
      setFileError('');
      try {
        const text = await file.text();
        const result = parseGpsFile(file.name, text);
        setParsedTrack(result);
        setDateStart(result.defaultStartIso);
        setDateEnd(result.defaultEndIso);
        setSelectedMonth(result.availableMonths[0]?.key || '');
        setSelectedYear(result.availableYears[0] || '');
        setPeriodMode('custom');
        setFilterMode('recap');
        setSourceMode('file');
        setPlaying(false);
        setProgress(0);
        const cleanTitle = file.name.replace(/\.(json|gpx|xml)$/i, '').replace(/[_-]+/g, ' ').trim();
        if (cleanTitle && cleanTitle.length <= 42) {
          setConfig((prev) => ({ ...prev, tripTitle: cleanTitle }));
        }
        showToast(`Loaded ${result.rawPoints.length.toLocaleString()} GPS points`, 'success');
        setPlaying(true);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to parse GPS file.';
        setFileError(msg);
        showToast(msg, 'error');
      }
    },
    [showToast]
  );

  const handleLoadDemo = () => {
    setManualStops(demo.stops);
    setActiveDemoKind('alps');
    setSourceMode('manual');
    setFileError('');
    setConfig((prev) => ({
      ...prev,
      tripTitle: demo.title,
      pacingMode: 'distance',
      cameraMode: 'cinematic',
    }));
    setProgress(0);
    setPlaying(true);
    showToast('Loaded Alps Road Trip demo', 'default');
  };

  const handleLoadYearDemo = () => {
    setManualStops(yearDemo.stops);
    setActiveDemoKind('year');
    setSourceMode('manual');
    setFileError('');
    setConfig((prev) => ({
      ...prev,
      tripTitle: yearDemo.title,
      pacingMode: 'calendar',
      cameraMode: 'recap',
      showEndCard: true,
    }));
    setProgress(0);
    setPlaying(true);
    showToast('Loaded 2026 Travel Recap demo', 'default');
  };

  const applyMonthRecap = (monthKey: string) => {
    if (!monthKey || !parsedTrack) return;
    const [yStr, mStr] = monthKey.split('-');
    const year = Number(yStr);
    const month = Number(mStr);
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    setSelectedMonth(monthKey);
    setDateStart(`${yStr}-${mStr}-01`);
    setDateEnd(`${yStr}-${mStr}-${String(lastDay).padStart(2, '0')}`);
    setSourceMode('file');
    const label = parsedTrack.availableMonths.find((m) => m.key === monthKey)?.label || monthKey;
    setConfig((prev) => ({
      ...prev,
      tripTitle: `${label} Recap`,
      pacingMode: 'calendar',
      cameraMode: 'recap',
      showEndCard: true,
    }));
    setProgress(0);
  };

  const applyYearRecap = (year: string) => {
    if (!year) return;
    setSelectedYear(year);
    setDateStart(`${year}-01-01`);
    setDateEnd(`${year}-12-31`);
    setSourceMode('file');
    setFilterMode('recap');
    setConfig((prev) => ({
      ...prev,
      tripTitle: `${year} Travel Recap`,
      pacingMode: 'calendar',
      cameraMode: 'recap',
      showEndCard: true,
    }));
    setProgress(0);
  };

  const applyQuickRange = (days: number | 'all') => {
    if (!parsedTrack) return;
    if (days === 'all') {
      setDateStart(parsedTrack.minDateIso);
      setDateEnd(parsedTrack.maxDateIso);
    } else {
      const endMs = Date.parse(`${parsedTrack.maxDateIso}T00:00:00Z`);
      const startIso = new Date(endMs - (days - 1) * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      setDateStart(startIso < parsedTrack.minDateIso ? parsedTrack.minDateIso : startIso);
      setDateEnd(parsedTrack.maxDateIso);
    }
    setProgress(0);
  };

  // Manual stop city search via OpenStreetMap Nominatim
  const handleCitySearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchQuery.trim();
    if (!q) return;
    setSearching(true);
    setSearchError('');
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&limit=5&q=${encodeURIComponent(q)}`,
        { headers: { Accept: 'application/json' } }
      );
      if (!res.ok) throw new Error('Place search is temporarily unavailable.');
      const data = (await res.json()) as NominatimPlace[];
      setSearchResults(data);
      if (data.length === 0) setSearchError('No matching places found.');
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Unable to search places right now.');
    } finally {
      setSearching(false);
    }
  };

  const addStop = (name: string, lat: number, lng: number) => {
    const shortName = name.split(',')[0].trim().slice(0, 28) || 'Stop';
    setManualStops((prev) => [
      ...prev,
      {
        id: `stop_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: shortName,
        lat,
        lng,
        mode: 'car',
      },
    ]);
    setActiveDemoKind('alps');
    setSourceMode('manual');
    setSearchResults([]);
    setSearchQuery('');
    setProgress(1);
  };

  const moveStop = (index: number, delta: -1 | 1) => {
    setActiveDemoKind('alps');
    setManualStops((prev) => {
      const next = [...prev];
      const target = index + delta;
      if (target < 0 || target >= next.length) return prev;
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const updateStopMode = (id: string, mode: TransportMode) => {
    setActiveDemoKind('alps');
    setManualStops((prev) => prev.map((s) => (s.id === id ? { ...s, mode } : s)));
  };

  const removeStop = (id: string) => {
    setActiveDemoKind('alps');
    setManualStops((prev) => prev.filter((s) => s.id !== id));
  };

  const handleExportPng = async () => {
    if (activePoints.length === 0) return;
    setExportingPng(true);
    try {
      await exportRoutePng(activePoints, progress, config);
      showToast('PNG snapshot downloaded', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'PNG export failed', 'error');
    } finally {
      setExportingPng(false);
    }
  };

  const handleExportVideo = async () => {
    if (activePoints.length < 2) {
      showToast('Add at least two points or stops before exporting video', 'error');
      return;
    }
    setPlaying(false);
    const controller = new AbortController();
    exportAbortRef.current = controller;
    setExportState({ active: true, stage: 'tiles', progress: 0 });

    try {
      const { ext } = await exportRouteVideo(
        activePoints,
        config,
        {
          onStage: (stage) => setExportState((prev) => ({ ...prev, stage })),
          onProgress: (ratio) => setExportState((prev) => ({ ...prev, progress: ratio })),
        },
        controller.signal
      );
      showToast(`Exported ${ext.toUpperCase()} animation`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Video export failed';
      if (msg !== 'Export cancelled') {
        showToast(msg, 'error');
      }
    } finally {
      exportAbortRef.current = null;
      setExportState({ active: false, stage: 'tiles', progress: 0 });
    }
  };

  const handleCancelExport = () => {
    exportAbortRef.current?.abort();
  };

  const formatSpec = ASPECT_FORMATS[config.format];
  const elapsedSec = (progress * config.durationSec).toFixed(1);
  const formattedDate = Number.isFinite(sampledState.timeMs)
    ? new Date(sampledState.timeMs).toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : '';

  return (
    <div className="flex min-h-screen flex-col bg-[#FAF8F5] text-[#181715] transition-colors duration-200 dark:bg-[#0B0B0C] dark:text-[#F5F3EE]">
      {/* Minimal Studio Top Bar */}
      <header className="sticky top-0 z-30 border-b border-[#E6E0D6] bg-[#FAF8F5]/92 backdrop-blur-md dark:border-[#26262A] dark:bg-[#0B0B0C]/92">
        <div className="flex h-14 items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <Link
              to="/apps"
              aria-label="Back to Apps"
              className="inline-flex min-h-10 items-center gap-1.5 text-xs font-medium text-[#6E685F] transition-colors hover:text-[#181715] whitespace-nowrap shrink-0 dark:text-[#9A958C] dark:hover:text-[#F5F3EE]"
            >
              <ArrowLeft aria-hidden="true" className="h-3.5 w-3.5" />
              <span>Apps</span>
            </Link>
            <span aria-hidden="true" className="h-4 w-px shrink-0 bg-[#E6E0D6] dark:bg-[#26262A]" />
            <span className="truncate font-serif text-lg font-medium tracking-[0.02em] text-[#181715] dark:text-[#F5F3EE]">
              Route Studio
            </span>
            <span className="hidden rounded-full border border-[#E6E0D6] bg-[#F3EFE9] px-2 py-0.5 font-mono text-xs text-[#6E685F] md:inline dark:border-[#26262A] dark:bg-[#141416] dark:text-[#9A958C]">
              100% local
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              aria-pressed={theme === 'dark'}
              className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#E6E0D6] bg-[#F3EFE9]/70 text-[#181715] transition-colors hover:bg-[#ECE6DC] sm:w-auto sm:gap-1.5 sm:px-3 dark:border-[#26262A] dark:bg-[#141416] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
            >
              {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
              <span className="hidden text-xs font-medium sm:inline">
                {theme === 'dark' ? 'Light' : 'Dark'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => void handleExportPng()}
              disabled={exportingPng || activePoints.length === 0 || exportState.active}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#DCD5CA] bg-[#FAF8F5] px-3 text-xs font-medium text-[#181715] transition-colors hover:bg-[#EFEAE2] disabled:opacity-50 dark:border-[#2C2C32] dark:bg-[#141416] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
            >
              {exportingPng ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ImageIcon className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">PNG</span>
            </button>

            <button
              type="button"
              onClick={() => void handleExportVideo()}
              disabled={activePoints.length < 2 || exportState.active}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#181715] px-3.5 text-xs font-semibold text-[#FAF8F5] transition-colors hover:bg-[#312E2A] disabled:opacity-50 dark:bg-[#F5F3EE] dark:text-[#0B0B0C] dark:hover:bg-[#E2DFD7]"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export Video</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Split Workspace */}
      <div className="flex flex-1 flex-col lg:grid lg:grid-cols-[360px_minmax(0,1fr)]">
        {/* Left Inspector Sidebar */}
        <aside className="order-2 border-t border-[#E6E0D6] bg-[#FAF8F5] lg:order-1 lg:h-[calc(100vh-3.5rem)] lg:overflow-y-auto lg:border-r lg:border-t-0 dark:border-[#26262A] dark:bg-[#111113]">
          {/* Inspector Tabs */}
          <div className="sticky top-0 z-10 border-b border-[#E6E0D6] bg-[#FAF8F5] p-3 dark:border-[#26262A] dark:bg-[#111113]">
            <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#F3EFE9] p-1 dark:bg-[#141416]">
              {(
                [
                  { id: 'route', label: 'Route', Icon: RouteIcon },
                  { id: 'stops', label: 'Stops', Icon: MapPin },
                  { id: 'style', label: 'Style', Icon: SlidersHorizontal },
                ] as const
              ).map(({ id, label, Icon }) => {
                const active = inspectorTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setInspectorTab(id)}
                    className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-md text-xs font-medium transition-colors ${
                      active
                        ? 'border border-[#E6E0D6] bg-[#FAF8F5] text-[#181715] shadow-xs dark:border-[#34343B] dark:bg-[#242429] dark:text-[#F5F3EE]'
                        : 'border border-transparent text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-6 p-4">
            {/* TAB 1: ROUTE & GPS IMPORT */}
            {inspectorTab === 'route' && (
              <>
                <div>
                  <label
                    htmlFor="route-trip-title"
                    className="block text-xs font-medium text-[#181715] dark:text-[#F5F3EE]"
                  >
                    Trip Title
                  </label>
                  <input
                    id="route-trip-title"
                    type="text"
                    value={config.tripTitle}
                    onChange={(e) => setConfig((prev) => ({ ...prev, tripTitle: e.target.value }))}
                    placeholder="e.g. Alps Road Trip"
                    maxLength={48}
                    className="mt-1.5 h-10 w-full rounded-lg border border-[#DCD5CA] bg-[#FAF8F5] px-3 text-sm text-[#181715] placeholder:text-[#6E685F]/60 focus:border-[#181715] focus:outline-none dark:border-[#26262A] dark:bg-[#0B0B0C] dark:text-[#F5F3EE] dark:focus:border-[#F5F3EE]"
                  />
                </div>

                {/* Dropzone */}
                <div>
                  <p className="text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">
                    Import GPS Timeline
                  </p>
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setIsDraggingFile(true);
                    }}
                    onDragLeave={() => setIsDraggingFile(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setIsDraggingFile(false);
                      const file = e.dataTransfer.files?.[0];
                      if (file) void handleImportFile(file);
                    }}
                    className={`mt-1.5 flex flex-col items-center justify-center rounded-xl border border-dashed px-4 py-7 text-center transition-colors ${
                      isDraggingFile
                        ? 'border-[#181715] bg-[#EFEAE2] dark:border-[#F5F3EE] dark:bg-[#1E1E22]'
                        : 'border-[#DCD5CA] bg-[#F3EFE9]/50 dark:border-[#2C2C32] dark:bg-[#141416]'
                    }`}
                  >
                    <Upload className="h-5 w-5 text-[#6E685F] dark:text-[#9A958C]" />
                    <p className="mt-2.5 text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">
                      Drop Google Timeline <span className="font-mono">.json</span> or{' '}
                      <span className="font-mono">.gpx</span>
                    </p>
                    <p className="mt-1 text-xs text-[#6E685F] dark:text-[#9A958C]">
                      Processed locally — never leaves your device.
                    </p>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".json,.gpx,.xml,application/json,application/gpx+xml"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void handleImportFile(file);
                        e.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#181715] px-4 text-xs font-semibold text-[#FAF8F5] transition-colors hover:bg-[#312E2A] dark:bg-[#F5F3EE] dark:text-[#0B0B0C] dark:hover:bg-[#E2DFD7]"
                    >
                      Choose File
                    </button>
                  </div>

                  {fileError && (
                    <p
                      role="alert"
                      className="mt-2 rounded-lg border border-[#9F4A54]/30 bg-[#9F4A54]/5 px-3 py-2 text-xs text-[#8A2F3A] dark:text-[#E18993]"
                    >
                      {fileError}
                    </p>
                  )}

                  {/* Collapsible Google Timeline export guide */}
                  <div className="mt-3 rounded-lg border border-[#E6E0D6] dark:border-[#26262A]">
                    <button
                      type="button"
                      aria-expanded={guideOpen}
                      onClick={() => setGuideOpen((v) => !v)}
                      className="flex w-full items-center justify-between px-3 py-2.5 text-left text-xs font-medium text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]"
                    >
                      <span>How to export Google Maps Timeline</span>
                      {guideOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                    </button>
                    {guideOpen && (
                      <div className="space-y-2.5 border-t border-[#E6E0D6] px-3 py-3 text-xs leading-relaxed text-[#6E685F] dark:border-[#26262A] dark:text-[#9A958C]">
                        <div>
                          <p className="font-semibold text-[#181715] dark:text-[#F5F3EE]">Android</p>
                          <p>
                            Settings → Location → Location services → Timeline →{' '}
                            <strong>Export Timeline data</strong>.
                          </p>
                        </div>
                        <div>
                          <p className="font-semibold text-[#181715] dark:text-[#F5F3EE]">iPhone</p>
                          <p>
                            Google Maps → Profile → Your Timeline → ⋯ → Location &amp; privacy settings →{' '}
                            <strong>Export Timeline data</strong>.
                          </p>
                        </div>
                        <p>Also supports legacy Takeout JSON and Strava/Komoot/Polarsteps GPX tracks.</p>
                      </div>
                    )}
                  </div>
                </div>

                {/* Recap period switcher when a GPS file is loaded */}
                {parsedTrack && (
                  <div className="space-y-3 rounded-xl border border-[#E6E0D6] bg-[#F3EFE9]/50 p-3.5 dark:border-[#26262A] dark:bg-[#141416]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#181715] dark:text-[#F5F3EE]">
                        {parsedTrack.sourceLabel}
                      </span>
                      <span className="font-mono text-xs tabular-nums text-[#6E685F] dark:text-[#9A958C]">
                        {parsedTrack.rawPoints.length.toLocaleString()} pts
                      </span>
                    </div>

                    {/* Month / Year / Custom period switcher */}
                    <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#E6E0D6]/60 p-0.5 dark:bg-[#1E1E22]">
                      {(
                        [
                          { id: 'month', label: 'Month' },
                          { id: 'year', label: 'Year' },
                          { id: 'custom', label: 'Custom' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setPeriodMode(opt.id);
                            if (opt.id === 'month' && parsedTrack.availableMonths.length > 0) {
                              applyMonthRecap(selectedMonth || parsedTrack.availableMonths[0].key);
                            } else if (opt.id === 'year' && parsedTrack.availableYears.length > 0) {
                              applyYearRecap(selectedYear || parsedTrack.availableYears[0]);
                            }
                          }}
                          className={`rounded-md py-1 text-xs font-medium transition-colors ${
                            periodMode === opt.id
                              ? 'bg-[#FAF8F5] text-[#181715] shadow-xs dark:bg-[#2C2C32] dark:text-[#F5F3EE]'
                              : 'text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>

                    {periodMode === 'month' && (
                      <select
                        value={selectedMonth}
                        onChange={(e) => applyMonthRecap(e.target.value)}
                        aria-label="Select month for recap"
                        className="h-9 w-full rounded-md border border-[#DCD5CA] bg-[#FAF8F5] px-2.5 text-xs text-[#181715] dark:border-[#2C2C32] dark:bg-[#0B0B0C] dark:text-[#F5F3EE]"
                      >
                        {parsedTrack.availableMonths.map((m) => (
                          <option key={m.key} value={m.key}>
                            {m.label} ({m.count.toLocaleString()} pts)
                          </option>
                        ))}
                      </select>
                    )}

                    {periodMode === 'year' && (
                      <select
                        value={selectedYear}
                        onChange={(e) => applyYearRecap(e.target.value)}
                        aria-label="Select year for recap"
                        className="h-9 w-full rounded-md border border-[#DCD5CA] bg-[#FAF8F5] px-2.5 text-xs text-[#181715] dark:border-[#2C2C32] dark:bg-[#0B0B0C] dark:text-[#F5F3EE]"
                      >
                        {parsedTrack.availableYears.map((y) => (
                          <option key={y} value={y}>
                            {y} Full Year Recap
                          </option>
                        ))}
                      </select>
                    )}

                    {periodMode === 'custom' && (
                      <>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-xs text-[#6E685F] dark:text-[#9A958C]">From</label>
                            <input
                              type="date"
                              value={dateStart}
                              min={parsedTrack.minDateIso}
                              max={dateEnd || parsedTrack.maxDateIso}
                              onChange={(e) => {
                                setDateStart(e.target.value);
                                setSourceMode('file');
                                setProgress(0);
                              }}
                              className="mt-1 h-9 w-full rounded-md border border-[#DCD5CA] bg-[#FAF8F5] px-2 text-xs text-[#181715] dark:border-[#2C2C32] dark:bg-[#0B0B0C] dark:text-[#F5F3EE]"
                            />
                          </div>
                          <div>
                            <label className="block text-xs text-[#6E685F] dark:text-[#9A958C]">To</label>
                            <input
                              type="date"
                              value={dateEnd}
                              min={dateStart || parsedTrack.minDateIso}
                              max={parsedTrack.maxDateIso}
                              onChange={(e) => {
                                setDateEnd(e.target.value);
                                setSourceMode('file');
                                setProgress(0);
                              }}
                              className="mt-1 h-9 w-full rounded-md border border-[#DCD5CA] bg-[#FAF8F5] px-2 text-xs text-[#181715] dark:border-[#2C2C32] dark:bg-[#0B0B0C] dark:text-[#F5F3EE]"
                            />
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() => applyQuickRange(7)}
                            className="rounded-md border border-[#DCD5CA] bg-[#FAF8F5] px-2.5 py-1 text-xs text-[#181715] hover:bg-[#EFEAE2] dark:border-[#2C2C32] dark:bg-[#1B1B1F] dark:text-[#F5F3EE]"
                          >
                            Last 7d
                          </button>
                          <button
                            type="button"
                            onClick={() => applyQuickRange(30)}
                            className="rounded-md border border-[#DCD5CA] bg-[#FAF8F5] px-2.5 py-1 text-xs text-[#181715] hover:bg-[#EFEAE2] dark:border-[#2C2C32] dark:bg-[#1B1B1F] dark:text-[#F5F3EE]"
                          >
                            Last 30d
                          </button>
                          <button
                            type="button"
                            onClick={() => applyQuickRange('all')}
                            className="rounded-md border border-[#DCD5CA] bg-[#FAF8F5] px-2.5 py-1 text-xs text-[#181715] hover:bg-[#EFEAE2] dark:border-[#2C2C32] dark:bg-[#1B1B1F] dark:text-[#F5F3EE]"
                          >
                            Full Range
                          </button>
                        </div>
                      </>
                    )}

                    <label className="flex cursor-pointer items-center justify-between gap-2 border-t border-[#E6E0D6] pt-2.5 text-xs text-[#181715] dark:border-[#26262A] dark:text-[#F5F3EE]">
                      <span>Filter short local hops (recap)</span>
                      <input
                        type="checkbox"
                        checked={filterMode === 'recap'}
                        onChange={(e) => setFilterMode(e.target.checked ? 'recap' : 'all')}
                        className="h-4 w-4 accent-[#181715] dark:accent-[#F5F3EE]"
                      />
                    </label>
                  </div>
                )}

                {/* Recap Stats Summary + Demo Buttons */}
                <div className="space-y-3 border-t border-[#E6E0D6] pt-4 dark:border-[#26262A]">
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-lg border border-[#E6E0D6] bg-[#F3EFE9]/50 px-2 py-2 dark:border-[#26262A] dark:bg-[#141416]">
                      <p className="font-mono text-xs font-semibold tabular-nums text-[#181715] dark:text-[#F5F3EE]">
                        {recapStats.totalKm.toLocaleString()} km
                      </p>
                      <p className="text-xs text-[#6E685F] dark:text-[#9A958C]">Total</p>
                    </div>
                    <div className="rounded-lg border border-[#E6E0D6] bg-[#F3EFE9]/50 px-2 py-2 dark:border-[#26262A] dark:bg-[#141416]">
                      <p className="font-mono text-xs font-semibold tabular-nums text-[#181715] dark:text-[#F5F3EE]">
                        {recapStats.activeDays}
                      </p>
                      <p className="text-xs text-[#6E685F] dark:text-[#9A958C]">
                        {recapStats.activeDays === 1 ? 'Day' : 'Days'}
                      </p>
                    </div>
                    <div className="rounded-lg border border-[#E6E0D6] bg-[#F3EFE9]/50 px-2 py-2 dark:border-[#26262A] dark:bg-[#141416]">
                      <p className="font-mono text-xs font-semibold tabular-nums text-[#181715] dark:text-[#F5F3EE]">
                        {recapStats.farthestKm.toLocaleString()} km
                      </p>
                      <p className="text-xs text-[#6E685F] dark:text-[#9A958C]">Farthest</p>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={handleLoadDemo}
                      className="inline-flex h-9 items-center justify-center rounded-lg border border-[#DCD5CA] px-2.5 text-xs font-medium text-[#181715] transition-colors hover:bg-[#EFEAE2] dark:border-[#2C2C32] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
                    >
                      Alps Trip Demo
                    </button>
                    <button
                      type="button"
                      onClick={handleLoadYearDemo}
                      className="inline-flex h-9 items-center justify-center rounded-lg border border-[#DCD5CA] px-2.5 text-xs font-medium text-[#181715] transition-colors hover:bg-[#EFEAE2] dark:border-[#2C2C32] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
                    >
                      Year Recap Demo
                    </button>
                  </div>
                </div>
              </>
            )}

            {/* TAB 2: MANUAL STOPS */}
            {inspectorTab === 'stops' && (
              <>
                <form onSubmit={(e) => void handleCitySearch(e)} className="space-y-2">
                  <label
                    htmlFor="route-city-search"
                    className="block text-xs font-medium text-[#181715] dark:text-[#F5F3EE]"
                  >
                    Search a city or place
                  </label>
                  <div className="flex gap-2">
                    <div className="relative flex-1">
                      <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#6E685F] dark:text-[#9A958C]" />
                      <input
                        id="route-city-search"
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="e.g. Stelvio Pass, Lisbon..."
                        className="h-10 w-full rounded-lg border border-[#DCD5CA] bg-[#FAF8F5] pr-3 pl-8.5 text-sm text-[#181715] focus:border-[#181715] focus:outline-none dark:border-[#26262A] dark:bg-[#0B0B0C] dark:text-[#F5F3EE] dark:focus:border-[#F5F3EE]"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={searching}
                      className="inline-flex h-10 shrink-0 items-center justify-center rounded-lg bg-[#181715] px-3.5 text-xs font-semibold text-[#FAF8F5] disabled:opacity-50 dark:bg-[#F5F3EE] dark:text-[#0B0B0C]"
                    >
                      {searching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Find'}
                    </button>
                  </div>
                </form>

                {searchError && (
                  <p className="text-xs text-[#8A2F3A] dark:text-[#E18993]">{searchError}</p>
                )}

                {searchResults.length > 0 && (
                  <ul className="divide-y divide-[#E6E0D6] rounded-lg border border-[#E6E0D6] bg-[#FAF8F5] dark:divide-[#26262A] dark:border-[#26262A] dark:bg-[#0B0B0C]">
                    {searchResults.map((place) => (
                      <li key={place.place_id}>
                        <button
                          type="button"
                          onClick={() =>
                            addStop(place.display_name, Number(place.lat), Number(place.lon))
                          }
                          className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-xs text-[#181715] hover:bg-[#F3EFE9] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
                        >
                          <span className="truncate">{place.display_name}</span>
                          <Plus className="h-3.5 w-3.5 shrink-0 opacity-60" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}

                {/* Quick preset chips */}
                <div>
                  <p className="text-xs text-[#6E685F] dark:text-[#9A958C]">Quick add</p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {POPULAR_CITY_PRESETS.map((city) => (
                      <button
                        key={city.name}
                        type="button"
                        onClick={() => addStop(city.name, city.lat, city.lng)}
                        className="rounded-md border border-[#E6E0D6] bg-[#F3EFE9]/60 px-2.5 py-1 text-xs text-[#181715] hover:bg-[#EFEAE2] dark:border-[#26262A] dark:bg-[#141416] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
                      >
                        + {city.name}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Active stops list */}
                <div className="space-y-2 border-t border-[#E6E0D6] pt-4 dark:border-[#26262A]">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">
                      Stops ({manualStops.length})
                    </p>
                    {sourceMode === 'file' && (
                      <button
                        type="button"
                        onClick={() => {
                          setSourceMode('manual');
                          setProgress(0);
                        }}
                        className="text-xs font-medium text-[#181715] underline underline-offset-4 dark:text-[#F5F3EE]"
                      >
                        Use manual route
                      </button>
                    )}
                  </div>

                  {manualStops.length === 0 ? (
                    <p className="py-4 text-xs text-[#6E685F] dark:text-[#9A958C]">
                      Add at least two stops to build an animated route.
                    </p>
                  ) : (
                    <ul className="space-y-2">
                      {manualStops.map((stop, idx) => (
                        <li
                          key={stop.id}
                          className="rounded-lg border border-[#E6E0D6] bg-[#F3EFE9]/40 p-2.5 dark:border-[#26262A] dark:bg-[#141416]"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-2">
                              <span className="font-mono text-xs tabular-nums text-[#6E685F] dark:text-[#9A958C]">
                                {idx + 1}.
                              </span>
                              <span className="truncate text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">
                                {stop.name}
                              </span>
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                              <button
                                type="button"
                                onClick={() => moveStop(idx, -1)}
                                disabled={idx === 0}
                                aria-label={`Move ${stop.name} up`}
                                className="rounded p-1 text-[#6E685F] hover:bg-[#EFEAE2] disabled:opacity-30 dark:text-[#9A958C] dark:hover:bg-[#1E1E22]"
                              >
                                <ArrowUp className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => moveStop(idx, 1)}
                                disabled={idx === manualStops.length - 1}
                                aria-label={`Move ${stop.name} down`}
                                className="rounded p-1 text-[#6E685F] hover:bg-[#EFEAE2] disabled:opacity-30 dark:text-[#9A958C] dark:hover:bg-[#1E1E22]"
                              >
                                <ArrowDown className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => removeStop(stop.id)}
                                aria-label={`Remove ${stop.name}`}
                                className="rounded p-1 text-[#6E685F] hover:bg-[#9F4A54]/10 hover:text-[#8A2F3A] dark:text-[#9A958C] dark:hover:text-[#E18993]"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                          </div>

                          {idx > 0 && (
                            <div className="mt-2 flex items-center justify-between gap-2">
                              <span className="text-xs text-[#6E685F] dark:text-[#9A958C]">
                                Leg travel mode
                              </span>
                              <select
                                value={stop.mode}
                                onChange={(e) => updateStopMode(stop.id, e.target.value as TransportMode)}
                                aria-label={`Travel mode to ${stop.name}`}
                                className="h-7 rounded-md border border-[#DCD5CA] bg-[#FAF8F5] px-2 text-xs text-[#181715] dark:border-[#2C2C32] dark:bg-[#0B0B0C] dark:text-[#F5F3EE]"
                              >
                                {STOP_TRANSPORT_MODES.map((m) => (
                                  <option key={m} value={m}>
                                    {TRANSPORT_LABELS[m]}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </>
            )}

            {/* TAB 3: STYLE & CAMERA */}
            {inspectorTab === 'style' && (
              <>
                {/* Aspect Format */}
                <div>
                  <p className="text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">
                    Video Format
                  </p>
                  <div className="mt-2 grid grid-cols-2 gap-1.5">
                    {(Object.keys(ASPECT_FORMATS) as AspectFormatId[]).map((id) => {
                      const active = config.format === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setConfig((prev) => ({ ...prev, format: id }))}
                          className={`rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                            active
                              ? 'border-[#181715] bg-[#181715] text-[#FAF8F5] dark:border-[#F5F3EE] dark:bg-[#F5F3EE] dark:text-[#0B0B0C]'
                              : 'border-[#E6E0D6] bg-[#FAF8F5] text-[#6E685F] hover:text-[#181715] dark:border-[#26262A] dark:bg-[#141416] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]'
                          }`}
                        >
                          {ASPECT_FORMATS[id].label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Map Style */}
                <div>
                  <p className="text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">
                    Map Style
                  </p>
                  <div className="mt-2 grid grid-cols-3 gap-1.5">
                    {(Object.keys(MAP_STYLES) as MapStyleId[]).map((id) => {
                      const active = config.mapStyle === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setConfig((prev) => ({ ...prev, mapStyle: id }))}
                          className={`rounded-lg border px-2 py-2 text-xs font-medium transition-colors ${
                            active
                              ? 'border-[#181715] bg-[#181715] text-[#FAF8F5] dark:border-[#F5F3EE] dark:bg-[#F5F3EE] dark:text-[#0B0B0C]'
                              : 'border-[#E6E0D6] bg-[#FAF8F5] text-[#6E685F] hover:text-[#181715] dark:border-[#26262A] dark:bg-[#141416] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]'
                          }`}
                        >
                          {MAP_STYLES[id].label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Pacing Mode */}
                <div>
                  <p className="text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">
                    Animation Pacing
                  </p>
                  <div className="mt-2 grid grid-cols-2 gap-1.5">
                    {(
                      [
                        { id: 'distance', label: 'By Distance' },
                        { id: 'calendar', label: 'Calendar Recap' },
                      ] as Array<{ id: PacingMode; label: string }>
                    ).map((opt) => {
                      const active = config.pacingMode === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setConfig((prev) => ({ ...prev, pacingMode: opt.id }))}
                          className={`rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                            active
                              ? 'border-[#181715] bg-[#181715] text-[#FAF8F5] dark:border-[#F5F3EE] dark:bg-[#F5F3EE] dark:text-[#0B0B0C]'
                              : 'border-[#E6E0D6] bg-[#FAF8F5] text-[#6E685F] hover:text-[#181715] dark:border-[#26262A] dark:bg-[#141416] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Route Detail */}
                <div>
                  <p className="text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">
                    Route Detail
                  </p>
                  <div className="mt-2 grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { id: 'cities', label: 'Cities' },
                        { id: 'balanced', label: 'Balanced' },
                        { id: 'full', label: 'Full' },
                      ] as Array<{ id: RouteDetailLevel; label: string }>
                    ).map((opt) => {
                      const active = config.routeDetail === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setConfig((prev) => ({ ...prev, routeDetail: opt.id }))}
                          className={`rounded-lg border px-2 py-2 text-xs font-medium transition-colors ${
                            active
                              ? 'border-[#181715] bg-[#181715] text-[#FAF8F5] dark:border-[#F5F3EE] dark:bg-[#F5F3EE] dark:text-[#0B0B0C]'
                              : 'border-[#E6E0D6] bg-[#FAF8F5] text-[#6E685F] hover:text-[#181715] dark:border-[#26262A] dark:bg-[#141416] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                  <p className="mt-1.5 text-xs text-[#6E685F] dark:text-[#9A958C]">
                    {config.routeDetail === 'cities'
                      ? 'Visited cities & big pass-through cities'
                      : config.routeDetail === 'balanced'
                        ? 'Smooth route with key turns & cities'
                        : 'Detailed GPS breadcrumbs'}
                    {' · '}
                    <span className="font-mono tabular-nums">{activePoints.length} pts</span>
                    {resolvingCities ? ' · Resolving city names…' : ''}
                  </p>
                </div>

                {/* Camera Mode */}
                <div>
                  <p className="text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">
                    Camera Movement
                  </p>
                  <div className="mt-2 grid grid-cols-2 gap-1.5">
                    {(
                      [
                        { id: 'recap', label: 'Recap Zoom' },
                        { id: 'cinematic', label: 'Cinematic' },
                        { id: 'follow', label: 'Follow' },
                        { id: 'overview', label: 'Overview' },
                      ] as Array<{ id: CameraMode; label: string }>
                    ).map((cam) => {
                      const active = config.cameraMode === cam.id;
                      return (
                        <button
                          key={cam.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setConfig((prev) => ({ ...prev, cameraMode: cam.id }))}
                          className={`rounded-lg border px-2 py-2 text-xs font-medium transition-colors ${
                            active
                              ? 'border-[#181715] bg-[#181715] text-[#FAF8F5] dark:border-[#F5F3EE] dark:bg-[#F5F3EE] dark:text-[#0B0B0C]'
                              : 'border-[#E6E0D6] bg-[#FAF8F5] text-[#6E685F] hover:text-[#181715] dark:border-[#26262A] dark:bg-[#141416] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]'
                          }`}
                        >
                          {cam.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="mt-2 grid grid-cols-2 gap-1.5">
                    {(
                      [
                        { id: true, label: '3D Side View' },
                        { id: false, label: '2D Top-Down' },
                      ] as const
                    ).map((opt) => {
                      const active = config.view3d === opt.id;
                      return (
                        <button
                          key={String(opt.id)}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setConfig((prev) => ({ ...prev, view3d: opt.id }))}
                          className={`rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                            active
                              ? 'border-[#181715] bg-[#181715] text-[#FAF8F5] dark:border-[#F5F3EE] dark:bg-[#F5F3EE] dark:text-[#0B0B0C]'
                              : 'border-[#E6E0D6] bg-[#FAF8F5] text-[#6E685F] hover:text-[#181715] dark:border-[#26262A] dark:bg-[#141416] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>

                  {config.view3d && (
                    <div className="mt-3">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-[#6E685F] dark:text-[#9A958C]">Camera Tilt</span>
                        <span className="font-mono tabular-nums text-[#181715] dark:text-[#F5F3EE]">
                          {config.tiltDeg}°
                        </span>
                      </div>
                      <input
                        type="range"
                        min={20}
                        max={56}
                        step={1}
                        value={config.tiltDeg}
                        onChange={(e) =>
                          setConfig((prev) => ({ ...prev, tiltDeg: Number(e.target.value) }))
                        }
                        className="mt-1 w-full accent-[#181715] dark:accent-[#F5F3EE]"
                      />
                    </div>
                  )}

                  {config.cameraMode !== 'overview' && (
                    <div className="mt-3">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-[#6E685F] dark:text-[#9A958C]">Follow Zoom</span>
                        <span className="font-mono tabular-nums text-[#181715] dark:text-[#F5F3EE]">
                          {config.followZoom.toFixed(1)}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={4}
                        max={13}
                        step={0.5}
                        value={config.followZoom}
                        onChange={(e) =>
                          setConfig((prev) => ({ ...prev, followZoom: Number(e.target.value) }))
                        }
                        className="mt-1 w-full accent-[#181715] dark:accent-[#F5F3EE]"
                      />
                    </div>
                  )}
                </div>

                {/* Duration & Line */}
                <div className="space-y-4 border-t border-[#E6E0D6] pt-4 dark:border-[#26262A]">
                  <div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-[#181715] dark:text-[#F5F3EE]">
                        Duration
                      </span>
                      <span className="font-mono tabular-nums text-[#6E685F] dark:text-[#9A958C]">
                        {config.durationSec}s
                      </span>
                    </div>
                    <input
                      type="range"
                      min={5}
                      max={45}
                      step={1}
                      value={config.durationSec}
                      onChange={(e) =>
                        setConfig((prev) => ({ ...prev, durationSec: Number(e.target.value) }))
                      }
                      className="mt-1 w-full accent-[#181715] dark:accent-[#F5F3EE]"
                    />
                  </div>

                  <div>
                    <p className="text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">
                      Route Color
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      {ROUTE_COLOR_SWATCHES.map((swatch) => {
                        const active = config.lineColor.toLowerCase() === swatch.hex.toLowerCase();
                        return (
                          <button
                            key={swatch.id}
                            type="button"
                            onClick={() => setConfig((prev) => ({ ...prev, lineColor: swatch.hex }))}
                            title={swatch.label}
                            aria-label={`Set route color to ${swatch.label}`}
                            className={`h-7 w-7 rounded-full border transition-transform ${
                              active
                                ? 'scale-110 ring-2 ring-[#181715] ring-offset-2 ring-offset-[#FAF8F5] dark:ring-[#F5F3EE] dark:ring-offset-[#111113]'
                                : 'border-[#DCD5CA] dark:border-[#34343B]'
                            }`}
                            style={{ backgroundColor: swatch.hex }}
                          />
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-[#181715] dark:text-[#F5F3EE]">
                        Line Width
                      </span>
                      <span className="font-mono tabular-nums text-[#6E685F] dark:text-[#9A958C]">
                        {config.lineWidth}px
                      </span>
                    </div>
                    <input
                      type="range"
                      min={2}
                      max={8}
                      step={0.5}
                      value={config.lineWidth}
                      onChange={(e) =>
                        setConfig((prev) => ({ ...prev, lineWidth: Number(e.target.value) }))
                      }
                      className="mt-1 w-full accent-[#181715] dark:accent-[#F5F3EE]"
                    />
                  </div>
                </div>

                {/* Marker Icon */}
                <div className="border-t border-[#E6E0D6] pt-4 dark:border-[#26262A]">
                  <p className="text-xs font-medium text-[#181715] dark:text-[#F5F3EE]">
                    Marker Icon
                  </p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {MARKER_OPTIONS.map((m) => {
                      const active = config.markerMode === m;
                      return (
                        <button
                          key={m}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setConfig((prev) => ({ ...prev, markerMode: m }))}
                          className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                            active
                              ? 'border-[#181715] bg-[#181715] text-[#FAF8F5] dark:border-[#F5F3EE] dark:bg-[#F5F3EE] dark:text-[#0B0B0C]'
                              : 'border-[#E6E0D6] bg-[#FAF8F5] text-[#6E685F] hover:text-[#181715] dark:border-[#26262A] dark:bg-[#141416] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]'
                          }`}
                        >
                          {m === 'auto' ? 'Auto' : TRANSPORT_LABELS[m]}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Overlay Toggles */}
                <div className="space-y-2.5 border-t border-[#E6E0D6] pt-4 dark:border-[#26262A]">
                  {(
                    [
                      { key: 'showGlow', label: 'Route glow trail' },
                      { key: 'showStopLabels', label: 'Stop pins & labels' },
                      { key: 'showHud', label: 'Title & stats HUD' },
                      { key: 'showDate', label: 'Show date in HUD' },
                      { key: 'showDistance', label: 'Show distance (km)' },
                      { key: 'showEndCard', label: 'End recap stats island' },
                    ] as const
                  ).map(({ key, label }) => (
                    <label
                      key={key}
                      className="flex cursor-pointer items-center justify-between gap-3 text-xs text-[#181715] dark:text-[#F5F3EE]"
                    >
                      <span>{label}</span>
                      <input
                        type="checkbox"
                        checked={config[key]}
                        onChange={(e) =>
                          setConfig((prev) => ({ ...prev, [key]: e.target.checked }))
                        }
                        className="h-4 w-4 accent-[#181715] dark:accent-[#F5F3EE]"
                      />
                    </label>
                  ))}
                </div>
              </>
            )}
          </div>
        </aside>

        {/* Center Preview Stage */}
        <main
          ref={stageContainerRef}
          className="order-1 flex flex-col items-center justify-between gap-4 bg-[#EFEAE2]/70 p-4 sm:p-6 lg:order-2 lg:h-[calc(100vh-3.5rem)] dark:bg-[#08080A]"
        >
          {/* Canvas frame */}
          <div className="flex w-full flex-1 items-center justify-center overflow-hidden">
            <div
              className="relative overflow-hidden rounded-xl border border-[#DCD5CA] bg-[#181715] shadow-lg dark:border-[#26262A]"
              style={{
                aspectRatio: formatSpec.ratioCss,
                maxHeight: 'calc(100vh - 13.5rem)',
                maxWidth: '100%',
                width:
                  config.format === '16:9'
                    ? 'min(100%, 880px)'
                    : config.format === '1:1'
                      ? 'min(100%, 620px)'
                      : config.format === '4:5'
                        ? 'min(100%, 520px)'
                        : 'min(100%, 380px)',
              }}
            >
              <canvas
                ref={canvasRef}
                className="block h-full w-full"
              />

              {activePoints.length < 2 && (
                <div className="absolute inset-0 flex items-center justify-center bg-[#0B0B0C]/70 p-6 text-center text-xs text-[#F5F3EE]">
                  No route points in this range. Widen the date filter or add at least two stops.
                </div>
              )}
            </div>
          </div>

          {/* Playback Transport Bar */}
          <div className="w-full max-w-2xl overflow-hidden rounded-2xl border border-[#E6E0D6] bg-[#FAF8F5]/95 px-3 py-2.5 shadow-sm backdrop-blur-md sm:px-4 sm:py-3 dark:border-[#26262A] dark:bg-[#141416]/95">
            <div className="flex flex-wrap items-center gap-2.5 sm:flex-nowrap sm:gap-3">
              <button
                type="button"
                onClick={handleTogglePlay}
                disabled={activePoints.length < 2 || exportState.active}
                aria-label={playing ? 'Pause animation' : 'Play animation'}
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#181715] text-[#FAF8F5] transition-colors hover:bg-[#312E2A] disabled:opacity-40 dark:bg-[#F5F3EE] dark:text-[#0B0B0C] dark:hover:bg-[#E2DFD7]"
              >
                {playing ? <Pause className="h-4 w-4" /> : <Play className="ml-0.5 h-4 w-4" />}
              </button>

              <button
                type="button"
                onClick={handleRestart}
                disabled={activePoints.length < 2 || exportState.active}
                aria-label="Restart animation"
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#DCD5CA] text-[#181715] transition-colors hover:bg-[#EFEAE2] disabled:opacity-40 dark:border-[#2C2C32] dark:text-[#F5F3EE] dark:hover:bg-[#1E1E22]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>

              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.001}
                  value={progress}
                  aria-label="Scrub animation timeline"
                  onChange={(e) => {
                    setPlaying(false);
                    setProgress(Number(e.target.value));
                  }}
                  className="w-full accent-[#181715] dark:accent-[#F5F3EE]"
                />
                <div className="flex items-center justify-between gap-2 font-mono text-xs tabular-nums text-[#6E685F] dark:text-[#9A958C]">
                  <span>
                    {elapsedSec}s / {config.durationSec}s
                  </span>
                  <span className="truncate">
                    {formattedDate}
                    {formattedDate ? ' · ' : ''}
                    {Math.round(sampledState.distanceKm).toLocaleString()} km
                  </span>
                </div>
              </div>

              <div className="hidden shrink-0 items-center gap-0.5 rounded-lg bg-[#F3EFE9] p-0.5 sm:flex dark:bg-[#1E1E22]">
                {SPEED_OPTIONS.map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => setSpeed(opt)}
                    className={`rounded-md px-2 py-1 font-mono text-xs transition-colors ${
                      speed === opt
                        ? 'bg-[#FAF8F5] text-[#181715] shadow-xs dark:bg-[#2C2C32] dark:text-[#F5F3EE]'
                        : 'text-[#6E685F] hover:text-[#181715] dark:text-[#9A958C] dark:hover:text-[#F5F3EE]'
                    }`}
                  >
                    {opt}×
                  </button>
                ))}
              </div>
            </div>
          </div>
        </main>
      </div>

      {/* Video Export Progress Overlay */}
      {exportState.active && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Exporting travel video"
            className="w-full max-w-sm rounded-2xl border border-[#E6E0D6] bg-[#FAF8F5] p-6 shadow-2xl dark:border-[#26262A] dark:bg-[#141416]"
          >
            <div className="flex items-center justify-between gap-2">
              <p className="font-serif text-xl text-[#181715] dark:text-[#F5F3EE]">
                {exportState.stage === 'tiles'
                  ? 'Loading map tiles…'
                  : exportState.stage === 'recording'
                    ? 'Recording video…'
                    : 'Saving file…'}
              </p>
              <button
                type="button"
                onClick={handleCancelExport}
                aria-label="Cancel export"
                className="rounded-full p-1 text-[#6E685F] hover:bg-[#EFEAE2] dark:text-[#9A958C] dark:hover:bg-[#1E1E22]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 h-2 w-full overflow-hidden rounded-full bg-[#EFEAE2] dark:bg-[#242429]">
              <div
                className="h-full rounded-full bg-[#181715] transition-all duration-150 dark:bg-[#F5F3EE]"
                style={{ width: `${Math.round(exportState.progress * 100)}%` }}
              />
            </div>

            <div className="mt-2.5 flex items-center justify-between text-xs text-[#6E685F] dark:text-[#9A958C]">
              <span className="font-mono tabular-nums">
                {Math.round(exportState.progress * 100)}%
              </span>
              <button
                type="button"
                onClick={handleCancelExport}
                className="font-medium text-[#181715] underline underline-offset-4 dark:text-[#F5F3EE]"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
