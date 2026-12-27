import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { BadgesTab } from "./components/BadgesTab";
import { ChampionPage } from "./components/ChampionPage";
import { ClimbJournalPage } from "./components/ClimbJournalPage";
import { DraftLabPage } from "./components/DraftLabPage";
import { GlobalSearch } from "./components/GlobalSearch";
import { OverlaySettingsPanel } from "./components/OverlaySettingsPanel";
import type { PostGameTarget } from "./components/PostMatchBrief";
import { TierListPage } from "./components/TierListPage";

const PostMatchBrief = lazy(() =>
  import("./components/PostMatchBrief").then((m) => ({
    default: m.PostMatchBrief,
  })),
);
import { ProfilePage } from "./components/ProfilePage";
import { SessionView } from "./components/SessionView";
import { SettingsPanel } from "./components/SettingsPanel";
import { Sidebar } from "./components/Sidebar";
import { TitleBar } from "./components/TitleBar";
import { UpdateBanner } from "./components/UpdateBanner";
import { URBAN_API_BASE_URL } from "./lib/apiConfig";
import {
  setDamageSplits,
  setDdragonDamageFallback,
} from "./lib/damageSplits";
import {
  loadDdragonGameData,
  setChampionIdMap,
  setDdragonVersion,
} from "./lib/ddragon";
import { setRolePriors } from "./lib/rolePriors";
import { api } from "./lib/tauri";
import {
  defaultLiveHudOverlay,
  linkedSummonerKey,
  linkedSummonerSnapshot,
  mergeSummoner,
  normalizeLiveHudOverlay,
  summonerRiotId,
  type AppSettings,
  type NavId,
  type SummonerInfo,
} from "./lib/types";
import {
  checkForUpdateOnLaunch,
  type UpdatePhase,
} from "./lib/updater";
import {
  canonicalizePlatformRegion,
  platformFromLcuRegion,
  routingForRegion,
} from "./lib/regions";
import {
  urbanRiotLookupAccount,
  urbanRiotRankedByPuuid,
  urbanRolePriors,
} from "./lib/urbanApi";
import { sessionKindFromPhase } from "./lib/lcuPhase";
import { patchMajorMinor } from "./lib/patch";
import { useLcuSession } from "./lib/useLcuSession";
import { useOverlayHudBridge } from "./lib/useOverlayHudBridge";
import "./styles/app.css";

const defaultSettings: AppSettings = {
  region: "euw1",
  routing: "europe",
  livePollMs: 750,
  leagueInstallPath: "",
  overlays: {
    liveHudOverlay: defaultLiveHudOverlay(),
  },
  urbanApiBaseUrl: "https://api.urbanstats.lol",
  urbanApiKey: "",
  autoImportRunes: false,
  autoImportSummoners: false,
  preferredFlashSlot: "D",
  linkedSummoner: null,
};

export default function App() {
  return <MainApp />;
}

function MainApp() {
  const [nav, setNav] = useState<NavId>("profile");
  const [settings, setSettings] = useState<AppSettings>(defaultSettings);
  /** Block LCU auto-persists until disk settings are loaded (avoids wiping API key). */
  const [settingsReady, setSettingsReady] = useState(false);
  const [patch, setPatch] = useState<string | null>(null);
  /** When set, Profile shows this player instead of the LCU summoner. */
  const [viewedSummoner, setViewedSummoner] = useState<SummonerInfo | null>(
    null,
  );
  const [viewedChampionId, setViewedChampionId] = useState<number | null>(null);
  /** Standalone brief opened from Match History (never activates the Session tab). */
  const [viewedBriefTarget, setViewedBriefTarget] =
    useState<PostGameTarget | null>(null);
  /** Post-match brief owned by the Session tab strictly after a real match ends. */
  const [postGameTarget, setPostGameTarget] = useState<PostGameTarget | null>(
    null,
  );
  const [searchFocusRequest, setSearchFocusRequest] = useState(0);
  const [updatePhase, setUpdatePhase] = useState<UpdatePhase>({
    status: "idle",
  });
  const wasInGameRef = useRef(false);
  const lastPostGameIdRef = useRef<number | null>(null);
  const lastRankedSnapGameRef = useRef<number | null>(null);
  const session = useLcuSession();
  /** Live LCU identity preferred; fall back to last linked Riot ID when offline. */
  const ownSummoner = useMemo(
    () =>
      mergeSummoner(settings.linkedSummoner, session.summoner) ??
      settings.linkedSummoner,
    [settings.linkedSummoner, session.summoner],
  );
  const sessionKind = sessionKindFromPhase(
    session.phase,
    session.inGame,
    session.lobbyMemberCount,
  );
  const sessionAvailable = sessionKind !== "idle" || postGameTarget != null;

  // Launch-only update check - no intervals, no later polls.
  useEffect(() => {
    void checkForUpdateOnLaunch(setUpdatePhase);
  }, []);

  // Snapshot current ranked LP once when entering a live game so post-game LP delta is exact.
  useEffect(() => {
    if (sessionKind !== "live") return;
    const gameKey = session.lastGameId ?? -1;
    if (lastRankedSnapGameRef.current === gameKey) return;
    const riotId = summonerRiotId(ownSummoner);
    if (!riotId) return;
    lastRankedSnapGameRef.current = gameKey;

    const platform = canonicalizePlatformRegion(
      platformFromLcuRegion(session.platformRegion) || settings.region,
    );
    const riotOpts = {
      baseUrl: URBAN_API_BASE_URL,
      region: platform,
      routing: routingForRegion(platform),
    };
    void urbanRiotLookupAccount(riotOpts, riotId.gameName, riotId.tagLine)
      .then((acc) => {
        const apiPuuid = String(acc.puuid ?? "").trim();
        if (apiPuuid) {
          return urbanRiotRankedByPuuid(riotOpts, apiPuuid, true);
        }
        return undefined;
      })
      .catch(() => undefined);
  }, [
    sessionKind,
    session.lastGameId,
    session.platformRegion,
    ownSummoner,
    settings.region,
  ]);

  // Keep Session active as Post-Match Brief once a game finishes, until a new match starts.
  useEffect(() => {
    if (sessionKind === "live") {
      wasInGameRef.current = true;
      setPostGameTarget(null);
      return;
    }

    if (sessionKind === "champselect" || sessionKind === "readycheck") {
      wasInGameRef.current = false;
      setPostGameTarget(null);
      return;
    }

    if (sessionKind === "postgame" || wasInGameRef.current) {
      const finishedGameId = session.lastGameId;
      const alreadyCaptured =
        finishedGameId != null &&
        lastPostGameIdRef.current === finishedGameId &&
        !wasInGameRef.current;
      wasInGameRef.current = false;
      if (alreadyCaptured) return;
      if (finishedGameId != null) lastPostGameIdRef.current = finishedGameId;

      const platform = canonicalizePlatformRegion(
        platformFromLcuRegion(session.platformRegion) || settings.region,
      );
      const matchId =
        finishedGameId != null && finishedGameId > 0
          ? `${platform.toUpperCase()}_${finishedGameId}`
          : null;
      setPostGameTarget({
        matchId,
        region: platform,
        triggeredAt: Date.now(),
      });
    }
  }, [sessionKind, session.lastGameId, session.platformRegion, settings.region]);

  // Session tab auto-focuses when lobby / ready check / champ select / live / post-match is active.
  useEffect(() => {
    if (sessionAvailable) {
      setNav((prev) =>
        prev === "settings" || prev === "champion" || prev === "brief"
          ? prev
          : "session",
      );
      return;
    }
    setNav((prev) => (prev === "session" ? "profile" : prev));
  }, [sessionAvailable]);

  // Persist core identity after first successful LCU connect (Riot ID + icon/level).
  useEffect(() => {
    if (!settingsReady) return;
    const snap = linkedSummonerSnapshot(session.summoner);
    if (!snap) return;
    setSettings((prev) => {
      if (linkedSummonerKey(snap) === linkedSummonerKey(prev.linkedSummoner)) {
        return prev;
      }
      const next: AppSettings = {
        ...prev,
        linkedSummoner: mergeSummoner(prev.linkedSummoner, snap),
      };
      void api.saveSettings(next).catch(() => undefined);
      return next;
    });
  }, [session.summoner, settingsReady]);

  // Persist LCU platform so search/settings region work with League closed.
  useEffect(() => {
    if (!settingsReady) return;
    const platform = platformFromLcuRegion(session.platformRegion);
    if (!platform) return;
    const routing = routingForRegion(platform);
    setSettings((prev) => {
      if (prev.region === platform && prev.routing === routing) return prev;
      const next: AppSettings = { ...prev, region: platform, routing };
      void api.saveSettings(next).catch(() => undefined);
      return next;
    });
  }, [session.platformRegion, settingsReady]);

  function openOwnProfile() {
    setViewedSummoner(null);
    setViewedChampionId(null);
    setViewedBriefTarget(null);
    setNav("profile");
  }

  function linkManualSummoner(player: SummonerInfo, region: string) {
    const snap = linkedSummonerSnapshot(player);
    if (!snap) return;
    const platform = canonicalizePlatformRegion(region || settings.region);
    const routing = routingForRegion(platform);
    setSettings((prev) => {
      const next: AppSettings = {
        ...prev,
        region: platform,
        routing,
        linkedSummoner: snap,
      };
      void api.saveSettings(next).catch(() => undefined);
      return next;
    });
    setViewedSummoner(null);
    setViewedChampionId(null);
    setNav("profile");
  }

  function openPlayerProfile(player: SummonerInfo) {
    setViewedSummoner(player);
    setViewedChampionId(null);
    setViewedBriefTarget(null);
    setNav("profile");
  }

  function openChampion(championId: number) {
    if (!Number.isFinite(championId) || championId <= 0) return;
    setViewedChampionId(championId);
    setViewedBriefTarget(null);
    setNav("champion");
  }

  function openMatchBrief(matchId: string, puuid?: string, region?: string) {
    if (!matchId.trim()) return;
    setViewedBriefTarget({
      matchId: matchId.trim(),
      puuid,
      region: region || settings.region,
      triggeredAt: Date.now(),
    });
    setViewedChampionId(null);
    setNav("brief");
  }

  function closeHistoryBrief() {
    setViewedBriefTarget(null);
    setNav("profile");
  }

  function dismissPostGame() {
    setPostGameTarget(null);
    setNav("profile");
  }

  function onSidebarNav(id: NavId) {
    if (id !== "brief") setViewedBriefTarget(null);
    if (id !== "champion") setViewedChampionId(null);
    setNav(id);
  }

  function onSearchNavigate(id: NavId) {
    if (id === "profile") {
      openOwnProfile();
      return;
    }
    if (id === "champion" || id === "brief") return;
    if (id === "session" && !sessionAvailable) return;
    setViewedChampionId(null);
    setViewedBriefTarget(null);
    setNav(id);
  }

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchFocusRequest((n) => n + 1);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useOverlayHudBridge(settings, patch, (hud) => {
    setSettings((prev) => ({
      ...prev,
      overlays: { liveHudOverlay: hud },
    }));
  });

  useEffect(() => {
    api
      .getSettings()
      .then((s) => {
        const region = canonicalizePlatformRegion(
          s.region || defaultSettings.region,
        );
        const routing = routingForRegion(region);
        const rawApiUrl = (s.urbanApiBaseUrl ?? "").trim();
        const migratedApiUrl = /^https?:\/\/urbanstats\.lol\/?$/i.test(rawApiUrl)
          ? defaultSettings.urbanApiBaseUrl
          : rawApiUrl || defaultSettings.urbanApiBaseUrl;
        const next: AppSettings = {
          ...defaultSettings,
          ...s,
          region,
          routing,
          overlays: {
            liveHudOverlay: normalizeLiveHudOverlay(
              (s.overlays as AppSettings["overlays"] | undefined)
                ?.liveHudOverlay,
            ),
          },
          urbanApiBaseUrl: migratedApiUrl,
          urbanApiKey: s.urbanApiKey ?? "",
          autoImportRunes: Boolean(s.autoImportRunes),
          autoImportSummoners: Boolean(s.autoImportSummoners),
          preferredFlashSlot:
            s.preferredFlashSlot === "D" || s.preferredFlashSlot === "F"
              ? s.preferredFlashSlot
              : defaultSettings.preferredFlashSlot,
          linkedSummoner: s.linkedSummoner ?? null,
        };
        setSettings(next);
        setSettingsReady(true);
        if (
          region !== s.region ||
          routing !== s.routing ||
          migratedApiUrl !== s.urbanApiBaseUrl
        ) {
          void api.saveSettings(next).catch(() => undefined);
        }
      })
      .catch(() => {
        setSettingsReady(true);
      });

    async function loadDdragon() {
      try {
        const v = await api.ddragonVersion();
        setPatch(v.version);
        setDdragonVersion(v.version, v.cdnBase);
        const champs = (await api.ddragonChampions()) as {
          data?: Record<
            string,
            {
              key?: string;
              id?: string;
              name?: string;
              info?: { attack?: number; magic?: number };
            }
          >;
        };
        if (champs?.data) {
          setChampionIdMap(champs.data);
          setDdragonDamageFallback(champs.data);
        }
        await loadDdragonGameData(v.version);
      } catch {
        /* ignore */
      }
    }
    loadDdragon();

    const unsub = listen<{ version?: string }>("ddragon-ready", (ev) => {
      if (ev.payload.version) {
        setPatch(ev.payload.version);
        setDdragonVersion(ev.payload.version);
        api.ddragonChampions().then((raw) => {
          const champs = raw as {
            data?: Record<
              string,
              {
                key?: string;
                id?: string;
                name?: string;
                info?: { attack?: number; magic?: number };
              }
            >;
          };
          if (champs?.data) {
            setChampionIdMap(champs.data);
            setDdragonDamageFallback(champs.data);
          }
        });
        loadDdragonGameData(ev.payload.version).catch(() => undefined);
      }
    });

    return () => {
      unsub.then((u) => u());
    };
  }, []);

  // Download role priors + damage splits once per patch (enemy role guess + AD/AP ratio).
  useEffect(() => {
    const baseUrl = URBAN_API_BASE_URL;
    const majorMinor = patchMajorMinor(patch);
    if (!baseUrl || !majorMinor) return;

    let cancelled = false;
    urbanRolePriors(baseUrl, { patch: majorMinor, tier: "EMERALD_PLUS" })
      .then((data) => {
        if (cancelled) return;
        setRolePriors({
          patch: data.patch,
          tier: data.tier,
          priors: data.priors as Record<
            string,
            Partial<Record<"TOP" | "JUNGLE" | "MIDDLE" | "BOTTOM" | "UTILITY", number>>
          >,
        });
        setDamageSplits({
          patch: data.patch,
          tier: data.tier,
          splits: data.damageSplits ?? {},
        });
      })
      .catch(() => {
        /* offline / empty - guessing falls back to epsilon; AD/AP uses DDragon */
      });

    return () => {
      cancelled = true;
    };
  }, [patch]);

  const showingPostGameBrief =
    nav === "session" &&
    sessionAvailable &&
    sessionKind !== "champselect" &&
    sessionKind !== "live" &&
    sessionKind !== "readycheck" &&
    (sessionKind === "postgame" || postGameTarget != null);
  const titleBarBack =
    nav === "brief" && viewedBriefTarget != null
      ? closeHistoryBrief
      : showingPostGameBrief
        ? dismissPostGame
        : undefined;

  return (
    <div className="app-shell">
      <TitleBar onBack={titleBarBack} />
      <div className="app-body">
        <UpdateBanner phase={updatePhase} />
        <Sidebar
          nav={nav}
          onNav={onSidebarNav}
          sessionAvailable={sessionAvailable}
          connected={session.connected}
          phase={session.phase}
          inGame={session.inGame}
          lobbyMemberCount={session.lobbyMemberCount}
          summoner={ownSummoner}
          onOpenProfile={openOwnProfile}
        />
        <main className="content">
          {nav === "session" && sessionAvailable && (
            <SessionView
              session={session}
              settings={settings}
              patch={patch}
              ownSummoner={ownSummoner}
              postGameTarget={postGameTarget}
              onOpenPlayer={openPlayerProfile}
              onOpenChampion={openChampion}
            />
          )}
          {nav === "profile" && (
            <ProfilePage
              summoner={viewedSummoner ?? ownSummoner}
              // Match-V5 / search puuid is Riot API-safe; LCU / linked own profile is not.
              trustPuuid={Boolean(viewedSummoner?.puuid)}
              lcuConnected={session.connected}
              defaultRegion={settings.region}
              onSelectPlayer={openPlayerProfile}
              onOpenBrief={openMatchBrief}
              onLinkSummoner={linkManualSummoner}
              onFocusSearch={() => setSearchFocusRequest((n) => n + 1)}
              onOpenSettings={() => setNav("settings")}
            />
          )}
          {nav === "brief" && viewedBriefTarget != null && (
            <Suspense fallback={null}>
              <PostMatchBrief
                target={viewedBriefTarget}
                ownSummoner={ownSummoner}
                settings={settings}
                mode="history"
                onOpenPlayer={openPlayerProfile}
                onOpenChampion={openChampion}
              />
            </Suspense>
          )}
          {nav === "tierlist" && (
            <TierListPage patch={patch} onOpenChampion={openChampion} />
          )}
          {nav === "draftlab" && (
            <DraftLabPage
              patch={patch}
              ownSummoner={ownSummoner}
              settings={settings}
              onOpenChampion={openChampion}
            />
          )}
          {nav === "climb" && (
            <ClimbJournalPage
              summoner={ownSummoner}
              settings={settings}
              patch={patch}
              onOpenBrief={openMatchBrief}
            />
          )}
          {nav === "badges" && (
            <div className="urban-page">
              <header className="urban-page-head">
                <h1 className="urban-page-title">Badges</h1>
              </header>
              <BadgesTab identity={ownSummoner} />
            </div>
          )}
          {nav === "overlays" && (
            <div className="urban-page">
              <header className="urban-page-head">
                <h1 className="urban-page-title">Overlay Studio</h1>
              </header>
              <OverlaySettingsPanel
                settings={settings}
                onSettingsChange={setSettings}
              />
            </div>
          )}
          {nav === "champion" && viewedChampionId != null && (
            <ChampionPage
              championId={viewedChampionId}
              settings={settings}
              patch={patch}
              onOpenChampion={openChampion}
            />
          )}
          {nav === "settings" && (
            <SettingsPanel
              settings={settings}
              patch={patch}
              onSettingsChange={setSettings}
            />
          )}
        </main>
        <GlobalSearch
          settingsRegion={settings.region}
          playerRegion={session.platformRegion}
          onOpenPlayer={openPlayerProfile}
          onOpenChampion={openChampion}
          onNavigate={onSearchNavigate}
          focusRequest={searchFocusRequest}
        />
      </div>
    </div>
  );
}
