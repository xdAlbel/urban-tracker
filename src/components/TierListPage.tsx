import { ArrowDown, ArrowUp, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { URBAN_API_BASE_URL } from "../lib/apiConfig";
import {
  championDisplayNameFromId,
  championIconUrl,
  getDdragonVersion,
} from "../lib/ddragon";
import { patchMajorMinor } from "../lib/patch";
import { API_ROLES, apiRoleToUiRole } from "../lib/roleGuess";
import {
  urbanChampionTierList,
  urbanPatchMovers,
  urbanTopDuos,
  type UrbanDuoPairKey,
  type UrbanPatchMoversResponse,
  type UrbanTierListEntry,
  type UrbanTopDuoEntry,
} from "../lib/urbanApi";
import { ROLE_ICONS } from "./TeamPlayerCell";

type Props = {
  patch: string | null;
  onOpenChampion: (championId: number, role?: string) => void;
};

type MetaTab = "tierlist" | "duos";
type SortCol = "tier" | "winRate" | "pickRate" | "banRate" | "games";

const PAGE_SIZE = 25;

const DUO_PAIRS: { key: UrbanDuoPairKey; label: string }[] = [
  { key: "BOTTOM_UTILITY", label: "Bot | Support" },
  { key: "MIDDLE_JUNGLE", label: "Mid | Jungle" },
  { key: "TOP_JUNGLE", label: "Top | Jungle" },
];

function pct(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  return `${Math.round(n * 1000) / 10}%`;
}

function signedPct(n: number): string {
  const v = Math.round(n * 1000) / 10;
  return `${v >= 0 ? "+" : ""}${v}%`;
}

export function TierListPage({ patch, onOpenChampion }: Props) {
  const apiPatch =
    patchMajorMinor(patch) ?? patchMajorMinor(getDdragonVersion());
  const [tab, setTab] = useState<MetaTab>("tierlist");
  const [role, setRole] = useState<string>("ALL");
  const [query, setQuery] = useState("");
  const [sortCol, setSortCol] = useState<SortCol>("tier");
  const [sortAsc, setSortAsc] = useState(false);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const [entries, setEntries] = useState<UrbanTierListEntry[]>([]);
  const [movers, setMovers] = useState<UrbanPatchMoversResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [duoPair, setDuoPair] = useState<UrbanDuoPairKey>("BOTTOM_UTILITY");
  const [duos, setDuos] = useState<UrbanTopDuoEntry[]>([]);
  const [duoQuery, setDuoQuery] = useState("");
  const [duoVisibleCount, setDuoVisibleCount] = useState(PAGE_SIZE);
  const [duosLoading, setDuosLoading] = useState(false);

  const tierSentinelRef = useRef<HTMLDivElement | null>(null);
  const duoSentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [role, query, sortCol, sortAsc, tab]);

  useEffect(() => {
    setDuoVisibleCount(PAGE_SIZE);
  }, [duoPair, duoQuery, tab]);

  useEffect(() => {
    if (!apiPatch || tab !== "tierlist") return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    Promise.all([
      urbanChampionTierList(URBAN_API_BASE_URL, {
        patch: apiPatch,
        role: role !== "ALL" ? role : undefined,
        tier: "EMERALD_PLUS",
      }),
      urbanPatchMovers(URBAN_API_BASE_URL, {
        patch: apiPatch,
        role: role !== "ALL" ? role : undefined,
        tier: "EMERALD_PLUS",
        limit: 4,
      }).catch(() => null),
    ])
      .then(([list, mov]) => {
        if (cancelled) return;
        setEntries(list);
        setMovers(mov);
      })
      .catch((e) => {
        if (!cancelled) setError(String(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [apiPatch, role, tab]);

  useEffect(() => {
    if (!apiPatch || tab !== "duos") return;
    let cancelled = false;
    setDuosLoading(true);
    setError(null);
    urbanTopDuos(URBAN_API_BASE_URL, {
      patch: apiPatch,
      pair: duoPair,
      tier: "EMERALD_PLUS",
      limit: 60,
    })
      .then((res) => {
        if (!cancelled) setDuos(res.duos ?? []);
      })
      .catch((e) => {
        if (!cancelled) setError(String(e));
      })
      .finally(() => {
        if (!cancelled) setDuosLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [apiPatch, duoPair, tab]);

  function toggleSort(col: SortCol) {
    if (sortCol === col) {
      setSortAsc((v) => !v);
    } else {
      setSortCol(col);
      setSortAsc(false);
    }
  }

  const filteredEntries = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = entries.filter((e) => {
      if (!q) return true;
      const name = (
        championDisplayNameFromId(e.championId) ?? String(e.championId)
      ).toLowerCase();
      return name.includes(q);
    });
    const dir = sortAsc ? 1 : -1;
    return [...list].sort((a, b) => {
      let diff = 0;
      if (sortCol === "tier") diff = a.score - b.score;
      else if (sortCol === "winRate") diff = a.winRate - b.winRate;
      else if (sortCol === "pickRate") diff = a.pickRate - b.pickRate;
      else if (sortCol === "banRate") diff = a.banRate - b.banRate;
      else diff = a.games - b.games;
      return diff * dir || b.games - a.games;
    });
  }, [entries, query, sortCol, sortAsc]);

  const visibleEntries = useMemo(
    () => filteredEntries.slice(0, visibleCount),
    [filteredEntries, visibleCount],
  );
  const hasMoreEntries = visibleCount < filteredEntries.length;

  const filteredDuos = useMemo(() => {
    const q = duoQuery.trim().toLowerCase();
    if (!q) return duos;
    return duos.filter((d) => {
      const a = (championDisplayNameFromId(d.championId) ?? "").toLowerCase();
      const b = (
        championDisplayNameFromId(d.allyChampionId) ?? ""
      ).toLowerCase();
      return a.includes(q) || b.includes(q);
    });
  }, [duos, duoQuery]);

  const visibleDuos = useMemo(
    () => filteredDuos.slice(0, duoVisibleCount),
    [filteredDuos, duoVisibleCount],
  );
  const hasMoreDuos = duoVisibleCount < filteredDuos.length;

  // Scroll-to-load IntersectionObserver for Tier List
  useEffect(() => {
    if (tab !== "tierlist" || !hasMoreEntries) return;
    const node = tierSentinelRef.current;
    if (!node) return;
    const obs = new IntersectionObserver(
      (hits) => {
        if (hits.some((h) => h.isIntersecting)) {
          setVisibleCount((c) => c + PAGE_SIZE);
        }
      },
      { rootMargin: "220px" },
    );
    obs.observe(node);
    return () => obs.disconnect();
  }, [tab, hasMoreEntries, visibleCount]);

  // Scroll-to-load IntersectionObserver for Duo Lab
  useEffect(() => {
    if (tab !== "duos" || !hasMoreDuos) return;
    const node = duoSentinelRef.current;
    if (!node) return;
    const obs = new IntersectionObserver(
      (hits) => {
        if (hits.some((h) => h.isIntersecting)) {
          setDuoVisibleCount((c) => c + PAGE_SIZE);
        }
      },
      { rootMargin: "220px" },
    );
    obs.observe(node);
    return () => obs.disconnect();
  }, [tab, hasMoreDuos, duoVisibleCount]);

  const hasMovers =
    movers && (movers.risers.length > 0 || movers.fallers.length > 0);

  return (
    <div className="urban-page">
      <header className="urban-page-head">
        <h1 className="urban-page-title">Meta &amp; Tier List</h1>
        <div className="champ-archetype-pills" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "tierlist"}
            className={`champ-archetype-pill${tab === "tierlist" ? " is-active" : ""}`}
            onClick={() => setTab("tierlist")}
          >
            Tier List
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "duos"}
            className={`champ-archetype-pill${tab === "duos" ? " is-active" : ""}`}
            onClick={() => setTab("duos")}
          >
            Duo Lab
          </button>
        </div>
      </header>

      {error ? <p className="error">{error}</p> : null}

      {tab === "tierlist" ? (
        <>
          {hasMovers ? (
            <div className="champ-two-col">
              {movers.risers.length > 0 ? (
                <div className="champ-page-card">
                  <div className="champ-page-card-head">
                    <span className="champ-page-section-title">
                      Patch Risers
                    </span>
                    <span className="champ-page-card-stat muted">
                      vs {movers.prevPatch}
                    </span>
                  </div>
                  <div className="champ-list">
                    {movers.risers.map((m) => {
                      const name =
                        championDisplayNameFromId(m.championId) ??
                        String(m.championId);
                      const icon = championIconUrl(m.championId);
                      const uiRole = apiRoleToUiRole(m.role);
                      const rIcon = ROLE_ICONS[uiRole];
                      return (
                        <button
                          key={`r-${m.championId}-${m.role}`}
                          type="button"
                          className="champ-list-row"
                          onClick={() => onOpenChampion(m.championId, m.role)}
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
                            <span className="champ-list-name-line">
                              <strong>{name}</strong>
                              {rIcon ? (
                                <img
                                  src={rIcon}
                                  alt=""
                                  width={15}
                                  height={15}
                                  className="champ-list-role-icon"
                                />
                              ) : null}
                            </span>
                          </div>
                          <div className="champ-list-metrics">
                            <span className="champ-list-tag is-pos">
                              {signedPct(m.delta)}
                            </span>
                            <span className="champ-list-wr is-pos">
                              {pct(m.winRate)}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {movers.fallers.length > 0 ? (
                <div className="champ-page-card">
                  <div className="champ-page-card-head">
                    <span className="champ-page-section-title">
                      Patch Fallers
                    </span>
                    <span className="champ-page-card-stat muted">
                      vs {movers.prevPatch}
                    </span>
                  </div>
                  <div className="champ-list">
                    {movers.fallers.map((m) => {
                      const name =
                        championDisplayNameFromId(m.championId) ??
                        String(m.championId);
                      const icon = championIconUrl(m.championId);
                      const uiRole = apiRoleToUiRole(m.role);
                      const rIcon = ROLE_ICONS[uiRole];
                      return (
                        <button
                          key={`f-${m.championId}-${m.role}`}
                          type="button"
                          className="champ-list-row"
                          onClick={() => onOpenChampion(m.championId, m.role)}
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
                            <span className="champ-list-name-line">
                              <strong>{name}</strong>
                              {rIcon ? (
                                <img
                                  src={rIcon}
                                  alt=""
                                  width={15}
                                  height={15}
                                  className="champ-list-role-icon"
                                />
                              ) : null}
                            </span>
                          </div>
                          <div className="champ-list-metrics">
                            <span className="champ-list-tag is-neg">
                              {signedPct(m.delta)}
                            </span>
                            <span className="champ-list-wr is-neg">
                              {pct(m.winRate)}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="urban-filter-bar">
            <div className="champ-page-roles" role="tablist" aria-label="Role">
              <button
                type="button"
                role="tab"
                aria-selected={role === "ALL"}
                className={`champ-page-role-btn urban-role-all${role === "ALL" ? " is-active" : ""}`}
                onClick={() => setRole("ALL")}
              >
                All
              </button>
              {API_ROLES.map((r) => {
                const ui = apiRoleToUiRole(r);
                const icon = ROLE_ICONS[ui];
                return (
                  <button
                    key={r}
                    type="button"
                    role="tab"
                    aria-label={ui}
                    title={ui}
                    aria-selected={role === r}
                    className={`champ-page-role-btn${role === r ? " is-active" : ""}`}
                    onClick={() => setRole(r)}
                  >
                    {icon ? (
                      <img src={icon} alt="" width={20} height={20} />
                    ) : (
                      <span>{ui[0]}</span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="urban-search-box">
              <Search size={15} strokeWidth={2} aria-hidden />
              <input
                type="search"
                placeholder="Filter champion..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
          </div>

          <div className="champ-page-card urban-table-card">
            {loading && entries.length === 0 ? (
              <p className="muted">Loading tier list…</p>
            ) : visibleEntries.length === 0 ? (
              <p className="muted">No tier list data yet for this filter.</p>
            ) : (
              <>
                <div className="urban-table-wrap">
                  <table className="urban-table">
                    <thead>
                      <tr>
                        <th className="is-rank">#</th>
                        <th>Champion</th>
                        <th>Role</th>
                        <th>
                          <button
                            type="button"
                            className="urban-sort-btn"
                            onClick={() => toggleSort("tier")}
                          >
                            Tier
                            {sortCol === "tier" ? (
                              sortAsc ? (
                                <ArrowUp size={13} />
                              ) : (
                                <ArrowDown size={13} />
                              )
                            ) : null}
                          </button>
                        </th>
                        <th className="is-num">
                          <button
                            type="button"
                            className="urban-sort-btn"
                            onClick={() => toggleSort("winRate")}
                          >
                            Win Rate
                            {sortCol === "winRate" ? (
                              sortAsc ? (
                                <ArrowUp size={13} />
                              ) : (
                                <ArrowDown size={13} />
                              )
                            ) : null}
                          </button>
                        </th>
                        <th className="is-num">
                          <button
                            type="button"
                            className="urban-sort-btn"
                            onClick={() => toggleSort("pickRate")}
                          >
                            Pick
                            {sortCol === "pickRate" ? (
                              sortAsc ? (
                                <ArrowUp size={13} />
                              ) : (
                                <ArrowDown size={13} />
                              )
                            ) : null}
                          </button>
                        </th>
                        <th className="is-num">
                          <button
                            type="button"
                            className="urban-sort-btn"
                            onClick={() => toggleSort("banRate")}
                          >
                            Ban
                            {sortCol === "banRate" ? (
                              sortAsc ? (
                                <ArrowUp size={13} />
                              ) : (
                                <ArrowDown size={13} />
                              )
                            ) : null}
                          </button>
                        </th>
                        <th className="is-num">
                          <button
                            type="button"
                            className="urban-sort-btn"
                            onClick={() => toggleSort("games")}
                          >
                            Games
                            {sortCol === "games" ? (
                              sortAsc ? (
                                <ArrowUp size={13} />
                              ) : (
                                <ArrowDown size={13} />
                              )
                            ) : null}
                          </button>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {visibleEntries.map((row, idx) => {
                        const name =
                          championDisplayNameFromId(row.championId) ??
                          String(row.championId);
                        const icon = championIconUrl(row.championId);
                        const uiRole = apiRoleToUiRole(row.role);
                        const rIcon = ROLE_ICONS[uiRole];
                        const wrTone =
                          row.winRate >= 0.515
                            ? "is-pos"
                            : row.winRate <= 0.485
                              ? "is-neg"
                              : "";
                        return (
                          <tr
                            key={`${row.championId}-${row.role}`}
                            className="urban-table-row"
                            onClick={() =>
                              onOpenChampion(row.championId, row.role)
                            }
                          >
                            <td className="is-rank muted">{idx + 1}</td>
                            <td>
                              <div className="urban-table-champ">
                                {icon ? (
                                  <img
                                    src={icon}
                                    alt={name}
                                    width={30}
                                    height={30}
                                    loading="lazy"
                                  />
                                ) : null}
                                <strong>{name}</strong>
                              </div>
                            </td>
                            <td>
                              <span className="urban-table-role">
                                {rIcon ? (
                                  <img
                                    src={rIcon}
                                    alt=""
                                    width={16}
                                    height={16}
                                  />
                                ) : null}
                                <span className="muted">{uiRole}</span>
                              </span>
                            </td>
                            <td>
                              <span
                                className={`urban-tier-badge is-tier-${row.tier.replace("+", "plus").toLowerCase()}`}
                              >
                                {row.tier}
                              </span>
                            </td>
                            <td className={`is-num urban-td-wr ${wrTone}`}>
                              {pct(row.winRate)}
                            </td>
                            <td className="is-num">{pct(row.pickRate)}</td>
                            <td className="is-num muted">
                              {pct(row.banRate)}
                            </td>
                            <td className="is-num muted">
                              {row.games.toLocaleString()}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {hasMoreEntries ? (
                  <div ref={tierSentinelRef} className="urban-scroll-more">
                    <span className="muted">
                      Showing {visibleEntries.length} of{" "}
                      {filteredEntries.length}
                    </span>
                  </div>
                ) : null}
              </>
            )}
          </div>
        </>
      ) : (
        <>
          <div className="urban-filter-bar">
            <div className="champ-archetype-pills" role="tablist">
              {DUO_PAIRS.map((p) => (
                <button
                  key={p.key}
                  type="button"
                  role="tab"
                  aria-selected={duoPair === p.key}
                  className={`champ-archetype-pill${duoPair === p.key ? " is-active" : ""}`}
                  onClick={() => setDuoPair(p.key)}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <div className="urban-search-box">
              <Search size={15} strokeWidth={2} aria-hidden />
              <input
                type="search"
                placeholder="Filter duo champion..."
                value={duoQuery}
                onChange={(e) => setDuoQuery(e.target.value)}
              />
            </div>
          </div>

          <div className="champ-page-card urban-table-card">
            {duosLoading && duos.length === 0 ? (
              <p className="muted">Loading top duos…</p>
            ) : visibleDuos.length === 0 ? (
              <p className="muted">No duo synergy data yet for this pair.</p>
            ) : (
              <>
                <div className="urban-table-wrap">
                  <table className="urban-table">
                    <thead>
                      <tr>
                        <th className="is-rank">#</th>
                        <th>Duo</th>
                        <th className="is-num">Duo WR</th>
                        <th className="is-num">Synergy Delta</th>
                        <th className="is-num">Expected WR</th>
                        <th className="is-num">Games</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visibleDuos.map((d, idx) => {
                        const nameA =
                          championDisplayNameFromId(d.championId) ??
                          String(d.championId);
                        const nameB =
                          championDisplayNameFromId(d.allyChampionId) ??
                          String(d.allyChampionId);
                        const iconA = championIconUrl(d.championId);
                        const iconB = championIconUrl(d.allyChampionId);
                        const deltaTone =
                          d.synergyDelta >= 0 ? "is-pos" : "is-neg";
                        return (
                          <tr
                            key={`${d.championId}-${d.allyChampionId}`}
                            className="urban-table-row"
                          >
                            <td className="is-rank muted">{idx + 1}</td>
                            <td>
                              <div className="urban-duo-pair">
                                <button
                                  type="button"
                                  className="urban-duo-champ"
                                  onClick={() =>
                                    onOpenChampion(d.championId, d.role)
                                  }
                                >
                                  {iconA ? (
                                    <img
                                      src={iconA}
                                      alt={nameA}
                                      width={30}
                                      height={30}
                                      loading="lazy"
                                    />
                                  ) : null}
                                  <strong>{nameA}</strong>
                                </button>
                                <span className="muted">+</span>
                                <button
                                  type="button"
                                  className="urban-duo-champ"
                                  onClick={() =>
                                    onOpenChampion(d.allyChampionId, d.allyRole)
                                  }
                                >
                                  {iconB ? (
                                    <img
                                      src={iconB}
                                      alt={nameB}
                                      width={30}
                                      height={30}
                                      loading="lazy"
                                    />
                                  ) : null}
                                  <strong>{nameB}</strong>
                                </button>
                              </div>
                            </td>
                            <td className="is-num urban-td-wr is-pos">
                              {pct(d.winRate)}
                            </td>
                            <td className={`is-num urban-td-wr ${deltaTone}`}>
                              {signedPct(d.synergyDelta)}
                            </td>
                            <td className="is-num muted">
                              {pct(d.expectedWR)}
                            </td>
                            <td className="is-num muted">
                              {d.games.toLocaleString()}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {hasMoreDuos ? (
                  <div ref={duoSentinelRef} className="urban-scroll-more">
                    <span className="muted">
                      Showing {visibleDuos.length} of {filteredDuos.length}
                    </span>
                  </div>
                ) : null}
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
