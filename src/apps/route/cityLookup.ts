import { COUNTRY_NAME_TO_CODE } from './flags';

const EARTH_RADIUS_KM = 6371;
const DEG_TO_RAD = Math.PI / 180;
const CITY_CACHE_STORAGE_KEY = 'route_studio_city_cache_v1';
const COUNTRY_CACHE_STORAGE_KEY = 'route_studio_country_cache_v1';
const COUNTRY_CODE_CACHE_STORAGE_KEY = 'route_studio_country_code_cache_v1';

export interface CityEntry {
  name: string;
  lat: number;
  lng: number;
  /** 1 = major regional/national big city (used for pass-through corridor routing), 2 = notable smaller/travel city */
  tier: 1 | 2;
  country: string;
}

const memoryCityCache = new Map<string, string>();
const memoryCountryCache = new Map<string, string>();
const memoryCountryCodeCache = new Map<string, string>();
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

export const COUNTRY_LABEL_ANCHORS: Array<{ name: string; lat: number; lng: number }> = [
  { name: 'Netherlands', lat: 52.32, lng: 5.58 },
  { name: 'Belgium', lat: 50.64, lng: 4.66 },
  { name: 'Germany', lat: 51.16, lng: 10.45 },
  { name: 'France', lat: 46.6, lng: 2.4 },
  { name: 'Switzerland', lat: 46.82, lng: 8.23 },
  { name: 'Austria', lat: 47.52, lng: 14.55 },
  { name: 'Italy', lat: 42.83, lng: 12.83 },
  { name: 'Spain', lat: 40.2, lng: -3.7 },
  { name: 'Portugal', lat: 39.6, lng: -8.1 },
  { name: 'United Kingdom', lat: 54.0, lng: -2.2 },
  { name: 'Ireland', lat: 53.4, lng: -8.1 },
  { name: 'Denmark', lat: 56.1, lng: 9.5 },
  { name: 'Norway', lat: 62.0, lng: 9.2 },
  { name: 'Sweden', lat: 62.5, lng: 15.5 },
  { name: 'Finland', lat: 63.0, lng: 26.0 },
  { name: 'Iceland', lat: 64.9, lng: -18.5 },
  { name: 'Poland', lat: 52.1, lng: 19.3 },
  { name: 'Czechia', lat: 49.8, lng: 15.5 },
  { name: 'Slovakia', lat: 48.7, lng: 19.6 },
  { name: 'Hungary', lat: 47.1, lng: 19.5 },
  { name: 'Slovenia', lat: 46.15, lng: 14.9 },
  { name: 'Croatia', lat: 45.1, lng: 15.6 },
  { name: 'Bosnia', lat: 44.0, lng: 17.8 },
  { name: 'Serbia', lat: 44.2, lng: 20.8 },
  { name: 'Romania', lat: 45.9, lng: 24.9 },
  { name: 'Bulgaria', lat: 42.7, lng: 25.4 },
  { name: 'Greece', lat: 39.1, lng: 22.1 },
  { name: 'Turkey', lat: 39.1, lng: 34.0 },
  { name: 'Ukraine', lat: 49.0, lng: 31.4 },
  { name: 'Morocco', lat: 32.1, lng: -6.2 },
  { name: 'Algeria', lat: 32.5, lng: 2.8 },
  { name: 'Tunisia', lat: 34.5, lng: 9.5 },
  { name: 'Libya', lat: 29.5, lng: 16.5 },
  { name: 'Egypt', lat: 27.0, lng: 30.5 },
  { name: 'Canary Islands', lat: 28.45, lng: -15.9 },
  { name: 'United States', lat: 39.5, lng: -98.3 },
  { name: 'Canada', lat: 56.0, lng: -106.0 },
  { name: 'Mexico', lat: 23.6, lng: -102.5 },
  { name: 'Brazil', lat: -10.5, lng: -51.9 },
  { name: 'Japan', lat: 36.2, lng: 138.2 },
  { name: 'South Korea', lat: 36.4, lng: 127.8 },
  { name: 'Thailand', lat: 15.5, lng: 101.0 },
  { name: 'Australia', lat: -25.3, lng: 133.8 },
  { name: 'South Africa', lat: -29.0, lng: 24.5 },
];

/**
 * Curated database of European, Dutch, Alpine, Mediterranean, and global major cities.
 * Tier 1 = major big cities used for corridor pass-through waypoints on simplified routes.
 * Tier 2 = notable travel destinations & Dutch regional cities for exact visited-city matching.
 */
export const MAJOR_CITIES: CityEntry[] = [
  // Netherlands
  { name: 'Amsterdam', lat: 52.3676, lng: 4.9041, tier: 1, country: 'Netherlands' },
  { name: 'Rotterdam', lat: 51.9244, lng: 4.4777, tier: 1, country: 'Netherlands' },
  { name: 'The Hague', lat: 52.0705, lng: 4.3007, tier: 1, country: 'Netherlands' },
  { name: 'Utrecht', lat: 52.0907, lng: 5.1214, tier: 1, country: 'Netherlands' },
  { name: 'Eindhoven', lat: 51.4416, lng: 5.4697, tier: 1, country: 'Netherlands' },
  { name: 'Groningen', lat: 53.2194, lng: 6.5665, tier: 1, country: 'Netherlands' },
  { name: 'Enschede', lat: 52.2215, lng: 6.8937, tier: 2, country: 'Netherlands' },
  { name: 'Assen', lat: 52.9925, lng: 6.5649, tier: 2, country: 'Netherlands' },
  { name: 'Zwolle', lat: 52.5168, lng: 6.083, tier: 2, country: 'Netherlands' },
  { name: 'Arnhem', lat: 51.9851, lng: 5.8987, tier: 2, country: 'Netherlands' },
  { name: 'Nijmegen', lat: 51.8126, lng: 5.8372, tier: 2, country: 'Netherlands' },
  { name: 'Maastricht', lat: 50.8514, lng: 5.691, tier: 2, country: 'Netherlands' },
  { name: 'Breda', lat: 51.5719, lng: 4.7683, tier: 2, country: 'Netherlands' },
  { name: 'Tilburg', lat: 51.5555, lng: 5.0913, tier: 2, country: 'Netherlands' },
  { name: 'Deventer', lat: 52.255, lng: 6.1639, tier: 2, country: 'Netherlands' },
  { name: 'Hengelo', lat: 52.265, lng: 6.7931, tier: 2, country: 'Netherlands' },
  { name: 'Apeldoorn', lat: 52.2112, lng: 5.9699, tier: 2, country: 'Netherlands' },
  { name: 'Amersfoort', lat: 52.1561, lng: 5.3878, tier: 2, country: 'Netherlands' },
  { name: 'Haarlem', lat: 52.3874, lng: 4.6462, tier: 2, country: 'Netherlands' },
  { name: 'Leiden', lat: 52.1601, lng: 4.497, tier: 2, country: 'Netherlands' },
  { name: 'Leeuwarden', lat: 53.2012, lng: 5.7999, tier: 2, country: 'Netherlands' },
  { name: 'Emmen', lat: 52.7858, lng: 6.8976, tier: 2, country: 'Netherlands' },

  // Belgium & Luxembourg
  { name: 'Brussels', lat: 50.8503, lng: 4.3517, tier: 1, country: 'Belgium' },
  { name: 'Antwerp', lat: 51.2194, lng: 4.4025, tier: 1, country: 'Belgium' },
  { name: 'Ghent', lat: 51.0543, lng: 3.7174, tier: 2, country: 'Belgium' },
  { name: 'Bruges', lat: 51.2093, lng: 3.2247, tier: 2, country: 'Belgium' },
  { name: 'Liege', lat: 50.6326, lng: 5.5797, tier: 2, country: 'Belgium' },
  { name: 'Luxembourg', lat: 49.6116, lng: 6.1319, tier: 1, country: 'Luxembourg' },

  // Germany
  { name: 'Berlin', lat: 52.52, lng: 13.405, tier: 1, country: 'Germany' },
  { name: 'Hamburg', lat: 53.5511, lng: 9.9937, tier: 1, country: 'Germany' },
  { name: 'Munich', lat: 48.1351, lng: 11.582, tier: 1, country: 'Germany' },
  { name: 'Cologne', lat: 50.9375, lng: 6.9603, tier: 1, country: 'Germany' },
  { name: 'Frankfurt', lat: 50.1109, lng: 8.6821, tier: 1, country: 'Germany' },
  { name: 'Stuttgart', lat: 48.7758, lng: 9.1829, tier: 1, country: 'Germany' },
  { name: 'Dusseldorf', lat: 51.2277, lng: 6.7735, tier: 1, country: 'Germany' },
  { name: 'Dortmund', lat: 51.5136, lng: 7.4653, tier: 1, country: 'Germany' },
  { name: 'Essen', lat: 51.4556, lng: 7.0116, tier: 1, country: 'Germany' },
  { name: 'Bremen', lat: 53.0793, lng: 8.8017, tier: 1, country: 'Germany' },
  { name: 'Hanover', lat: 52.3759, lng: 9.732, tier: 1, country: 'Germany' },
  { name: 'Leipzig', lat: 51.3397, lng: 12.3731, tier: 1, country: 'Germany' },
  { name: 'Dresden', lat: 51.0504, lng: 13.7373, tier: 1, country: 'Germany' },
  { name: 'Nuremberg', lat: 49.4521, lng: 11.0767, tier: 1, country: 'Germany' },
  { name: 'Munster', lat: 51.9607, lng: 7.6261, tier: 2, country: 'Germany' },
  { name: 'Osnabruck', lat: 52.2799, lng: 8.0472, tier: 2, country: 'Germany' },
  { name: 'Bonn', lat: 50.7374, lng: 7.0982, tier: 2, country: 'Germany' },
  { name: 'Mannheim', lat: 49.4875, lng: 8.466, tier: 2, country: 'Germany' },
  { name: 'Karlsruhe', lat: 49.0069, lng: 8.4037, tier: 2, country: 'Germany' },
  { name: 'Freiburg', lat: 47.999, lng: 7.8421, tier: 2, country: 'Germany' },
  { name: 'Ulm', lat: 48.4011, lng: 9.9876, tier: 2, country: 'Germany' },
  { name: 'Augsburg', lat: 48.3705, lng: 10.8978, tier: 2, country: 'Germany' },
  { name: 'Garmisch-Partenkirchen', lat: 47.4917, lng: 11.0955, tier: 2, country: 'Germany' },
  { name: 'Aachen', lat: 50.7753, lng: 6.0839, tier: 2, country: 'Germany' },
  { name: 'Koblenz', lat: 50.3569, lng: 7.589, tier: 2, country: 'Germany' },
  { name: 'Wurzburg', lat: 49.7913, lng: 9.9534, tier: 2, country: 'Germany' },

  // Switzerland & Liechtenstein
  { name: 'Zurich', lat: 47.3769, lng: 8.5417, tier: 1, country: 'Switzerland' },
  { name: 'Geneva', lat: 46.2044, lng: 6.1432, tier: 1, country: 'Switzerland' },
  { name: 'Basel', lat: 47.5596, lng: 7.5886, tier: 1, country: 'Switzerland' },
  { name: 'Bern', lat: 46.948, lng: 7.4474, tier: 1, country: 'Switzerland' },
  { name: 'Lausanne', lat: 46.5197, lng: 6.6323, tier: 2, country: 'Switzerland' },
  { name: 'Lucerne', lat: 47.0502, lng: 8.3093, tier: 2, country: 'Switzerland' },
  { name: 'Interlaken', lat: 46.6863, lng: 7.8632, tier: 2, country: 'Switzerland' },
  { name: 'Lauterbrunnen', lat: 46.5935, lng: 7.9091, tier: 2, country: 'Switzerland' },
  { name: 'Grindelwald', lat: 46.6242, lng: 8.0414, tier: 2, country: 'Switzerland' },
  { name: 'Zermatt', lat: 46.0207, lng: 7.7491, tier: 2, country: 'Switzerland' },
  { name: 'Lugano', lat: 46.0037, lng: 8.9511, tier: 2, country: 'Switzerland' },
  { name: 'St. Moritz', lat: 46.4908, lng: 9.8355, tier: 2, country: 'Switzerland' },
  { name: 'Chur', lat: 46.8508, lng: 9.532, tier: 2, country: 'Switzerland' },
  { name: 'Vaduz', lat: 47.141, lng: 9.5209, tier: 2, country: 'Liechtenstein' },

  // Austria & Slovenia
  { name: 'Vienna', lat: 48.2082, lng: 16.3738, tier: 1, country: 'Austria' },
  { name: 'Salzburg', lat: 47.8095, lng: 13.055, tier: 1, country: 'Austria' },
  { name: 'Innsbruck', lat: 47.2692, lng: 11.4041, tier: 1, country: 'Austria' },
  { name: 'Graz', lat: 47.0707, lng: 15.4395, tier: 1, country: 'Austria' },
  { name: 'Linz', lat: 48.3069, lng: 14.2858, tier: 1, country: 'Austria' },
  { name: 'Klagenfurt', lat: 46.6247, lng: 14.305, tier: 2, country: 'Austria' },
  { name: 'Villach', lat: 46.6111, lng: 13.8558, tier: 2, country: 'Austria' },
  { name: 'Bregenz', lat: 47.5031, lng: 9.7471, tier: 2, country: 'Austria' },
  { name: 'Ljubljana', lat: 46.0569, lng: 14.5058, tier: 1, country: 'Slovenia' },
  { name: 'Bled', lat: 46.3683, lng: 14.1146, tier: 2, country: 'Slovenia' },
  { name: 'Lake Bled', lat: 46.3636, lng: 14.0938, tier: 2, country: 'Slovenia' },
  { name: 'Maribor', lat: 46.5547, lng: 15.6459, tier: 2, country: 'Slovenia' },

  // Italy
  { name: 'Milan', lat: 45.4642, lng: 9.19, tier: 1, country: 'Italy' },
  { name: 'Rome', lat: 41.9028, lng: 12.4964, tier: 1, country: 'Italy' },
  { name: 'Turin', lat: 45.0703, lng: 7.6869, tier: 1, country: 'Italy' },
  { name: 'Venice', lat: 45.4408, lng: 12.3155, tier: 1, country: 'Italy' },
  { name: 'Verona', lat: 45.4384, lng: 10.9916, tier: 1, country: 'Italy' },
  { name: 'Bologna', lat: 44.4949, lng: 11.3426, tier: 1, country: 'Italy' },
  { name: 'Florence', lat: 43.7696, lng: 11.2558, tier: 1, country: 'Italy' },
  { name: 'Naples', lat: 40.8518, lng: 14.2681, tier: 1, country: 'Italy' },
  { name: 'Genoa', lat: 44.4056, lng: 8.9463, tier: 1, country: 'Italy' },
  { name: 'Bolzano', lat: 46.4983, lng: 11.3548, tier: 2, country: 'Italy' },
  { name: 'Trento', lat: 46.0748, lng: 11.1217, tier: 2, country: 'Italy' },
  { name: 'Stelvio Pass', lat: 46.5286, lng: 10.453, tier: 2, country: 'Italy' },
  { name: 'Bergamo', lat: 45.6983, lng: 9.6773, tier: 2, country: 'Italy' },
  { name: 'Brescia', lat: 45.5416, lng: 10.2118, tier: 2, country: 'Italy' },
  { name: 'Como', lat: 45.8081, lng: 9.0852, tier: 2, country: 'Italy' },
  { name: "Cortina d'Ampezzo", lat: 46.5405, lng: 12.1357, tier: 2, country: 'Italy' },
  { name: 'Trieste', lat: 45.6495, lng: 13.7768, tier: 2, country: 'Italy' },
  { name: 'Padua', lat: 45.4064, lng: 11.8768, tier: 2, country: 'Italy' },
  { name: 'Udine', lat: 46.0711, lng: 13.2346, tier: 2, country: 'Italy' },
  { name: 'Pisa', lat: 43.7228, lng: 10.4017, tier: 2, country: 'Italy' },

  // France
  { name: 'Paris', lat: 48.8566, lng: 2.3522, tier: 1, country: 'France' },
  { name: 'Lyon', lat: 45.764, lng: 4.8357, tier: 1, country: 'France' },
  { name: 'Marseille', lat: 43.2965, lng: 5.3698, tier: 1, country: 'France' },
  { name: 'Nice', lat: 43.7102, lng: 7.262, tier: 1, country: 'France' },
  { name: 'Toulouse', lat: 43.6047, lng: 1.4442, tier: 1, country: 'France' },
  { name: 'Bordeaux', lat: 44.8378, lng: -0.5792, tier: 1, country: 'France' },
  { name: 'Lille', lat: 50.6292, lng: 3.0573, tier: 1, country: 'France' },
  { name: 'Strasbourg', lat: 48.5734, lng: 7.7521, tier: 1, country: 'France' },
  { name: 'Grenoble', lat: 45.1885, lng: 5.7245, tier: 2, country: 'France' },
  { name: 'Chamonix', lat: 45.9237, lng: 6.8694, tier: 2, country: 'France' },
  { name: 'Les Deux Alpes', lat: 45.0169, lng: 6.1225, tier: 2, country: 'France' },
  { name: 'Annecy', lat: 45.8992, lng: 6.1294, tier: 2, country: 'France' },
  { name: 'Dijon', lat: 47.322, lng: 5.0415, tier: 2, country: 'France' },
  { name: 'Metz', lat: 49.1193, lng: 6.1757, tier: 2, country: 'France' },
  { name: 'Reims', lat: 49.2583, lng: 4.0317, tier: 2, country: 'France' },
  { name: 'Montpellier', lat: 43.6108, lng: 3.8767, tier: 2, country: 'France' },
  { name: 'Monaco', lat: 43.7384, lng: 7.4246, tier: 2, country: 'Monaco' },

  // Spain & Portugal
  { name: 'Madrid', lat: 40.4168, lng: -3.7038, tier: 1, country: 'Spain' },
  { name: 'Barcelona', lat: 41.3874, lng: 2.1686, tier: 1, country: 'Spain' },
  { name: 'Valencia', lat: 39.4699, lng: -0.3763, tier: 1, country: 'Spain' },
  { name: 'Seville', lat: 37.3891, lng: -5.9845, tier: 1, country: 'Spain' },
  { name: 'Malaga', lat: 36.7213, lng: -4.4214, tier: 1, country: 'Spain' },
  { name: 'Bilbao', lat: 43.263, lng: -2.935, tier: 1, country: 'Spain' },
  { name: 'Zaragoza', lat: 41.6488, lng: -0.8891, tier: 1, country: 'Spain' },
  { name: 'Granada', lat: 37.1773, lng: -3.5986, tier: 2, country: 'Spain' },
  { name: 'Alicante', lat: 38.3452, lng: -0.481, tier: 2, country: 'Spain' },
  { name: 'Palma', lat: 39.5696, lng: 2.6502, tier: 2, country: 'Spain' },
  { name: 'Santa Cruz de Tenerife', lat: 28.4636, lng: -16.2518, tier: 1, country: 'Spain' },
  { name: 'Tenerife', lat: 28.2916, lng: -16.6291, tier: 2, country: 'Spain' },
  { name: 'Las Palmas', lat: 28.1235, lng: -15.4363, tier: 2, country: 'Spain' },
  { name: 'Lisbon', lat: 38.7223, lng: -9.1393, tier: 1, country: 'Portugal' },
  { name: 'Porto', lat: 41.1579, lng: -8.6291, tier: 1, country: 'Portugal' },
  { name: 'Faro', lat: 37.0194, lng: -7.9322, tier: 2, country: 'Portugal' },
  { name: 'Cascais', lat: 38.6979, lng: -9.4215, tier: 2, country: 'Portugal' },
  { name: 'Sintra', lat: 38.8029, lng: -9.3817, tier: 2, country: 'Portugal' },

  // UK, Ireland, Nordics
  { name: 'London', lat: 51.5072, lng: -0.1276, tier: 1, country: 'United Kingdom' },
  { name: 'Manchester', lat: 53.4808, lng: -2.2426, tier: 1, country: 'United Kingdom' },
  { name: 'Edinburgh', lat: 55.9533, lng: -3.1883, tier: 1, country: 'United Kingdom' },
  { name: 'Dublin', lat: 53.3498, lng: -6.2603, tier: 1, country: 'Ireland' },
  { name: 'Copenhagen', lat: 55.6761, lng: 12.5683, tier: 1, country: 'Denmark' },
  { name: 'Stockholm', lat: 59.3293, lng: 18.0686, tier: 1, country: 'Sweden' },
  { name: 'Oslo', lat: 59.9139, lng: 10.7522, tier: 1, country: 'Norway' },
  { name: 'Helsinki', lat: 60.1699, lng: 24.9384, tier: 1, country: 'Finland' },
  { name: 'Reykjavik', lat: 64.1466, lng: -21.9426, tier: 1, country: 'Iceland' },

  // Central & Eastern Europe
  { name: 'Prague', lat: 50.0755, lng: 14.4378, tier: 1, country: 'Czechia' },
  { name: 'Budapest', lat: 47.4979, lng: 19.0402, tier: 1, country: 'Hungary' },
  { name: 'Warsaw', lat: 52.2297, lng: 21.0122, tier: 1, country: 'Poland' },
  { name: 'Krakow', lat: 50.0647, lng: 19.945, tier: 1, country: 'Poland' },
  { name: 'Bratislava', lat: 48.1486, lng: 17.1077, tier: 1, country: 'Slovakia' },
  { name: 'Zagreb', lat: 45.815, lng: 15.9819, tier: 1, country: 'Croatia' },
  { name: 'Split', lat: 43.5081, lng: 16.4402, tier: 2, country: 'Croatia' },
  { name: 'Dubrovnik', lat: 42.6507, lng: 18.0944, tier: 2, country: 'Croatia' },
  { name: 'Belgrade', lat: 44.7866, lng: 20.4489, tier: 1, country: 'Serbia' },
  { name: 'Bucharest', lat: 44.4268, lng: 26.1025, tier: 1, country: 'Romania' },
  { name: 'Brasov', lat: 45.6579, lng: 25.6012, tier: 2, country: 'Romania' },
  { name: 'Cluj-Napoca', lat: 46.7712, lng: 23.6236, tier: 2, country: 'Romania' },
  { name: 'Sofia', lat: 42.6977, lng: 23.3219, tier: 1, country: 'Bulgaria' },
  { name: 'Athens', lat: 37.9838, lng: 23.7275, tier: 1, country: 'Greece' },
  { name: 'Istanbul', lat: 41.0082, lng: 28.9784, tier: 1, country: 'Turkey' },

  // Global major hubs
  { name: 'New York', lat: 40.7128, lng: -74.006, tier: 1, country: 'United States' },
  { name: 'Los Angeles', lat: 34.0522, lng: -118.2437, tier: 1, country: 'United States' },
  { name: 'San Francisco', lat: 37.7749, lng: -122.4194, tier: 1, country: 'United States' },
  { name: 'Chicago', lat: 41.8781, lng: -87.6298, tier: 1, country: 'United States' },
  { name: 'Miami', lat: 25.7617, lng: -80.1918, tier: 1, country: 'United States' },
  { name: 'Toronto', lat: 43.6532, lng: -79.3832, tier: 1, country: 'Canada' },
  { name: 'Tokyo', lat: 35.6762, lng: 139.6503, tier: 1, country: 'Japan' },
  { name: 'Osaka', lat: 34.6937, lng: 135.5023, tier: 1, country: 'Japan' },
  { name: 'Seoul', lat: 37.5665, lng: 126.978, tier: 1, country: 'South Korea' },
  { name: 'Bangkok', lat: 13.7563, lng: 100.5018, tier: 1, country: 'Thailand' },
  { name: 'Singapore', lat: 1.3521, lng: 103.8198, tier: 1, country: 'Singapore' },
  { name: 'Dubai', lat: 25.2048, lng: 55.2708, tier: 1, country: 'UAE' },
  { name: 'Sydney', lat: -33.8688, lng: 151.2093, tier: 1, country: 'Australia' },
  { name: 'Melbourne', lat: -37.8136, lng: 144.9631, tier: 1, country: 'Australia' },
  { name: 'Cairo', lat: 30.0444, lng: 31.2357, tier: 1, country: 'Egypt' },
  { name: 'Marrakech', lat: 31.6295, lng: -7.9811, tier: 1, country: 'Morocco' },
  { name: 'Cape Town', lat: -33.9249, lng: 18.4241, tier: 1, country: 'South Africa' },
  { name: 'Rio de Janeiro', lat: -22.9068, lng: -43.1729, tier: 1, country: 'Brazil' },
  { name: 'Mexico City', lat: 19.4326, lng: -99.1332, tier: 1, country: 'Mexico' },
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

const CANARY_NAME_TOKENS = [
  'tenerife',
  'granadilla',
  'las palmas',
  'gran canaria',
  'lanzarote',
  'fuerteventura',
  'la palma',
  'la gomera',
  'el hierro',
  'arona',
  'adeje',
  'puerto de la cruz',
  'san cristobal de la laguna',
  'san cristóbal de la laguna',
  'santa cruz de tenerife',
  'canary islands',
];

function isInCanaryIslands(lat: number, lng: number, cityName?: string): boolean {
  if (lat >= 27.5 && lat <= 29.5 && lng >= -18.5 && lng <= -13.2) return true;
  if (!cityName) return false;
  const lower = cityName.trim().toLowerCase();
  return CANARY_NAME_TOKENS.some((tok) => lower.includes(tok));
}

export function matchCountryForCity(
  cityName: string | undefined,
  lat: number,
  lng: number
): string | undefined {
  ensureStorageLoaded();
  if (isInCanaryIslands(lat, lng, cityName)) return 'Spain';

  if (cityName) {
    const lower = cityName.trim().toLowerCase();
    const byName = MAJOR_CITIES.find((c) => c.name.toLowerCase() === lower);
    if (byName) return byName.country;
  }

  const cached = memoryCountryCache.get(coordCacheKey(lat, lng));
  if (cached) return cached;

  let bestCountry: string | undefined;
  let bestDist = Infinity;
  for (const city of MAJOR_CITIES) {
    const d = distKm({ lat, lng }, city);
    if (d <= 26 && d < bestDist) {
      bestDist = d;
      bestCountry = city.country;
    }
  }
  return bestCountry;
}

export function matchFlagCodeForPoint(
  cityName: string | undefined,
  lat: number,
  lng: number
): string | undefined {
  ensureStorageLoaded();
  if (isInCanaryIslands(lat, lng, cityName)) return 'IC';

  const cachedCode = memoryCountryCodeCache.get(coordCacheKey(lat, lng));
  if (cachedCode) return cachedCode;

  const country = matchCountryForCity(cityName, lat, lng);
  if (!country) return undefined;
  return COUNTRY_NAME_TO_CODE[country.trim().toLowerCase()];
}

function ensureStorageLoaded(): void {
  if (storageLoaded) return;
  storageLoaded = true;
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    const raw = window.sessionStorage.getItem(CITY_CACHE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object') {
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof v === 'string' && v.trim()) {
            memoryCityCache.set(k, v.trim());
          }
        }
      }
    }
    const rawCountries = window.sessionStorage.getItem(COUNTRY_CACHE_STORAGE_KEY);
    if (rawCountries) {
      const parsed = JSON.parse(rawCountries) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object') {
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof v === 'string' && v.trim()) {
            memoryCountryCache.set(k, v.trim());
          }
        }
      }
    }
    const rawCodes = window.sessionStorage.getItem(COUNTRY_CODE_CACHE_STORAGE_KEY);
    if (rawCodes) {
      const parsed = JSON.parse(rawCodes) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object') {
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof v === 'string' && v.trim()) {
            memoryCountryCodeCache.set(k, v.trim().toUpperCase());
          }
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

function saveCachedCountry(key: string, country: string): void {
  ensureStorageLoaded();
  const trimmed = country.trim();
  if (!key || !trimmed) return;
  memoryCountryCache.set(key, trimmed);
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    const out: Record<string, string> = {};
    memoryCountryCache.forEach((v, k) => {
      out[k] = v;
    });
    window.sessionStorage.setItem(COUNTRY_CACHE_STORAGE_KEY, JSON.stringify(out));
  } catch {
    // Ignore storage errors
  }
}

function saveCachedCountryCode(key: string, code: string): void {
  ensureStorageLoaded();
  const upper = code.trim().toUpperCase();
  if (!key || !upper) return;
  memoryCountryCodeCache.set(key, upper);
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    const out: Record<string, string> = {};
    memoryCountryCodeCache.forEach((v, k) => {
      out[k] = v;
    });
    window.sessionStorage.setItem(COUNTRY_CODE_CACHE_STORAGE_KEY, JSON.stringify(out));
  } catch {
    // Ignore storage errors
  }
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
    if (typeof addr?.country === 'string' && addr.country.trim()) {
      saveCachedCountry(key, addr.country.trim());
    }
    if (typeof addr?.country_code === 'string' && addr.country_code.trim()) {
      saveCachedCountryCode(key, addr.country_code.trim());
    }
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
