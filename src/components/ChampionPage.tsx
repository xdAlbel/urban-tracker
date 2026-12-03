import { RefreshCw } from "lucide-react";
import { Fragment, useEffect, useMemo, useState } from "react";
import {
  assembleSkillPath,
  resolveBuildPlan,
  starterDisplayStacks,
  type AssembledSkillPath,
  type BuildStep,
} from "../lib/buildSuggest";
import {
  abilityIconUrl,
  abilityTip,
  championDisplayNameFromId,
  championIconUrl,
  championNameFromId,
  championSplashUrl,
  getDdragonVersion,
  getRuneStyle,
  getRuneStyles,
  itemIconUrl,
  itemTip,
  loadChampionAbilities,
  roleQuestIconUrl,
  roleQuestTip,
  runeIconUrl,
  runeTip,
  STAT_SHARD_ROWS,
} from "../lib/ddragon";
import { patchMajorMinor } from "../lib/patch";
import { API_ROLES, apiRoleToUiRole } from "../lib/roleGuess";
import {
  dedupeSummonerStats,
  orderSpellsForFlashSlot,
  type FlashSlot,
} from "../lib/summonerSpells";
import type { AppSettings } from "../lib/types";
import {
  urbanChampionRecommendations,
  urbanChampionWinRate,
  type UrbanChampionRecommendations,
  type UrbanChampionWinRate,
  type UrbanRankedStat,
  type UrbanRoleWinRate,
} from "../lib/urbanApi";
import { GameTooltip } from "./GameTooltip";
import { ROLE_ICONS, SpellIcon } from "./TeamPlayerCell";

type Props = {
  championId: number;
  settings: AppSettings;
  patch: string | null;
};

const ABILITY_SLOTS = ["P", "Q", "W", "E", "R"] as const;

function pct(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  return `${Math.round(n * 1000) / 10}%`;
}

function mostUsedStat(stats: UrbanRankedStat[]): UrbanRankedStat | undefined {
  if (stats.length === 0) return undefined;
  return stats.reduce((best, s) => (s.games > best.games ? s : best));
}

function RuneIcon({
  perkId,
  size,
  active = true,
  tip: tipOverride,
}: {
  perkId: number;
  size: number;
  active?: boolean;
  tip?: { title: string; body?: string } | null;
}) {
  if (!perkId) {
    return (
      <span className="match-row-slot" style={{ width: size, height: size }} />
    );
  }
  const src = runeIconUrl(perkId);
  const style = getRuneStyle(perkId);
  const tip =
    tipOverride ??
    runeTip(perkId) ??
    (style ? { title: style.name, body: "Rune path" } : null);
  if (!src) {
    return (
      <span className="match-row-slot" style={{ width: size, height: size }} />
    );
  }
  const img = (
    <img
      src={src}
      alt={tip?.title || ""}
      width={size}
      height={size}
      className={`champ-page-rune-icon${active ? " is-active" : " is-inactive"}`}
    />
  );
  return tip ? <GameTooltip content={tip}>{img}</GameTooltip> : img;
}

function ItemIcon({ itemId, size = 40, count = 1 }: { itemId: number; size?: number; count?: number }) {
  const src = itemIconUrl(itemId);
  if (!src) {
    return <span className="item-empty" style={{ width: size, height: size }} />;
  }
  const tip = itemTip(itemId);
  const mark = (
    <span className="build-item-mark" style={{ width: size, height: size }}>
      <img
        src={src}
        alt=""
        width={size}
        height={size}
        className="build-suggest-item-icon"
      />
      {count > 1 ? <span className="build-item-count">x{count}</span> : null}
    </span>
  );
  return tip ? <GameTooltip content={tip}>{mark}</GameTooltip> : mark;
}

function AbilityIcon({
  championId,
  slot,
  size = 40,
}: {
  championId: number;
  slot: (typeof ABILITY_SLOTS)[number];
  size?: number;
}) {
  const [ready, setReady] = useState(() =>
    Boolean(abilityIconUrl(championId, slot)),
  );
  useEffect(() => {
    let cancelled = false;
    if (abilityIconUrl(championId, slot)) {
      setReady(true);
      return;
    }
    void loadChampionAbilities(championId).then(() => {
      if (!cancelled) setReady(Boolean(abilityIconUrl(championId, slot)));
    });
    return () => {
      cancelled = true;
    };
  }, [championId, slot]);

  const src = ready ? abilityIconUrl(championId, slot) : "";
  const tip = ready ? abilityTip(championId, slot) : null;
  const mark = (
    <span className="champ-page-ability">
      {src ? (
        <img src={src} alt={slot} width={size} height={size} draggable={false} />
      ) : (
        <span
          className="skill-ability-fallback"
          style={{ width: size, height: size }}
          aria-hidden
        />
      )}
      <span className="champ-page-ability-key">{slot}</span>
    </span>
  );
  return tip ? <GameTooltip content={tip}>{mark}</GameTooltip> : mark;
}

const SKILL_ROWS = ["Q", "W", "E", "R"] as const;
const ICON_SIZE = 40;
const STYLE_SIZE = 34;
const SECONDARY_SIZE = 34;

function FullRunePage({ stat }: { stat: UrbanRankedStat }) {
  const perks = (stat.meta?.perks ?? []).filter((id) => id > 0);
  const primaryStyleId = Number(stat.meta?.primaryStyle) || 0;
  const secondaryStyleId = Number(stat.meta?.subStyle) || 0;
  const selected = new Set(perks);
  const selectedShards = (stat.meta?.statPerks ?? []).filter((id) => id > 0);

  const primary = getRuneStyle(primaryStyleId);
  const secondary = getRuneStyle(secondaryStyleId);
  const otherStyles = getRuneStyles().filter((s) => s.id !== primaryStyleId);

  return (
    <div className="champ-page-runes-full">
      <div className="champ-page-rune-col is-primary">
        {(primary?.slots ?? []).map((slot, slotIdx) => (
          <div key={`p-${slotIdx}`} className="champ-page-rune-row">
            {slot.runes.map((r) => (
              <RuneIcon
                key={r.id}
                perkId={r.id}
                size={ICON_SIZE}
                active={selected.has(r.id)}
              />
            ))}
          </div>
        ))}
      </div>

      <div className="champ-page-rune-col is-secondary">
        <div className="champ-page-rune-row is-styles">
          {otherStyles.map((s) => (
            <RuneIcon
              key={s.id}
              perkId={s.id}
              size={STYLE_SIZE}
              active={s.id === secondaryStyleId}
              tip={{ title: s.name, body: "Rune path" }}
            />
          ))}
        </div>
        {(secondary?.slots ?? []).slice(1).map((slot, slotIdx) => (
          <div key={`s-${slotIdx}`} className="champ-page-rune-row">
            {slot.runes.map((r) => (
              <RuneIcon
                key={r.id}
                perkId={r.id}
                size={SECONDARY_SIZE}
                active={selected.has(r.id)}
              />
            ))}
          </div>
        ))}
      </div>

      <div className="champ-page-rune-col is-shards">
        {STAT_SHARD_ROWS.map((row, rowIdx) => {
          const picked = selectedShards[rowIdx] ?? 0;
          return (
            <div key={`sh-${rowIdx}`} className="champ-page-rune-row is-shards">
              {row.map((id) => (
                <RuneIcon
                  key={`${rowIdx}-${id}`}
                  perkId={id}
                  size={28}
                  active={picked === id}
                />
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function PrimaryBuildRow({ steps }: { steps: BuildStep[] }) {
  if (steps.length === 0) {
    return <p className="muted">No build data yet.</p>;
  }
  return (
    <div className="build-steps">
      <div className="build-steps-row">
        {steps.map((step, stepIdx) => {
          const primary =
            step.options.find((o) => o.recommended) ?? step.options[0];
          if (!primary) return null;
          const stacks =
            step.starterPotionCount != null
              ? starterDisplayStacks(primary.itemIds, step.starterPotionCount)
              : primary.itemIds.map((id) => ({ id, count: 1 }));
          const wrPct = Math.round((primary.winRate || 0) * 100);
          return (
            <Fragment key={step.id}>
              {stepIdx > 0 ? (
                <div className="build-step-sep-col" aria-hidden>
                  <span className="build-step-sep-spacer" />
                  <span className="build-suggest-arrow build-step-sep">›</span>
                </div>
              ) : null}
              <div className="champ-page-build-step">
                <span className="build-step-label muted">{step.label}</span>
                <div className="build-step-option-icons">
                  {stacks.map(({ id, count }) => (
                    <ItemIcon
                      key={`${id}-${count}`}
                      itemId={id}
                      size={40}
                      count={count}
                    />
                  ))}
                </div>
                <span className="build-step-option-wr muted">{wrPct}% WR</span>
              </div>
            </Fragment>
          );
        })}
      </div>
    </div>
  );
}

function SkillRowLabel({
  championId,
  slot,
}: {
  championId: number;
  slot: (typeof SKILL_ROWS)[number];
}) {
  const tip = abilityTip(championId, slot);
  return (
    <div className="skill-order-row-icon">
      <AbilityIcon championId={championId} slot={slot} size={ICON_SIZE} />
      <span className="skill-order-ability-name">{tip?.title || slot}</span>
    </div>
  );
}

function SkillOrderSection({
  path,
  championId,
}: {
  path: AssembledSkillPath;
  championId: number;
}) {
  const slots = path.slots;
  const priority = (path.priority ?? "")
    .split(">")
    .map((s) => s.trim())
    .filter(Boolean);

  if (priority.length === 0 && slots.length === 0) {
    return <p className="muted">No skill data yet.</p>;
  }

  return (
    <div className="skill-order-view champ-page-skill-order">
      {priority.length > 0 ? (
        <div className="skill-priority-block">
          <span className="champ-page-section-title">Skill priority</span>
          <div className="skill-priority-row">
            {priority.map((letter, i) => (
              <span key={`${letter}-${i}`} className="skill-priority-part">
                {i > 0 ? (
                  <span className="skill-order-arrow" aria-hidden>
                    ›
                  </span>
                ) : null}
                <AbilityIcon
                  championId={championId}
                  slot={letter as "Q" | "W" | "E" | "R"}
                  size={ICON_SIZE}
                />
              </span>
            ))}
          </div>
        </div>
      ) : null}

      {slots.length > 0 ? (
        <div className="skill-path-block">
          <span className="champ-page-section-title">Skill order</span>
          <div
            className="skill-order-board"
            style={{
              gridTemplateColumns: `auto repeat(${slots.length}, minmax(0, 1fr))`,
            }}
          >
            {SKILL_ROWS.map((row) => [
              <SkillRowLabel
                key={`${row}-icon`}
                championId={championId}
                slot={row}
              />,
              ...slots.map((slot, col) => (
                <div
                  key={`${row}-${col}`}
                  className={`skill-order-cell${slot === row ? " is-filled" : ""}`}
                >
                  {slot === row ? col + 1 : null}
                </div>
              )),
            ])}
          </div>
        </div>
      ) : null}
    </div>
  );
}

type LoadoutBlock = {
  key: string;
  label: string;
  recommended: boolean;
  /** null until fetched (lazy for non-default builds). */
  recs: UrbanChampionRecommendations | null;
};

function BuildTabPanel({
  recs,
  loading,
  flashSlot,
  questSrc,
  questTip,
  uiRole,
}: {
  recs: UrbanChampionRecommendations | null;
  loading?: boolean;
  flashSlot: FlashSlot;
  questSrc: string;
  questTip: ReturnType<typeof roleQuestTip>;
  uiRole: string;
}) {
  const topRune = recs ? mostUsedStat(recs.runes) : undefined;
  const topSpell = recs
    ? mostUsedStat(dedupeSummonerStats(recs.summoners ?? []))
    : undefined;
  const spells = topSpell
    ? orderSpellsForFlashSlot(topSpell.meta?.spells ?? [], flashSlot)
    : [];
  const buildSteps = useMemo(
    () => (recs ? resolveBuildPlan(recs, [], 1).steps : []),
    [recs],
  );

  if (loading && !recs) {
    return <p className="muted champ-page-panel-status">Loading build…</p>;
  }
  if (!recs) {
    return <p className="muted champ-page-panel-status">No build data yet.</p>;
  }

  return (
    <div className="champ-page-panel">
      <div className="champ-page-panel-top">
        <div className="champ-page-block is-runes">
          {topRune ? (
            <FullRunePage stat={topRune} />
          ) : (
            <p className="muted">No rune data yet.</p>
          )}
        </div>
        <div className="champ-page-block is-spells">
          {spells.length >= 2 ? (
            <div className="champ-page-spells">
              {spells.map((id, i) => (
                <SpellIcon key={`${id}-${i}`} spellId={id} size={ICON_SIZE} />
              ))}
            </div>
          ) : (
            <p className="muted">No summoner data yet.</p>
          )}
        </div>
        {questSrc ? (
          <div className="champ-page-quest">
            <img
              src={questSrc}
              alt={`${uiRole} role quest`}
              width={ICON_SIZE}
              height={ICON_SIZE}
              className="champ-page-quest-icon"
            />
            <div className="champ-page-quest-copy">
              <span className="champ-page-quest-title">
                {questTip?.title || `${uiRole} Role Quest`}
              </span>
              {questTip?.body ? (
                <span className="champ-page-quest-body muted">
                  {questTip.body}
                </span>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
      <div className="champ-page-block is-build">
        <PrimaryBuildRow steps={buildSteps} />
      </div>
    </div>
  );
}

function BuildLoadouts({
  loadouts,
  activeKey,
  onSelect,
  tabLoading,
  championId,
  questSrc,
  questTip,
  uiRole,
  flashSlot,
}: {
  loadouts: LoadoutBlock[];
  activeKey: string | null;
  onSelect: (key: string) => void;
  tabLoading: boolean;
  championId: number;
  questSrc: string;
  questTip: ReturnType<typeof roleQuestTip>;
  uiRole: string;
  flashSlot: FlashSlot;
}) {
  const active =
    loadouts.find((l) => l.key === activeKey) ?? loadouts[0] ?? null;
  const [pinnedRecs, setPinnedRecs] =
    useState<UrbanChampionRecommendations | null>(null);

  useEffect(() => {
    setPinnedRecs(null);
  }, [championId, uiRole]);

  useEffect(() => {
    if (active?.recs) setPinnedRecs(active.recs);
  }, [active?.recs]);

  const displayRecs = active?.recs ?? pinnedRecs;
  const waitingOnTab = Boolean(tabLoading && active && !active.recs);

  const skillRecs =
    (loadouts.find((l) => l.recommended)?.recs ??
      loadouts.find((l) => l.recs)?.recs) ??
    null;
  const skillPath = useMemo(
    () => (skillRecs ? assembleSkillPath(skillRecs) : null),
    [skillRecs],
  );

  if (!active) return null;

  return (
    <section className="champ-page-builds">
      <nav className="profile-tabs champ-page-rune-tabs" aria-label="Runes">
        {loadouts.map((l) => {
          const isActive = active.key === l.key;
          return (
            <button
              key={l.key}
              type="button"
              className={isActive ? "active" : ""}
              onClick={() => onSelect(l.key)}
            >
              {l.label}
              {isActive && waitingOnTab ? (
                <RefreshCw
                  size={14}
                  strokeWidth={2}
                  aria-hidden
                  className="is-spinning champ-page-rune-tab-spin"
                />
              ) : null}
              {l.recommended ? (
                <span className="champ-page-build-tab-rec">Rec</span>
              ) : null}
            </button>
          );
        })}
      </nav>

      <BuildTabPanel
        recs={displayRecs}
        loading={waitingOnTab && !displayRecs}
        flashSlot={flashSlot}
        questSrc={questSrc}
        questTip={questTip}
        uiRole={uiRole}
      />

      <div className="champ-page-block is-skills">
        <div className="champ-page-skills-body">
          {skillPath ? (
            <SkillOrderSection path={skillPath} championId={championId} />
          ) : (
            <p className="muted">No skill data yet.</p>
          )}
        </div>
      </div>
    </section>
  );
}

export function ChampionPage({ championId, settings, patch }: Props) {
  const ddragonId = championNameFromId(championId);
  const displayName =
    championDisplayNameFromId(championId) ?? ddragonId ?? String(championId);
  const splashUrl = ddragonId ? championSplashUrl(ddragonId, 0) : null;
  const iconUrl = championIconUrl(championId);
  const apiPatch =
    patchMajorMinor(patch) ?? patchMajorMinor(getDdragonVersion());

  const [winRate, setWinRate] = useState<UrbanChampionWinRate | null>(null);
  const [role, setRole] = useState<string | null>(null);
  const [loadouts, setLoadouts] = useState<LoadoutBlock[]>([]);
  const [activeBuildKey, setActiveBuildKey] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [tabLoading, setTabLoading] = useState(false);

  useEffect(() => {
    void loadChampionAbilities(championId);
  }, [championId]);

  useEffect(() => {
    setRole(null);
    setWinRate(null);
    setLoadouts([]);
    setActiveBuildKey(null);
  }, [championId]);

  useEffect(() => {
    const baseUrl = (settings.urbanApiBaseUrl || "").trim();
    if (!baseUrl || !apiPatch || championId <= 0) return;
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    urbanChampionWinRate(baseUrl, {
      championId,
      patch: apiPatch,
      tier: "EMERALD_PLUS",
    })
      .then((data) => {
        if (cancelled) return;
        setWinRate(data);
        setRole((prev) => {
          if (prev && data.roles.some((r) => r.role === prev)) return prev;
          return data.roles[0]?.role ?? null;
        });
      })
      .catch((e) => {
        if (cancelled) return;
        setWinRate(null);
        setLoadError(String(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [championId, apiPatch, settings.urbanApiBaseUrl]);

  // Only fetch the default archetype up front; other builds load on tab select.
  useEffect(() => {
    const baseUrl = (settings.urbanApiBaseUrl || "").trim();
    if (!baseUrl || !apiPatch || !role || championId <= 0) {
      setLoadouts([]);
      setActiveBuildKey(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setLoadouts([]);
    setActiveBuildKey(null);

    void urbanChampionRecommendations(baseUrl, {
      championId,
      patch: apiPatch,
      role,
      tier: "EMERALD_PLUS",
      limit: 1,
    })
      .then((first) => {
        if (cancelled) return;
        const archetypes =
          first.archetypes && first.archetypes.length > 0
            ? first.archetypes
            : [
                {
                  key: first.archetype || "standard",
                  label: "Standard",
                  games: 0,
                  wins: 0,
                  winRate: 0,
                },
              ];
        const defaultKey = first.archetype || archetypes[0]?.key || "standard";
        setLoadouts(
          archetypes.map((a, i) => ({
            key: a.key,
            label: a.label,
            recommended: i === 0,
            recs: a.key === defaultKey ? first : null,
          })),
        );
        setActiveBuildKey(defaultKey);
      })
      .catch((e) => {
        if (cancelled) return;
        setLoadouts([]);
        setLoadError(String(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [championId, apiPatch, role, settings.urbanApiBaseUrl]);

  useEffect(() => {
    const baseUrl = (settings.urbanApiBaseUrl || "").trim();
    if (!baseUrl || !apiPatch || !role || !activeBuildKey) return;
    const block = loadouts.find((l) => l.key === activeBuildKey);
    if (!block || block.recs) return;

    let cancelled = false;
    setTabLoading(true);
    void urbanChampionRecommendations(baseUrl, {
      championId,
      patch: apiPatch,
      role,
      tier: "EMERALD_PLUS",
      limit: 1,
      archetype: activeBuildKey,
    })
      .then((recs) => {
        if (cancelled) return;
        setLoadouts((prev) =>
          prev.map((l) => (l.key === activeBuildKey ? { ...l, recs } : l)),
        );
      })
      .catch((e) => {
        if (cancelled) return;
        setLoadError(String(e));
      })
      .finally(() => {
        if (!cancelled) setTabLoading(false);
      });

    return () => {
      cancelled = true;
    };
    // Intentionally omit loadouts from deps — we only react to activeBuildKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeBuildKey, championId, apiPatch, role, settings.urbanApiBaseUrl]);

  const selectedRoleStats: UrbanRoleWinRate | null = useMemo(() => {
    if (!winRate || !role) return null;
    return winRate.roles.find((r) => r.role === role) ?? null;
  }, [winRate, role]);

  const rolesInLaneOrder = useMemo(() => {
    if (!winRate?.roles.length) return [];
    const rank = new Map(API_ROLES.map((r, i) => [r, i]));
    return [...winRate.roles].sort(
      (a, b) => (rank.get(a.role as (typeof API_ROLES)[number]) ?? 99) -
        (rank.get(b.role as (typeof API_ROLES)[number]) ?? 99),
    );
  }, [winRate]);

  const uiRole = role ? apiRoleToUiRole(role) : "";
  const questSrc = uiRole ? roleQuestIconUrl(uiRole, true) : "";
  /* incomplete tip pulls ddragon item how-to / grant text */
  const questTip = uiRole ? roleQuestTip(uiRole, false) : null;

  return (
    <div className="champ-page">
      <section className={`profile-header${splashUrl ? " has-splash" : ""}`}>
        {splashUrl ? (
          <div
            className="profile-header-splash"
            style={{ backgroundImage: `url(${splashUrl})` }}
            aria-hidden
          />
        ) : null}
        <div className="profile-header-fade" aria-hidden />
        <div className="profile-header-content champ-page-header-content">
          <div className="profile-avatar-wrap">
            {iconUrl ? (
              <img className="profile-header-avatar" src={iconUrl} alt="" />
            ) : (
              <div className="profile-header-avatar placeholder" />
            )}
          </div>
          <div className="profile-header-meta champ-page-header-meta">
            <div className="profile-riot-id">
              <span className="profile-game-name">{displayName}</span>
            </div>
            <div className="champ-page-abilities" aria-label="Abilities">
              <AbilityIcon championId={championId} slot="P" />
              <span className="champ-page-ability-sep" aria-hidden />
              <AbilityIcon championId={championId} slot="Q" />
              <AbilityIcon championId={championId} slot="W" />
              <AbilityIcon championId={championId} slot="E" />
              <AbilityIcon championId={championId} slot="R" />
            </div>
          </div>
        </div>
      </section>

      <div className="champ-page-body">
        <div className="champ-page-toolbar">
          {rolesInLaneOrder.length > 0 ? (
            <div className="champ-page-roles" role="tablist" aria-label="Roles">
              {rolesInLaneOrder.map((r) => {
                const ui = apiRoleToUiRole(r.role);
                const icon = ROLE_ICONS[ui];
                const active = role === r.role;
                const tip = {
                  title: ui,
                  body: `${pct(r.winRate)} WR · ${pct(r.share)} share · ${r.games.toLocaleString()} games`,
                };
                return (
                  <GameTooltip key={r.role} content={tip}>
                    <button
                      type="button"
                      role="tab"
                      aria-label={ui}
                      aria-selected={active}
                      className={`champ-page-role-btn${active ? " is-active" : ""}`}
                      onClick={() => setRole(r.role)}
                    >
                      {icon ? (
                        <img src={icon} alt="" width={22} height={22} />
                      ) : (
                        <span>{ui[0]}</span>
                      )}
                    </button>
                  </GameTooltip>
                );
              })}
            </div>
          ) : null}

          {selectedRoleStats ? (
            <div className="champ-page-meta">
              <span>
                <strong>{pct(selectedRoleStats.winRate)}</strong>
                <span className="muted"> WR</span>
              </span>
              <span>
                <strong>{pct(selectedRoleStats.share)}</strong>
                <span className="muted"> share</span>
              </span>
              <span>
                <strong>{selectedRoleStats.games.toLocaleString()}</strong>
                <span className="muted"> games</span>
              </span>
            </div>
          ) : null}
        </div>

        {loadError ? <p className="error">{loadError}</p> : null}
        {loading && loadouts.length === 0 ? (
          <p className="muted">Loading recommendations…</p>
        ) : null}

        {loadouts.length > 0 ? (
          <BuildLoadouts
            loadouts={loadouts}
            activeKey={activeBuildKey}
            onSelect={setActiveBuildKey}
            tabLoading={tabLoading}
            championId={championId}
            questSrc={questSrc}
            questTip={questTip}
            uiRole={uiRole}
            flashSlot={
              settings.preferredFlashSlot === "D" ? "D" : "F"
            }
          />
        ) : null}
      </div>
    </div>
  );
}
