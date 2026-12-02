# Urban

League of Legends desktop tracker built with **Tauri v2** (Rust + React/TypeScript). Uses the OS WebView2 instead of bundling Chromium.

## Features (scaffold)

| Area | Status |
|------|--------|
| LCU lockfile / WMI discovery + HTTP + WebSocket | Working (read-only Champ Select / runes) |
| Live Client Data poller (`127.0.0.1:2999`) | Working |
| Data Dragon CDN (version + icons) | Working |
| Riot REST (account, ranked, match history) | Via Urban API (`RIOT_API_KEY` on server) |
| Rune / item page push | Backend stubs only |
| Overlay windows | Stub windows + per-window click-through settings |
| League window follow (`FindWindowA`) | Stubbed — not implemented |

## Prerequisites

- Windows 10/11 with WebView2
- [Node.js](https://nodejs.org/) 20+
- [Rust](https://rustup.rs/) stable
- League of Legends client (for LCU / Live Client)
- Urban API base URL + API key (Settings) for Riot match history / mastery / search

## Develop

```bash
npm install
npm run tauri dev
```

## Build

```bash
npm run tauri build
```

Signed release builds (for the auto-updater) need these env vars set before `tauri build`:

```powershell
$env:TAURI_SIGNING_PRIVATE_KEY = Get-Content "$env:USERPROFILE\.tauri\lol-tracker.key" -Raw
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = "<password>"
npm run tauri build
```

## Auto-updater (alpha)

- Checks **once on launch** (production builds only). No background polling.
- Reads `latest.json` from GitHub Releases: [`xdAlbel/urban-tracker`](https://github.com/xdAlbel/urban-tracker).
- Repo is **public** so clients can download updates without auth.
- CI workflow: `.github/workflows/release.yml` — tag `v0.1.0` or run manually.
- GitHub Actions secrets required:
  - `TAURI_SIGNING_PRIVATE_KEY` — contents of `~/.tauri/lol-tracker.key`
  - `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` — key password

## Usage

1. Start the League client (and optionally enter champ select or a game).
2. Open **Champ Select** → **Refresh / Connect** to attach to the LCU.
3. **Live Game** polls automatically once an active game exposes `:2999`.
4. **Settings** → paste your Riot API key, region, and routing → **Matches** to look up a Riot ID.
5. **Overlays** → enable a stub window and set **click-through** or **interactive** per overlay.

Optional: set **League install path** in Settings if the lockfile is not under `C:\Riot Games\League of Legends`.

## Architecture

- **Rust backend** talks to LCU, Live Client, Data Dragon, and Riot API (TLS verify disabled for local self-signed certs).
- **React frontend** is a normal desktop shell; overlay routes use `?overlay=<id>`.
- Settings persist via `tauri-plugin-store` (`settings.json` in app data).

## Deferred work

- Transparent HUD widgets anchored to screen edges
- Hotkey toggle for overlay interaction mode
- `FindWindowA` window tracker to match League viewport / hide when minimized
- Full rune & item page editor UX (commands `lcu_push_rune_page` / `lcu_push_item_set` exist as stubs)

## Security notes

- Never commit a Riot API key.
- LCU credentials live only in memory after lockfile/WMI discovery.
- Local APIs (`LCU`, `:2999`) are only reachable on localhost.
