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

export type RankedQueueDisplay = {
  queueType: "RANKED_SOLO_5x5" | "RANKED_FLEX_SR";
  label: "Solo/Duo" | "Flex";
  tier: RankTier;
  division: RankDivision | null;
  tierLabel: string;
  lp: number;
  wins: number;
  losses: number;
  winRatePct: number;
};

const RANKED_QUEUE_META: Array<{
  queueType: RankedQueueDisplay["queueType"];
  label: RankedQueueDisplay["label"];
}> = [
  { queueType: "RANKED_SOLO_5x5", label: "Solo/Duo" },
  { queueType: "RANKED_FLEX_SR", label: "Flex" },
];

function parseTier(raw: unknown): RankTier | null {
  const upper = String(raw ?? "").trim().toUpperCase() as RankTier;
  return TIER_ORDER.includes(upper) ? upper : null;
}

function parseDivision(raw: unknown): RankDivision | null {
  const upper = String(raw ?? "").trim().toUpperCase() as RankDivision;
  return DIV_ORDER.includes(upper) ? upper : null;
}

/** Extract Solo/Duo and Flex entries from Riot League-V4 response (Solo/Duo first). */
export function parseRankedQueues(raw: unknown): RankedQueueDisplay[] {
  if (!Array.isArray(raw)) return [];
  const byQueue = new Map<string, Record<string, unknown>>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const qt = String(rec.queueType ?? "").trim();
    if (qt) byQueue.set(qt, rec);
  }

  const out: RankedQueueDisplay[] = [];
  for (const { queueType, label } of RANKED_QUEUE_META) {
    const rec = byQueue.get(queueType);
    if (!rec) continue;
    const tier = parseTier(rec.tier);
    if (!tier) continue;
    const division = APEX.includes(tier) ? null : parseDivision(rec.rank);
    const lpRaw = Number(rec.leaguePoints ?? 0);
    const lp = Number.isFinite(lpRaw) ? Math.max(0, Math.round(lpRaw)) : 0;
    const winsRaw = Number(rec.wins ?? 0);
    const lossesRaw = Number(rec.losses ?? 0);
    const wins = Number.isFinite(winsRaw) ? Math.max(0, Math.round(winsRaw)) : 0;
    const losses = Number.isFinite(lossesRaw) ? Math.max(0, Math.round(lossesRaw)) : 0;
    const total = wins + losses;
    out.push({
      queueType,
      label,
      tier,
      division,
      tierLabel: formatRankLabel(tier, division),
      lp,
      wins,
      losses,
      winRatePct: total > 0 ? Math.round((wins / total) * 100) : 0,
    });
  }
  return out;
}
