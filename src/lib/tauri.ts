import { invoke } from "@tauri-apps/api/core";
import type {
  AppSettings,
  InteractionMode,
  LcuStatus,
  LiveHudOverlaySettings,
} from "./types";

export const api = {
  getSettings: () => invoke<AppSettings>("get_settings"),
  saveSettings: (settings: AppSettings) =>
    invoke<AppSettings>("save_settings", { settings }),

  lcuConnect: () => invoke<LcuStatus>("lcu_connect"),
  lcuStatus: () => invoke<LcuStatus>("lcu_status"),
  lcuApplyRunePage: (page: unknown) =>
    invoke("lcu_apply_rune_page", { page }),
  lcuApplySummonerSpells: (spell1Id: number, spell2Id: number) =>
    invoke("lcu_apply_summoner_spells", { spell1Id, spell2Id }),

  liveSnapshot: () => invoke<Record<string, unknown>>("live_snapshot"),

  ddragonVersion: () =>
    invoke<{ version: string; cdnBase: string }>("ddragon_version"),
  ddragonChampions: () => invoke<unknown>("ddragon_champions"),

  overlayCompat: () =>
    invoke<{
      windowMode: "fullscreen" | "borderless" | "windowed" | "unknown";
      compatible: boolean;
      gameWindowFound: boolean;
      message: string | null;
      screenWidth?: number;
      screenHeight?: number;
      resolutionSource?: "game" | "monitor";
    }>("overlay_compat"),
  showOverlay: (id: string, opts?: { pin?: boolean }) =>
    invoke<{
      id: string;
      shown: boolean;
      pinned?: boolean;
      note?: string | null;
    }>("show_overlay", { id, pin: opts?.pin ?? false }),
  hideOverlay: (id: string) => invoke("hide_overlay", { id }),
  setOverlayInteraction: (id: string, mode: InteractionMode) =>
    invoke("set_overlay_interaction", { id, mode }),
  updateOverlayHud: (payload: unknown) =>
    invoke("update_overlay_hud", { payload }),
  updateOverlaySettings: (settings: LiveHudOverlaySettings) =>
    invoke("update_overlay_settings", { settings }),
};
