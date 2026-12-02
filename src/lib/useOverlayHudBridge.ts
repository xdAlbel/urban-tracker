import { useEffect, useRef } from "react";
import { emit, listen } from "@tauri-apps/api/event";
import { championIdFromName, getDdragonVersion } from "./ddragon";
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

/**
 * Main-window bridge: listens to live client, fetches Urban recs once per
 * champ/role/patch, emits slim overlay payloads only when they change.
 */
export function useOverlayHudBridge(
  settings: AppSettings,
  patch: string | null,
  onOverlaySettingsChange?: (hud: LiveHudOverlaySettings) => void,
): void {
  const trackerRef = useRef(new OverlayGoldTracker());
  const recsRef = useRef<UrbanChampionRecommendations | null>(null);
  const recKeyRef = useRef("");
  const fetchGen = useRef(0);
  const lastFpRef = useRef("");
  const inGameRef = useRef(false);
  const dataRef = useRef<LiveData | null>(null);
  const previewRef = useRef(false);
  const shownRef = useRef(false);
  const overlayCfgRef = useRef(
    normalizeLiveHudOverlay(settings.overlays?.liveHudOverlay),
  );
  const onChangeRef = useRef(onOverlaySettingsChange);
  onChangeRef.current = onOverlaySettingsChange;

  useEffect(() => {
    overlayCfgRef.current = normalizeLiveHudOverlay(
      settings.overlays?.liveHudOverlay,
    );
    void emit(OVERLAY_SETTINGS_EVENT, overlayCfgRef.current);
    const want =
      previewRef.current ||
      (overlayCfgRef.current.enabled && inGameRef.current);
    if (want) {
      void api
        .showOverlay(LIVE_HUD_OVERLAY_ID)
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
      const want =
        previewRef.current ||
        (overlayCfgRef.current.enabled && inGame);
      if (want === shownRef.current) return;
      if (want) {
        try {
          await api.showOverlay(LIVE_HUD_OVERLAY_ID);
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

    function publish(payload: OverlayHudPayload) {
      const fp = payloadFingerprint(payload);
      if (fp === lastFpRef.current) return;
      lastFpRef.current = fp;
      void emit(OVERLAY_HUD_EVENT, payload);
    }

    function recompute() {
      if (previewRef.current && !inGameRef.current) {
        publish(sampleOverlayHudPayload());
        return;
      }
      const payload = buildOverlayHudPayload(
        dataRef.current,
        inGameRef.current,
        trackerRef.current,
        recsRef.current,
      );
      publish(payload);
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
      const baseUrl = (settings.urbanApiBaseUrl || "").trim();
      if (!championId || !apiRole || !apiPatch || !baseUrl) return;

      const key = liveRecsCacheKey(championId, apiRole, apiPatch, baseUrl);
      const cached = getLiveRecsCache();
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
      inGameRef.current = Boolean(snap.inGame);
      if (snap.data) dataRef.current = snap.data as LiveData;
      if (!inGameRef.current) trackerRef.current.clear();
      maybeFetchRecs();
      recompute();
    });

    const unsubs = [
      listen<LiveData>("live-update", (ev) => {
        dataRef.current = ev.payload;
        inGameRef.current = true;
        maybeFetchRecs();
        recompute();
      }),
      listen<{ inGame?: boolean }>("live-status", (ev) => {
        if (ev.payload.inGame === false) {
          inGameRef.current = false;
          dataRef.current = null;
          trackerRef.current.clear();
          recsRef.current = null;
          recKeyRef.current = "";
          lastFpRef.current = "";
          // Drop layout preview when the match ends so stubs don't linger.
          previewRef.current = false;
          void emit(OVERLAY_PREVIEW_EVENT, { preview: false });
          clearLiveRecsCache();
          publish(emptyPayload());
          void syncWindow(false);
        }
      }),
      listen<{ preview?: boolean }>(OVERLAY_PREVIEW_EVENT, (ev) => {
        previewRef.current = Boolean(ev.payload?.preview);
        if (previewRef.current) {
          publish(sampleOverlayHudPayload());
          shownRef.current = false; // force syncWindow to show
          void syncWindow(true);
        } else {
          recompute();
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
      const baseUrl = (settings.urbanApiBaseUrl || "").trim();
      if (!championId || !apiRole || !apiPatch || !baseUrl) return;
      const want = liveRecsCacheKey(championId, apiRole, apiPatch, baseUrl);
      if (entry.key !== want) return;
      recsRef.current = entry.recs;
      recKeyRef.current = entry.key;
      recompute();
    });

    return () => {
      cancelled = true;
      unsubCache();
      unsubs.forEach((p) => p.then((u) => u()));
    };
  }, [settings.urbanApiBaseUrl, patch]);
}

export async function setOverlayPreview(preview: boolean): Promise<void> {
  await emit(OVERLAY_PREVIEW_EVENT, { preview });
}

export async function pushOverlaySettings(
  cfg: LiveHudOverlaySettings,
): Promise<void> {
  await emit(OVERLAY_SETTINGS_EVENT, normalizeLiveHudOverlay(cfg));
}
