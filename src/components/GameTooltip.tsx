import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

export type TooltipContent = {
  title: string;
  body?: ReactNode;
};

type Props = {
  content: TooltipContent | null;
  children: ReactNode;
  className?: string;
};

type Pos = { x: number; y: number };

export function GameTooltip({ content, children, className }: Props) {
  const id = useId();
  const wrapRef = useRef<HTMLSpanElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<Pos>({ x: 0, y: 0 });

  const place = useCallback((clientX: number, clientY: number) => {
    const tip = tipRef.current;
    const pad = 12;
    const tw = tip?.offsetWidth ?? 280;
    const th = tip?.offsetHeight ?? 80;
    let x = clientX + 14;
    let y = clientY + 16;
    if (x + tw > window.innerWidth - pad) x = clientX - tw - 10;
    if (y + th > window.innerHeight - pad) y = clientY - th - 10;
    if (x < pad) x = pad;
    if (y < pad) y = pad;
    setPos({ x, y });
  }, []);

  const show = useCallback(
    (e: ReactMouseEvent) => {
      if (!content?.title) return;
      setOpen(true);
      place(e.clientX, e.clientY);
    },
    [content, place],
  );

  const move = useCallback(
    (e: ReactMouseEvent) => {
      if (!open) return;
      place(e.clientX, e.clientY);
    },
    [open, place],
  );

  const hide = useCallback(() => setOpen(false), []);

  useEffect(() => {
    if (!open) return;
    const onScroll = () => setOpen(false);
    window.addEventListener("scroll", onScroll, true);
    return () => window.removeEventListener("scroll", onScroll, true);
  }, [open]);

  if (!content?.title) {
    return <span className={className}>{children}</span>;
  }

  return (
    <span
      ref={wrapRef}
      className={`game-tooltip-anchor${className ? ` ${className}` : ""}`}
      onMouseEnter={show}
      onMouseMove={move}
      onMouseLeave={hide}
      aria-describedby={open ? id : undefined}
    >
      {children}
      {open &&
        createPortal(
          <div
            ref={tipRef}
            id={id}
            role="tooltip"
            className="game-tooltip"
            style={{ left: pos.x, top: pos.y }}
          >
            <div className="game-tooltip-title">{content.title}</div>
            {content.body ? (
              <div className="game-tooltip-body">{content.body}</div>
            ) : null}
          </div>,
          document.body,
        )}
    </span>
  );
}
