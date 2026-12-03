import {
  getRuneStyle,
  runeIconUrl,
  runeTip,
} from "../lib/ddragon";
import { GameTooltip } from "./GameTooltip";

type Props = {
  perkId: number;
  size?: number;
  /** When false, dims the icon (champion page inactive slots). */
  active?: boolean;
  className?: string;
  tip?: { title: string; body?: string } | null;
};

/** Shared perk / path icon with optional tooltip and active state. */
export function RuneIcon({
  perkId,
  size = 22,
  active = true,
  className,
  tip: tipOverride,
}: Props) {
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
  const resolvedClass =
    className ??
    `champ-page-rune-icon${active ? " is-active" : " is-inactive"}`;
  const img = (
    <img
      src={src}
      alt={tip?.title || ""}
      width={size}
      height={size}
      className={resolvedClass || undefined}
    />
  );
  return tip ? <GameTooltip content={tip}>{img}</GameTooltip> : img;
}
