import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { RefreshCw, Search, Settings2 } from "lucide-react";
import { URBAN_API_BASE_URL } from "../lib/apiConfig";
import {
  championSplashUrl,
  pickMostPlayedChampion,
  profileIconUrl,
} from "../lib/ddragon";
import {
  parseRankedQueues,
  rankCrestUrl,
  type RankedQueueDisplay,
} from "../lib/rankAssets";
import {
  SEARCH_REGIONS,
  canonicalizePlatformRegion,
  normalizeSearchRegion,
  routingForRegion,
} from "../lib/regions";
import { api } from "../lib/tauri";
import type { SummonerInfo } from "../lib/types";
import { hasSummonerIdentity, mergeSummoner, summonerRiotId } from "../lib/types";
import {
  urbanRiotAccountByPuuid,
  urbanRiotLookupAccount,
  urbanRiotRankedByPuuid,
  urbanRiotSummonerByPuuid,
} from "../lib/urbanApi";
import { BadgesTab } from "./BadgesTab";
import { ChampionsTab } from "./ChampionsTab";
import { GameTooltip } from "./GameTooltip";
import { MasteryTab } from "./MasteryTab";
import {
  MatchHistoryPanel,
  type MatchHistoryHandle,
  type MatchSummary,
} from "./MatchHistoryPanel";

type Props = {
  summoner: SummonerInfo | null;
  /** When true, identity.puuid is Riot Match-V5 (clicked player), not LCU. */
  trustPuuid?: boolean;
  lcuConnected?: boolean;
  defaultRegion?: string;
  onSelectPlayer?: (player: SummonerInfo) => void;
  onOpenBrief?: (matchId: string, puuid?: string, region?: string) => void;
  onLinkSummoner?: (player: SummonerInfo, region: string) => void;
  onFocusSearch?: () => void;
  onOpenSettings?: () => void;
};

type ProfileTab = "history" | "champions" | "mastery" | "badges" | "tips";

const TABS: { id: ProfileTab; label: string }[] = [
  { id: "history", label: "History" },
  { id: "champions", label: "Champions" },
  { id: "mastery", label: "Mastery" },
  { id: "badges", label: "Badges" },
  { id: "tips", label: "Tips" },
];

function playerKey(summoner: SummonerInfo | null, trustPuuid: boolean): string {
  if (trustPuuid && summoner?.puuid?.trim()) {
    return `puuid:${summoner.puuid.trim()}`;
  }
  const riot = summonerRiotId(summoner);
  if (riot) return `riot:${riot.gameName}#${riot.tagLine}`;
  return `puuid:${summoner?.puuid?.trim() ?? ""}`;
}

function Placeholder({ label }: { label: string }) {
  return (
    <div className="profile-tab-placeholder">
      <p className="muted">{label} - coming soon.</p>
    </div>
  );
}

function FirstRunEmptyState({
  lcuConnected,
  defaultRegion,
  onLinkSummoner,
  onFocusSearch,
  onOpenSettings,
}: {
  lcuConnected: boolean;
  defaultRegion: string;
  onLinkSummoner?: (player: SummonerInfo, region: string) => void;
  onFocusSearch?: () => void;
  onOpenSettings?: () => void;
}) {
  const [riotInput, setRiotInput] = useState("");
  const [region, setRegion] = useState(() =>
    normalizeSearchRegion(defaultRegion || "euw1"),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setRegion(normalizeSearchRegion(defaultRegion || "euw1"));
  }, [defaultRegion]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = riotInput.trim();
    const hash = trimmed.lastIndexOf("#");
    const gameName = hash > 0 ? trimmed.slice(0, hash).trim() : "";
    const tagLine = hash > 0 ? trimmed.slice(hash + 1).trim() : "";
    if (!gameName || !tagLine) {
      setError("Enter your Riot ID as Name#Tag (for example, Faker#KR1).");
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const platform = canonicalizePlatformRegion(region);
      const riotOpts = {
        baseUrl: URBAN_API_BASE_URL,
        region: platform,
        routing: routingForRegion(platform),
      };
      const account = await urbanRiotLookupAccount(riotOpts, gameName, tagLine);
      const puuid = String(account.puuid ?? "").trim();
      const resolvedName = String(account.gameName ?? "").trim() || gameName;
      const resolvedTag = String(account.tagLine ?? "").trim() || tagLine;
      if (!puuid) throw new Error("Could not find that Riot ID.");

      let profileIconId: number | undefined;
      let summonerLevel: number | undefined;
      try {
        const sum = await urbanRiotSummonerByPuuid(riotOpts, puuid);
        const icon = Number(sum.profileIconId ?? 0);
        const lvl = Number(sum.summonerLevel ?? 0);
        if (Number.isFinite(icon) && icon > 0) profileIconId = icon;
        if (Number.isFinite(lvl) && lvl > 0) summonerLevel = lvl;
      } catch {
        /* icon and level are optional */
      }

      onLinkSummoner?.(
        {
          gameName: resolvedName,
          tagLine: resolvedTag,
          displayName: `${resolvedName}#${resolvedTag}`,
          profileIconId,
          summonerLevel,
          region: platform,
        },
        platform,
      );
    } catch (err) {
      const msg = String(err);
      if (/404|not found/i.test(msg)) {
        setError("Player not found. Check your Name#Tag and region.");
      } else {
        setError(msg);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="profile-empty-wrap">
      <section className="profile-empty-card">
        <div className="profile-empty-status">
          <span
            className={`profile-empty-dot${lcuConnected ? " is-live" : ""}`}
            aria-hidden
          />
          <span className="muted">
            {lcuConnected
              ? "League Client connected | Waiting for sign-in"
              : "Waiting for League Client"}
          </span>
        </div>

        <h2>Connect your League account</h2>
        <p className="muted profile-empty-sub">
          Open League of Legends and Urban will automatically link your profile,
          load your match history and badges, and activate champ select and live
          game tools.
        </p>

        {onLinkSummoner ? (
          <form className="profile-empty-form" onSubmit={(e) => void onSubmit(e)}>
            <label className="profile-empty-form-label" htmlFor="first-run-riot-id">
              Or link your Riot ID without opening League
            </label>
            <div className="profile-empty-inputs">
              <select
                aria-label="Region"
                className="profile-empty-region"
                value={region}
                onChange={(e) => setRegion(normalizeSearchRegion(e.target.value))}
                disabled={busy}
              >
                {SEARCH_REGIONS.map((r) => (
                  <option key={r.platform} value={r.platform}>
                    {r.label}
                  </option>
                ))}
              </select>
              <input
                id="first-run-riot-id"
                type="text"
                placeholder="GameName#TAG"
                value={riotInput}
                onChange={(e) => {
                  setRiotInput(e.target.value);
                  if (error) setError(null);
                }}
                disabled={busy}
              />
              <button type="submit" disabled={busy || !riotInput.trim()}>
                {busy ? "Linking…" : "Link profile"}
              </button>
            </div>
            {error ? <p className="error profile-empty-error">{error}</p> : null}
          </form>
        ) : null}

        <div className="profile-empty-actions">
          {onFocusSearch ? (
            <button
              type="button"
              className="secondary profile-empty-action"
              onClick={onFocusSearch}
            >
              <Search size={15} strokeWidth={2} aria-hidden />
              Search champions or players
              <kbd className="profile-empty-kbd">Ctrl K</kbd>
            </button>
          ) : null}
          {onOpenSettings ? (
            <button
              type="button"
              className="secondary profile-empty-action"
              onClick={onOpenSettings}
            >
              <Settings2 size={15} strokeWidth={2} aria-hidden />
              Settings
            </button>
          ) : null}
        </div>
      </section>
    </div>
  );
}

export function ProfilePage({
  summoner,
  trustPuuid = false,
  lcuConnected = false,
  defaultRegion = "euw1",
  onSelectPlayer,
  onOpenBrief,
  onLinkSummoner,
  onFocusSearch,
  onOpenSettings,
}: Props) {
  const summonerKey = playerKey(summoner, trustPuuid);
  const [tab, setTab] = useState<ProfileTab>("history");
  const [splashUrl, setSplashUrl] = useState<string | null>(null);
  const [matches, setMatches] = useState<MatchSummary[]>([]);
  const [matchesLoading, setMatchesLoading] = useState(true);
  const [masteryVisited, setMasteryVisited] = useState(false);
  const [historyEpoch, setHistoryEpoch] = useState(0);
  const [historyBusy, setHistoryBusy] = useState(false);
  const [masteryBusy, setMasteryBusy] = useState(false);
  const [badgesBusy, setBadgesBusy] = useState(false);
  const [rankedQueues, setRankedQueues] = useState<RankedQueueDisplay[]>([]);
  const [rankRefreshNonce, setRankRefreshNonce] = useState(0);
  const resolvedApiPuuidRef = useRef<{ key: string; puuid: string } | null>(null);
  const historyRef = useRef<MatchHistoryHandle>(null);
  const tabsSentinelRef = useRef<HTMLDivElement>(null);
  const tabsRowRef = useRef<HTMLDivElement>(null);
  const [profileIdentity, setProfileIdentity] = useState<SummonerInfo | null>(
    summoner,
  );
  const [identityKey, setIdentityKey] = useState(summonerKey);

  if (summonerKey !== identityKey) {
    setIdentityKey(summonerKey);
    setProfileIdentity(summoner);
    setMatches([]);
    setMatchesLoading(true);
    setSplashUrl(null);
    setMasteryVisited(false);
    setHistoryEpoch(0);
    setHistoryBusy(false);
    setMasteryBusy(false);
    setBadgesBusy(false);
    setRankedQueues([]);
    setRankRefreshNonce(0);
    resolvedApiPuuidRef.current = null;
    setTab("history");
  }

  const riotId = summonerRiotId(profileIdentity);
  const iconId = profileIdentity?.profileIconId ?? 29;
  const src = profileIconUrl(iconId);
  const level = profileIdentity?.summonerLevel;

  const onMatchesLoaded = useCallback((next: MatchSummary[]) => {
    setMatches(next);
    setMatchesLoading(false);
    const champ = pickMostPlayedChampion(next.map((m) => m.champion));
    setSplashUrl(champ ? championSplashUrl(champ) : null);
    // Refresh Badges after history sync (or empty history).
    if (next.some((m) => Array.isArray(m.badges)) || next.length === 0) {
      setHistoryEpoch((n) => n + 1);
    }
  }, []);

  const onIdentityResolved = useCallback(
    (partial: SummonerInfo) => {
      setProfileIdentity((prev) => {
        if (!trustPuuid) {
          const { puuid: _drop, ...rest } = partial;
          return mergeSummoner(prev, rest);
        }
        return mergeSummoner(prev, partial);
      });
    },
    [trustPuuid],
  );

  // Clicked players only: Account-V1 + Summoner-V4 (LCU puuid is not Riot API-safe)
  useEffect(() => {
    const puuid = summoner?.puuid?.trim() ?? "";
    if (!trustPuuid || !puuid) return;
    let cancelled = false;

    async function enrich() {
      const patch: SummonerInfo = { puuid };
      try {
        const s = await api.getSettings();
        const region = canonicalizePlatformRegion(
          summoner?.region || s.region || "euw1",
        );
        const riotOpts = {
          baseUrl: URBAN_API_BASE_URL,
          region,
          routing: summoner?.region
            ? routingForRegion(region)
            : s.routing || routingForRegion(region),
        };
        try {
          const account = await urbanRiotAccountByPuuid(riotOpts, puuid);
          if (cancelled) return;
          const gameName = String(account.gameName ?? "").trim();
          const tagLine = String(account.tagLine ?? "").trim();
          if (gameName) patch.gameName = gameName;
          if (tagLine) patch.tagLine = tagLine;
          if (gameName && tagLine) patch.displayName = `${gameName}#${tagLine}`;
        } catch {
          /* Match-V5 harvest may still fill #tag */
        }
        try {
          const raw = await urbanRiotSummonerByPuuid(riotOpts, puuid);
          if (cancelled) return;
          const profileIconId = Number(raw.profileIconId ?? 0);
          const summonerLevel = Number(raw.summonerLevel ?? 0);
          if (Number.isFinite(profileIconId) && profileIconId > 0) {
            patch.profileIconId = profileIconId;
          }
          if (Number.isFinite(summonerLevel) && summonerLevel > 0) {
            patch.summonerLevel = summonerLevel;
          }
        } catch {
          /* keep match icon */
        }
      } catch {
        /* Urban settings missing */
      }
      if (!cancelled) setProfileIdentity((prev) => mergeSummoner(prev, patch));
    }

    void enrich();
    return () => {
      cancelled = true;
    };
  }, [summoner?.puuid, trustPuuid]);

  // Load Solo/Duo + Flex ranked standing via Urban Riot League-V4 proxy.
  useEffect(() => {
    if (!hasSummonerIdentity(summoner)) return;
    let cancelled = false;
    const force = rankRefreshNonce > 0;

    async function loadRanked() {
      try {
        const s = await api.getSettings();
        const region = canonicalizePlatformRegion(
          summoner?.region || s.region || defaultRegion || "euw1",
        );
        const riotOpts = {
          baseUrl: URBAN_API_BASE_URL,
          region,
          routing: summoner?.region
            ? routingForRegion(region)
            : s.routing || routingForRegion(region),
        };

        let apiPuuid =
          resolvedApiPuuidRef.current?.key === summonerKey
            ? resolvedApiPuuidRef.current.puuid
            : "";

        if (!apiPuuid && trustPuuid) {
          apiPuuid = summoner?.puuid?.trim() ?? "";
        }

        if (!apiPuuid) {
          const id = summonerRiotId(summoner);
          if (id) {
            const account = await urbanRiotLookupAccount(
              riotOpts,
              id.gameName,
              id.tagLine,
            );
            if (cancelled) return;
            apiPuuid = String(account.puuid ?? "").trim();
          }
        }

        if (!apiPuuid || cancelled) return;
        resolvedApiPuuidRef.current = { key: summonerKey, puuid: apiPuuid };

        const entries = await urbanRiotRankedByPuuid(riotOpts, apiPuuid, force);
        if (cancelled) return;
        setRankedQueues(parseRankedQueues(entries));
      } catch {
        /* Ranked display is optional */
      }
    }

    void loadRanked();
    return () => {
      cancelled = true;
    };
  }, [summonerKey, trustPuuid, defaultRegion, rankRefreshNonce]);

  useEffect(() => {
    if (tab === "mastery") setMasteryVisited(true);
  }, [tab]);

  useEffect(() => {
    const sentinel = tabsSentinelRef.current;
    const tabs = tabsRowRef.current;
    if (!sentinel || !tabs) return;
    const root = sentinel.closest(".content");
    const titlebar = document.querySelector(".titlebar");
    const io = new IntersectionObserver(
      ([entry]) => {
        const stuck = !entry.isIntersecting;
        tabs.classList.toggle("is-stuck", stuck);
        titlebar?.classList.toggle("is-profile-tabs-stuck", stuck);
      },
      { root: root instanceof Element ? root : null, threshold: 0 },
    );
    io.observe(sentinel);
    return () => {
      io.disconnect();
      tabs.classList.remove("is-stuck");
      titlebar?.classList.remove("is-profile-tabs-stuck");
    };
  }, [summonerKey]);

  if (!hasSummonerIdentity(summoner)) {
    return (
      <FirstRunEmptyState
        lcuConnected={lcuConnected}
        defaultRegion={defaultRegion}
        onLinkSummoner={onLinkSummoner}
        onFocusSearch={onFocusSearch}
        onOpenSettings={onOpenSettings}
      />
    );
  }

  return (
    <div className="profile-page">
      <section className={`profile-header${splashUrl ? " has-splash" : ""}`}>
        {splashUrl && (
          <div
            className="profile-header-splash"
            style={{ backgroundImage: `url(${splashUrl})` }}
            aria-hidden
          />
        )}
        <div className="profile-header-fade" aria-hidden />
        <div className="profile-header-content">
          <div className="profile-avatar-wrap">
            {src ? (
              <img className="profile-header-avatar" src={src} alt="" />
            ) : (
              <div className="profile-header-avatar placeholder" />
            )}
            {level != null && level > 0 && (
              <span className="profile-level-badge">{level}</span>
            )}
          </div>
          <div className="profile-header-meta">
            <div className="profile-riot-id">
              <span className="profile-game-name">
                {riotId?.gameName ??
                  profileIdentity?.displayName ??
                  "Summoner"}
              </span>
              {riotId?.tagLine && (
                <span className="profile-tag-line">#{riotId.tagLine}</span>
              )}
            </div>
            {rankedQueues.length > 0 ? (
              <div className="profile-ranks" aria-label="Ranked standing">
                {rankedQueues.map((q) => (
                  <GameTooltip
                    key={q.queueType}
                    className="profile-rank-entry"
                    content={{
                      title: `${q.label} | ${q.tierLabel}`,
                      body: `${q.lp} LP | ${q.wins}W ${q.losses}L (${q.winRatePct}% WR)`,
                    }}
                  >
                    <img
                      className="profile-rank-crest"
                      src={rankCrestUrl(q.tier)}
                      alt=""
                      width={28}
                      height={28}
                    />
                    <span className="profile-rank-queue">{q.label}</span>
                    <span className="profile-rank-tier">{q.tierLabel}</span>
                    <span className="profile-rank-lp">{q.lp} LP</span>
                  </GameTooltip>
                ))}
              </div>
            ) : null}
          </div>
        </div>
      </section>

      <div
        ref={tabsSentinelRef}
        className="profile-tabs-sticky-sentinel"
        aria-hidden
      />
      <div ref={tabsRowRef} className="profile-tabs-row">
        <nav className="profile-tabs" aria-label="Profile sections">
          {TABS.map((t) => {
            const spinning =
              (t.id === "history" && historyBusy) ||
              (t.id === "champions" && matchesLoading && matches.length === 0) ||
              (t.id === "mastery" && masteryBusy) ||
              (t.id === "badges" && (badgesBusy || historyEpoch < 1));
            return (
              <button
                key={t.id}
                type="button"
                className={tab === t.id ? "active" : ""}
                onClick={() => setTab(t.id)}
              >
                <span>{t.label}</span>
                {spinning ? (
                  <RefreshCw
                    size={13}
                    strokeWidth={2.2}
                    className="profile-tab-spinner is-spinning"
                    aria-hidden
                  />
                ) : null}
              </button>
            );
          })}
        </nav>
        {tab === "history" && (
          <button
            type="button"
            className="secondary profile-history-refresh"
            onClick={() => {
              historyRef.current?.refresh();
              setRankRefreshNonce((n) => n + 1);
            }}
            disabled={historyBusy}
            title="Fetch latest matches from Riot (skips 60m cache)"
          >
            <RefreshCw
              size={15}
              strokeWidth={2}
              aria-hidden
              className={historyBusy ? "is-spinning" : undefined}
            />
            Refresh
          </button>
        )}
      </div>

      <div className="profile-tab-body">
        <div className={tab === "history" ? undefined : "profile-tab-hidden"}>
          <MatchHistoryPanel
            ref={historyRef}
            identity={profileIdentity}
            trustPuuid={trustPuuid}
            title=""
            hideLookupForm
            hideRefreshButton
            onBusyChange={setHistoryBusy}
            onMatchesLoaded={onMatchesLoaded}
            onIdentityResolved={onIdentityResolved}
            onSelectPlayer={onSelectPlayer}
            onOpenBrief={onOpenBrief}
          />
        </div>
        <div className={tab === "champions" ? undefined : "profile-tab-hidden"}>
          <ChampionsTab matches={matches} loading={matchesLoading} />
        </div>
        {masteryVisited && (
          <div className={tab === "mastery" ? undefined : "profile-tab-hidden"}>
            <MasteryTab
              identity={profileIdentity}
              trustPuuid={trustPuuid}
              onBusyChange={setMasteryBusy}
            />
          </div>
        )}
        <div className={tab === "badges" ? undefined : "profile-tab-hidden"}>
          <BadgesTab
            identity={profileIdentity}
            refreshKey={historyEpoch}
            onBusyChange={setBadgesBusy}
          />
        </div>
        {tab === "tips" && <Placeholder label="Tips" />}
      </div>
    </div>
  );
}
