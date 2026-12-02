import { spellIconUrl, spellTip } from "../lib/ddragon";
import { GameTooltip } from "./GameTooltip";

export const ROLE_ICONS: Record<string, string> = {
  TOP: "/role_top.svg",
  JUNGLE: "/role_jungle.svg",
  MID: "/role_mid.svg",
  ADC: "/role_bottom.svg",
  SUPPORT: "/role_utility.svg",
};

export const ROLE_ICONS_ENEMY: Record<string, string> = {
  TOP: "/role_top_enemy.svg",
  JUNGLE: "/role_jungle_enemy.svg",
  MID: "/role_mid_enemy.svg",
  ADC: "/role_bottom_enemy.svg",
  SUPPORT: "/role_utility_enemy.svg",
};

export const LANE_ORDER = ["TOP", "JUNGLE", "MID", "ADC", "SUPPORT"] as const;

export type TeamPlayer = {
  key: string;
  cellId: number;
  champId: number;
  isHover: boolean;
  championName: string;
  gameName: string;
  tagLine: string;
  icon: string;
  spell1Id: number;
  spell2Id: number;
  /** Optional CDragon/live override when upgraded spell art differs from Data Dragon. */
  spell1Icon?: string;
  spell2Icon?: string;
  role: string;
  roleIcon: string | null;
  /** True when role came from permutation guess, not LCU. */
  roleGuessed: boolean;
};

export function emptyPlayer(
  role: string,
  enemy = false,
  index = 0,
): TeamPlayer {
  const icons = enemy ? ROLE_ICONS_ENEMY : ROLE_ICONS;
  return {
    key: `empty-${enemy ? "enemy" : "ally"}-${role}-${index}`,
    cellId: -1,
    champId: 0,
    isHover: false,
    championName: "—",
    gameName: "",
    tagLine: "",
    icon: "",
    spell1Id: 0,
    spell2Id: 0,
    role,
    roleIcon: icons[role] ?? null,
    roleGuessed: false,
  };
}

export function SpellIcon({
  spellId,
  iconSrc,
  size = 22,
}: {
  spellId: number;
  iconSrc?: string;
  size?: number;
}) {
  if ((!spellId || spellId <= 0) && !iconSrc) {
    return <span className="match-row-slot" />;
  }
  const src = iconSrc || spellIconUrl(spellId);
  const tip = spellTip(spellId);
  if (!src) {
    return <span className="match-row-slot" />;
  }
  const img = (
    <img src={src} alt={tip?.title || ""} width={size} height={size} />
  );
  if (!tip) return img;
  return <GameTooltip content={tip}>{img}</GameTooltip>;
}

export function TeamPlayerCell({
  player,
  mirror = false,
  reorderable = false,
  isPicking = false,
}: {
  player: TeamPlayer;
  mirror?: boolean;
  reorderable?: boolean;
  isPicking?: boolean;
}) {
  const canReorder = reorderable && player.champId > 0;
  const champClass = [
    "match-row-champ",
    player.isHover ? "is-hover" : "",
    isPicking ? "is-picking" : "",
    !player.icon ? "empty" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const roleTip = player.roleIcon
    ? {
        title: player.role,
        body: player.roleGuessed ? "Guessed role" : undefined,
      }
    : null;
  const cell = (
    <div
      className={`champ-select-player${mirror ? " is-mirror" : ""}${player.isHover ? " is-hover" : ""}${canReorder ? " is-reorderable" : ""}`}
    >
      <div className="match-row-champ-wrap">
        {player.icon ? (
          <img
            className={champClass}
            src={player.icon}
            alt={player.championName}
            width={64}
            height={64}
            draggable={false}
          />
        ) : (
          <div className={champClass} />
        )}
        {player.roleIcon && roleTip ? (
          <GameTooltip content={roleTip}>
            <img
              className={`match-row-role${player.roleGuessed ? " is-guessed" : ""}`}
              src={player.roleIcon}
              alt={player.role}
              draggable={false}
            />
          </GameTooltip>
        ) : null}
      </div>
      <div className="match-row-stack">
        <SpellIcon spellId={player.spell1Id} iconSrc={player.spell1Icon} />
        <SpellIcon spellId={player.spell2Id} iconSrc={player.spell2Icon} />
      </div>
      <div className="champ-select-player-text">
        {player.gameName ? (
          <>
            <span className="champ-select-player-name">
              {player.gameName}
              {player.tagLine ? (
                <span className="muted">#{player.tagLine}</span>
              ) : null}
            </span>
            <span className="champ-select-champ-name muted">
              {player.championName}
            </span>
          </>
        ) : (
          <span className="champ-select-player-name">
            {player.championName}
          </span>
        )}
      </div>
    </div>
  );

  if (!canReorder) return cell;
  return (
    <GameTooltip content={{ title: "Drag to another lane" }}>{cell}</GameTooltip>
  );
}
