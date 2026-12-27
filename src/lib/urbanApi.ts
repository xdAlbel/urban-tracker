export type BadgePolarity = "positive" | "negative";

export type RankTier =
  | "IRON"
  | "BRONZE"
  | "SILVER"
  | "GOLD"
  | "PLATINUM"
  | "EMERALD"
  | "DIAMOND"
  | "MASTER"
  | "GRANDMASTER"
  | "CHALLENGER";

export type RankDivision = "IV" | "III" | "II" | "I";

export type UrbanBadgeRank = {
  badgeKey: string;
  tier: RankTier;
  division: RankDivision | null;
  lp: number;
  updatedAt?: string;
};

export type UrbanBadge = {
  key: string;
  title: string;
  description: string;
  iconUrl: string;
  polarity?: BadgePolarity;
  eligibleRoles?: string[] | null;
  earnedAt?: string;
  createdAt?: string;
  matchId?: string;
};

export type UrbanBadgeAward = UrbanBadge & {
  matchId: string;
  polarity: BadgePolarity;
  earnedAt?: string;
};

export type UrbanAccount = {
  puuid: string;
  gameName: string;
  tagLine: string;
  region: string;
  updatedAt?: string;
  createdAt?: string;
};

export type UrbanAccountResponse = {
  account: UrbanAccount;
  badges: UrbanBadgeAward[];
  badgeRanks?: UrbanBadgeRank[];
};

function normalizeBase(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, "");
}

async function parseError(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string };
    if (body?.error) return body.error;
  } catch {
    /* ignore */
  }
  return `Urban API ${res.status}`;
}

const URBAN_CLIENT_ID = "desktop";

function clientHeaders(
  apiKey?: string,
  json = false,
): Record<string, string> {
  const headers: Record<string, string> = {
    "x-urban-client": URBAN_CLIENT_ID,
  };
  if (json) headers["Content-Type"] = "application/json";
  const key = (apiKey || "").trim();
  if (key) headers["x-api-key"] = key;
  return headers;
}

export async function urbanGetAccount(
  baseUrl: string,
  puuid: string,
): Promise<UrbanAccountResponse> {
  const res = await fetch(
    `${normalizeBase(baseUrl)}/accounts/${encodeURIComponent(puuid)}`,
    { headers: clientHeaders() },
  );
  if (!res.ok) throw new Error(await parseError(res));
  return (await res.json()) as UrbanAccountResponse;
}

/** Load account + badges from Urban by Riot ID (no Riot API call). */
export async function urbanLookupAccount(
  baseUrl: string,
  gameName: string,
  tagLine: string,
): Promise<UrbanAccountResponse> {
  const qs = new URLSearchParams({
    gameName: gameName.trim(),
    tagLine: tagLine.trim(),
  });
  const res = await fetch(
    `${normalizeBase(baseUrl)}/accounts/lookup?${qs.toString()}`,
    { headers: clientHeaders() },
  );
  if (!res.ok) throw new Error(await parseError(res));
  return (await res.json()) as UrbanAccountResponse;
}

export async function urbanUpsertAccount(
  baseUrl: string,
  apiKey: string | undefined,
  puuid: string,
  body: { gameName: string; tagLine: string; region: string },
): Promise<UrbanAccount> {
  const res = await fetch(
    `${normalizeBase(baseUrl)}/accounts/${encodeURIComponent(puuid)}`,
    {
      method: "PUT",
      headers: clientHeaders(apiKey, true),
      body: JSON.stringify(body),
    },
  );
  if (!res.ok) throw new Error(await parseError(res));
  const data = (await res.json()) as { account: UrbanAccount };
  return data.account;
}

export async function urbanListBadges(
  baseUrl: string,
): Promise<UrbanBadge[]> {
  const res = await fetch(`${normalizeBase(baseUrl)}/badges`, {
    headers: clientHeaders(),
  });
  if (!res.ok) throw new Error(await parseError(res));
  const data = (await res.json()) as { badges: UrbanBadge[] };
  return data.badges ?? [];
}

export async function urbanSeedBadges(
  baseUrl: string,
  apiKey: string,
): Promise<void> {
  const res = await fetch(`${normalizeBase(baseUrl)}/badges/seed`, {
    method: "POST",
    headers: { "x-api-key": apiKey },
  });
  if (!res.ok) throw new Error(await parseError(res));
}

export async function urbanClearAllAwards(
  baseUrl: string,
  apiKey: string,
): Promise<{
  deletedMatchBadges: number;
  deletedLegacyAccountBadges?: number;
  deletedBadgeRanks?: number;
  remainingMatchBadges?: number;
  remainingBadgeRanks?: number;
}> {
  const res = await fetch(`${normalizeBase(baseUrl)}/badges/awards`, {
    method: "DELETE",
    headers: { "x-api-key": apiKey },
  });
  if (!res.ok) throw new Error(await parseError(res));
  return (await res.json()) as {
    deletedMatchBadges: number;
    deletedLegacyAccountBadges?: number;
    deletedBadgeRanks?: number;
    remainingMatchBadges?: number;
    remainingBadgeRanks?: number;
  };
}

export async function urbanGetMatchBadges(
  baseUrl: string,
  puuid: string,
  matchId: string,
): Promise<{ processed: boolean; badges: UrbanBadgeAward[] }> {
  const res = await fetch(
    `${normalizeBase(baseUrl)}/accounts/${encodeURIComponent(puuid)}/matches/${encodeURIComponent(matchId)}/badges`,
    { headers: clientHeaders() },
  );
  if (!res.ok) throw new Error(await parseError(res));
  const data = (await res.json()) as {
    processed?: boolean;
    badges: UrbanBadgeAward[];
  };
  return {
    processed: Boolean(data.processed),
    badges: data.badges ?? [],
  };
}

export async function urbanPostMatchBadges(
  baseUrl: string,
  apiKey: string | undefined,
  puuid: string,
  matchId: string,
  badges: string[],
  opts?: {
    teamPosition?: string;
    queueId?: number;
    playedAt?: number;
    gameName?: string;
    tagLine?: string;
    region?: string;
  },
): Promise<{ newlyProcessed: boolean; badges: UrbanBadgeAward[] }> {
  const res = await fetch(
    `${normalizeBase(baseUrl)}/accounts/${encodeURIComponent(puuid)}/matches/${encodeURIComponent(matchId)}/badges`,
    {
      method: "POST",
      headers: clientHeaders(apiKey, true),
      body: JSON.stringify({
        badges,
        teamPosition: opts?.teamPosition || undefined,
        queueId: opts?.queueId || undefined,
        playedAt: opts?.playedAt || undefined,
        gameName: opts?.gameName || undefined,
        tagLine: opts?.tagLine || undefined,
        region: opts?.region || undefined,
      }),
    },
  );
  if (!res.ok) throw new Error(await parseError(res));
  const data = (await res.json()) as {
    newlyProcessed?: boolean;
    badges: UrbanBadgeAward[];
  };
  return {
    newlyProcessed: Boolean(data.newlyProcessed),
    badges: data.badges ?? [],
  };
}

export type UrbanRankedStat = {
  key: string;
  games: number;
  wins: number;
  winRate: number;
  wilson: number;
  avgCompletionMs?: number;
  patch?: string;
  meta?: {
    primaryStyle?: number;
    subStyle?: number;
    perks?: number[];
    statPerks?: number[];
    spells?: number[];
    slot?: number;
    itemId?: number;
    profile?: string;
    keystoneId?: number;
  };
};

export type UrbanAdaptiveProfile = "heavy_ad" | "heavy_ap" | "mixed";
export type UrbanAdaptiveStatMap = Partial<
  Record<UrbanAdaptiveProfile, UrbanRankedStat[]>
>;

/** Stat with the highest game count (top recommended option). */
export function mostUsedStat(
  stats: UrbanRankedStat[],
): UrbanRankedStat | undefined {
  if (stats.length === 0) return undefined;
  return stats.reduce((best, s) => (s.games > best.games ? s : best));
}

/** Composed spine from the API (atomic core_path + uniqueness-filtered sit). */
export type UrbanPrimaryBuild = {
  corePathKey: string;
  coreItemIds: number[];
  /** Slot 4 / 5 / 6 primaries (null when no non-conflicting candidate). */
  sitItemIds: Array<number | null>;
  starterKey?: string;
  supportUpgradeId?: number;
  bootsId?: number;
  bootsAfterCoreIndex?: number | null;
};

export type UrbanChampionRecommendations = {
  patch: string;
  requestedPatch: string;
  tier: string;
  championId: number;
  role: string;
  fallbackRole: string | null;
  runes: UrbanRankedStat[];
  summoners: UrbanRankedStat[];
  starters?: UrbanRankedStat[];
  supportUpgrades?: UrbanRankedStat[];
  boots?: UrbanRankedStat[];
  firstItems?: UrbanRankedStat[];
  keystones?: UrbanRankedStat[];
  adaptiveBoots?: UrbanAdaptiveStatMap;
  adaptiveSituational?: UrbanAdaptiveStatMap;
  corePaths?: UrbanRankedStat[];
  /** Joint 2–6 legendary sequences (API prefers these for primaryBuild). */
  fullPaths?: UrbanRankedStat[];
  buildOrders?: UrbanRankedStat[];
  situational?: UrbanRankedStat[];
  skillPriorities?: UrbanRankedStat[];
  skillOrders?: UrbanRankedStat[];
  /** Prefer this over mixing top-of-each-slot independently. */
  primaryBuild?: UrbanPrimaryBuild | null;
  archetype?: string;
  archetypes?: Array<{
    key: string;
    label: string;
    games: number;
    wins: number;
    winRate: number;
  }>;
};

export type UrbanDamageSplit = {
  physicalPct: number;
  magicPct: number;
  truePct: number;
};

export type UrbanRolePriorsResponse = {
  patch: string;
  tier: string;
  priors: Record<string, Partial<Record<string, number>>>;
  /** Empirical AD/AP/true mix from champion_totals damage sums. */
  damageSplits?: Record<string, UrbanDamageSplit>;
};

/** Public GET - role probability table for enemy role guessing. */
export async function urbanRolePriors(
  baseUrl: string,
  opts: { patch: string; tier?: string },
): Promise<UrbanRolePriorsResponse> {
  const params = new URLSearchParams({
    patch: opts.patch,
    tier: opts.tier ?? "EMERALD_PLUS",
  });
  const res = await fetch(
    `${normalizeBase(baseUrl)}/role-priors?${params}`,
    { headers: clientHeaders() },
  );
  if (!res.ok) throw new Error(await parseError(res));
  return (await res.json()) as UrbanRolePriorsResponse;
}

export type UrbanLaneMatchup = {
  championId: number;
  enemyChampionId: number;
  role: string;
  patch: string;
  tier: string;
  games: number | null;
  wins: number | null;
  winRate: number | null;
  expectedWR: number;
  laneDelta: number | null;
  laneGames14?: number | null;
  gd14?: number | null;
  csd14?: number | null;
  xpd14?: number | null;
  kills14?: number | null;
  deaths14?: number | null;
};

export type UrbanRoleBaselines = {
  avgKills: number;
  avgDeaths: number;
  avgAssists: number;
  avgKda: number;
  avgCsPerMin: number;
  avgGoldPerMin: number;
  avgDamagePerMin: number;
  avgVisionPerMin: number;
  avgTurretDamage: number;
  avgDurationSec: number;
  firstBloodRate: number;
};

export type UrbanDurationCurvePoint = {
  bucket: "0_25" | "25_30" | "30_35" | "35_plus";
  games: number;
  wins: number;
  winRate: number;
};

export type UrbanRoleWinRate = {
  role: string;
  games: number;
  wins: number;
  winRate: number;
  share: number;
  pickRate?: number | null;
  baselines?: UrbanRoleBaselines | null;
  durationCurve?: UrbanDurationCurvePoint[];
};

/** Role-agnostic WR from champion_totals (sum wins/games across roles). */
export type UrbanChampionWinRate = {
  championId: number;
  patch: string;
  tier: string;
  games: number;
  wins: number;
  winRate: number | null;
  pickRate?: number | null;
  banRate?: number | null;
  bans?: number | null;
  patchMatches?: number | null;
  roles: UrbanRoleWinRate[];
};

export type UrbanPatchLatest = {
  patch: string | null;
  tier: string;
  matches: number;
  lastMatchAt: string | null;
  latestGameCreation: number | null;
};

export type UrbanTierListEntry = {
  championId: number;
  role: string;
  games: number;
  wins: number;
  winRate: number;
  pickRate: number;
  banRate: number;
  score: number;
  tier: "S+" | "S" | "A" | "B" | "C" | "D";
};

export async function urbanChampionWinRates(
  baseUrl: string,
  opts: {
    championIds: number[];
    patch: string;
    tier?: string;
  },
): Promise<UrbanChampionWinRate[]> {
  const ids = [
    ...new Set(opts.championIds.filter((id) => Number.isFinite(id) && id > 0)),
  ];
  if (ids.length === 0) return [];
  const params = new URLSearchParams({
    patch: opts.patch,
    tier: opts.tier ?? "EMERALD_PLUS",
    ids: ids.join(","),
  });
  const res = await fetch(
    `${normalizeBase(baseUrl)}/champions/winrates?${params}`,
    { headers: clientHeaders() },
  );
  if (!res.ok) throw new Error(await parseError(res));
  const data = (await res.json()) as { champions?: UrbanChampionWinRate[] };
  return data.champions ?? [];
}

/** Singular winrate + per-role breakdown from champion_totals. */
export async function urbanChampionWinRate(
  baseUrl: string,
  opts: {
    championId: number;
    patch: string;
    tier?: string;
  },
): Promise<UrbanChampionWinRate> {
  const params = new URLSearchParams({
    patch: opts.patch,
    tier: opts.tier ?? "EMERALD_PLUS",
  });
  const res = await fetch(
    `${normalizeBase(baseUrl)}/champions/${encodeURIComponent(String(opts.championId))}/winrate?${params}`,
    { headers: clientHeaders() },
  );
  if (!res.ok) throw new Error(await parseError(res));
  return (await res.json()) as UrbanChampionWinRate;
}

export type UrbanCounterEntry = {
  enemyChampionId: number;
  games: number;
  wins: number;
  winRate: number;
  wilson: number;
  laneGames14?: number | null;
  gd14?: number | null;
  csd14?: number | null;
  xpd14?: number | null;
};

export type UrbanCountersResponse = {
  championId: number;
  role: string;
  patch: string;
  tier: string;
  counters: UrbanCounterEntry[];
  strongAgainst?: UrbanCounterEntry[];
};

export type UrbanSynergyEntry = {
  allyChampionId: number;
  allyRole: string;
  games: number;
  wins: number;
  winRate: number;
  wilson: number;
  expectedWR?: number | null;
  synergyDelta?: number | null;
};

export type UrbanSynergiesResponse = {
  championId: number;
  role: string;
  patch: string;
  tier: string;
  synergies: UrbanSynergyEntry[];
};

export type UrbanDuoSynergy = {
  championId: number;
  role: string;
  allyChampionId: number;
  allyRole: string;
  patch: string;
  tier: string;
  games: number | null;
  wins: number | null;
  winRate: number | null;
  expectedWR: number;
  synergyDelta: number | null;
};

export async function urbanLatestPatch(
  baseUrl: string,
  tier = "EMERALD_PLUS",
): Promise<UrbanPatchLatest> {
  const params = new URLSearchParams({ tier });
  const res = await fetch(`${normalizeBase(baseUrl)}/patches/latest?${params}`, {
    headers: clientHeaders(),
  });
  if (!res.ok) throw new Error(await parseError(res));
  return (await res.json()) as UrbanPatchLatest;
}

export async function urbanChampionTierList(
  baseUrl: string,
  opts: { patch: string; role?: string; tier?: string },
): Promise<UrbanTierListEntry[]> {
  const params = new URLSearchParams({
    patch: opts.patch,
    tier: opts.tier ?? "EMERALD_PLUS",
  });
  if (opts.role) params.set("role", opts.role);
  const res = await fetch(
    `${normalizeBase(baseUrl)}/champions/tierlist?${params}`,
    { headers: clientHeaders() },
  );
  if (!res.ok) throw new Error(await parseError(res));
  const data = (await res.json()) as { entries?: UrbanTierListEntry[] };
  return data.entries ?? [];
}

export type UrbanPatchMoverEntry = {
  championId: number;
  role: string;
  games: number;
  prevGames: number;
  winRate: number;
  prevWinRate: number;
  delta: number;
};

export type UrbanPatchMoversResponse = {
  patch: string;
  prevPatch: string | null;
  tier: string;
  role: string;
  risers: UrbanPatchMoverEntry[];
  fallers: UrbanPatchMoverEntry[];
};

export async function urbanPatchMovers(
  baseUrl: string,
  opts: { patch: string; role?: string; tier?: string; limit?: number },
): Promise<UrbanPatchMoversResponse> {
  const params = new URLSearchParams({
    patch: opts.patch,
    tier: opts.tier ?? "EMERALD_PLUS",
    limit: String(opts.limit ?? 6),
  });
  if (opts.role) params.set("role", opts.role);
  const res = await fetch(
    `${normalizeBase(baseUrl)}/champions/movers?${params}`,
    { headers: clientHeaders() },
  );
  if (!res.ok) throw new Error(await parseError(res));
  return (await res.json()) as UrbanPatchMoversResponse;
}

export type UrbanDuoPairKey = "BOTTOM_UTILITY" | "MIDDLE_JUNGLE" | "TOP_JUNGLE";

export type UrbanTopDuoEntry = {
  championId: number;
  role: string;
  allyChampionId: number;
  allyRole: string;
  games: number;
  wins: number;
  winRate: number;
  wilson: number;
  expectedWR: number;
  synergyDelta: number;
};

export type UrbanTopDuosResponse = {
  patch: string;
  tier: string;
  pair: UrbanDuoPairKey;
  duos: UrbanTopDuoEntry[];
};

export async function urbanTopDuos(
  baseUrl: string,
  opts: { patch: string; pair: UrbanDuoPairKey; tier?: string; limit?: number },
): Promise<UrbanTopDuosResponse> {
  const params = new URLSearchParams({
    patch: opts.patch,
    pair: opts.pair,
    tier: opts.tier ?? "EMERALD_PLUS",
    limit: String(opts.limit ?? 30),
  });
  const res = await fetch(
    `${normalizeBase(baseUrl)}/champions/duos?${params}`,
    { headers: clientHeaders() },
  );
  if (!res.ok) throw new Error(await parseError(res));
  return (await res.json()) as UrbanTopDuosResponse;
}

export type UrbanPoolChampionAudit = {
  championId: number;
  games: number;
  winRate: number;
  pickRate: number;
  blindPickScore: number;
  physicalPct: number;
  magicPct: number;
  worstMatchups: Array<{
    enemyChampionId: number;
    winRate: number;
    games: number;
    gd14: number | null;
  }>;
  bestMatchups: Array<{
    enemyChampionId: number;
    winRate: number;
    games: number;
    gd14: number | null;
  }>;
};

export type UrbanPoolThreatEntry = {
  enemyChampionId: number;
  enemyPickRate: number;
  enemyWinRate: number;
  bestPoolChampionId: number | null;
  bestPoolWinRate: number | null;
  avgPoolWinRate: number | null;
  threatScore: number;
};

export type UrbanPoolRecommendedAdd = {
  championId: number;
  winRate: number;
  games: number;
  gapsCovered: number;
  coveredEnemyIds: number[];
};

export type UrbanPoolAuditResponse = {
  patch: string;
  tier: string;
  role: string;
  pool: UrbanPoolChampionAudit[];
  bestBans: UrbanPoolThreatEntry[];
  coverageGaps: UrbanPoolThreatEntry[];
  recommendedAdds: UrbanPoolRecommendedAdd[];
  damageProfile: {
    physicalPct: number;
    magicPct: number;
    truePct: number;
    warning: string | null;
  };
};

export async function urbanPoolAudit(
  baseUrl: string,
  opts: { patch: string; role: string; championIds: number[]; tier?: string },
): Promise<UrbanPoolAuditResponse> {
  const params = new URLSearchParams({
    patch: opts.patch,
    role: opts.role,
    ids: opts.championIds.join(","),
    tier: opts.tier ?? "EMERALD_PLUS",
  });
  const res = await fetch(
    `${normalizeBase(baseUrl)}/pool/audit?${params}`,
    { headers: clientHeaders() },
  );
  if (!res.ok) throw new Error(await parseError(res));
  return (await res.json()) as UrbanPoolAuditResponse;
}

export async function urbanChampionSynergies(
  baseUrl: string,
  opts: {
    championId: number;
    patch: string;
    role: string;
    tier?: string;
    limit?: number;
  },
): Promise<UrbanSynergiesResponse> {
  const params = new URLSearchParams({
    patch: opts.patch,
    role: opts.role,
    tier: opts.tier ?? "EMERALD_PLUS",
    limit: String(opts.limit ?? 5),
  });
  const res = await fetch(
    `${normalizeBase(baseUrl)}/champions/${encodeURIComponent(String(opts.championId))}/synergies?${params}`,
    { headers: clientHeaders() },
  );
  if (!res.ok) throw new Error(await parseError(res));
  return (await res.json()) as UrbanSynergiesResponse;
}

export async function urbanDuoSynergy(
  baseUrl: string,
  opts: {
    championId: number;
    allyChampionId: number;
    role: string;
    allyRole: string;
    patch: string;
    tier?: string;
  },
): Promise<UrbanDuoSynergy> {
  const params = new URLSearchParams({
    patch: opts.patch,
    role: opts.role,
    allyChampionId: String(opts.allyChampionId),
    allyRole: opts.allyRole,
    tier: opts.tier ?? "EMERALD_PLUS",
  });
  const res = await fetch(
    `${normalizeBase(baseUrl)}/champions/${encodeURIComponent(String(opts.championId))}/synergy?${params}`,
    { headers: clientHeaders() },
  );
  if (!res.ok) throw new Error(await parseError(res));
  return (await res.json()) as UrbanDuoSynergy;
}

export async function urbanChampionMatchup(
  baseUrl: string,
  opts: {
    championId: number;
    enemyChampionId: number;
    patch: string;
    role: string;
    tier?: string;
  },
): Promise<UrbanLaneMatchup> {
  const params = new URLSearchParams({
    patch: opts.patch,
    role: opts.role,
    enemyChampionId: String(opts.enemyChampionId),
    tier: opts.tier ?? "EMERALD_PLUS",
  });
  const res = await fetch(
    `${normalizeBase(baseUrl)}/champions/${encodeURIComponent(String(opts.championId))}/matchup?${params}`,
    { headers: clientHeaders() },
  );
  if (!res.ok) throw new Error(await parseError(res));
  return (await res.json()) as UrbanLaneMatchup;
}

export async function urbanChampionCounters(
  baseUrl: string,
  opts: {
    championId: number;
    patch: string;
    role: string;
    tier?: string;
    limit?: number;
  },
): Promise<UrbanCountersResponse> {
  const params = new URLSearchParams({
    patch: opts.patch,
    role: opts.role,
    tier: opts.tier ?? "EMERALD_PLUS",
    limit: String(opts.limit ?? 3),
  });
  const res = await fetch(
    `${normalizeBase(baseUrl)}/champions/${encodeURIComponent(String(opts.championId))}/counters?${params}`,
    { headers: clientHeaders() },
  );
  if (!res.ok) throw new Error(await parseError(res));
  return (await res.json()) as UrbanCountersResponse;
}

/** Public GET - no API key. patch is major.minor (e.g. 16.23). */
export async function urbanChampionRecommendations(
  baseUrl: string,
  opts: {
    championId: number;
    patch: string;
    role: string;
    tier?: string;
    limit?: number;
    archetype?: string;
  },
): Promise<UrbanChampionRecommendations> {
  const params = new URLSearchParams({
    patch: opts.patch,
    role: opts.role,
    tier: opts.tier ?? "EMERALD_PLUS",
    limit: String(opts.limit ?? 3),
  });
  if (opts.archetype) params.set("archetype", opts.archetype);
  const res = await fetch(
    `${normalizeBase(baseUrl)}/champions/${encodeURIComponent(String(opts.championId))}/recommendations?${params}`,
    { headers: clientHeaders() },
  );
  if (!res.ok) throw new Error(await parseError(res));
  return (await res.json()) as UrbanChampionRecommendations;
}

/** Rebuild badge ranks from stored match awards only (no Riot). */
export async function urbanRecomputeBadgeRanks(
  baseUrl: string,
  apiKey: string | undefined,
  puuid: string,
): Promise<UrbanBadgeRank[]> {
  const res = await fetch(
    `${normalizeBase(baseUrl)}/accounts/${encodeURIComponent(puuid)}/badge-ranks/recompute`,
    {
      method: "POST",
      headers: clientHeaders(apiKey),
    },
  );
  if (!res.ok) throw new Error(await parseError(res));
  const data = (await res.json()) as { badgeRanks: UrbanBadgeRank[] };
  return data.badgeRanks ?? [];
}

/* -------------------------------------------------------------------------- */
/* Riot proxy (Urban API → Riot; allowed via trusted app origin or x-api-key) */
/* -------------------------------------------------------------------------- */

export type UrbanRiotOpts = {
  baseUrl: string;
  apiKey?: string;
  region?: string;
  routing?: string;
};

function requireUrbanRiot(opts: UrbanRiotOpts): {
  base: string;
  apiKey: string;
  region: string;
  routing: string;
} {
  const base = normalizeBase(opts.baseUrl || "");
  if (!base) {
    throw new Error("Urban API base URL is not configured.");
  }
  return {
    base,
    apiKey: (opts.apiKey || "").trim(),
    region: (opts.region || "euw1").trim() || "euw1",
    routing: (opts.routing || "europe").trim() || "europe",
  };
}

async function urbanRiotGet(
  path: string,
  opts: UrbanRiotOpts,
  query: Record<string, string | number | boolean | undefined> = {},
): Promise<unknown> {
  const ctx = requireUrbanRiot(opts);
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === "") continue;
    params.set(k, String(v));
  }
  const qs = params.toString();
  const res = await fetch(`${ctx.base}${path}${qs ? `?${qs}` : ""}`, {
    headers: clientHeaders(ctx.apiKey),
  });
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

async function urbanRiotPost(
  path: string,
  opts: UrbanRiotOpts,
  body: Record<string, unknown>,
): Promise<unknown> {
  const ctx = requireUrbanRiot(opts);
  const res = await fetch(`${ctx.base}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...clientHeaders(ctx.apiKey),
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}

export async function urbanRiotLookupAccount(
  opts: UrbanRiotOpts,
  gameName: string,
  tagLine: string,
): Promise<Record<string, unknown>> {
  const ctx = requireUrbanRiot(opts);
  return (await urbanRiotGet("/riot/account", opts, {
    gameName: gameName.trim(),
    tagLine: tagLine.trim(),
    routing: ctx.routing,
  })) as Record<string, unknown>;
}

export async function urbanRiotAccountByPuuid(
  opts: UrbanRiotOpts,
  puuid: string,
): Promise<Record<string, unknown>> {
  const ctx = requireUrbanRiot(opts);
  return (await urbanRiotGet(
    `/riot/accounts/${encodeURIComponent(puuid)}`,
    opts,
    { routing: ctx.routing },
  )) as Record<string, unknown>;
}

export async function urbanRiotSummonerByPuuid(
  opts: UrbanRiotOpts,
  puuid: string,
): Promise<Record<string, unknown>> {
  const ctx = requireUrbanRiot(opts);
  return (await urbanRiotGet(
    `/riot/summoners/${encodeURIComponent(puuid)}`,
    opts,
    { region: ctx.region },
  )) as Record<string, unknown>;
}

export async function urbanRiotRankedByPuuid(
  opts: UrbanRiotOpts,
  puuid: string,
  force = false,
): Promise<unknown[]> {
  const ctx = requireUrbanRiot(opts);
  const data = await urbanRiotGet(
    `/riot/ranked/${encodeURIComponent(puuid)}`,
    opts,
    {
      region: ctx.region,
      ...(force ? { force: "1" } : {}),
    },
  );
  return Array.isArray(data) ? data : [];
}

export type UrbanMatchLpDelta = {
  lpDelta: number;
  tierAfter: string;
  divisionAfter: string | null;
  lpAfter: number;
};

export async function urbanRiotMatchLpDeltas(
  opts: UrbanRiotOpts,
  puuid: string,
  matches: Array<{
    matchId: string;
    queueId: number;
    win?: boolean;
    remake?: boolean;
    playedAt?: number;
  }>,
  force = false,
): Promise<Record<string, UrbanMatchLpDelta>> {
  const ctx = requireUrbanRiot(opts);
  if (matches.length === 0) return {};
  const data = (await urbanRiotPost(
    `/riot/ranked/${encodeURIComponent(puuid)}/lp-deltas`,
    opts,
    {
      region: ctx.region,
      force,
      matches,
    },
  )) as { deltas?: Record<string, UrbanMatchLpDelta> } | null;
  return data?.deltas && typeof data.deltas === "object" ? data.deltas : {};
}

export async function urbanRiotChampionMasteries(
  opts: UrbanRiotOpts,
  puuid: string,
): Promise<unknown[]> {
  const ctx = requireUrbanRiot(opts);
  const data = await urbanRiotGet(
    `/riot/masteries/${encodeURIComponent(puuid)}`,
    opts,
    { region: ctx.region },
  );
  return Array.isArray(data) ? data : [];
}

export async function urbanRiotMatchIds(
  opts: UrbanRiotOpts,
  puuid: string,
  count = 20,
  force = false,
  start = 0,
): Promise<string[]> {
  const ctx = requireUrbanRiot(opts);
  const data = await urbanRiotGet(
    `/riot/matches/by-puuid/${encodeURIComponent(puuid)}`,
    opts,
    {
      routing: ctx.routing,
      count,
      start: start > 0 ? start : undefined,
      force: force ? "true" : undefined,
    },
  );
  return Array.isArray(data) ? (data as string[]) : [];
}

export async function urbanRiotMatch(
  opts: UrbanRiotOpts,
  matchId: string,
  force = false,
): Promise<Record<string, unknown>> {
  const ctx = requireUrbanRiot(opts);
  return (await urbanRiotGet(
    `/riot/matches/${encodeURIComponent(matchId)}`,
    opts,
    {
      routing: ctx.routing,
      force: force ? "true" : undefined,
    },
  )) as Record<string, unknown>;
}

export async function urbanRiotMatchTimeline(
  opts: UrbanRiotOpts,
  matchId: string,
  force = false,
): Promise<Record<string, unknown>> {
  const ctx = requireUrbanRiot(opts);
  return (await urbanRiotGet(
    `/riot/matches/${encodeURIComponent(matchId)}/timeline`,
    opts,
    {
      routing: ctx.routing,
      force: force ? "true" : undefined,
    },
  )) as Record<string, unknown>;
}

export type BriefRole = "TOP" | "JUNGLE" | "MID" | "ADC" | "SUPPORT" | "";

export type BriefRunes = {
  primaryStyleId: number;
  secondaryStyleId: number;
  primaryPerks: number[];
  secondaryPerks: number[];
  statPerks: number[];
};

export type BriefBuildBuy = {
  min: number;
  itemIds: number[];
};

export type BriefParticipant = {
  puuid: string;
  participantId: number;
  teamId: number;
  win: boolean;
  isMe: boolean;
  riotIdGameName: string;
  riotIdTagLine: string;
  displayName: string;
  profileIconId: number;
  championId: number;
  championName: string;
  champLevel: number;
  role: BriefRole;
  spell1Id: number;
  spell2Id: number;
  items: number[];
  roleBoundItem: number;
  runes: BriefRunes;
  kills: number;
  deaths: number;
  assists: number;
  kda: number;
  killParticipation: number;
  doubleKills: number;
  tripleKills: number;
  quadraKills: number;
  pentaKills: number;
  largestMultiKill: number;
  largestKillingSpree: number;
  soloKills: number;
  firstBloodKill: boolean;
  firstBloodAssist: boolean;
  totalDamageDealtToChampions: number;
  physicalDamageDealtToChampions: number;
  magicDamageDealtToChampions: number;
  trueDamageDealtToChampions: number;
  damageShare: number;
  damagePerMin: number;
  damagePerGold: number;
  totalDamageTaken: number;
  damageTakenShare: number;
  damageSelfMitigated: number;
  totalHeal: number;
  totalHealsOnTeammates: number;
  totalDamageShieldedOnTeammates: number;
  timeCCingOthers: number;
  totalTimeSpentDead: number;
  longestTimeSpentLiving: number;
  damageDealtToTurrets: number;
  damageDealtToObjectives: number;
  turretKills: number;
  turretTakedowns: number;
  turretPlatesTaken: number;
  dragonKills: number;
  baronKills: number;
  goldEarned: number;
  goldSpent: number;
  goldPerMin: number;
  goldShare: number;
  cs: number;
  laneMinions: number;
  neutralMinions: number;
  csPerMin: number;
  visionScore: number;
  visionPerMin: number;
  visionShare: number;
  wardsPlaced: number;
  wardsKilled: number;
  controlWardsBought: number;
  perfScore: number;
  matchRank: number;
  teamRank: number;
  tag: "MVP" | "ACE" | null;
  buildTimeline: BriefBuildBuy[];
  skillOrder: string[];
};

export type BriefTeamObjectives = {
  towers: number;
  inhibitors: number;
  dragons: number;
  barons: number;
  riftHeralds: number;
  voidGrubs: number;
  atakhan: number;
  firstBlood: boolean;
  firstTower: boolean;
  firstDragon: boolean;
  firstBaron: boolean;
};

export type BriefTeam = {
  teamId: number;
  win: boolean;
  kills: number;
  deaths: number;
  assists: number;
  gold: number;
  damage: number;
  damageTaken: number;
  cs: number;
  visionScore: number;
  wardsPlaced: number;
  wardsKilled: number;
  controlWards: number;
  bans: number[];
  objectives: BriefTeamObjectives;
};

export type BriefTimelinePoint = {
  min: number;
  allyGold: number;
  enemyGold: number;
  goldDiff: number;
  myGold: number | null;
  oppGold: number | null;
  myCs: number | null;
  oppCs: number | null;
  myXp: number | null;
  oppXp: number | null;
};

export type BriefLaneSplit = {
  min: number;
  myGold: number;
  oppGold: number;
  goldDiff: number;
  myCs: number;
  oppCs: number;
  csDiff: number;
  myXp: number;
  oppXp: number;
  xpDiff: number;
};

export type BriefEvent = {
  min: number;
  sec: number;
  kind:
    | "FIRST_BLOOD"
    | "DRAGON"
    | "BARON"
    | "HERALD"
    | "GRUBS"
    | "ATAKHAN"
    | "TOWER"
    | "INHIBITOR"
    | "MULTIKILL";
  teamId: number;
  label: string;
  actorChampionId?: number;
  isMyTeam: boolean;
};

export type BriefHighlight = {
  label: string;
  detail: string;
  tone: "accent" | "danger" | "neutral";
};

export type BriefLaningGanks = {
  isJungler: boolean;
  phaseEndMin: number;
  allyGanks: number;
  enemyGanks: number;
  allyGankKills: number;
  enemyGankKills: number;
};

export type PostMatchBriefResponse = {
  matchId: string;
  queueId: number;
  gameMode: string;
  gameVersion: string;
  gameDuration: number;
  gameStartTimestamp: number;
  remake: boolean;
  myTeamId: number;
  myPuuid: string;
  laneOpponentPuuid: string | null;
  allyTeam: BriefTeam;
  enemyTeam: BriefTeam;
  participants: BriefParticipant[];
  goldTimeline: BriefTimelinePoint[];
  laneSplits: BriefLaneSplit[];
  laningGanks?: BriefLaningGanks | null;
  keyEvents: BriefEvent[];
  highlights: BriefHighlight[];
  maxGoldLead: number;
  maxGoldDeficit: number;
};

export async function urbanRiotMatchBrief(
  opts: UrbanRiotOpts,
  matchId: string,
  puuid?: string,
  force = false,
): Promise<PostMatchBriefResponse> {
  const ctx = requireUrbanRiot(opts);
  return (await urbanRiotGet(
    `/riot/matches/${encodeURIComponent(matchId)}/brief`,
    opts,
    {
      routing: ctx.routing,
      puuid: puuid?.trim() || undefined,
      force: force ? "true" : undefined,
    },
  )) as PostMatchBriefResponse;
}
