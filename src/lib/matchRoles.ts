import { normalizeRole } from "./matchStats";

/** Prefer teamPosition, then individualPosition from Match-V5 participant. */
export function roleFromParticipant(me: Record<string, unknown> | undefined): string {
  if (!me) return "UNKNOWN";
  const team = String(me.teamPosition ?? "");
  const individual = String(me.individualPosition ?? "");
  return normalizeRole(team || individual);
}
