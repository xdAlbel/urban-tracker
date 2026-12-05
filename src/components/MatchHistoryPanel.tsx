import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { RefreshCw } from "lucide-react";
import { URBAN_API_BASE_URL } from "../lib/apiConfig";
import { evaluateAndPersistMatchBadges } from "../lib/evaluateBadges";
import { roleFromParticipant } from "../lib/matchRoles";
import { canonicalizePlatformRegion, routingForRegion } from "../lib/regions";
import { riotIdFromMatchParticipant } from "../lib/riotIdFromMatch";
import { api } from "../lib/tauri";
import type { SummonerInfo } from "../lib/types";
import { summonerRiotId } from "../lib/types";
import { ROLE_QUEST_IN_PROGRESS_IDS } from "../lib/overlayHud";
import {
  urbanRiotLookupAccount,
  urbanRiotMatch,
  urbanRiotMatchIds,
  urbanRiotMatchLpDeltas,
  type UrbanBadgeAward,
  type UrbanRiotOpts,
} from "../lib/urbanApi";
import { MatchHistoryStats } from "./MatchHistoryStats";
import { MatchRow } from "./MatchRow";

async function riotOptsFromSettings(
  regionOverride?: string,
): Promise<UrbanRiotOpts> {
  const s = await api.getSettings();
  const region = canonicalizePlatformRegion(regionOverride || s.region || "euw1");
  return {
    baseUrl: URBAN_API_BASE_URL,
    region,
    routing: regionOverride
      ? routingForRegion(region)
      : s.routing || routingForRegion(region),
  };
}

export type MatchParticipant = {
  puuid: string;
  championName: string;
  /** Display name (riotIdGameName or summonerName). */
  name: string;
  gameName?: string;
  tagLine?: string;
  profileIconId?: number;
  teamId: number;
  isMe: boolean;
};

export type MatchSummary = {
  matchId: string;
  champion?: string;
  win?: boolean;
  kda?: string;
  kills?: number;
  deaths?: number;
  assists?: number;
  role?: string;
  queue?: number;
  gameDuration?: number;
  spell1Id?: number;
  spell2Id?: number;
  keystoneId?: number;
  secondaryStyleId?: number;
  items?: number[];
  teamId?: number;
  participants?: MatchParticipant[];
  cs?: number;
  visionScore?: number;
  /** Crowd control score (seconds of CC applied) - Riot `timeCCingOthers`. */
  ccScore?: number;
  roleBoundItem?: number;
  roleQuestComplete?: boolean;
  /** Unix ms when the match started (gameStartTimestamp / gameCreation). */
  playedAt?: number;
  champLevel?: number;
  damageDealt?: number;
  damageTaken?: number;
  healsOnTeammates?: number;
  /** True when this player dealt the most champion damage on their team. */
  mostDamageOnTeam?: boolean;
  /** Exact LP delta for ranked games (420/440) when captured between snapshots. */
  lpDelta?: number;
  goldEarned?: number;
  doubleKills?: number;
  tripleKills?: number;
  quadraKills?: number;
  pentaKills?: number;
  /** Urban badges earned in this match (from API, not recomputed). */
  badges?: UrbanBadgeAward[];
  /** Early remake (ff @ ~3) — not a real W/L. */
  remake?: boolean;
};

export type MatchHistoryHandle = {
  refresh: () => void;
};

type Props = {
  /** When set, auto-loads this player's history (profile view). */
  identity?: SummonerInfo | null;
  /**
   * When true, identity.puuid is a Riot API / Match-V5 puuid and should be used
   * directly (clicked players). When false (LCU session), prefer name#tag lookup.
   */
  trustPuuid?: boolean;
  title?: string;
  hideLookupForm?: boolean;
  /** Hide the built-in header Refresh (e.g. when Profile owns the button). */
  hideRefreshButton?: boolean;
  onMatchesLoaded?: (matches: MatchSummary[]) => void;
  onBusyChange?: (busy: boolean) => void;
  /** Riot ID harvested from Match-V5 participants (fills missing #tag). */
  onIdentityResolved?: (partial: SummonerInfo) => void;
  /** Open another player's profile from a roster name (no prefetch). */
  onSelectPlayer?: (player: SummonerInfo) => void;
  /** Open the Post-Match Brief for a specific match. */
  onOpenBrief?: (matchId: string, puuid?: string, region?: string) => void;
};

function friendlyRiotError(err: unknown): string {
  const raw = String(err);
  if (/RIOT_API_KEY is not configured/i.test(raw)) {
    return "Urban API has no Riot key configured (RIOT_API_KEY on the server).";
  }
  if (/Invalid or missing x-api-key|401/i.test(raw)) {
    return "Urban API rejected this client request.";
  }
  if (/failed to decrypt|invalid\/expired api key|403/i.test(raw)) {
    return "Riot rejected the request (server RIOT_API_KEY invalid, or region/routing mismatch).";
  }
  return raw;
}

function participantName(p: Record<string, unknown>): string {
  const game = String(p.riotIdGameName ?? "").trim();
  if (game) return game;
  const summoner = String(p.summonerName ?? "").trim();
  if (summoner) return summoner;
  return "Unknown";
}

function mapParticipant(
  p: Record<string, unknown>,
  myPuuid: string,
): MatchParticipant {
  const gameName = String(p.riotIdGameName ?? "").trim() || undefined;
  const tagLine = String(p.riotIdTagLine ?? "").trim() || undefined;
  const icon = Number(p.profileIcon ?? 0);
  return {
    puuid: String(p.puuid ?? ""),
    championName: String(p.championName ?? "-"),
    name: participantName(p),
    gameName,
    tagLine,
    profileIconId: Number.isFinite(icon) && icon > 0 ? icon : undefined,
    teamId: Number(p.teamId ?? 0),
    isMe: String(p.puuid ?? "") === myPuuid,
  };
}

function parsePerks(me: Record<string, unknown> | undefined): {
  keystoneId?: number;
  secondaryStyleId?: number;
} {
  const perks = me?.perks as
    | {
        styles?: Array<{
          style?: number;
          selections?: Array<{ perk?: number }>;
        }>;
      }
    | undefined;
  const styles = perks?.styles ?? [];
  const keystoneId = Number(styles[0]?.selections?.[0]?.perk ?? 0) || undefined;
  const secondaryStyleId = Number(styles[1]?.style ?? 0) || undefined;
  return { keystoneId, secondaryStyleId };
}

function isRoleQuestComplete(
  me: Record<string, unknown> | undefined,
  _role: string,
): boolean {
  if (!me) return false;
  const challenges = me.challenges as
    | { completeSupportQuestInTime?: number }
    | undefined;
  if (Number(challenges?.completeSupportQuestInTime ?? 0) > 0) return true;

  const item = Number(me.roleBoundItem ?? 0);
  if (item <= 0) return false;
  if (ROLE_QUEST_IN_PROGRESS_IDS.has(item)) return false;
  // Reward item, boots in role slot, Unleashed Teleport, etc.
  return true;
}

const MATCH_PAGE_SIZE = 20;

function summarizeMatch(
  matchId: string,
  raw: Record<string, unknown>,
  puuid: string,
): MatchSummary {
  const info = raw.info as Record<string, unknown> | undefined;
  const participants =
    (info?.participants as Array<Record<string, unknown>>) ?? [];
  const me = participants.find((p) => p.puuid === puuid) ?? participants[0];
  const kills = Number(me?.kills ?? 0);
  const deaths = Number(me?.deaths ?? 0);
  const assists = Number(me?.assists ?? 0);
  const { keystoneId, secondaryStyleId } = parsePerks(me);
  const items = [0, 1, 2, 3, 4, 5, 6].map((i) =>
    Number(me?.[`item${i}`] ?? 0),
  );
  const role = roleFromParticipant(me);
  const cs =
    Number(me?.totalMinionsKilled ?? 0) +
    Number(me?.neutralMinionsKilled ?? 0);
  const visionScore = Number(me?.visionScore ?? 0);
  const ccScore = Number(me?.timeCCingOthers ?? 0);
  const roleBoundItem = Number(me?.roleBoundItem ?? 0) || undefined;
  const gameDuration = Number(info?.gameDuration ?? 0);
  // Riot remake = early surrender; short games without the flag still count.
  const remake =
    Boolean(me?.gameEndedInEarlySurrender) ||
    (gameDuration > 0 && gameDuration < 300);
  const roster: MatchParticipant[] = participants
    .slice()
    .sort(
      (a, b) => Number(a.participantId ?? 0) - Number(b.participantId ?? 0),
    )
    .map((p) => mapParticipant(p, puuid));

  return {
    matchId,
    champion: String(me?.championName ?? "-"),
    // Remakes are neither wins nor losses.
    win: remake ? undefined : Boolean(me?.win),
    remake,
    kills,
    deaths,
    assists,
    kda: `${kills}/${deaths}/${assists}`,
    role,
    queue: Number(info?.queueId ?? 0),
    gameDuration,
    playedAt:
      Number(info?.gameStartTimestamp ?? 0) ||
      Number(info?.gameCreation ?? 0) ||
      undefined,
    spell1Id: Number(me?.summoner1Id ?? 0) || undefined,
    spell2Id: Number(me?.summoner2Id ?? 0) || undefined,
    keystoneId,
    secondaryStyleId,
    items,
    teamId: Number(me?.teamId ?? 0) || undefined,
    participants: roster,
    cs,
    visionScore,
    ccScore,
    roleBoundItem,
    roleQuestComplete: isRoleQuestComplete(me, role),
    champLevel: Number(me?.champLevel ?? 0) || undefined,
    damageDealt: Number(me?.totalDamageDealtToChampions ?? 0),
    damageTaken:
      Number(me?.totalDamageTaken ?? 0) ||
      Number(me?.physicalDamageTaken ?? 0) +
        Number(me?.magicDamageTaken ?? 0) +
        Number(me?.trueDamageTaken ?? 0),
    healsOnTeammates: Number(me?.totalHealsOnTeammates ?? 0),
    mostDamageOnTeam: (() => {
      const myTeam = Number(me?.teamId ?? 0);
      const myDmg = Number(me?.totalDamageDealtToChampions ?? 0);
      if (!myTeam || myDmg <= 0) return false;
      const teamMax = participants
        .filter((p) => Number(p.teamId ?? 0) === myTeam)
        .reduce(
          (max, p) =>
            Math.max(max, Number(p.totalDamageDealtToChampions ?? 0)),
          0,
        );
      return myDmg >= teamMax;
    })(),
    goldEarned: Number(me?.goldEarned ?? 0),
    doubleKills: Number(me?.doubleKills ?? 0),
    tripleKills: Number(me?.tripleKills ?? 0),
    quadraKills: Number(me?.quadraKills ?? 0),
    pentaKills: Number(me?.pentaKills ?? 0),
  };
}

function localDayKey(ms: number): string {
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function startOfLocalDay(d = new Date()): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function relativeDayLabel(dayKey: string): string {
  const [y, m, day] = dayKey.split("-").map(Number);
  const dayStart = new Date(y, m - 1, day).getTime();
  const diffDays = Math.round(
    (startOfLocalDay() - dayStart) / (24 * 60 * 60 * 1000),
  );
  if (diffDays <= 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  if (diffDays < 7) return `${diffDays} days ago`;
  return new Date(y, m - 1, day).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year:
      y !== new Date().getFullYear() ? "numeric" : undefined,
  });
}

type DayGroup = {
  key: string;
  label: string;
  wins: number;
  losses: number;
  matches: MatchSummary[];
};

function groupMatchesByDay(matches: MatchSummary[]): DayGroup[] {
  const groups: DayGroup[] = [];
  const index = new Map<string, DayGroup>();

  for (const match of matches) {
    const ts = match.playedAt;
    const key =
      ts && Number.isFinite(ts) && ts > 0 ? localDayKey(ts) : "unknown";
    let group = index.get(key);
    if (!group) {
      group = {
        key,
        label: key === "unknown" ? "Unknown date" : relativeDayLabel(key),
        wins: 0,
        losses: 0,
        matches: [],
      };
      index.set(key, group);
      groups.push(group);
    }
    group.matches.push(match);
    if (!match.remake) {
      if (match.win === true) group.wins += 1;
      else if (match.win === false) group.losses += 1;
    }
  }

  return groups;
}

export const MatchHistoryPanel = forwardRef<MatchHistoryHandle, Props>(
  function MatchHistoryPanel(
    {
      identity = null,
      trustPuuid = false,
      title = "Match History",
      hideLookupForm = false,
      hideRefreshButton = false,
      onMatchesLoaded,
      onBusyChange,
      onIdentityResolved,
      onSelectPlayer,
      onOpenBrief,
    },
    ref,
  ) {
  const riotId = summonerRiotId(identity);
  const [gameName, setGameName] = useState(riotId?.gameName ?? "");
  const [tagLine, setTagLine] = useState(riotId?.tagLine ?? "");
  const [busy, setBusy] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [badgeError, setBadgeError] = useState<string | null>(null);
  const [puuid, setPuuid] = useState<string | null>(null);
  const [matches, setMatches] = useState<MatchSummary[]>([]);
  const lastAutoKey = useRef<string>("");
  const loadGen = useRef(0);
  const matchesRef = useRef<MatchSummary[]>([]);
  matchesRef.current = matches;
  const hasMoreRef = useRef(true);
  hasMoreRef.current = hasMore;
  const loadingMoreRef = useRef(false);
  const busyRef = useRef(false);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const onMatchesLoadedRef = useRef(onMatchesLoaded);
  onMatchesLoadedRef.current = onMatchesLoaded;
  const onIdentityResolvedRef = useRef(onIdentityResolved);
  onIdentityResolvedRef.current = onIdentityResolved;
  const onBusyChangeRef = useRef(onBusyChange);
  onBusyChangeRef.current = onBusyChange;
  const identityRef = useRef(identity);
  identityRef.current = identity;

  function setBusyState(next: boolean) {
    busyRef.current = next;
    setBusy(next);
    onBusyChangeRef.current?.(next);
  }

  async function resolvePuuid(opts: {
    puuid?: string;
    gameName?: string;
    tagLine?: string;
  }): Promise<string> {
    // Prefer an already-known Riot API puuid (e.g. from Match-V5) - skips lookup
    const fallback = opts.puuid?.trim() || "";
    if (fallback) return fallback;

    const name = (opts.gameName ?? "").trim();
    const tag = (opts.tagLine ?? "").trim();
    if (name && tag) {
      const riotOpts = await riotOptsFromSettings(identityRef.current?.region);
      const account = await urbanRiotLookupAccount(riotOpts, name, tag);
      const id = String(account.puuid ?? "");
      if (id) return id;
    }
    throw new Error("Need Riot ID (name#tag) or puuid to load matches");
  }

  async function fetchMatchPage(
    riotOpts: UrbanRiotOpts,
    id: string,
    matchIds: string[],
  ): Promise<{
    details: MatchSummary[];
    rawMatches: Array<{ matchId: string; raw: Record<string, unknown> }>;
  }> {
    const details: MatchSummary[] = [];
    const rawMatches: Array<{
      matchId: string;
      raw: Record<string, unknown>;
    }> = [];
    for (const matchId of matchIds) {
      try {
        const m = await urbanRiotMatch(riotOpts, matchId);
        rawMatches.push({ matchId, raw: m });
        details.push(summarizeMatch(matchId, m, id));
      } catch {
        details.push({ matchId });
      }
    }
    return { details, rawMatches };
  }

  async function applyBadges(
    id: string,
    pageDetails: MatchSummary[],
    rawMatches: Array<{ matchId: string; raw: Record<string, unknown> }>,
    append: boolean,
  ): Promise<MatchSummary[]> {
    const currentIdentity = identityRef.current;
    try {
      const badgeMap = await evaluateAndPersistMatchBadges({
        identity: {
          ...(currentIdentity ?? {}),
          puuid: id,
          gameName: gameName || currentIdentity?.gameName,
          tagLine: tagLine || currentIdentity?.tagLine,
        },
        apiPuuid: id,
        rawMatches,
      });
      return pageDetails.map((m) => ({
        ...m,
        badges: badgeMap[String(m.matchId).trim()] ?? m.badges ?? [],
      }));
    } catch (e) {
      console.warn("Badge evaluation skipped", e);
      if (!append) setBadgeError(String(e));
      return pageDetails.map((m) => ({
        ...m,
        badges: m.badges ?? ([] as UrbanBadgeAward[]),
      }));
    }
  }

  async function loadFor(opts: {
    puuid?: string;
    gameName?: string;
    tagLine?: string;
    /** Bypass 60m match-id cache and pull fresh IDs from Riot. */
    force?: boolean;
  }) {
    const gen = ++loadGen.current;
    setBusyState(true);
    setLoadingMore(false);
    loadingMoreRef.current = false;
    setError(null);
    setBadgeError(null);
    setMatches([]);
    matchesRef.current = [];
    setHasMore(true);
    hasMoreRef.current = true;
    onMatchesLoadedRef.current?.([]);
    try {
      const id = await resolvePuuid(opts);
      if (gen !== loadGen.current) return;
      setPuuid(id);

      const riotOpts = await riotOptsFromSettings(identityRef.current?.region);
      const ids = await urbanRiotMatchIds(
        riotOpts,
        id,
        MATCH_PAGE_SIZE,
        Boolean(opts.force),
        0,
      );
      if (gen !== loadGen.current) return;

      const more = ids.length >= MATCH_PAGE_SIZE;
      setHasMore(more);
      hasMoreRef.current = more;

      const { details, rawMatches } = await fetchMatchPage(riotOpts, id, ids);
      if (gen !== loadGen.current) return;

      // Fill header #tag from Match-V5 when present (Account-V1 fallback lives in badge sync)
      const fromMatch = riotIdFromMatchParticipant(id, rawMatches);
      const resolvedGameName =
        fromMatch?.gameName ||
        opts.gameName?.trim() ||
        identityRef.current?.gameName?.trim() ||
        "";
      const resolvedTagLine =
        fromMatch?.tagLine ||
        opts.tagLine?.trim() ||
        identityRef.current?.tagLine?.trim() ||
        "";
      if (resolvedGameName && resolvedTagLine) {
        setGameName(resolvedGameName);
        setTagLine(resolvedTagLine);
        onIdentityResolvedRef.current?.({
          puuid: id,
          gameName: resolvedGameName,
          tagLine: resolvedTagLine,
          displayName: `${resolvedGameName}#${resolvedTagLine}`,
        });
      }

      // Show history immediately - badge & LP delta sync must not block the list
      matchesRef.current = details;
      setMatches(details);
      onMatchesLoadedRef.current?.(details);
      setBusyState(false);

      const rankedCandidates = details
        .filter((m) => m.queue === 420 || m.queue === 440)
        .map((m) => ({
          matchId: m.matchId,
          queueId: m.queue ?? 0,
          win: m.win,
          remake: m.remake,
          playedAt: m.playedAt,
        }));

      const [withBadges, lpDeltas] = await Promise.all([
        applyBadges(id, details, rawMatches, false),
        rankedCandidates.length > 0
          ? urbanRiotMatchLpDeltas(
              riotOpts,
              id,
              rankedCandidates,
              Boolean(opts.force),
            ).catch(() => ({} as Record<string, { lpDelta: number }>))
          : Promise.resolve({} as Record<string, { lpDelta: number }>),
      ]);
      if (gen !== loadGen.current) return;
      const enriched = withBadges.map((m) =>
        lpDeltas[m.matchId] != null
          ? { ...m, lpDelta: lpDeltas[m.matchId]!.lpDelta }
          : m,
      );
      matchesRef.current = enriched;
      setMatches(enriched);
      onMatchesLoadedRef.current?.(enriched);
    } catch (e) {
      if (gen !== loadGen.current) return;
      setError(friendlyRiotError(e));
      matchesRef.current = [];
      setMatches([]);
      setHasMore(false);
      hasMoreRef.current = false;
      onMatchesLoadedRef.current?.([]);
      setBusyState(false);
    }
  }

  const loadMore = useCallback(async () => {
    if (
      busyRef.current ||
      loadingMoreRef.current ||
      !hasMoreRef.current ||
      !puuid
    ) {
      return;
    }
    const id = puuid;
    const start = matchesRef.current.length;
    const gen = loadGen.current;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    setError(null);
    try {
      const riotOpts = await riotOptsFromSettings(identityRef.current?.region);
      const ids = await urbanRiotMatchIds(
        riotOpts,
        id,
        MATCH_PAGE_SIZE,
        false,
        start,
      );
      if (gen !== loadGen.current) return;

      if (ids.length === 0) {
        setHasMore(false);
        hasMoreRef.current = false;
        return;
      }

      const more = ids.length >= MATCH_PAGE_SIZE;
      setHasMore(more);
      hasMoreRef.current = more;

      const { details, rawMatches } = await fetchMatchPage(riotOpts, id, ids);
      if (gen !== loadGen.current) return;

      const existingIds = new Set(matchesRef.current.map((m) => m.matchId));
      const fresh = details.filter((m) => !existingIds.has(m.matchId));
      if (fresh.length === 0) {
        setHasMore(false);
        hasMoreRef.current = false;
        return;
      }

      const merged = [...matchesRef.current, ...fresh];
      matchesRef.current = merged;
      setMatches(merged);
      onMatchesLoadedRef.current?.(merged);

      const moreRanked = fresh
        .filter((m) => m.queue === 420 || m.queue === 440)
        .map((m) => ({
          matchId: m.matchId,
          queueId: m.queue ?? 0,
          win: m.win,
          remake: m.remake,
          playedAt: m.playedAt,
        }));

      const [withBadges, moreLpDeltas] = await Promise.all([
        applyBadges(id, fresh, rawMatches, true),
        moreRanked.length > 0
          ? urbanRiotMatchLpDeltas(riotOpts, id, moreRanked, false).catch(
              () => ({} as Record<string, { lpDelta: number }>),
            )
          : Promise.resolve({} as Record<string, { lpDelta: number }>),
      ]);
      if (gen !== loadGen.current) return;
      const badgeById = new Map(
        withBadges.map((m) => [m.matchId, m.badges] as const),
      );
      const patched = matchesRef.current.map((m) => {
        const hasBadge = badgeById.has(m.matchId);
        const lp = moreLpDeltas[m.matchId]?.lpDelta;
        if (!hasBadge && lp == null) return m;
        return {
          ...m,
          ...(hasBadge ? { badges: badgeById.get(m.matchId) } : {}),
          ...(lp != null ? { lpDelta: lp } : {}),
        };
      });
      matchesRef.current = patched;
      setMatches(patched);
      onMatchesLoadedRef.current?.(patched);
    } catch (e) {
      if (gen !== loadGen.current) return;
      setError(friendlyRiotError(e));
    } finally {
      if (gen === loadGen.current) {
        loadingMoreRef.current = false;
        setLoadingMore(false);
      }
    }
  }, [puuid, gameName, tagLine]);

  function lookup() {
    return loadFor({ gameName, tagLine });
  }

  function refresh() {
    const id = summonerRiotId(identity);
    return loadFor({
      force: true,
      puuid:
        trustPuuid && identity?.puuid?.trim()
          ? identity.puuid.trim()
          : puuid ?? undefined,
      gameName: id?.gameName ?? gameName,
      tagLine: id?.tagLine ?? tagLine,
    });
  }

  useImperativeHandle(ref, () => ({ refresh }), [
    identity,
    trustPuuid,
    puuid,
    gameName,
    tagLine,
  ]);

  // Infinite scroll: load next page when the sentinel enters the viewport.
  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || !hasMore || busy) return;
    const root = node.closest(".content") as Element | null;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          void loadMore();
        }
      },
      // Prefetch a bit before the bottom (not at the last pixel, not a full screen early).
      { root: root ?? null, rootMargin: "0px 0px 480px 0px", threshold: 0 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, busy, loadingMore, matches.length, loadMore]);

  useEffect(() => {
    if (!identity) return;
    const id = summonerRiotId(identity);
    if (id) {
      setGameName(id.gameName);
      setTagLine(id.tagLine);
    }
    // Clicked players: key on Match-V5 puuid. Own profile: key on Riot ID only -
    // never append identity.puuid (LCU→API puuid enrich would retrigger loadFor).
    const key =
      trustPuuid && identity.puuid?.trim()
        ? `puuid:${identity.puuid.trim()}`
        : id
          ? `riot:${id.gameName}#${id.tagLine}`
          : identity.puuid?.trim()
            ? `puuid:${identity.puuid.trim()}`
            : "";
    if (!key || key === lastAutoKey.current) return;
    if (!id && !identity.puuid) return;
    lastAutoKey.current = key;
    // LCU puuid ≠ Riot API puuid - only trust Match-V5 / API puuids (clicked players).
    // Own LCU profile: resolve via name#tag. Clicked player: use roster puuid directly.
    const apiPuuid =
      trustPuuid && identity.puuid?.trim()
        ? identity.puuid.trim()
        : id
          ? undefined
          : identity.puuid;
    loadFor({
      puuid: apiPuuid,
      gameName: id?.gameName ?? identity.gameName,
      tagLine: id?.tagLine ?? identity.tagLine,
    });
  }, [
    trustPuuid ? identity?.puuid : undefined,
    identity?.gameName,
    identity?.tagLine,
    trustPuuid,
  ]);

  const showHeader =
    Boolean(title) || (!hideRefreshButton && (busy || hideLookupForm));

  return (
    <section className="match-history">
      {showHeader && (
        <div className="match-history-header">
          {title ? <h2>{title}</h2> : <span />}
          {!hideRefreshButton && (
            <div className="match-history-header-actions">
              {busy ? <span className="muted">Loading…</span> : null}
              <button
                type="button"
                className="secondary match-history-refresh"
                onClick={() => void refresh()}
                disabled={
                  busy ||
                  (!puuid &&
                    !gameName.trim() &&
                    !(trustPuuid && identity?.puuid?.trim()) &&
                    !summonerRiotId(identity))
                }
                title="Fetch latest matches from Riot (skips 60m cache)"
              >
                <RefreshCw
                  size={15}
                  strokeWidth={2}
                  aria-hidden
                  className={busy ? "is-spinning" : undefined}
                />
                Refresh
              </button>
            </div>
          )}
        </div>
      )}
      {!hideLookupForm && (
        <>
          <p className="muted">
            Match history goes through Urban API (server Riot key). Set Urban
            base URL, API key, and region/routing in Settings.
          </p>
          <div className="form-row">
            <input
              placeholder="Game name"
              value={gameName}
              onChange={(e) => setGameName(e.target.value)}
            />
            <span className="hash">#</span>
            <input
              placeholder="Tag"
              value={tagLine}
              onChange={(e) => setTagLine(e.target.value)}
              className="tag"
            />
            <button
              onClick={lookup}
              disabled={busy || !gameName.trim() || !tagLine.trim()}
            >
              {busy ? "Loading…" : "Lookup"}
            </button>
          </div>
        </>
      )}
      {error && <p className="error">{error}</p>}
      {badgeError && (
        <p className="error">
          Badge sync failed: {badgeError}
        </p>
      )}
      {matches.length > 0 && (
        <MatchHistoryStats
          matches={matches}
          onSelectPlayer={onSelectPlayer}
        />
      )}
      {matches.length > 0 && (
        <div className="match-row-list">
          {groupMatchesByDay(matches).map((group) => (
            <section key={group.key} className="match-day-group">
              <header className="match-day-separator">
                <span className="match-day-label">{group.label}</span>
                <span className="match-day-wl">
                  <span className="match-day-w">{group.wins}W</span>
                  <span className="match-day-sep">/</span>
                  <span className="match-day-l">{group.losses}L</span>
                </span>
              </header>
              {group.matches.map((m) => (
                <MatchRow
                  key={m.matchId}
                  match={m}
                  onSelectPlayer={onSelectPlayer}
                  onOpenBrief={
                    onOpenBrief
                      ? () =>
                          onOpenBrief(
                            m.matchId,
                            puuid ?? identity?.puuid,
                            identity?.region,
                          )
                      : undefined
                  }
                />
              ))}
            </section>
          ))}
          <div
            ref={sentinelRef}
            className="match-history-sentinel"
            aria-hidden
          />
          {loadingMore ? (
            <p className="muted match-history-loading-more">
              Loading older matches…
            </p>
          ) : null}
          {!hasMore && matches.length > MATCH_PAGE_SIZE ? (
            <p className="muted match-history-loading-more">
              End of recent match history
            </p>
          ) : null}
        </div>
      )}
      {hideLookupForm && !busy && !error && matches.length === 0 && puuid && (
        <p className="muted">No recent matches found.</p>
      )}
    </section>
  );
  },
);
