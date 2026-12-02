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

export async function urbanGetAccount(
  baseUrl: string,
  puuid: string,
): Promise<UrbanAccountResponse> {
  const res = await fetch(
    `${normalizeBase(baseUrl)}/accounts/${encodeURIComponent(puuid)}`,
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
  );
  if (!res.ok) throw new Error(await parseError(res));
  return (await res.json()) as UrbanAccountResponse;
}

export async function urbanUpsertAccount(
  baseUrl: string,
  apiKey: string,
  puuid: string,
  body: { gameName: string; tagLine: string; region: string },
): Promise<UrbanAccount> {
  const res = await fetch(
    `${normalizeBase(baseUrl)}/accounts/${encodeURIComponent(puuid)}`,
    {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
      },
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
  const res = await fetch(`${normalizeBase(baseUrl)}/badges`);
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
  apiKey: string,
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
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
      },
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
  patch?: string;
  meta?: {
    primaryStyle?: number;
    subStyle?: number;
    perks?: number[];
    statPerks?: number[];
    spells?: number[];
    slot?: number;
    itemId?: number;
  };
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
  boots?: UrbanRankedStat[];
  corePaths?: UrbanRankedStat[];
  situational?: UrbanRankedStat[];
  skillPriorities?: UrbanRankedStat[];
  skillOrders?: UrbanRankedStat[];
};

export type UrbanRolePriorsResponse = {
  patch: string;
  tier: string;
  priors: Record<string, Partial<Record<string, number>>>;
};

/** Public GET — role probability table for enemy role guessing. */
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
};

export type UrbanCounterEntry = {
  enemyChampionId: number;
  games: number;
  wins: number;
  winRate: number;
  wilson: number;
};

export type UrbanCountersResponse = {
  championId: number;
  role: string;
  patch: string;
  tier: string;
  counters: UrbanCounterEntry[];
};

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
  );
  if (!res.ok) throw new Error(await parseError(res));
  return (await res.json()) as UrbanCountersResponse;
}

/** Public GET — no API key. patch is major.minor (e.g. 16.23). */
export async function urbanChampionRecommendations(
  baseUrl: string,
  opts: {
    championId: number;
    patch: string;
    role: string;
    tier?: string;
    limit?: number;
  },
): Promise<UrbanChampionRecommendations> {
  const params = new URLSearchParams({
    patch: opts.patch,
    role: opts.role,
    tier: opts.tier ?? "EMERALD_PLUS",
    limit: String(opts.limit ?? 3),
  });
  const res = await fetch(
    `${normalizeBase(baseUrl)}/champions/${encodeURIComponent(String(opts.championId))}/recommendations?${params}`,
  );
  if (!res.ok) throw new Error(await parseError(res));
  return (await res.json()) as UrbanChampionRecommendations;
}

/** Rebuild badge ranks from stored match awards only (no Riot). */
export async function urbanRecomputeBadgeRanks(
  baseUrl: string,
  apiKey: string,
  puuid: string,
): Promise<UrbanBadgeRank[]> {
  const res = await fetch(
    `${normalizeBase(baseUrl)}/accounts/${encodeURIComponent(puuid)}/badge-ranks/recompute`,
    {
      method: "POST",
      headers: { "x-api-key": apiKey },
    },
  );
  if (!res.ok) throw new Error(await parseError(res));
  const data = (await res.json()) as { badgeRanks: UrbanBadgeRank[] };
  return data.badgeRanks ?? [];
}
