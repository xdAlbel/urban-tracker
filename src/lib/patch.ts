/** `14.6.1` / `14.6` → `14.6` major.minor for Urban API. */
export function patchMajorMinor(
  version: string | null | undefined,
): string | null {
  if (!version) return null;
  const parts = version.split(".");
  if (parts.length < 2) return null;
  return `${parts[0]}.${parts[1]}`;
}
