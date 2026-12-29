export type TransportMode = 'car' | 'plane' | 'train' | 'bike' | 'walk' | 'boat' | 'dot';

export type MapStyleId = 'voyager' | 'atlas' | 'dark' | 'light' | 'satellite';

export type AspectFormatId = '9:16' | '4:5' | '1:1' | '16:9';

export type CameraMode = 'recap' | 'cinematic' | 'follow' | 'overview';

export type RouteFilterMode = 'all' | 'recap';

export type RouteDetailLevel = 'full' | 'balanced' | 'cities';

export type PacingMode = 'distance' | 'calendar';

export interface RecapStats {
  totalKm: number;
  activeDays: number;
  tripCount: number;
  farthestKm: number;
  farthestCity?: string;
  citiesVisited: number;
  countriesVisited: number;
  visitedFlags: string[];
  topModes: Array<{ mode: TransportMode; km: number }>;
}

export interface RoutePoint {
  lat: number;
  lng: number;
  timeMs: number;
  mode: TransportMode;
  label?: string;
  distanceKm: number;
  altitudeNorm?: number;
  isVisit?: boolean;
  dwellMinutes?: number;
}

export interface RawTrackPoint {
  lat: number;
  lng: number;
  timeMs: number;
  mode: TransportMode;
  label?: string;
  altitudeNorm?: number;
  isVisit?: boolean;
  dwellMinutes?: number;
}

export interface ManualStop {
  id: string;
  name: string;
  lat: number;
  lng: number;
  mode: TransportMode;
}

export interface AnimationConfig {
  format: AspectFormatId;
  mapStyle: MapStyleId;
  cameraMode: CameraMode;
  pacingMode: PacingMode;
  routeDetail: RouteDetailLevel;
  view3d: boolean;
  tiltDeg: number;
  followZoom: number;
  durationSec: number;
  lineColor: string;
  lineWidth: number;
  showGlow: boolean;
  showHud: boolean;
  showDate: boolean;
  showDistance: boolean;
  showStopLabels: boolean;
  showEndCard: boolean;
  markerMode: 'auto' | TransportMode;
  tripTitle: string;
}

export interface ParsedTrackResult {
  rawPoints: RawTrackPoint[];
  minDateIso: string;
  maxDateIso: string;
  defaultStartIso: string;
  defaultEndIso: string;
  sourceLabel: string;
  detectedStopCount: number;
  availableYears: string[];
  availableMonths: Array<{ key: string; label: string; count: number }>;
}

export interface SampledRouteState {
  lat: number;
  lng: number;
  bearingDeg: number;
  mode: TransportMode;
  timeMs: number;
  distanceKm: number;
  pointIndex: number;
  activeStopLabel?: string;
  altitudeNorm: number;
  climbPitch: number;
}

export interface AspectFormatSpec {
  id: AspectFormatId;
  label: string;
  width: number;
  height: number;
  ratioCss: string;
}

export const ASPECT_FORMATS: Record<AspectFormatId, AspectFormatSpec> = {
  '9:16': {
    id: '9:16',
    label: '9:16 Story',
    width: 720,
    height: 1280,
    ratioCss: '9 / 16',
  },
  '4:5': {
    id: '4:5',
    label: '4:5 Post',
    width: 864,
    height: 1080,
    ratioCss: '4 / 5',
  },
  '1:1': {
    id: '1:1',
    label: '1:1 Square',
    width: 1080,
    height: 1080,
    ratioCss: '1 / 1',
  },
  '16:9': {
    id: '16:9',
    label: '16:9 Wide',
    width: 1280,
    height: 720,
    ratioCss: '16 / 9',
  },
};

export interface MapStyleSpec {
  id: MapStyleId;
  label: string;
  isDark: boolean;
  bgColor: string;
  attribution: string;
  maxZoom: number;
  getTileUrl: (z: number, x: number, y: number) => string;
  getOverlayUrl?: (z: number, x: number, y: number) => string;
}

/**
 * Verified zero-API-key, CORS-enabled (Access-Control-Allow-Origin: *) Esri ArcGIS tiles.
 * Note: Esri tile URL order is /{z}/{y}/{x}.
 */
export const MAP_STYLES: Record<MapStyleId, MapStyleSpec> = {
  voyager: {
    id: 'voyager',
    label: 'Travel',
    isDark: false,
    bgColor: '#E5E1D8',
    attribution: '© Esri · OpenStreetMap',
    maxZoom: 16,
    getTileUrl: (z, x, y) =>
      `https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/${z}/${y}/${x}`,
  },
  atlas: {
    id: 'atlas',
    label: 'Atlas',
    isDark: false,
    bgColor: '#DFD8C6',
    attribution: '© National Geographic · Esri',
    maxZoom: 12,
    getTileUrl: (z, x, y) =>
      `https://server.arcgisonline.com/ArcGIS/rest/services/NatGeo_World_Map/MapServer/tile/${z}/${y}/${x}`,
  },
  dark: {
    id: 'dark',
    label: 'Dark',
    isDark: true,
    bgColor: '#191B1F',
    attribution: '© Esri Dark Gray',
    maxZoom: 15,
    getTileUrl: (z, x, y) =>
      `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/${z}/${y}/${x}`,
    getOverlayUrl: (z, x, y) =>
      `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/${z}/${y}/${x}`,
  },
  light: {
    id: 'light',
    label: 'Light',
    isDark: false,
    bgColor: '#EBEAE6',
    attribution: '© Esri Light Gray',
    maxZoom: 15,
    getTileUrl: (z, x, y) =>
      `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/${z}/${y}/${x}`,
    getOverlayUrl: (z, x, y) =>
      `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/${z}/${y}/${x}`,
  },
  satellite: {
    id: 'satellite',
    label: 'Satellite',
    isDark: true,
    bgColor: '#0B1620',
    attribution: '© Esri World Imagery',
    maxZoom: 16,
    getTileUrl: (z, x, y) =>
      `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`,
  },
};

export const ROUTE_COLOR_SWATCHES = [
  { id: 'amber', label: 'Amber', hex: '#F59E0B' },
  { id: 'coral', label: 'Coral', hex: '#F43F5E' },
  { id: 'sky', label: 'Sky', hex: '#38BDF8' },
  { id: 'emerald', label: 'Emerald', hex: '#10B981' },
  { id: 'indigo', label: 'Indigo', hex: '#6366F1' },
  { id: 'chalk', label: 'Chalk', hex: '#F5F3EE' },
  { id: 'ink', label: 'Ink', hex: '#181715' },
] as const;

export const TRANSPORT_LABELS: Record<TransportMode, string> = {
  car: 'Car',
  plane: 'Plane',
  train: 'Train',
  bike: 'Bike',
  walk: 'Walk',
  boat: 'Boat',
  dot: 'Dot',
};

export const DEFAULT_ANIMATION_CONFIG: AnimationConfig = {
  format: '9:16',
  mapStyle: 'voyager',
  cameraMode: 'cinematic',
  pacingMode: 'distance',
  routeDetail: 'balanced',
  view3d: true,
  tiltDeg: 46,
  followZoom: 8,
  durationSec: 10,
  lineColor: '#F43F5E',
  lineWidth: 4,
  showGlow: true,
  showHud: true,
  showDate: true,
  showDistance: true,
  showStopLabels: true,
  showEndCard: true,
  markerMode: 'auto',
  tripTitle: 'Alps Road Trip',
};
