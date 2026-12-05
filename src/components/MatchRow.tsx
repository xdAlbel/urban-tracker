import { useEffect, useRef, useState } from "react";
import {
  championIconUrl,
  itemIconUrl,
  itemTip,
  roleQuestIconUrl,
  roleQuestTip,
  runeIconUrl,
  runeTip,
  spellIconUrl,
  spellTip,
} from "../lib/ddragon";
import { formatCompact } from "../lib/championTier";
import { ROLE_QUEST_IN_PROGRESS_IDS } from "../lib/overlayHud";
import { queueLabel } from "../lib/queueNames";
import type { SummonerInfo } from "../lib/types";
import type { UrbanBadgeAward } from "../lib/urbanApi";
import type { MatchParticipant, MatchSummary } from "./MatchHistoryPanel";
import { GameTooltip } from "./GameTooltip";
import { ROLE_ICONS } from "./TeamPlayerCell";

type Props = {
  match: MatchSummary;
  onSelectPlayer?: (player: SummonerInfo) => void;
  onOpenBrief?: () => void;
};

function formatDuration(seconds?: number): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return "-";
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

/** Pad item0–6; role-bound boots/rewards stay in the 7th (quest) cell. */
function padItems(raw: number[] | undefined): number[] {
  const items = [...(raw ?? [])];
  while (items.length < 7) items.push(0);
  return items;
}

function roleSlotContent(match: MatchSummary): {
  itemId?: number;
  questComplete?: boolean;
} {
  const bound = Number(match.roleBoundItem ?? 0);
  if (bound > 0 && !ROLE_QUEST_IN_PROGRESS_IDS.has(bound)) {
    return { itemId: bound };
  }
  if (match.role) {
    return { questComplete: Boolean(match.roleQuestComplete) };
  }
  return {};
}

function TipIcon({
  src,
  tip,
  className,
  size,
  alt = "",
}: {
  src: string;
  tip: { title: string; body?: string } | null;
  className?: string;
  size: number;
  alt?: string;
}) {
  const img = (
    <img
      className={className}
      src={src}
      alt={alt || tip?.title || ""}
      width={size}
      height={size}
    />
  );
  if (!tip) return img;
  return <GameTooltip content={tip}>{img}</GameTooltip>;
}

const BADGE_MAX_PCT = 0.32;

function MatchRowBadges({ badges }: { badges: UrbanBadgeAward[] }) {
  const clipRef = useRef<HTMLSpanElement>(null);
  const trackRef = useRef<HTMLSpanElement>(null);
  const [overflowing, setOverflowing] = useState(false);

  useEffect(() => {
    const clip = clipRef.current;
    const track = trackRef.current;
    if (!clip || !track) return;

    const measure = () => {
      const parent = clip.parentElement;
      if (!parent) return;
      // Cap layout width to the percentage - not just paint - so flex
      // wrapping / row snap ignore the clipped chips.
      const cap = parent.clientWidth * BADGE_MAX_PCT;
      const content = track.scrollWidth;
      const used = Math.min(content, cap);
      clip.style.width = `${Math.max(0, used)}px`;
      setOverflowing(content > cap + 1);
    };

    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(clip.parentElement ?? clip);
    ro.observe(track);
    return () => ro.disconnect();
  }, [badges]);

  return (
    <span
      ref={clipRef}
      className={`match-row-badges${overflowing ? " is-overflowing" : ""}`}
      aria-label="Badges"
    >
      <span ref={trackRef} className="match-row-badges-track">
        {badges.map((b) => (
          <GameTooltip
            key={`${b.matchId}-${b.key}`}
            content={{
              title: b.title,
              body: b.description || undefined,
            }}
          >
            <span
              className={`match-badge-chip ${b.polarity === "negative" ? "is-neg" : "is-pos"}`}
            >
              {b.title}
            </span>
          </GameTooltip>
        ))}
      </span>
    </span>
  );
}

function TeamColumn({
  players,
  onSelectPlayer,
}: {
  players: MatchParticipant[];
  onSelectPlayer?: (player: SummonerInfo) => void;
}) {
  return (
    <ul className="match-row-team">
      {players.map((p) => {
        const canOpen =
          !p.isMe &&
          Boolean(onSelectPlayer) &&
          Boolean(
            (p.gameName && p.tagLine) || p.puuid?.trim(),
          );

        return (
          <li
            key={p.puuid || `${p.championName}-${p.name}`}
            className={p.isMe ? "is-me" : ""}
          >
            {championIconUrl(p.championName) ? (
              <img
                className="match-row-team-champ"
                src={championIconUrl(p.championName)}
                alt=""
                width={18}
                height={18}
              />
            ) : (
              <span className="match-row-team-champ empty" />
            )}
            {canOpen ? (
              <button
                type="button"
                className="match-row-team-name is-link"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectPlayer?.({
                    gameName: p.gameName,
                    tagLine: p.tagLine,
                    puuid: p.puuid || undefined,
                    displayName:
                      p.gameName && p.tagLine
                        ? `${p.gameName}#${p.tagLine}`
                        : p.name,
                    profileIconId: p.profileIconId,
                  });
                }}
              >
                {p.name}
              </button>
            ) : (
              <span className="match-row-team-name">{p.name}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function MatchRow({ match, onSelectPlayer, onOpenBrief }: Props) {
  const roleIcon = match.role ? ROLE_ICONS[match.role] : undefined;
  const items = padItems(match.items);
  const roleSlot = roleSlotContent(match);
  const kdaRatio =
    match.kills != null && match.deaths != null && match.assists != null
      ? (
          (match.kills + match.assists) /
          Math.max(match.deaths, 1)
        ).toFixed(1)
      : null;

  const gpm =
    match.goldEarned != null &&
    match.gameDuration != null &&
    match.gameDuration > 0
      ? Math.round(match.goldEarned / (match.gameDuration / 60))
      : null;

  const myTeamId = match.teamId;
  const allies =
    match.participants?.filter((p) => p.teamId === myTeamId).slice(0, 5) ?? [];
  const enemies =
    match.participants?.filter((p) => p.teamId !== myTeamId).slice(0, 5) ?? [];

  const spell1 = match.spell1Id != null ? spellIconUrl(match.spell1Id) : "";
  const spell2 = match.spell2Id != null ? spellIconUrl(match.spell2Id) : "";
  const keystone =
    match.keystoneId != null ? runeIconUrl(match.keystoneId) : "";
  const secondary =
    match.secondaryStyleId != null
      ? runeIconUrl(match.secondaryStyleId)
      : "";

  const questComplete = Boolean(roleSlot.questComplete);
  const questSrc =
    roleSlot.itemId == null && match.role
      ? roleQuestIconUrl(match.role, questComplete)
      : "";
  const questTip =
    roleSlot.itemId == null
      ? roleQuestTip(match.role, questComplete, match.roleBoundItem)
      : null;
  const boundItemSrc = roleSlot.itemId
    ? itemIconUrl(roleSlot.itemId)
    : "";
  const boundItemTip = roleSlot.itemId ? itemTip(roleSlot.itemId) : null;

  const resultClass = match.remake
    ? "is-remake"
    : match.win == null
      ? ""
      : match.win
        ? "is-win"
        : "is-loss";

  return (
    <article
      className={`match-row ${resultClass}${onOpenBrief ? " is-clickable" : ""}`}
      onClick={onOpenBrief}
      onKeyDown={
        onOpenBrief
          ? (e) => {
              if (e.target !== e.currentTarget) return;
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onOpenBrief();
              }
            }
          : undefined
      }
      role={onOpenBrief ? "button" : undefined}
      tabIndex={onOpenBrief ? 0 : undefined}
    >
      <div className="match-row-main">
        <div className="match-row-top">
          <div className="match-row-champ-wrap">
            {championIconUrl(match.champion ?? "") ? (
              <img
                className="match-row-champ"
                src={championIconUrl(match.champion ?? "")}
                alt={match.champion}
                width={64}
                height={64}
              />
            ) : (
              <div className="match-row-champ empty" />
            )}
            {match.champLevel != null && match.champLevel > 0 && (
              <span className="match-row-level">{match.champLevel}</span>
            )}
            {roleIcon && (
              <img className="match-row-role" src={roleIcon} alt={match.role} />
            )}
          </div>

          <div className="match-row-stack">
            {spell1 ? (
              <TipIcon
                src={spell1}
                tip={spellTip(match.spell1Id)}
                size={22}
              />
            ) : (
              <span className="match-row-slot" />
            )}
            {spell2 ? (
              <TipIcon
                src={spell2}
                tip={spellTip(match.spell2Id)}
                size={22}
              />
            ) : (
              <span className="match-row-slot" />
            )}
          </div>

          <div className="match-row-stack match-row-runes">
            {keystone ? (
              <TipIcon
                className="match-row-rune"
                src={keystone}
                tip={runeTip(match.keystoneId)}
                size={22}
              />
            ) : (
              <span className="match-row-slot" />
            )}
            {secondary ? (
              <TipIcon
                className="match-row-rune"
                src={secondary}
                tip={runeTip(match.secondaryStyleId)}
                size={22}
              />
            ) : (
              <span className="match-row-slot" />
            )}
          </div>

          <div className="match-row-items">
            {/* Row1: item0–2 + ward; Row2: item3–5 + role slot (quest / boots) */}
            {[0, 1, 2, 6, 3, 4, 5].map((slot) => {
              const id = items[slot] ?? 0;
              const src = itemIconUrl(id);
              return src ? (
                <TipIcon
                  key={slot}
                  src={src}
                  tip={itemTip(id)}
                  size={26}
                />
              ) : (
                <span key={slot} className="match-row-item-empty" />
              );
            })}
            {boundItemSrc ? (
              <TipIcon
                className="match-row-quest"
                src={boundItemSrc}
                tip={boundItemTip}
                size={26}
                alt={boundItemTip?.title || "Role slot"}
              />
            ) : questSrc ? (
              <TipIcon
                className="match-row-quest"
                src={questSrc}
                tip={questTip}
                size={26}
                alt={questComplete ? "Quest complete" : "Quest incomplete"}
              />
            ) : (
              <span className="match-row-item-empty" />
            )}
          </div>

          <div className="match-row-kda">
            <strong>{match.kda ?? "-"}</strong>
            {kdaRatio != null && (
              <span className="match-row-stat-sub muted">{kdaRatio} KDA</span>
            )}
          </div>

          <div className="match-row-kda">
            <strong>{gpm != null ? `${gpm} GPM` : "-"}</strong>
            <span className="match-row-stat-sub muted">
              {match.cs != null ? `${match.cs} CS` : "- CS"}
            </span>
          </div>

          <div className="match-row-kda">
            <strong className={match.mostDamageOnTeam ? "is-top-damage" : undefined}>
              {formatCompact(match.damageDealt ?? 0)}
            </strong>
            <span className="match-row-stat-sub muted">Dealt</span>
          </div>

          <div className="match-row-kda">
            <strong>{formatCompact(match.damageTaken ?? 0)}</strong>
            <span className="match-row-stat-sub muted">Taken</span>
          </div>
        </div>

        <div className="match-row-meta">
          <span>{queueLabel(match.queue)}</span>
          {(match.queue === 420 || match.queue === 440) &&
            !match.remake &&
            match.lpDelta != null && (
              <span
                className={`match-row-lp ${match.lpDelta >= 0 ? "is-pos" : "is-neg"}`}
              >
                {match.lpDelta > 0 ? `+${match.lpDelta}` : match.lpDelta} LP
              </span>
            )}
          <span>{formatDuration(match.gameDuration)}</span>
          <span>
            {match.visionScore != null ? `${match.visionScore} Vision` : "- Vision"}
          </span>
          <span>
            {match.ccScore != null ? `${match.ccScore} CC` : "- CC"}
          </span>
          {(match.badges?.length ?? 0) > 0 && (
            <MatchRowBadges badges={match.badges!} />
          )}
        </div>
      </div>

      <div className="match-row-teams">
        <TeamColumn players={allies} onSelectPlayer={onSelectPlayer} />
        <TeamColumn players={enemies} onSelectPlayer={onSelectPlayer} />
      </div>
    </article>
  );
}
