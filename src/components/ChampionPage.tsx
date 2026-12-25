import { RefreshCw } from "lucide-react";
import { Fragment, useEffect, useMemo, useState } from "react";
import { URBAN_API_BASE_URL } from "../lib/apiConfig";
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
  itemTip,
  loadChampionAbilities,
  roleQuestIconUrl,
  roleQuestTip,
  spellTip,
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
  mostUsedStat,
  urbanChampionCounters,
  urbanChampionRecommendations,
  urbanChampionSynergies,
  urbanChampionWinRate,
  type UrbanChampionRecommendations,
  type UrbanChampionWinRate,
  type UrbanCounterEntry,
  type UrbanDurationCurvePoint,
  type UrbanRankedStat,
  type UrbanRoleWinRate,
  type UrbanSynergyEntry,
} from "../lib/urbanApi";
import { GameTooltip } from "./GameTooltip";
import { ItemIcon } from "./ItemIcon";
import { RuneIcon } from "./RuneIcon";
import { ROLE_ICONS, SpellIcon } from "./TeamPlayerCell";

type Props = {
  championId: number;
  settings: AppSettings;
  patch: string | null;
  onOpenChampion?: (championId: number) => void;
};

const ABILITY_SLOTS = ["P", "Q", "W", "E", "R"] as const;

function pct(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  return `${Math.round(n * 1000) / 10}%`;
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
    <div className="build-steps champ-page-build-steps">
      <div className="build-steps-row champ-page-build-row">
        {steps.map((step, stepIdx) => {
          const primary =
            step.options.find((o) => o.recommended) ?? step.options[0];
          if (!primary) return null;
          const stacks =
            step.starterPotionCount != null
              ? starterDisplayStacks(primary.itemIds, step.starterPotionCount)
              : primary.itemIds.map((id) => ({ id, count: 1 }));
          const wrPct = Math.round((primary.winRate || 0) * 100);
          const itemName = itemTip(primary.itemIds[0])?.title ?? "";
          return (
            <Fragment key={step.id}>
              {stepIdx > 0 ? (
                <span className="champ-page-build-arrow" aria-hidden>
                  ›
                </span>
              ) : null}
              <div className="champ-page-build-step">
                <span className="build-step-label muted">{step.label}</span>
                <div className="build-step-option-icons">
                  {stacks.map(({ id, count }) => (
                    <ItemIcon
                      key={`${id}-${count}`}
                      itemId={id}
                      size={44}
                      count={count}
                    />
                  ))}
                </div>
                {itemName ? (
                  <span className="champ-page-build-name" title={itemName}>
                    {itemName}
                  </span>
                ) : null}
                <span
                  className={`build-step-option-wr${wrPct >= 52 ? " is-strong" : " muted"}`}
                >
                  {wrPct}% WR
                </span>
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

function SkillSection({
  path,
  championId,
}: {
  path: AssembledSkillPath | null;
  championId: number;
}) {
  const slots = path?.slots ?? [];
  const priority = (path?.priority ?? "")
    .split(">")
    .map((s) => s.trim())
    .filter(Boolean);
  const games = Math.max(0, Math.round(path?.games || 0));

  if (!path || (priority.length === 0 && slots.length === 0)) {
    return (
      <div className="champ-page-card is-skills">
        <div className="champ-page-card-head">
          <span className="champ-page-section-title">Skill order</span>
        </div>
        <p className="muted">No skill data yet.</p>
      </div>
    );
  }

  return (
    <div className="champ-page-skills-grid">
      {priority.length > 0 ? (
        <div className="champ-page-card is-skill-priority">
          <div className="champ-page-card-head">
            <span className="champ-page-section-title">Skill priority</span>
          </div>
          <div className="champ-page-skill-priority-body">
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
            {games > 0 ? (
              <div className="champ-page-skill-priority-stats">
                <span
                  className={`skill-priority-wr${path.winRate >= 0.52 ? " is-strong" : ""}`}
                >
                  {pct(path.winRate)} WR
                </span>
                <span className="skill-priority-games muted">
                  {games.toLocaleString()} games
                </span>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {slots.length > 0 ? (
        <div className="champ-page-card is-skill-order">
          <div className="champ-page-card-head">
            <span className="champ-page-section-title">Skill order</span>
          </div>
          <div className="champ-page-skill-order">
            <div className="skill-order-scroll">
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

  const primaryRuneStyle = topRune
    ? getRuneStyle(Number(topRune.meta?.primaryStyle) || 0)
    : undefined;
  const secondaryRuneStyle = topRune
    ? getRuneStyle(Number(topRune.meta?.subStyle) || 0)
    : undefined;
  const runePathSummary = [primaryRuneStyle?.name, secondaryRuneStyle?.name]
    .filter(Boolean)
    .join(" + ");

  return (
    <div className="champ-page-panel">
      <div className="champ-page-panel-top">
        <div className="champ-page-card is-runes">
          <div className="champ-page-card-head">
            <div className="champ-page-card-title-group">
              <span className="champ-page-section-title">Runes</span>
              {runePathSummary ? (
                <span className="champ-page-card-sub">{runePathSummary}</span>
              ) : null}
            </div>
            {topRune ? (
              <span className="champ-page-card-stat muted">
                <strong>{pct(topRune.winRate)}</strong> WR |{" "}
                {topRune.games.toLocaleString()} games
              </span>
            ) : null}
          </div>
          {topRune ? (
            <FullRunePage stat={topRune} />
          ) : (
            <p className="muted">No rune data yet.</p>
          )}
        </div>

        <div className="champ-page-panel-side">
          <div className="champ-page-card is-spells">
            <div className="champ-page-card-head">
              <span className="champ-page-section-title">Summoner Spells</span>
              {topSpell ? (
                <span className="champ-page-card-stat muted">
                  <strong>{pct(topSpell.winRate)}</strong> WR |{" "}
                  {topSpell.games.toLocaleString()} games
                </span>
              ) : null}
            </div>
            {spells.length >= 2 ? (
              <div className="champ-page-spells-grid">
                {spells.map((id, i) => {
                  const key = i === 0 ? "D" : "F";
                  const tip = spellTip(id);
                  return (
                    <div key={`${id}-${i}`} className="champ-page-spell-tile">
                      <SpellIcon spellId={id} size={42} />
                      <div className="champ-page-spell-meta">
                        <strong>{tip?.title || `Spell ${key}`}</strong>
                        <span className="muted">Key {key}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="muted">No summoner data yet.</p>
            )}
          </div>

          {questSrc ? (
            <div className="champ-page-card is-quest">
              <div className="champ-page-card-head">
                <span className="champ-page-section-title">Role Quest</span>
              </div>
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
            </div>
          ) : null}
        </div>
      </div>

      <div className="champ-page-card is-build">
        <div className="champ-page-card-head">
          <span className="champ-page-section-title">Item Build</span>
          <span className="champ-page-card-stat muted">Recommended path</span>
        </div>
        <PrimaryBuildRow steps={buildSteps} />
      </div>
    </div>
  );
}

function formatMsMinSec(ms: number | undefined): string {
  if (!ms || !Number.isFinite(ms) || ms <= 0) return "";
  const totalSec = Math.round(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function formatSigned(n: number): string {
  return n >= 0 ? `+${n}` : String(n);
}

const BUCKET_LABELS: Record<UrbanDurationCurvePoint["bucket"], string> = {
  "0_25": "<25m",
  "25_30": "25–30m",
  "30_35": "30–35m",
  "35_plus": "35m+",
};

function PowerSpikeCard({
  curve,
}: {
  curve?: UrbanDurationCurvePoint[];
}) {
  if (!curve || curve.length === 0) return null;
  return (
    <div className="champ-page-card">
      <div className="champ-page-card-head">
        <span className="champ-page-section-title">Win rate by game length</span>
      </div>
      <div className="champ-page-counters-row">
        {curve.map((pt) => {
          const tone = pt.winRate >= 0.51 ? "strong" : pt.winRate <= 0.49 ? "tough" : "";
          return (
            <div key={pt.bucket} className="champ-page-counter-card">
              <div className="champ-page-counter-meta">
                <strong>{BUCKET_LABELS[pt.bucket]}</strong>
                <span className="champ-page-counter-stat muted">
                  <span className={`champ-page-counter-wr${tone ? ` is-${tone}` : ""}`}>
                    {pct(pt.winRate)}
                  </span>
                  <span>| {pt.games.toLocaleString()}g</span>
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function FirstItemAndAdaptiveCard({
  recs,
}: {
  recs: UrbanChampionRecommendations | null;
}) {
  const firstItems = recs?.firstItems ?? [];
  const adBoots = recs?.adaptiveBoots?.heavy_ad ?? [];
  const apBoots = recs?.adaptiveBoots?.heavy_ap ?? [];
  if (firstItems.length === 0 && adBoots.length === 0 && apBoots.length === 0) {
    return null;
  }
  return (
    <div className="champ-page-card">
      <div className="champ-page-card-head">
        <span className="champ-page-section-title">
          First item rush &amp; adaptive boots
        </span>
      </div>
      <div className="champ-page-counters-row">
        {firstItems.slice(0, 3).map((st) => {
          const itemId = Number(st.key);
          if (!Number.isFinite(itemId) || itemId <= 0) return null;
          const timing = formatMsMinSec(st.avgCompletionMs);
          return (
            <div key={`fi-${st.key}`} className="champ-page-counter-card">
              <ItemIcon itemId={itemId} size={32} />
              <div className="champ-page-counter-meta">
                <strong>{timing ? `Avg ${timing}` : "1st item"}</strong>
                <span className="champ-page-counter-stat muted">
                  <span className="champ-page-counter-wr is-strong">
                    {pct(st.winRate)}
                  </span>
                  <span>| {st.games.toLocaleString()}g</span>
                </span>
              </div>
            </div>
          );
        })}
        {adBoots[0] ? (() => {
          const itemId = Number(adBoots[0].meta?.itemId ?? adBoots[0].key.split(":")[1]);
          if (!Number.isFinite(itemId) || itemId <= 0) return null;
          return (
            <div key="boots-ad" className="champ-page-counter-card">
              <ItemIcon itemId={itemId} size={32} />
              <div className="champ-page-counter-meta">
                <strong>vs Heavy AD</strong>
                <span className="champ-page-counter-stat muted">
                  <span className="champ-page-counter-wr is-strong">
                    {pct(adBoots[0].winRate)}
                  </span>
                  <span>| {adBoots[0].games.toLocaleString()}g</span>
                </span>
              </div>
            </div>
          );
        })() : null}
        {apBoots[0] ? (() => {
          const itemId = Number(apBoots[0].meta?.itemId ?? apBoots[0].key.split(":")[1]);
          if (!Number.isFinite(itemId) || itemId <= 0) return null;
          return (
            <div key="boots-ap" className="champ-page-counter-card">
              <ItemIcon itemId={itemId} size={32} />
              <div className="champ-page-counter-meta">
                <strong>vs Heavy AP</strong>
                <span className="champ-page-counter-stat muted">
                  <span className="champ-page-counter-wr is-strong">
                    {pct(apBoots[0].winRate)}
                  </span>
                  <span>| {apBoots[0].games.toLocaleString()}g</span>
                </span>
              </div>
            </div>
          );
        })() : null}
      </div>
    </div>
  );
}

function SynergiesCard({
  entries,
  onOpenChampion,
}: {
  entries: UrbanSynergyEntry[];
  onOpenChampion?: (championId: number) => void;
}) {
  if (entries.length === 0) return null;
  return (
    <div className="champ-page-card champ-page-counters">
      <div className="champ-page-card-head">
        <span className="champ-page-section-title">Best with (synergies)</span>
      </div>
      <div className="champ-page-counters-row">
        {entries.map((s) => {
          const name =
            championDisplayNameFromId(s.allyChampionId) ??
            String(s.allyChampionId);
          const icon = championIconUrl(s.allyChampionId);
          const deltaPct =
            s.synergyDelta != null ? Math.round(s.synergyDelta * 1000) / 10 : null;
          return (
            <button
              key={`${s.allyChampionId}-${s.allyRole}`}
              type="button"
              className="champ-page-counter-card"
              onClick={() => onOpenChampion?.(s.allyChampionId)}
            >
              {icon ? (
                <img src={icon} alt={name} width={36} height={36} />
              ) : (
                <span className="item-empty" />
              )}
              <div className="champ-page-counter-meta">
                <strong>
                  {name}{" "}
                  <span className="muted" style={{ fontWeight: 400, fontSize: "0.8em" }}>
                    {apiRoleToUiRole(s.allyRole)}
                  </span>
                </strong>
                <span className="champ-page-counter-stat muted">
                  <span className="champ-page-counter-wr is-strong">
                    {pct(s.winRate)}
                  </span>
                  {deltaPct != null ? (
                    <span>
                      ({deltaPct >= 0 ? `+${deltaPct}%` : `${deltaPct}%`})
                    </span>
                  ) : null}
                  <span>| {s.games.toLocaleString()}g</span>
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function MatchupsCard({
  title,
  entries,
  tone,
  onOpenChampion,
}: {
  title: string;
  entries: UrbanCounterEntry[];
  tone: "tough" | "strong";
  onOpenChampion?: (championId: number) => void;
}) {
  if (entries.length === 0) return null;
  return (
    <div className="champ-page-card champ-page-counters">
      <div className="champ-page-card-head">
        <span className="champ-page-section-title">{title}</span>
      </div>
      <div className="champ-page-counters-row">
        {entries.map((c) => {
          const name =
            championDisplayNameFromId(c.enemyChampionId) ??
            String(c.enemyChampionId);
          const icon = championIconUrl(c.enemyChampionId);
          const tip =
            c.gd14 != null
              ? {
                  title: `${name} @ 14m`,
                  body: `GD@14: ${formatSigned(c.gd14)}g | CSD@14: ${c.csd14 != null ? formatSigned(c.csd14) : "—"} | XPD@14: ${c.xpd14 != null ? formatSigned(c.xpd14) : "—"}`,
                }
              : null;
          const btn = (
            <button
              key={c.enemyChampionId}
              type="button"
              className="champ-page-counter-card"
              onClick={() => onOpenChampion?.(c.enemyChampionId)}
            >
              {icon ? (
                <img src={icon} alt={name} width={36} height={36} />
              ) : (
                <span className="item-empty" />
              )}
              <div className="champ-page-counter-meta">
                <strong>{name}</strong>
                <span className="champ-page-counter-stat muted">
                  <span className={`champ-page-counter-wr is-${tone}`}>
                    {pct(c.winRate)}
                  </span>
                  {c.gd14 != null ? (
                    <span>| {formatSigned(c.gd14)}g@14</span>
                  ) : null}
                  <span>| {c.games.toLocaleString()}g</span>
                </span>
              </div>
            </button>
          );
          return tip ? (
            <GameTooltip key={c.enemyChampionId} content={tip}>
              {btn}
            </GameTooltip>
          ) : (
            btn
          );
        })}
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
  counters,
  strongAgainst,
  synergies,
  durationCurve,
  onOpenChampion,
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
  counters: UrbanCounterEntry[];
  strongAgainst: UrbanCounterEntry[];
  synergies: UrbanSynergyEntry[];
  durationCurve?: UrbanDurationCurvePoint[];
  onOpenChampion?: (championId: number) => void;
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

      <SkillSection path={skillPath} championId={championId} />

      <FirstItemAndAdaptiveCard recs={displayRecs} />

      <PowerSpikeCard curve={durationCurve} />

      <MatchupsCard
        title="Tough matchups"
        entries={counters}
        tone="tough"
        onOpenChampion={onOpenChampion}
      />

      <MatchupsCard
        title="Strong against"
        entries={strongAgainst}
        tone="strong"
        onOpenChampion={onOpenChampion}
      />

      <SynergiesCard
        entries={synergies}
        onOpenChampion={onOpenChampion}
      />
    </section>
  );
}

export function ChampionPage({
  championId,
  settings,
  patch,
  onOpenChampion,
}: Props) {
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
  const [counters, setCounters] = useState<UrbanCounterEntry[]>([]);
  const [strongAgainst, setStrongAgainst] = useState<UrbanCounterEntry[]>([]);
  const [synergies, setSynergies] = useState<UrbanSynergyEntry[]>([]);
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
    setCounters([]);
    setStrongAgainst([]);
    setSynergies([]);
    setActiveBuildKey(null);
  }, [championId]);

  useEffect(() => {
    const baseUrl = URBAN_API_BASE_URL;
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
        setLoadError(String(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [championId, apiPatch]);

  // Only fetch the default archetype up front; other builds load on tab select.
  useEffect(() => {
    const baseUrl = URBAN_API_BASE_URL;
    if (!baseUrl || !apiPatch || !role || championId <= 0) {
      setLoadouts([]);
      setCounters([]);
      setStrongAgainst([]);
      setSynergies([]);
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
      // Match live/overlay (limit affects primaryBuild spine composition).
      limit: 3,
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

    void urbanChampionCounters(baseUrl, {
      championId,
      patch: apiPatch,
      role,
      tier: "EMERALD_PLUS",
      limit: 5,
    })
      .then((res) => {
        if (!cancelled) {
          setCounters(res.counters ?? []);
          setStrongAgainst(res.strongAgainst ?? []);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setCounters([]);
          setStrongAgainst([]);
        }
      });

    void urbanChampionSynergies(baseUrl, {
      championId,
      patch: apiPatch,
      role,
      tier: "EMERALD_PLUS",
      limit: 5,
    })
      .then((res) => {
        if (!cancelled) {
          setSynergies(res.synergies ?? []);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSynergies([]);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [championId, apiPatch, role]);

  useEffect(() => {
    const baseUrl = URBAN_API_BASE_URL;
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
      limit: 3,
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
  }, [activeBuildKey, championId, apiPatch, role]);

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
                  body: `${pct(r.winRate)} WR | ${pct(r.share)} share | ${r.games.toLocaleString()} games`,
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
              {selectedRoleStats.pickRate != null ? (
                <span>
                  <strong>{pct(selectedRoleStats.pickRate)}</strong>
                  <span className="muted"> pick</span>
                </span>
              ) : (
                <span>
                  <strong>{pct(selectedRoleStats.share)}</strong>
                  <span className="muted"> share</span>
                </span>
              )}
              {winRate?.banRate != null ? (
                <span>
                  <strong>{pct(winRate.banRate)}</strong>
                  <span className="muted"> ban</span>
                </span>
              ) : null}
              <span>
                <strong>{selectedRoleStats.games.toLocaleString()}</strong>
                <span className="muted"> games</span>
              </span>
              {selectedRoleStats.baselines ? (
                <span>
                  <strong>
                    {selectedRoleStats.baselines.avgKills}/
                    {selectedRoleStats.baselines.avgDeaths}/
                    {selectedRoleStats.baselines.avgAssists}
                  </strong>
                  <span className="muted">
                    {" "}
                    | {selectedRoleStats.baselines.avgCsPerMin} CS/m |{" "}
                    {selectedRoleStats.baselines.avgDamagePerMin.toLocaleString()} DPM
                  </span>
                </span>
              ) : null}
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
            counters={counters}
            strongAgainst={strongAgainst}
            synergies={synergies}
            durationCurve={selectedRoleStats?.durationCurve}
            onOpenChampion={onOpenChampion}
          />
        ) : null}
      </div>
    </div>
  );
}
