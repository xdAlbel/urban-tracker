/** In-memory role prior table downloaded once at startup. */

export type RoleName = "TOP" | "JUNGLE" | "MIDDLE" | "BOTTOM" | "UTILITY";

export type ChampionRolePriors = Partial<Record<RoleName, number>>;

export type RolePriorsTable = {
  patch: string;
  tier: string;
  /** championId string → role probabilities */
  priors: Record<string, ChampionRolePriors>;
};

let cached: RolePriorsTable | null = null;
let version = 0;
const listeners = new Set<() => void>();

export function setRolePriors(table: RolePriorsTable | null) {
  cached = table;
  version += 1;
  for (const fn of listeners) fn();
}

export function getRolePriors(): RolePriorsTable | null {
  return cached;
}

export function getRolePriorsVersion(): number {
  return version;
}

/** Subscribe to priors cache updates (startup download). Returns unsubscribe. */
export function subscribeRolePriors(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
