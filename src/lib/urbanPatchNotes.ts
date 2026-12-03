export type UrbanPatchNote = {
  tag: string;
  title: string;
  date: string;
  body: string;
};

/** Hardcoded Urban Alpha release notes (newest first). */
export const URBAN_PATCH_NOTES: UrbanPatchNote[] = [
  {
    tag: "v0.1.12",
    title: "Urban Alpha v0.1.12",
    date: "2026-12-03",
    body: [
      "Removed manual API URL and API key setup from Settings — works out of the box",
    ].join("\n"),
  },
  {
    tag: "v0.1.11",
    title: "Urban Alpha v0.1.11",
    date: "2026-12-03",
    body: [
      "Moved Urban API endpoint to api.urbanstats.lol with automatic settings migration",
    ].join("\n"),
  },
  {
    tag: "v0.1.10",
    title: "Urban Alpha v0.1.10",
    date: "2026-12-03",
    body: [
      "Champion page build stats now match live / overlay recommendations",
      "Performance improvements",
      "Shared type scale for readable UI text",
      "Fixed Live HUD overlay missing or sticking after consecutive games",
      "Rune pages import as Urban - <build> <Champ> with alternative numbering",
      "Profile tabs stay sticky while scrolling",
      "Match history shows recently played with",
      "ADC 7th item slot support plus clearer role-quest tooltips",
      "Search auto-detects region, emerald badge icon fixed",
    ].join("\n"),
  },
  {
    tag: "v0.1.4",
    title: "Urban Alpha v0.1.4",
    date: "2026-12-02",
    body: [
      "Overlay uses less CPU",
      "Overlay is now more responsive, build overlay can recalculate builds without a refresh",
      "Added a new overlay to track stacks",
      "Fixed a bug where the overlay would not update when the game was minimized",
      "Match history now loads more efficiently",
      "Infinite scroll in match history",
      "Added AP and AD team compositions to the live game",
      "Removed windows titlebar and added a custom transparent titlebar with overlay splash support",
      "Refactored the settings UI to be more intuitive and user-friendly"

    ].join("\n"),
  },
  {
    tag: "v0.1.3",
    title: "Urban Alpha v0.1.3",
    date: "2026-12-02",
    body: [
      "Added PATCH NOTES to the client",
      "Added a new overlay to track stacks."
    ].join("\n"),
  },
  {
    tag: "v0.1.2",
    title: "Urban Alpha v0.1.2",
    date: "2026-03-02",
    body: [
      "Custom transparent titlebar with overlay splash support",
      "Settings overhaul: single column, toggles, category icons",
      "Match history: rune icons, champ level, badge fade, Fiddlesticks fix",
      "Role quest complete detection for Season 2026 reward items",
      "Live HUD drag clamps widgets to the screen",
      "Thin in-app scrollbars across the client",
    ].join("\n"),
  },
  {
    tag: "v0.1.1",
    title: "Urban Alpha v0.1.1",
    date: "2026-02-20",
    body: [
      "Live HUD overlay: ability order, item build, gold leads",
      "Per-widget opacity, colors, and interactive drag layout",
      "Auto-import runes and summoners in champ select",
    ].join("\n"),
  },
  {
    tag: "v0.1.0", 
    title: "Urban Alpha v0.1.0",
    date: "2026-02-01",
    body: [
      "First alpha build",
      "Session, profile, match history, and LCU integration",
      "Self-update from GitHub Releases on launch",
    ].join("\n"),
  },
];
