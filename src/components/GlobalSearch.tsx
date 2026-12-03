import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import {
  championIconUrl,
  profileIconUrl,
  searchChampions,
  type ChampionSearchHit,
} from "../lib/ddragon";
import {
  SEARCH_REGIONS,
  normalizeSearchRegion,
  platformFromLcuRegion,
  routingForRegion,
  searchRegionLabel,
} from "../lib/regions";
import { api } from "../lib/tauri";
import type { NavId, SummonerInfo } from "../lib/types";
import {
  urbanRiotLookupAccount,
  urbanRiotSummonerByPuuid,
} from "../lib/urbanApi";

type Props = {
  settingsRegion: string;
  /** LCU region-locale shard for the signed-in player (e.g. "EUW"). */
  playerRegion?: string | null;
  onOpenPlayer: (player: SummonerInfo) => void;
  onOpenChampion: (championId: number) => void;
  onNavigate: (nav: NavId) => void;
  /** Imperative focus from Ctrl/Cmd+K */
  focusRequest?: number;
};

function defaultSearchRegion(
  playerRegion: string | null | undefined,
  settingsRegion: string | null | undefined,
) {
  const fromPlayer = platformFromLcuRegion(playerRegion);
  return normalizeSearchRegion(fromPlayer || settingsRegion || "euw1");
}

type NavHit = { id: NavId; label: string };
type PlayerHit = {
  gameName: string;
  tagLine: string;
  puuid: string;
  profileIconId?: number;
  summonerLevel?: number;
};

type ResultItem =
  | { kind: "player"; player: PlayerHit }
  | { kind: "champion"; champ: ChampionSearchHit }
  | { kind: "nav"; nav: NavHit };

const NAV_ITEMS: NavHit[] = [
  { id: "session", label: "Session" },
  { id: "profile", label: "Profile" },
  { id: "settings", label: "Settings" },
];

function parseRiotQuery(raw: string): { gameName: string; tagLine: string } | null {
  const q = raw.trim();
  const hash = q.lastIndexOf("#");
  if (hash <= 0) return null;
  const gameName = q.slice(0, hash).trim();
  const tagLine = q.slice(hash + 1).trim();
  if (!gameName || !tagLine) return null;
  return { gameName, tagLine };
}

function filterNav(query: string): NavHit[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...NAV_ITEMS];
  return NAV_ITEMS.filter((n) => n.label.toLowerCase().includes(q));
}

export function GlobalSearch({
  settingsRegion,
  playerRegion = null,
  onOpenPlayer,
  onOpenChampion,
  onNavigate,
  focusRequest = 0,
}: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const regionMenuRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const regionMenuId = useId();
  const [query, setQuery] = useState("");
  const [region, setRegion] = useState(() =>
    defaultSearchRegion(playerRegion, settingsRegion),
  );
  const [regionTouched, setRegionTouched] = useState(false);
  const [regionOpen, setRegionOpen] = useState(false);
  const [focused, setFocused] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [playerHit, setPlayerHit] = useState<PlayerHit | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lookupGen = useRef(0);

  useEffect(() => {
    if (regionTouched) return;
    setRegion(defaultSearchRegion(playerRegion, settingsRegion));
  }, [playerRegion, settingsRegion, regionTouched]);

  useEffect(() => {
    if (!regionOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const root = regionMenuRef.current;
      if (root && !root.contains(e.target as Node)) {
        setRegionOpen(false);
      }
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") setRegionOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [regionOpen]);

  useEffect(() => {
    if (focusRequest > 0) {
      setFocused(true);
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [focusRequest]);

  const navHits = filterNav(query);
  const champHits = useMemo(() => searchChampions(query, 8), [query]);
  const results: ResultItem[] = [
    ...(playerHit ? [{ kind: "player" as const, player: playerHit }] : []),
    ...champHits.map((champ) => ({ kind: "champion" as const, champ })),
    ...navHits.map((nav) => ({ kind: "nav" as const, nav })),
  ];

  useEffect(() => {
    setActiveIndex(0);
  }, [playerHit, query, region, champHits.length]);

  const runLookup = useCallback(async (raw: string, platform: string) => {
    const parsed = parseRiotQuery(raw);
    if (!parsed) {
      setPlayerHit(null);
      setError(null);
      setBusy(false);
      return;
    }

    const gen = ++lookupGen.current;
    setBusy(true);
    setError(null);
    try {
      const s = await api.getSettings();
      const routing = routingForRegion(platform);
      const riotOpts = {
        baseUrl: (s.urbanApiBaseUrl || "").trim(),
        apiKey: (s.urbanApiKey || "").trim(),
        region: platform,
        routing,
      };
      const account = await urbanRiotLookupAccount(
        riotOpts,
        parsed.gameName,
        parsed.tagLine,
      );
      if (gen !== lookupGen.current) return;
      const puuid = String(account.puuid ?? "").trim();
      const gameName =
        String(account.gameName ?? "").trim() || parsed.gameName;
      const tagLine =
        String(account.tagLine ?? "").trim() || parsed.tagLine;
      if (!puuid) throw new Error("Account lookup returned no puuid");

      let profileIconId: number | undefined;
      let summonerLevel: number | undefined;
      try {
        const summoner = await urbanRiotSummonerByPuuid(riotOpts, puuid);
        if (gen !== lookupGen.current) return;
        const icon = Number(summoner.profileIconId ?? 0);
        const level = Number(summoner.summonerLevel ?? 0);
        if (Number.isFinite(icon) && icon > 0) profileIconId = icon;
        if (Number.isFinite(level) && level > 0) summonerLevel = level;
      } catch {
        /* icon/level optional */
      }

      setPlayerHit({
        gameName,
        tagLine,
        puuid,
        profileIconId,
        summonerLevel,
      });
    } catch (e) {
      if (gen !== lookupGen.current) return;
      setPlayerHit(null);
      setError(String(e));
    } finally {
      if (gen === lookupGen.current) setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (!focused) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const parsed = parseRiotQuery(query);
    if (!parsed) {
      setPlayerHit(null);
      setError(null);
      setBusy(false);
      return;
    }
    debounceRef.current = setTimeout(() => {
      void runLookup(query, region);
    }, 300);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [query, region, focused, runLookup]);

  function close() {
    setFocused(false);
    setRegionOpen(false);
    inputRef.current?.blur();
  }

  function activate(item: ResultItem) {
    if (item.kind === "player") {
      const p = item.player;
      onOpenPlayer({
        gameName: p.gameName,
        tagLine: p.tagLine,
        puuid: p.puuid,
        displayName: `${p.gameName}#${p.tagLine}`,
        profileIconId: p.profileIconId,
        summonerLevel: p.summonerLevel,
      });
    } else if (item.kind === "champion") {
      onOpenChampion(item.champ.championId);
    } else {
      onNavigate(item.nav.id);
    }
    setQuery("");
    setPlayerHit(null);
    setError(null);
    close();
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => Math.min(i + 1, Math.max(0, results.length - 1)));
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => Math.max(i - 1, 0));
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      const item = results[activeIndex];
      if (item) {
        activate(item);
        return;
      }
      if (parseRiotQuery(query)) {
        void runLookup(query, region);
      }
    }
  }

  const showPanel = focused;

  return (
    <>
      {showPanel && (
        <button
          type="button"
          className="global-search-backdrop"
          aria-label="Dismiss search"
          onClick={close}
        />
      )}
      <div
        className={`global-search${focused ? " is-focused" : ""}`}
        role="search"
      >
        <div className="global-search-bar">
          <div
            className={`global-search-region${regionOpen ? " is-open" : ""}`}
            ref={regionMenuRef}
          >
            <button
              type="button"
              className="global-search-region-badge"
              aria-label="Region"
              aria-haspopup="listbox"
              aria-expanded={regionOpen}
              aria-controls={regionMenuId}
              onClick={(e) => {
                e.stopPropagation();
                setRegionOpen((open) => !open);
              }}
            >
              {searchRegionLabel(region)}
            </button>
            {regionOpen ? (
              <ul
                id={regionMenuId}
                className="global-search-region-menu"
                role="listbox"
                aria-label="Regions"
              >
                {SEARCH_REGIONS.map((r) => {
                  const active = r.platform === region;
                  return (
                    <li key={r.platform} role="none">
                      <button
                        type="button"
                        role="option"
                        aria-selected={active}
                        className={`global-search-region-option${
                          active ? " is-active" : ""
                        }`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setRegionTouched(true);
                          setRegion(r.platform);
                          setRegionOpen(false);
                        }}
                      >
                        {r.label}
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </div>
          <input
            ref={inputRef}
            className="global-search-input"
            type="search"
            placeholder="Search champion, Name#Tag, or jump… (Ctrl+K)"
            value={query}
            aria-autocomplete="list"
            aria-controls={listId}
            aria-expanded={showPanel}
            onChange={(e) => setQuery(e.target.value)}
            onFocus={() => {
              setFocused(true);
              setRegionOpen(false);
            }}
            onKeyDown={onKeyDown}
          />
          <kbd className="global-search-hint">Ctrl K</kbd>
        </div>

        {showPanel && (
          <div className="global-search-panel" id={listId} role="listbox">
            {busy && <p className="global-search-status muted">Looking up…</p>}
            {error && !busy && (
              <p className="global-search-status error">{error}</p>
            )}
            {!busy && !error && parseRiotQuery(query) && !playerHit && (
              <p className="global-search-status muted">No player found.</p>
            )}
            {results.length === 0 && !busy && !parseRiotQuery(query) && (
              <p className="global-search-status muted">
                Type a champion name, Name#Tag, or filter pages.
              </p>
            )}
            <ul className="global-search-results">
              {results.map((item, index) => {
                const active = index === activeIndex;
                if (item.kind === "player") {
                  const p = item.player;
                  const icon = p.profileIconId
                    ? profileIconUrl(p.profileIconId)
                    : null;
                  return (
                    <li key={`player-${p.puuid}`}>
                      <button
                        type="button"
                        role="option"
                        aria-selected={active}
                        className={`global-search-result${active ? " is-active" : ""}`}
                        onMouseEnter={() => setActiveIndex(index)}
                        onClick={() => activate(item)}
                      >
                        {icon ? (
                          <img
                            className="global-search-avatar"
                            src={icon}
                            alt=""
                            width={28}
                            height={28}
                          />
                        ) : (
                          <span className="global-search-avatar placeholder" />
                        )}
                        <span className="global-search-result-main">
                          <span className="global-search-result-title">
                            {p.gameName}
                            <span className="muted">#{p.tagLine}</span>
                          </span>
                          <span className="muted global-search-result-meta">
                            Player · {searchRegionLabel(region)}
                            {p.summonerLevel
                              ? ` · Lv ${p.summonerLevel}`
                              : ""}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                }
                if (item.kind === "champion") {
                  const c = item.champ;
                  const icon = championIconUrl(c.championId);
                  return (
                    <li key={`champ-${c.championId}`}>
                      <button
                        type="button"
                        role="option"
                        aria-selected={active}
                        className={`global-search-result${active ? " is-active" : ""}`}
                        onMouseEnter={() => setActiveIndex(index)}
                        onClick={() => activate(item)}
                      >
                        {icon ? (
                          <img
                            className="global-search-avatar"
                            src={icon}
                            alt=""
                            width={28}
                            height={28}
                          />
                        ) : (
                          <span className="global-search-avatar placeholder" />
                        )}
                        <span className="global-search-result-main">
                          <span className="global-search-result-title">
                            {c.name}
                          </span>
                          <span className="muted global-search-result-meta">
                            Champion
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                }
                return (
                  <li key={`nav-${item.nav.id}`}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={active}
                      className={`global-search-result${active ? " is-active" : ""}`}
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => activate(item)}
                    >
                      <span className="global-search-nav-badge">Go</span>
                      <span className="global-search-result-main">
                        <span className="global-search-result-title">
                          {item.nav.label}
                        </span>
                        <span className="muted global-search-result-meta">
                          Navigate
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
    </>
  );
}
