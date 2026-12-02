/** Pull gameName#tagLine for a puuid from Match-V5 participant rows. */
export function riotIdFromMatchParticipant(
  puuid: string,
  rawMatches: Array<{ raw: Record<string, unknown> }>,
): { gameName: string; tagLine: string } | null {
  for (const entry of rawMatches) {
    const info = entry.raw.info as Record<string, unknown> | undefined;
    const participants =
      (info?.participants as Array<Record<string, unknown>>) ?? [];
    const me = participants.find((p) => String(p.puuid ?? "") === puuid);
    if (!me) continue;
    const gameName = String(me.riotIdGameName ?? "").trim();
    const tagLine = String(me.riotIdTagLine ?? "").trim();
    if (gameName && tagLine) return { gameName, tagLine };
  }
  return null;
}
