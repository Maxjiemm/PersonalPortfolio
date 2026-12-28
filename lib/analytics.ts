/**
 * Shared route normalization, error path sanitization, and country formatting
 * helpers used by both local Express (server.ts) and Cloudflare Workers (functions/api/[[route]].ts).
 */

export interface NormalizedVisitedRoute {
  path: string;
  section: string;
  label: string;
}

const SLUG_SAFE_RE = /^[a-zA-Z0-9_-]{1,80}$/;
const ISO_COUNTRY_RE = /^[A-Z]{2}$/;
const INVALID_CF_COUNTRIES = new Set(['XX', 'T1']);

/**
 * Normalizes a client-side pathname into a privacy-safe analytics record.
 * Returns null for internal routes (/admin) that must not inflate visitor stats.
 */
export function normalizeVisitedRoute(rawPath: string): NormalizedVisitedRoute | null {
  if (typeof rawPath !== 'string') return null;

  let pathname = rawPath.split('?')[0].split('#')[0].trim();
  if (!pathname.startsWith('/')) {
    pathname = `/${pathname}`;
  }
  pathname = pathname.replace(/\/{2,}/g, '/');
  if (pathname.length > 1 && pathname.endsWith('/')) {
    pathname = pathname.slice(0, -1);
  }

  const lower = pathname.toLowerCase();

  // Exclude studio admin dashboard completely
  if (lower === '/admin' || lower.startsWith('/admin/')) {
    return null;
  }

  if (lower === '/') {
    return { path: '/', section: 'Portfolio', label: 'Portfolio' };
  }
  if (lower === '/about') {
    return { path: '/about', section: 'About', label: 'About' };
  }
  if (lower === '/bookings') {
    return { path: '/bookings', section: 'Bookings', label: 'Bookings' };
  }
  if (lower === '/galleries') {
    return { path: '/galleries', section: 'Client Galleries', label: 'Client Galleries' };
  }
  if (lower === '/apps') {
    return { path: '/apps', section: 'Apps Hub', label: 'Apps Hub' };
  }
  if (lower === '/apps/studio' || lower.startsWith('/apps/studio/') || lower === '/studio' || lower.startsWith('/studio/')) {
    return { path: '/apps/studio', section: 'Slide Studio', label: 'Slide Studio' };
  }
  if (lower === '/apps/route' || lower.startsWith('/apps/route/')) {
    return { path: '/apps/route', section: 'Route Studio', label: 'Route Studio' };
  }
  if (lower.startsWith('/apps/')) {
    const appSlug = pathname.slice(6).split('/')[0] || '';
    if (SLUG_SAFE_RE.test(appSlug)) {
      return { path: `/apps/${appSlug}`, section: 'Personal App', label: `/apps/${appSlug}` };
    }
    return { path: '/apps', section: 'Apps Hub', label: 'Apps Hub' };
  }

  if (lower.startsWith('/g/')) {
    const slug = pathname.slice(3).split('/')[0] || '';
    if (SLUG_SAFE_RE.test(slug)) {
      return { path: `/g/${slug}`, section: 'Proofing Gallery', label: `/g/${slug}` };
    }
    return { path: '/g', section: 'Proofing Gallery', label: 'Proofing Gallery' };
  }

  // Mask private tokens for delivery & shared event links
  if (lower === '/deliver' || lower.startsWith('/deliver/')) {
    return { path: '/deliver', section: 'Final Delivery', label: 'Final Delivery' };
  }
  if (lower === '/share' || lower.startsWith('/share/')) {
    return { path: '/share', section: 'Shared Event', label: 'Shared Event' };
  }

  return { path: '/other', section: 'Other', label: 'Other' };
}

/**
 * Masks private delivery/share tokens in API error paths before persistence.
 */
export function sanitizeErrorPath(rawPath: string): string {
  const clean = String(rawPath || '/api')
    .split('?')[0]
    .split('#')[0]
    .replace(/\/{2,}/g, '/');

  const masked = clean
    .replace(/^\/api\/deliver\/[^/]+/i, '/api/deliver/:token')
    .replace(/^\/deliver\/[^/]+/i, '/deliver/:token')
    .replace(/^\/api\/public\/share\/[^/]+/i, '/api/public/share/:token')
    .replace(/^\/public\/share\/[^/]+/i, '/public/share/:token')
    .replace(/^\/api\/public\/nas\/[^/]+/i, '/api/public/nas/:ref');

  return masked.slice(0, 120) || '/api';
}

/**
 * Normalizes a Cloudflare ISO-3166-1 alpha-2 country code.
 */
export function normalizeCountryCode(
  raw: string | null | undefined,
  isLocalFallback = false
): string {
  const code = String(raw || '').trim().toUpperCase();
  if (ISO_COUNTRY_RE.test(code) && !INVALID_CF_COUNTRIES.has(code)) {
    return code;
  }
  return isLocalFallback ? 'LOCAL' : 'UNKNOWN';
}

/**
 * Resolves a human-readable English country name using built-in Intl.DisplayNames.
 */
let regionNamesCache: Intl.DisplayNames | null | undefined;

export function getCountryName(code: string): string {
  const normalized = String(code || '').trim().toUpperCase();
  if (!normalized || normalized === 'UNKNOWN') return 'Unknown';
  if (normalized === 'LOCAL') return 'Local Preview';

  try {
    if (regionNamesCache === undefined) {
      regionNamesCache =
        typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function'
          ? new Intl.DisplayNames(['en'], { type: 'region' })
          : null;
    }
    return regionNamesCache?.of(normalized) || normalized;
  } catch {
    return normalized;
  }
}
