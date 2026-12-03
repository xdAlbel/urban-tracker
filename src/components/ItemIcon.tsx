import { itemIconUrl, itemTip } from "../lib/ddragon";
import { GameTooltip } from "./GameTooltip";

type Props = {
  itemId: number;
  size?: number;
  count?: number;
};

/** Inventory / build item icon with tooltip and optional stack badge. */
export function ItemIcon({ itemId, size = 40, count = 1 }: Props) {
  const src = itemIconUrl(itemId);
  if (!src) {
    return (
      <span className="item-empty" style={{ width: size, height: size }} />
    );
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
