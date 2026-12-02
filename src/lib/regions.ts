/** Platform regions (Summoner-V4 / Mastery / League). */
export const PLATFORM_REGIONS = [
  "euw1",
  "eun1",
  "na1",
  "kr",
  "br1",
  "la1",
  "la2",
  "oc1",
  "tr1",
  "ru",
  "jp1",
  "ph2",
  "sg2",
  "th2",
  "tw2",
  "vn2",
] as const;

export const ROUTINGS = ["europe", "americas", "asia", "sea"] as const;

type RoutingValue = (typeof ROUTINGS)[number];

/** Map platform region → Account/Match routing value. */
export function routingForRegion(region: string): RoutingValue {
  switch (region) {
    case "na1":
    case "br1":
    case "la1":
    case "la2":
      return "americas";
    case "kr":
    case "jp1":
      return "asia";
    case "oc1":
    case "ph2":
    case "sg2":
    case "th2":
    case "tw2":
    case "vn2":
      return "sea";
    case "euw1":
    case "eun1":
    case "tr1":
    case "ru":
    default:
      return "europe";
  }
}
