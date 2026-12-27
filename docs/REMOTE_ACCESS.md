# Use the app from your phone and other devices

This sets up **private** access to the app from your phone or another laptop, through [Tailscale](https://tailscale.com). Your Mac stays the host. Nothing is put on a cloud server and nothing is opened to the public internet.

> **Using the Mac app?** The `remote on` command below is written for the background service on port 3000 and does not work for the Mac app. Read [section 4a](#4a-with-the-mac-app) instead.

> **Status: not yet run on a real Mac.** The script logic was tested with a stand-in `tailscale` command, and the "buttons work behind a proxy" part was tested with a small local reverse proxy (before the Host-header guard below existed). The guard's decision function has a unit test; neither the guard nor `remote on` has been run on a real Mac with a real Tailscale, and no test sends a request to a running server with a foreign Host. Treat the first run as a trial. Where this guide says "check", look at [tailscale.com/kb](https://tailscale.com/kb) because Tailscale's screens and wording change.

Time: about 15 minutes.

Related: [Approach B setup](SETUP_B.md) · [Product guide](PRODUCT_GUIDE.md) · [App flow](APP_FLOW.md) · requirement F31 in the PRD

---

## Contents

1. [What this is, and what it is not](#1-what-this-is-and-what-it-is-not)
2. [What you need](#2-what-you-need)
3. [Install Tailscale on the Mac and the phone](#3-install-tailscale-on-the-mac-and-the-phone)
4. [Turn remote access on](#4-turn-remote-access-on) (and [4a: with the Mac app](#4a-with-the-mac-app))
5. [Open it on your phone](#5-open-it-on-your-phone)
6. [Keep the Mac awake](#6-keep-the-mac-awake)
7. [What works from the phone](#7-what-works-from-the-phone)
8. [Security notes](#8-security-notes)
9. [Turn it off](#9-turn-it-off)
10. [Troubleshooting](#10-troubleshooting)

---

## 1. What this is, and what it is not

- **It is** a private link to the app that only your own devices can open. They must be signed in to your Tailscale account.
- **It is not** public hosting. There is no website anyone can find, and there is no login screen in the app. The private network (your "tailnet") is the only door.
- **The Mac stays the host**, for three reasons:
  - Model work runs through Claude Code on your Claude plan login, which lives on the Mac.
  - Your profile, jobs and documents are in `data/` on the Mac and never leave it.
  - The Chrome extension fills forms in the Mac's Chrome and talks to the app on the Mac (`http://127.0.0.1:3000` for the service, `http://127.0.0.1:3717` for the Mac app).
- The app still listens on `127.0.0.1` only (port 3000 for the service, 3717 by default for the Mac app). Tailscale forwards private HTTPS traffic to it.
- **The app answers only to names it knows.** Every request is checked before anything else: the name in its address (the "Host") must be `127.0.0.1`, `localhost` or `::1`, or be listed in the `REMOTE_HOSTS` setting. Anything else is refused with HTTP **421** and the text "Refused: this app only answers on 127.0.0.1, localhost or a host listed in REMOTE_HOSTS." This stops a web page that re-points its own name at your Mac ("DNS rebinding") from reading your pages. The cost: **your Mac's Tailscale name must be in `REMOTE_HOSTS`, or the phone gets a 421 on every page.**
- The Mac must be **awake and logged in** for the app to be reachable.

## 2. What you need

| Requirement | Why | Check |
| --- | --- | --- |
| The app running on the Mac: as the background service (section 4), or the Mac app (section 4a) | Tailscale forwards to it | Service: `./scripts/service-macos.sh status` says "App is answering". Mac app: it's open, and `/automation` shows its address |
| A Tailscale account (free personal plan is enough, check current limits) | Defines which devices are "yours" | tailscale.com |
| Tailscale on the Mac and on each phone or laptop, all signed in to the **same account** | Only then can they see each other | Each device shows as connected |
| HTTPS certificates enabled for your tailnet | `tailscale serve` gives you an `https://` address | Tailscale admin console, DNS page (check [tailscale.com/kb](https://tailscale.com/kb) for "HTTPS certificates") |

## 3. Install Tailscale on the Mac and the phone

On the Mac, install it from the Mac App Store, or with Homebrew:

```bash
brew install --cask tailscale
```

1. Open **Tailscale** on the Mac and sign in.
2. On your phone, install **Tailscale** from the App Store or Google Play.
3. Sign in with the **same account**.
4. In the Tailscale app on each device, check that it shows as connected.

## 4. Turn remote access on

Run this on the Mac, in the app folder:

```bash
./scripts/service-macos.sh remote on
```

It does this, in order:

1. Checks the app answers at `http://127.0.0.1:3000`.
2. Runs `tailscale serve --bg 3000`, which publishes the app to your tailnet only.
3. Reads the Mac's Tailscale name (for example `my-mac.tail1234.ts.net`).
4. Saves that name as `REMOTE_HOSTS=...` in `.env.local`, keeping every other line. This is what lets the app answer under that name at all (see section 1), and lets buttons work.
5. Restarts the background service so it reads the new setting.
6. Prints your address, `https://<mac-name>.<tailnet>.ts.net`.

If it stops with a message about HTTPS or certificates, follow the link it prints, enable HTTPS certificates in the Tailscale admin console, then run it again.

Check it any time:

```bash
./scripts/service-macos.sh remote status
```

Expected: "Tailscale serve: on", the URL, and "REMOTE_HOSTS: ... (matches this Mac)".

## 4a. With the Mac app

`./scripts/service-macos.sh remote on` does not fit the Mac app. It checks `127.0.0.1:3000`, forwards port 3000, and restarts the launchd service, none of which exist when the Mac app is the server. The script has port 3000 written into it, and this guide does not change it. Do the same steps by hand:

1. Open the Mac app and read its address on the **Automation** page (it is `http://127.0.0.1:3717` unless that port was busy, in which case it picked the next free one).
2. In a terminal, forward that port: `tailscale serve --bg 3717` (use your actual port). It prints your `https://<mac-name>.<tailnet>.ts.net` address.
3. Allow that name. `REMOTE_HOSTS` is read in two places, and the Mac app needs both:
   - **So the app answers at all (the Host check).** The check reads `REMOTE_HOSTS` from the server's environment on every request. The Mac app passes the `KEY=value` lines of `~/Library/Application Support/Job Search AI/.env.local` to its server, so add `REMOTE_HOSTS=<mac-name>.<tailnet>.ts.net` to that file and restart the Mac app (quit from the menu-bar icon, then open it). Without this, every page from the phone is a 421.
   - **So buttons work (the form-submission check).** Next.js has its own list of allowed origins, and the Mac app's server has it fixed when the app is built (the built `server.js` contains `allowedOrigins`). Set the name when you build: `REMOTE_HOSTS=<mac-name>.<tailnet>.ts.net npm run build`, then `npm run install-app`, in the `desktop/` folder. Without this, pages may load but button presses from the phone can be refused.
   The terminal route differs: `remote on` writes `REMOTE_HOSTS` into `.env.local` and restarts the service, and that one setting covers both, because `next start` reads `next.config.ts` and the environment when the server starts (a restart is enough; no rebuild). **None of this has been tried on a real Mac**; if the phone gets a 421, check the `.env.local` line; if pages load but buttons fail, check the build.
4. Open the address from step 2 on your phone, as in section 5.

If the app moves to another port after a restart, run `tailscale serve --bg <new port>` again. To turn it off, use `tailscale serve reset` (check `tailscale serve --help`, since Tailscale's commands change). The script's `remote status` and `remote off` don't know about the Mac app.

## 5. Open it on your phone

1. Make sure Tailscale is connected on the phone.
2. Open the address from step 4 in the phone's browser. The first load can take a few seconds.
3. Add it to the home screen so it opens like an app:
   - iPhone (Safari): Share, then **Add to Home Screen**.
   - Android (Chrome): menu, then **Add to Home screen** or **Install app**.

## 6. Keep the Mac awake

When the Mac sleeps, the app is unreachable. The morning run catches up when the Mac wakes, but a sleeping Mac can't serve your phone.

1. Open **System Settings**, then **Battery** (on a desktop Mac: **Energy**).
2. Open **Options**.
3. Turn on **Prevent automatic sleeping on power adapter when the display is off** (laptops), or **Prevent automatic sleeping when the display is off** (desktops). The exact wording differs between macOS versions, so check what yours offers.
4. Keep the Mac plugged in and logged in. A closed laptop lid usually still puts a MacBook to sleep unless it is on power with an external display attached (check Apple's support pages).

You do **not** need `caffeinate` or any extra tool for this.

## 7. What works from the phone

| Task | From the phone | Notes |
| --- | --- | --- |
| Review Today's picks | Yes | **Approve**, **Snooze**, **Reject** with a reason, open the posting |
| Gate 1 on the shortlist | Yes | Same buttons as Today's picks |
| Start tailoring (**Tailor with Claude**) | Yes | Runs on the Mac through Claude Code; allow up to a few minutes |
| Gate 2 (edit, re-check claims, approve) | Yes | Editing long text is easier on a larger screen |
| Pipeline page, stage updates | Yes | |
| Fill and submit application forms | **No** | The extension runs in Chrome on the Mac |
| Profile, watch list, Setup guide | Yes | The **Profile**, **Companies** and **Setup guide** pages edit the files on the Mac, including uploading a CV. They show your whole profile, so treat the tailnet as the boundary (section 8) |
| Automation page (schedule, run now) | Yes | Starts runs on the Mac. Notifications still appear on the Mac, not the phone |
| Other config files (`config/search.json`, `config/boards.json`) | **No** | Still files on the Mac |
| `/daily`, `/status`, `/weekly` | **No** | These are Claude Code commands, run on the Mac |

Form filling and submission stay on the Mac. Approve on the phone; the extension picks approved applications up the next time Chrome is open on the Mac (every 2 minutes, or **Run now** in its popup).

## 8. Security notes

- **There is no login screen.** Anyone who can open the address can use the app, including approving and changing things. The tailnet is the boundary.
- **Only listed names are answered.** `REMOTE_HOSTS` is also a security setting: list only your own Tailscale name. Anything not listed, including your Mac's address on your home network, gets a 421.
- **Never use Tailscale Funnel.** Funnel publishes a service to the public internet. This app must never be exposed that way. This guide only uses `tailscale serve`, which stays inside your tailnet.
- **Do not share the node.** Don't use Tailscale's device-sharing or invite other people to your tailnet, because they could then reach the app.
- Keep your Tailscale account protected with two-step sign-in, and remove lost phones from the Tailscale admin console.
- Your Chrome extension token, profile and documents are all reachable by anyone who can open the app. Treat access to the tailnet as access to everything in it.

## 9. Turn it off

```bash
./scripts/service-macos.sh remote off
```

This stops `tailscale serve`, removes `REMOTE_HOSTS` from `.env.local` and restarts the service. The app is then reachable on the Mac only.

## 10. Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| Every page shows "Refused: this app only answers on 127.0.0.1, localhost or a host listed in REMOTE_HOSTS." (HTTP 421) | The name in the address isn't in `REMOTE_HOSTS`, or the app wasn't restarted after you added it | Service: `./scripts/service-macos.sh remote status`; if it doesn't match, run `remote on` again. Mac app: add the name to its `.env.local` and restart the app (section 4a). Open the app with the exact `https://` name |
| Pages load but buttons fail (error page, "Server Error") | `REMOTE_HOSTS` missing or doesn't match the name you opened, or the app wasn't restarted (Mac app: or the name wasn't set when the app was built) | Run `./scripts/service-macos.sh remote status`. If it doesn't match, run `remote on` again. Open the app using the exact `https://` name it prints |
| Page won't load on the phone | Mac asleep, or Tailscale signed out or disconnected on the phone or Mac | Wake the Mac; open Tailscale on both and check they show as connected; see [section 6](#6-keep-the-mac-awake) |
| Page won't load, and the Mac is awake | The app isn't running, or (Mac app) it moved to another port | Service: `./scripts/service-macos.sh status`, then `logs`. Mac app: open it, check its address on `/automation`, and forward that port |
| Browser shows a certificate warning | HTTPS certificates aren't enabled for your tailnet | Enable them in the Tailscale admin console, then run `remote on` again. Check [tailscale.com/kb](https://tailscale.com/kb) for the current steps |
| `remote on` says Tailscale isn't installed | CLI not found | Install Tailscale ([section 3](#3-install-tailscale-on-the-mac-and-the-phone)), open it and sign in |
| `remote on` says it couldn't read the Mac's name | Tailscale is signed out | Open Tailscale on the Mac, sign in, run `remote on` again |
| `remote status` says serve is off after a reboot | Check whether Tailscale started at login and serve kept its settings | Run `remote on` again; check [tailscale.com/kb](https://tailscale.com/kb) for how `serve` persists |
| Extension on the Mac stopped working | It should be unaffected: it talks to `127.0.0.1`, which the Host check always allows | Keep it on the app's local address: `http://127.0.0.1:3717` (the extension's default, the Mac app) or `http://127.0.0.1:3000` (service), or the Mac app's address from `/automation` ([SETUP_B](SETUP_B.md) §8) |
