# Job Search AI for Mac (desktop wrapper)

An Electron shell around the web app: Dock icon, its own window, menu-bar icon, and it starts and stops its own server. Personal use only: unsigned (ad-hoc signed), arm64 only. Everything else (setup, profile, schedule) is done inside the app; see the [main README](../README.md) and [docs/APP_FLOW.md](../docs/APP_FLOW.md).

## How it works

- The Next app is built with `output: "standalone"` into `.next-desktop/` (only when `JOB_DESKTOP_BUILD=1`, which `npm run build` sets) and bundled into the app at `Contents/Resources/server`.
- The server runs under Electron's own Node (`ELECTRON_RUN_AS_NODE=1`; Electron 45.3.1 ships Node 24.22, which has `node:sqlite`). No system Node is needed.
- Binds to `127.0.0.1` only, port 3717 (next free port if busy; `JOB_PORT` overrides the starting port). When the port moved, the app shows a notification and the menu-bar menu says so, because the Chrome extension's saved address (default `http://127.0.0.1:3717`) is then wrong; update it from the address on **Automation**. The server refuses any request whose Host is not `127.0.0.1`, `localhost` or listed in `REMOTE_HOSTS` (HTTP 421).
- Playwright is bundled in full; the PDF step uses the Chromium already in `~/Library/Caches/ms-playwright`.
- Closing the window hides it; the app keeps running in the menu bar so the morning run still happens. Quit from the menu-bar icon or Cmd+Q. Quitting sends the server SIGTERM and SIGKILLs it after 8 seconds; the server stops any Claude or Python process it started within about 2 seconds of the signal, so nothing keeps running after the app quits. The commit that added this says quitting the built app mid-run was tried by hand; no automated test drives the shell.

## Build and install

```bash
cd desktop
npm ci                 # once (the root project needs `npm ci` too)
npm run build          # -> desktop/dist/Job Search AI.app  (about 10 s warm, 300+ MB)
npm run install-app    # copies to /Applications, replacing the old copy
```

Update after pulling new code: run the same `npm run build && npm run install-app`. Your data is untouched.

First launch of an unsigned app: if macOS blocks it, right-click, Open once (the install script already strips quarantine).

First run: the app opens on **Today**. Open **Setup guide** in the sidebar to import your CV and set up your profile and watch list, then **Automation** to turn on the morning schedule. You need Claude Code installed and signed in (the app looks in the usual places for it, so it doesn't matter that a Dock app has no shell `PATH`). Before the first PDF is made, the Chromium from Playwright must exist in `~/Library/Caches/ms-playwright` (`npx playwright install chromium` from the project folder, or `npm run setup`).

## Where things live

| What | Where |
|---|---|
| Personal files (`profile/profile.json`, `profile/profile.draft.json`, `config/companies.json`, `config/setup.json`, and a `.bak` of each file the app saves) | `~/Library/Application Support/Job Search AI` (`JOB_HOME`). The server reads and writes them there; the bundled folder only holds the `*.example.json` templates |
| Database | `~/Library/Application Support/Job Search AI/data/app.db` |
| Optional env overrides | `~/Library/Application Support/Job Search AI/.env.local` (`KEY=value` lines) |
| Window size/position, Electron state | `~/Library/Application Support/Job Search AI/.electron/` |
| Logs | `~/Library/Logs/Job Search AI/` (`main.log`, `server.log`) |

The morning schedule runs inside the server (switch it on at `/automation`), so it only fires while the app is running; hence the menu-bar behaviour and the *Open at login* item.

The menu-bar icon offers: Open Job Search AI, Today's picks, Run morning check now (starts a run through `POST /api/run/start`), Open at login, Quit. The code is there but the menu, the notification click-through and *Open at login* have not been exercised by automated tests.

Environment given to the server: `PORT`, `HOSTNAME=127.0.0.1`, `APP_URL`, `JOB_DESKTOP=1`, `JOB_HOME`, `JOB_DB_PATH`, `JOB_NOTIFY_URL`, `JOB_NOTIFY_TOKEN`, and a PATH merged from your login shell (so `claude`, `python3`, `ollama` are found). `ANTHROPIC_API_KEY` is removed unless you put it in `.env.local`.

`REMOTE_HOSTS` (your Tailscale name, for reaching the app from a phone) is read in two places. The server's Host check reads it from the server's environment on every request, and the shell passes the `.env.local` lines to the server, so putting it in `.env.local` and restarting the app is what stops every request from the phone getting a 421. The form-submission origin check is fixed when `npm run build` runs, so set it in the environment for the build as well, or buttons pressed from the phone may be refused. Neither has been tried on a real Mac. See [docs/REMOTE_ACCESS.md](../docs/REMOTE_ACCESS.md#4a-with-the-mac-app) for reaching the Mac app from a phone.

Notifications: the server POSTs `{ title, body, url? }` to `JOB_NOTIFY_URL` with header `x-notify-token: $JOB_NOTIFY_TOKEN`. Clicking the notification focuses the window and opens `url` (default `/today`).

## Reset

Quit the app, then remove `~/Library/Application Support/Job Search AI` (everything: profile, config, setup progress, database; the Setup guide starts again from step 1) or only its `data/` folder (database and generated CVs). To forget just the window position, delete `.electron/window-state.json`.

## Logs and troubleshooting

`tail -f ~/Library/Logs/Job\ Search\ AI/server.log`. If the server fails to start, the window shows the last log lines and a Retry button. A stale server from a crashed run is killed on the next launch.

## Development

```bash
cd desktop && npm ci && node node_modules/electron/install.js   # downloads the Electron binary for `npm run dev`
JOB_DEV_URL=http://127.0.0.1:3001 npm run dev                    # window onto a dev server you started yourself
```

In dev mode no server is spawned and the notify URL and token are printed to the terminal. `npm run icon` regenerates `assets/icon.icns` and the menu-bar icon.

Debug screenshot: launch with `JOB_DESKTOP_CAPTURE=/path/out.png` to save the first loaded page.
