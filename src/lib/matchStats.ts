export type MatchStatRow = {
  matchId: string;
  champion?: string;
  win?: boolean;
  /** Remakes are excluded from W/L and WR. */
  remake?: boolean;
  kills?: number;
  deaths?: number;
  assists?: number;
  role?: string;
};

export type OverallStats = {
  games: number;
  wins: number;
  losses: number;
  winRate: number;
  avgKills: number;
  avgDeaths: number;
  avgAssists: number;
  kdaRatio: number;
};

export type ChampionStats = {
  champion: string;
  games: number;
  wins: number;
  losses: number;
  winRate: number;
  avgKills: number;
  avgDeaths: number;
  avgAssists: number;
  kdaRatio: number;
};

export type RoleStats = {
  role: string;
  games: number;
  wins: number;
  losses: number;
  winRate: number;
};

export function normalizeRole(raw: string | undefined | null): string {
  const r = (raw ?? "").toUpperCase().trim();
  switch (r) {
    case "TOP":
      return "TOP";
    case "JUNGLE":
      return "JUNGLE";
    case "MIDDLE":
    case "MID":
      return "MID";
    case "BOTTOM":
    case "ADC":
      return "ADC";
    case "UTILITY":
    case "SUPPORT":
      return "SUPPORT";
    case "":
    case "NONE":
    case "INVALID":
    case "UNKNOWN":
      return "UNKNOWN";
    default:
      return r;
  }
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function ratio(kills: number, deaths: number, assists: number): number {
  return (kills + assists) / Math.max(deaths, 1);
}

export function computeOverallStats(matches: MatchStatRow[]): OverallStats | null {
  const usable = matches.filter(
    (m) =>
      !m.remake &&
      m.win != null &&
      m.kills != null &&
      m.deaths != null &&
      m.assists != null,
  );
  if (usable.length === 0) return null;

  let wins = 0;
  let losses = 0;
  let sumK = 0;
  let sumD = 0;
  let sumA = 0;

  for (const m of usable) {
    if (m.win) wins += 1;
    else losses += 1;
    sumK += m.kills ?? 0;
    sumD += m.deaths ?? 0;
    sumA += m.assists ?? 0;
  }

  const games = usable.length;
  return {
    games,
    wins,
    losses,
    winRate: Math.round((wins / games) * 1000) / 10,
    avgKills: round1(sumK / games),
    avgDeaths: round1(sumD / games),
    avgAssists: round1(sumA / games),
    kdaRatio: round1(ratio(sumK, sumD, sumA)),
  };
}

export function computeChampionStats(
  matches: MatchStatRow[],
  limit = 5,
): ChampionStats[] {
  const map = new Map<
    string,
    { games: number; wins: number; kills: number; deaths: number; assists: number }
  >();

  for (const m of matches) {
    const champ = (m.champion ?? "").trim();
    if (!champ || champ === "-" || m.remake || m.win == null) continue;
    const cur = map.get(champ) ?? {
      games: 0,
      wins: 0,
      kills: 0,
      deaths: 0,
      assists: 0,
    };
    cur.games += 1;
    if (m.win) cur.wins += 1;
    cur.kills += m.kills ?? 0;
    cur.deaths += m.deaths ?? 0;
    cur.assists += m.assists ?? 0;
    map.set(champ, cur);
  }

  return [...map.entries()]
    .map(([champion, c]) => ({
      champion,
      games: c.games,
      wins: c.wins,
      losses: c.games - c.wins,
      winRate: Math.round((c.wins / c.games) * 1000) / 10,
      avgKills: round1(c.kills / c.games),
      avgDeaths: round1(c.deaths / c.games),
      avgAssists: round1(c.assists / c.games),
      kdaRatio: round1(ratio(c.kills, c.deaths, c.assists)),
    }))
    .sort((a, b) => b.games - a.games || b.winRate - a.winRate)
    .slice(0, limit);
}

export function computeRoleStats(matches: MatchStatRow[]): RoleStats[] {
  const map = new Map<string, { games: number; wins: number }>();

  for (const m of matches) {
    if (m.remake || m.win == null) continue;
    const role = normalizeRole(m.role);
    if (role === "UNKNOWN") continue;
    const cur = map.get(role) ?? { games: 0, wins: 0 };
    cur.games += 1;
    if (m.win) cur.wins += 1;
    map.set(role, cur);
  }

  return [...map.entries()]
    .map(([role, c]) => ({
      role,
      games: c.games,
      wins: c.wins,
      losses: c.games - c.wins,
      winRate: Math.round((c.wins / c.games) * 1000) / 10,
    }))
    .sort((a, b) => b.games - a.games || b.winRate - a.winRate);
}
