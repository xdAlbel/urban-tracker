import type { UrbanChampionRecommendations } from "../lib/urbanApi";

export type ArchetypeEntry = NonNullable<
  UrbanChampionRecommendations["archetypes"]
>[number];

/** Show tabs when there are multiple forms, or a single non-standard form. */
export function shouldShowArchetypeTabs(
  archetypes: ArchetypeEntry[] | undefined,
): boolean {
  if (!archetypes || archetypes.length === 0) return false;
  if (archetypes.length > 1) return true;
  return archetypes[0].key !== "standard";
}

export function ArchetypeTabs({
  archetypes,
  activeKey,
  onSelect,
}: {
  archetypes: ArchetypeEntry[];
  /** Current selected / API-scoped archetype key. */
  activeKey: string | undefined;
  onSelect: (key: string) => void;
}) {
  const recommendedKey = archetypes[0]?.key;
  const selected = activeKey ?? recommendedKey;

  return (
    <div className="archetype-seg" role="tablist" aria-label="Build form">
      {archetypes.map((a) => {
        const isActive = selected === a.key;
        const isRecommended = a.key === recommendedKey;
        return (
          <button
            key={a.key}
            type="button"
            role="tab"
            aria-selected={isActive}
            className={`archetype-seg-btn${isActive ? " is-active" : ""}${
              isRecommended ? " is-recommended" : ""
            }`}
            onClick={() => onSelect(a.key)}
          >
            {isRecommended ? (
              <span className="build-suggest-rec">Recommended</span>
            ) : null}
            <span className="archetype-seg-label">{a.label}</span>
          </button>
        );
      })}
    </div>
  );
}
