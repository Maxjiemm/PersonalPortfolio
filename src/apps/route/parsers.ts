import {
  coordCacheKey,
  findBigCitiesAlongLeg,
  isGenericVisitLabel,
  matchCountryForCity,
  matchExactVisitedCity,
  matchFlagCodeForPoint,
} from './cityLookup';
import type {
  ManualStop,
  PacingMode,
  ParsedTrackResult,
  RawTrackPoint,
  RecapStats,
  RouteDetailLevel,
  RouteFilterMode,
  RoutePoint,
  SampledRouteState,
  TransportMode,
} from './types';

const EARTH_RADIUS_KM = 6371;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const TILE_SIZE = 256;

export function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const dLat = (b.lat - a.lat) * DEG_TO_RAD;
  const dLng = (b.lng - a.lng) * DEG_TO_RAD;
  const lat1 = a.lat * DEG_TO_RAD;
  const lat2 = b.lat * DEG_TO_RAD;
  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function computeBearingDeg(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number }
): number {
  const lat1 = a.lat * DEG_TO_RAD;
  const lat2 = b.lat * DEG_TO_RAD;
  const dLng = (b.lng - a.lng) * DEG_TO_RAD;
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return ((Math.atan2(y, x) * RAD_TO_DEG) + 360) % 360;
}

export function latLngToWorldPx(
  lat: number,
  lng: number,
  zoom: number
): { x: number; y: number } {
  const scale = TILE_SIZE * Math.pow(2, zoom);
  const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const sinLat = Math.sin(clampedLat * DEG_TO_RAD);
  const x = ((lng + 180) / 360) * scale;
  const y = (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * scale;
  return { x, y };
}

export function worldPxToLatLng(
  x: number,
  y: number,
  zoom: number
): { lat: number; lng: number } {
  const scale = TILE_SIZE * Math.pow(2, zoom);
  const lng = (x / scale) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * y) / scale;
  const lat = RAD_TO_DEG * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return { lat, lng };
}

export function parseLatLngString(raw: unknown): { lat: number; lng: number } | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/^geo:/i, '').replace(/°/g, '').trim();
  const match = cleaned.match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
  if (!match) return null;
  const lat = Number(match[1]);
  const lng = Number(match[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return { lat, lng };
}

function parseTimestampMs(raw: unknown, fallbackMs = 0): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string') {
    if (/^\d+$/.test(raw.trim())) {
      const n = Number(raw.trim());
      if (Number.isFinite(n)) return n;
    }
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallbackMs;
}

export function mapGoogleActivityToMode(rawType: unknown): TransportMode {
  const t = String(rawType || '').toUpperCase();
  if (t.includes('FLY') || t.includes('AIR') || t.includes('PLANE')) return 'plane';
  if (t.includes('TRAIN') || t.includes('SUBWAY') || t.includes('TRAM') || t.includes('RAIL') || t.includes('METRO')) {
    return 'train';
  }
  if (t.includes('CYCL') || t.includes('BIKE') || t.includes('BICYCL')) return 'bike';
  if (t.includes('FERRY') || t.includes('BOAT') || t.includes('SAIL') || t.includes('SHIP')) return 'boat';
  if (t.includes('WALK') || t.includes('RUN') || t.includes('HIK') || t.includes('ON_FOOT')) return 'walk';
  if (t.includes('DRIVE') || t.includes('VEHICLE') || t.includes('CAR') || t.includes('MOTORCYCL') || t.includes('BUS')) {
    return 'car';
  }
  return 'car';
}

function toIsoDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function finalizeParsedPoints(
  points: RawTrackPoint[],
  sourceLabel: string
): ParsedTrackResult {
  const valid = points
    .filter(
      (p) =>
        Number.isFinite(p.lat) &&
        Number.isFinite(p.lng) &&
        Math.abs(p.lat) <= 90 &&
        Math.abs(p.lng) <= 180
    )
    .sort((a, b) => a.timeMs - b.timeMs);

  if (valid.length === 0) {
    throw new Error('No GPS coordinates were found in this file.');
  }

  const minMs = valid[0].timeMs;
  const maxMs = valid[valid.length - 1].timeMs;
  const minDateIso = toIsoDay(minMs);
  const maxDateIso = toIsoDay(maxMs);
  const spanDays = (maxMs - minMs) / (1000 * 60 * 60 * 24);

  // If a multi-month/multi-year export is dropped in, default to the last 14 days
  const defaultStartIso =
    spanDays > 45 ? toIsoDay(maxMs - 14 * 24 * 60 * 60 * 1000) : minDateIso;

  const detectedStopCount = valid.filter((p) => Boolean(p.label)).length;

  const yearSet = new Set<string>();
  const monthCounts = new Map<string, number>();
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  for (const pt of valid) {
    const iso = toIsoDay(pt.timeMs);
    const year = iso.slice(0, 4);
    const monthKey = iso.slice(0, 7);
    yearSet.add(year);
    monthCounts.set(monthKey, (monthCounts.get(monthKey) || 0) + 1);
  }

  const availableYears = Array.from(yearSet).sort((a, b) => b.localeCompare(a));
  const availableMonths = Array.from(monthCounts.entries())
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([key, count]) => {
      const y = key.slice(0, 4);
      const mIdx = Math.max(0, Math.min(11, Number(key.slice(5, 7)) - 1));
      return { key, label: `${monthNames[mIdx]} ${y}`, count };
    });

  return {
    rawPoints: valid,
    minDateIso,
    maxDateIso,
    defaultStartIso,
    defaultEndIso: maxDateIso,
    sourceLabel,
    detectedStopCount,
    availableYears,
    availableMonths,
  };
}

function parseGpxXml(text: string): ParsedTrackResult {
  const parser = new DOMParser();
  const doc = parser.parseFromString(text, 'application/xml');
  const parseErr = doc.querySelector('parsererror');
  if (parseErr) {
    throw new Error('Invalid GPX file — could not parse XML.');
  }

  const baseNow = Date.now();
  const points: RawTrackPoint[] = [];

  const trackNodes = Array.from(doc.querySelectorAll('trkpt, rtept'));
  trackNodes.forEach((node, idx) => {
    const lat = Number(node.getAttribute('lat'));
    const lng = Number(node.getAttribute('lon'));
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    const timeText = node.querySelector('time')?.textContent?.trim();
    const nameText = node.querySelector('name')?.textContent?.trim();
    const timeMs = timeText ? parseTimestampMs(timeText, baseNow + idx * 1000) : baseNow + idx * 60_000;
    points.push({
      lat,
      lng,
      timeMs,
      mode: 'car',
      label: nameText || undefined,
    });
  });

  const wptNodes = Array.from(doc.querySelectorAll('wpt'));
  wptNodes.forEach((node, idx) => {
    const lat = Number(node.getAttribute('lat'));
    const lng = Number(node.getAttribute('lon'));
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    const timeText = node.querySelector('time')?.textContent?.trim();
    const nameText = node.querySelector('name')?.textContent?.trim();
    const timeMs = timeText
      ? parseTimestampMs(timeText, baseNow + (trackNodes.length + idx) * 60_000)
      : baseNow + (trackNodes.length + idx) * 60_000;
    points.push({
      lat,
      lng,
      timeMs,
      mode: 'car',
      label: nameText || undefined,
    });
  });

  return finalizeParsedPoints(points, 'GPX Track');
}

function parseE7Location(obj: Record<string, unknown> | undefined): { lat: number; lng: number } | null {
  if (!obj) return null;
  if (typeof obj.latitudeE7 === 'number' && typeof obj.longitudeE7 === 'number') {
    return { lat: obj.latitudeE7 / 1e7, lng: obj.longitudeE7 / 1e7 };
  }
  if (typeof obj.latE7 === 'number' && typeof obj.lngE7 === 'number') {
    return { lat: obj.latE7 / 1e7, lng: obj.lngE7 / 1e7 };
  }
  return null;
}

function applyPlaneWindows(
  points: RawTrackPoint[],
  windows: Array<{ startMs: number; endMs: number }>
): void {
  if (windows.length === 0) return;
  for (const pt of points) {
    if (pt.mode === 'plane') continue;
    for (const w of windows) {
      if (pt.timeMs > w.startMs && pt.timeMs <= w.endMs + 5 * 60_000) {
        pt.mode = 'plane';
        break;
      }
    }
  }
}

export function parseGpsFile(filename: string, text: string): ParsedTrackResult {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.gpx') || text.trimStart().startsWith('<?xml') || text.includes('<gpx')) {
    return parseGpxXml(text);
  }

  let data: Record<string, unknown>;
  try {
    data = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new Error('Could not read file. Upload a Google Maps Timeline .json or .gpx file.');
  }

  const points: RawTrackPoint[] = [];
  const planeWindows: Array<{ startMs: number; endMs: number }> = [];

  // Format 1: New on-device Google Maps Timeline export (semanticSegments[])
  if (Array.isArray(data.semanticSegments)) {
    for (const seg of data.semanticSegments as Array<Record<string, unknown>>) {
      const segStart = parseTimestampMs(seg.startTime, Date.now());
      const segEnd = parseTimestampMs(seg.endTime, segStart);

      // Activity segment mode
      const activity = seg.activity as Record<string, unknown> | undefined;
      const topCandidate = activity?.topCandidate as Record<string, unknown> | undefined;
      const mode = activity ? mapGoogleActivityToMode(topCandidate?.type) : 'car';
      if (activity && mode === 'plane' && segEnd >= segStart) {
        planeWindows.push({ startMs: segStart, endMs: segEnd });
      }

      if (Array.isArray(seg.timelinePath) && seg.timelinePath.length > 0) {
        const pathArr = seg.timelinePath as Array<Record<string, unknown>>;
        pathArr.forEach((pt, idx) => {
          const coord = parseLatLngString(pt.point);
          if (!coord) return;
          const t = parseTimestampMs(
            pt.time,
            segStart + ((segEnd - segStart) * idx) / Math.max(1, pathArr.length - 1)
          );
          points.push({ lat: coord.lat, lng: coord.lng, timeMs: t, mode });
        });
      }

      if (activity) {
        const startObj = activity.start as Record<string, unknown> | undefined;
        const endObj = activity.end as Record<string, unknown> | undefined;
        const startCoord = parseLatLngString(startObj?.latLng);
        const endCoord = parseLatLngString(endObj?.latLng);
        if (startCoord) points.push({ lat: startCoord.lat, lng: startCoord.lng, timeMs: segStart, mode });
        if (endCoord) points.push({ lat: endCoord.lat, lng: endCoord.lng, timeMs: segEnd, mode });
      }

      const visit = seg.visit as Record<string, unknown> | undefined;
      if (visit) {
        const visitTop = visit.topCandidate as Record<string, unknown> | undefined;
        const placeLocation = visitTop?.placeLocation as Record<string, unknown> | undefined;
        const coord = parseLatLngString(placeLocation?.latLng);
        if (coord) {
          const dwellMinutes = Math.max(0, Math.round((segEnd - segStart) / 60_000));
          const semanticType = String(visitTop?.semanticType || '').replace(/_/g, ' ');
          const rawName =
            typeof visitTop?.name === 'string' && visitTop.name.trim()
              ? visitTop.name.trim()
              : semanticType
                ? semanticType.toLowerCase().replace(/\b\w/g, (m) => m.toUpperCase())
                : undefined;
          const label = !isGenericVisitLabel(rawName) ? rawName : undefined;
          points.push({
            lat: coord.lat,
            lng: coord.lng,
            timeMs: segStart,
            mode: 'car',
            label,
            isVisit: true,
            dwellMinutes,
          });
        }
      }
    }
    applyPlaneWindows(points, planeWindows);
    return finalizeParsedPoints(points, 'Google Timeline (on-device)');
  }

  // Format 2: Legacy Google Takeout Semantic Location History (timelineObjects[])
  if (Array.isArray(data.timelineObjects)) {
    for (const obj of data.timelineObjects as Array<Record<string, unknown>>) {
      const activitySeg = obj.activitySegment as Record<string, unknown> | undefined;
      if (activitySeg) {
        const duration = activitySeg.duration as Record<string, unknown> | undefined;
        const segStart = parseTimestampMs(duration?.startTimestamp ?? duration?.startTimestampMs, Date.now());
        const segEnd = parseTimestampMs(duration?.endTimestamp ?? duration?.endTimestampMs, segStart);
        const mode = mapGoogleActivityToMode(activitySeg.activityType);
        if (mode === 'plane' && segEnd >= segStart) {
          planeWindows.push({ startMs: segStart, endMs: segEnd });
        }

        const startLoc = parseE7Location(activitySeg.startLocation as Record<string, unknown> | undefined);
        if (startLoc) points.push({ lat: startLoc.lat, lng: startLoc.lng, timeMs: segStart, mode });

        const waypointPath = activitySeg.waypointPath as Record<string, unknown> | undefined;
        if (Array.isArray(waypointPath?.waypoints)) {
          const wps = waypointPath.waypoints as Array<Record<string, unknown>>;
          wps.forEach((wp, idx) => {
            const coord = parseE7Location(wp);
            if (!coord) return;
            const t = segStart + ((segEnd - segStart) * (idx + 1)) / (wps.length + 1);
            points.push({ lat: coord.lat, lng: coord.lng, timeMs: t, mode });
          });
        }

        const rawPath = activitySeg.simplifiedRawPath as Record<string, unknown> | undefined;
        if (Array.isArray(rawPath?.points)) {
          for (const rp of rawPath.points as Array<Record<string, unknown>>) {
            const coord = parseE7Location(rp);
            if (!coord) continue;
            const t = parseTimestampMs(rp.timestampMs, segStart);
            points.push({ lat: coord.lat, lng: coord.lng, timeMs: t, mode });
          }
        }

        const endLoc = parseE7Location(activitySeg.endLocation as Record<string, unknown> | undefined);
        if (endLoc) points.push({ lat: endLoc.lat, lng: endLoc.lng, timeMs: segEnd, mode });
      }

      const placeVisit = obj.placeVisit as Record<string, unknown> | undefined;
      if (placeVisit) {
        const duration = placeVisit.duration as Record<string, unknown> | undefined;
        const segStart = parseTimestampMs(duration?.startTimestamp ?? duration?.startTimestampMs, Date.now());
        const segEnd = parseTimestampMs(duration?.endTimestamp ?? duration?.endTimestampMs, segStart);
        const dwellMinutes = Math.max(0, Math.round((segEnd - segStart) / 60_000));
        const location = placeVisit.location as Record<string, unknown> | undefined;
        const coord = parseE7Location(location);
        if (coord) {
          const rawName =
            typeof location?.name === 'string' && location.name.trim()
              ? location.name.trim()
              : undefined;
          const label = !isGenericVisitLabel(rawName) ? rawName : undefined;
          points.push({
            lat: coord.lat,
            lng: coord.lng,
            timeMs: segStart,
            mode: 'car',
            label,
            isVisit: true,
            dwellMinutes,
          });
        }
      }
    }
    applyPlaneWindows(points, planeWindows);
    return finalizeParsedPoints(points, 'Google Takeout (Semantic)');
  }

  // Format 3: Legacy Google Takeout raw Records.json (locations[])
  if (Array.isArray(data.locations)) {
    for (const loc of data.locations as Array<Record<string, unknown>>) {
      const coord = parseE7Location(loc);
      if (!coord) continue;
      const t = parseTimestampMs(loc.timestamp ?? loc.timestampMs, Date.now());
      points.push({ lat: coord.lat, lng: coord.lng, timeMs: t, mode: 'car' });
    }
    return finalizeParsedPoints(points, 'Google Takeout (Records)');
  }

  throw new Error(
    'Unrecognized file format. Supported: Google Maps Timeline JSON (on-device or Takeout) and GPX.'
  );
}

/**
 * Adds smooth curved arc points between distant/flight waypoints so long legs look cinematic.
 */
function interpolateArcPoints(
  a: RawTrackPoint,
  b: RawTrackPoint,
  mode: TransportMode,
  steps: number
): RawTrackPoint[] {
  const result: RawTrackPoint[] = [];
  const dLng = b.lng - a.lng;
  const dLat = b.lat - a.lat;
  const len = Math.hypot(dLng, dLat) || 1;
  // Perpendicular offset for graceful curvature (softer on planes)
  const curvature = mode === 'plane' ? 0.08 : 0.04;
  const midLng = (a.lng + b.lng) / 2 + (-dLat / len) * (len * curvature);
  const midLat = (a.lat + b.lat) / 2 + (dLng / len) * (len * curvature);

  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const inv = 1 - t;
    const lng = inv * inv * a.lng + 2 * inv * t * midLng + t * t * b.lng;
    const lat = inv * inv * a.lat + 2 * inv * t * midLat + t * t * b.lat;
    const timeMs = Math.round(a.timeMs + (b.timeMs - a.timeMs) * t);
    const altitudeNorm = mode === 'plane' ? Math.sin(Math.PI * t) : 0;
    result.push({ lat, lng, timeMs, mode, altitudeNorm });
  }
  return result;
}

function perpendicularDistKm(
  pt: { lat: number; lng: number },
  lineStart: { lat: number; lng: number },
  lineEnd: { lat: number; lng: number }
): number {
  const refLatRad = ((lineStart.lat + lineEnd.lat) * 0.5) * DEG_TO_RAD;
  const kmPerLat = 111.32;
  const kmPerLng = 111.32 * Math.max(0.2, Math.cos(refLatRad));

  const px = (pt.lng - lineStart.lng) * kmPerLng;
  const py = (pt.lat - lineStart.lat) * kmPerLat;
  const dx = (lineEnd.lng - lineStart.lng) * kmPerLng;
  const dy = (lineEnd.lat - lineStart.lat) * kmPerLat;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-9) return Math.hypot(px, py);
  const t = Math.max(0, Math.min(1, (px * dx + py * dy) / lenSq));
  return Math.hypot(px - t * dx, py - t * dy);
}

/**
 * Ramer-Douglas-Peucker simplification in km, always preserving endpoints, visits, labeled stops, and mode changes.
 */
function simplifyPathRdp(points: RawTrackPoint[], epsilonKm: number): RawTrackPoint[] {
  if (points.length <= 2 || epsilonKm <= 0) return points;

  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;

  for (let i = 1; i < points.length - 1; i++) {
    if (points[i].isVisit || points[i].label || points[i].mode !== points[i - 1].mode) {
      keep[i] = 1;
    }
  }

  const stack: Array<[number, number]> = [];
  let prevAnchor = 0;
  for (let i = 1; i < points.length; i++) {
    if (keep[i]) {
      if (i - prevAnchor > 1) stack.push([prevAnchor, i]);
      prevAnchor = i;
    }
  }

  while (stack.length > 0) {
    const [start, end] = stack.pop()!;
    let maxDist = -1;
    let maxIdx = -1;
    for (let i = start + 1; i < end; i++) {
      const d = perpendicularDistKm(points[i], points[start], points[end]);
      if (d > maxDist) {
        maxDist = d;
        maxIdx = i;
      }
    }
    if (maxDist > epsilonKm && maxIdx > start && maxIdx < end) {
      keep[maxIdx] = 1;
      if (maxIdx - start > 1) stack.push([start, maxIdx]);
      if (end - maxIdx > 1) stack.push([maxIdx, end]);
    }
  }

  const out: RawTrackPoint[] = [];
  for (let i = 0; i < points.length; i++) {
    if (keep[i]) out.push(points[i]);
  }
  return out;
}

function dominantMode(slice: RawTrackPoint[], fallback: TransportMode): TransportMode {
  if (slice.length === 0) return fallback;
  const distByMode = new Map<TransportMode, number>();
  let totalDist = 0;

  for (let i = 1; i < slice.length; i++) {
    const segDist = haversineKm(slice[i - 1], slice[i]);
    if (segDist <= 0) continue;
    const mode = slice[i].mode;
    distByMode.set(mode, (distByMode.get(mode) || 0) + segDist);
    totalDist += segDist;
  }

  if (totalDist >= 0.1) {
    let best: TransportMode = fallback;
    let bestDist = -1;
    distByMode.forEach((d, mode) => {
      if (d > bestDist) {
        bestDist = d;
        best = mode;
      }
    });
    return best;
  }

  const counts = new Map<TransportMode, number>();
  for (const pt of slice) {
    counts.set(pt.mode, (counts.get(pt.mode) || 0) + 1);
  }
  let best: TransportMode = fallback;
  let bestCount = -1;
  counts.forEach((count, mode) => {
    if (count > bestCount) {
      bestCount = count;
      best = mode;
    }
  });
  return best;
}

function inferLegMode(
  prev: RawTrackPoint,
  curr: RawTrackPoint,
  rawSlice: RawTrackPoint[]
): TransportMode {
  const dist = haversineKm(prev, curr);
  const hours = Math.max(0.05, (curr.timeMs - prev.timeMs) / 3_600_000);
  const avgSpeedKmh = dist / hours;
  const dom = dominantMode(rawSlice, curr.mode);

  // Scan consecutive steps from prev through rawSlice to curr so long flights aren't outvoted by airport drives
  const seq = rawSlice.length > 0 ? [prev, ...rawSlice, curr] : [prev, curr];
  let planeKm = 0;
  let maxSingleJumpKm = 0;
  let maxJumpSpeedKmh = 0;

  for (let i = 1; i < seq.length; i++) {
    const a = seq[i - 1];
    const b = seq[i];
    const segDist = haversineKm(a, b);
    if (segDist <= 0.01) continue;
    if (b.mode === 'plane' || (a.mode === 'plane' && segDist >= 80)) {
      planeKm += segDist;
    }
    if (segDist > maxSingleJumpKm) {
      maxSingleJumpKm = segDist;
      const segHours = Math.max(0.02, (b.timeMs - a.timeMs) / 3_600_000);
      maxJumpSpeedKmh = segDist / segHours;
    }
  }

  if (curr.mode === 'plane' && dist >= 80) return 'plane';
  if (planeKm >= 120 || (dist >= 150 && planeKm / Math.max(1, dist) >= 0.35)) return 'plane';
  if (maxSingleJumpKm >= 280 && (maxJumpSpeedKmh >= 180 || maxSingleJumpKm >= 450)) return 'plane';
  if (dist >= 260 && (rawSlice.length <= 4 || avgSpeedKmh >= (dom === 'train' ? 320 : 195))) {
    return 'plane';
  }
  return dom;
}

function detectVisitedHubs(
  points: RawTrackPoint[],
  options: { minDwellMin: number; mergeRadiusKm: number; minHopKm: number }
): Array<{ point: RawTrackPoint; rawIndex: number }> {
  if (points.length === 0) return [];

  const candidates: Array<{ point: RawTrackPoint; rawIndex: number; dwell: number; pinned?: boolean }> = [];

  // Always anchor start
  candidates.push({
    point: { ...points[0], isVisit: true },
    rawIndex: 0,
    dwell: Math.max(options.minDwellMin, points[0].dwellMinutes ?? 60),
    pinned: true,
  });

  // Explicit visit segments
  for (let i = 1; i < points.length - 1; i++) {
    const pt = points[i];
    if (pt.isVisit) {
      const dwell = pt.dwellMinutes ?? 60;
      if (dwell >= options.minDwellMin) {
        candidates.push({ point: pt, rawIndex: i, dwell });
      }
    }
  }

  // Implicit dwell clusters (consecutive points staying within 3.5 km for >= minDwellMin minutes)
  let clusterStart = 0;
  for (let i = 1; i < points.length; i++) {
    const dFromStart = haversineKm(points[clusterStart], points[i]);
    if (dFromStart > 3.5 || i === points.length - 1) {
      const clusterEnd = dFromStart > 3.5 ? i - 1 : i;
      const dwellMin = (points[clusterEnd].timeMs - points[clusterStart].timeMs) / 60_000;
      if (clusterEnd > clusterStart && dwellMin >= options.minDwellMin) {
        const midIdx = Math.floor((clusterStart + clusterEnd) / 2);
        candidates.push({
          point: {
            ...points[midIdx],
            isVisit: true,
            dwellMinutes: Math.round(dwellMin),
          },
          rawIndex: midIdx,
          dwell: dwellMin,
        });
      }
      clusterStart = i;
    }
  }

  // Always anchor end
  const lastIdx = points.length - 1;
  if (lastIdx > 0) {
    candidates.push({
      point: { ...points[lastIdx], isVisit: true },
      rawIndex: lastIdx,
      dwell: Math.max(options.minDwellMin, points[lastIdx].dwellMinutes ?? 60),
      pinned: true,
    });
  }

  candidates.sort((a, b) => a.rawIndex - b.rawIndex);

  // Merge consecutive candidates within mergeRadiusKm by keeping the longest dwell (or pinned endpoint)
  const merged: Array<{ point: RawTrackPoint; rawIndex: number; dwell: number; pinned?: boolean }> = [];
  for (const cand of candidates) {
    const prev = merged[merged.length - 1];
    if (prev && haversineKm(prev.point, cand.point) <= options.mergeRadiusKm) {
      if (cand.pinned && !prev.pinned) {
        merged[merged.length - 1] = cand;
      } else if (!prev.pinned && cand.dwell > prev.dwell) {
        merged[merged.length - 1] = cand;
      }
    } else {
      merged.push(cand);
    }
  }

  // Filter out trivial back-and-forth hops < minHopKm when total trip span exceeds minHopKm * 2.5
  let maxSpanKm = 0;
  for (let i = 0; i < merged.length; i++) {
    for (let j = i + 1; j < merged.length; j++) {
      const d = haversineKm(merged[i].point, merged[j].point);
      if (d > maxSpanKm) maxSpanKm = d;
    }
  }

  if (maxSpanKm > options.minHopKm * 2.5 && merged.length > 2) {
    const filteredHubs: typeof merged = [merged[0]];
    for (let i = 1; i < merged.length - 1; i++) {
      const prev = filteredHubs[filteredHubs.length - 1];
      if (haversineKm(prev.point, merged[i].point) >= options.minHopKm) {
        filteredHubs.push(merged[i]);
      }
    }
    filteredHubs.push(merged[merged.length - 1]);
    return filteredHubs.map(({ point, rawIndex }) => ({ point, rawIndex }));
  }

  return merged.map(({ point, rawIndex }) => ({ point, rawIndex }));
}

function labelForVisitedPoint(
  pt: RawTrackPoint,
  resolvedCities?: Record<string, string>
): string | undefined {
  const key = coordCacheKey(pt.lat, pt.lng);
  if (resolvedCities?.[key]) return resolvedCities[key];
  const exact = matchExactVisitedCity(pt.lat, pt.lng);
  if (exact) return exact;
  if (pt.label && !isGenericVisitLabel(pt.label)) return pt.label;
  return undefined;
}

export function getUnresolvedVisitedStops(
  points: RoutePoint[],
  resolvedCities: Record<string, string>,
  maxCount = 16
): Array<{ key: string; lat: number; lng: number }> {
  const seen = new Set<string>();
  const out: Array<{ key: string; lat: number; lng: number }> = [];
  for (const pt of points) {
    if (!pt.isVisit) continue;
    const key = coordCacheKey(pt.lat, pt.lng);
    if (seen.has(key) || resolvedCities[key] || pt.label) continue;
    seen.add(key);
    out.push({ key, lat: pt.lat, lng: pt.lng });
    if (out.length >= maxCount) break;
  }
  return out;
}

export function prepareAnimatedRoute(
  rawPoints: RawTrackPoint[],
  startIso: string,
  endIso: string,
  options?: {
    maxPoints?: number;
    filterMode?: RouteFilterMode;
    detailLevel?: RouteDetailLevel;
    resolvedCities?: Record<string, string>;
  }
): RoutePoint[] {
  if (rawPoints.length === 0) return [];
  const filterMode = options?.filterMode ?? 'all';
  const detailLevel = options?.detailLevel ?? 'balanced';
  const resolvedCities = options?.resolvedCities;

  const startMs = Date.parse(`${startIso}T00:00:00Z`);
  const endMs = Date.parse(`${endIso}T23:59:59.999Z`);

  const filtered = rawPoints.filter((p) => {
    if (Number.isFinite(startMs) && p.timeMs < startMs) return false;
    if (Number.isFinite(endMs) && p.timeMs > endMs) return false;
    return true;
  });

  if (filtered.length < 2) {
    return [];
  }

  let sampled: RawTrackPoint[] = [];

  if (detailLevel === 'cities') {
    const hubs = detectVisitedHubs(filtered, {
      minDwellMin: 45,
      mergeRadiusKm: 16,
      minHopKm: filterMode === 'recap' ? 18 : 10,
    });

    if (hubs.length >= 2) {
      for (let i = 0; i < hubs.length; i++) {
        const currHub = hubs[i];
        const currPt: RawTrackPoint = {
          ...currHub.point,
          isVisit: true,
          label: labelForVisitedPoint(currHub.point, resolvedCities),
        };

        if (i === 0) {
          sampled.push(currPt);
          continue;
        }

        const prevHub = hubs[i - 1];
        const rawSlice = filtered.slice(prevHub.rawIndex, currHub.rawIndex + 1);
        const dist = haversineKm(prevHub.point, currHub.point);
        const legMode = inferLegMode(prevHub.point, currHub.point, rawSlice);

        // Route overland legs (> 90 km) cleanly past bigger cities the real track drove near
        if (legMode !== 'plane' && dist > 90) {
          const passCities = findBigCitiesAlongLeg(prevHub.point, currHub.point, rawSlice, 3);
          for (const city of passCities) {
            sampled.push({
              lat: city.lat,
              lng: city.lng,
              timeMs: city.timeMs,
              mode: legMode,
              label: city.name,
              isVisit: false,
            });
          }
        }

        sampled.push({ ...currPt, mode: legMode });
      }
    } else {
      // Fallback for short tracks or GPX without dwell timestamps
      sampled = simplifyPathRdp(filtered, 8);
      if (sampled.length > 0) {
        sampled[0] = { ...sampled[0], isVisit: true, label: labelForVisitedPoint(sampled[0], resolvedCities) };
        const last = sampled.length - 1;
        sampled[last] = { ...sampled[last], isVisit: true, label: labelForVisitedPoint(sampled[last], resolvedCities) };
      }
    }
  } else if (detailLevel === 'balanced') {
    const hubs = detectVisitedHubs(filtered, {
      minDwellMin: 30,
      mergeRadiusKm: 10,
      minHopKm: 5,
    });
    const hubIndexSet = new Set(hubs.map((h) => h.rawIndex));

    const minDistKm = filterMode === 'recap' ? 3.5 : 0.8;
    const deduped: RawTrackPoint[] = [];
    for (let i = 0; i < filtered.length; i++) {
      const curr = filtered[i];
      const isHub = hubIndexSet.has(i);
      const prev = deduped[deduped.length - 1];
      if (!prev || isHub || haversineKm(prev, curr) >= minDistKm || curr.mode !== prev.mode || i === filtered.length - 1) {
        deduped.push(
          isHub
            ? { ...curr, isVisit: true, label: labelForVisitedPoint(curr, resolvedCities) }
            : curr.isVisit
              ? { ...curr, label: labelForVisitedPoint(curr, resolvedCities) }
              : curr
        );
      }
    }

    const rdpPoints = simplifyPathRdp(deduped, 2.8);
    const maxPts = options?.maxPoints ?? 240;
    let capped = rdpPoints;
    if (rdpPoints.length > maxPts) {
      const step = (rdpPoints.length - 1) / (maxPts - 1);
      const keep = new Set<number>([0, rdpPoints.length - 1]);
      for (let i = 0; i < maxPts; i++) keep.add(Math.round(i * step));
      rdpPoints.forEach((p, idx) => {
        if (p.isVisit || p.label) keep.add(idx);
      });
      capped = Array.from(keep).sort((a, b) => a - b).map((idx) => rdpPoints[idx]);
    }

    // Preserve inferred flight modes and inject pass-through big cities across simplified overland gaps
    sampled = [capped[0]];
    for (let i = 1; i < capped.length; i++) {
      const prev = capped[i - 1];
      const curr = capped[i];
      const dist = haversineKm(prev, curr);
      if (dist > 60) {
        const rawSlice = filtered.filter((p) => p.timeMs >= prev.timeMs && p.timeMs <= curr.timeMs);
        const legMode = inferLegMode(prev, curr, rawSlice);
        if (legMode !== 'plane' && dist > 140) {
          const passCities = findBigCitiesAlongLeg(prev, curr, rawSlice, 2);
          for (const city of passCities) {
            sampled.push({
              lat: city.lat,
              lng: city.lng,
              timeMs: city.timeMs,
              mode: legMode,
              label: city.name,
              isVisit: false,
            });
          }
        }
        sampled.push({ ...curr, mode: legMode });
      } else {
        sampled.push(curr);
      }
    }
  } else {
    // 'full': preserve detailed GPS breadcrumbs while still resolving exact visit city names
    const minDistKm = filterMode === 'recap' ? 1.5 : 0.03;
    const deduped: RawTrackPoint[] = [];
    for (let i = 0; i < filtered.length; i++) {
      const curr = filtered[i];
      const prev = deduped[deduped.length - 1];
      if (!prev || curr.isVisit || haversineKm(prev, curr) >= minDistKm || curr.mode !== prev.mode || i === filtered.length - 1) {
        deduped.push(
          curr.isVisit
            ? { ...curr, label: labelForVisitedPoint(curr, resolvedCities) }
            : curr
        );
      }
    }

    const maxPts = options?.maxPoints ?? 1200;
    let working = deduped.length > maxPts ? simplifyPathRdp(deduped, 0.08) : deduped;
    if (working.length > maxPts) {
      const step = (working.length - 1) / (maxPts - 1);
      const keep = new Set<number>([0, working.length - 1]);
      for (let i = 0; i < maxPts; i++) keep.add(Math.round(i * step));
      working.forEach((p, idx) => {
        if (p.isVisit || p.label) keep.add(idx);
      });
      working = Array.from(keep).sort((a, b) => a - b).map((idx) => working[idx]);
    }
    sampled = working;
  }

  // Insert smooth arcs on plane legs or very long straight jumps (> 160 km)
  const expanded: RawTrackPoint[] = [sampled[0]];
  for (let i = 1; i < sampled.length; i++) {
    const prev = sampled[i - 1];
    const curr = sampled[i];
    const dist = haversineKm(prev, curr);
    const hours = Math.max(0.02, (curr.timeMs - prev.timeMs) / 3_600_000);
    const speedKmh = dist / hours;
    const isAirSpeed = dist >= 220 && speedKmh >= (curr.mode === 'train' ? 320 : 210);
    const legMode: TransportMode = curr.mode === 'plane' || isAirSpeed ? 'plane' : curr.mode;
    if (legMode === 'plane' || dist > 160) {
      const steps = Math.min(28, Math.max(10, Math.round(dist / 60)));
      expanded.push(...interpolateArcPoints(prev, curr, legMode, steps));
    }
    expanded.push({ ...curr, mode: legMode });
  }

  // Compute cumulative distanceKm
  let cumulative = 0;
  return expanded.map((pt, idx) => {
    if (idx > 0) {
      cumulative += haversineKm(expanded[idx - 1], pt);
    }
    return {
      ...pt,
      distanceKm: cumulative,
    };
  });
}

export function buildRouteFromManualStops(
  stops: ManualStop[],
  startDateIso = '2026-07-10'
): RoutePoint[] {
  if (stops.length < 2) {
    if (stops.length === 1) {
      return [
        {
          lat: stops[0].lat,
          lng: stops[0].lng,
          timeMs: Date.parse(`${startDateIso}T09:00:00Z`),
          mode: stops[0].mode,
          label: stops[0].name,
          distanceKm: 0,
        },
      ];
    }
    return [];
  }

  const baseMs = Date.parse(`${startDateIso}T09:00:00Z`) || Date.now();
  const dayMs = 24 * 60 * 60 * 1000;
  const expanded: RawTrackPoint[] = [
    {
      lat: stops[0].lat,
      lng: stops[0].lng,
      timeMs: baseMs,
      mode: stops[1].mode,
      label: stops[0].name,
    },
  ];

  for (let i = 1; i < stops.length; i++) {
    const prevStop = stops[i - 1];
    const currStop = stops[i];
    const prevMs = baseMs + (i - 1) * dayMs;
    const currMs = baseMs + i * dayMs;
    const dist = haversineKm(prevStop, currStop);
    const steps =
      currStop.mode === 'plane'
        ? Math.min(32, Math.max(14, Math.round(dist / 70)))
        : Math.min(18, Math.max(6, Math.round(dist / 35)));

    expanded.push(
      ...interpolateArcPoints(
        { lat: prevStop.lat, lng: prevStop.lng, timeMs: prevMs, mode: currStop.mode },
        { lat: currStop.lat, lng: currStop.lng, timeMs: currMs, mode: currStop.mode },
        currStop.mode,
        steps
      )
    );
    expanded.push({
      lat: currStop.lat,
      lng: currStop.lng,
      timeMs: currMs,
      mode: currStop.mode,
      label: currStop.name,
    });
  }

  let cumulative = 0;
  return expanded.map((pt, idx) => {
    if (idx > 0) cumulative += haversineKm(expanded[idx - 1], pt);
    return { ...pt, distanceKm: cumulative };
  });
}

export function computeRecapStats(points: RoutePoint[]): RecapStats {
  if (points.length === 0) {
    return {
      totalKm: 0,
      activeDays: 0,
      tripCount: 0,
      farthestKm: 0,
      citiesVisited: 0,
      countriesVisited: 0,
      visitedFlags: [],
      topModes: [],
    };
  }

  const origin = points[0];
  const daySet = new Set<string>();
  const citySet = new Set<string>();
  const countrySet = new Set<string>();
  const flagOrder: string[] = [];
  const flagSet = new Set<string>();
  const modeKm = new Map<TransportMode, number>();
  let farthestKm = 0;
  let farthestPt = origin;
  let tripCount = 1;

  for (let i = 0; i < points.length; i++) {
    const pt = points[i];
    daySet.add(toIsoDay(pt.timeMs));
    if (pt.label && pt.isVisit !== false && !isGenericVisitLabel(pt.label)) {
      citySet.add(pt.label.trim().toLowerCase());
    }
    if (pt.isVisit === true || Boolean(pt.label)) {
      const country = matchCountryForCity(pt.label, pt.lat, pt.lng);
      if (country) countrySet.add(country.toLowerCase());
      const flag = matchFlagCodeForPoint(pt.label, pt.lat, pt.lng);
      if (flag && !flagSet.has(flag)) {
        flagSet.add(flag);
        flagOrder.push(flag);
      }
    }

    const fromOrigin = haversineKm(origin, pt);
    if (fromOrigin > farthestKm) {
      farthestKm = fromOrigin;
      farthestPt = pt;
    }

    if (i > 0) {
      const prev = points[i - 1];
      const segKm = Math.max(0, pt.distanceKm - prev.distanceKm);
      const mode = pt.mode || 'car';
      modeKm.set(mode, (modeKm.get(mode) || 0) + segKm);

      const gapHours = (pt.timeMs - prev.timeMs) / (1000 * 60 * 60);
      if (gapHours >= 48) {
        tripCount += 1;
      }
    }
  }

  let farthestCity: string | undefined;
  if (farthestPt.label && !isGenericVisitLabel(farthestPt.label)) {
    farthestCity = farthestPt.label.trim();
  } else {
    farthestCity = matchExactVisitedCity(farthestPt.lat, farthestPt.lng);
    if (!farthestCity) {
      let bestDist = 60;
      for (const p of points) {
        if (!p.label || isGenericVisitLabel(p.label)) continue;
        const d = haversineKm(farthestPt, p);
        if (d <= bestDist) {
          bestDist = d;
          farthestCity = p.label.trim();
        }
      }
    }
  }

  const topModes = Array.from(modeKm.entries())
    .filter(([, km]) => km > 0.5)
    .sort(([, a], [, b]) => b - a)
    .slice(0, 3)
    .map(([mode, km]) => ({ mode, km: Math.round(km) }));

  return {
    totalKm: Math.round(points[points.length - 1].distanceKm),
    activeDays: daySet.size,
    tripCount,
    farthestKm: Math.round(farthestKm),
    farthestCity,
    citiesVisited: citySet.size,
    countriesVisited: countrySet.size,
    visitedFlags: flagOrder,
    topModes,
  };
}

export const END_CARD_TRAVEL_END = 0.88;

export function getTravelProgress(
  progress: number,
  showEndCard: boolean,
  pointCount: number
): number {
  const clamped = Math.max(0, Math.min(1, progress));
  if (!showEndCard || pointCount < 2) return clamped;
  return Math.min(1, clamped / END_CARD_TRAVEL_END);
}

export function sampleRouteAtProgress(
  points: RoutePoint[],
  progress: number,
  pacingMode: PacingMode = 'distance'
): SampledRouteState {
  if (points.length === 0) {
    return {
      lat: 47.0,
      lng: 9.0,
      bearingDeg: 0,
      mode: 'car',
      timeMs: Date.now(),
      distanceKm: 0,
      pointIndex: 0,
      altitudeNorm: 0,
      climbPitch: 0,
    };
  }
  if (points.length === 1) {
    const p = points[0];
    return {
      lat: p.lat,
      lng: p.lng,
      bearingDeg: 0,
      mode: p.mode,
      timeMs: p.timeMs,
      distanceKm: 0,
      pointIndex: 0,
      activeStopLabel: p.label,
      altitudeNorm: p.altitudeNorm ?? 0,
      climbPitch: 0,
    };
  }

  const clamped = Math.max(0, Math.min(1, progress));
  const totalKm = points[points.length - 1].distanceKm;
  if (totalKm <= 0.0001) {
    const p = points[0];
    return {
      lat: p.lat,
      lng: p.lng,
      bearingDeg: 0,
      mode: p.mode,
      timeMs: p.timeMs,
      distanceKm: 0,
      pointIndex: 0,
      activeStopLabel: p.label,
      altitudeNorm: p.altitudeNorm ?? 0,
      climbPitch: 0,
    };
  }

  // Blend distance and calendar time in 'calendar' pacing so monthly/yearly recaps sweep smoothly
  let lo = 0;
  let hi = points.length - 1;
  let frac = 0;

  if (pacingMode === 'calendar') {
    const minT = points[0].timeMs;
    const spanT = Math.max(1, points[points.length - 1].timeMs - minT);
    const metricAt = (idx: number) =>
      0.55 * ((points[idx].timeMs - minT) / spanT) +
      0.45 * (points[idx].distanceKm / totalKm);

    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (metricAt(mid) <= clamped) lo = mid;
      else hi = mid;
    }
    const mA = metricAt(lo);
    const mB = metricAt(hi);
    frac = mB > mA ? Math.max(0, Math.min(1, (clamped - mA) / (mB - mA))) : 0;
  } else {
    const targetKm = clamped * totalKm;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (points[mid].distanceKm <= targetKm) lo = mid;
      else hi = mid;
    }
    const segLen = points[hi].distanceKm - points[lo].distanceKm;
    frac = segLen > 0 ? Math.max(0, Math.min(1, (targetKm - points[lo].distanceKm) / segLen)) : 0;
  }

  const a = points[lo];
  const b = points[hi];
  const lat = a.lat + (b.lat - a.lat) * frac;
  const lng = a.lng + (b.lng - a.lng) * frac;
  const timeMs = a.timeMs + (b.timeMs - a.timeMs) * frac;
  const distanceKm = a.distanceKm + (b.distanceKm - a.distanceKm) * frac;
  const bearingDeg = computeBearingDeg(a, b);
  const altA = a.altitudeNorm ?? 0;
  const altB = b.altitudeNorm ?? 0;
  const altitudeNorm = altA + (altB - altA) * frac;
  const climbPitch = Math.max(-1, Math.min(1, (altB - altA) * 4));

  // Latest stop label passed so far
  let activeStopLabel: string | undefined;
  for (let i = lo; i >= 0; i--) {
    if (points[i].label) {
      activeStopLabel = points[i].label;
      break;
    }
  }

  return {
    lat,
    lng,
    bearingDeg,
    mode: b.mode || a.mode,
    timeMs,
    distanceKm,
    pointIndex: lo,
    activeStopLabel,
    altitudeNorm,
    climbPitch,
  };
}

export function getDemoAlpsTrip(): {
  title: string;
  stops: ManualStop[];
  points: RoutePoint[];
} {
  const stops: ManualStop[] = [
    { id: 'demo-1', name: 'Enschede', lat: 52.2215, lng: 6.8937, mode: 'car' },
    { id: 'demo-2', name: 'Zurich', lat: 47.3769, lng: 8.5417, mode: 'car' },
    { id: 'demo-3', name: 'Lauterbrunnen', lat: 46.5935, lng: 7.9091, mode: 'car' },
    { id: 'demo-4', name: 'Furka Pass', lat: 46.5726, lng: 8.4152, mode: 'car' },
    { id: 'demo-5', name: 'Stelvio Pass', lat: 46.5286, lng: 10.453, mode: 'car' },
    { id: 'demo-6', name: "Cortina d'Ampezzo", lat: 46.5405, lng: 12.1357, mode: 'car' },
    { id: 'demo-7', name: 'Lake Bled', lat: 46.3636, lng: 14.0938, mode: 'car' },
  ];
  return {
    title: 'Alps Road Trip',
    stops,
    points: buildRouteFromManualStops(stops, '2026-07-14'),
  };
}

export function getDemoYearRecap(): {
  title: string;
  stops: ManualStop[];
  points: RoutePoint[];
} {
  const datedStops: Array<ManualStop & { dateIso: string }> = [
    { id: 'yr-1', name: 'Enschede', lat: 52.2215, lng: 6.8937, mode: 'car', dateIso: '2026-01-10' },
    { id: 'yr-2', name: 'Les Deux Alpes', lat: 45.0169, lng: 6.1225, mode: 'car', dateIso: '2026-02-07' },
    { id: 'yr-3', name: 'Enschede', lat: 52.2215, lng: 6.8937, mode: 'car', dateIso: '2026-02-15' },
    { id: 'yr-4', name: 'Lisbon', lat: 38.7223, lng: -9.1393, mode: 'plane', dateIso: '2026-04-20' },
    { id: 'yr-5', name: 'Enschede', lat: 52.2215, lng: 6.8937, mode: 'plane', dateIso: '2026-04-27' },
    { id: 'yr-6', name: 'Lauterbrunnen', lat: 46.5935, lng: 7.9091, mode: 'car', dateIso: '2026-07-14' },
    { id: 'yr-7', name: 'Stelvio Pass', lat: 46.5286, lng: 10.453, mode: 'car', dateIso: '2026-07-17' },
    { id: 'yr-8', name: 'Lake Bled', lat: 46.3636, lng: 14.0938, mode: 'car', dateIso: '2026-07-21' },
    { id: 'yr-9', name: 'Budapest', lat: 47.4979, lng: 19.0402, mode: 'plane', dateIso: '2026-10-08' },
    { id: 'yr-10', name: 'Tenerife', lat: 28.2916, lng: -16.6291, mode: 'plane', dateIso: '2026-12-12' },
  ];

  const expanded: RawTrackPoint[] = [
    {
      lat: datedStops[0].lat,
      lng: datedStops[0].lng,
      timeMs: Date.parse(`${datedStops[0].dateIso}T09:00:00Z`),
      mode: datedStops[0].mode,
      label: datedStops[0].name,
    },
  ];

  for (let i = 1; i < datedStops.length; i++) {
    const prev = datedStops[i - 1];
    const curr = datedStops[i];
    const prevMs = Date.parse(`${prev.dateIso}T09:00:00Z`);
    const currMs = Date.parse(`${curr.dateIso}T14:00:00Z`);
    const dist = haversineKm(prev, curr);
    const steps =
      curr.mode === 'plane'
        ? Math.min(34, Math.max(16, Math.round(dist / 70)))
        : Math.min(18, Math.max(8, Math.round(dist / 45)));

    expanded.push(
      ...interpolateArcPoints(
        { lat: prev.lat, lng: prev.lng, timeMs: prevMs, mode: curr.mode },
        { lat: curr.lat, lng: curr.lng, timeMs: currMs, mode: curr.mode },
        curr.mode,
        steps
      )
    );
    expanded.push({
      lat: curr.lat,
      lng: curr.lng,
      timeMs: currMs,
      mode: curr.mode,
      label: curr.name,
    });
  }

  let cumulative = 0;
  const points: RoutePoint[] = expanded.map((pt, idx) => {
    if (idx > 0) cumulative += haversineKm(expanded[idx - 1], pt);
    return { ...pt, distanceKm: cumulative };
  });

  const stops: ManualStop[] = datedStops.map(({ id, name, lat, lng, mode }) => ({
    id,
    name,
    lat,
    lng,
    mode,
  }));

  return {
    title: '2026 Travel Recap',
    stops,
    points,
  };
}

export const POPULAR_CITY_PRESETS: Array<{ name: string; lat: number; lng: number }> = [
  { name: 'Enschede', lat: 52.2215, lng: 6.8937 },
  { name: 'Amsterdam', lat: 52.3676, lng: 4.9041 },
  { name: 'Zurich', lat: 47.3769, lng: 8.5417 },
  { name: 'Milan', lat: 45.4642, lng: 9.19 },
  { name: 'Lisbon', lat: 38.7223, lng: -9.1393 },
  { name: 'Tenerife', lat: 28.2916, lng: -16.6291 },
  { name: 'Tokyo', lat: 35.6762, lng: 139.6503 },
  { name: 'New York', lat: 40.7128, lng: -74.006 },
];
