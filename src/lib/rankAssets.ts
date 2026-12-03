import type { RankDivision, RankTier, UrbanBadgeRank } from "./urbanApi";

const CREST_CDN =
  "https://raw.communitydragon.org/latest/plugins/rcp-fe-lol-static-assets/global/default/images/ranked-mini-crests";

const TIER_ORDER: RankTier[] = [
  "IRON",
  "BRONZE",
  "SILVER",
  "GOLD",
  "PLATINUM",
  "EMERALD",
  "DIAMOND",
  "MASTER",
  "GRANDMASTER",
  "CHALLENGER",
];

const DIV_ORDER: RankDivision[] = ["IV", "III", "II", "I"];

const APEX: RankTier[] = ["MASTER", "GRANDMASTER", "CHALLENGER"];

export function rankCrestUrl(tier: RankTier | string | undefined): string {
  const t = String(tier ?? "IRON").toLowerCase();
  // Emerald ships SVG-only on Community Dragon (no emerald.png).
  const ext = t === "emerald" ? "svg" : "png";
  return `${CREST_CDN}/${t}.${ext}`;
}

function formatRankLabel(
  tier: RankTier,
  division: RankDivision | null,
): string {
  const name = tier.charAt(0) + tier.slice(1).toLowerCase();
  if (APEX.includes(tier) || !division) return name;
  return `${name} ${division}`;
}

export function formatBadgeRank(rank: UrbanBadgeRank): string {
  return formatRankLabel(rank.tier, rank.division);
}

/** LP bar fill 0–100; Master+ clamps display at 100 for the bar. */
export function rankLpPercent(rank: UrbanBadgeRank): number {
  return Math.min(100, Math.max(0, rank.lp));
}

export function isApexTier(tier: RankTier): boolean {
  return APEX.includes(tier);
}

/** Higher rank → larger number (for sorting). */
export function rankSortValue(rank: UrbanBadgeRank): number {
  const tierIdx = TIER_ORDER.indexOf(rank.tier);
  const t = tierIdx >= 0 ? tierIdx : 0;
  if (APEX.includes(rank.tier)) {
    return t * 1000 + Math.min(rank.lp, 999);
  }
  const divIdx = rank.division ? DIV_ORDER.indexOf(rank.division) : 0;
  const d = divIdx >= 0 ? divIdx : 0;
  return t * 1000 + d * 100 + Math.min(rank.lp, 99);
}

/** Descending: highest rank first. */
export function compareRanksDesc(a: UrbanBadgeRank, b: UrbanBadgeRank): number {
  return rankSortValue(b) - rankSortValue(a);
}
