import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RefreshCw, X } from "lucide-react";
import { URBAN_API_BASE_URL } from "../lib/apiConfig";
import { formatCompact } from "../lib/championTier";
import {
  abilityIconUrl,
  abilityTip,
  championDisplayNameFromId,
  championIconUrl,
  championSplashUrl,
  itemIconUrl,
  itemTip,
  loadChampionAbilities,
  runeTip,
} from "../lib/ddragon";
import { evaluateAndPersistMatchBadges } from "../lib/evaluateBadges";
import { queueLabel } from "../lib/queueNames";
import { canonicalizePlatformRegion, routingForRegion } from "../lib/regions";
import type { AppSettings, SummonerInfo } from "../lib/types";
import { summonerRiotId } from "../lib/types";
import {
  urbanGetMatchBadges,
  urbanRiotLookupAccount,
  urbanRiotMatch,
  urbanRiotMatchBrief,
  urbanRiotMatchIds,
  type BriefParticipant,
  type BriefTimelinePoint,
  type PostMatchBriefResponse,
  type UrbanBadgeAward,
  type UrbanRiotOpts,
} from "../lib/urbanApi";
import { GameTooltip } from "./GameTooltip";
import { ItemIcon } from "./ItemIcon";
import { RuneIcon } from "./RuneIcon";
import { ROLE_ICONS, SpellIcon } from "./TeamPlayerCell";

export type PostGameTarget = {
  matchId: string | null;
  puuid?: string;
  region?: string;
  triggeredAt: number;
};

type Props = {
  target: PostGameTarget | null;
  ownSummoner: SummonerInfo | null;
  settings: AppSettings;
  /** "postgame" runs after a real match ends; "history" is a lightweight past-match view. */
  mode?: "postgame" | "history";
  dismissLabel?: string;
  onOpenPlayer?: (player: SummonerInfo) => void;
  onOpenChampion?: (championId: number) => void;
  onDismiss?: () => void;
};

type BriefTab = "scoreboard" | "combat" | "economy" | "timeline";
type CombatMetric = "damage" | "taken" | "objectives" | "support" | "cc";

const RETRY_DELAYS_MS = [2500, 3500, 4500, 5500, 6500, 8000];
const SKILL_ROWS = ["Q", "W", "E", "R"] as const;
const BRIEF_CACHE_MAX = 4;
const briefCache = new Map<string, PostMatchBriefResponse>();

function setBriefCache(key: string, value: PostMatchBriefResponse) {
  if (briefCache.has(key)) briefCache.delete(key);
  briefCache.set(key, value);
  while (briefCache.size > BRIEF_CACHE_MAX) {
    const oldest = briefCache.keys().next().value;
    if (oldest === undefined) break;
    briefCache.delete(oldest);
  }
}

function fmtDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return "-";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

function fmtSigned(n: number, suffix = ""): string {
  const rounded = Math.round(n);
  if (rounded === 0) return `0${suffix}`;
  return `${rounded > 0 ? "+" : ""}${rounded.toLocaleString()}${suffix}`;
}

function fmtSignedCompact(n: number): string {
  const abs = Math.abs(n);
  const sign = n > 0 ? "+" : n < 0 ? "-" : "";
  if (abs >= 1000) return `${sign}${(abs / 1000).toFixed(1)}k`;
  return `${sign}${Math.round(abs)}`;
}

function fmtTimeDead(sec: number): string {
  if (!sec || sec <= 0) return "0s";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

function fmtRelativeStart(ts: number): string {
  if (!ts || !Number.isFinite(ts)) return "";
  const mins = Math.max(0, Math.floor((Date.now() - ts) / 60000));
  if (mins < 2) return "Just finished";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

function GoldDiffChart({
  points,
  mode,
}: {
  points: BriefTimelinePoint[];
  mode: "team" | "lane";
}) {
  const series = useMemo(() => {
    const out: Array<{ min: number; val: number }> = [];
    for (const pt of points) {
      if (mode === "team") {
        out.push({ min: pt.min, val: pt.goldDiff });
      } else if (pt.myGold != null && pt.oppGold != null) {
        out.push({ min: pt.min, val: pt.myGold - pt.oppGold });
      }
    }
    return out;
  }, [points, mode]);

  if (series.length < 2) {
    return <p className="muted">No timeline curve available for this match.</p>;
  }

  const W = 560;
  const H = 170;
  const padL = 44;
  const padR = 14;
  const padT = 16;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const maxMin = Math.max(series[series.length - 1]!.min, 1);
  const rawAbs = Math.max(...series.map((p) => Math.abs(p.val)), 1000);
  const maxAbs = Math.ceil(rawAbs / 1000) * 1000;

  const xOf = (min: number) => padL + (min / maxMin) * plotW;
  const yOf = (val: number) =>
    padT + plotH / 2 - (val / maxAbs) * (plotH / 2);
  const zeroY = yOf(0);

  const linePath = series
    .map((p, i) => `${i === 0 ? "M" : "L"}${xOf(p.min).toFixed(1)},${yOf(p.val).toFixed(1)}`)
    .join(" ");

  const areaPath =
    `${linePath} L${xOf(series[series.length - 1]!.min).toFixed(1)},${zeroY.toFixed(1)} ` +
    `L${xOf(series[0]!.min).toFixed(1)},${zeroY.toFixed(1)} Z`;

  const last = series[series.length - 1]!;
  const ticks = [0, Math.round(maxMin / 3), Math.round((maxMin * 2) / 3), maxMin];
  const clipId = `brief-clip-${mode}`;

  return (
    <div className="brief-chart-wrap">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="brief-chart-svg"
        role="img"
        aria-label={mode === "team" ? "Team gold difference over time" : "Lane gold difference over time"}
      >
        <defs>
          <clipPath id={`${clipId}-pos`}>
            <rect x={padL} y={padT} width={plotW} height={zeroY - padT} />
          </clipPath>
          <clipPath id={`${clipId}-neg`}>
            <rect x={padL} y={zeroY} width={plotW} height={padT + plotH - zeroY} />
          </clipPath>
        </defs>

        {/* Horizontal grid lines */}
        <line x1={padL} y1={padT} x2={W - padR} y2={padT} className="brief-chart-grid" />
        <line x1={padL} y1={zeroY} x2={W - padR} y2={zeroY} className="brief-chart-zero" />
        <line x1={padL} y1={padT + plotH} x2={W - padR} y2={padT + plotH} className="brief-chart-grid" />

        {/* Y axis labels */}
        <text x={padL - 6} y={padT + 4} textAnchor="end" className="brief-chart-axis">
          +{(maxAbs / 1000).toFixed(0)}k
        </text>
        <text x={padL - 6} y={zeroY + 4} textAnchor="end" className="brief-chart-axis">
          0
        </text>
        <text x={padL - 6} y={padT + plotH + 4} textAnchor="end" className="brief-chart-axis">
          -{(maxAbs / 1000).toFixed(0)}k
        </text>

        {/* Positive & negative shaded fills */}
        <path d={areaPath} className="brief-chart-fill-pos" clipPath={`url(#${clipId}-pos)`} />
        <path d={areaPath} className="brief-chart-fill-neg" clipPath={`url(#${clipId}-neg)`} />

        {/* Positive & negative stroke lines */}
        <path d={linePath} className="brief-chart-line-pos" clipPath={`url(#${clipId}-pos)`} />
        <path d={linePath} className="brief-chart-line-neg" clipPath={`url(#${clipId}-neg)`} />

        {/* End dot */}
        <circle
          cx={xOf(last.min)}
          cy={yOf(last.val)}
          r={4}
          className={last.val >= 0 ? "brief-chart-dot-pos" : "brief-chart-dot-neg"}
        />

        {/* X axis ticks */}
        {ticks.map((m, idx) => (
          <text
            key={`${m}-${idx}`}
            x={xOf(m)}
            y={H - 6}
            textAnchor={idx === 0 ? "start" : idx === ticks.length - 1 ? "end" : "middle"}
            className="brief-chart-axis"
          >
            {m}m
          </text>
        ))}
      </svg>
    </div>
  );
}

function DuelRow({
  label,
  myVal,
  oppVal,
  myText,
  oppText,
  diffText,
  positiveGood = true,
}: {
  label: string;
  myVal: number;
  oppVal: number;
  myText: string;
  oppText: string;
  diffText?: string;
  positiveGood?: boolean;
}) {
  const total = Math.max(myVal + oppVal, 1);
  const myPct = Math.max(4, Math.min(96, (myVal / total) * 100));
  const diff = myVal - oppVal;
  const isGood = positiveGood ? diff > 0 : diff < 0;
  const isBad = positiveGood ? diff < 0 : diff > 0;
  return (
    <div className="brief-duel-row">
      <div className="brief-duel-nums">
        <strong className={isGood ? "is-accent" : undefined}>{myText}</strong>
        <span className="brief-duel-label muted">
          {label}
          {diffText ? (
            <span
              className={`brief-duel-diff${isGood ? " is-accent" : isBad ? " is-danger" : ""}`}
            >
              {" "}
              ({diffText})
            </span>
          ) : null}
        </span>
        <strong className={isBad ? "is-danger" : "muted"}>{oppText}</strong>
      </div>
      <div className="brief-duel-bar">
        <span className="brief-duel-bar-ally" style={{ width: `${myPct}%` }} />
        <span
          className="brief-duel-bar-enemy"
          style={{ width: `${100 - myPct}%` }}
        />
      </div>
    </div>
  );
}

function PlayerSkillMatrix({
  championId,
  slots,
}: {
  championId: number;
  slots: string[];
}) {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setReady(Boolean(abilityIconUrl(championId, "Q")));
    void loadChampionAbilities(championId).then(() => {
      if (!cancelled) setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [championId]);

  if (slots.length === 0) {
    return <p className="muted">No skill level-up data available.</p>;
  }

  return (
    <div
      className="skill-order-board brief-skill-board"
      style={{
        gridTemplateColumns: `auto repeat(${slots.length}, minmax(0, 1fr))`,
      }}
    >
      {SKILL_ROWS.map((row) => {
        const src = ready ? abilityIconUrl(championId, row) : "";
        const tip = ready ? abilityTip(championId, row) : null;
        return [
          <div key={`${row}-lbl`} className="skill-order-row-icon brief-skill-row-icon">
            {src ? (
              tip ? (
                <GameTooltip content={tip}>
                  <img src={src} alt={row} width={28} height={28} className="brief-skill-icon" />
                </GameTooltip>
              ) : (
                <img src={src} alt={row} width={28} height={28} className="brief-skill-icon" />
              )
            ) : (
              <span className="brief-skill-fallback">{row}</span>
            )}
            <span className="skill-order-ability-name">{row}</span>
          </div>,
          ...slots.map((s, idx) => (
            <div
              key={`${row}-${idx}`}
              className={`skill-order-cell brief-skill-cell${s === row ? " is-filled" : ""}`}
            >
              {s === row ? idx + 1 : null}
            </div>
          )),
        ];
      })}
    </div>
  );
}

export function PostMatchBrief({
  target,
  ownSummoner,
  settings,
  mode = "postgame",
  dismissLabel = "Close brief",
  onOpenPlayer,
  onOpenChampion,
  onDismiss,
}: Props) {
  const [brief, setBrief] = useState<PostMatchBriefResponse | null>(null);
  const [badges, setBadges] = useState<UrbanBadgeAward[]>([]);
  const [loading, setLoading] = useState(true);
  const [retryCount, setRetryCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<BriefTab>("scoreboard");
  const [combatMetric, setCombatMetric] = useState<CombatMetric>("damage");
  const [inspectedPuuid, setInspectedPuuid] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const retryTimerRef = useRef<number | undefined>(undefined);
  const genRef = useRef(0);
  const ownSummonerRef = useRef(ownSummoner);
  ownSummonerRef.current = ownSummoner;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const effectiveRegion = canonicalizePlatformRegion(
    target?.region || ownSummoner?.region || settings.region || "euw1",
  );
  const effectiveRouting = routingForRegion(effectiveRegion);

  const loadBrief = useCallback(
    async (attempt: number, force = false) => {
      const gen = ++genRef.current;
      window.clearTimeout(retryTimerRef.current);

      const targetMatchId = target?.matchId?.trim() || "";
      const targetPuuid = target?.puuid?.trim() || "";
      const cacheKey = targetMatchId
        ? `${effectiveRouting}:${targetMatchId}:${targetPuuid}`
        : "";
      const cached = !force && cacheKey ? briefCache.get(cacheKey) : undefined;

      if (cached) {
        setBrief(cached);
        setInspectedPuuid(cached.myPuuid);
        setLoading(false);
        setError(null);
        setRetryCount(0);
        if (cached.myPuuid) {
          void urbanGetMatchBadges(
            URBAN_API_BASE_URL,
            cached.myPuuid,
            cached.matchId,
          )
            .then((res) => {
              if (gen === genRef.current && res.processed) {
                setBadges(res.badges);
              }
            })
            .catch(() => undefined);
        }
        return;
      }

      if (attempt === 0) {
        setLoading(true);
        setError(null);
      }

      try {
        const riotOpts: UrbanRiotOpts = {
          baseUrl: URBAN_API_BASE_URL,
          region: effectiveRegion,
          routing: effectiveRouting,
        };

        let puuid = targetPuuid;
        if (!puuid) {
          const id = summonerRiotId(ownSummonerRef.current);
          if (id) {
            const acc = await urbanRiotLookupAccount(
              riotOpts,
              id.gameName,
              id.tagLine,
            );
            if (gen !== genRef.current) return;
            puuid = String(acc.puuid ?? "").trim();
          }
        }

        let matchId = targetMatchId;
        if (!matchId && puuid) {
          const ids = await urbanRiotMatchIds(riotOpts, puuid, 1, true, 0);
          if (gen !== genRef.current) return;
          matchId = ids[0] ?? "";
        }

        if (!matchId) {
          throw new Error("Could not determine the finished match ID yet.");
        }

        const data = await urbanRiotMatchBrief(
          riotOpts,
          matchId,
          puuid || undefined,
          force,
        );
        if (gen !== genRef.current) return;

        setBriefCache(`${effectiveRouting}:${data.matchId}:${targetPuuid}`, data);
        setBrief(data);
        setInspectedPuuid(data.myPuuid);
        setLoading(false);
        setError(null);
        setRetryCount(0);

        // Fetch existing Urban Badges (tiny GET). Only evaluate raw Match-V5 once after a fresh game.
        const badgePuuid = data.myPuuid || puuid;
        if (badgePuuid) {
          void (async () => {
            try {
              const existing = await urbanGetMatchBadges(
                URBAN_API_BASE_URL,
                badgePuuid,
                data.matchId,
              );
              if (gen !== genRef.current) return;
              if (existing.processed) {
                setBadges(existing.badges);
                return;
              }
              if (mode !== "postgame") return;
              const rawMatch = await urbanRiotMatch(riotOpts, data.matchId);
              if (gen !== genRef.current) return;
              const mePart = data.participants.find((p) => p.puuid === badgePuuid);
              const badgeMap = await evaluateAndPersistMatchBadges({
                identity: mePart
                  ? {
                      puuid: badgePuuid,
                      gameName: mePart.riotIdGameName,
                      tagLine: mePart.riotIdTagLine,
                      displayName: mePart.displayName,
                      region: effectiveRegion,
                    }
                  : ownSummonerRef.current,
                apiPuuid: badgePuuid,
                rawMatches: [{ matchId: data.matchId, raw: rawMatch }],
                settings: {
                  ...settingsRef.current,
                  region: effectiveRegion,
                  routing: effectiveRouting,
                },
              });
              if (gen !== genRef.current) return;
              setBadges(badgeMap[data.matchId] ?? []);
            } catch {
              /* badges optional */
            }
          })();
        }
      } catch (err) {
        if (gen !== genRef.current) return;
        const msg = String(err);
        const likelyIndexing =
          mode === "postgame" &&
          /404|not found|determine the finished match/i.test(msg);
        if (likelyIndexing && attempt < RETRY_DELAYS_MS.length) {
          const delay = RETRY_DELAYS_MS[attempt]!;
          setRetryCount(attempt + 1);
          setLoading(true);
          retryTimerRef.current = window.setTimeout(() => {
            void loadBrief(attempt + 1, false);
          }, delay);
          return;
        }
        setLoading(false);
        setError(msg);
      }
    },
    [
      effectiveRegion,
      effectiveRouting,
      mode,
      target?.matchId,
      target?.puuid,
    ],
  );

  useEffect(() => {
    setBrief(null);
    setBadges([]);
    setRetryCount(0);
    setTab("scoreboard");
    void loadBrief(0, reloadNonce > 0);
    return () => {
      genRef.current += 1;
      window.clearTimeout(retryTimerRef.current);
    };
  }, [
    target?.matchId,
    target?.puuid,
    target?.triggeredAt,
    reloadNonce,
    loadBrief,
  ]);

  const me = useMemo(
    () => brief?.participants.find((p) => p.isMe) ?? brief?.participants[0] ?? null,
    [brief],
  );
  const opp = useMemo(
    () =>
      brief?.laneOpponentPuuid
        ? (brief.participants.find((p) => p.puuid === brief.laneOpponentPuuid) ??
          null)
        : null,
    [brief],
  );
  const allies = useMemo(
    () =>
      brief ? brief.participants.filter((p) => p.teamId === brief.myTeamId) : [],
    [brief],
  );
  const enemies = useMemo(
    () =>
      brief ? brief.participants.filter((p) => p.teamId !== brief.myTeamId) : [],
    [brief],
  );
  const inspected = useMemo(
    () =>
      brief?.participants.find((p) => p.puuid === inspectedPuuid) ?? me ?? null,
    [brief, inspectedPuuid, me],
  );

  function openPlayer(p: BriefParticipant) {
    onOpenPlayer?.({
      puuid: p.puuid,
      gameName: p.riotIdGameName,
      tagLine: p.riotIdTagLine || undefined,
      displayName: p.displayName,
      profileIconId: p.profileIconId || undefined,
      region: effectiveRegion,
    });
  }

  if (loading && !brief) {
    return (
      <section className="panel brief-loading-panel">
        <div className="brief-loading-head">
          <div className="brief-loading-title">
            <RefreshCw size={18} strokeWidth={2} className="is-spinning" aria-hidden />
            <h2>Post-Match Brief</h2>
          </div>
          {onDismiss ? (
            <button
              type="button"
              className="secondary brief-close-btn"
              onClick={onDismiss}
            >
              <X size={15} strokeWidth={2} aria-hidden />
              {dismissLabel}
            </button>
          ) : null}
        </div>
        <p className="muted">
          {retryCount > 0
            ? `Waiting for Riot to finalize match stats… (Attempt ${retryCount} of ${RETRY_DELAYS_MS.length})`
            : "Loading post-match analytics…"}
        </p>
        <div className="brief-loading-actions">
          <button
            type="button"
            className="secondary"
            onClick={() => setReloadNonce((n) => n + 1)}
          >
            Check now
          </button>
        </div>
      </section>
    );
  }

  if (error && !brief) {
    return (
      <section className="panel brief-loading-panel">
        <div className="brief-loading-head">
          <h2>Post-Match Brief</h2>
          {onDismiss ? (
            <button
              type="button"
              className="secondary brief-close-btn"
              onClick={onDismiss}
            >
              <X size={15} strokeWidth={2} aria-hidden />
              {dismissLabel}
            </button>
          ) : null}
        </div>
        <p className="error">{error}</p>
        <div className="brief-loading-actions">
          <button
            type="button"
            onClick={() => setReloadNonce((n) => n + 1)}
          >
            Retry
          </button>
        </div>
      </section>
    );
  }

  if (!brief || !me) return null;

  const splashUrl = championSplashUrl(me.championName, 0);
  const myChampIcon = championIconUrl(me.championId);
  const myRoleIcon = me.role ? ROLE_ICONS[me.role] : undefined;
  const resultTone = brief.remake
    ? "is-remake"
    : me.win
      ? "is-win"
      : "is-loss";
  const resultText = brief.remake ? "REMAKE" : me.win ? "VICTORY" : "DEFEAT";
  const patchLabel = brief.gameVersion.split(".").slice(0, 2).join(".");

  const maxMatchDmg = Math.max(
    ...brief.participants.map((p) => p.totalDamageDealtToChampions),
    1,
  );
  const maxMatchTaken = Math.max(
    ...brief.participants.map((p) => p.totalDamageTaken),
    1,
  );
  const maxMatchObj = Math.max(
    ...brief.participants.map(
      (p) => p.damageDealtToTurrets + p.damageDealtToObjectives,
    ),
    1,
  );
  const maxMatchSupport = Math.max(
    ...brief.participants.map(
      (p) => p.totalHeal + p.totalHealsOnTeammates + p.totalDamageShieldedOnTeammates,
    ),
    1,
  );
  const maxMatchCc = Math.max(
    ...brief.participants.map((p) => p.timeCCingOthers),
    1,
  );
  const maxMatchGold = Math.max(
    ...brief.participants.map((p) => p.goldEarned),
    1,
  );
  const maxMatchVis = Math.max(
    ...brief.participants.map((p) => p.visionScore),
    1,
  );

  const dmgSum = Math.max(
    me.physicalDamageDealtToChampions +
      me.magicDamageDealtToChampions +
      me.trueDamageDealtToChampions,
    1,
  );
  const physPct = Math.round((me.physicalDamageDealtToChampions / dmgSum) * 100);
  const magicPct = Math.round((me.magicDamageDealtToChampions / dmgSum) * 100);
  const truePct = Math.max(0, 100 - physPct - magicPct);

  const allyGoldDiff = brief.allyTeam.gold - brief.enemyTeam.gold;

  return (
    <div className="brief-page">
      {/* HERO BANNER - PLAYER FOCUSED */}
      <section className={`brief-hero ${resultTone}`}>
        {splashUrl ? (
          <div
            className="brief-hero-splash"
            style={{ backgroundImage: `url(${splashUrl})` }}
            aria-hidden
          />
        ) : null}
        <div className="brief-hero-fade" aria-hidden />

        <div className="brief-hero-inner">
          <div className="brief-hero-top">
            <div className="brief-hero-meta-line">
              <span className={`brief-result-tag ${resultTone}`}>
                {resultText}
              </span>
              {me.tag ? (
                <span className="brief-rank-pill is-top">{me.tag}</span>
              ) : (
                <span className="brief-rank-pill">#{me.matchRank} of 10</span>
              )}
              <span className="muted">
                {queueLabel(brief.queueId)} | {fmtDuration(brief.gameDuration)}
                {patchLabel ? ` | Patch ${patchLabel}` : ""}
                {brief.gameStartTimestamp
                  ? ` | ${fmtRelativeStart(brief.gameStartTimestamp)}`
                  : ""}
              </span>
            </div>

            {onDismiss ? (
              <div className="brief-hero-controls">
                <button
                  type="button"
                  className="secondary brief-close-btn"
                  onClick={onDismiss}
                >
                  <X size={15} strokeWidth={2} aria-hidden />
                  {dismissLabel}
                </button>
              </div>
            ) : null}
          </div>

          <div className="brief-hero-main">
            <div className="brief-hero-player">
              <button
                type="button"
                className="brief-hero-champ-btn"
                onClick={() => onOpenChampion?.(me.championId)}
                title={`View ${me.championName} build`}
              >
                {myChampIcon ? (
                  <img
                    src={myChampIcon}
                    alt={me.championName}
                    width={72}
                    height={72}
                    className="brief-hero-champ"
                  />
                ) : (
                  <span className="brief-hero-champ placeholder" />
                )}
                <span className="brief-hero-lvl">{me.champLevel}</span>
                {myRoleIcon ? (
                  <img
                    src={myRoleIcon}
                    alt={me.role}
                    className="brief-hero-role"
                  />
                ) : null}
              </button>

              <div className="brief-hero-identity">
                <div className="brief-hero-name-row">
                  <h2>
                    {championDisplayNameFromId(me.championId) ?? me.championName}
                  </h2>
                  <span className="muted">{me.displayName}</span>
                </div>
                <div className="brief-hero-kda-row">
                  <strong className="brief-hero-kda">
                    {me.kills} / <span className="is-danger">{me.deaths}</span> /{" "}
                    {me.assists}
                  </strong>
                  <span className="muted">
                    <strong>{me.kda.toFixed(1)}</strong> KDA |{" "}
                    <strong>{me.killParticipation}%</strong> KP |{" "}
                    <strong>{me.cs}</strong> CS ({me.csPerMin}/m)
                  </span>
                </div>
              </div>
            </div>

            <div className="brief-hero-loadout">
              <div className="brief-loadout-items">
                {[0, 1, 2, 3, 4, 5, 6].map((slot) => {
                  const id = me.items[slot] ?? 0;
                  return id > 0 ? (
                    <ItemIcon key={slot} itemId={id} size={34} />
                  ) : (
                    <span key={slot} className="brief-item-empty" />
                  );
                })}
                {me.roleBoundItem > 0 ? (
                  <ItemIcon itemId={me.roleBoundItem} size={34} />
                ) : null}
              </div>
              <div className="brief-loadout-spells">
                <SpellIcon spellId={me.spell1Id} size={28} />
                <SpellIcon spellId={me.spell2Id} size={28} />
              </div>
              <div className="brief-loadout-runes">
                <RuneIcon perkId={me.runes.primaryPerks[0] ?? 0} size={28} />
                <RuneIcon perkId={me.runes.secondaryStyleId} size={22} />
              </div>
            </div>
          </div>

          {brief.highlights.length > 0 || badges.length > 0 ? (
            <div className="brief-hero-tags">
              {brief.highlights.map((h) => (
                <GameTooltip
                  key={h.label}
                  content={{ title: h.label, body: h.detail }}
                >
                  <span
                    className={`match-badge-chip brief-highlight-badge ${
                      h.tone === "danger"
                        ? "is-neg"
                        : h.tone === "accent"
                          ? "is-pos"
                          : "is-neutral"
                    }`}
                  >
                    <span>{h.label}</span>
                    <span className="brief-highlight-detail">{h.detail}</span>
                  </span>
                </GameTooltip>
              ))}
              {badges.map((b) => (
                <GameTooltip
                  key={`${b.matchId}-${b.key}`}
                  content={{
                    title: b.title,
                    body: b.description || undefined,
                  }}
                >
                  <span
                    className={`match-badge-chip ${b.polarity === "negative" ? "is-neg" : "is-pos"}`}
                  >
                    {b.title}
                  </span>
                </GameTooltip>
              ))}
            </div>
          ) : null}
        </div>
      </section>

      {/* PLAYER FOCUS ROW: YOUR BREAKDOWN + LANE DUEL */}
      <div className="brief-focus-grid">
        <section className="brief-section brief-focus-card">
          <div className="champ-page-card-head">
            <span className="champ-page-section-title">Your Performance</span>
            <span className="champ-page-card-stat muted">
              Rank <strong>#{me.matchRank}</strong> overall |{" "}
              <strong>#{me.teamRank}</strong> on team
            </span>
          </div>

          <div className="brief-kpi-grid">
            <div className="brief-kpi-tile">
              <span className="brief-kpi-label muted">Damage to Champs</span>
              <strong className="brief-kpi-val is-accent">
                {formatCompact(me.totalDamageDealtToChampions)}
              </strong>
              <span className="brief-kpi-sub muted">
                {me.damageShare}% team | {me.damagePerMin.toLocaleString()} DPM
              </span>
            </div>

            <div className="brief-kpi-tile">
              <span className="brief-kpi-label muted">Gold &amp; Farm</span>
              <strong className="brief-kpi-val">
                {formatCompact(me.goldEarned)}
              </strong>
              <span className="brief-kpi-sub muted">
                {me.goldPerMin} GPM | {me.goldShare}% team | {me.damagePerGold} dmg/g
              </span>
            </div>

            <div className="brief-kpi-tile">
              <span className="brief-kpi-label muted">Damage Taken</span>
              <strong className="brief-kpi-val">
                {formatCompact(me.totalDamageTaken)}
              </strong>
              <span className="brief-kpi-sub muted">
                {me.damageTakenShare}% team | {formatCompact(me.damageSelfMitigated)} mitigated
              </span>
            </div>

            <div className="brief-kpi-tile">
              <span className="brief-kpi-label muted">Vision &amp; Wards</span>
              <strong className="brief-kpi-val">{me.visionScore}</strong>
              <span className="brief-kpi-sub muted">
                {me.visionPerMin}/m | {me.wardsPlaced}W / {me.wardsKilled}K |{" "}
                {me.controlWardsBought} pinks
              </span>
            </div>

            <div className="brief-kpi-tile">
              <span className="brief-kpi-label muted">Structures &amp; Obj</span>
              <strong className="brief-kpi-val">
                {formatCompact(me.damageDealtToObjectives)}
              </strong>
              <span className="brief-kpi-sub muted">
                {formatCompact(me.damageDealtToTurrets)} turret |{" "}
                {me.turretTakedowns} towers
                {me.turretPlatesTaken > 0 ? ` | ${me.turretPlatesTaken} plates` : ""}
              </span>
            </div>

            <div className="brief-kpi-tile">
              <span className="brief-kpi-label muted">Uptime &amp; Utility</span>
              <strong className="brief-kpi-val">
                {fmtTimeDead(me.totalTimeSpentDead)} dead
              </strong>
              <span className="brief-kpi-sub muted">
                {me.timeCCingOthers}s CC | {formatCompact(me.totalHeal)} heal
                {me.soloKills > 0 ? ` | ${me.soloKills} solo` : ""}
              </span>
            </div>
          </div>

          {brief.laningGanks ? (() => {
            const g = brief.laningGanks;
            const total = g.allyGanks + g.enemyGanks;
            const allyPct =
              total > 0 ? Math.round((g.allyGanks / total) * 100) : 50;
            const enemyPct = total > 0 ? 100 - allyPct : 50;
            const tipBody = g.isJungler
              ? `Ganks across all lanes from 2:00 to ${g.phaseEndMin}:00 (kills and active lane presence)`
              : `Jungler visits and gank kills in your lane from 2:00 to ${g.phaseEndMin}:00`;
            return (
              <div className="brief-ganks-group">
                <div className="brief-dmg-split-head">
                  <GameTooltip
                    content={{
                      title: `Laning Ganks (2:00 to ${g.phaseEndMin}:00)`,
                      body: tipBody,
                    }}
                  >
                    <span className="muted">
                      {g.isJungler ? "Laning Ganks (All Lanes)" : "Laning Ganks"} (0-{g.phaseEndMin}m)
                    </span>
                  </GameTooltip>
                  <span className="brief-ganks-legend">
                    <span className="is-accent">
                      {g.isJungler ? "You" : "Ally JG"} <strong>{g.allyGanks}</strong>
                      {g.allyGankKills > 0 ? ` (${g.allyGankKills}K)` : ""}
                    </span>
                    <span className="muted">|</span>
                    <span className="is-danger">
                      Enemy JG <strong>{g.enemyGanks}</strong>
                      {g.enemyGankKills > 0
                        ? ` (${g.enemyGankKills}${g.isJungler ? "K" : "D"})`
                        : ""}
                    </span>
                  </span>
                </div>
                <div className="brief-duel-bar">
                  {total > 0 ? (
                    <>
                      {g.allyGanks > 0 ? (
                        <span
                          className="brief-duel-bar-ally"
                          style={{ width: `${allyPct}%` }}
                        />
                      ) : null}
                      {g.enemyGanks > 0 ? (
                        <span
                          className="brief-duel-bar-enemy"
                          style={{ width: `${enemyPct}%` }}
                        />
                      ) : null}
                    </>
                  ) : (
                    <span className="brief-ganks-empty" />
                  )}
                </div>
              </div>
            );
          })() : null}

          <div className="brief-dmg-split">
            <div className="brief-dmg-split-head">
              <span className="muted">Damage mix</span>
              <span className="brief-dmg-split-legend">
                <span className="is-phys">
                  Phys {physPct}% ({formatCompact(me.physicalDamageDealtToChampions)})
                </span>
                <span className="is-magic">
                  Magic {magicPct}% ({formatCompact(me.magicDamageDealtToChampions)})
                </span>
                <span className="is-true">
                  True {truePct}% ({formatCompact(me.trueDamageDealtToChampions)})
                </span>
              </span>
            </div>
            <div className="brief-dmg-split-bar">
              {physPct > 0 ? (
                <span className="is-phys" style={{ width: `${physPct}%` }} />
              ) : null}
              {magicPct > 0 ? (
                <span className="is-magic" style={{ width: `${magicPct}%` }} />
              ) : null}
              {truePct > 0 ? (
                <span className="is-true" style={{ width: `${truePct}%` }} />
              ) : null}
            </div>
          </div>
        </section>

        <section className="brief-section brief-duel-card">
          <div className="champ-page-card-head">
            <span className="champ-page-section-title">
              {opp ? `Lane Matchup (${me.role || "Direct"})` : "Your Runes & Setup"}
            </span>
            {opp ? (
              <button
                type="button"
                className="linkish brief-duel-opp-link"
                onClick={() => openPlayer(opp)}
              >
                vs {opp.championName} ({opp.riotIdGameName})
              </button>
            ) : null}
          </div>

          {opp ? (
            <>
              <div className="brief-duel-vs-header">
                <div className="brief-duel-side">
                  {championIconUrl(me.championId) ? (
                    <img
                      src={championIconUrl(me.championId)}
                      alt={me.championName}
                      width={34}
                      height={34}
                    />
                  ) : null}
                  <div>
                    <strong>{me.championName}</strong>
                    <span className="muted">
                      {me.kills}/{me.deaths}/{me.assists}
                    </span>
                  </div>
                </div>
                <span className="brief-duel-vs-tag muted">VS</span>
                <div className="brief-duel-side is-right">
                  <div>
                    <strong>{opp.championName}</strong>
                    <span className="muted">
                      {opp.kills}/{opp.deaths}/{opp.assists}
                    </span>
                  </div>
                  {championIconUrl(opp.championId) ? (
                    <img
                      src={championIconUrl(opp.championId)}
                      alt={opp.championName}
                      width={34}
                      height={34}
                    />
                  ) : null}
                </div>
              </div>

              {brief.laneSplits.length > 0 ? (
                <div className="brief-splits-strip">
                  {brief.laneSplits.map((sp) => (
                    <div key={sp.min} className="brief-split-pill">
                      <span className="muted">@{sp.min}m</span>
                      <strong
                        className={
                          sp.goldDiff > 0
                            ? "is-accent"
                            : sp.goldDiff < 0
                              ? "is-danger"
                              : ""
                        }
                      >
                        {fmtSignedCompact(sp.goldDiff)}g
                      </strong>
                      <span className="muted">
                        {fmtSigned(sp.csDiff)} CS
                      </span>
                    </div>
                  ))}
                </div>
              ) : null}

              <div className="brief-duel-rows">
                <DuelRow
                  label="Gold"
                  myVal={me.goldEarned}
                  oppVal={opp.goldEarned}
                  myText={formatCompact(me.goldEarned)}
                  oppText={formatCompact(opp.goldEarned)}
                  diffText={fmtSignedCompact(me.goldEarned - opp.goldEarned)}
                />
                <DuelRow
                  label="Damage"
                  myVal={me.totalDamageDealtToChampions}
                  oppVal={opp.totalDamageDealtToChampions}
                  myText={formatCompact(me.totalDamageDealtToChampions)}
                  oppText={formatCompact(opp.totalDamageDealtToChampions)}
                  diffText={fmtSignedCompact(
                    me.totalDamageDealtToChampions -
                      opp.totalDamageDealtToChampions,
                  )}
                />
                <DuelRow
                  label="CS"
                  myVal={me.cs}
                  oppVal={opp.cs}
                  myText={`${me.cs} (${me.csPerMin}/m)`}
                  oppText={`${opp.cs} (${opp.csPerMin}/m)`}
                  diffText={fmtSigned(me.cs - opp.cs)}
                />
                <DuelRow
                  label="Vision"
                  myVal={me.visionScore}
                  oppVal={opp.visionScore}
                  myText={String(me.visionScore)}
                  oppText={String(opp.visionScore)}
                  diffText={fmtSigned(me.visionScore - opp.visionScore)}
                />
                <DuelRow
                  label="Turret Dmg"
                  myVal={me.damageDealtToTurrets}
                  oppVal={opp.damageDealtToTurrets}
                  myText={formatCompact(me.damageDealtToTurrets)}
                  oppText={formatCompact(opp.damageDealtToTurrets)}
                />
              </div>
            </>
          ) : (
            <div className="brief-runes-inline">
              <div className="brief-rune-group">
                <span className="muted">
                  {runeTip(me.runes.primaryStyleId)?.title ?? "Primary"}
                </span>
                <div className="brief-rune-row">
                  {me.runes.primaryPerks.map((id, i) => (
                    <RuneIcon key={`p-${id}-${i}`} perkId={id} size={i === 0 ? 38 : 30} />
                  ))}
                </div>
              </div>
              <div className="brief-rune-group">
                <span className="muted">
                  {runeTip(me.runes.secondaryStyleId)?.title ?? "Secondary"}
                </span>
                <div className="brief-rune-row">
                  <RuneIcon perkId={me.runes.secondaryStyleId} size={28} />
                  {me.runes.secondaryPerks.map((id, i) => (
                    <RuneIcon key={`s-${id}-${i}`} perkId={id} size={30} />
                  ))}
                </div>
              </div>
              {me.runes.statPerks.length > 0 ? (
                <div className="brief-rune-group">
                  <span className="muted">Shards</span>
                  <div className="brief-rune-row">
                    {me.runes.statPerks.map((id, i) => (
                      <RuneIcon key={`sh-${id}-${i}`} perkId={id} size={24} />
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          )}
        </section>
      </div>

      {/* TEAM OBJECTIVES & TOTALS STRIP */}
      <section className="brief-teams-summary">
        <div className="brief-team-side">
          <div className="brief-team-side-head">
            <strong className={brief.allyTeam.win ? "is-accent" : "is-danger"}>
              Your Team ({brief.allyTeam.win ? "Victory" : "Defeat"})
            </strong>
            <span className="brief-team-kda">
              {brief.allyTeam.kills} / {brief.allyTeam.deaths} /{" "}
              {brief.allyTeam.assists}
            </span>
          </div>
          <div className="brief-team-obj-row muted">
            <span>
              Gold <strong>{formatCompact(brief.allyTeam.gold)}</strong>
            </span>
            <span>
              Towers <strong>{brief.allyTeam.objectives.towers}</strong>
            </span>
            <span>
              Dragons <strong>{brief.allyTeam.objectives.dragons}</strong>
            </span>
            <span>
              Barons <strong>{brief.allyTeam.objectives.barons}</strong>
            </span>
            <span>
              Grubs <strong>{brief.allyTeam.objectives.voidGrubs}</strong>
            </span>
            <span>
              Herald <strong>{brief.allyTeam.objectives.riftHeralds}</strong>
            </span>
            {brief.allyTeam.objectives.atakhan > 0 ? (
              <span>
                Atakhan <strong>{brief.allyTeam.objectives.atakhan}</strong>
              </span>
            ) : null}
          </div>
        </div>

        <div className="brief-team-center">
          <strong
            className={
              allyGoldDiff >= 0 ? "is-accent" : "is-danger"
            }
          >
            {fmtSignedCompact(allyGoldDiff)}g
          </strong>
          <span className="muted">Team Gold Diff</span>
        </div>

        <div className="brief-team-side is-enemy">
          <div className="brief-team-side-head">
            <strong className={brief.enemyTeam.win ? "is-accent" : "is-danger"}>
              Enemy Team ({brief.enemyTeam.win ? "Victory" : "Defeat"})
            </strong>
            <span className="brief-team-kda">
              {brief.enemyTeam.kills} / {brief.enemyTeam.deaths} /{" "}
              {brief.enemyTeam.assists}
            </span>
          </div>
          <div className="brief-team-obj-row muted">
            <span>
              Gold <strong>{formatCompact(brief.enemyTeam.gold)}</strong>
            </span>
            <span>
              Towers <strong>{brief.enemyTeam.objectives.towers}</strong>
            </span>
            <span>
              Dragons <strong>{brief.enemyTeam.objectives.dragons}</strong>
            </span>
            <span>
              Barons <strong>{brief.enemyTeam.objectives.barons}</strong>
            </span>
            <span>
              Grubs <strong>{brief.enemyTeam.objectives.voidGrubs}</strong>
            </span>
            <span>
              Herald <strong>{brief.enemyTeam.objectives.riftHeralds}</strong>
            </span>
            {brief.enemyTeam.objectives.atakhan > 0 ? (
              <span>
                Atakhan <strong>{brief.enemyTeam.objectives.atakhan}</strong>
              </span>
            ) : null}
          </div>
        </div>
      </section>

      {/* DEEP DIVE TABS FOR ALL 10 PLAYERS + TIMELINE */}
      <nav className="profile-tabs brief-tabs" aria-label="Post-match sections">
        {(
          [
            ["scoreboard", "Scoreboard"],
            ["combat", "Damage & Combat"],
            ["economy", "Economy & Vision"],
            ["timeline", "Timeline & Builds"],
          ] as Array<[BriefTab, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={tab === id ? "active" : ""}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </nav>

      {tab === "scoreboard" ? (
        <div className="brief-scoreboard-wrap">
          {[
            { title: "Your Team", team: brief.allyTeam, list: allies, isAlly: true },
            { title: "Enemy Team", team: brief.enemyTeam, list: enemies, isAlly: false },
          ].map(({ title, team, list, isAlly }) => (
            <section key={title} className="brief-board-card">
              <div className="champ-page-card-head">
                <div className="champ-page-card-title-group">
                  <span className="champ-page-section-title">{title}</span>
                  <span
                    className={`brief-board-result ${team.win ? "is-accent" : "is-danger"}`}
                  >
                    {team.win ? "Victory" : "Defeat"}
                  </span>
                </div>
                <span className="champ-page-card-stat muted">
                  <strong>{team.kills}</strong> / {team.deaths} / {team.assists} |{" "}
                  <strong>{formatCompact(team.gold)}</strong> gold |{" "}
                  <strong>{formatCompact(team.damage)}</strong> dmg
                </span>
              </div>

              <div className="brief-board-cols brief-board-head muted">
                <span>Player</span>
                <span>KDA</span>
                <span>Damage</span>
                <span>Taken</span>
                <span>CS</span>
                <span>Gold</span>
                <span>Vision</span>
                <span>Items</span>
              </div>

              <div className="brief-board-rows">
                {list.map((p) => {
                  const icon = championIconUrl(p.championId);
                  const rIcon = p.role ? ROLE_ICONS[p.role] : undefined;
                  const dmgPct = Math.max(
                    3,
                    Math.round((p.totalDamageDealtToChampions / maxMatchDmg) * 100),
                  );
                  return (
                    <div
                      key={p.puuid || p.participantId}
                      className={`brief-board-cols brief-board-row${p.isMe ? " is-me" : ""}`}
                    >
                      <div className="brief-p-cell">
                        <span
                          className={`brief-p-rank${p.tag ? " is-top" : ""}`}
                          title={`Match rank #${p.matchRank} of 10`}
                        >
                          {p.tag ?? `#${p.matchRank}`}
                        </span>
                        <button
                          type="button"
                          className="brief-p-champ-btn"
                          onClick={() => onOpenChampion?.(p.championId)}
                          title={`Open ${p.championName} build`}
                        >
                          {icon ? (
                            <img src={icon} alt={p.championName} width={36} height={36} />
                          ) : (
                            <span className="item-empty" />
                          )}
                          <span className="brief-p-lvl">{p.champLevel}</span>
                          {rIcon ? (
                            <img src={rIcon} alt={p.role} className="brief-p-role" />
                          ) : null}
                        </button>
                        <div className="brief-p-spells">
                          <SpellIcon spellId={p.spell1Id} size={16} />
                          <SpellIcon spellId={p.spell2Id} size={16} />
                        </div>
                        <div className="brief-p-runes">
                          <RuneIcon perkId={p.runes.primaryPerks[0] ?? 0} size={18} />
                          <RuneIcon perkId={p.runes.secondaryStyleId} size={14} />
                        </div>
                        <div className="brief-p-names">
                          <button
                            type="button"
                            className={`brief-p-name-btn${p.isMe ? " is-me" : ""}`}
                            onClick={() => openPlayer(p)}
                          >
                            {p.riotIdGameName}
                          </button>
                          <span className="muted brief-p-champ-sub">
                            {p.championName}
                            {p.riotIdTagLine ? ` #${p.riotIdTagLine}` : ""}
                          </span>
                        </div>
                      </div>

                      <div className="brief-stat-cell">
                        <strong>
                          {p.kills}/{p.deaths}/{p.assists}
                        </strong>
                        <span className="muted">
                          {p.kda.toFixed(1)} | {p.killParticipation}% KP
                        </span>
                      </div>

                      <div className="brief-stat-cell brief-bar-cell">
                        <div className="brief-bar-top">
                          <strong>{formatCompact(p.totalDamageDealtToChampions)}</strong>
                          <span className="muted">{p.damageShare}%</span>
                        </div>
                        <div className="brief-mini-track">
                          <span
                            className={`brief-mini-fill${isAlly ? " is-ally" : " is-enemy"}`}
                            style={{ width: `${dmgPct}%` }}
                          />
                        </div>
                      </div>

                      <div className="brief-stat-cell">
                        <strong>{formatCompact(p.totalDamageTaken)}</strong>
                        <span className="muted">{p.damageTakenShare}%</span>
                      </div>

                      <div className="brief-stat-cell">
                        <strong>{p.cs}</strong>
                        <span className="muted">{p.csPerMin}/m</span>
                      </div>

                      <div className="brief-stat-cell">
                        <strong>{formatCompact(p.goldEarned)}</strong>
                        <span className="muted">{p.goldPerMin}/m</span>
                      </div>

                      <div className="brief-stat-cell">
                        <strong>{p.visionScore}</strong>
                        <span className="muted">
                          {p.wardsPlaced}/{p.wardsKilled}
                          {p.controlWardsBought > 0 ? ` | ${p.controlWardsBought}p` : ""}
                        </span>
                      </div>

                      <div className="brief-items-cell">
                        {[0, 1, 2, 3, 4, 5, 6].map((slot) => {
                          const id = p.items[slot] ?? 0;
                          const src = id > 0 ? itemIconUrl(id) : "";
                          return src ? (
                            <GameTooltip key={slot} content={itemTip(id)}>
                              <img
                                src={src}
                                alt=""
                                width={24}
                                height={24}
                                className="brief-mini-item"
                              />
                            </GameTooltip>
                          ) : (
                            <span key={slot} className="brief-mini-item-empty" />
                          );
                        })}
                        <button
                          type="button"
                          className="secondary brief-inspect-btn"
                          onClick={() => {
                            setInspectedPuuid(p.puuid);
                            setTab("timeline");
                          }}
                          title="Inspect runes, build order, and skill order"
                        >
                          Build
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {team.bans.length > 0 ? (
                <div className="brief-bans-row">
                  <span className="muted">Bans</span>
                  <div className="brief-bans-icons">
                    {team.bans.map((cid, i) => {
                      const cName =
                        championDisplayNameFromId(cid) ?? String(cid);
                      const cSrc = championIconUrl(cid);
                      return cSrc ? (
                        <GameTooltip key={`${cid}-${i}`} content={{ title: cName }}>
                          <img
                            src={cSrc}
                            alt={cName}
                            width={24}
                            height={24}
                            className="brief-ban-icon"
                          />
                        </GameTooltip>
                      ) : null;
                    })}
                  </div>
                </div>
              ) : null}
            </section>
          ))}
        </div>
      ) : null}

      {tab === "combat" ? (
        <section className="brief-section brief-combat-card">
          <div className="champ-page-card-head">
            <span className="champ-page-section-title">Combat Comparison</span>
            <div className="brief-metric-pills" role="tablist">
              {(
                [
                  ["damage", "Damage to Champs"],
                  ["taken", "Damage Taken"],
                  ["objectives", "Turrets & Objectives"],
                  ["support", "Heal & Shield"],
                  ["cc", "CC & Time Dead"],
                ] as Array<[CombatMetric, string]>
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={combatMetric === id}
                  className={`brief-pill-btn${combatMetric === id ? " is-active" : ""}`}
                  onClick={() => setCombatMetric(id)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="brief-compare-columns">
            {[
              { title: "Your Team", list: allies, isAlly: true },
              { title: "Enemy Team", list: enemies, isAlly: false },
            ].map(({ title, list, isAlly }) => (
              <div key={title} className="brief-compare-col">
                <h4 className="brief-compare-heading muted">{title}</h4>
                <div className="brief-compare-list">
                  {list.map((p) => {
                    const icon = championIconUrl(p.championId);
                    let primaryVal = 0;
                    let maxVal = 1;
                    let rightText = "";
                    let subText = "";

                    if (combatMetric === "damage") {
                      primaryVal = p.totalDamageDealtToChampions;
                      maxVal = maxMatchDmg;
                      rightText = formatCompact(primaryVal);
                      subText = `${p.damageShare}% team | ${p.damagePerMin} DPM`;
                    } else if (combatMetric === "taken") {
                      primaryVal = p.totalDamageTaken;
                      maxVal = maxMatchTaken;
                      rightText = formatCompact(primaryVal);
                      subText = `${formatCompact(p.damageSelfMitigated)} mitigated`;
                    } else if (combatMetric === "objectives") {
                      primaryVal = p.damageDealtToTurrets + p.damageDealtToObjectives;
                      maxVal = maxMatchObj;
                      rightText = formatCompact(primaryVal);
                      subText = `${formatCompact(p.damageDealtToTurrets)} turret | ${formatCompact(p.damageDealtToObjectives)} obj`;
                    } else if (combatMetric === "support") {
                      primaryVal =
                        p.totalHeal +
                        p.totalHealsOnTeammates +
                        p.totalDamageShieldedOnTeammates;
                      maxVal = maxMatchSupport;
                      rightText = formatCompact(primaryVal);
                      subText = `${formatCompact(p.totalHeal)} self | ${formatCompact(p.totalHealsOnTeammates + p.totalDamageShieldedOnTeammates)} allies`;
                    } else {
                      primaryVal = p.timeCCingOthers;
                      maxVal = maxMatchCc;
                      rightText = `${p.timeCCingOthers}s CC`;
                      subText = `${fmtTimeDead(p.totalTimeSpentDead)} dead | ${p.soloKills} solo`;
                    }

                    const pctW = Math.max(2, Math.round((primaryVal / maxVal) * 100));
                    const pSum = Math.max(
                      p.physicalDamageDealtToChampions +
                        p.magicDamageDealtToChampions +
                        p.trueDamageDealtToChampions,
                      1,
                    );

                    return (
                      <div
                        key={p.puuid || p.participantId}
                        className={`brief-compare-row${p.isMe ? " is-me" : ""}`}
                      >
                        <div className="brief-compare-player">
                          {icon ? (
                            <img src={icon} alt={p.championName} width={30} height={30} />
                          ) : null}
                          <div className="brief-compare-meta">
                            <div className="brief-compare-top">
                              <strong className={p.isMe ? "is-accent" : undefined}>
                                {p.riotIdGameName}
                              </strong>
                              <span className="brief-compare-val">
                                <strong>{rightText}</strong>
                                <span className="muted"> | {subText}</span>
                              </span>
                            </div>
                            <div className="brief-compare-track">
                              {combatMetric === "damage" ? (
                                <div
                                  className="brief-stacked-fill"
                                  style={{ width: `${pctW}%` }}
                                >
                                  <span
                                    className="is-phys"
                                    style={{
                                      width: `${(p.physicalDamageDealtToChampions / pSum) * 100}%`,
                                    }}
                                  />
                                  <span
                                    className="is-magic"
                                    style={{
                                      width: `${(p.magicDamageDealtToChampions / pSum) * 100}%`,
                                    }}
                                  />
                                  <span
                                    className="is-true"
                                    style={{
                                      width: `${(p.trueDamageDealtToChampions / pSum) * 100}%`,
                                    }}
                                  />
                                </div>
                              ) : (
                                <span
                                  className={`brief-mini-fill${isAlly ? " is-ally" : " is-enemy"}`}
                                  style={{ width: `${pctW}%` }}
                                />
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {tab === "economy" ? (
        <div className="brief-eco-grid">
          <section className="brief-section">
            <div className="champ-page-card-head">
              <span className="champ-page-section-title">Gold &amp; Farming</span>
              <span className="champ-page-card-stat muted">All 10 players</span>
            </div>
            <div className="brief-compare-list">
              {brief.participants.map((p) => {
                const isAlly = p.teamId === brief.myTeamId;
                const w = Math.max(3, Math.round((p.goldEarned / maxMatchGold) * 100));
                return (
                  <div
                    key={p.puuid || p.participantId}
                    className={`brief-compare-row${p.isMe ? " is-me" : ""}`}
                  >
                    <div className="brief-compare-player">
                      {championIconUrl(p.championId) ? (
                        <img
                          src={championIconUrl(p.championId)}
                          alt={p.championName}
                          width={28}
                          height={28}
                        />
                      ) : null}
                      <div className="brief-compare-meta">
                        <div className="brief-compare-top">
                          <strong className={p.isMe ? "is-accent" : undefined}>
                            {p.riotIdGameName}
                          </strong>
                          <span className="brief-compare-val">
                            <strong>{formatCompact(p.goldEarned)}</strong>
                            <span className="muted">
                              {" "}
                              | {p.goldPerMin}/m | {p.cs} CS ({p.csPerMin}/m) |{" "}
                              {p.damagePerGold} dmg/g
                            </span>
                          </span>
                        </div>
                        <div className="brief-compare-track">
                          <span
                            className={`brief-mini-fill${isAlly ? " is-ally" : " is-enemy"}`}
                            style={{ width: `${w}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="brief-section">
            <div className="champ-page-card-head">
              <span className="champ-page-section-title">Vision &amp; Map Control</span>
              <span className="champ-page-card-stat muted">All 10 players</span>
            </div>
            <div className="brief-compare-list">
              {brief.participants.map((p) => {
                const isAlly = p.teamId === brief.myTeamId;
                const w = Math.max(3, Math.round((p.visionScore / maxMatchVis) * 100));
                return (
                  <div
                    key={p.puuid || p.participantId}
                    className={`brief-compare-row${p.isMe ? " is-me" : ""}`}
                  >
                    <div className="brief-compare-player">
                      {championIconUrl(p.championId) ? (
                        <img
                          src={championIconUrl(p.championId)}
                          alt={p.championName}
                          width={28}
                          height={28}
                        />
                      ) : null}
                      <div className="brief-compare-meta">
                        <div className="brief-compare-top">
                          <strong className={p.isMe ? "is-accent" : undefined}>
                            {p.riotIdGameName}
                          </strong>
                          <span className="brief-compare-val">
                            <strong>{p.visionScore}</strong>
                            <span className="muted">
                              {" "}
                              | {p.visionPerMin}/m | {p.wardsPlaced} placed |{" "}
                              {p.wardsKilled} cleared | {p.controlWardsBought} pinks
                            </span>
                          </span>
                        </div>
                        <div className="brief-compare-track">
                          <span
                            className={`brief-mini-fill${isAlly ? " is-ally" : " is-enemy"}`}
                            style={{ width: `${w}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      ) : null}

      {tab === "timeline" ? (
        <div className="brief-timeline-wrap">
          <div className="brief-charts-grid">
            <section className="brief-section">
              <div className="champ-page-card-head">
                <span className="champ-page-section-title">Team Gold Advantage</span>
                <span className="champ-page-card-stat muted">
                  Peak lead{" "}
                  <strong className="is-accent">
                    +{formatCompact(brief.maxGoldLead)}
                  </strong>{" "}
                  | Max deficit{" "}
                  <strong className="is-danger">
                    -{formatCompact(brief.maxGoldDeficit)}
                  </strong>
                </span>
              </div>
              <GoldDiffChart points={brief.goldTimeline} mode="team" />
            </section>

            {opp ? (
              <section className="brief-section">
                <div className="champ-page-card-head">
                  <span className="champ-page-section-title">
                    Lane Gold Diff ({me.championName} vs {opp.championName})
                  </span>
                </div>
                <GoldDiffChart points={brief.goldTimeline} mode="lane" />
              </section>
            ) : null}
          </div>

          {brief.keyEvents.length > 0 ? (
            <section className="brief-section">
              <div className="champ-page-card-head">
                <span className="champ-page-section-title">Key Match Events</span>
                <span className="champ-page-card-stat muted">
                  Objectives &amp; milestones
                </span>
              </div>
              <div className="brief-events-strip">
                {brief.keyEvents.map((ev, idx) => {
                  const cSrc = ev.actorChampionId
                    ? championIconUrl(ev.actorChampionId)
                    : "";
                  return (
                    <div
                      key={`${ev.min}-${ev.sec}-${ev.kind}-${idx}`}
                      className={`brief-event-chip${ev.isMyTeam ? " is-ally" : " is-enemy"}`}
                    >
                      <span className="brief-event-time">
                        {ev.min}:{String(ev.sec).padStart(2, "0")}
                      </span>
                      {cSrc ? (
                        <img src={cSrc} alt="" width={18} height={18} />
                      ) : null}
                      <span>{ev.label}</span>
                    </div>
                  );
                })}
              </div>
            </section>
          ) : null}

          {inspected ? (
            <section className="brief-section brief-inspector-card">
              <div className="champ-page-card-head">
                <span className="champ-page-section-title">
                  Player Build &amp; Runes Inspector
                </span>
                <div className="brief-player-picker">
                  {brief.participants.map((p) => {
                    const icon = championIconUrl(p.championId);
                    const active = p.puuid === inspected.puuid;
                    return (
                      <button
                        key={p.puuid || p.participantId}
                        type="button"
                        className={`brief-picker-btn${active ? " is-active" : ""}${p.teamId === brief.myTeamId ? " is-ally" : " is-enemy"}`}
                        onClick={() => setInspectedPuuid(p.puuid)}
                        title={`${p.riotIdGameName} (${p.championName})`}
                      >
                        {icon ? (
                          <img src={icon} alt={p.championName} width={26} height={26} />
                        ) : (
                          <span>{p.championName.slice(0, 2)}</span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="brief-inspector-head">
                <strong>
                  {inspected.riotIdGameName}
                  {inspected.riotIdTagLine ? `#${inspected.riotIdTagLine}` : ""}
                </strong>
                <span className="muted">
                  {inspected.championName} | {inspected.kills}/{inspected.deaths}/
                  {inspected.assists} | {formatCompact(inspected.totalDamageDealtToChampions)}{" "}
                  dmg | {formatCompact(inspected.goldEarned)} gold
                </span>
              </div>

              <div className="brief-inspector-grid">
                <div className="brief-inspector-block">
                  <span className="champ-page-section-title">Runes</span>
                  <div className="brief-runes-inline">
                    <div className="brief-rune-group">
                      <span className="muted">
                        {runeTip(inspected.runes.primaryStyleId)?.title ?? "Primary"}
                      </span>
                      <div className="brief-rune-row">
                        {inspected.runes.primaryPerks.map((id, i) => (
                          <RuneIcon
                            key={`ip-${id}-${i}`}
                            perkId={id}
                            size={i === 0 ? 36 : 28}
                          />
                        ))}
                      </div>
                    </div>
                    <div className="brief-rune-group">
                      <span className="muted">
                        {runeTip(inspected.runes.secondaryStyleId)?.title ?? "Secondary"}
                      </span>
                      <div className="brief-rune-row">
                        <RuneIcon perkId={inspected.runes.secondaryStyleId} size={26} />
                        {inspected.runes.secondaryPerks.map((id, i) => (
                          <RuneIcon key={`is-${id}-${i}`} perkId={id} size={28} />
                        ))}
                      </div>
                    </div>
                    {inspected.runes.statPerks.length > 0 ? (
                      <div className="brief-rune-group">
                        <span className="muted">Shards</span>
                        <div className="brief-rune-row">
                          {inspected.runes.statPerks.map((id, i) => (
                            <RuneIcon key={`ish-${id}-${i}`} perkId={id} size={22} />
                          ))}
                        </div>
                      </div>
                    ) : null}
                  </div>
                </div>

                <div className="brief-inspector-block">
                  <span className="champ-page-section-title">Skill Level-Up Order</span>
                  <PlayerSkillMatrix
                    championId={inspected.championId}
                    slots={inspected.skillOrder}
                  />
                </div>
              </div>

              <div className="brief-inspector-block">
                <span className="champ-page-section-title">Item Purchase Order</span>
                {inspected.buildTimeline.length > 0 ? (
                  <div className="brief-buy-timeline">
                    {inspected.buildTimeline.map((group, idx) => (
                      <Fragment key={`${group.min}-${idx}`}>
                        {idx > 0 ? (
                          <span className="brief-buy-arrow" aria-hidden>
                            ›
                          </span>
                        ) : null}
                        <div className="brief-buy-node">
                          <div className="brief-buy-icons">
                            {group.itemIds.map((id, j) => (
                              <ItemIcon key={`${id}-${j}`} itemId={id} size={28} />
                            ))}
                          </div>
                          <span className="brief-buy-min muted">{group.min}m</span>
                        </div>
                      </Fragment>
                    ))}
                  </div>
                ) : (
                  <p className="muted">No item purchase timeline available.</p>
                )}
              </div>
            </section>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
