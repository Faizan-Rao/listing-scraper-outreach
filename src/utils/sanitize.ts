/** Trim whitespace, collapse internal newlines/multiple spaces, drop empties to null. */
export function cleanField(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const str = String(value)
    .replace(/\r?\n/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return str.length > 0 ? str : null;
}

/**
 * Normalize a website URL:
 * - trims/cleans whitespace
 * - ensures a scheme is present (defaults to https://)
 * - strips tracking query params (utm_*, gclid, fbclid, etc.)
 * - drops trailing slashes for consistency
 * Returns null if the input doesn't look like a usable URL.
 */
export function normalizeWebsite(value: unknown): string | null {
  const cleaned = cleanField(value);
  if (!cleaned) return null;

  let candidate = cleaned;
  if (!/^https?:\/\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  }

  try {
    const url = new URL(candidate);

    const trackingParamPrefixes = ["utm_", "gclid", "fbclid", "mc_", "ref"];
    const paramsToDelete: string[] = [];
    url.searchParams.forEach((_v, key) => {
      if (trackingParamPrefixes.some((p) => key.toLowerCase().startsWith(p))) {
        paramsToDelete.push(key);
      }
    });
    paramsToDelete.forEach((key) => url.searchParams.delete(key));

    url.hash = "";
    let normalized = url.toString();
    normalized = normalized.replace(/\/$/, "");
    return normalized;
  } catch {
    return null;
  }
}

/** Build a stable dedupe key from the best available unique-ish identifier. */
export function buildDedupeKey(opts: {
  website?: string | null;
  mapsUrl?: string | null;
  name?: string | null;
  address?: string | null;
}): string {
  const { website, mapsUrl, name, address } = opts;
  if (website) return `website:${website.toLowerCase()}`;
  if (mapsUrl) return `maps:${mapsUrl.toLowerCase()}`;
  const fallback = `${name ?? ""}|${address ?? ""}`.toLowerCase().trim();
  return `fallback:${fallback}`;
}

/** Patterns that indicate a matched "email" is junk/noise rather than a real contact address. */
const JUNK_EMAIL_PATTERNS = [
  /^no-?reply@/i,
  /^do-?not-?reply@/i,
  /^sentry@/i,
  /^postmaster@/i,
  /^mailer-?daemon@/i,
  /^webmaster@/i,
  /^abuse@/i,
  /@example\.(com|org|net)$/i,
  /@sentry\.io$/i,
  /@wixpress\.com$/i,
  /\.(png|jpg|jpeg|gif|svg|webp)$/i,
];

const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

/** Extract candidate emails from raw page text/HTML, filtering out obvious junk. */
export function extractEmails(text: string): string[] {
  const matches = text.match(EMAIL_REGEX) || [];
  const unique = Array.from(new Set(matches.map((m) => m.toLowerCase())));
  return unique.filter((email) => !JUNK_EMAIL_PATTERNS.some((p) => p.test(email)));
}

/** Simple deterministic-but-randomized delay helper for anti-bot pacing. */
export function randomDelayMs(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Rotate through a small pool of realistic desktop user agents. */
const USER_AGENTS = [
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15",
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
];

export function randomUserAgent(): string {
  return USER_AGENTS[Math.floor(Math.random() * USER_AGENTS.length)];
}

export interface RawRow {
  [key: string]: string;
}

// Map of "known" CSV header variants -> our typed column. Matching is
// case-insensitive and tolerant of minor naming differences so the same
// importer works across slightly different scraper exports.
export const HEADER_ALIASES: Record<string, string[]> = {
  name: ["name", "company", "company name", "business name", "title"],
  category: ["category", "type", "business type", "industry"],
  address: ["address", "location", "full address"],
  phone: ["phone", "phone number", "contact", "telephone"],
  website: ["website", "url", "site", "web", "domain"],
  rating: ["rating", "stars", "score"],
  reviewCount: ["reviewcount", "review count", "reviews", "number of reviews"],
  mapsUrl: ["mapsurl", "maps url", "google maps url", "map link", "gmaps"],
};

export function normalizeHeader(h: string): string {
  return h.trim().toLowerCase().replace(/[\s_]+/g, " ");
}

export function resolveKnownColumns(row: RawRow): {
  known: Record<string, string | undefined>;
  matchedHeaders: Set<string>;
} {
  const known: Record<string, string | undefined> = {};
  const matchedHeaders = new Set<string>();

  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    const normalizedAliases = aliases.map(normalizeHeader);
    const matchKey = Object.keys(row).find((key) =>
      normalizedAliases.includes(normalizeHeader(key))
    );
    if (matchKey) {
      known[field] = row[matchKey];
      matchedHeaders.add(matchKey);
    }
  }

  return { known, matchedHeaders };
}
