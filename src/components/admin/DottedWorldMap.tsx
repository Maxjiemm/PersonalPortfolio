import { useMemo } from 'react';
import type { SiteAnalyticsCountryItem } from '../../types';

interface DottedWorldMapProps {
  countries: SiteAnalyticsCountryItem[];
  hoveredCode: string | null;
  onHoverCountry: (code: string | null) => void;
  isDark: boolean;
}

/**
 * Compact 60×26 world continent silhouette bitmap ('#' = land dot, '.' = ocean).
 * Zero external map dependencies or GeoJSON payloads.
 */
const WORLD_ROWS: readonly string[] = [
  '...........########.................###.....................',
  '......################..........##########.###..............',
  '.....##################.......#####################.........',
  '....####################.....#########################......',
  '.....###################....###########################.....',
  '......#################....#############################....',
  '.......###############.....#############################....',
  '........#############......##############################...',
  '.........###########.......############################.....',
  '..........######..##........##########################......',
  '...........####.............#########################.......',
  '.............###.............#######################........',
  '..............##.#............#####################.........',
  '...............#####..........########.######.###...........',
  '................######........########..####...#............',
  '................########......#######...##....###...........',
  '.................#######.......######..........#.#..........',
  '.................######........#####..............###.......',
  '..................#####........#####.............#####......',
  '..................####..........####............#######.....',
  '...................###...........###............#######.....',
  '...................##...........................######......',
  '...................##............................####..#....',
  '...................#...................................#....',
];

/**
 * Approximate dot-grid coordinates [col, row] for ISO-2 country codes
 * matched to WORLD_ROWS above (0 <= col < 60, 0 <= row < 24).
 */
const COUNTRY_COORDS: Record<string, [number, number]> = {
  // Western & Northern Europe
  NL: [29, 5],
  BE: [29, 6],
  LU: [29, 6],
  DE: [30, 5],
  FR: [28, 7],
  GB: [27, 5],
  IE: [26, 5],
  ES: [27, 8],
  PT: [26, 8],
  IT: [30, 8],
  CH: [29, 7],
  AT: [31, 6],
  DK: [30, 4],
  NO: [30, 2],
  SE: [31, 2],
  FI: [33, 2],
  IS: [24, 2],
  PL: [32, 5],
  CZ: [31, 5],
  SK: [32, 6],
  HU: [32, 6],
  RO: [33, 7],
  BG: [33, 7],
  GR: [33, 8],
  HR: [31, 7],
  SI: [31, 7],
  RS: [32, 7],
  UA: [34, 6],
  EE: [33, 3],
  LV: [33, 4],
  LT: [33, 4],
  BY: [33, 5],
  RU: [42, 3],
  TR: [35, 8],
  // North America
  CA: [12, 3],
  US: [12, 7],
  MX: [11, 10],
  // Central & South America
  GT: [12, 12],
  CR: [13, 13],
  PA: [14, 13],
  CO: [16, 14],
  VE: [17, 14],
  PE: [16, 16],
  BR: [20, 17],
  CL: [17, 21],
  AR: [18, 21],
  UY: [19, 20],
  // Africa & Middle East
  MA: [27, 9],
  DZ: [29, 10],
  TN: [30, 9],
  EG: [33, 10],
  NG: [30, 13],
  KE: [35, 14],
  ZA: [32, 20],
  SA: [37, 11],
  AE: [39, 11],
  IL: [34, 9],
  // Asia & Oceania
  IN: [43, 11],
  PK: [41, 10],
  CN: [48, 8],
  JP: [54, 7],
  KR: [52, 8],
  TW: [51, 10],
  TH: [47, 12],
  VN: [48, 12],
  MY: [47, 14],
  SG: [47, 15],
  ID: [49, 15],
  PH: [51, 13],
  AU: [51, 19],
  NZ: [55, 22],
};

function interpolateColor(ratio: number, isDark: boolean): string {
  const t = Math.max(0, Math.min(1, ratio));
  if (isDark) {
    // Muted slate-indigo ramp matching Darkroom Obsidian
    const r = Math.round(92 + (148 - 92) * t);
    const g = Math.round(108 + (168 - 108) * t);
    const b = Math.round(156 + (248 - 156) * t);
    return `rgb(${r}, ${g}, ${b})`;
  }
  // Restrained slate-indigo ramp for Warm Alabaster
  const r = Math.round(122 + (46 - 122) * t);
  const g = Math.round(136 + (74 - 136) * t);
  const b = Math.round(176 + (168 - 176) * t);
  return `rgb(${r}, ${g}, ${b})`;
}

export function DottedWorldMap({
  countries,
  hoveredCode,
  onHoverCountry,
  isDark,
}: DottedWorldMapProps) {
  const activeCountryByCoord = useMemo(() => {
    const map = new Map<string, { item: SiteAnalyticsCountryItem; ratio: number }>();
    const realCountries = countries.filter(
      (c) => c.code !== 'LOCAL' && c.code !== 'UNKNOWN' && c.visits > 0
    );
    const maxVisits = realCountries.reduce((acc, c) => Math.max(acc, c.visits), 0) || 1;

    for (const item of realCountries) {
      const coord = COUNTRY_COORDS[item.code];
      if (!coord) continue;
      const key = `${coord[0]},${coord[1]}`;
      const existing = map.get(key);
      if (!existing || item.visits > existing.item.visits) {
        map.set(key, {
          item,
          ratio: Math.pow(item.visits / maxVisits, 0.7),
        });
      }
    }
    return map;
  }, [countries]);

  const dots = useMemo(() => {
    const result: Array<{ x: number; y: number; col: number; row: number; key: string }> = [];
    const spacing = 10;
    for (let row = 0; row < WORLD_ROWS.length; row++) {
      const line = WORLD_ROWS[row];
      for (let col = 0; col < line.length; col++) {
        if (line[col] === '#') {
          result.push({
            col,
            row,
            x: col * spacing + 10,
            y: row * spacing + 10,
            key: `${col},${row}`,
          });
        }
      }
    }
    return result;
  }, []);

  const baseDotColor = isDark ? 'rgba(154, 149, 140, 0.34)' : 'rgba(110, 104, 95, 0.28)';

  return (
    <div className="w-full">
      <div className="relative w-full overflow-hidden">
        <svg
          viewBox="0 0 610 250"
          role="img"
          aria-label="World map showing visits by country"
          className="h-auto w-full select-none"
        >
          {dots.map((dot) => {
            const active = activeCountryByCoord.get(dot.key);
            const isHovered = Boolean(active && hoveredCode === active.item.code);
            if (!active) {
              return (
                <circle
                  key={dot.key}
                  cx={dot.x}
                  cy={dot.y}
                  r={2.15}
                  fill={baseDotColor}
                />
              );
            }

            const fill = interpolateColor(active.ratio, isDark);
            return (
              <g
                key={dot.key}
                className="cursor-pointer"
                onMouseEnter={() => onHoverCountry(active.item.code)}
                onMouseLeave={() => onHoverCountry(null)}
              >
                <title>
                  {active.item.name}: {active.item.visits} {active.item.visits === 1 ? 'visit' : 'visits'}
                </title>
                <circle
                  cx={dot.x}
                  cy={dot.y}
                  r={isHovered ? 8.5 : 6.2}
                  fill={fill}
                  opacity={isHovered ? 0.3 : 0.2}
                  style={{ transition: 'r 160ms ease, opacity 160ms ease' }}
                />
                <circle
                  cx={dot.x}
                  cy={dot.y}
                  r={isHovered ? 4 : 3.2}
                  fill={fill}
                  style={{ transition: 'r 160ms ease' }}
                />
              </g>
            );
          })}
        </svg>
      </div>

      {/* Fewer — More Intensity Legend */}
      <div className="mt-4 flex items-center gap-2 text-xs text-[#6E685F] dark:text-[#9A958C]">
        <span>Fewer</span>
        <span
          aria-hidden="true"
          className="h-1.5 w-14 rounded-full"
          style={{
            background: isDark
              ? 'linear-gradient(90deg, rgba(154,149,140,0.35) 0%, rgb(148,168,248) 100%)'
              : 'linear-gradient(90deg, rgba(110,104,95,0.28) 0%, rgb(46,74,168) 100%)',
          }}
        />
        <span>More</span>
      </div>
    </div>
  );
}
