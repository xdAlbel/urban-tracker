import { ChevronDown, Plus, Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { URBAN_API_BASE_URL } from "../lib/apiConfig";
import {
  championDisplayNameFromId,
  championIconUrl,
  getChampionCatalog,
  getDdragonVersion,
  itemTip,
} from "../lib/ddragon";
import { patchMajorMinor } from "../lib/patch";
import { canonicalizePlatformRegion, routingForRegion } from "../lib/regions";
import { API_ROLES, apiRoleToUiRole } from "../lib/roleGuess";
import type { AppSettings, SummonerInfo } from "../lib/types";
import { summonerRiotId } from "../lib/types";
import {
  urbanChampionMatchup,
  urbanChampionRecommendations,
  urbanChampionWinRate,
  urbanPoolAudit,
  urbanRiotChampionMasteries,
  urbanRiotLookupAccount,
  type UrbanChampionRecommendations,
  type UrbanChampionWinRate,
  type UrbanDurationCurvePoint,
  type UrbanLaneMatchup,
  type UrbanPoolAuditResponse,
} from "../lib/urbanApi";
import { ItemIcon } from "./ItemIcon";
import { ROLE_ICONS } from "./TeamPlayerCell";

type Props = {
  patch: string | null;
  ownSummoner?: SummonerInfo | null;
  settings?: AppSettings;
  onOpenChampion: (championId: number, role?: string) => void;
};

type LabTab = "pool" | "matchup";

const STORAGE_KEY = "urban.poolPlanner.v2";
const BUCKET_LABELS: Record<UrbanDurationCurvePoint["bucket"], string> = {
  "0_25": "0–25m",
  "25_30": "25–30m",
  "30_35": "30–35m",
  "35_plus": "35m+",
};

function pct(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  return `${Math.round(n * 1000) / 10}%`;
}

function signed(n: number): string {
  return n >= 0 ? `+${n}` : String(n);
}

function fmtMinSec(ms: number | undefined): string {
  if (!ms || !Number.isFinite(ms) || ms <= 0) return "—";
  const sec = Math.round(ms / 1000);
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
}

function loadSavedPool(): { role: string; ids: number[]; custom: boolean } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { role?: string; ids?: number[] };
      if (parsed.role && Array.isArray(parsed.ids) && parsed.ids.length > 0) {
        return {
          role: parsed.role,
          ids: parsed.ids.filter((n) => Number.isFinite(n) && n > 0).slice(0, 6),
          custom: true,
        };
      }
    }
  } catch {
    /* ignore */
  }
  return { role: "MIDDLE", ids: [157, 103, 238], custom: false };
}

type CatalogChamp = { championId: number; name: string };

/** Reusable searchable champion popover anchored cleanly to its trigger. */
function ChampionDropdown({
  open,
  onClose,
  catalog,
  excludeIds,
  onSelect,
  placeholder = "Search champion...",
  fullWidth = false,
}: {
  open: boolean;
  onClose: () => void;
  catalog: CatalogChamp[];
  excludeIds?: number[];
  onSelect: (championId: number) => void;
  placeholder?: string;
  fullWidth?: boolean;
}) {
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) {
      setQuery("");
      return;
    }
    const t = window.setTimeout(() => inputRef.current?.focus(), 10);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  const matches = useMemo(() => {
    const excluded = new Set(excludeIds ?? []);
    const q = query.trim().toLowerCase();
    return catalog
      .filter(
        (c) =>
          !excluded.has(c.championId) &&
          (!q || c.name.toLowerCase().includes(q)),
      )
      .slice(0, 30);
  }, [catalog, excludeIds, query]);

  if (!open) return null;

  return (
    <div
      className={`urban-picker-menu${fullWidth ? " is-full-width" : ""}`}
      role="listbox"
    >
      <div className="urban-picker-search">
        <Search size={14} aria-hidden />
        <input
          ref={inputRef}
          type="search"
          placeholder={placeholder}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      <div className="urban-picker-list">
        {matches.length === 0 ? (
          <span className="muted urban-picker-empty">No matches</span>
        ) : (
          matches.map((c) => {
            const icon = championIconUrl(c.championId);
            return (
              <button
                key={c.championId}
                type="button"
                className="urban-picker-item"
                onClick={() => {
                  onSelect(c.championId);
                  onClose();
                }}
              >
                {icon ? (
                  <img
                    src={icon}
                    alt=""
                    width={24}
                    height={24}
                    loading="lazy"
                  />
                ) : null}
                <span>{c.name}</span>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}

export function DraftLabPage({
  patch,
  ownSummoner,
  settings,
  onOpenChampion,
}: Props) {
  const apiPatch =
    patchMajorMinor(patch) ?? patchMajorMinor(getDdragonVersion());
  const [tab, setTab] = useState<LabTab>("pool");

  const saved = useMemo(() => loadSavedPool(), []);
  const [poolRole, setPoolRole] = useState<string>(saved.role);
  const [poolIds, setPoolIds] = useState<number[]>(saved.ids);
  const [userCustomized, setUserCustomized] = useState<boolean>(saved.custom);
  const [addOpen, setAddOpen] = useState(false);
  const [audit, setAudit] = useState<UrbanPoolAuditResponse | null>(null);
  const [auditLoading, setAuditLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Matchup Prep state
  const [muRole, setMuRole] = useState<string>("MIDDLE");
  const [myChampId, setMyChampId] = useState<number>(157);
  const [enemyChampId, setEnemyChampId] = useState<number>(238);
  const [openPicker, setOpenPicker] = useState<"my" | "enemy" | null>(null);
  const [matchup, setMatchup] = useState<UrbanLaneMatchup | null>(null);
  const [myWr, setMyWr] = useState<UrbanChampionWinRate | null>(null);
  const [enemyWr, setEnemyWr] = useState<UrbanChampionWinRate | null>(null);
  const [myRecs, setMyRecs] = useState<UrbanChampionRecommendations | null>(
    null,
  );
  const [enemyRecs, setEnemyRecs] =
    useState<UrbanChampionRecommendations | null>(null);
  const [muLoading, setMuLoading] = useState(false);

  const addAnchorRef = useRef<HTMLDivElement | null>(null);
  const myAnchorRef = useRef<HTMLDivElement | null>(null);
  const enemyAnchorRef = useRef<HTMLDivElement | null>(null);

  const catalog = useMemo(
    () =>
      [...getChampionCatalog()].sort((a, b) => a.name.localeCompare(b.name)),
    [patch],
  );

  // Close open dropdown on outside click
  useEffect(() => {
    if (!addOpen && !openPicker) return;
    function onDown(e: MouseEvent) {
      const target = e.target as Node;
      if (addOpen && addAnchorRef.current && !addAnchorRef.current.contains(target)) {
        setAddOpen(false);
      }
      if (
        openPicker === "my" &&
        myAnchorRef.current &&
        !myAnchorRef.current.contains(target)
      ) {
        setOpenPicker(null);
      }
      if (
        openPicker === "enemy" &&
        enemyAnchorRef.current &&
        !enemyAnchorRef.current.contains(target)
      ) {
        setOpenPicker(null);
      }
    }
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [addOpen, openPicker]);

  // Persist user-customized pool
  useEffect(() => {
    if (!userCustomized) return;
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ role: poolRole, ids: poolIds }),
      );
    } catch {
      /* ignore */
    }
  }, [poolRole, poolIds, userCustomized]);

  // Auto-import top mastery by default when user hasn't customized a pool yet
  const riotId = summonerRiotId(ownSummoner);
  const region = settings?.region
    ? canonicalizePlatformRegion(settings.region)
    : "";
  useEffect(() => {
    if (userCustomized || !riotId || !region) return;
    let cancelled = false;
    const riotOpts = {
      baseUrl: URBAN_API_BASE_URL,
      region,
      routing: routingForRegion(region),
    };
    void urbanRiotLookupAccount(riotOpts, riotId.gameName, riotId.tagLine)
      .then((acc) => {
        const puuid = String(acc.puuid ?? "").trim();
        if (!puuid) return [];
        return urbanRiotChampionMasteries(riotOpts, puuid) as Promise<
          Array<{ championId?: number }>
        >;
      })
      .then((masteries) => {
        if (cancelled) return;
        const topIds = masteries
          .map((m) => Number(m.championId))
          .filter((id) => Number.isFinite(id) && id > 0)
          .slice(0, 5);
        if (topIds.length > 0) {
          setPoolIds(topIds);
          setMyChampId(topIds[0]!);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [userCustomized, riotId?.gameName, riotId?.tagLine, region]);

  useEffect(() => {
    if (!apiPatch || tab !== "pool" || poolIds.length === 0) {
      setAudit(null);
      return;
    }
    let cancelled = false;
    setAuditLoading(true);
    setError(null);
    urbanPoolAudit(URBAN_API_BASE_URL, {
      patch: apiPatch,
      role: poolRole,
      championIds: poolIds,
      tier: "EMERALD_PLUS",
    })
      .then((res) => {
        if (!cancelled) setAudit(res);
      })
      .catch((e) => {
        if (!cancelled) setError(String(e));
      })
      .finally(() => {
        if (!cancelled) setAuditLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [apiPatch, poolRole, poolIds, tab]);

  useEffect(() => {
    if (!apiPatch || tab !== "matchup" || myChampId <= 0 || enemyChampId <= 0) {
      return;
    }
    let cancelled = false;
    setMuLoading(true);
    setError(null);
    Promise.all([
      urbanChampionMatchup(URBAN_API_BASE_URL, {
        championId: myChampId,
        enemyChampionId: enemyChampId,
        patch: apiPatch,
        role: muRole,
        tier: "EMERALD_PLUS",
      }),
      urbanChampionWinRate(URBAN_API_BASE_URL, {
        championId: myChampId,
        patch: apiPatch,
      }),
      urbanChampionWinRate(URBAN_API_BASE_URL, {
        championId: enemyChampId,
        patch: apiPatch,
      }),
      urbanChampionRecommendations(URBAN_API_BASE_URL, {
        championId: myChampId,
        patch: apiPatch,
        role: muRole,
        limit: 3,
      }).catch(() => null),
      urbanChampionRecommendations(URBAN_API_BASE_URL, {
        championId: enemyChampId,
        patch: apiPatch,
        role: muRole,
        limit: 3,
      }).catch(() => null),
    ])
      .then(([mu, wrA, wrB, recA, recB]) => {
        if (cancelled) return;
        setMatchup(mu);
        setMyWr(wrA);
        setEnemyWr(wrB);
        setMyRecs(recA);
        setEnemyRecs(recB);
      })
      .catch((e) => {
        if (!cancelled) setError(String(e));
      })
      .finally(() => {
        if (!cancelled) setMuLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [apiPatch, tab, muRole, myChampId, enemyChampId]);

  function addToPool(id: number) {
    setUserCustomized(true);
    setPoolIds((prev) =>
      prev.includes(id) || prev.length >= 6 ? prev : [...prev, id],
    );
  }

  function removeFromPool(id: number) {
    setUserCustomized(true);
    setPoolIds((prev) => prev.filter((x) => x !== id));
  }

  function selectPoolRole(r: string) {
    setUserCustomized(true);
    setPoolRole(r);
  }

  const myRoleCurve =
    myWr?.roles.find((r) => r.role === muRole)?.durationCurve ??
    myWr?.roles[0]?.durationCurve ??
    [];
  const enemyRoleCurve =
    enemyWr?.roles.find((r) => r.role === muRole)?.durationCurve ??
    enemyWr?.roles[0]?.durationCurve ??
    [];

  return (
    <div className="urban-page">
      <header className="urban-page-head">
        <h1 className="urban-page-title">Draft Lab</h1>
        <div className="champ-archetype-pills" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "pool"}
            className={`champ-archetype-pill${tab === "pool" ? " is-active" : ""}`}
            onClick={() => setTab("pool")}
          >
            Pool Planner
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "matchup"}
            className={`champ-archetype-pill${tab === "matchup" ? " is-active" : ""}`}
            onClick={() => setTab("matchup")}
          >
            Matchup Prep
          </button>
        </div>
      </header>

      {error ? <p className="error">{error}</p> : null}

      {tab === "pool" ? (
        <div className="champ-tab-stack">
          <div className="champ-page-card">
            <div className="champ-page-card-head">
              <span className="champ-page-section-title">
                Your Champion Pool ({poolIds.length}/6)
              </span>
              <div className="champ-page-roles" role="tablist">
                {API_ROLES.map((r) => {
                  const ui = apiRoleToUiRole(r);
                  const icon = ROLE_ICONS[ui];
                  return (
                    <button
                      key={r}
                      type="button"
                      role="tab"
                      title={ui}
                      aria-selected={poolRole === r}
                      className={`champ-page-role-btn${poolRole === r ? " is-active" : ""}`}
                      onClick={() => selectPoolRole(r)}
                    >
                      {icon ? (
                        <img src={icon} alt="" width={18} height={18} />
                      ) : (
                        <span>{ui[0]}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="urban-pool-chips">
              {poolIds.map((cid) => {
                const name = championDisplayNameFromId(cid) ?? String(cid);
                const icon = championIconUrl(cid);
                return (
                  <div key={cid} className="urban-pool-chip">
                    {icon ? (
                      <img src={icon} alt={name} width={26} height={26} />
                    ) : null}
                    <button
                      type="button"
                      className="urban-pool-chip-name"
                      onClick={() => onOpenChampion(cid, poolRole)}
                    >
                      {name}
                    </button>
                    <button
                      type="button"
                      className="urban-pool-chip-x"
                      aria-label={`Remove ${name}`}
                      onClick={() => removeFromPool(cid)}
                    >
                      <X size={14} />
                    </button>
                  </div>
                );
              })}

              {poolIds.length < 6 ? (
                <div className="urban-picker-wrap" ref={addAnchorRef}>
                  <button
                    type="button"
                    className={`urban-pool-add-trigger${addOpen ? " is-open" : ""}`}
                    onClick={() => setAddOpen((o) => !o)}
                  >
                    <Plus size={15} aria-hidden />
                    <span>Add champion</span>
                  </button>
                  <ChampionDropdown
                    open={addOpen}
                    onClose={() => setAddOpen(false)}
                    catalog={catalog}
                    excludeIds={poolIds}
                    onSelect={addToPool}
                    placeholder="Search champion..."
                  />
                </div>
              ) : null}
            </div>

            {audit ? (
              <div className="urban-dmg-bar-wrap">
                <div className="urban-dmg-labels">
                  <span className="muted">Pool Damage Profile</span>
                  <span className="urban-dmg-legend">
                    <span className="dmg-ad-text">
                      AD {Math.round(audit.damageProfile.physicalPct * 100)}%
                    </span>
                    <span className="muted">|</span>
                    <span className="dmg-ap-text">
                      AP {Math.round(audit.damageProfile.magicPct * 100)}%
                    </span>
                    {audit.damageProfile.truePct >= 0.03 ? (
                      <>
                        <span className="muted">|</span>
                        <span className="dmg-true-text">
                          True {Math.round(audit.damageProfile.truePct * 100)}%
                        </span>
                      </>
                    ) : null}
                  </span>
                </div>
                <div className="urban-dmg-bar">
                  <div
                    className="urban-dmg-ad"
                    style={{
                      width: `${audit.damageProfile.physicalPct * 100}%`,
                    }}
                  />
                  <div
                    className="urban-dmg-ap"
                    style={{ width: `${audit.damageProfile.magicPct * 100}%` }}
                  />
                  <div
                    className="urban-dmg-true"
                    style={{ width: `${audit.damageProfile.truePct * 100}%` }}
                  />
                </div>
                {audit.damageProfile.warning ? (
                  <p className="urban-dmg-warn">
                    {audit.damageProfile.warning
                      .replace(/Physical \(AD\)/g, "AD")
                      .replace(/Magic \(AP\)/g, "AP")}
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>

          {auditLoading && !audit ? (
            <p className="muted">Auditing your champion pool…</p>
          ) : null}

          {audit ? (
            <>
              <div className="champ-page-card">
                <div className="champ-page-card-head">
                  <span className="champ-page-section-title">
                    Blind-Pick Safety
                  </span>
                  <span className="champ-page-card-stat muted">
                    Weighted vs top 25 {apiRoleToUiRole(poolRole)} picks
                  </span>
                </div>
                <div className="urban-blind-grid">
                  {audit.pool.map((c) => {
                    const name =
                      championDisplayNameFromId(c.championId) ??
                      String(c.championId);
                    const icon = championIconUrl(c.championId);
                    const scoreTone =
                      c.blindPickScore >= 60
                        ? "is-pos"
                        : c.blindPickScore <= 42
                          ? "is-neg"
                          : "";
                    return (
                      <div key={c.championId} className="urban-blind-card">
                        <div className="urban-blind-head">
                          <button
                            type="button"
                            className="urban-duo-champ"
                            onClick={() =>
                              onOpenChampion(c.championId, poolRole)
                            }
                          >
                            {icon ? (
                              <img
                                src={icon}
                                alt={name}
                                width={34}
                                height={34}
                              />
                            ) : null}
                            <div>
                              <strong>{name}</strong>
                              <div className="muted urban-blind-sub">
                                {pct(c.winRate)} WR | {c.games.toLocaleString()}
                              </div>
                            </div>
                          </button>
                          <div className="urban-blind-score">
                            <strong className={scoreTone}>
                              {c.blindPickScore}
                            </strong>
                            <span className="muted">Safety</span>
                          </div>
                        </div>

                        {c.worstMatchups.length > 0 ? (
                          <div className="urban-blind-worst">
                            <span className="muted">Tough:</span>
                            {c.worstMatchups.map((w) => {
                              const eIcon = championIconUrl(w.enemyChampionId);
                              const eName =
                                championDisplayNameFromId(w.enemyChampionId) ??
                                "";
                              return (
                                <button
                                  key={w.enemyChampionId}
                                  type="button"
                                  className="urban-mini-mu"
                                  title={`${eName}: ${pct(w.winRate)} WR`}
                                  onClick={() =>
                                    onOpenChampion(w.enemyChampionId, poolRole)
                                  }
                                >
                                  {eIcon ? (
                                    <img
                                      src={eIcon}
                                      alt={eName}
                                      width={22}
                                      height={22}
                                    />
                                  ) : null}
                                  <span className="is-neg">
                                    {Math.round(w.winRate * 100)}%
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="champ-two-col">
                <div className="champ-page-card">
                  <div className="champ-page-card-head">
                    <span className="champ-page-section-title">
                      Best Bans for Your Pool
                    </span>
                    <span className="champ-page-card-stat muted">
                      Enemy Pick | Best Pool WR
                    </span>
                  </div>
                  {audit.bestBans.length === 0 ? (
                    <p className="muted">
                      No glaring blind-spot threats found across top picks.
                    </p>
                  ) : (
                    <div className="champ-list">
                      {audit.bestBans.map((b) => {
                        const name =
                          championDisplayNameFromId(b.enemyChampionId) ??
                          String(b.enemyChampionId);
                        const icon = championIconUrl(b.enemyChampionId);
                        return (
                          <button
                            key={b.enemyChampionId}
                            type="button"
                            className="champ-list-row"
                            onClick={() =>
                              onOpenChampion(b.enemyChampionId, poolRole)
                            }
                          >
                            {icon ? (
                              <img
                                src={icon}
                                alt={name}
                                width={30}
                                height={30}
                                className="champ-list-icon"
                              />
                            ) : null}
                            <div className="champ-list-name">
                              <strong>{name}</strong>
                            </div>
                            <div className="champ-list-metrics">
                              <span className="muted">
                                {pct(b.enemyPickRate)} pick
                              </span>
                              <span className="champ-list-wr is-neg">
                                {pct(b.bestPoolWinRate)}
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="champ-page-card">
                  <div className="champ-page-card-head">
                    <span className="champ-page-section-title">
                      Suggested Pool Additions
                    </span>
                    <span className="champ-page-card-stat muted">
                      Covers your worst gaps
                    </span>
                  </div>
                  {audit.recommendedAdds.length === 0 ? (
                    <p className="muted">
                      Your pool already covers the top meta matchups well.
                    </p>
                  ) : (
                    <div className="champ-list">
                      {audit.recommendedAdds.map((rec) => {
                        const name =
                          championDisplayNameFromId(rec.championId) ??
                          String(rec.championId);
                        const icon = championIconUrl(rec.championId);
                        return (
                          <div
                            key={rec.championId}
                            className="champ-list-row is-static"
                          >
                            {icon ? (
                              <img
                                src={icon}
                                alt={name}
                                width={30}
                                height={30}
                                className="champ-list-icon"
                              />
                            ) : null}
                            <div className="champ-list-name">
                              <strong>{name}</strong>
                              <span className="muted">
                                Counters {rec.gapsCovered} pool gap
                                {rec.gapsCovered === 1 ? "" : "s"}
                              </span>
                            </div>
                            <div className="champ-list-metrics">
                              <span className="champ-list-wr is-pos">
                                {pct(rec.winRate)}
                              </span>
                              {poolIds.length < 6 ? (
                                <button
                                  type="button"
                                  className="urban-add-btn"
                                  onClick={() => addToPool(rec.championId)}
                                >
                                  <Plus size={14} />
                                  <span>Add</span>
                                </button>
                              ) : null}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </>
          ) : null}
        </div>
      ) : (
        /* MATCHUP PREP TAB */
        <div className="champ-tab-stack">
          <div className="champ-page-card">
            <div className="urban-mu-selectors">
              <div className="urban-picker-wrap" ref={myAnchorRef}>
                <span className="champ-page-section-title">Your Champion</span>
                <button
                  type="button"
                  className={`urban-mu-trigger${openPicker === "my" ? " is-open" : ""}`}
                  onClick={() =>
                    setOpenPicker((p) => (p === "my" ? null : "my"))
                  }
                >
                  <img
                    src={championIconUrl(myChampId)}
                    alt=""
                    width={34}
                    height={34}
                  />
                  <strong>
                    {championDisplayNameFromId(myChampId) ?? myChampId}
                  </strong>
                  <ChevronDown
                    size={16}
                    className="urban-mu-chevron muted"
                    aria-hidden
                  />
                </button>
                <ChampionDropdown
                  open={openPicker === "my"}
                  onClose={() => setOpenPicker(null)}
                  catalog={catalog}
                  onSelect={setMyChampId}
                  placeholder="Search your champion..."
                  fullWidth
                />
              </div>

              <div className="urban-mu-role-mid">
                <span className="muted">vs</span>
                <div className="champ-page-roles" role="tablist">
                  {API_ROLES.map((r) => {
                    const ui = apiRoleToUiRole(r);
                    const icon = ROLE_ICONS[ui];
                    return (
                      <button
                        key={r}
                        type="button"
                        role="tab"
                        title={ui}
                        aria-selected={muRole === r}
                        className={`champ-page-role-btn${muRole === r ? " is-active" : ""}`}
                        onClick={() => setMuRole(r)}
                      >
                        {icon ? (
                          <img src={icon} alt="" width={18} height={18} />
                        ) : (
                          <span>{ui[0]}</span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="urban-picker-wrap" ref={enemyAnchorRef}>
                <span className="champ-page-section-title">Enemy Champion</span>
                <button
                  type="button"
                  className={`urban-mu-trigger${openPicker === "enemy" ? " is-open" : ""}`}
                  onClick={() =>
                    setOpenPicker((p) => (p === "enemy" ? null : "enemy"))
                  }
                >
                  <img
                    src={championIconUrl(enemyChampId)}
                    alt=""
                    width={34}
                    height={34}
                  />
                  <strong>
                    {championDisplayNameFromId(enemyChampId) ?? enemyChampId}
                  </strong>
                  <ChevronDown
                    size={16}
                    className="urban-mu-chevron muted"
                    aria-hidden
                  />
                </button>
                <ChampionDropdown
                  open={openPicker === "enemy"}
                  onClose={() => setOpenPicker(null)}
                  catalog={catalog}
                  onSelect={setEnemyChampId}
                  placeholder="Search enemy champion..."
                  fullWidth
                />
              </div>
            </div>
          </div>

          {muLoading && !matchup ? (
            <p className="muted">Loading matchup breakdown…</p>
          ) : matchup ? (
            <>
              <div className="champ-kpi-strip">
                <div className="champ-kpi-card">
                  <span className="champ-kpi-label">Matchup WR</span>
                  <strong
                    className={`champ-kpi-value${matchup.winRate != null ? (matchup.winRate >= 0.51 ? " is-pos" : matchup.winRate <= 0.49 ? " is-neg" : "") : ""}`}
                  >
                    {pct(matchup.winRate)}
                  </strong>
                  <span className="champ-kpi-sub muted">
                    {matchup.games != null
                      ? `${matchup.games.toLocaleString()} games`
                      : "Low sample"}
                  </span>
                </div>

                <div className="champ-kpi-card">
                  <span className="champ-kpi-label">Lane Delta</span>
                  <strong
                    className={`champ-kpi-value${matchup.laneDelta != null ? (matchup.laneDelta >= 0 ? " is-pos" : " is-neg") : ""}`}
                  >
                    {matchup.laneDelta != null
                      ? `${matchup.laneDelta >= 0 ? "+" : ""}${Math.round(matchup.laneDelta * 1000) / 10}%`
                      : "—"}
                  </strong>
                  <span className="champ-kpi-sub muted">
                    Expected {pct(matchup.expectedWR)}
                  </span>
                </div>

                <div className="champ-kpi-card">
                  <span className="champ-kpi-label">Gold Diff @ 14</span>
                  <strong
                    className={`champ-kpi-value${matchup.gd14 != null ? (matchup.gd14 >= 0 ? " is-pos" : " is-neg") : ""}`}
                  >
                    {matchup.gd14 != null ? signed(matchup.gd14) : "—"}
                  </strong>
                  <span className="champ-kpi-sub muted">
                    CSD@14{" "}
                    {matchup.csd14 != null ? signed(matchup.csd14) : "—"} |
                    XPD@14{" "}
                    {matchup.xpd14 != null ? signed(matchup.xpd14) : "—"}
                  </span>
                </div>

                <div className="champ-kpi-card">
                  <span className="champ-kpi-label">1st Item Timing</span>
                  <strong className="champ-kpi-value">
                    {fmtMinSec(myRecs?.firstItems?.[0]?.avgCompletionMs)}
                  </strong>
                  <span className="champ-kpi-sub muted">
                    Enemy{" "}
                    {fmtMinSec(enemyRecs?.firstItems?.[0]?.avgCompletionMs)}
                  </span>
                </div>
              </div>

              {myRoleCurve.length > 0 && enemyRoleCurve.length > 0 ? (
                <div className="champ-page-card">
                  <div className="champ-page-card-head">
                    <span className="champ-page-section-title">
                      Power Spike Comparison
                    </span>
                    <span className="champ-page-card-stat muted">
                      {championDisplayNameFromId(myChampId)} vs{" "}
                      {championDisplayNameFromId(enemyChampId)}
                    </span>
                  </div>
                  <div className="champ-curve-list">
                    {(["0_25", "25_30", "30_35", "35_plus"] as const).map(
                      (b) => {
                        const a = myRoleCurve.find((p) => p.bucket === b);
                        const e = enemyRoleCurve.find((p) => p.bucket === b);
                        if (!a && !e) return null;
                        const aWr = a ? Math.round(a.winRate * 1000) / 10 : 50;
                        const eWr = e ? Math.round(e.winRate * 1000) / 10 : 50;
                        const aFill =
                          ((Math.max(38, Math.min(62, aWr)) - 38) / 24) * 100;
                        const eFill =
                          ((Math.max(38, Math.min(62, eWr)) - 38) / 24) * 100;
                        return (
                          <div key={b} className="urban-compare-curve-row">
                            <span className="champ-curve-label">
                              {BUCKET_LABELS[b]}
                            </span>
                            <div className="urban-compare-bars">
                              <div className="champ-curve-track">
                                <div className="champ-curve-midline" />
                                <div
                                  className="champ-curve-fill is-pos"
                                  style={{ width: `${aFill}%` }}
                                />
                              </div>
                              <div className="champ-curve-track">
                                <div className="champ-curve-midline" />
                                <div
                                  className="champ-curve-fill is-neg"
                                  style={{ width: `${eFill}%` }}
                                />
                              </div>
                            </div>
                            <div className="urban-compare-nums">
                              <span className="is-pos">{aWr}%</span>
                              <span className="muted">|</span>
                              <span className="is-neg">{eWr}%</span>
                            </div>
                          </div>
                        );
                      },
                    )}
                  </div>
                </div>
              ) : null}

              {myRecs?.firstItems?.length || enemyRecs?.firstItems?.length ? (
                <div className="champ-two-col">
                  <div className="champ-page-card">
                    <div className="champ-page-card-head">
                      <span className="champ-page-section-title">
                        {championDisplayNameFromId(myChampId)} Rush Items
                      </span>
                      <span className="champ-page-card-stat muted">
                        Avg Buy | WR
                      </span>
                    </div>
                    <div className="champ-list">
                      {(myRecs?.firstItems ?? []).slice(0, 3).map((st) => {
                        const id = Number(st.key);
                        if (!Number.isFinite(id) || id <= 0) return null;
                        return (
                          <div
                            key={st.key}
                            className="champ-list-row is-static"
                          >
                            <ItemIcon itemId={id} size={30} />
                            <div className="champ-list-name">
                              <strong>
                                {itemTip(id)?.title ?? `Item ${id}`}
                              </strong>
                            </div>
                            <div className="champ-list-metrics">
                              <span className="champ-list-tag">
                                {fmtMinSec(st.avgCompletionMs)}
                              </span>
                              <span className="champ-list-wr is-pos">
                                {pct(st.winRate)}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="champ-page-card">
                    <div className="champ-page-card-head">
                      <span className="champ-page-section-title">
                        {championDisplayNameFromId(enemyChampId)} Rush Items
                      </span>
                      <span className="champ-page-card-stat muted">
                        Avg Buy | WR
                      </span>
                    </div>
                    <div className="champ-list">
                      {(enemyRecs?.firstItems ?? []).slice(0, 3).map((st) => {
                        const id = Number(st.key);
                        if (!Number.isFinite(id) || id <= 0) return null;
                        return (
                          <div
                            key={st.key}
                            className="champ-list-row is-static"
                          >
                            <ItemIcon itemId={id} size={30} />
                            <div className="champ-list-name">
                              <strong>
                                {itemTip(id)?.title ?? `Item ${id}`}
                              </strong>
                            </div>
                            <div className="champ-list-metrics">
                              <span className="champ-list-tag">
                                {fmtMinSec(st.avgCompletionMs)}
                              </span>
                              <span className="champ-list-wr is-neg">
                                {pct(st.winRate)}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      )}
    </div>
  );
}
