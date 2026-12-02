import {
  buildBadgeContextFromMatch,
  evaluateMatchBadges,
  needsTimeline,
  parseTimelineExtras,
} from "./badgeRules";
import { riotIdFromMatchParticipant } from "./riotIdFromMatch";
import { api } from "./tauri";
import type { AppSettings, SummonerInfo } from "./types";
import { summonerRiotId } from "./types";
import {
  urbanGetMatchBadges,
  urbanPostMatchBadges,
  urbanRecomputeBadgeRanks,
  urbanRiotAccountByPuuid,
  urbanRiotLookupAccount,
  urbanRiotMatchTimeline,
  urbanSeedBadges,
  urbanUpsertAccount,
  type UrbanBadgeAward,
  type UrbanRiotOpts,
} from "./urbanApi";

export type MatchBadgeMap = Record<string, UrbanBadgeAward[]>;

function riotOptsFromAppSettings(settings: AppSettings): UrbanRiotOpts {
  return {
    baseUrl: (settings.urbanApiBaseUrl || "").trim(),
    apiKey: (settings.urbanApiKey || "").trim(),
    region: settings.region || "euw1",
    routing: settings.routing || "europe",
  };
}

async function resolveApiPuuid(
  identity: SummonerInfo | null | undefined,
  preferredPuuid: string | undefined,
  riotOpts: UrbanRiotOpts,
): Promise<string> {
  const preferred = preferredPuuid?.trim() ?? "";
  if (preferred) return preferred;

  const riotId = summonerRiotId(identity);
  if (riotId) {
    const account = await urbanRiotLookupAccount(
      riotOpts,
      riotId.gameName,
      riotId.tagLine,
    );
    const id = String(account.puuid ?? "").trim();
    if (id) return id;
  }
  const fallback = identity?.puuid?.trim() ?? "";
  if (fallback) return fallback;
  throw new Error("Need Riot ID to evaluate badges");
}

/** Resolve gameName#tagLine from identity, match payload, or Account-V1. */
async function resolveRiotIdForPuuid(
  identity: SummonerInfo | null | undefined,
  puuid: string,
  rawMatches: Array<{ raw: Record<string, unknown> }>,
  riotOpts: UrbanRiotOpts,
): Promise<{ gameName: string; tagLine: string }> {
  const fromIdentity = summonerRiotId(identity);
  if (fromIdentity) return fromIdentity;

  const fromMatch = riotIdFromMatchParticipant(puuid, rawMatches);
  if (fromMatch) return fromMatch;

  try {
    const account = await urbanRiotAccountByPuuid(riotOpts, puuid);
    const gameName = String(account.gameName ?? "").trim();
    const tagLine = String(account.tagLine ?? "").trim();
    if (gameName && tagLine) return { gameName, tagLine };
  } catch (e) {
    throw new Error(`Cannot resolve Riot ID for Urban account (${String(e)})`);
  }

  throw new Error(
    "Cannot register Urban account - missing gameName#tagLine for this player.",
  );
}

async function evaluateRawMatch(opts: {
  baseUrl: string;
  apiKey: string;
  puuid: string;
  matchId: string;
  raw: Record<string, unknown>;
  account: { gameName: string; tagLine: string; region: string };
  riotOpts: UrbanRiotOpts;
}): Promise<UrbanBadgeAward[]> {
  const { baseUrl, apiKey, puuid, matchId, raw, account, riotOpts } = opts;
  const info = raw.info as Record<string, unknown> | undefined;
  const participants =
    (info?.participants as Array<Record<string, unknown>>) ?? [];
  const me =
    participants.find((p) => String(p.puuid ?? "") === puuid) ??
    participants[0];
  if (!me) return [];

  const gameDuration = Number(info?.gameDuration ?? 0);
  let ctx = buildBadgeContextFromMatch(
    me,
    participants,
    matchId,
    gameDuration,
  );

  const need = needsTimeline(ctx);
  if (need.earlyCheckout || need.comeback) {
    try {
      const timeline = await urbanRiotMatchTimeline(riotOpts, matchId);
      const myPid = Number(me.participantId ?? 0);
      const myTeam = Number(me.teamId ?? 0);
      const extras = parseTimelineExtras(timeline, myPid, myTeam);
      ctx = {
        ...ctx,
        earlyDeathsBefore10: extras.earlyDeathsBefore10,
        maxGoldDeficit: extras.maxGoldDeficit,
      };
    } catch {
      /* timeline optional */
    }
  }

  const playedAt =
    Number(info?.gameStartTimestamp ?? 0) ||
    Number(info?.gameCreation ?? 0) ||
    undefined;
  const queueId = Number(info?.queueId ?? 0) || undefined;
  const keys = evaluateMatchBadges(ctx);

  const posted = await urbanPostMatchBadges(
    baseUrl,
    apiKey,
    puuid,
    matchId,
    keys,
    {
      teamPosition: ctx.teamPosition,
      queueId,
      playedAt,
      gameName: account.gameName,
      tagLine: account.tagLine,
      region: account.region,
    },
  );
  return posted.badges;
}

/**
 * For the loaded history matches only:
 * - already processed → badges from Urban DB
 * - not processed → evaluate + persist that match only
 */
export async function evaluateAndPersistMatchBadges(opts: {
  identity: SummonerInfo | null;
  apiPuuid?: string;
  rawMatches: Array<{
    matchId: string;
    raw: Record<string, unknown>;
  }>;
  settings?: AppSettings;
}): Promise<MatchBadgeMap> {
  const settings = opts.settings ?? (await api.getSettings());
  const baseUrl = (settings.urbanApiBaseUrl || "").trim();
  const apiKey = (settings.urbanApiKey || "").trim();
  if (!baseUrl || !apiKey) {
    throw new Error(
      "Set Urban API base URL and API key in Settings to sync badges.",
    );
  }
  if (opts.rawMatches.length === 0) return {};

  const riotOpts = riotOptsFromAppSettings(settings);
  const puuid = await resolveApiPuuid(opts.identity, opts.apiPuuid, riotOpts);
  const { gameName, tagLine } = await resolveRiotIdForPuuid(
    opts.identity,
    puuid,
    opts.rawMatches,
    riotOpts,
  );
  const accountMeta = {
    gameName,
    tagLine,
    region: settings.region || "euw1",
  };

  try {
    await urbanUpsertAccount(baseUrl, apiKey, puuid, accountMeta);
  } catch (e) {
    console.warn("Urban upsert failed (POST may auto-register)", e);
  }

  const checks = await Promise.all(
    opts.rawMatches.map(async (entry) => {
      const matchId = String(entry.matchId).trim();
      try {
        const existing = await urbanGetMatchBadges(baseUrl, puuid, matchId);
        return { entry, matchId, existing };
      } catch (e) {
        console.warn("Failed to load badges for", matchId, e);
        return {
          entry,
          matchId,
          existing: { processed: false, badges: [] as UrbanBadgeAward[] },
        };
      }
    }),
  );

  const result: MatchBadgeMap = {};
  const pending: typeof checks = [];

  for (const row of checks) {
    if (row.existing.processed) {
      result[row.matchId] = row.existing.badges;
    } else {
      pending.push(row);
    }
  }

  if (pending.length === 0) return result;

  try {
    await urbanSeedBadges(baseUrl, apiKey);
  } catch {
    /* ignore */
  }

  pending.sort((a, b) => {
    const infoA = a.entry.raw.info as Record<string, unknown> | undefined;
    const infoB = b.entry.raw.info as Record<string, unknown> | undefined;
    const ta =
      Number(infoA?.gameStartTimestamp ?? 0) ||
      Number(infoA?.gameCreation ?? 0);
    const tb =
      Number(infoB?.gameStartTimestamp ?? 0) ||
      Number(infoB?.gameCreation ?? 0);
    return ta - tb;
  });

  let wroteNew = false;
  for (const row of pending) {
    try {
      const badges = await evaluateRawMatch({
        baseUrl,
        apiKey,
        puuid,
        matchId: row.matchId,
        raw: row.entry.raw,
        account: accountMeta,
        riotOpts,
      });
      result[row.matchId] = badges;
      wroteNew = true;
    } catch (e) {
      console.warn("Failed to persist badges for", row.matchId, e);
      result[row.matchId] = [];
    }
  }

  if (wroteNew) {
    try {
      await urbanRecomputeBadgeRanks(baseUrl, apiKey, puuid);
    } catch (e) {
      console.warn("Failed to recompute badge ranks", e);
    }
  }

  return result;
}
