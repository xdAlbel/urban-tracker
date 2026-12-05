import { useEffect, useState } from "react";
import { Clock } from "lucide-react";
import { URBAN_API_BASE_URL } from "../lib/apiConfig";
import {
  championIconUrl,
  championNameFromId,
  masteryCrestUrl,
  masteryMarkUrl,
} from "../lib/ddragon";
import { formatCompact } from "../lib/championTier";
import { canonicalizePlatformRegion, routingForRegion } from "../lib/regions";
import { api } from "../lib/tauri";
import type { SummonerInfo } from "../lib/types";
import { summonerRiotId } from "../lib/types";
import {
  urbanRiotChampionMasteries,
  urbanRiotLookupAccount,
  type UrbanRiotOpts,
} from "../lib/urbanApi";
import { GameTooltip } from "./GameTooltip";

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

export type ChampionMastery = {
  championId: number;
  championLevel: number;
  championPoints: number;
  lastPlayTime: number;
  championPointsSinceLastLevel: number;
  championPointsUntilNextLevel: number;
  tokensEarned: number;
  /** Marks required to advance (new mastery system). */
  markRequiredForNextLevel: number;
  chestGranted?: boolean;
};

type Props = {
  identity?: SummonerInfo | null;
  /** When true, identity.puuid is Match-V5 / Riot API - skip name#tag lookup. */
  trustPuuid?: boolean;
  onBusyChange?: (busy: boolean) => void;
};

function friendlyRiotError(err: unknown): string {
  const raw = String(err);
  if (/RIOT_API_KEY is not configured/i.test(raw)) {
    return "Urban API has no Riot key configured (RIOT_API_KEY on the server).";
  }
  if (/Invalid or missing x-api-key|401/i.test(raw)) {
    return "Urban API rejected this client request.";
  }
  if (/decrypt/i.test(raw)) {
    return "Could not resolve summoner for Riot API (check region in Settings and Riot ID). LCU puuids cannot be used directly.";
  }
  if (/invalid\/expired api key|403|not set/i.test(raw)) {
    return "Riot rejected the request (server RIOT_API_KEY invalid, or region/routing mismatch).";
  }
  return raw;
}

/**
 * Clicked players: use Match-V5 puuid directly.
 * Own LCU profile: resolve via Account-V1 name#tag (LCU puuid is not API-safe).
 */
async function resolveApiPuuid(
  identity: SummonerInfo | null | undefined,
  trustPuuid: boolean,
  riotOpts: UrbanRiotOpts,
): Promise<string> {
  if (trustPuuid) {
    const preferred = identity?.puuid?.trim() ?? "";
    if (preferred) return preferred;
  }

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
  throw new Error("Need Riot ID (name#tag) to load mastery");
}

function relativePlayed(ms: number): string {
  if (!ms || !Number.isFinite(ms)) return "-";
  const diff = Date.now() - ms;
  if (diff < 0) return "Just now";
  const mins = Math.floor(diff / 60000);
  if (mins < 60) return mins <= 1 ? "1 min ago" : mins + " min ago";
  const hours = Math.floor(mins / 60);
  if (hours < 24) return hours === 1 ? "1 hour ago" : hours + " hours ago";
  const days = Math.floor(hours / 24);
  if (days === 1) return "Yesterday";
  if (days < 7) return days + " days ago";
  if (days < 30) {
    const weeks = Math.floor(days / 7);
    return weeks === 1 ? "1 week ago" : weeks + " weeks ago";
  }
  const months = Math.floor(days / 30);
  if (months < 12) {
    return months === 1 ? "1 month ago" : months + " months ago";
  }
  const years = Math.floor(days / 365);
  return years === 1 ? "1 year ago" : years + " years ago";
}

function parseMasteries(raw: unknown): ChampionMastery[] {
  if (!Array.isArray(raw)) return [];
  const rows: ChampionMastery[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const e = entry as Record<string, unknown>;
    const championId = Number(e.championId ?? 0);
    if (!championId) continue;
    const level = Number(e.championLevel ?? 0);
    const markRequired = Number(e.markRequiredForNextLevel ?? 0);
    // Fallback for older payloads without markRequiredForNextLevel
    const requiredFallback =
      level >= 10 ? 2 : level >= 5 ? 1 : 0;
    rows.push({
      championId,
      championLevel: level,
      championPoints: Number(e.championPoints ?? 0),
      lastPlayTime: Number(e.lastPlayTime ?? 0),
      championPointsSinceLastLevel: Number(
        e.championPointsSinceLastLevel ?? 0,
      ),
      championPointsUntilNextLevel: Number(
        e.championPointsUntilNextLevel ?? 0,
      ),
      tokensEarned: Number(e.tokensEarned ?? 0),
      markRequiredForNextLevel:
        markRequired > 0 ? markRequired : requiredFallback,
      chestGranted: Boolean(e.chestGranted),
    });
  }
  rows.sort((a, b) => b.championPoints - a.championPoints);
  return rows;
}

function MasteryTipBody({
  pointsUntilNext,
  earned,
  required,
}: {
  pointsUntilNext: number;
  earned: number;
  required: number;
}) {
  const owned = Math.max(0, earned);
  const missing = Math.max(0, required - owned);
  const markSrc = masteryMarkUrl();
  const nextLine =
    pointsUntilNext > 0
      ? formatCompact(pointsUntilNext) + " points to next level"
      : missing > 0
        ? "Enough points - need marks of mastery"
        : "Max mastery progress for this level.";

  return (
    <div className="mastery-tip-body">
      <div>{nextLine}</div>
      {(owned > 0 || missing > 0) && (
        <div className="mastery-tip-marks">
          {owned > 0 && (
            <span className="mastery-tip-owned">
              <img src={markSrc} alt="" width={18} height={18} />
              {owned > 1 ? <span>×{owned}</span> : null}
            </span>
          )}
          {Array.from({ length: missing }, (_, i) => (
            <span key={i} className="mastery-mark-empty" aria-hidden />
          ))}
        </div>
      )}
    </div>
  );
}

export function MasteryTab({
  identity,
  trustPuuid = false,
  onBusyChange,
}: Props) {
  const [rows, setRows] = useState<ChampionMastery[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const riotId = summonerRiotId(identity);
  const identityKey = trustPuuid
    ? `puuid:${identity?.puuid ?? ""}`
    : `${riotId?.gameName ?? ""}#${riotId?.tagLine ?? ""}|${identity?.puuid ?? ""}`;

  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);

  useEffect(() => () => onBusyChange?.(false), [onBusyChange]);

  useEffect(() => {
    if (!riotId && !identity?.puuid?.trim()) {
      setRows([]);
      setError("No Riot ID available for this summoner.");
      return;
    }

    let cancelled = false;
    (async () => {
      setBusy(true);
      setError(null);
      try {
        const riotOpts = await riotOptsFromSettings(identity?.region);
        const id = await resolveApiPuuid(identity, trustPuuid, riotOpts);
        const raw = await urbanRiotChampionMasteries(riotOpts, id);
        if (cancelled) return;
        setRows(parseMasteries(raw));
      } catch (e) {
        if (cancelled) return;
        setRows([]);
        setError(friendlyRiotError(e));
      } finally {
        if (!cancelled) setBusy(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [identityKey]);

  if (!riotId && !identity?.puuid?.trim()) {
    return (
      <p className="muted">Connect with a valid Riot ID to load mastery.</p>
    );
  }

  if (busy && rows.length === 0) {
    return null;
  }

  if (error && rows.length === 0) {
    return <p className="error">{error}</p>;
  }

  if (rows.length === 0) {
    return <p className="muted">No champion mastery data found.</p>;
  }

  return (
    <section className="mastery-list">
      <div className="mastery-grid">
        {rows.map((m) => {
          const icon = championIconUrl(m.championId);
          const name = championNameFromId(m.championId) ?? "";
          const until = Math.max(0, m.championPointsUntilNextLevel);
          const nextTip = {
            title: name || "Mastery",
            body: (
              <MasteryTipBody
                pointsUntilNext={until}
                earned={m.tokensEarned}
                required={m.markRequiredForNextLevel}
              />
            ),
          };
          return (
            <article key={m.championId} className="mastery-tile">
              <GameTooltip content={nextTip}>
                <div className="mastery-tile-art">
                  {icon ? (
                    <img
                      className="mastery-tile-champ"
                      src={icon}
                      alt={name}
                      width={64}
                      height={64}
                    />
                  ) : (
                    <span className="mastery-icon-empty" />
                  )}
                  <div className="mastery-level">
                    <img
                      className="mastery-crest"
                      src={masteryCrestUrl(m.championLevel)}
                      alt={"Mastery " + m.championLevel}
                      width={56}
                      height={56}
                    />
                    <span className="mastery-level-num">
                      {m.championLevel}
                    </span>
                  </div>
                </div>
              </GameTooltip>

              <div className="mastery-tile-points">
                <strong>{formatCompact(m.championPoints)}</strong>
                <span className="muted">points</span>
              </div>

              <span
                className="muted mastery-tile-played"
                title="Last played"
              >
                <Clock size={14} strokeWidth={2} aria-hidden />
                {relativePlayed(m.lastPlayTime)}
              </span>
            </article>
          );
        })}
      </div>
    </section>
  );
}
