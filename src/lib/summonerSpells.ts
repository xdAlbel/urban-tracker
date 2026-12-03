import type { UrbanRankedStat } from "./urbanApi";

export type FlashSlot = "D" | "F";

export const FLASH_SPELL_ID = 4;

/** Place Flash in the preferred D/F slot; otherwise keep pair order. */
export function orderSpellsForFlashSlot(
  spells: number[],
  preferredFlashSlot: FlashSlot,
): [number, number] {
  const pair = spells.filter((id) => Number.isFinite(id) && id > 0).slice(0, 2);
  const a = pair[0] ?? 0;
  const b = pair[1] ?? 0;
  if (!pair.includes(FLASH_SPELL_ID)) {
    return [a, b];
  }
  const other = pair.find((id) => id !== FLASH_SPELL_ID) ?? 0;
  return preferredFlashSlot === "D"
    ? [FLASH_SPELL_ID, other]
    : [other, FLASH_SPELL_ID];
}

/** Merge summoner stats that only differ by spell slot order. */
export function dedupeSummonerStats(
  stats: UrbanRankedStat[],
): UrbanRankedStat[] {
  const byKey = new Map<string, UrbanRankedStat>();

  for (const stat of stats) {
    const raw = Array.isArray(stat.meta?.spells)
      ? stat.meta.spells.map((id) => Number(id)).filter((id) => id > 0)
      : String(stat.key)
          .split("-")
          .map((p) => Number(p))
          .filter((id) => id > 0);
    const canonical = [...raw].sort((x, y) => x - y);
    if (canonical.length === 0) continue;
    const mergeKey = canonical.join("-");
    const existing = byKey.get(mergeKey);
    if (!existing) {
      byKey.set(mergeKey, {
        ...stat,
        key: mergeKey,
        meta: { ...(stat.meta ?? {}), spells: raw },
      });
      continue;
    }
    const games = (existing.games || 0) + (stat.games || 0);
    const wins = (existing.wins || 0) + (stat.wins || 0);
    byKey.set(mergeKey, {
      ...existing,
      games,
      wins,
      winRate: games > 0 ? wins / games : 0,
      wilson: Math.max(existing.wilson || 0, stat.wilson || 0),
    });
  }

  return [...byKey.values()].sort((a, b) => (b.games || 0) - (a.games || 0));
}
