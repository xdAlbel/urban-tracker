import { useEffect, useRef } from "react";
import { emit, listen } from "@tauri-apps/api/event";
import { BuildPurchaseTracker } from "./buildSuggest";
import {
  abilityIconUrl,
  championIdFromName,
  ensureChampionBaseStats,
  getDdragonVersion,
  itemIconUrl,
  loadChampionAbilities,
} from "./ddragon";
import { isStackingChampion } from "./stackPace";
import {
  clearLiveRecsCache,
  getLiveRecsCache,
  liveRecsCacheKey,
  setLiveRecsCache,
  subscribeLiveRecsCache,
} from "./liveRecsCache";
import {
  buildOverlayHudPayload,
  emptyPayload,
  findActivePlayer,
  liveApiRole,
  OverlayGoldTracker,
  payloadFingerprint,
  sampleOverlayHudPayload,
  type LiveData,
  type OverlayHudPayload,
} from "./overlayHud";
import { patchMajorMinor } from "./patch";
import { URBAN_API_BASE_URL } from "./apiConfig";
import { api } from "./tauri";
import {
  LIVE_HUD_OVERLAY_ID,
  normalizeLiveHudOverlay,
  type AppSettings,
  type LiveHudOverlaySettings,
} from "./types";
import {
  urbanChampionRecommendations,
  type UrbanChampionRecommendations,
} from "./urbanApi";

export const OVERLAY_HUD_EVENT = "overlay-hud";
export const OVERLAY_SETTINGS_EVENT = "overlay-settings";
export const OVERLAY_PREVIEW_EVENT = "overlay-preview";
/** Overlay → main: persist layout / mode without clobbering drag. */
export const OVERLAY_LAYOUT_EVENT = "overlay-layout";
/** Rust tracker: overlay active / League focus (skip idle work when inactive). */
export const OVERLAY_TRACKING_EVENT = "overlay-tracking";

function collectIconUrls(payload: OverlayHudPayload): Record<string, string> {
  const urls: Record<string, string> = {};
  if (payload.championId > 0) {
    for (const letter of [
      payload.skill.last,
      payload.skill.current,
      payload.skill.next,
    ]) {
      if (!letter) continue;
      const src = abilityIconUrl(payload.championId, letter);
      if (src) urls[`skill:${letter}`] = src;
    }
  }
  for (const step of payload.build.steps) {
    for (const id of step.primaryIds) {
      if (id > 0 && !urls[`item:${id}`]) {
        const src = itemIconUrl(id);
        if (src) urls[`item:${id}`] = src;
      }
    }
    for (const id of step.altIds) {
      if (id > 0 && !urls[`item:${id}`]) {
        const src = itemIconUrl(id);
        if (src) urls[`item:${id}`] = src;
      }
    }
  }
  return urls;
}

/**
 * Main-window bridge: listens to live client, fetches Urban recs once per
 * champ/role/patch, and pushes slim payloads to the native Win32 overlay.
 */
export function useOverlayHudBridge(
  settings: AppSettings,
  patch: string | null,
  onOverlaySettingsChange?: (hud: LiveHudOverlaySettings) => void,
): void {
  const trackerRef = useRef(new OverlayGoldTracker());
  const purchaseRef = useRef(new BuildPurchaseTracker());
  const recsRef = useRef<UrbanChampionRecommendations | null>(null);
  const recKeyRef = useRef("");
  const fetchGen = useRef(0);
  const lastFpRef = useRef("");
  const inGameRef = useRef(false);
  const dataRef = useRef<LiveData | null>(null);
  const previewRef = useRef(false);
  const shownRef = useRef(false);
  const trackingActiveRef = useRef(true);
  /** Live Client game identity — reset trackers when this changes. */
  const gameIdRef = useRef<string>("");
  const lastGameTimeRef = useRef(0);
  const champIdRef = useRef(0);
  const overlayCfgRef = useRef(
    normalizeLiveHudOverlay(settings.overlays?.liveHudOverlay),
  );
  const onChangeRef = useRef(onOverlaySettingsChange);
  onChangeRef.current = onOverlaySettingsChange;

  useEffect(() => {
    overlayCfgRef.current = normalizeLiveHudOverlay(
      settings.overlays?.liveHudOverlay,
    );
    void api.updateOverlaySettings(overlayCfgRef.current).catch(() => undefined);
    const want =
      previewRef.current ||
      (overlayCfgRef.current.enabled && inGameRef.current);
    if (want) {
      void api
        .showOverlay(LIVE_HUD_OVERLAY_ID, { pin: previewRef.current })
        .then(() => {
          shownRef.current = true;
        })
        .catch(() => undefined);
    } else {
      void api
        .hideOverlay(LIVE_HUD_OVERLAY_ID)
        .then(() => {
          shownRef.current = false;
        })
        .catch(() => undefined);
    }
  }, [settings.overlays?.liveHudOverlay]);

  useEffect(() => {
    let cancelled = false;

    async function syncWindow(inGame: boolean) {
      if (cancelled) return;
      const pin = previewRef.current;
      const want = pin || (overlayCfgRef.current.enabled && inGame);
      if (want === shownRef.current) return;
      if (want) {
        try {
          await api.showOverlay(LIVE_HUD_OVERLAY_ID, { pin });
          shownRef.current = true;
        } catch {
          /* ignore */
        }
      } else {
        try {
          await api.hideOverlay(LIVE_HUD_OVERLAY_ID);
          shownRef.current = false;
        } catch {
          /* ignore */
        }
      }
    }

    function publish(payload: OverlayHudPayload, force = false) {
      // Skip *repeat* in-game IPC while hidden; always publish leave / identity
      // transitions so the overlay never stays on the previous match.
      if (
        !force &&
        !trackingActiveRef.current &&
        !previewRef.current &&
        payload.inGame
      ) {
        return;
      }
      const fp = `${payloadFingerprint(payload)}|p:${previewRef.current ? 1 : 0}`;
      if (!force && fp === lastFpRef.current) return;
      lastFpRef.current = fp;
      const iconUrls = collectIconUrls(payload);
      void api
        .updateOverlayHud({
          ...payload,
          iconUrls,
          preview: previewRef.current && !payload.inGame,
        })
        .catch(() => undefined);
      if (
        payload.championId > 0 &&
        !abilityIconUrl(payload.championId, "Q")
      ) {
        void loadChampionAbilities(payload.championId).then(() => {
          if (cancelled) return;
          const hydrated = collectIconUrls(payload);
          if (Object.keys(hydrated).length > Object.keys(iconUrls).length) {
            void api
              .updateOverlayHud({
                ...payload,
                iconUrls: hydrated,
                preview: previewRef.current && !payload.inGame,
              })
              .catch(() => undefined);
          }
        });
      }
    }

    function resetMatchState() {
      trackerRef.current.clear();
      purchaseRef.current.clear();
      recsRef.current = null;
      recKeyRef.current = "";
      lastFpRef.current = "";
      champIdRef.current = 0;
      lastGameTimeRef.current = 0;
      clearLiveRecsCache();
    }

    /** Detect new match / remake via gameId or gameTime rewind. */
    function noteLiveIdentity(data: LiveData | null): boolean {
      if (!data) {
        if (gameIdRef.current || lastGameTimeRef.current > 0) {
          gameIdRef.current = "";
          resetMatchState();
          return true;
        }
        return false;
      }
      const rawId = data.gameData?.gameId;
      const nextId =
        rawId != null && String(rawId).trim() !== ""
          ? String(rawId)
          : "";
      const gameTime = Number(data.gameData?.gameTime) || 0;
      let changed = false;

      if (nextId && gameIdRef.current && nextId !== gameIdRef.current) {
        resetMatchState();
        changed = true;
      } else if (
        gameTime < 45 &&
        lastGameTimeRef.current > 90
      ) {
        // Live Client sometimes omits gameId between matches — treat remake
        // / new game time rewind like a match boundary.
        resetMatchState();
        changed = true;
      }
      if (nextId) gameIdRef.current = nextId;
      lastGameTimeRef.current = gameTime;

      const me = findActivePlayer(data);
      const champId =
        championIdFromName(me?.championName) ??
        championIdFromName(me?.rawChampionName) ??
        0;
      if (
        champId > 0 &&
        champIdRef.current > 0 &&
        champId !== champIdRef.current
      ) {
        recsRef.current = null;
        recKeyRef.current = "";
        lastFpRef.current = "";
        changed = true;
      }
      if (champId > 0) champIdRef.current = champId;
      return changed;
    }

    function recompute(forcePublish = false) {
      if (previewRef.current && !inGameRef.current) {
        publish(sampleOverlayHudPayload(), true);
        return;
      }
      const data = dataRef.current;
      const me = findActivePlayer(data);
      const champId =
        championIdFromName(me?.championName) ??
        championIdFromName(me?.rawChampionName) ??
        0;
      if (
        champId > 0 &&
        isStackingChampion(champId, me?.championName ?? me?.rawChampionName)
      ) {
        void ensureChampionBaseStats(champId).then(() => {
          const payload = buildOverlayHudPayload(
            dataRef.current,
            inGameRef.current,
            trackerRef.current,
            recsRef.current,
            purchaseRef.current,
          );
          publish(payload, forcePublish);
        });
      }
      const payload = buildOverlayHudPayload(
        data,
        inGameRef.current,
        trackerRef.current,
        recsRef.current,
        purchaseRef.current,
      );
      publish(payload, forcePublish);
      void syncWindow(inGameRef.current);
    }

    function maybeFetchRecs() {
      const data = dataRef.current;
      const me = findActivePlayer(data);
      if (!me || !inGameRef.current) {
        recsRef.current = null;
        recKeyRef.current = "";
        return;
      }
      const championId =
        championIdFromName(me.championName) ??
        championIdFromName(me.rawChampionName) ??
        0;
      const apiRole = liveApiRole(me);
      const apiPatch =
        patchMajorMinor(patch) ?? patchMajorMinor(getDdragonVersion());
      const baseUrl = URBAN_API_BASE_URL;
      if (!championId || !apiRole || !apiPatch || !baseUrl) return;

      const cached = getLiveRecsCache();
      const arch = cached.recs?.archetype ?? "";
      const key = liveRecsCacheKey(
        championId,
        apiRole,
        apiPatch,
        baseUrl,
        arch,
      );
      if (cached.key === key && cached.recs) {
        recsRef.current = cached.recs;
        recKeyRef.current = key;
        return;
      }
      if (key === recKeyRef.current && recsRef.current) return;
      recKeyRef.current = key;
      const gen = ++fetchGen.current;
      urbanChampionRecommendations(baseUrl, {
        championId,
        patch: apiPatch,
        role: apiRole,
        tier: "EMERALD_PLUS",
        limit: 3,
        ...(arch ? { archetype: arch } : {}),
      })
        .then((payload) => {
          if (fetchGen.current !== gen) return;
          recsRef.current = payload;
          setLiveRecsCache(key, payload);
          recompute();
        })
        .catch(() => {
          if (fetchGen.current !== gen) return;
          recsRef.current = null;
          setLiveRecsCache(key, null);
          recompute();
        });
    }

    api.liveSnapshot().then((snap) => {
      if (cancelled) return;
      const wasInGame = inGameRef.current;
      inGameRef.current = Boolean(snap.inGame);
      if (snap.data) dataRef.current = snap.data as LiveData;
      const identityChanged = noteLiveIdentity(
        inGameRef.current ? (snap.data as LiveData | null) : null,
      );
      if (!inGameRef.current) {
        resetMatchState();
      }
      maybeFetchRecs();
      recompute(
        identityChanged || wasInGame !== inGameRef.current,
      );
    });

    const unsubs = [
      listen<LiveData>("live-update", (ev) => {
        const wasInGame = inGameRef.current;
        dataRef.current = ev.payload;
        inGameRef.current = true;
        const identityChanged = noteLiveIdentity(ev.payload);
        maybeFetchRecs();
        recompute(identityChanged || !wasInGame);
      }),
      listen<{ inGame?: boolean }>("live-status", (ev) => {
        if (ev.payload.inGame === false) {
          inGameRef.current = false;
          dataRef.current = null;
          gameIdRef.current = "";
          resetMatchState();
          // Drop layout preview when the match ends so stubs don't linger.
          previewRef.current = false;
          void emit(OVERLAY_PREVIEW_EVENT, { preview: false });
          publish(emptyPayload(), true);
          void syncWindow(false);
        }
      }),
      listen<{ preview?: boolean }>(OVERLAY_PREVIEW_EVENT, (ev) => {
        previewRef.current = Boolean(ev.payload?.preview);
        if (previewRef.current) {
          trackingActiveRef.current = true;
          publish(sampleOverlayHudPayload(), true);
          shownRef.current = false; // force syncWindow to show
          void syncWindow(true);
        } else {
          recompute(true);
        }
      }),
      listen<{ active?: boolean }>(OVERLAY_TRACKING_EVENT, (ev) => {
        const active = Boolean(ev.payload?.active);
        const was = trackingActiveRef.current;
        trackingActiveRef.current = active || previewRef.current;
        if (trackingActiveRef.current && !was) {
          lastFpRef.current = "";
          recompute(true);
        }
      }),
      listen<LiveHudOverlaySettings>(OVERLAY_LAYOUT_EVENT, (ev) => {
        const next = normalizeLiveHudOverlay(ev.payload);
        overlayCfgRef.current = next;
        onChangeRef.current?.(next);
      }),
    ];

    const unsubCache = subscribeLiveRecsCache((entry) => {
      if (!entry.key) {
        recsRef.current = null;
        recKeyRef.current = "";
        recompute();
        return;
      }
      // Prefer LiveGamePanel's fetch when keys match the active game.
      const data = dataRef.current;
      const me = findActivePlayer(data);
      if (!me || !inGameRef.current) return;
      const championId =
        championIdFromName(me.championName) ??
        championIdFromName(me.rawChampionName) ??
        0;
      const apiRole = liveApiRole(me);
      const apiPatch =
        patchMajorMinor(patch) ?? patchMajorMinor(getDdragonVersion());
      const baseUrl = URBAN_API_BASE_URL;
      if (!championId || !apiRole || !apiPatch || !baseUrl) return;
      const prefix = `${championId}|${apiRole}|${apiPatch}|${baseUrl}`;
      if (!entry.key.startsWith(prefix)) return;
      recsRef.current = entry.recs;
      recKeyRef.current = entry.key;
      recompute();
    });

    return () => {
      cancelled = true;
      unsubCache();
      unsubs.forEach((p) => p.then((u) => u()));
    };
  }, [patch]);
}

export async function setOverlayPreview(preview: boolean): Promise<void> {
  await emit(OVERLAY_PREVIEW_EVENT, { preview });
}

export async function pushOverlaySettings(
  cfg: LiveHudOverlaySettings,
): Promise<void> {
  await api.updateOverlaySettings(normalizeLiveHudOverlay(cfg));
}
