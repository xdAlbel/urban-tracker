import type { LucideIcon } from "lucide-react";
import {
  Award,
  Gamepad2,
  Layers,
  Settings2,
  Swords,
  TrendingUp,
  Trophy,
} from "lucide-react";
import type { NavId, SummonerInfo } from "../lib/types";
import { PlayerCard } from "./PlayerCard";

type Props = {
  nav: NavId;
  onNav: (id: NavId) => void;
  /** Lobby / ready check / champ select / live — Session nav is off when idle. */
  sessionAvailable?: boolean;
  connected: boolean;
  phase: string;
  inGame: boolean;
  lobbyMemberCount: number;
  summoner: SummonerInfo | null;
  onOpenProfile?: () => void;
};

const ITEMS: { id: NavId; label: string; icon: LucideIcon }[] = [
  { id: "session", label: "Session", icon: Gamepad2 },
  { id: "tierlist", label: "Tier List", icon: Trophy },
  { id: "draftlab", label: "Draft Lab", icon: Swords },
  { id: "climb", label: "Climb", icon: TrendingUp },
  { id: "badges", label: "Badges", icon: Award },
  { id: "overlays", label: "Overlays", icon: Layers },
  { id: "settings", label: "Settings", icon: Settings2 },
];

export function Sidebar({
  nav,
  onNav,
  sessionAvailable = false,
  connected,
  phase,
  inGame,
  lobbyMemberCount,
  summoner,
  onOpenProfile,
}: Props) {
  return (
    <aside className="sidebar" aria-label="Main navigation">
      <div className="sidebar-top">
        <nav className="sidebar-nav">
          {ITEMS.map((item) => {
            const Icon = item.icon;
            const disabled = item.id === "session" && !sessionAvailable;
            return (
              <button
                key={item.id}
                type="button"
                className={nav === item.id ? "active" : ""}
                disabled={disabled}
                onClick={(e) => {
                  if (disabled) return;
                  onNav(item.id);
                  // Drop focus so the rail collapses on mouse leave (not stuck open)
                  (e.currentTarget as HTMLButtonElement).blur();
                }}
                title={
                  disabled
                    ? "Session (lobby, champ select, live game, or post-match brief)"
                    : item.label
                }
                aria-label={item.label}
              >
                <span className="nav-icon">
                  <Icon size={20} strokeWidth={1.75} absoluteStrokeWidth />
                </span>
                <span className="nav-label">{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>
      <PlayerCard
        connected={connected}
        phase={phase}
        inGame={inGame}
        lobbyMemberCount={lobbyMemberCount}
        summoner={summoner}
        onOpenProfile={onOpenProfile}
      />
    </aside>
  );
}
