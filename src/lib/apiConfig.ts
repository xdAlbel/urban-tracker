/**
 * Urban API endpoint for the desktop app.
 * Defaults to production https://api.urbanstats.lol; override with VITE_URBAN_API_BASE_URL for local dev.
 */
export const URBAN_API_BASE_URL = (
  (import.meta.env.VITE_URBAN_API_BASE_URL as string | undefined)?.trim() ||
  "https://api.urbanstats.lol"
).replace(/\/+$/, "");
