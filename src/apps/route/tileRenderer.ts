import { COUNTRY_LABEL_ANCHORS, MAJOR_CITIES } from './cityLookup';
import { drawMiniFlag } from './flags';
import { draw3DVehicle } from './models3d';
import {
  computeRecapStats,
  getTravelProgress,
  latLngToWorldPx,
  sampleRouteAtProgress,
  worldPxToLatLng,
} from './parsers';
import {
  MAP_STYLES,
  type AnimationConfig,
  type MapStyleId,
  type MapStyleSpec,
  type RecapStats,
  type RoutePoint,
  type TransportMode,
} from './types';

interface TileEntry {
  status: 'loading' | 'loaded' | 'error';
  img?: HTMLImageElement;
  promise: Promise<void>;
}

const TILE_SIZE = 256;
const tileCache = new Map<string, TileEntry>();
const MAX_TILE_CACHE = 1200;

function getOrLoadTile(
  styleId: MapStyleId,
  z: number,
  x: number,
  y: number,
  layer: 'base' | 'overlay' = 'base',
  onLoad?: () => void
): TileEntry {
  const maxIdx = Math.pow(2, z);
  const wrappedX = ((x % maxIdx) + maxIdx) % maxIdx;
  const key = `${styleId}:${layer}/${z}/${wrappedX}/${y}`;
  const existing = tileCache.get(key);
  if (existing) {
    if (existing.status === 'loading' && onLoad) {
      existing.promise.then(onLoad, onLoad);
    }
    return existing;
  }

  // Keep memory bounded across long sessions
  if (tileCache.size >= MAX_TILE_CACHE) {
    const oldestKey = tileCache.keys().next().value;
    if (oldestKey) tileCache.delete(oldestKey);
  }

  const style = MAP_STYLES[styleId];
  const url =
    layer === 'overlay'
      ? style.getOverlayUrl?.(z, wrappedX, y)
      : style.getTileUrl(z, wrappedX, y);

  if (!url) {
    return { status: 'error', promise: Promise.resolve() };
  }

  const img = new Image();
  img.crossOrigin = 'anonymous';

  let resolvePromise!: () => void;
  const promise = new Promise<void>((resolve) => {
    resolvePromise = resolve;
  });

  const entry: TileEntry = { status: 'loading', img, promise };
  tileCache.set(key, entry);

  const timeoutId = window.setTimeout(() => {
    if (entry.status === 'loading') {
      entry.status = 'error';
      resolvePromise();
    }
  }, 4500);

  img.onload = () => {
    window.clearTimeout(timeoutId);
    entry.status = 'loaded';
    resolvePromise();
    onLoad?.();
  };
  img.onerror = () => {
    window.clearTimeout(timeoutId);
    entry.status = 'error';
    resolvePromise();
  };
  img.src = url;
  return entry;
}

export interface CameraState {
  centerLat: number;
  centerLng: number;
  zoom: number;
}

export interface PerspectiveProjector {
  enabled: boolean;
  tiltRad: number;
  cosT: number;
  sinT: number;
  f: number;
  camDist: number;
  cx: number;
  cy: number;
  project: (worldDx: number, worldDy: number, altitudePx?: number) => {
    x: number;
    y: number;
    scale: number;
  };
  inverseGroundDy: (yScreen: number) => number;
  getMapBufferSpec: () => {
    bufW: number;
    bufH: number;
    centerBufX: number;
    centerBufY: number;
    topWorldDy: number;
    bottomWorldDy: number;
  };
}

export function createProjector(
  width: number,
  height: number,
  tiltDeg: number
): PerspectiveProjector {
  const clampedTilt = Math.max(0, Math.min(56, tiltDeg));
  const enabled = clampedTilt > 1;
  const tiltRad = (clampedTilt * Math.PI) / 180;
  const cosT = Math.cos(tiltRad);
  const sinT = Math.sin(tiltRad);
  const f = height * 1.18;
  const camDist = height * 1.18;
  const cx = width / 2;
  const cy = enabled ? height * 0.56 : height / 2;

  const project = (worldDx: number, worldDy: number, altitudePx = 0) => {
    if (!enabled) {
      return { x: cx + worldDx, y: cy + worldDy - altitudePx, scale: 1 };
    }
    const yCam = worldDy * cosT - altitudePx * sinT;
    const zCam = Math.max(40, camDist - worldDy * sinT - altitudePx * cosT);
    const scale = f / zCam;
    return {
      x: cx + worldDx * scale,
      y: cy + yCam * scale,
      scale,
    };
  };

  const inverseGroundDy = (yScreen: number) => {
    if (!enabled) return yScreen - cy;
    const dyS = yScreen - cy;
    const denom = Math.max(24, f * cosT + dyS * sinT);
    return (dyS * camDist) / denom;
  };

  const getMapBufferSpec = () => {
    if (!enabled) {
      return {
        bufW: width,
        bufH: height,
        centerBufX: width / 2,
        centerBufY: height / 2,
        topWorldDy: -height / 2,
        bottomWorldDy: height / 2,
      };
    }

    // Solve exact world frustum needed at top (y=0) and bottom (y=height)
    const rawTopDy = inverseGroundDy(0);
    const rawBottomDy = inverseGroundDy(height);
    const maxTopExtent = height * 2.15;
    const maxBottomExtent = height * 0.72;
    const topWorldDy = Math.max(-maxTopExtent, Math.min(-height * 0.3, rawTopDy));
    const bottomWorldDy = Math.min(maxBottomExtent, Math.max(height * 0.3, rawBottomDy));

    // At the top edge, perspective shrinks the map horizontally, so we need a wider buffer slice
    const topZ = Math.max(40, camDist - topWorldDy * sinT);
    const topScale = f / topZ;
    const halfWorldW = Math.min(width * 1.25, (width / 2) / Math.max(0.4, topScale));

    const bufW = Math.ceil(halfWorldW * 2);
    const bufH = Math.ceil(bottomWorldDy - topWorldDy);
    return {
      bufW: Math.min(Math.ceil(width * 2.5), bufW),
      bufH: Math.min(Math.ceil(height * 2.6), bufH),
      centerBufX: Math.min(Math.ceil(width * 2.5), bufW) / 2,
      centerBufY: -topWorldDy,
      topWorldDy,
      bottomWorldDy,
    };
  };

  return {
    enabled,
    tiltRad,
    cosT,
    sinT,
    f,
    camDist,
    cx,
    cy,
    project,
    inverseGroundDy,
    getMapBufferSpec,
  };
}

let mapBufferCanvas: HTMLCanvasElement | null = null;
function getMapBufferCanvas(w: number, h: number): HTMLCanvasElement {
  if (!mapBufferCanvas) {
    mapBufferCanvas = document.createElement('canvas');
  }
  if (mapBufferCanvas.width !== w || mapBufferCanvas.height !== h) {
    mapBufferCanvas.width = w;
    mapBufferCanvas.height = h;
  }
  return mapBufferCanvas;
}

function computeBoundsCamera(
  minLat: number,
  maxLat: number,
  minLng: number,
  maxLng: number,
  width: number,
  height: number,
  padFactorX = 0.14,
  padFactorY = 0.18
): CameraState {
  const padX = Math.max(48, width * padFactorX);
  const padY = Math.max(72, height * padFactorY);
  const availW = Math.max(120, width - padX * 2);
  const availH = Math.max(120, height - padY * 2);

  // Measure at zoom 0 and solve exact fitting zoom
  const nw = latLngToWorldPx(maxLat, minLng, 0);
  const se = latLngToWorldPx(minLat, maxLng, 0);
  const spanX = Math.max(1e-4, Math.abs(se.x - nw.x));
  const spanY = Math.max(1e-4, Math.abs(se.y - nw.y));
  const zoomX = Math.log2(availW / spanX);
  const zoomY = Math.log2(availH / spanY);
  const zoom = Math.max(1.6, Math.min(13.5, Math.min(zoomX, zoomY)));

  const centerWorld = { x: (nw.x + se.x) / 2, y: (nw.y + se.y) / 2 };
  const center = worldPxToLatLng(centerWorld.x, centerWorld.y, 0);
  return { centerLat: center.lat, centerLng: center.lng, zoom };
}

function computeOverviewCamera(
  points: RoutePoint[],
  width: number,
  height: number
): CameraState {
  if (points.length === 0) {
    return { centerLat: 47.0, centerLng: 9.0, zoom: 5 };
  }
  if (points.length === 1) {
    return { centerLat: points[0].lat, centerLng: points[0].lng, zoom: 9 };
  }

  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const p of points) {
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lng < minLng) minLng = p.lng;
    if (p.lng > maxLng) maxLng = p.lng;
  }

  return computeBoundsCamera(minLat, maxLat, minLng, maxLng, width, height, 0.14, 0.18);
}

const recapCameraCache = new WeakMap<RoutePoint[], Map<string, CameraState[]>>();
const recapStatsCache = new WeakMap<RoutePoint[], RecapStats>();

function getCachedRecapStats(points: RoutePoint[]): RecapStats {
  const cached = recapStatsCache.get(points);
  if (cached) return cached;
  const computed = computeRecapStats(points);
  recapStatsCache.set(points, computed);
  return computed;
}

const RECAP_KEYFRAME_COUNT = 128;
const RECAP_GAUSS_KERNEL = [0.06, 0.12, 0.19, 0.26, 0.19, 0.12, 0.06];

function smoothCameraCurvePass(curve: CameraState[]): CameraState[] {
  const n = curve.length;
  const out: CameraState[] = new Array(n);
  const half = Math.floor(RECAP_GAUSS_KERNEL.length / 2);
  for (let i = 0; i < n; i++) {
    let lat = 0;
    let lng = 0;
    let zoom = 0;
    let totalW = 0;
    for (let k = -half; k <= half; k++) {
      const idx = Math.max(0, Math.min(n - 1, i + k));
      const w = RECAP_GAUSS_KERNEL[k + half];
      lat += curve[idx].centerLat * w;
      lng += curve[idx].centerLng * w;
      zoom += curve[idx].zoom * w;
      totalW += w;
    }
    out[i] = {
      centerLat: lat / totalW,
      centerLng: lng / totalW,
      zoom: zoom / totalW,
    };
  }
  return out;
}

function buildRecapCameraCurve(
  points: RoutePoint[],
  width: number,
  height: number,
  config: AnimationConfig
): CameraState[] {
  const overview = computeOverviewCamera(points, width, height);
  if (points.length < 2) {
    return Array.from({ length: RECAP_KEYFRAME_COUNT }, () => overview);
  }

  const maxStyleZoom = MAP_STYLES[config.mapStyle].maxZoom;
  const startZoom = Math.max(overview.zoom, Math.min(maxStyleZoom, config.followZoom, 9.2));

  // Pre-sample positions once so 3,000+ point tracks build the curve in a single O(N) pass
  const positions = new Array(RECAP_KEYFRAME_COUNT);
  for (let k = 0; k < RECAP_KEYFRAME_COUNT; k++) {
    const travelP = getTravelProgress(
      k / (RECAP_KEYFRAME_COUNT - 1),
      config.showEndCard,
      points.length
    );
    positions[k] = sampleRouteAtProgress(points, travelP, config.pacingMode);
  }

  // Exponentially-decaying geographic envelope: expands smoothly ahead of distant trips,
  // gradually contracts back in once far travel is behind (no hard window cutoff pops).
  const alphaExpand = 0.42;
  const alphaDecay = 0.048;
  let envMinLat = positions[0].lat;
  let envMaxLat = positions[0].lat;
  let envMinLng = positions[0].lng;
  let envMaxLng = positions[0].lng;

  let rawCurve: CameraState[] = new Array(RECAP_KEYFRAME_COUNT);

  for (let k = 0; k < RECAP_KEYFRAME_COUNT; k++) {
    const cur = positions[k];
    const ahead = positions[Math.min(RECAP_KEYFRAME_COUNT - 1, k + 4)];

    // Find true bounding box of all raw vertices traversed since the previous keyframe
    // so fast distant spikes in a 3,000+ point track are never missed between keyframes.
    let segMinLat = Math.min(cur.lat, ahead.lat);
    let segMaxLat = Math.max(cur.lat, ahead.lat);
    let segMinLng = Math.min(cur.lng, ahead.lng);
    let segMaxLng = Math.max(cur.lng, ahead.lng);
    const prevIdx = k > 0 ? positions[k - 1].pointIndex : 0;
    const endIdx = Math.min(points.length - 1, cur.pointIndex);
    for (let i = prevIdx; i <= endIdx; i++) {
      const p = points[i];
      if (p.lat < segMinLat) segMinLat = p.lat;
      if (p.lat > segMaxLat) segMaxLat = p.lat;
      if (p.lng < segMinLng) segMinLng = p.lng;
      if (p.lng > segMaxLng) segMaxLng = p.lng;
    }

    // Update each envelope edge: fast expand outward, gentle exponential decay inward toward cur
    envMinLat =
      segMinLat < envMinLat
        ? envMinLat + (segMinLat - envMinLat) * alphaExpand
        : envMinLat + (cur.lat - envMinLat) * alphaDecay;
    envMaxLat =
      segMaxLat > envMaxLat
        ? envMaxLat + (segMaxLat - envMaxLat) * alphaExpand
        : envMaxLat + (cur.lat - envMaxLat) * alphaDecay;
    envMinLng =
      segMinLng < envMinLng
        ? envMinLng + (segMinLng - envMinLng) * alphaExpand
        : envMinLng + (cur.lng - envMinLng) * alphaDecay;
    envMaxLng =
      segMaxLng > envMaxLng
        ? envMaxLng + (segMaxLng - envMaxLng) * alphaExpand
        : envMaxLng + (cur.lng - envMaxLng) * alphaDecay;

    const latSpan = envMaxLat - envMinLat;
    const lngSpan = envMaxLng - envMinLng;

    let envCenterLat = cur.lat;
    let envCenterLng = cur.lng;
    let envZoom = startZoom;

    if (latSpan >= 0.08 || lngSpan >= 0.08) {
      const boundsCam = computeBoundsCamera(
        envMinLat,
        envMaxLat,
        envMinLng,
        envMaxLng,
        width,
        height,
        0.16,
        0.2
      );
      envCenterLat = boundsCam.centerLat;
      envCenterLng = boundsCam.centerLng;
      envZoom = Math.max(overview.zoom, Math.min(startZoom, boundsCam.zoom));
    }

    const pNorm = k / (RECAP_KEYFRAME_COUNT - 1);
    const followBlend = 0.22 * (1 - pNorm * 0.5);
    rawCurve[k] = {
      centerLat: envCenterLat + (cur.lat - envCenterLat) * followBlend,
      centerLng: envCenterLng + (cur.lng - envCenterLng) * followBlend,
      zoom: envZoom,
    };
  }

  // Two zero-phase Gaussian smoothing passes eliminate micro-commute jitter cleanly
  let smoothed = smoothCameraCurvePass(smoothCameraCurvePass(rawCurve));

  // Bidirectional max zoom-rate limiter (<= 0.18 zoom levels per keyframe step)
  const maxRate = 0.18;
  for (let i = 1; i < RECAP_KEYFRAME_COUNT; i++) {
    const prevZ = smoothed[i - 1].zoom;
    const z = smoothed[i].zoom;
    if (z - prevZ > maxRate) smoothed[i].zoom = prevZ + maxRate;
    else if (prevZ - z > maxRate) smoothed[i].zoom = prevZ - maxRate;
  }
  for (let i = RECAP_KEYFRAME_COUNT - 2; i >= 0; i--) {
    const nextZ = smoothed[i + 1].zoom;
    const z = smoothed[i].zoom;
    if (z - nextZ > maxRate) smoothed[i].zoom = nextZ + maxRate;
    else if (nextZ - z > maxRate) smoothed[i].zoom = nextZ - maxRate;
  }

  // Slowly start zooming out near the end of all stops, finishing at full overview just after travel ends
  const settleStart = config.showEndCard ? 0.76 : 0.82;
  const settleEnd = config.showEndCard ? 0.9 : 1;
  for (let k = 0; k < RECAP_KEYFRAME_COUNT; k++) {
    const pNorm = k / (RECAP_KEYFRAME_COUNT - 1);
    if (pNorm >= settleStart) {
      const t = easeInOutCubic(Math.min(1, (pNorm - settleStart) / (settleEnd - settleStart)));
      smoothed[k] = {
        centerLat: smoothed[k].centerLat + (overview.centerLat - smoothed[k].centerLat) * t,
        centerLng: smoothed[k].centerLng + (overview.centerLng - smoothed[k].centerLng) * t,
        zoom: smoothed[k].zoom + (overview.zoom - smoothed[k].zoom) * t,
      };
    }
  }

  return smoothed;
}

function computeRecapCamera(
  points: RoutePoint[],
  progress: number,
  width: number,
  height: number,
  config: AnimationConfig
): CameraState {
  if (points.length < 2) {
    return computeOverviewCamera(points, width, height);
  }

  const key = `${width}x${height}:${config.pacingMode}:${config.followZoom.toFixed(1)}:${config.mapStyle}:${config.showEndCard ? 1 : 0}`;
  let byConfig = recapCameraCache.get(points);
  if (!byConfig) {
    byConfig = new Map<string, CameraState[]>();
    recapCameraCache.set(points, byConfig);
  }
  let curve = byConfig.get(key);
  if (!curve) {
    curve = buildRecapCameraCurve(points, width, height, config);
    byConfig.set(key, curve);
  }

  const clamped = Math.max(0, Math.min(1, progress));
  const scaled = clamped * (curve.length - 1);
  const idx0 = Math.floor(scaled);
  const idx1 = Math.min(curve.length - 1, idx0 + 1);
  const frac = scaled - idx0;
  const a = curve[idx0];
  const b = curve[idx1];
  return {
    centerLat: a.centerLat + (b.centerLat - a.centerLat) * frac,
    centerLng: a.centerLng + (b.centerLng - a.centerLng) * frac,
    zoom: a.zoom + (b.zoom - a.zoom) * frac,
  };
}

function smoothFollowCenter(
  points: RoutePoint[],
  progress: number,
  pacingMode: AnimationConfig['pacingMode']
): { lat: number; lng: number } {
  const windowOffsets = [-0.04, -0.02, 0, 0.02, 0.04];
  const weights = [0.12, 0.22, 0.32, 0.22, 0.12];
  let lat = 0;
  let lng = 0;
  let totalW = 0;
  for (let i = 0; i < windowOffsets.length; i++) {
    const p = Math.max(0, Math.min(1, progress + windowOffsets[i]));
    const s = sampleRouteAtProgress(points, p, pacingMode);
    lat += s.lat * weights[i];
    lng += s.lng * weights[i];
    totalW += weights[i];
  }
  return { lat: lat / totalW, lng: lng / totalW };
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export function computeCameraState(
  points: RoutePoint[],
  progress: number,
  width: number,
  height: number,
  config: AnimationConfig
): CameraState {
  const overview = computeOverviewCamera(points, width, height);
  if (config.cameraMode === 'overview' || points.length < 2) {
    return overview;
  }

  if (config.cameraMode === 'recap') {
    return computeRecapCamera(points, progress, width, height, config);
  }

  const travelP = getTravelProgress(progress, config.showEndCard, points.length);
  const followPos = smoothFollowCenter(points, travelP, config.pacingMode);
  const maxStyleZoom = MAP_STYLES[config.mapStyle].maxZoom;
  const followZoom = Math.max(overview.zoom, Math.min(maxStyleZoom, config.followZoom));

  if (config.cameraMode === 'follow') {
    return {
      centerLat: followPos.lat,
      centerLng: followPos.lng,
      zoom: followZoom,
    };
  }

  // Cinematic: glides in follow mode and slowly pulls out near the end of all stops
  const pullStart = config.showEndCard ? 0.76 : 0.78;
  const pullEnd = config.showEndCard ? 0.9 : 1;
  if (progress <= pullStart) {
    return {
      centerLat: followPos.lat,
      centerLng: followPos.lng,
      zoom: followZoom,
    };
  }
  const t = easeInOutCubic(Math.min(1, (progress - pullStart) / (pullEnd - pullStart)));
  return {
    centerLat: followPos.lat + (overview.centerLat - followPos.lat) * t,
    centerLng: followPos.lng + (overview.centerLng - followPos.lng) * t,
    zoom: followZoom + (overview.zoom - followZoom) * t,
  };
}

function getVisibleTileKeys(
  camera: CameraState,
  bufW: number,
  bufH: number,
  centerBufX: number,
  centerBufY: number,
  maxZoom = 16
): { tileZ: number; tiles: Array<{ x: number; y: number; dx: number; dy: number; drawSize: number }> } {
  const tileZ = Math.max(1, Math.min(maxZoom, Math.round(camera.zoom)));
  const scaleFactor = Math.pow(2, camera.zoom - tileZ);
  const drawSize = TILE_SIZE * scaleFactor;
  const centerWorld = latLngToWorldPx(camera.centerLat, camera.centerLng, tileZ);

  const leftWorld = centerBufX / scaleFactor;
  const rightWorld = (bufW - centerBufX) / scaleFactor;
  const topWorld = centerBufY / scaleFactor;
  const bottomWorld = (bufH - centerBufY) / scaleFactor;

  const startX = Math.floor((centerWorld.x - leftWorld) / TILE_SIZE);
  const endX = Math.floor((centerWorld.x + rightWorld) / TILE_SIZE);
  const startY = Math.max(0, Math.floor((centerWorld.y - topWorld) / TILE_SIZE));
  const maxY = Math.pow(2, tileZ) - 1;
  const endY = Math.min(maxY, Math.floor((centerWorld.y + bottomWorld) / TILE_SIZE));

  const tiles: Array<{ x: number; y: number; dx: number; dy: number; drawSize: number }> = [];
  for (let ty = startY; ty <= endY; ty++) {
    for (let tx = startX; tx <= endX; tx++) {
      const dx = (tx * TILE_SIZE - centerWorld.x) * scaleFactor + centerBufX;
      const dy = (ty * TILE_SIZE - centerWorld.y) * scaleFactor + centerBufY;
      tiles.push({ x: tx, y: ty, dx, dy, drawSize });
    }
  }
  return { tileZ, tiles };
}

export async function prefetchRouteTiles(
  points: RoutePoint[],
  width: number,
  height: number,
  config: AnimationConfig,
  onProgress?: (ratio: number) => void,
  signal?: AbortSignal,
  sampleCount = 24
): Promise<void> {
  const keys = new Map<string, { z: number; x: number; y: number }>();
  const samples = sampleCount <= 1 ? [0] : Array.from({ length: sampleCount }, (_, i) => i / (sampleCount - 1));
  const projector = createProjector(width, height, config.view3d ? config.tiltDeg : 0);
  const spec = projector.getMapBufferSpec();

  const style = MAP_STYLES[config.mapStyle];
  for (const p of samples) {
    const cam = computeCameraState(points, p, width, height, config);
    const { tileZ, tiles } = getVisibleTileKeys(
      cam,
      spec.bufW,
      spec.bufH,
      spec.centerBufX,
      spec.centerBufY,
      style.maxZoom
    );
    for (const tile of tiles) {
      const maxIdx = Math.pow(2, tileZ);
      const wx = ((tile.x % maxIdx) + maxIdx) % maxIdx;
      keys.set(`${tileZ}/${wx}/${tile.y}`, { z: tileZ, x: wx, y: tile.y });
    }
  }

  const list = Array.from(keys.values());
  if (list.length === 0) {
    onProgress?.(1);
    return;
  }

  let done = 0;
  const concurrency = 10;
  let index = 0;

  async function worker() {
    while (index < list.length) {
      if (signal?.aborted) return;
      const item = list[index++];
      const baseEntry = getOrLoadTile(config.mapStyle, item.z, item.x, item.y, 'base');
      if (style.getOverlayUrl) {
        const overlayEntry = getOrLoadTile(config.mapStyle, item.z, item.x, item.y, 'overlay');
        await Promise.all([baseEntry.promise, overlayEntry.promise]);
      } else {
        await baseEntry.promise;
      }
      done += 1;
      onProgress?.(done / list.length);
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, list.length) }, () => worker()));
}

function projectPoint(
  lat: number,
  lng: number,
  camera: CameraState,
  projector: PerspectiveProjector,
  altitudePx = 0
): { x: number; y: number; scale: number } {
  const c = latLngToWorldPx(camera.centerLat, camera.centerLng, camera.zoom);
  const p = latLngToWorldPx(lat, lng, camera.zoom);
  return projector.project(p.x - c.x, p.y - c.y, altitudePx);
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawTransportMarker(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  bearingDeg: number,
  mode: TransportMode,
  color: string,
  scale: number
) {
  ctx.save();
  ctx.translate(x, y);

  // Soft outer halo ring
  ctx.beginPath();
  ctx.arc(0, 0, 18 * scale, 0, Math.PI * 2);
  ctx.fillStyle = `${color}33`;
  ctx.fill();

  if (mode === 'dot') {
    ctx.beginPath();
    ctx.arc(0, 0, 8 * scale, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, 0, 5.5 * scale, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
    return;
  }

  // White/dark pill disc behind icon for crisp readability over any tile
  ctx.beginPath();
  ctx.arc(0, 0, 13.5 * scale, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.lineWidth = 2.2 * scale;
  ctx.strokeStyle = '#FFFFFF';
  ctx.stroke();

  if (mode === 'plane') {
    ctx.rotate((bearingDeg * Math.PI) / 180);
    ctx.scale(scale * 0.72, scale * 0.72);
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.moveTo(0, -12);
    ctx.lineTo(2.5, -3);
    ctx.lineTo(11, 2);
    ctx.lineTo(11, 5);
    ctx.lineTo(2.5, 2.5);
    ctx.lineTo(2, 8.5);
    ctx.lineTo(5, 11);
    ctx.lineTo(5, 12.5);
    ctx.lineTo(0, 11);
    ctx.lineTo(-5, 12.5);
    ctx.lineTo(-5, 11);
    ctx.lineTo(-2, 8.5);
    ctx.lineTo(-2.5, 2.5);
    ctx.lineTo(-11, 5);
    ctx.lineTo(-11, 2);
    ctx.lineTo(-2.5, -3);
    ctx.closePath();
    ctx.fill();
  } else {
    ctx.scale(scale * 0.65, scale * 0.65);
    ctx.strokeStyle = '#FFFFFF';
    ctx.fillStyle = '#FFFFFF';
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (mode === 'car') {
      // Minimal front/top car glyph
      ctx.beginPath();
      ctx.roundRect(-8, -3, 16, 7, 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(-5.5, -3);
      ctx.lineTo(-3.5, -7.5);
      ctx.lineTo(3.5, -7.5);
      ctx.lineTo(5.5, -3);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(-4.5, 4.5, 2, 0, Math.PI * 2);
      ctx.arc(4.5, 4.5, 2, 0, Math.PI * 2);
      ctx.fill();
    } else if (mode === 'train') {
      ctx.beginPath();
      ctx.roundRect(-6, -8.5, 12, 14, 3);
      ctx.stroke();
      ctx.fillRect(-3.8, -5.5, 7.6, 4.5);
      ctx.beginPath();
      ctx.moveTo(-4, 6);
      ctx.lineTo(-6.5, 9.5);
      ctx.moveTo(4, 6);
      ctx.lineTo(6.5, 9.5);
      ctx.stroke();
    } else if (mode === 'bike') {
      ctx.beginPath();
      ctx.arc(-5.5, 4, 3.6, 0, Math.PI * 2);
      ctx.arc(5.5, 4, 3.6, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-5.5, 4);
      ctx.lineTo(-1, -2);
      ctx.lineTo(5.5, 4);
      ctx.moveTo(-1, -2);
      ctx.lineTo(3, -5.5);
      ctx.stroke();
    } else if (mode === 'boat') {
      ctx.beginPath();
      ctx.moveTo(-8.5, 2);
      ctx.lineTo(8.5, 2);
      ctx.lineTo(5.5, 7.5);
      ctx.lineTo(-5.5, 7.5);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(0, 2);
      ctx.lineTo(0, -8);
      ctx.lineTo(6.5, -1);
      ctx.closePath();
      ctx.fill();
    } else {
      // walk
      ctx.beginPath();
      ctx.arc(0, -6.5, 2.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(0, -3.5);
      ctx.lineTo(-1, 3);
      ctx.lineTo(-4.5, 8.5);
      ctx.moveTo(-1, 3);
      ctx.lineTo(4, 8.5);
      ctx.moveTo(-4.5, 0);
      ctx.lineTo(4.5, -1);
      ctx.stroke();
    }
  }

  ctx.restore();
}

function drawVectorMapLabels(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  camera: CameraState,
  projector: PerspectiveProjector,
  style: MapStyleSpec,
  scaleUnit: number,
  routeStops: RoutePoint[]
) {
  const topCutoff = projector.enabled ? height * 0.14 : 14;
  const margin = 14;
  const placedBoxes: Array<{ x: number; y: number; w: number; h: number }> = [];

  const stopPositions: Array<{ x: number; y: number; name: string }> = [];
  for (const s of routeStops) {
    if (!s.label) continue;
    const p = projectPoint(s.lat, s.lng, camera, projector, 0);
    stopPositions.push({ x: p.x, y: p.y, name: s.label.trim().toLowerCase() });
  }

  const overlapsExisting = (x: number, y: number, w: number, h: number) =>
    placedBoxes.some(
      (b) => !(x + w + 8 < b.x || x > b.x + b.w + 8 || y + h + 5 < b.y || y > b.y + b.h + 5)
    );

  const haloColor = style.isDark ? 'rgba(11, 13, 18, 0.72)' : 'rgba(248, 246, 241, 0.82)';

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';

  // Country labels: constant screen font size, fade out cleanly when zoomed close
  if (camera.zoom <= 7.2) {
    const fade = camera.zoom <= 6.2 ? 1 : Math.max(0, (7.2 - camera.zoom) / 1);
    const fontSize = Math.round(10.5 * scaleUnit);
    ctx.font = `600 ${fontSize}px Manrope, -apple-system, sans-serif`;
    ctx.lineWidth = 2.5 * scaleUnit;
    ctx.strokeStyle = haloColor;
    ctx.fillStyle = style.isDark
      ? `rgba(245, 243, 238, ${(0.44 * fade).toFixed(3)})`
      : `rgba(28, 30, 34, ${(0.42 * fade).toFixed(3)})`;

    for (const c of COUNTRY_LABEL_ANCHORS) {
      const pos = projectPoint(c.lat, c.lng, camera, projector, 0);
      if (pos.x < margin || pos.x > width - margin || pos.y < topCutoff || pos.y > height - margin) {
        continue;
      }
      const text = c.name.toUpperCase();
      const tw = ctx.measureText(text).width;
      const th = fontSize + 2;
      const bx = pos.x - tw / 2;
      const by = pos.y - th / 2;
      if (bx < margin || bx + tw > width - margin || overlapsExisting(bx, by, tw, th)) continue;

      placedBoxes.push({ x: bx, y: by, w: tw, h: th });
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.strokeText(text, pos.x, pos.y);
      ctx.restore();
      ctx.fillText(text, pos.x, pos.y);
    }
  }

  // Ambient context city labels: constant screen font size, revealed progressively by zoom
  if (camera.zoom >= 4.8) {
    const tier1Alpha = Math.min(1, (camera.zoom - 4.8) / 0.6);
    const tier2Alpha = camera.zoom >= 7.2 ? Math.min(1, (camera.zoom - 7.2) / 0.6) : 0;
    const fontSize = Math.round(11 * scaleUnit);
    ctx.font = `500 ${fontSize}px Manrope, -apple-system, sans-serif`;
    ctx.lineWidth = 2.4 * scaleUnit;
    ctx.strokeStyle = haloColor;

    for (const city of MAJOR_CITIES) {
      const alpha = city.tier === 1 ? tier1Alpha : tier2Alpha;
      if (alpha <= 0.02) continue;
      const pos = projectPoint(city.lat, city.lng, camera, projector, 0);
      if (pos.x < margin || pos.x > width - margin || pos.y < topCutoff || pos.y > height - margin) {
        continue;
      }
      const lowerName = city.name.trim().toLowerCase();
      const nearStop = stopPositions.some(
        (sp) =>
          sp.name === lowerName ||
          Math.hypot(sp.x - pos.x, sp.y - pos.y) < 44 * scaleUnit
      );
      if (nearStop) continue;

      const tw = ctx.measureText(city.name).width;
      const th = fontSize + 4;
      const bx = pos.x - tw / 2;
      const by = pos.y - th - 3 * scaleUnit;
      if (bx < margin || bx + tw > width - margin || by < topCutoff || overlapsExisting(bx, by, tw, th)) {
        continue;
      }

      placedBoxes.push({ x: bx, y: by, w: tw, h: th });
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, 1.8 * scaleUnit, 0, Math.PI * 2);
      ctx.fillStyle = style.isDark ? 'rgba(245, 243, 238, 0.45)' : 'rgba(28, 30, 34, 0.42)';
      ctx.fill();
      ctx.strokeText(city.name, pos.x, pos.y - 6 * scaleUnit);
      ctx.fillStyle = style.isDark ? 'rgba(245, 243, 238, 0.64)' : 'rgba(28, 30, 34, 0.62)';
      ctx.fillText(city.name, pos.x, pos.y - 6 * scaleUnit);
      ctx.restore();
    }
  }

  ctx.restore();
}

export function renderRouteFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  points: RoutePoint[],
  progress: number,
  config: AnimationConfig,
  onTileLoad?: () => void
): void {
  const style = MAP_STYLES[config.mapStyle];
  const camera = computeCameraState(points, progress, width, height, config);
  const scaleUnit = Math.max(0.75, Math.min(1.4, Math.min(width, height) / 720));
  const projector = createProjector(width, height, config.view3d ? config.tiltDeg : 0);
  const peakAltPx = projector.enabled ? Math.min(height * 0.16, 105 * scaleUnit) : 0;

  // 1. Background fill
  ctx.fillStyle = style.bgColor;
  ctx.fillRect(0, 0, width, height);

  // 2. Slippy map tiles (+ optional labels overlay), warped via analytical horizontal strips when in 3D view
  const drawTilesToTarget = (
    targetCtx: CanvasRenderingContext2D,
    bufW: number,
    bufH: number,
    centerBufX: number,
    centerBufY: number
  ) => {
    const { tileZ, tiles } = getVisibleTileKeys(camera, bufW, bufH, centerBufX, centerBufY, style.maxZoom);
    for (const tile of tiles) {
      const entry = getOrLoadTile(config.mapStyle, tileZ, tile.x, tile.y, 'base', onTileLoad);
      if (entry.status === 'loaded' && entry.img) {
        targetCtx.drawImage(
          entry.img,
          Math.floor(tile.dx),
          Math.floor(tile.dy),
          Math.ceil(tile.drawSize) + 1,
          Math.ceil(tile.drawSize) + 1
        );
      }
      if (style.getOverlayUrl) {
        const overlayEntry = getOrLoadTile(config.mapStyle, tileZ, tile.x, tile.y, 'overlay', onTileLoad);
        if (overlayEntry.status === 'loaded' && overlayEntry.img) {
          targetCtx.drawImage(
            overlayEntry.img,
            Math.floor(tile.dx),
            Math.floor(tile.dy),
            Math.ceil(tile.drawSize) + 1,
            Math.ceil(tile.drawSize) + 1
          );
        }
      }
    }
  };

  if (projector.enabled) {
    const spec = projector.getMapBufferSpec();
    const bufScale = 0.65;
    const scaledW = Math.max(64, Math.round(spec.bufW * bufScale));
    const scaledH = Math.max(64, Math.round(spec.bufH * bufScale));
    const buf = getMapBufferCanvas(scaledW, scaledH);
    const bctx = buf.getContext('2d');
    if (bctx) {
      bctx.fillStyle = style.bgColor;
      bctx.fillRect(0, 0, scaledW, scaledH);
      bctx.save();
      bctx.scale(bufScale, bufScale);
      drawTilesToTarget(bctx, spec.bufW, spec.bufH, spec.centerBufX, spec.centerBufY);
      bctx.restore();

      ctx.imageSmoothingEnabled = true;
      const strips = 64;
      const stripH = height / strips;
      for (let i = 0; i < strips; i++) {
        const dstY = i * stripH;
        const sampleY = dstY + stripH * 0.5;
        const worldDy0 = projector.inverseGroundDy(dstY);
        const worldDy1 = projector.inverseGroundDy(dstY + stripH);
        const srcY0 = spec.centerBufY + worldDy0;
        const srcY1 = spec.centerBufY + worldDy1;
        if (srcY1 < 0 || srcY0 >= spec.bufH) continue;

        const worldDyMid = projector.inverseGroundDy(sampleY);
        const zCam = Math.max(40, projector.camDist - worldDyMid * projector.sinT);
        const perspScale = projector.f / zCam;
        const srcHalfW = (width / 2) / perspScale;
        const rawSrcX = (spec.centerBufX - srcHalfW) * bufScale;
        const rawSrcW = srcHalfW * 2 * bufScale;
        const clampedSrcX = Math.max(0, Math.min(scaledW - 1, rawSrcX));
        const clampedSrcW = Math.max(0, Math.min(scaledW - clampedSrcX, rawSrcW));
        const clampedSrcY = Math.max(0, Math.min(scaledH - 1, srcY0 * bufScale));
        const clampedSrcH = Math.max(0, Math.min(scaledH - clampedSrcY, (srcY1 - srcY0) * bufScale));

        if (clampedSrcW > 0.5 && clampedSrcH > 0.5) {
          ctx.drawImage(
            buf,
            clampedSrcX,
            clampedSrcY,
            clampedSrcW,
            clampedSrcH,
            0,
            Math.floor(dstY),
            width,
            Math.ceil(stripH) + 1
          );
        }
      }
    }

    // Subtle atmospheric horizon haze along top 16%
    const hazeH = Math.round(height * 0.16);
    const hazeGrad = ctx.createLinearGradient(0, 0, 0, hazeH);
    hazeGrad.addColorStop(0, style.bgColor);
    hazeGrad.addColorStop(0.55, style.isDark ? 'rgba(11, 11, 12, 0.45)' : 'rgba(229, 225, 216, 0.45)');
    hazeGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = hazeGrad;
    ctx.fillRect(0, 0, width, hazeH);
  } else {
    drawTilesToTarget(ctx, width, height, width / 2, height / 2);
  }

  // Constant-screen-size vector map labels (countries & ambient cities — never stretch on zoom)
  drawVectorMapLabels(ctx, width, height, camera, projector, style, scaleUnit, points);

  if (points.length === 0) return;

  const travelProgress = getTravelProgress(progress, config.showEndCard, points.length);
  const sampled = sampleRouteAtProgress(points, travelProgress, config.pacingMode);

  // 3. Subtle upcoming route preview line (on ground plane Z = 0, stride-sampled for 1,000+ pts)
  if (points.length > 1) {
    ctx.save();
    ctx.beginPath();
    const previewStride = points.length > 1000 ? Math.ceil(points.length / 900) : 1;
    let started = false;
    for (let i = 0; i < points.length; i += previewStride) {
      const p = points[i];
      const pt = projectPoint(p.lat, p.lng, camera, projector, 0);
      if (!started) {
        ctx.moveTo(pt.x, pt.y);
        started = true;
      } else {
        ctx.lineTo(pt.x, pt.y);
      }
    }
    if ((points.length - 1) % previewStride !== 0) {
      const last = points[points.length - 1];
      const pt = projectPoint(last.lat, last.lng, camera, projector, 0);
      ctx.lineTo(pt.x, pt.y);
    }
    ctx.strokeStyle = style.isDark ? 'rgba(245, 243, 238, 0.16)' : 'rgba(24, 23, 21, 0.14)';
    ctx.lineWidth = Math.max(1.5, config.lineWidth * 0.55 * scaleUnit);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.restore();
  }

  // 4. Completed route trail: batched ground polylines for high FPS + elevated 3D parabolic arcs for planes
  if (points.length > 1 && travelProgress > 0) {
    const drawTrailPass = (isGlowPass: boolean, shadowOnly = false) => {
      const maxIdx = Math.min(points.length - 1, sampled.pointIndex);
      const baseWidth = (isGlowPass ? config.lineWidth * 2.5 : config.lineWidth) * scaleUnit;
      const trailColor = isGlowPass ? `${config.lineColor}40` : config.lineColor;

      if (shadowOnly) {
        ctx.setLineDash([6 * scaleUnit, 7 * scaleUnit]);
        ctx.lineWidth = Math.max(1.5, config.lineWidth * 0.72 * scaleUnit);
        ctx.strokeStyle = style.isDark ? 'rgba(0, 0, 0, 0.42)' : 'rgba(18, 20, 24, 0.24)';
        ctx.lineCap = 'round';

        for (let i = 1; i <= maxIdx; i++) {
          const a = points[i - 1];
          const b = points[i];
          if (b.mode !== 'plane') continue;
          const pa = projectPoint(a.lat, a.lng, camera, projector, 0);
          const pb = projectPoint(b.lat, b.lng, camera, projector, 0);
          ctx.beginPath();
          ctx.moveTo(pa.x, pa.y);
          ctx.lineTo(pb.x, pb.y);
          ctx.stroke();
        }
        if (sampled.mode === 'plane') {
          const lastPt = points[maxIdx];
          const pa = projectPoint(lastPt.lat, lastPt.lng, camera, projector, 0);
          const pb = projectPoint(sampled.lat, sampled.lng, camera, projector, 0);
          ctx.beginPath();
          ctx.moveTo(pa.x, pa.y);
          ctx.lineTo(pb.x, pb.y);
          ctx.stroke();
        }
        return;
      }

      // Batch contiguous ground segments into a single polyline stroke for 3,000+ point performance
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = trailColor;

      let groundOpen = false;
      const flushGround = () => {
        if (!groundOpen) return;
        ctx.stroke();
        groundOpen = false;
      };

      const strokePlaneSeg = (
        aLat: number,
        aLng: number,
        aAlt: number,
        bLat: number,
        bLng: number,
        bAlt: number
      ) => {
        const pa = projectPoint(aLat, aLng, camera, projector, aAlt * peakAltPx);
        const pb = projectPoint(bLat, bLng, camera, projector, bAlt * peakAltPx);
        const depthScale = (pa.scale + pb.scale) * 0.5;
        ctx.beginPath();
        ctx.setLineDash([8 * scaleUnit, 7 * scaleUnit]);
        ctx.lineWidth = baseWidth * Math.max(0.65, Math.min(1.25, depthScale));
        ctx.moveTo(pa.x, pa.y);
        ctx.lineTo(pb.x, pb.y);
        ctx.stroke();
      };

      for (let i = 1; i <= maxIdx; i++) {
        const a = points[i - 1];
        const b = points[i];
        if (b.mode === 'plane') {
          flushGround();
          strokePlaneSeg(a.lat, a.lng, a.altitudeNorm ?? 0, b.lat, b.lng, b.altitudeNorm ?? 0);
        } else {
          if (!groundOpen) {
            const pa = projectPoint(a.lat, a.lng, camera, projector, 0);
            ctx.beginPath();
            ctx.setLineDash([]);
            ctx.lineWidth = baseWidth;
            ctx.moveTo(pa.x, pa.y);
            groundOpen = true;
          }
          const pb = projectPoint(b.lat, b.lng, camera, projector, 0);
          ctx.lineTo(pb.x, pb.y);
        }
      }

      const lastPt = points[maxIdx];
      if (sampled.mode === 'plane') {
        flushGround();
        strokePlaneSeg(
          lastPt.lat,
          lastPt.lng,
          lastPt.altitudeNorm ?? 0,
          sampled.lat,
          sampled.lng,
          sampled.altitudeNorm
        );
      } else {
        if (!groundOpen) {
          const pa = projectPoint(lastPt.lat, lastPt.lng, camera, projector, 0);
          ctx.beginPath();
          ctx.setLineDash([]);
          ctx.lineWidth = baseWidth;
          ctx.moveTo(pa.x, pa.y);
          groundOpen = true;
        }
        const pb = projectPoint(sampled.lat, sampled.lng, camera, projector, 0);
        ctx.lineTo(pb.x, pb.y);
        flushGround();
      }
    };

    ctx.save();
    if (projector.enabled) {
      drawTrailPass(false, true);
    }
    if (config.showGlow) {
      drawTrailPass(true, false);
    }
    drawTrailPass(false, false);
    ctx.setLineDash([]);
    ctx.restore();
  }

  // 5. Named Stop Pins (with subtle 3D vertical stems) & Non-Overlapping Labels
  if (config.showStopLabels) {
    const placedBoxes: Array<{ x: number; y: number; w: number; h: number }> = [];
    const fontSize = Math.round(13 * scaleUnit);
    ctx.font = `600 ${fontSize}px Manrope, -apple-system, sans-serif`;

    const labeledPoints = points
      .filter((p) => Boolean(p.label))
      .sort((a, b) => {
        const aIsEnd = a === points[0] || a === points[points.length - 1] ? 1 : 0;
        const bIsEnd = b === points[0] || b === points[points.length - 1] ? 1 : 0;
        if (aIsEnd !== bIsEnd) return bIsEnd - aIsEnd;
        const aVisit = a.isVisit ? 1 : 0;
        const bVisit = b.isVisit ? 1 : 0;
        if (aVisit !== bVisit) return bVisit - aVisit;
        return (b.dwellMinutes ?? 0) - (a.dwellMinutes ?? 0);
      });
    for (const stop of labeledPoints) {
      const groundPos = projectPoint(stop.lat, stop.lng, camera, projector, 0);
      if (groundPos.x < -30 || groundPos.x > width + 30 || groundPos.y < -30 || groundPos.y > height + 30) continue;

      const reached = stop.distanceKm <= sampled.distanceKm + 0.05;
      const pinLift = projector.enabled ? 11 * scaleUnit * Math.max(0.7, Math.min(1.2, groundPos.scale)) : 0;
      const headY = groundPos.y - pinLift;

      if (projector.enabled) {
        ctx.beginPath();
        ctx.moveTo(groundPos.x, groundPos.y);
        ctx.lineTo(groundPos.x, headY);
        ctx.strokeStyle = reached ? config.lineColor : style.isDark ? 'rgba(245,243,238,0.65)' : 'rgba(24,23,21,0.55)';
        ctx.lineWidth = 1.6 * scaleUnit;
        ctx.stroke();

        ctx.beginPath();
        ctx.ellipse(groundPos.x, groundPos.y, 4 * scaleUnit, 2 * scaleUnit, 0, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(0,0,0,0.28)';
        ctx.fill();
      }

      ctx.beginPath();
      ctx.arc(groundPos.x, headY, 4.5 * scaleUnit, 0, Math.PI * 2);
      ctx.fillStyle = reached ? config.lineColor : style.isDark ? '#F5F3EE' : '#181715';
      ctx.fill();
      ctx.lineWidth = 1.6 * scaleUnit;
      ctx.strokeStyle = style.isDark ? '#0B0B0C' : '#FAF8F5';
      ctx.stroke();

      const text = stop.label!.slice(0, 26);
      const tw = ctx.measureText(text).width;
      const padX = 8 * scaleUnit;
      const boxW = tw + padX * 2;
      const boxH = 22 * scaleUnit;
      const boxX = Math.max(10, Math.min(width - boxW - 10, groundPos.x - boxW / 2));
      const boxY = headY - boxH - 9 * scaleUnit;

      const overlaps = placedBoxes.some(
        (b) =>
          !(boxX + boxW + 6 < b.x || boxX > b.x + b.w + 6 || boxY + boxH + 4 < b.y || boxY > b.y + b.h + 4)
      );
      if (!overlaps && boxY > 10 && boxY + boxH < height - 10) {
        placedBoxes.push({ x: boxX, y: boxY, w: boxW, h: boxH });
        ctx.fillStyle = style.isDark ? 'rgba(11, 11, 12, 0.8)' : 'rgba(250, 248, 245, 0.9)';
        drawRoundedRect(ctx, boxX, boxY, boxW, boxH, 6 * scaleUnit);
        ctx.fill();
        ctx.strokeStyle = style.isDark ? 'rgba(255,255,255,0.14)' : 'rgba(24,23,21,0.12)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = style.isDark ? '#F5F3EE' : '#181715';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, boxX + boxW / 2, boxY + boxH / 2 + 0.5);
      }
    }
  }

  // 6. Moving 3D vehicle model (with ground shadow and elevated flight arc for planes)
  const markerMode = config.markerMode === 'auto' ? sampled.mode : config.markerMode;
  const activeAltPx = markerMode === 'plane' ? sampled.altitudeNorm * peakAltPx : 0;
  const shadowPos = projectPoint(sampled.lat, sampled.lng, camera, projector, 0);
  const markerPos = projectPoint(sampled.lat, sampled.lng, camera, projector, activeAltPx);

  // Compute screen-space travel bearing so the 3D model aligns naturally on the tilted plane
  let screenBearingDeg = sampled.bearingDeg;
  if (points.length > 1) {
    const prevSample = sampleRouteAtProgress(points, Math.max(0, travelProgress - 0.008), config.pacingMode);
    const nextSample = sampleRouteAtProgress(points, Math.min(1, travelProgress + 0.008), config.pacingMode);
    const pPrev = projectPoint(prevSample.lat, prevSample.lng, camera, projector, markerMode === 'plane' ? prevSample.altitudeNorm * peakAltPx : 0);
    const pNext = projectPoint(nextSample.lat, nextSample.lng, camera, projector, markerMode === 'plane' ? nextSample.altitudeNorm * peakAltPx : 0);
    const sdx = pNext.x - pPrev.x;
    const sdy = pNext.y - pPrev.y;
    if (Math.hypot(sdx, sdy) > 0.25) {
      screenBearingDeg = ((Math.atan2(sdy, sdx) * 180) / Math.PI + 90 + 360) % 360;
    }
  }

  const perspVehicleScale = scaleUnit * Math.max(0.78, Math.min(1.22, markerPos.scale));
  if (config.view3d) {
    draw3DVehicle(ctx, {
      x: markerPos.x,
      y: markerPos.y,
      shadowX: shadowPos.x,
      shadowY: shadowPos.y,
      bearingDeg: screenBearingDeg,
      mode: markerMode,
      color: config.lineColor,
      scale: perspVehicleScale,
      altitudeNorm: markerMode === 'plane' ? sampled.altitudeNorm : 0,
      climbPitch: markerMode === 'plane' ? sampled.climbPitch : 0,
    });
  } else {
    drawTransportMarker(ctx, markerPos.x, markerPos.y, sampled.bearingDeg, markerMode, config.lineColor, scaleUnit);
  }

  // End-of-recap transition factor: only starts AFTER all traveling finishes (0.88) & overview lands (0.90)
  const endT =
    config.showEndCard && points.length >= 2 && progress >= 0.9
      ? easeInOutCubic(Math.max(0, Math.min(1, (progress - 0.9) / 0.08)))
      : 0;

  // 7. Editorial floating HUD card (gracefully fades out as the centered island appears)
  if (config.showHud && endT < 0.99) {
    const pad = Math.round(22 * scaleUnit);
    const titleText = config.tripTitle.trim();
    const showDate = config.showDate && Number.isFinite(sampled.timeMs);
    const showDist = config.showDistance;
    const spanDays =
      points.length > 1
        ? (points[points.length - 1].timeMs - points[0].timeMs) / (1000 * 60 * 60 * 24)
        : 0;
    const dateStr = showDate
      ? spanDays > 45 || config.pacingMode === 'calendar'
        ? new Date(sampled.timeMs).toLocaleDateString('en-GB', {
            month: 'short',
            year: 'numeric',
          })
        : new Date(sampled.timeMs).toLocaleDateString('en-GB', {
            day: 'numeric',
            month: 'short',
            year: 'numeric',
          })
      : '';
    const distStr = showDist ? `${Math.round(sampled.distanceKm).toLocaleString()} km` : '';

    if (titleText || dateStr || distStr) {
      const cardPadX = Math.round(16 * scaleUnit);
      const cardPadY = Math.round(12 * scaleUnit);

      ctx.font = `500 ${Math.round(24 * scaleUnit)}px "Cormorant Garamond", Georgia, serif`;
      const titleW = titleText ? ctx.measureText(titleText).width : 0;

      ctx.font = `500 ${Math.round(13 * scaleUnit)}px "JetBrains Mono", monospace`;
      const metaLine = [dateStr, distStr].filter(Boolean).join('  ·  ');
      const metaW = metaLine ? ctx.measureText(metaLine).width : 0;

      const cardW = Math.min(width - pad * 2, Math.max(titleW, metaW) + cardPadX * 2);
      const cardH =
        cardPadY * 2 + (titleText ? 26 * scaleUnit : 0) + (metaLine ? 18 * scaleUnit : 0) + (titleText && metaLine ? 6 * scaleUnit : 0);

      ctx.save();
      ctx.globalAlpha = 1 - endT;
      ctx.fillStyle = style.isDark ? 'rgba(11, 11, 12, 0.78)' : 'rgba(250, 248, 245, 0.88)';
      drawRoundedRect(ctx, pad, pad, cardW, cardH, 12 * scaleUnit);
      ctx.fill();
      ctx.strokeStyle = style.isDark ? 'rgba(245, 243, 238, 0.14)' : 'rgba(24, 23, 21, 0.1)';
      ctx.lineWidth = 1;
      ctx.stroke();

      let curY = pad + cardPadY;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      if (titleText) {
        ctx.font = `500 ${Math.round(24 * scaleUnit)}px "Cormorant Garamond", Georgia, serif`;
        ctx.fillStyle = style.isDark ? '#F5F3EE' : '#181715';
        ctx.fillText(titleText, pad + cardPadX, curY, cardW - cardPadX * 2);
        curY += 26 * scaleUnit + 6 * scaleUnit;
      }
      if (metaLine) {
        ctx.font = `500 ${Math.round(13 * scaleUnit)}px "JetBrains Mono", monospace`;
        ctx.fillStyle = style.isDark ? 'rgba(245, 243, 238, 0.72)' : 'rgba(24, 23, 21, 0.65)';
        ctx.fillText(metaLine, pad + cardPadX, curY, cardW - cardPadX * 2);
      }
      ctx.restore();
    }
  }

  // 8. Darkened map backdrop + Centered floating Recap Stats Island
  if (endT > 0) {
    const stats = getCachedRecapStats(points);

    // Full-canvas dark scrim
    ctx.save();
    ctx.fillStyle = `rgba(8, 9, 12, ${(0.56 * endT).toFixed(3)})`;
    ctx.fillRect(0, 0, width, height);

    // Soft radial vignette framing the center island
    const vig = ctx.createRadialGradient(
      width / 2,
      height / 2,
      Math.min(width, height) * 0.2,
      width / 2,
      height / 2,
      Math.max(width, height) * 0.78
    );
    vig.addColorStop(0, 'rgba(8, 9, 12, 0)');
    vig.addColorStop(1, `rgba(4, 5, 8, ${(0.32 * endT).toFixed(3)})`);
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();

    // Island geometry with gentle slide-up + scale-in
    const cardW = Math.min(width - Math.round(44 * scaleUnit), Math.round(440 * scaleUnit));
    const flagW = Math.round(24 * scaleUnit);
    const flagH = Math.round(16 * scaleUnit);
    const flagGapX = Math.round(9 * scaleUnit);
    const flagGapY = Math.round(8 * scaleUnit);
    const maxPerRow = Math.max(4, Math.floor((cardW - 44 * scaleUnit + flagGapX) / (flagW + flagGapX)));
    const maxVisibleFlags = maxPerRow * 2;
    const totalFlags = stats.visitedFlags.length;
    const overflowCount = totalFlags > maxVisibleFlags ? totalFlags - (maxVisibleFlags - 1) : 0;
    const visibleFlags =
      overflowCount > 0 ? stats.visitedFlags.slice(0, maxVisibleFlags - 1) : stats.visitedFlags;
    const slotCount = visibleFlags.length + (overflowCount > 0 ? 1 : 0);
    const flagRowCount = slotCount === 0 ? 0 : Math.min(2, Math.ceil(slotCount / maxPerRow));
    const cardH = Math.round(
      (flagRowCount === 0 ? 272 : flagRowCount === 1 ? 316 : 340) * scaleUnit
    );
    const offsetY = (1 - endT) * 20 * scaleUnit;
    const cardScale = 0.95 + 0.05 * endT;

    const spanDays =
      points.length > 1
        ? (points[points.length - 1].timeMs - points[0].timeMs) / (1000 * 60 * 60 * 24)
        : 0;
    const fmtDate = (ms: number) =>
      spanDays > 45 || config.pacingMode === 'calendar'
        ? new Date(ms).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })
        : new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
    const rangeLabel = `${fmtDate(points[0].timeMs)} — ${fmtDate(points[points.length - 1].timeMs)}`;
    const islandTitle = config.tripTitle.trim() || 'Travel Recap';

    ctx.save();
    ctx.globalAlpha = endT;
    ctx.translate(width / 2, height / 2 + offsetY);
    ctx.scale(cardScale, cardScale);

    const x0 = -cardW / 2;
    const y0 = -cardH / 2;

    // Soft elevated shadow
    ctx.shadowColor = 'rgba(0, 0, 0, 0.48)';
    ctx.shadowBlur = 36 * scaleUnit;
    ctx.shadowOffsetY = 14 * scaleUnit;
    ctx.fillStyle = 'rgba(14, 15, 18, 0.88)';
    drawRoundedRect(ctx, x0, y0, cardW, cardH, 22 * scaleUnit);
    ctx.fill();

    // Clear shadow for crisp hairline border & typography
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.strokeStyle = 'rgba(245, 243, 238, 0.16)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Short centered route-color accent bar near top edge
    const barW = 36 * scaleUnit;
    const barH = 3 * scaleUnit;
    ctx.fillStyle = config.lineColor;
    drawRoundedRect(ctx, -barW / 2, y0 + 20 * scaleUnit, barW, barH, barH / 2);
    ctx.fill();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';

    // Title
    ctx.font = `500 ${Math.round(28 * scaleUnit)}px "Cormorant Garamond", Georgia, serif`;
    ctx.fillStyle = '#F5F3EE';
    ctx.fillText(islandTitle, 0, y0 + 36 * scaleUnit, cardW - 44 * scaleUnit);

    // Date range subtitle
    ctx.font = `500 ${Math.round(12 * scaleUnit)}px "JetBrains Mono", monospace`;
    ctx.fillStyle = 'rgba(245, 243, 238, 0.58)';
    ctx.fillText(rangeLabel, 0, y0 + 71 * scaleUnit, cardW - 44 * scaleUnit);

    // Hero Total Distance
    ctx.font = `600 ${Math.round(36 * scaleUnit)}px "JetBrains Mono", monospace`;
    ctx.fillStyle = '#F5F3EE';
    ctx.fillText(`${stats.totalKm.toLocaleString()} km`, 0, y0 + 104 * scaleUnit, cardW - 40 * scaleUnit);

    ctx.font = `500 ${Math.round(10 * scaleUnit)}px Manrope, sans-serif`;
    ctx.fillStyle = 'rgba(245, 243, 238, 0.52)';
    ctx.fillText('TOTAL DISTANCE', 0, y0 + 148 * scaleUnit);

    // Hairline divider
    const divY = y0 + 174 * scaleUnit;
    ctx.beginPath();
    ctx.moveTo(x0 + 28 * scaleUnit, divY);
    ctx.lineTo(x0 + cardW - 28 * scaleUnit, divY);
    ctx.strokeStyle = 'rgba(245, 243, 238, 0.12)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // 3-Column Stats Grid
    const cols = [
      { value: `${stats.activeDays}`, label: stats.activeDays === 1 ? 'DAY' : 'DAYS' },
      {
        value: `${stats.citiesVisited > 0 ? stats.citiesVisited : stats.tripCount}`,
        label: stats.citiesVisited > 0 ? (stats.citiesVisited === 1 ? 'CITY' : 'CITIES') : stats.tripCount === 1 ? 'TRIP' : 'TRIPS',
      },
      {
        value: stats.countriesVisited > 0 ? `${stats.countriesVisited}` : '—',
        label: stats.countriesVisited === 1 ? 'COUNTRY' : 'COUNTRIES',
      },
    ];
    const colW = (cardW - 32 * scaleUnit) / cols.length;
    cols.forEach((col, idx) => {
      const cx = x0 + 16 * scaleUnit + colW * (idx + 0.5);
      ctx.font = `600 ${Math.round(19 * scaleUnit)}px "JetBrains Mono", monospace`;
      ctx.fillStyle = '#F5F3EE';
      ctx.fillText(col.value, cx, divY + 18 * scaleUnit, colW - 8 * scaleUnit);

      ctx.font = `500 ${Math.round(10 * scaleUnit)}px Manrope, sans-serif`;
      ctx.fillStyle = 'rgba(245, 243, 238, 0.56)';
      ctx.fillText(col.label, cx, divY + 46 * scaleUnit, colW - 8 * scaleUnit);
    });

    // Bottom Visited Country / Region Flags (Canary Islands 'IC' for Tenerife, etc.)
    if (slotCount > 0) {
      const startY = divY + 84 * scaleUnit;
      const items: Array<{ kind: 'flag'; code: string } | { kind: 'more'; count: number }> = [
        ...visibleFlags.map((code) => ({ kind: 'flag' as const, code })),
        ...(overflowCount > 0 ? [{ kind: 'more' as const, count: overflowCount }] : []),
      ];

      for (let row = 0; row < flagRowCount; row++) {
        const rowItems = items.slice(row * maxPerRow, (row + 1) * maxPerRow);
        const rowW = rowItems.length * flagW + (rowItems.length - 1) * flagGapX;
        const rowStartX = -rowW / 2;
        const ry = startY + row * (flagH + flagGapY);

        rowItems.forEach((item, idx) => {
          const fx = rowStartX + idx * (flagW + flagGapX);
          if (item.kind === 'flag') {
            drawMiniFlag(ctx, item.code, fx, ry, flagW, flagH, 3 * scaleUnit);
          } else {
            ctx.fillStyle = 'rgba(245, 243, 238, 0.14)';
            drawRoundedRect(ctx, fx, ry, flagW, flagH, 3 * scaleUnit);
            ctx.fill();
            ctx.font = `600 ${Math.round(9 * scaleUnit)}px "JetBrains Mono", monospace`;
            ctx.fillStyle = '#F5F3EE';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(`+${item.count}`, fx + flagW / 2, ry + flagH / 2 + 0.5);
            ctx.textAlign = 'center';
            ctx.textBaseline = 'top';
          }
        });
      }
    }

    ctx.restore();
  }

  // 9. Subtle attribution watermark (required by Esri / OSM)
  ctx.save();
  ctx.font = `400 ${Math.round(10 * scaleUnit)}px Manrope, sans-serif`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'bottom';
  ctx.fillStyle = style.isDark ? 'rgba(245, 243, 238, 0.45)' : 'rgba(24, 23, 21, 0.42)';
  ctx.fillText(style.attribution, width - 12 * scaleUnit, height - 10 * scaleUnit);
  ctx.restore();
}
