import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { api } from "./tauri";
import {
  mergeSummoner,
  type LcuStatus,
  type SummonerInfo,
} from "./types";

export type LcuSessionState = {
  connected: boolean;
  phase: string;
  lobbyMemberCount: number;
  summoner: SummonerInfo | null;
  champSelect: Record<string, unknown> | null;
  /** Last known LCU shard (kept across disconnect). */
  platformRegion: string | null;
  /** Last known Riot gameId from LCU gameflow session (used to open exact Post-Match Brief). */
  lastGameId: number | null;
  inGame: boolean;
  error: string | null;
};

const initial: LcuSessionState = {
  connected: false,
  phase: "None",
  lobbyMemberCount: 0,
  summoner: null,
  champSelect: null,
  platformRegion: null,
  lastGameId: null,
  inGame: false,
  error: null,
};

function applyStatus(
  prev: LcuSessionState,
  status: LcuStatus,
): LcuSessionState {
  const nextRegion =
    typeof status.platformRegion === "string" && status.platformRegion.trim()
      ? status.platformRegion.trim()
      : prev.platformRegion;
  return {
    ...prev,
    connected: Boolean(status.connected),
    phase: String(status.phase ?? prev.phase ?? "None"),
    lobbyMemberCount: Number(
      status.lobbyMemberCount ?? prev.lobbyMemberCount ?? 0,
    ),
    // Only merge when the payload includes summoner; never wipe on disconnect/null
    summoner:
      status.summoner === undefined
        ? prev.summoner
        : mergeSummoner(prev.summoner, status.summoner),
    champSelect:
      status.champSelect === undefined
        ? prev.champSelect
        : ((status.champSelect as Record<string, unknown> | null) ??
          prev.champSelect),
    platformRegion: nextRegion,
  };
}

export function useLcuSession(): LcuSessionState {
  const [state, setState] = useState<LcuSessionState>(initial);

  useEffect(() => {
    let cancelled = false;
    let retryTimer: number | undefined;

    async function connectLoop() {
      try {
        const status = await api.lcuConnect();
        if (cancelled) return;
        setState((prev) => ({
          ...applyStatus(prev, status),
          error: null,
        }));
      } catch (e) {
        if (cancelled) return;
        setState((prev) => ({
          ...prev,
          connected: false,
          error: String(e),
        }));
        retryTimer = window.setTimeout(connectLoop, 4000);
      }
    }

    api
      .lcuStatus()
      .then((status) => {
        if (cancelled) return;
        setState((prev) => applyStatus(prev, status));
        if (!status.connected || !status.wsRunning) connectLoop();
      })
      .catch(() => {
        if (!cancelled) connectLoop();
      });

    api
      .liveSnapshot()
      .then((snap) => {
        if (!cancelled) {
          setState((prev) => ({ ...prev, inGame: Boolean(snap.inGame) }));
        }
      })
      .catch(() => undefined);

    const unsubs = [
      listen<LcuStatus>("lcu-status", (ev) => {
        setState((prev) => applyStatus(prev, ev.payload));
        if (!ev.payload.connected && !cancelled) {
          window.clearTimeout(retryTimer);
          retryTimer = window.setTimeout(connectLoop, 4000);
        }
      }),
      listen<{ phase?: string; lobbyMemberCount?: number }>("lcu-phase", (ev) => {
        setState((prev) => ({
          ...prev,
          phase: String(ev.payload.phase ?? prev.phase),
          lobbyMemberCount: Number(
            ev.payload.lobbyMemberCount ?? prev.lobbyMemberCount,
          ),
        }));
      }),
      listen<{ lobbyMemberCount?: number }>("lcu-lobby", (ev) => {
        setState((prev) => ({
          ...prev,
          lobbyMemberCount: Number(
            ev.payload.lobbyMemberCount ?? prev.lobbyMemberCount,
          ),
        }));
      }),
      listen<SummonerInfo | null>("lcu-summoner", (ev) => {
        setState((prev) => ({
          ...prev,
          summoner: mergeSummoner(prev.summoner, ev.payload),
        }));
      }),
      listen<Record<string, unknown>>("lcu-champ-select", (ev) => {
        setState((prev) => ({
          ...prev,
          champSelect:
            ev.payload && Object.keys(ev.payload).length > 0
              ? ev.payload
              : null,
        }));
      }),
      listen<{ uri?: string; data?: Record<string, unknown> }>(
        "lcu-gameflow",
        (ev) => {
          const gameData = ev.payload?.data?.gameData as
            | { gameId?: unknown }
            | undefined;
          const gid = Number(gameData?.gameId ?? 0);
          if (Number.isFinite(gid) && gid > 0) {
            setState((prev) =>
              prev.lastGameId === gid ? prev : { ...prev, lastGameId: gid },
            );
          }
        },
      ),
      listen("live-update", () => {
        setState((prev) => ({ ...prev, inGame: true }));
      }),
      listen<{ inGame?: boolean }>("live-status", (ev) => {
        if (ev.payload.inGame === false) {
          setState((prev) => ({ ...prev, inGame: false }));
        }
      }),
    ];

    return () => {
      cancelled = true;
      window.clearTimeout(retryTimer);
      unsubs.forEach((p) => p.then((u) => u()));
    };
  }, []);

  return state;
}
