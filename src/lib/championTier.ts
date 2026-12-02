import type { MatchSummary } from "../components/MatchHistoryPanel";

export type ChampTier = "S" | "A" | "B" | "C" | "D" | "F";

export const CHAMP_TIERS: ChampTier[] = ["S", "A", "B", "C", "D", "F"];

export type ChampionAgg = {
  champion: string;
  games: number;
  wins: number;
  losses: number;
  winRate: number;
  totalKills: number;
  totalDeaths: number;
  totalAssists: number;
  avgKills: number;
  avgDeaths: number;
  avgAssists: number;
  avgKda: number;
  avgCs: number;
  totalDamage: number;
  avgDamage: number;
  totalGold: number;
  avgGold: number;
  doubleKills: number;
  tripleKills: number;
  quadraKills: number;
  pentaKills: number;
  score: number;
  tier: ChampTier;
};

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round0(n: number): number {
  return Math.round(n);
}

/** Composite performance score in 0..1 for S–F banding. */
function performanceScore(agg: Omit<ChampionAgg, "score" | "tier">): number {
  const wr = agg.winRate / 100;
  const kdaNorm = Math.min(agg.avgKda / 5, 1);
  const gamesNorm = Math.min(agg.games / 4, 1);
  return wr * 0.55 + kdaNorm * 0.3 + gamesNorm * 0.15;
}

function tierFromScore(score: number): ChampTier {
  if (score >= 0.72) return "S";
  if (score >= 0.6) return "A";
  if (score >= 0.48) return "B";
  if (score >= 0.36) return "C";
  if (score >= 0.24) return "D";
  return "F";
}

export function aggregateChampions(matches: MatchSummary[]): ChampionAgg[] {
  type Acc = {
    champion: string;
    games: number;
    wins: number;
    losses: number;
    totalKills: number;
    totalDeaths: number;
    totalAssists: number;
    totalCs: number;
    totalDamage: number;
    totalGold: number;
    doubleKills: number;
    tripleKills: number;
    quadraKills: number;
    pentaKills: number;
  };

  const map = new Map<string, Acc>();

  for (const m of matches) {
    const name = (m.champion ?? "").trim();
    if (!name || name === "—") continue;
    if (m.win == null || m.kills == null || m.deaths == null || m.assists == null) {
      continue;
    }
    let acc = map.get(name);
    if (!acc) {
      acc = {
        champion: name,
        games: 0,
        wins: 0,
        losses: 0,
        totalKills: 0,
        totalDeaths: 0,
        totalAssists: 0,
        totalCs: 0,
        totalDamage: 0,
        totalGold: 0,
        doubleKills: 0,
        tripleKills: 0,
        quadraKills: 0,
        pentaKills: 0,
      };
      map.set(name, acc);
    }
    acc.games += 1;
    if (m.win) acc.wins += 1;
    else acc.losses += 1;
    acc.totalKills += m.kills;
    acc.totalDeaths += m.deaths;
    acc.totalAssists += m.assists;
    acc.totalCs += m.cs ?? 0;
    acc.totalDamage += m.damageDealt ?? 0;
    acc.totalGold += m.goldEarned ?? 0;
    acc.doubleKills += m.doubleKills ?? 0;
    acc.tripleKills += m.tripleKills ?? 0;
    acc.quadraKills += m.quadraKills ?? 0;
    acc.pentaKills += m.pentaKills ?? 0;
  }

  const rows: ChampionAgg[] = [];
  for (const acc of map.values()) {
    const g = acc.games;
    const avgKills = acc.totalKills / g;
    const avgDeaths = acc.totalDeaths / g;
    const avgAssists = acc.totalAssists / g;
    const avgKda =
      (acc.totalKills + acc.totalAssists) / Math.max(acc.totalDeaths, 1);
    const base = {
      champion: acc.champion,
      games: g,
      wins: acc.wins,
      losses: acc.losses,
      winRate: round1((acc.wins / g) * 100),
      totalKills: acc.totalKills,
      totalDeaths: acc.totalDeaths,
      totalAssists: acc.totalAssists,
      avgKills: round1(avgKills),
      avgDeaths: round1(avgDeaths),
      avgAssists: round1(avgAssists),
      avgKda: round1(avgKda),
      avgCs: round0(acc.totalCs / g),
      totalDamage: acc.totalDamage,
      avgDamage: round0(acc.totalDamage / g),
      totalGold: acc.totalGold,
      avgGold: round0(acc.totalGold / g),
      doubleKills: acc.doubleKills,
      tripleKills: acc.tripleKills,
      quadraKills: acc.quadraKills,
      pentaKills: acc.pentaKills,
    };
    const score = performanceScore(base);
    rows.push({ ...base, score, tier: tierFromScore(score) });
  }

  rows.sort((a, b) => b.score - a.score || b.games - a.games);
  return rows;
}

export function groupByTier(
  rows: ChampionAgg[],
): Record<ChampTier, ChampionAgg[]> {
  const out: Record<ChampTier, ChampionAgg[]> = {
    S: [],
    A: [],
    B: [],
    C: [],
    D: [],
    F: [],
  };
  for (const row of rows) out[row.tier].push(row);
  return out;
}

export function formatCompact(n: number): string {
  if (!Number.isFinite(n)) return "—";
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (Math.abs(n) >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(Math.round(n));
}
