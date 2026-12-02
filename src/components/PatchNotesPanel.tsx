import { useEffect, useState } from "react";
import { Newspaper } from "lucide-react";
import { getVersion } from "@tauri-apps/api/app";
import { URBAN_PATCH_NOTES } from "../lib/urbanPatchNotes";

function normalizeTag(v: string | null | undefined): string | null {
  if (!v) return null;
  const t = v.trim();
  if (!t) return null;
  return t.startsWith("v") ? t : `v${t}`;
}

function sameVersion(a: string, b: string): boolean {
  return a.replace(/^v/, "") === b.replace(/^v/, "");
}

export function PatchNotesPanel() {
  const [appVersion, setAppVersion] = useState<string | null>(null);

  useEffect(() => {
    void getVersion()
      .then((v) => setAppVersion(v))
      .catch(() => setAppVersion(null));
  }, []);

  const currentTag = normalizeTag(appVersion);
  const featured =
    (currentTag
      ? URBAN_PATCH_NOTES.find((e) => sameVersion(e.tag, currentTag))
      : null) ?? URBAN_PATCH_NOTES[0] ?? null;

  return (
    <aside
      className="settings-patch-notes"
      aria-labelledby="settings-patch-notes-title"
    >
      <div className="settings-patch-notes-head">
        <span className="settings-category-icon" aria-hidden>
          <Newspaper size={18} strokeWidth={1.75} />
        </span>
        <div>
          <h3 id="settings-patch-notes-title">Urban notes</h3>
          <p className="muted">
            {appVersion ? `App version ${appVersion}` : "App version unknown"}
          </p>
        </div>
      </div>

      {featured && (
        <article className="settings-patch-featured">
          <div className="settings-patch-featured-top">
            <strong>{featured.title}</strong>
          </div>
          <p className="muted settings-patch-date">{featured.date}</p>
          <p className="muted settings-patch-blurb">{featured.body}</p>
        </article>
      )}

      <ul className="settings-patch-list">
        {URBAN_PATCH_NOTES.map((e) => {
          const isCurrent = Boolean(
            currentTag && sameVersion(e.tag, currentTag),
          );
          return (
            <li key={e.tag}>
              <div
                className={`settings-patch-link${isCurrent ? " is-current" : ""}`}
              >
                <span>{e.title}</span>
                <span className="muted">{e.date}</span>
              </div>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}
