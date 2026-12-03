/**
 * Platform regions (Summoner-V4 / Mastery / League) — Settings / full list.
 * PH2 + TH2 merged into SG2 (SEA) on 2025-01-08/09 — do not list them.
 */
export const PLATFORM_REGIONS = [
  "euw1",
  "eun1",
  "na1",
  "kr",
  "br1",
  "la1",
  "la2",
  "oc1",
  "tr1",
  "ru",
  "jp1",
  "sg2",
  "tw2",
  "vn2",
  "me1",
] as const;

/**
 * Compact region tags used by global search (same set as most trackers).
 * `platform` is the Riot platform id passed to APIs.
 */
export const SEARCH_REGIONS = [
  { label: "EUW", platform: "euw1" },
  { label: "EUNE", platform: "eun1" },
  { label: "NA", platform: "na1" },
  { label: "KR", platform: "kr" },
  { label: "BR", platform: "br1" },
  { label: "JP", platform: "jp1" },
  { label: "RU", platform: "ru" },
  { label: "OCE", platform: "oc1" },
  { label: "SEA", platform: "sg2" },
] as const;

export type SearchRegionPlatform = (typeof SEARCH_REGIONS)[number]["platform"];

export const ROUTINGS = ["europe", "americas", "asia", "sea"] as const;

type RoutingValue = (typeof ROUTINGS)[number];

/** Map platform region → Account/Match routing value. */
export function routingForRegion(region: string): RoutingValue {
  switch (canonicalizePlatformRegion(region)) {
    case "na1":
    case "br1":
    case "la1":
    case "la2":
      return "americas";
    case "kr":
    case "jp1":
      return "asia";
    case "oc1":
    case "sg2":
    case "tw2":
    case "vn2":
      return "sea";
    case "me1":
    case "euw1":
    case "eun1":
    case "tr1":
    case "ru":
    default:
      return "europe";
  }
}

/** Short badge label for a Riot platform id (falls back to uppercased id). */
export function searchRegionLabel(platform: string): string {
  const hit = SEARCH_REGIONS.find(
    (r) => r.platform === canonicalizePlatformRegion(platform),
  );
  return hit?.label ?? platform.toUpperCase();
}

/**
 * Normalize Riot / LCU region strings onto a current platform id.
 * Retired PH2 + TH2 → SG2 (SEA).
 */
export function canonicalizePlatformRegion(raw: string | null | undefined): string {
  if (!raw?.trim()) return "euw1";
  const key = raw.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
  switch (key) {
    case "euw":
    case "euw1":
      return "euw1";
    case "eune":
    case "eun":
    case "eun1":
      return "eun1";
    case "na":
    case "na1":
      return "na1";
    case "kr":
      return "kr";
    case "br":
    case "br1":
      return "br1";
    case "jp":
    case "jp1":
      return "jp1";
    case "ru":
      return "ru";
    case "oce":
    case "oc":
    case "oc1":
      return "oc1";
    case "tr":
    case "tr1":
      return "tr1";
    case "lan":
    case "la1":
      return "la1";
    case "las":
    case "la2":
      return "la2";
    case "me":
    case "me1":
      return "me1";
    // SEA merge (Jan 2025): PH + TH retired into SG2, marketed as SEA.
    case "ph":
    case "ph2":
    case "th":
    case "th2":
    case "sg":
    case "sg2":
    case "sea":
      return "sg2";
    case "tw":
    case "tw2":
      return "tw2";
    case "vn":
    case "vn2":
      return "vn2";
    default:
      return raw.trim().toLowerCase();
  }
}

/**
 * Map LCU `/riotclient/region-locale` values (EUW, euw, euw1, …)
 * onto a Riot platform id, or null if unknown.
 */
export function platformFromLcuRegion(raw: string | null | undefined): string | null {
  if (!raw?.trim()) return null;
  const mapped = canonicalizePlatformRegion(raw);
  return (PLATFORM_REGIONS as readonly string[]).includes(mapped) ? mapped : null;
}

/** Clamp any platform id down to the search-bar shortlist. */
export function normalizeSearchRegion(platform: string): SearchRegionPlatform {
  const canon = canonicalizePlatformRegion(platform);
  const exact = SEARCH_REGIONS.find((r) => r.platform === canon);
  if (exact) return exact.platform;
  switch (canon) {
    case "la1":
    case "la2":
      return "na1";
    case "tr1":
    case "me1":
      return "euw1";
    case "tw2":
    case "vn2":
      return "sg2";
    default:
      return "euw1";
  }
}
