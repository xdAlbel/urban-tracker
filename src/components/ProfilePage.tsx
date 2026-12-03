import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import {
  championSplashUrl,
  pickMostPlayedChampion,
  profileIconUrl,
} from "../lib/ddragon";
import { api } from "../lib/tauri";
import type { SummonerInfo } from "../lib/types";
import { hasSummonerIdentity, mergeSummoner, summonerRiotId } from "../lib/types";
import {
  urbanRiotAccountByPuuid,
  urbanRiotSummonerByPuuid,
} from "../lib/urbanApi";
import { BadgesTab } from "./BadgesTab";
import { ChampionsTab } from "./ChampionsTab";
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
  onSelectPlayer?: (player: SummonerInfo) => void;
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

export function ProfilePage({
  summoner,
  trustPuuid = false,
  onSelectPlayer,
}: Props) {
  const summonerKey = playerKey(summoner, trustPuuid);
  const [tab, setTab] = useState<ProfileTab>("history");
  const [splashUrl, setSplashUrl] = useState<string | null>(null);
  const [matches, setMatches] = useState<MatchSummary[]>([]);
  const [matchesLoading, setMatchesLoading] = useState(true);
  const [masteryVisited, setMasteryVisited] = useState(false);
  const [historyEpoch, setHistoryEpoch] = useState(0);
  const [historyBusy, setHistoryBusy] = useState(false);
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
        const riotOpts = {
          baseUrl: (s.urbanApiBaseUrl || "").trim(),
          apiKey: (s.urbanApiKey || "").trim(),
          region: s.region || "euw1",
          routing: s.routing || "europe",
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
      <section className="panel">
        <h2>Profile</h2>
        <p className="muted">Connect to the League Client to view your profile.</p>
      </section>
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
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              className={tab === t.id ? "active" : ""}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </nav>
        {tab === "history" && (
          <button
            type="button"
            className="secondary profile-history-refresh"
            onClick={() => historyRef.current?.refresh()}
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
          />
        </div>
        <div className={tab === "champions" ? undefined : "profile-tab-hidden"}>
          <ChampionsTab matches={matches} loading={matchesLoading} />
        </div>
        {masteryVisited && (
          <div className={tab === "mastery" ? undefined : "profile-tab-hidden"}>
            <MasteryTab identity={profileIdentity} trustPuuid={trustPuuid} />
          </div>
        )}
        <div className={tab === "badges" ? undefined : "profile-tab-hidden"}>
          <BadgesTab identity={profileIdentity} refreshKey={historyEpoch} />
        </div>
        {tab === "tips" && <Placeholder label="Tips" />}
      </div>
    </div>
  );
}
