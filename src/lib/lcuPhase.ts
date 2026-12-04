export type RingTone = "red" | "yellow" | "blue" | "muted";

export type SessionKind =
  | "idle"
  | "lobby"
  | "readycheck"
  | "champselect"
  | "live"
  | "postgame";

export function normalizePhase(phase: string | null | undefined): string {
  return (phase ?? "None").trim() || "None";
}

export function sessionKindFromPhase(
  phase: string,
  inGame: boolean,
  lobbyMemberCount: number,
): SessionKind {
  const p = normalizePhase(phase);
  if (
    inGame ||
    p === "InProgress" ||
    p === "GameStart" ||
    p === "Reconnect"
  ) {
    return "live";
  }
  if (p === "ChampSelect") return "champselect";
  if (p === "ReadyCheck") return "readycheck";
  if (
    p === "WaitingForStats" ||
    p === "PreEndOfGame" ||
    p === "EndOfGame"
  ) {
    return "postgame";
  }
  if (p === "Lobby" && lobbyMemberCount > 1) return "lobby";
  return "idle";
}

export function ringToneFromState(
  connected: boolean,
  phase: string,
  inGame: boolean,
  lobbyMemberCount: number,
): RingTone {
  if (!connected) return "muted";
  const kind = sessionKindFromPhase(phase, inGame, lobbyMemberCount);
  if (kind === "live") return "red";
  if (kind === "champselect" || kind === "postgame") return "yellow";
  if (kind === "lobby" || kind === "readycheck") return "blue";
  return "muted";
}

export function phaseLabel(
  connected: boolean,
  phase: string,
  inGame: boolean,
  lobbyMemberCount: number,
): string {
  if (!connected) return "Offline";
  const kind = sessionKindFromPhase(phase, inGame, lobbyMemberCount);
  switch (kind) {
    case "live":
      return "In Game";
    case "champselect":
      return "Champ Select";
    case "readycheck":
      return "Ready Check";
    case "postgame":
      return "Post-Match";
    case "lobby":
      return "In Lobby";
    default: {
      const p = normalizePhase(phase);
      if (p === "Lobby") return "Lobby";
      if (p === "None" || p === "") return "Idle";
      return p;
    }
  }
}
