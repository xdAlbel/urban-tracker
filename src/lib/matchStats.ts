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

export type MatchTeammateRef = {
  puuid?: string;
  name?: string;
  gameName?: string;
  tagLine?: string;
  profileIconId?: number;
  teamId?: number;
  isMe?: boolean;
  championName?: string;
};

export type MatchPlayedWithRow = MatchStatRow & {
  teamId?: number;
  participants?: MatchTeammateRef[];
};

export type RecentlyPlayedWith = {
  key: string;
  puuid: string;
  gameName: string;
  tagLine: string;
  name: string;
  profileIconId?: number;
  /** Most recent champion they played in shared games. */
  champion?: string;
  games: number;
  wins: number;
  losses: number;
  winRate: number;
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

function teammateKey(p: MatchTeammateRef): string {
  const puuid = (p.puuid ?? "").trim();
  if (puuid) return `p:${puuid}`;
  const game = (p.gameName ?? "").trim().toLowerCase();
  const tag = (p.tagLine ?? "").trim().toLowerCase();
  if (game && tag) return `id:${game}#${tag}`;
  const name = (p.name ?? "").trim().toLowerCase();
  return name ? `n:${name}` : "";
}

/**
 * Allies from loaded matches, sorted by shared games (then WR).
 * Remakes still count as "played with" but are excluded from W/L.
 */
export function computeRecentlyPlayedWith(
  matches: MatchPlayedWithRow[],
  limit = 10,
): RecentlyPlayedWith[] {
  type Agg = {
    puuid: string;
    gameName: string;
    tagLine: string;
    name: string;
    profileIconId?: number;
    champion?: string;
    games: number;
    wins: number;
    losses: number;
    lastAt: number;
  };
  const map = new Map<string, Agg>();

  matches.forEach((m, index) => {
    const myTeam = m.teamId;
    if (myTeam == null || !m.participants?.length) return;
    // Newer matches are earlier in the list; use reverse index as recency.
    const recency = matches.length - index;

    for (const p of m.participants) {
      if (p.isMe || p.teamId !== myTeam) continue;
      const key = teammateKey(p);
      if (!key) continue;

      const gameName = (p.gameName ?? "").trim();
      const tagLine = (p.tagLine ?? "").trim();
      const name =
        gameName && tagLine
          ? `${gameName}#${tagLine}`
          : (p.name ?? "").trim() || "Unknown";

      const cur = map.get(key) ?? {
        puuid: (p.puuid ?? "").trim(),
        gameName,
        tagLine,
        name,
        profileIconId: p.profileIconId,
        champion: p.championName,
        games: 0,
        wins: 0,
        losses: 0,
        lastAt: 0,
      };

      cur.games += 1;
      if (!m.remake && m.win === true) cur.wins += 1;
      else if (!m.remake && m.win === false) cur.losses += 1;
      if (recency >= cur.lastAt) {
        cur.lastAt = recency;
        if (p.championName) cur.champion = p.championName;
        if (p.profileIconId) cur.profileIconId = p.profileIconId;
        if (gameName) cur.gameName = gameName;
        if (tagLine) cur.tagLine = tagLine;
        cur.name = name;
        if (p.puuid) cur.puuid = p.puuid.trim();
      }
      map.set(key, cur);
    }
  });

  return [...map.entries()]
    .map(([key, c]) => {
      const decided = c.wins + c.losses;
      return {
        key,
        puuid: c.puuid,
        gameName: c.gameName,
        tagLine: c.tagLine,
        name: c.name,
        profileIconId: c.profileIconId,
        champion: c.champion,
        games: c.games,
        wins: c.wins,
        losses: c.losses,
        winRate:
          decided > 0 ? Math.round((c.wins / decided) * 1000) / 10 : 0,
      };
    })
    .filter((p) => p.games >= 2)
    .sort(
      (a, b) =>
        b.games - a.games ||
        b.winRate - a.winRate ||
        a.name.localeCompare(b.name),
    )
    .slice(0, limit);
}
