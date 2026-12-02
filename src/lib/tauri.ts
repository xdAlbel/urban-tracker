import { invoke } from "@tauri-apps/api/core";
import type { AppSettings, InteractionMode, LcuStatus } from "./types";

export const api = {
  getSettings: () => invoke<AppSettings>("get_settings"),
  saveSettings: (settings: AppSettings) =>
    invoke<AppSettings>("save_settings", { settings }),

  lcuConnect: () => invoke<LcuStatus>("lcu_connect"),
  lcuStatus: () => invoke<LcuStatus>("lcu_status"),
  lcuChampSelect: () => invoke<unknown>("lcu_champ_select"),
  lcuCurrentRunes: () => invoke<unknown>("lcu_current_runes"),
  lcuPushRunePage: (page: unknown) =>
    invoke("lcu_push_rune_page", { page }),
  lcuApplyRunePage: (page: unknown) =>
    invoke("lcu_apply_rune_page", { page }),
  lcuApplySummonerSpells: (spell1Id: number, spell2Id: number) =>
    invoke("lcu_apply_summoner_spells", { spell1Id, spell2Id }),
  lcuPushItemSet: (itemSet: unknown) =>
    invoke("lcu_push_item_set", { itemSet }),

  liveStart: () => invoke("live_start"),
  liveStop: () => invoke("live_stop"),
  liveSnapshot: () => invoke<Record<string, unknown>>("live_snapshot"),
  liveFetchOnce: () => invoke<unknown>("live_fetch_once"),

  ddragonVersion: () =>
    invoke<{ version: string; cdnBase: string }>("ddragon_version"),
  ddragonRefresh: () =>
    invoke<{ version: string; cdnBase: string }>("ddragon_refresh"),
  ddragonChampions: () => invoke<unknown>("ddragon_champions"),

  riotLookupAccount: (
    gameName: string,
    tagLine: string,
    opts?: { routing?: string },
  ) =>
    invoke<Record<string, unknown>>("riot_lookup_account", {
      gameName,
      tagLine,
      routing: opts?.routing ?? null,
    }),
  riotAccountByPuuid: (puuid: string) =>
    invoke<Record<string, unknown>>("riot_account_by_puuid", { puuid }),
  riotSummonerByPuuid: (puuid: string, opts?: { region?: string }) =>
    invoke("riot_summoner_by_puuid", {
      puuid,
      region: opts?.region ?? null,
    }),
  riotRankedByPuuid: (puuid: string) =>
    invoke("riot_ranked_by_puuid", { puuid }),
  riotMatchIds: (puuid: string, count = 20) =>
    invoke<string[]>("riot_match_ids", { puuid, count }),
  riotMatch: (matchId: string) =>
    invoke<Record<string, unknown>>("riot_match", { matchId }),
  riotMatchTimeline: (matchId: string) =>
    invoke<Record<string, unknown>>("riot_match_timeline", { matchId }),
  riotChampionMasteries: (puuid: string) =>
    invoke<unknown[]>("riot_champion_masteries", { puuid }),

  listOverlays: () => invoke<unknown[]>("list_overlays"),
  overlayCompat: () =>
    invoke<{
      windowMode: "fullscreen" | "borderless" | "windowed" | "unknown";
      compatible: boolean;
      gameWindowFound: boolean;
      message: string | null;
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
};
