const EARTH_RADIUS_KM = 6371;
const DEG_TO_RAD = Math.PI / 180;
const CITY_CACHE_STORAGE_KEY = 'route_studio_city_cache_v1';

export interface CityEntry {
  name: string;
  lat: number;
  lng: number;
  /** 1 = major regional/national big city (used for pass-through corridor routing), 2 = notable smaller/travel city */
  tier: 1 | 2;
}

const memoryCityCache = new Map<string, string>();
let storageLoaded = false;

function distKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const dLat = (b.lat - a.lat) * DEG_TO_RAD;
  const dLng = (b.lng - a.lng) * DEG_TO_RAD;
  const lat1 = a.lat * DEG_TO_RAD;
  const lat2 = b.lat * DEG_TO_RAD;
  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function coordCacheKey(lat: number, lng: number): string {
  return `${lat.toFixed(2)},${lng.toFixed(2)}`;
}

const GENERIC_LABELS = new Set([
  'home',
  'work',
  'inferred home',
  'inferred work',
  'unknown',
  'unknown activity type',
  'searched address',
  'visit',
  'moving',
  'in passenger vehicle',
  'still',
  'walking',
  'running',
  'cycling',
  'flying',
  'in train',
  'in bus',
  'in subway',
  'in tram',
  'in ferry',
]);

export function isGenericVisitLabel(label?: string): boolean {
  if (!label) return true;
  const cleaned = label.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!cleaned) return true;
  if (GENERIC_LABELS.has(cleaned)) return true;
  if (cleaned.startsWith('type_') || cleaned.includes('unknown')) return true;
  return false;
}

/**
 * Curated database of European, Dutch, Alpine, Mediterranean, and global major cities.
 * Tier 1 = major big cities used for corridor pass-through waypoints on simplified routes.
 * Tier 2 = notable travel destinations & Dutch regional cities for exact visited-city matching.
 */
export const MAJOR_CITIES: CityEntry[] = [
  // Netherlands
  { name: 'Amsterdam', lat: 52.3676, lng: 4.9041, tier: 1 },
  { name: 'Rotterdam', lat: 51.9244, lng: 4.4777, tier: 1 },
  { name: 'The Hague', lat: 52.0705, lng: 4.3007, tier: 1 },
  { name: 'Utrecht', lat: 52.0907, lng: 5.1214, tier: 1 },
  { name: 'Eindhoven', lat: 51.4416, lng: 5.4697, tier: 1 },
  { name: 'Groningen', lat: 53.2194, lng: 6.5665, tier: 1 },
  { name: 'Enschede', lat: 52.2215, lng: 6.8937, tier: 2 },
  { name: 'Assen', lat: 52.9925, lng: 6.5649, tier: 2 },
  { name: 'Zwolle', lat: 52.5168, lng: 6.083, tier: 2 },
  { name: 'Arnhem', lat: 51.9851, lng: 5.8987, tier: 2 },
  { name: 'Nijmegen', lat: 51.8126, lng: 5.8372, tier: 2 },
  { name: 'Maastricht', lat: 50.8514, lng: 5.691, tier: 2 },
  { name: 'Breda', lat: 51.5719, lng: 4.7683, tier: 2 },
  { name: 'Tilburg', lat: 51.5555, lng: 5.0913, tier: 2 },
  { name: 'Deventer', lat: 52.255, lng: 6.1639, tier: 2 },
  { name: 'Hengelo', lat: 52.265, lng: 6.7931, tier: 2 },
  { name: 'Apeldoorn', lat: 52.2112, lng: 5.9699, tier: 2 },
  { name: 'Amersfoort', lat: 52.1561, lng: 5.3878, tier: 2 },
  { name: 'Haarlem', lat: 52.3874, lng: 4.6462, tier: 2 },
  { name: 'Leiden', lat: 52.1601, lng: 4.497, tier: 2 },
  { name: 'Leeuwarden', lat: 53.2012, lng: 5.7999, tier: 2 },
  { name: 'Emmen', lat: 52.7858, lng: 6.8976, tier: 2 },

  // Belgium & Luxembourg
  { name: 'Brussels', lat: 50.8503, lng: 4.3517, tier: 1 },
  { name: 'Antwerp', lat: 51.2194, lng: 4.4025, tier: 1 },
  { name: 'Ghent', lat: 51.0543, lng: 3.7174, tier: 2 },
  { name: 'Bruges', lat: 51.2093, lng: 3.2247, tier: 2 },
  { name: 'Liege', lat: 50.6326, lng: 5.5797, tier: 2 },
  { name: 'Luxembourg', lat: 49.6116, lng: 6.1319, tier: 1 },

  // Germany
  { name: 'Berlin', lat: 52.52, lng: 13.405, tier: 1 },
  { name: 'Hamburg', lat: 53.5511, lng: 9.9937, tier: 1 },
  { name: 'Munich', lat: 48.1351, lng: 11.582, tier: 1 },
  { name: 'Cologne', lat: 50.9375, lng: 6.9603, tier: 1 },
  { name: 'Frankfurt', lat: 50.1109, lng: 8.6821, tier: 1 },
  { name: 'Stuttgart', lat: 48.7758, lng: 9.1829, tier: 1 },
  { name: 'Dusseldorf', lat: 51.2277, lng: 6.7735, tier: 1 },
  { name: 'Dortmund', lat: 51.5136, lng: 7.4653, tier: 1 },
  { name: 'Essen', lat: 51.4556, lng: 7.0116, tier: 1 },
  { name: 'Bremen', lat: 53.0793, lng: 8.8017, tier: 1 },
  { name: 'Hanover', lat: 52.3759, lng: 9.732, tier: 1 },
  { name: 'Leipzig', lat: 51.3397, lng: 12.3731, tier: 1 },
  { name: 'Dresden', lat: 51.0504, lng: 13.7373, tier: 1 },
  { name: 'Nuremberg', lat: 49.4521, lng: 11.0767, tier: 1 },
  { name: 'Munster', lat: 51.9607, lng: 7.6261, tier: 2 },
  { name: 'Osnabruck', lat: 52.2799, lng: 8.0472, tier: 2 },
  { name: 'Bonn', lat: 50.7374, lng: 7.0982, tier: 2 },
  { name: 'Mannheim', lat: 49.4875, lng: 8.466, tier: 2 },
  { name: 'Karlsruhe', lat: 49.0069, lng: 8.4037, tier: 2 },
  { name: 'Freiburg', lat: 47.999, lng: 7.8421, tier: 2 },
  { name: 'Ulm', lat: 48.4011, lng: 9.9876, tier: 2 },
  { name: 'Augsburg', lat: 48.3705, lng: 10.8978, tier: 2 },
  { name: 'Garmisch-Partenkirchen', lat: 47.4917, lng: 11.0955, tier: 2 },
  { name: 'Aachen', lat: 50.7753, lng: 6.0839, tier: 2 },
  { name: 'Koblenz', lat: 50.3569, lng: 7.589, tier: 2 },
  { name: 'Wurzburg', lat: 49.7913, lng: 9.9534, tier: 2 },

  // Switzerland & Liechtenstein
  { name: 'Zurich', lat: 47.3769, lng: 8.5417, tier: 1 },
  { name: 'Geneva', lat: 46.2044, lng: 6.1432, tier: 1 },
  { name: 'Basel', lat: 47.5596, lng: 7.5886, tier: 1 },
  { name: 'Bern', lat: 46.948, lng: 7.4474, tier: 1 },
  { name: 'Lausanne', lat: 46.5197, lng: 6.6323, tier: 2 },
  { name: 'Lucerne', lat: 47.0502, lng: 8.3093, tier: 2 },
  { name: 'Interlaken', lat: 46.6863, lng: 7.8632, tier: 2 },
  { name: 'Lauterbrunnen', lat: 46.5935, lng: 7.9091, tier: 2 },
  { name: 'Grindelwald', lat: 46.6242, lng: 8.0414, tier: 2 },
  { name: 'Zermatt', lat: 46.0207, lng: 7.7491, tier: 2 },
  { name: 'Lugano', lat: 46.0037, lng: 8.9511, tier: 2 },
  { name: 'St. Moritz', lat: 46.4908, lng: 9.8355, tier: 2 },
  { name: 'Chur', lat: 46.8508, lng: 9.532, tier: 2 },
  { name: 'Vaduz', lat: 47.141, lng: 9.5209, tier: 2 },

  // Austria & Slovenia
  { name: 'Vienna', lat: 48.2082, lng: 16.3738, tier: 1 },
  { name: 'Salzburg', lat: 47.8095, lng: 13.055, tier: 1 },
  { name: 'Innsbruck', lat: 47.2692, lng: 11.4041, tier: 1 },
  { name: 'Graz', lat: 47.0707, lng: 15.4395, tier: 1 },
  { name: 'Linz', lat: 48.3069, lng: 14.2858, tier: 1 },
  { name: 'Klagenfurt', lat: 46.6247, lng: 14.305, tier: 2 },
  { name: 'Villach', lat: 46.6111, lng: 13.8558, tier: 2 },
  { name: 'Bregenz', lat: 47.5031, lng: 9.7471, tier: 2 },
  { name: 'Ljubljana', lat: 46.0569, lng: 14.5058, tier: 1 },
  { name: 'Bled', lat: 46.3683, lng: 14.1146, tier: 2 },
  { name: 'Maribor', lat: 46.5547, lng: 15.6459, tier: 2 },

  // Italy
  { name: 'Milan', lat: 45.4642, lng: 9.19, tier: 1 },
  { name: 'Rome', lat: 41.9028, lng: 12.4964, tier: 1 },
  { name: 'Turin', lat: 45.0703, lng: 7.6869, tier: 1 },
  { name: 'Venice', lat: 45.4408, lng: 12.3155, tier: 1 },
  { name: 'Verona', lat: 45.4384, lng: 10.9916, tier: 1 },
  { name: 'Bologna', lat: 44.4949, lng: 11.3426, tier: 1 },
  { name: 'Florence', lat: 43.7696, lng: 11.2558, tier: 1 },
  { name: 'Naples', lat: 40.8518, lng: 14.2681, tier: 1 },
  { name: 'Genoa', lat: 44.4056, lng: 8.9463, tier: 1 },
  { name: 'Bolzano', lat: 46.4983, lng: 11.3548, tier: 2 },
  { name: 'Trento', lat: 46.0748, lng: 11.1217, tier: 2 },
  { name: 'Bergamo', lat: 45.6983, lng: 9.6773, tier: 2 },
  { name: 'Brescia', lat: 45.5416, lng: 10.2118, tier: 2 },
  { name: 'Como', lat: 45.8081, lng: 9.0852, tier: 2 },
  { name: "Cortina d'Ampezzo", lat: 46.5405, lng: 12.1357, tier: 2 },
  { name: 'Trieste', lat: 45.6495, lng: 13.7768, tier: 2 },
  { name: 'Padua', lat: 45.4064, lng: 11.8768, tier: 2 },
  { name: 'Udine', lat: 46.0711, lng: 13.2346, tier: 2 },
  { name: 'Pisa', lat: 43.7228, lng: 10.4017, tier: 2 },

  // France
  { name: 'Paris', lat: 48.8566, lng: 2.3522, tier: 1 },
  { name: 'Lyon', lat: 45.764, lng: 4.8357, tier: 1 },
  { name: 'Marseille', lat: 43.2965, lng: 5.3698, tier: 1 },
  { name: 'Nice', lat: 43.7102, lng: 7.262, tier: 1 },
  { name: 'Toulouse', lat: 43.6047, lng: 1.4442, tier: 1 },
  { name: 'Bordeaux', lat: 44.8378, lng: -0.5792, tier: 1 },
  { name: 'Lille', lat: 50.6292, lng: 3.0573, tier: 1 },
  { name: 'Strasbourg', lat: 48.5734, lng: 7.7521, tier: 1 },
  { name: 'Grenoble', lat: 45.1885, lng: 5.7245, tier: 2 },
  { name: 'Chamonix', lat: 45.9237, lng: 6.8694, tier: 2 },
  { name: 'Les Deux Alpes', lat: 45.0169, lng: 6.1225, tier: 2 },
  { name: 'Annecy', lat: 45.8992, lng: 6.1294, tier: 2 },
  { name: 'Dijon', lat: 47.322, lng: 5.0415, tier: 2 },
  { name: 'Metz', lat: 49.1193, lng: 6.1757, tier: 2 },
  { name: 'Reims', lat: 49.2583, lng: 4.0317, tier: 2 },
  { name: 'Montpellier', lat: 43.6108, lng: 3.8767, tier: 2 },
  { name: 'Monaco', lat: 43.7384, lng: 7.4246, tier: 2 },

  // Spain & Portugal
  { name: 'Madrid', lat: 40.4168, lng: -3.7038, tier: 1 },
  { name: 'Barcelona', lat: 41.3874, lng: 2.1686, tier: 1 },
  { name: 'Valencia', lat: 39.4699, lng: -0.3763, tier: 1 },
  { name: 'Seville', lat: 37.3891, lng: -5.9845, tier: 1 },
  { name: 'Malaga', lat: 36.7213, lng: -4.4214, tier: 1 },
  { name: 'Bilbao', lat: 43.263, lng: -2.935, tier: 1 },
  { name: 'Zaragoza', lat: 41.6488, lng: -0.8891, tier: 1 },
  { name: 'Granada', lat: 37.1773, lng: -3.5986, tier: 2 },
  { name: 'Alicante', lat: 38.3452, lng: -0.481, tier: 2 },
  { name: 'Palma', lat: 39.5696, lng: 2.6502, tier: 2 },
  { name: 'Santa Cruz de Tenerife', lat: 28.4636, lng: -16.2518, tier: 1 },
  { name: 'Tenerife', lat: 28.2916, lng: -16.6291, tier: 2 },
  { name: 'Las Palmas', lat: 28.1235, lng: -15.4363, tier: 2 },
  { name: 'Lisbon', lat: 38.7223, lng: -9.1393, tier: 1 },
  { name: 'Porto', lat: 41.1579, lng: -8.6291, tier: 1 },
  { name: 'Faro', lat: 37.0194, lng: -7.9322, tier: 2 },
  { name: 'Cascais', lat: 38.6979, lng: -9.4215, tier: 2 },
  { name: 'Sintra', lat: 38.8029, lng: -9.3817, tier: 2 },

  // UK, Ireland, Nordics
  { name: 'London', lat: 51.5072, lng: -0.1276, tier: 1 },
  { name: 'Manchester', lat: 53.4808, lng: -2.2426, tier: 1 },
  { name: 'Edinburgh', lat: 55.9533, lng: -3.1883, tier: 1 },
  { name: 'Dublin', lat: 53.3498, lng: -6.2603, tier: 1 },
  { name: 'Copenhagen', lat: 55.6761, lng: 12.5683, tier: 1 },
  { name: 'Stockholm', lat: 59.3293, lng: 18.0686, tier: 1 },
  { name: 'Oslo', lat: 59.9139, lng: 10.7522, tier: 1 },
  { name: 'Helsinki', lat: 60.1699, lng: 24.9384, tier: 1 },
  { name: 'Reykjavik', lat: 64.1466, lng: -21.9426, tier: 1 },

  // Central & Eastern Europe
  { name: 'Prague', lat: 50.0755, lng: 14.4378, tier: 1 },
  { name: 'Budapest', lat: 47.4979, lng: 19.0402, tier: 1 },
  { name: 'Warsaw', lat: 52.2297, lng: 21.0122, tier: 1 },
  { name: 'Krakow', lat: 50.0647, lng: 19.945, tier: 1 },
  { name: 'Bratislava', lat: 48.1486, lng: 17.1077, tier: 1 },
  { name: 'Zagreb', lat: 45.815, lng: 15.9819, tier: 1 },
  { name: 'Split', lat: 43.5081, lng: 16.4402, tier: 2 },
  { name: 'Dubrovnik', lat: 42.6507, lng: 18.0944, tier: 2 },
  { name: 'Belgrade', lat: 44.7866, lng: 20.4489, tier: 1 },
  { name: 'Bucharest', lat: 44.4268, lng: 26.1025, tier: 1 },
  { name: 'Brasov', lat: 45.6579, lng: 25.6012, tier: 2 },
  { name: 'Cluj-Napoca', lat: 46.7712, lng: 23.6236, tier: 2 },
  { name: 'Sofia', lat: 42.6977, lng: 23.3219, tier: 1 },
  { name: 'Athens', lat: 37.9838, lng: 23.7275, tier: 1 },
  { name: 'Istanbul', lat: 41.0082, lng: 28.9784, tier: 1 },

  // Global major hubs
  { name: 'New York', lat: 40.7128, lng: -74.006, tier: 1 },
  { name: 'Los Angeles', lat: 34.0522, lng: -118.2437, tier: 1 },
  { name: 'San Francisco', lat: 37.7749, lng: -122.4194, tier: 1 },
  { name: 'Chicago', lat: 41.8781, lng: -87.6298, tier: 1 },
  { name: 'Miami', lat: 25.7617, lng: -80.1918, tier: 1 },
  { name: 'Toronto', lat: 43.6532, lng: -79.3832, tier: 1 },
  { name: 'Tokyo', lat: 35.6762, lng: 139.6503, tier: 1 },
  { name: 'Osaka', lat: 34.6937, lng: 135.5023, tier: 1 },
  { name: 'Seoul', lat: 37.5665, lng: 126.978, tier: 1 },
  { name: 'Bangkok', lat: 13.7563, lng: 100.5018, tier: 1 },
  { name: 'Singapore', lat: 1.3521, lng: 103.8198, tier: 1 },
  { name: 'Dubai', lat: 25.2048, lng: 55.2708, tier: 1 },
  { name: 'Sydney', lat: -33.8688, lng: 151.2093, tier: 1 },
  { name: 'Melbourne', lat: -37.8136, lng: 144.9631, tier: 1 },
  { name: 'Cairo', lat: 30.0444, lng: 31.2357, tier: 1 },
  { name: 'Marrakech', lat: 31.6295, lng: -7.9811, tier: 1 },
  { name: 'Cape Town', lat: -33.9249, lng: 18.4241, tier: 1 },
  { name: 'Rio de Janeiro', lat: -22.9068, lng: -43.1729, tier: 1 },
  { name: 'Mexico City', lat: 19.4326, lng: -99.1332, tier: 1 },
];

/**
 * Strictly matches a visited GPS coordinate to a known city ONLY if within its radius.
 * Never snaps to a distant wrong city.
 */
export function matchExactVisitedCity(lat: number, lng: number): string | undefined {
  let bestName: string | undefined;
  let bestDist = Infinity;

  for (const city of MAJOR_CITIES) {
    const maxRadius = city.tier === 1 ? 22 : 14;
    const d = distKm({ lat, lng }, city);
    if (d <= maxRadius && d < bestDist) {
      bestDist = d;
      bestName = city.name;
    }
  }
  return bestName;
}

/**
 * Given the actual raw GPS points driven between two visited hubs on an overland leg (> 90 km),
 * finds up to `maxCount` bigger (tier 1) cities that the real route actually passed near (<= 28 km),
 * ordered chronologically along the leg.
 */
export function findBigCitiesAlongLeg(
  start: { lat: number; lng: number; timeMs: number },
  end: { lat: number; lng: number; timeMs: number },
  legRawPoints: Array<{ lat: number; lng: number; timeMs: number }>,
  maxCount = 3
): Array<{ name: string; lat: number; lng: number; timeMs: number }> {
  if (legRawPoints.length === 0) return [];
  if (distKm(start, end) <= 90) return [];

  const matched: Array<{ name: string; lat: number; lng: number; timeMs: number; orderIdx: number; dist: number }> = [];

  for (const city of MAJOR_CITIES) {
    if (city.tier !== 1) continue;
    if (distKm(city, start) < 35 || distKm(city, end) < 35) continue;

    let closestDist = Infinity;
    let closestIdx = -1;
    for (let i = 0; i < legRawPoints.length; i++) {
      const d = distKm(city, legRawPoints[i]);
      if (d < closestDist) {
        closestDist = d;
        closestIdx = i;
      }
    }

    if (closestIdx >= 0 && closestDist <= 28) {
      matched.push({
        name: city.name,
        lat: city.lat,
        lng: city.lng,
        timeMs: legRawPoints[closestIdx].timeMs,
        orderIdx: closestIdx,
        dist: closestDist,
      });
    }
  }

  // Sort along the actual path order, deduplicate too-close corridor cities (< 40 km apart)
  matched.sort((a, b) => a.orderIdx - b.orderIdx || a.dist - b.dist);
  const picked: Array<{ name: string; lat: number; lng: number; timeMs: number }> = [];
  for (const candidate of matched) {
    if (picked.length >= maxCount) break;
    const tooClose = picked.some((p) => distKm(p, candidate) < 40);
    if (!tooClose) {
      picked.push({
        name: candidate.name,
        lat: candidate.lat,
        lng: candidate.lng,
        timeMs: candidate.timeMs,
      });
    }
  }
  return picked;
}

function ensureStorageLoaded(): void {
  if (storageLoaded) return;
  storageLoaded = true;
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    const raw = window.sessionStorage.getItem(CITY_CACHE_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (parsed && typeof parsed === 'object') {
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'string' && v.trim()) {
          memoryCityCache.set(k, v.trim());
        }
      }
    }
  } catch {
    // Ignore storage errors (SSR, private mode, quota)
  }
}

export function loadCachedCityNames(): Record<string, string> {
  ensureStorageLoaded();
  const out: Record<string, string> = {};
  memoryCityCache.forEach((v, k) => {
    out[k] = v;
  });
  return out;
}

export function saveCachedCityName(key: string, name: string): void {
  ensureStorageLoaded();
  const trimmed = name.trim();
  if (!key || !trimmed) return;
  memoryCityCache.set(key, trimmed);
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    window.sessionStorage.setItem(CITY_CACHE_STORAGE_KEY, JSON.stringify(loadCachedCityNames()));
  } catch {
    // Ignore storage errors
  }
}

export async function resolveCityNameViaNominatim(
  lat: number,
  lng: number,
  signal?: AbortSignal
): Promise<string | null> {
  ensureStorageLoaded();
  const key = coordCacheKey(lat, lng);
  const cached = memoryCityCache.get(key);
  if (cached) return cached;

  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat.toFixed(5)}&lon=${lng.toFixed(5)}&zoom=10&accept-language=en`;
    const res = await fetch(url, {
      signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      name?: string;
      address?: Record<string, string | undefined>;
    };
    const addr = data.address;
    const picked =
      addr?.city ||
      addr?.town ||
      addr?.municipality ||
      addr?.village ||
      addr?.hamlet ||
      addr?.county ||
      data.name;
    const clean = typeof picked === 'string' ? picked.trim() : '';
    if (!clean) return null;
    saveCachedCityName(key, clean);
    return clean;
  } catch {
    return null;
  }
}
