import { RefreshCw } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { URBAN_API_BASE_URL } from "../lib/apiConfig";
import { getDdragonVersion } from "../lib/ddragon";
import { patchMajorMinor } from "../lib/patch";
import { canonicalizePlatformRegion, routingForRegion } from "../lib/regions";
import type { AppSettings, SummonerInfo } from "../lib/types";
import { summonerRiotId } from "../lib/types";
import {
  urbanChampionWinRate,
  urbanRiotLookupAccount,
  urbanRiotMatch,
  urbanRiotMatchIds,
  urbanRiotMatchLpDeltas,
  type UrbanRoleBaselines,
} from "../lib/urbanApi";

type Props = {
  summoner: SummonerInfo | null;
  settings: AppSettings;
  patch: string | null;
  onOpenBrief?: (matchId: string, puuid?: string, region?: string) => void;
};

type ParsedMatch = {
  matchId: string;
  queueId: number;
  playedAt: number;
  durationSec: number;
  championId: number;
  role: string;
  win: boolean;
  kills: number;
  deaths: number;
  assists: number;
  csPerMin: number;
  dpm: number;
  visPerMin: number;
  lpDelta: number | null;
};

const SESSION_GAP_MS = 45 * 60 * 1000;

function pct(w: number, g: number): string {
  if (g <= 0) return "—";
  return `${Math.round((w / g) * 1000) / 10}%`;
}

function signed(n: number, dec = 0): string {
  const f = dec > 0 ? n.toFixed(dec) : String(Math.round(n));
  return n >= 0 ? `+${f}` : f;
}

export function ClimbJournalPage({ summoner, settings, patch }: Props) {
  const riotId = summonerRiotId(summoner);
  const region = canonicalizePlatformRegion(settings.region);
  const apiPatch =
    patchMajorMinor(patch) ?? patchMajorMinor(getDdragonVersion());

  const [matches, setMatches] = useState<ParsedMatch[]>([]);
  const [baselinesByKey, setBaselinesByKey] = useState<
    Record<string, UrbanRoleBaselines>
  >({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!riotId) return;
    setLoading(true);
    setError(null);
    try {
      const riotOpts = {
        baseUrl: URBAN_API_BASE_URL,
        region,
        routing: routingForRegion(region),
      };
      const acc = await urbanRiotLookupAccount(
        riotOpts,
        riotId.gameName,
        riotId.tagLine,
      );
      const puuid = String(acc.puuid ?? "").trim();
      if (!puuid) throw new Error("Could not resolve Riot PUUID.");

      const ids = await urbanRiotMatchIds(riotOpts, puuid, 20, false, 0);
      const rawMatches = await Promise.all(
        ids.map((id) => urbanRiotMatch(riotOpts, id).catch(() => null)),
      );

      const parsed: ParsedMatch[] = [];
      for (let i = 0; i < ids.length; i++) {
        const raw = rawMatches[i] as {
          info?: {
            queueId?: number;
            gameCreation?: number;
            gameStartTimestamp?: number;
            gameDuration?: number;
            participants?: Array<Record<string, unknown>>;
          };
        } | null;
        const info = raw?.info;
        if (!info) continue;
        const durationSec = Number(info.gameDuration) || 0;
        if (durationSec < 300) continue;
        const me = (info.participants ?? []).find((p) => p.puuid === puuid);
        if (!me) continue;
        const mins = Math.max(durationSec / 60, 1);
        const cs =
          (Number(me.totalMinionsKilled) || 0) +
          (Number(me.neutralMinionsKilled) || 0);
        parsed.push({
          matchId: ids[i]!,
          queueId: Number(info.queueId) || 0,
          playedAt:
            Number(info.gameStartTimestamp) || Number(info.gameCreation) || 0,
          durationSec,
          championId: Number(me.championId) || 0,
          role: String(me.teamPosition || "").toUpperCase(),
          win: Boolean(me.win),
          kills: Number(me.kills) || 0,
          deaths: Number(me.deaths) || 0,
          assists: Number(me.assists) || 0,
          csPerMin: Math.round((cs / mins) * 10) / 10,
          dpm: Math.round((Number(me.totalDamageDealtToChampions) || 0) / mins),
          visPerMin:
            Math.round(((Number(me.visionScore) || 0) / mins) * 100) / 100,
          lpDelta: null,
        });
      }

      const rankedInputs = parsed
        .filter((m) => m.queueId === 420 || m.queueId === 440)
        .map((m) => ({
          matchId: m.matchId,
          queueId: m.queueId,
          win: m.win,
          playedAt: m.playedAt,
        }));
      if (rankedInputs.length > 0) {
        try {
          const deltas = await urbanRiotMatchLpDeltas(
            riotOpts,
            puuid,
            rankedInputs,
            false,
          );
          for (const m of parsed) {
            const hit = deltas[m.matchId];
            if (hit && typeof hit.lpDelta === "number") {
              m.lpDelta = hit.lpDelta;
            }
          }
        } catch {
          /* ignore */
        }
      }

      setMatches(parsed);

      if (apiPatch) {
        const uniqueChamps = [
          ...new Set(parsed.map((m) => m.championId).filter((id) => id > 0)),
        ].slice(0, 6);
        const wrs = await Promise.all(
          uniqueChamps.map((cid) =>
            urbanChampionWinRate(URBAN_API_BASE_URL, {
              championId: cid,
              patch: apiPatch,
            }).catch(() => null),
          ),
        );
        const map: Record<string, UrbanRoleBaselines> = {};
        for (const wr of wrs) {
          if (!wr) continue;
          for (const r of wr.roles) {
            if (r.baselines) map[`${wr.championId}:${r.role}`] = r.baselines;
          }
        }
        setBaselinesByKey(map);
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, [riotId?.gameName, riotId?.tagLine, region, apiPatch]);

  useEffect(() => {
    void load();
  }, [load]);

  const summary = useMemo(() => {
    const g = matches.length;
    if (g === 0) return null;
    const wins = matches.filter((m) => m.win).length;
    const k = matches.reduce((s, m) => s + m.kills, 0) / g;
    const d = matches.reduce((s, m) => s + m.deaths, 0) / g;
    const a = matches.reduce((s, m) => s + m.assists, 0) / g;
    const cs = matches.reduce((s, m) => s + m.csPerMin, 0) / g;
    const dpm = matches.reduce((s, m) => s + m.dpm, 0) / g;
    const vis = matches.reduce((s, m) => s + m.visPerMin, 0) / g;
    const lpMatches = matches.filter((m) => m.lpDelta != null);
    const netLp = lpMatches.reduce((s, m) => s + (m.lpDelta ?? 0), 0);

    const chrono = [...matches].sort((x, y) => x.playedAt - y.playedAt);
    const sessionBuckets: Record<
      "1" | "2" | "3" | "4+",
      { g: number; w: number }
    > = {
      "1": { g: 0, w: 0 },
      "2": { g: 0, w: 0 },
      "3": { g: 0, w: 0 },
      "4+": { g: 0, w: 0 },
    };
    let prevEnd = 0;
    let gameInSession = 0;
    for (const m of chrono) {
      if (prevEnd > 0 && m.playedAt - prevEnd <= SESSION_GAP_MS) {
        gameInSession += 1;
      } else {
        gameInSession = 1;
      }
      prevEnd = m.playedAt + m.durationSec * 1000;
      const key =
        gameInSession === 1
          ? "1"
          : gameInSession === 2
            ? "2"
            : gameInSession === 3
              ? "3"
              : "4+";
      sessionBuckets[key].g += 1;
      if (m.win) sessionBuckets[key].w += 1;
    }

    const lpCurve: Array<{
      idx: number;
      cumLp: number;
      delta: number;
      win: boolean;
    }> = [];
    let runningLp = 0;
    for (const m of chrono) {
      if (m.lpDelta == null) continue;
      runningLp += m.lpDelta;
      lpCurve.push({
        idx: lpCurve.length + 1,
        cumLp: runningLp,
        delta: m.lpDelta,
        win: m.win,
      });
    }

    const durBuckets: Record<
      "0–25m" | "25–30m" | "30–35m" | "35m+",
      { g: number; w: number }
    > = {
      "0–25m": { g: 0, w: 0 },
      "25–30m": { g: 0, w: 0 },
      "30–35m": { g: 0, w: 0 },
      "35m+": { g: 0, w: 0 },
    };
    for (const m of matches) {
      const kDur =
        m.durationSec < 1500
          ? "0–25m"
          : m.durationSec < 1800
            ? "25–30m"
            : m.durationSec < 2100
              ? "30–35m"
              : "35m+";
      durBuckets[kDur].g += 1;
      if (m.win) durBuckets[kDur].w += 1;
    }

    let bCount = 0;
    let csDeltaSum = 0;
    let dpmDeltaSum = 0;
    let visDeltaSum = 0;
    let baseCsSum = 0;
    let baseDpmSum = 0;
    let baseVisSum = 0;
    for (const m of matches) {
      const base = baselinesByKey[`${m.championId}:${m.role}`];
      if (!base) continue;
      bCount += 1;
      csDeltaSum += m.csPerMin - base.avgCsPerMin;
      dpmDeltaSum += m.dpm - base.avgDamagePerMin;
      visDeltaSum += m.visPerMin - base.avgVisionPerMin;
      baseCsSum += base.avgCsPerMin;
      baseDpmSum += base.avgDamagePerMin;
      baseVisSum += base.avgVisionPerMin;
    }

    return {
      games: g,
      wins,
      avgK: Math.round(k * 10) / 10,
      avgD: Math.round(d * 10) / 10,
      avgA: Math.round(a * 10) / 10,
      avgCs: Math.round(cs * 10) / 10,
      avgDpm: Math.round(dpm),
      avgVis: Math.round(vis * 100) / 100,
      netLp: lpMatches.length > 0 ? netLp : null,
      lpCount: lpMatches.length,
      sessionBuckets,
      lpCurve,
      durBuckets,
      baselineComparison:
        bCount > 0
          ? {
              count: bCount,
              csDelta: csDeltaSum / bCount,
              dpmDelta: dpmDeltaSum / bCount,
              visDelta: visDeltaSum / bCount,
              baseCs: Math.round((baseCsSum / bCount) * 10) / 10,
              baseDpm: Math.round(baseDpmSum / bCount),
              baseVis: Math.round((baseVisSum / bCount) * 100) / 100,
            }
          : null,
    };
  }, [matches, baselinesByKey]);

  if (!riotId) {
    return (
      <div className="urban-page">
        <header className="urban-page-head">
          <h1 className="urban-page-title">Climb Journal</h1>
        </header>
        <div className="champ-page-card">
          <p className="muted">
            Link your Riot ID or open the League client to track sessions, LP
            trends, and High Elo comparisons.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="urban-page">
      <header className="urban-page-head">
        <h1 className="urban-page-title">Climb Journal</h1>
        <button
          type="button"
          className="urban-ghost-btn"
          disabled={loading}
          onClick={() => void load()}
        >
          <RefreshCw
            size={14}
            className={loading ? "is-spinning" : ""}
            aria-hidden
          />
          <span>{loading ? "Syncing…" : "Refresh"}</span>
        </button>
      </header>

      {error ? <p className="error">{error}</p> : null}
      {loading && matches.length === 0 ? (
        <p className="muted">Analyzing your recent sessions…</p>
      ) : null}

      {summary ? (
        <div className="champ-tab-stack">
          <div className="champ-kpi-strip">
            <div className="champ-kpi-card">
              <span className="champ-kpi-label">Recent WR</span>
              <strong
                className={`champ-kpi-value${summary.wins / summary.games >= 0.52 ? " is-pos" : summary.wins / summary.games <= 0.48 ? " is-neg" : ""}`}
              >
                {pct(summary.wins, summary.games)}
              </strong>
              <span className="champ-kpi-sub muted">
                {summary.wins}W | {summary.games - summary.wins}L
              </span>
            </div>

            <div className="champ-kpi-card">
              <span className="champ-kpi-label">Tracked Net LP</span>
              <strong
                className={`champ-kpi-value${summary.netLp != null ? (summary.netLp >= 0 ? " is-pos" : " is-neg") : ""}`}
              >
                {summary.netLp != null ? `${signed(summary.netLp)} LP` : "—"}
              </strong>
              <span className="champ-kpi-sub muted">
                {summary.lpCount > 0
                  ? `${summary.lpCount} tracked ranked games`
                  : "Play ranked with Urban open"}
              </span>
            </div>

            <div className="champ-kpi-card">
              <span className="champ-kpi-label">Avg KDA</span>
              <strong className="champ-kpi-value">
                {summary.avgK} / {summary.avgD} / {summary.avgA}
              </strong>
              <span className="champ-kpi-sub muted">
                {(
                  (summary.avgK + summary.avgA) /
                  Math.max(summary.avgD, 1)
                ).toFixed(2)}{" "}
                ratio
              </span>
            </div>

            <div className="champ-kpi-card">
              <span className="champ-kpi-label">Avg Farm</span>
              <strong className="champ-kpi-value">
                {summary.avgCs} <span className="champ-kpi-unit">CS/m</span>
              </strong>
              <span className="champ-kpi-sub muted">
                {summary.baselineComparison
                  ? `${signed(summary.baselineComparison.csDelta, 1)} vs High Elo`
                  : "Recent average"}
              </span>
            </div>
          </div>

          {/* LP PROGRESSION */}
          {summary.lpCurve.length >= 2 ? (
            <div className="champ-page-card">
              <div className="champ-page-card-head">
                <span className="champ-page-section-title">LP Progression</span>
                <span className="champ-page-card-stat muted">
                  Cumulative net LP
                </span>
              </div>
              {(() => {
                const pts = summary.lpCurve;
                const minV = Math.min(0, ...pts.map((p) => p.cumLp));
                const maxV = Math.max(0, ...pts.map((p) => p.cumLp));
                const span = Math.max(maxV - minV, 20);
                const w = 640;
                const h = 130;
                const pad = 16;
                const toX = (i: number) =>
                  pad +
                  (pts.length <= 1
                    ? 0
                    : (i / (pts.length - 1)) * (w - pad * 2));
                const toY = (v: number) =>
                  h - pad - ((v - minV) / span) * (h - pad * 2);
                const zeroY = toY(0);
                const poly = pts
                  .map(
                    (p, i) => `${toX(i).toFixed(1)},${toY(p.cumLp).toFixed(1)}`,
                  )
                  .join(" ");
                const netPos = (pts[pts.length - 1]?.cumLp ?? 0) >= 0;
                return (
                  <svg
                    viewBox={`0 0 ${w} ${h}`}
                    className="urban-lp-svg"
                    role="img"
                    aria-label="LP trend chart"
                  >
                    <line
                      x1={pad}
                      x2={w - pad}
                      y1={zeroY}
                      y2={zeroY}
                      stroke="var(--border)"
                      strokeDasharray="4 4"
                    />
                    <polyline
                      fill="none"
                      stroke={netPos ? "var(--accent)" : "var(--danger)"}
                      strokeWidth="2.5"
                      points={poly}
                    />
                    {pts.map((p, i) => (
                      <circle
                        key={p.idx}
                        cx={toX(i)}
                        cy={toY(p.cumLp)}
                        r="3.5"
                        fill={p.win ? "var(--accent)" : "var(--danger)"}
                      />
                    ))}
                  </svg>
                );
              })()}
            </div>
          ) : null}

          <div className="champ-two-col">
            <div className="champ-page-card">
              <div className="champ-page-card-head">
                <span className="champ-page-section-title">
                  Session Fatigue
                </span>
                <span className="champ-page-card-stat muted">
                  Games within 45m
                </span>
              </div>
              <div className="champ-curve-list">
                {(["1", "2", "3", "4+"] as const).map((slot) => {
                  const b = summary.sessionBuckets[slot];
                  const wr = b.g > 0 ? (b.w / b.g) * 100 : 0;
                  const tone =
                    b.g === 0
                      ? ""
                      : wr >= 52
                        ? "is-pos"
                        : wr <= 48
                          ? "is-neg"
                          : "";
                  return (
                    <div key={slot} className="champ-curve-row">
                      <span className="champ-curve-label">Game {slot}</span>
                      <div className="champ-curve-track">
                        <div className="champ-curve-midline" />
                        <div
                          className={`champ-curve-fill ${tone}`}
                          style={{ width: `${b.g > 0 ? wr : 0}%` }}
                        />
                      </div>
                      <span className={`champ-curve-wr ${tone}`}>
                        {b.g > 0 ? `${Math.round(wr)}%` : "—"}
                      </span>
                      <span className="champ-curve-games muted">
                        {b.w}W | {b.g - b.w}L
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="champ-page-card">
              <div className="champ-page-card-head">
                <span className="champ-page-section-title">
                  Game Length Comfort Zone
                </span>
                <span className="champ-page-card-stat muted">Personal WR</span>
              </div>
              <div className="champ-curve-list">
                {(["0–25m", "25–30m", "30–35m", "35m+"] as const).map(
                  (label) => {
                    const b = summary.durBuckets[label];
                    const wr = b.g > 0 ? (b.w / b.g) * 100 : 0;
                    const tone =
                      b.g === 0
                        ? ""
                        : wr >= 52
                          ? "is-pos"
                          : wr <= 48
                            ? "is-neg"
                            : "";
                    return (
                      <div key={label} className="champ-curve-row">
                        <span className="champ-curve-label">{label}</span>
                        <div className="champ-curve-track">
                          <div className="champ-curve-midline" />
                          <div
                            className={`champ-curve-fill ${tone}`}
                            style={{ width: `${b.g > 0 ? wr : 0}%` }}
                          />
                        </div>
                        <span className={`champ-curve-wr ${tone}`}>
                          {b.g > 0 ? `${Math.round(wr)}%` : "—"}
                        </span>
                        <span className="champ-curve-games muted">
                          {b.w}W | {b.g - b.w}L
                        </span>
                      </div>
                    );
                  },
                )}
              </div>
            </div>
          </div>

          {/* SEPARATE 3-CARD HIGH ELO BENCHMARK ROW */}
          {summary.baselineComparison ? (
            <div className="urban-benchmark-grid">
              <div className="champ-page-card urban-benchmark-card">
                <div className="champ-page-card-head">
                  <span className="champ-page-section-title">
                    CS / min vs High Elo
                  </span>
                  <span className="muted">
                    Avg {summary.baselineComparison.baseCs}
                  </span>
                </div>
                <strong
                  className={`champ-kpi-value${summary.baselineComparison.csDelta >= 0 ? " is-pos" : " is-neg"}`}
                >
                  {signed(summary.baselineComparison.csDelta, 2)}
                </strong>
                <span className="muted">Your avg {summary.avgCs} CS/m</span>
              </div>

              <div className="champ-page-card urban-benchmark-card">
                <div className="champ-page-card-head">
                  <span className="champ-page-section-title">
                    DPM vs High Elo
                  </span>
                  <span className="muted">
                    Avg {summary.baselineComparison.baseDpm.toLocaleString()}
                  </span>
                </div>
                <strong
                  className={`champ-kpi-value${summary.baselineComparison.dpmDelta >= 0 ? " is-pos" : " is-neg"}`}
                >
                  {signed(summary.baselineComparison.dpmDelta)}
                </strong>
                <span className="muted">
                  Your avg {summary.avgDpm.toLocaleString()} DPM
                </span>
              </div>

              <div className="champ-page-card urban-benchmark-card">
                <div className="champ-page-card-head">
                  <span className="champ-page-section-title">
                    Vision / min vs High Elo
                  </span>
                  <span className="muted">
                    Avg {summary.baselineComparison.baseVis}
                  </span>
                </div>
                <strong
                  className={`champ-kpi-value${summary.baselineComparison.visDelta >= 0 ? " is-pos" : " is-neg"}`}
                >
                  {signed(summary.baselineComparison.visDelta, 2)}
                </strong>
                <span className="muted">Your avg {summary.avgVis} Vis/m</span>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
