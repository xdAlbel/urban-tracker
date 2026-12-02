/** Riot queueId → short display label for match history. */
const QUEUE_LABELS: Record<number, string> = {
  0: "Custom",
  400: "Normal Draft",
  420: "Ranked Solo/Duo",
  430: "Normal Blind",
  440: "Ranked Flex",
  450: "ARAM",
  480: "Swiftplay",
  490: "Quickplay",
  700: "Clash",
  720: "ARAM Clash",
  900: "ARURF",
  1020: "One for All",
  1300: "Nexus Blitz",
  1400: "Ultimate Spellbook",
  1700: "Arena",
  1900: "URF",
};

export function queueLabel(queueId?: number): string {
  if (queueId == null || !Number.isFinite(queueId)) return "Unknown";
  return QUEUE_LABELS[queueId] ?? `Queue ${queueId}`;
}
