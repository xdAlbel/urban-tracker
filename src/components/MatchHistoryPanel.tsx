import { useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { evaluateAndPersistMatchBadges } from "../lib/evaluateBadges";
import { roleFromParticipant } from "../lib/matchRoles";
import { riotIdFromMatchParticipant } from "../lib/riotIdFromMatch";
import { api } from "../lib/tauri";
import type { SummonerInfo } from "../lib/types";
import { summonerRiotId } from "../lib/types";
import {
  urbanRiotLookupAccount,
  urbanRiotMatch,
  urbanRiotMatchIds,
  type UrbanBadgeAward,
  type UrbanRiotOpts,
} from "../lib/urbanApi";
import { MatchHistoryStats } from "./MatchHistoryStats";
import { MatchRow } from "./MatchRow";

async function riotOptsFromSettings(): Promise<UrbanRiotOpts> {
  const s = await api.getSettings();
  return {
    baseUrl: (s.urbanApiBaseUrl || "").trim(),
    apiKey: (s.urbanApiKey || "").trim(),
    region: s.region || "euw1",
    routing: s.routing || "europe",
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
  goldEarned?: number;
  doubleKills?: number;
  tripleKills?: number;
  quadraKills?: number;
  pentaKills?: number;
  /** Urban badges earned in this match (from API, not recomputed). */
  badges?: UrbanBadgeAward[];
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
  onMatchesLoaded?: (matches: MatchSummary[]) => void;
  /** Riot ID harvested from Match-V5 participants (fills missing #tag). */
  onIdentityResolved?: (partial: SummonerInfo) => void;
  /** Open another player's profile from a roster name (no prefetch). */
  onSelectPlayer?: (player: SummonerInfo) => void;
};

function friendlyRiotError(err: unknown): string {
  const raw = String(err);
  if (/RIOT_API_KEY is not configured/i.test(raw)) {
    return "Urban API has no Riot key configured (RIOT_API_KEY on the server).";
  }
  if (/Urban API base URL and API key/i.test(raw)) {
    return "Set Urban API base URL and API key in Settings to load match history.";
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

/**
 * In-progress role-quest trackers (CDragon). Completed games put a reward /
 * boots / Unleashed TP in `roleBoundItem` - many rewards are still 12xx, so
 * a blanket 1200–1299 check wrongly marks them incomplete.
 */
const ROLE_QUEST_IN_PROGRESS_IDS = new Set([
  1090, // Quest: Top
  1091, // Quest: Mid
  1092, // Quest: Bot
  1093, // Quest: Support
  1094, // Quest: Jungle
  1200, // Top Lane Quest
  1201, // Mid Lane Quest
  1202, // Bot Lane Quest
  1203, // Support Quest
  1204, // Jungle Quest
  1222, // Top Lane Quest (alt)
]);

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
    if (match.win === true) group.wins += 1;
    else if (match.win === false) group.losses += 1;
  }

  return groups;
}

export function MatchHistoryPanel({
  identity = null,
  trustPuuid = false,
  title = "Match History",
  hideLookupForm = false,
  onMatchesLoaded,
  onIdentityResolved,
  onSelectPlayer,
}: Props) {
  const riotId = summonerRiotId(identity);
  const [gameName, setGameName] = useState(riotId?.gameName ?? "");
  const [tagLine, setTagLine] = useState(riotId?.tagLine ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [badgeError, setBadgeError] = useState<string | null>(null);
  const [puuid, setPuuid] = useState<string | null>(null);
  const [matches, setMatches] = useState<MatchSummary[]>([]);
  const lastAutoKey = useRef<string>("");
  const onMatchesLoadedRef = useRef(onMatchesLoaded);
  onMatchesLoadedRef.current = onMatchesLoaded;
  const onIdentityResolvedRef = useRef(onIdentityResolved);
  onIdentityResolvedRef.current = onIdentityResolved;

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
      const riotOpts = await riotOptsFromSettings();
      const account = await urbanRiotLookupAccount(riotOpts, name, tag);
      const id = String(account.puuid ?? "");
      if (id) return id;
    }
    throw new Error("Need Riot ID (name#tag) or puuid to load matches");
  }

  async function loadFor(opts: {
    puuid?: string;
    gameName?: string;
    tagLine?: string;
    /** Bypass 60m match-id cache and pull fresh IDs from Riot. */
    force?: boolean;
  }) {
    setBusy(true);
    setError(null);
    setBadgeError(null);
    setMatches([]);
    try {
      const id = await resolvePuuid(opts);
      setPuuid(id);

      const riotOpts = await riotOptsFromSettings();
      const ids = await urbanRiotMatchIds(
        riotOpts,
        id,
        20,
        Boolean(opts.force),
      );
      const details: MatchSummary[] = [];
      const rawMatches: Array<{
        matchId: string;
        raw: Record<string, unknown>;
      }> = [];
      for (const matchId of ids) {
        try {
          const m = await urbanRiotMatch(riotOpts, matchId);
          rawMatches.push({ matchId, raw: m });
          const info = m.info as Record<string, unknown> | undefined;
          const participants =
            (info?.participants as Array<Record<string, unknown>>) ?? [];
          const me =
            participants.find((p) => p.puuid === id) ?? participants[0];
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
          const roster: MatchParticipant[] = participants
            .slice()
            .sort(
              (a, b) =>
                Number(a.participantId ?? 0) - Number(b.participantId ?? 0),
            )
            .map((p) => mapParticipant(p, id));

          details.push({
            matchId,
            champion: String(me?.championName ?? "-"),
            win: Boolean(me?.win),
            kills,
            deaths,
            assists,
            kda: `${kills}/${deaths}/${assists}`,
            role,
            queue: Number(info?.queueId ?? 0),
            gameDuration: Number(info?.gameDuration ?? 0),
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
          });
        } catch {
          details.push({ matchId });
        }
      }

      // Fill header #tag from Match-V5 when present (Account-V1 fallback lives in badge sync)
      const fromMatch = riotIdFromMatchParticipant(id, rawMatches);
      const resolvedGameName =
        fromMatch?.gameName ||
        opts.gameName?.trim() ||
        identity?.gameName?.trim() ||
        "";
      const resolvedTagLine =
        fromMatch?.tagLine ||
        opts.tagLine?.trim() ||
        identity?.tagLine?.trim() ||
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

      // Show history immediately - badge sync must not block the list
      setMatches(details);
      onMatchesLoadedRef.current?.(details);
      setBusy(false);

      try {
        const badgeMap = await evaluateAndPersistMatchBadges({
          identity: {
            ...(identity ?? {}),
            puuid: id,
            gameName: resolvedGameName || identity?.gameName,
            tagLine: resolvedTagLine || identity?.tagLine,
          },
          apiPuuid: id,
          rawMatches,
        });
        const withBadges = details.map((m) => ({
          ...m,
          badges: badgeMap[String(m.matchId).trim()] ?? [],
        }));
        setMatches(withBadges);
        onMatchesLoadedRef.current?.(withBadges);
      } catch (e) {
        console.warn("Badge evaluation skipped", e);
        setBadgeError(String(e));
        const withEmpty = details.map((m) => ({
          ...m,
          badges: [] as UrbanBadgeAward[],
        }));
        setMatches(withEmpty);
        onMatchesLoadedRef.current?.(withEmpty);
      }
      return;
    } catch (e) {
      setError(friendlyRiotError(e));
      onMatchesLoadedRef.current?.([]);
    } finally {
      setBusy(false);
    }
  }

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

  return (
    <section className="match-history">
      {(title || busy || hideLookupForm) && (
        <div className="match-history-header">
          {title ? <h2>{title}</h2> : <span />}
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
              <RefreshCw size={15} strokeWidth={2} aria-hidden />
              Refresh
            </button>
          </div>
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
      {matches.length > 0 && <MatchHistoryStats matches={matches} />}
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
                />
              ))}
            </section>
          ))}
        </div>
      )}
      {hideLookupForm && !busy && !error && matches.length === 0 && puuid && (
        <p className="muted">No recent matches found.</p>
      )}
    </section>
  );
}
