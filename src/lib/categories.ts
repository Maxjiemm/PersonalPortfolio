const SAVED_CATEGORIES_KEY = 'mwac_portfolio_categories';

/**
 * Splits a comma-separated category string (or array of strings) into clean,
 * case-insensitively deduplicated individual category names.
 */
export function parseCategories(raw: string | string[] | null | undefined): string[] {
  if (!raw) return [];
  const parts = Array.isArray(raw)
    ? raw.flatMap((entry) => String(entry || '').split(','))
    : String(raw).split(',');

  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of parts) {
    const cleaned = part.trim().replace(/\s+/g, ' ').slice(0, 40);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
  }
  return result;
}

/**
 * Joins an array of category names into the canonical comma-separated string stored on portfolio items.
 */
export function formatCategories(categories: string[]): string {
  return parseCategories(categories).join(', ');
}

/**
 * Merges multiple lists of categories into one case-insensitively deduplicated list, preserving first-seen casing.
 */
export function mergeUniqueCategories(...lists: Array<string[] | string | null | undefined>): string[] {
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const list of lists) {
    for (const cat of parseCategories(list)) {
      const key = cat.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(cat);
    }
  }
  return merged;
}

/**
 * Checks whether a portfolio item's category string includes a given category (case-insensitive).
 */
export function hasCategory(rawCategory: string | null | undefined, target: string): boolean {
  const normalizedTarget = target.trim().toLowerCase();
  if (!normalizedTarget) return false;
  return parseCategories(rawCategory).some((cat) => cat.toLowerCase() === normalizedTarget);
}

export function loadSavedCategories(): string[] {
  try {
    const stored = localStorage.getItem(SAVED_CATEGORIES_KEY);
    if (!stored) return [];
    const parsed = JSON.parse(stored);
    return Array.isArray(parsed) ? parseCategories(parsed.map(String)) : [];
  } catch {
    return [];
  }
}

export function saveCategoriesToStorage(categories: string[]): void {
  try {
    localStorage.setItem(SAVED_CATEGORIES_KEY, JSON.stringify(parseCategories(categories)));
  } catch {
    // ignore storage quota errors
  }
}
