import type { UrbanChampionRecommendations } from "./urbanApi";

export type LiveRecsCacheEntry = {
  key: string;
  recs: UrbanChampionRecommendations | null;
};

type Listener = (entry: LiveRecsCacheEntry) => void;

let cached: LiveRecsCacheEntry = { key: "", recs: null };
const listeners = new Set<Listener>();

export function liveRecsCacheKey(
  championId: number,
  role: string,
  patch: string,
  baseUrl: string,
  archetype = "",
): string {
  return `${championId}|${role}|${patch}|${baseUrl}|${archetype}`;
}

export function getLiveRecsCache(): LiveRecsCacheEntry {
  return cached;
}

export function setLiveRecsCache(
  key: string,
  recs: UrbanChampionRecommendations | null,
): void {
  cached = { key, recs };
  for (const listener of listeners) listener(cached);
}

export function clearLiveRecsCache(): void {
  cached = { key: "", recs: null };
  for (const listener of listeners) listener(cached);
}

/** Subscribe to cache updates. Returns unsubscribe. */
export function subscribeLiveRecsCache(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
