/** Empirical champion damage mix from Urban /role-priors (champion_totals). */

export type ChampionDamageSplit = {
  physicalPct: number;
  magicPct: number;
  truePct: number;
};

export type DamageSplitsTable = {
  patch: string;
  tier: string;
  /** championId string → empirical split */
  splits: Record<string, ChampionDamageSplit>;
};

let cached: DamageSplitsTable | null = null;
let version = 0;
const listeners = new Set<() => void>();

/** Data Dragon info.attack / info.magic fallback (0–10 scores → pct). */
const ddragonFallback = new Map<number, ChampionDamageSplit>();

export function setDamageSplits(table: DamageSplitsTable | null) {
  cached = table;
  version += 1;
  for (const fn of listeners) fn();
}

export function getDamageSplits(): DamageSplitsTable | null {
  return cached;
}

export function getDamageSplitsVersion(): number {
  return version;
}

export function subscribeDamageSplits(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Store DDragon info.attack/magic as offline fallback for champs with no matches. */
export function setDdragonDamageFallback(
  data: Record<string, { key?: string; info?: { attack?: number; magic?: number } }>,
) {
  ddragonFallback.clear();
  for (const champ of Object.values(data)) {
    const id = Number(champ.key);
    if (!Number.isFinite(id) || id <= 0) continue;
    const attack = Number(champ.info?.attack) || 0;
    const magic = Number(champ.info?.magic) || 0;
    const denom = attack + magic;
    if (denom <= 0) continue;
    ddragonFallback.set(id, {
      physicalPct: Math.round((attack / denom) * 1000) / 1000,
      magicPct: Math.round((magic / denom) * 1000) / 1000,
      truePct: 0,
    });
  }
}

/**
 * Prefer empirical Match-V5 damage split; fall back to Data Dragon info.attack/magic
 * for brand-new champions with zero scraped matches.
 */
export function getChampionDamageSplit(
  championId: number | string | null | undefined,
): ChampionDamageSplit | null {
  const id = Number(championId);
  if (!Number.isFinite(id) || id <= 0) return null;
  const empirical = cached?.splits[String(id)];
  if (empirical) return empirical;
  return ddragonFallback.get(id) ?? null;
}

/** AD share of (physical + magic) for ratio bars — ignores true damage. */
export function getChampionAdApRatio(
  championId: number | string | null | undefined,
): { ad: number; ap: number } | null {
  const split = getChampionDamageSplit(championId);
  if (!split) return null;
  const denom = split.physicalPct + split.magicPct;
  if (denom <= 0) return null;
  return {
    ad: split.physicalPct / denom,
    ap: split.magicPct / denom,
  };
}

/**
 * Team AD/AP mix from already-normalized per-champ splits (API divides huge
 * damage sums into pcts). Each picked champ weighs equally — never re-sum raw
 * physicalDamage/magicDamage across the lobby.
 */
export function teamAdApProfile(
  championIds: Array<number | null | undefined>,
): { ad: number; ap: number; count: number } | null {
  let ad = 0;
  let ap = 0;
  let count = 0;
  for (const raw of championIds) {
    const ratio = getChampionAdApRatio(raw);
    if (!ratio) continue;
    ad += ratio.ad;
    ap += ratio.ap;
    count += 1;
  }
  const denom = ad + ap;
  if (count === 0 || denom <= 0) return null;
  return { ad: ad / denom, ap: ap / denom, count };
}
