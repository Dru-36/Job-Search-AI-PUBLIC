#!/usr/bin/env bash
# Runs Job Search AI in the background on macOS: starts at login, restarts if it stops,
# listens on http://localhost:3000 only.
# App:      install | uninstall | status | restart | logs
# Morning:  schedule [HH:MM] | unschedule | run-now | morning-logs
#           (the morning run discovers and scores new jobs, then notifies you; default 07:30)
# Remote:   remote on | remote off | remote status
#           (private access from your phone and other devices through Tailscale; the app itself
#            still listens on 127.0.0.1 only. Never uses Tailscale Funnel, which is public.)
set -euo pipefail
cd "$(dirname "$0")/.."

LABEL="com.jobsearchai.app"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/job-search-ai.log"
REPO="$(pwd)"
DOMAIN="gui/$(id -u)"
MLABEL="com.jobsearchai.morning"
MPLIST="$HOME/Library/LaunchAgents/$MLABEL.plist"
MLOG="$HOME/Library/Logs/job-search-ai-morning.log"
xml_path() { printf '%s' "$PATH" | sed 's/&/\&amp;/g; s/</\&lt;/g'; }

# --- remote access helpers (kept as functions so they can be tested on their own) ---
# BEGIN remote helpers
ENV_FILE=".env.local"
APP_URL="http://127.0.0.1:3000"
MAC_TAILSCALE="/Applications/Tailscale.app/Contents/MacOS/Tailscale"

# Prints the path of the Tailscale CLI, or nothing if it isn't installed.
find_tailscale() {
  if command -v tailscale >/dev/null 2>&1; then command -v tailscale
  elif [ -x "$MAC_TAILSCALE" ]; then printf '%s\n' "$MAC_TAILSCALE"
  fi
}

# Reads `tailscale status --json` on stdin; prints this Mac's DNS name without the trailing dot.
dns_name_from_status() {
  node -e '
    let d = "";
    process.stdin.on("data", (c) => (d += c)).on("end", () => {
      try {
        const n = (JSON.parse(d).Self || {}).DNSName || "";
        process.stdout.write(n.replace(/\.$/, ""));
      } catch { process.exit(1); }
    });
  '
}

# Prints the REMOTE_HOSTS value in file $1 (nothing if absent).
env_get_remote_hosts() {
  [ -f "$1" ] || return 0
  { grep '^REMOTE_HOSTS=' "$1" || true; } | tail -n 1 | sed 's/^REMOTE_HOSTS=//'
}

# Sets REMOTE_HOSTS=$2 in file $1: replaces the line in place, or appends it; every other line is kept.
env_set_remote_hosts() {
  local file="$1" tmp
  tmp="$(mktemp)"
  if [ -f "$file" ] && grep -q '^REMOTE_HOSTS=' "$file"; then
    NEWVAL="REMOTE_HOSTS=$2" awk '
      /^REMOTE_HOSTS=/ { if (!done) { print ENVIRON["NEWVAL"]; done = 1 } next }
      { print }
    ' "$file" > "$tmp"
  else
    [ -f "$file" ] && cat "$file" > "$tmp"
    # Start on a fresh line if the file doesn't end with one.
    [ -s "$tmp" ] && [ -n "$(tail -c 1 "$tmp")" ] && echo >> "$tmp"
    echo "REMOTE_HOSTS=$2" >> "$tmp"
  fi
  cat "$tmp" > "$file"; rm -f "$tmp"
}

# Removes every REMOTE_HOSTS= line from file $1 (does nothing if the file is missing).
env_remove_remote_hosts() {
  [ -f "$1" ] || return 0
  local tmp; tmp="$(mktemp)"
  { grep -v '^REMOTE_HOSTS=' "$1" || true; } > "$tmp"
  cat "$tmp" > "$1"; rm -f "$tmp"
}
# END remote helpers

require_tailscale() {
  TS="$(find_tailscale)"
  if [ -z "$TS" ]; then
    echo "Tailscale isn't installed on this Mac."
    echo "Install it from the Mac App Store, or run: brew install --cask tailscale"
    echo "Then open Tailscale, sign in, and run this command again."
    exit 1
  fi
}

restart_if_installed() {
  if launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1; then
    launchctl kickstart -k "$DOMAIN/$LABEL" && echo "Restarted the app so it picks up the change."
  else
    echo "The background service isn't installed. If you run the app with 'npm run start', stop it and start it again."
  fi
}

[ "$(uname)" = "Darwin" ] || { echo "This script is for macOS. On Linux, run 'npm run start' (or use a systemd user service)."; exit 1; }

case "${1:-}" in
  install)
    [ -d .next ] || { echo "No production build yet: run ./scripts/setup.sh first."; exit 1; }
    command -v claude >/dev/null || echo "Warning: 'claude' isn't on your PATH in this terminal; scoring and tailoring need it. Install Claude Code, then re-run install."
    SERVICE_PATH="$(xml_path)"
    mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
    # A login shell (-l) picks up Node and Claude Code from Homebrew or nvm, exactly as in your terminal.
    cat > "$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/zsh</string><string>-lc</string>
    <string>cd "$REPO" &amp;&amp; exec npm run start</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <!-- Your terminal's PATH at install time, so the service finds node and claude wherever they're installed. -->
    <key>PATH</key><string>$SERVICE_PATH</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>30</integer>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
</dict>
</plist>
PLIST
    launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
    launchctl bootstrap "$DOMAIN" "$PLIST"
    echo "Installed. Job Search AI now runs at http://localhost:3000 and starts at login."
    echo "Logs: $LOG"
    ;;
  uninstall)
    launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
    rm -f "$PLIST"
    echo "Removed. Your data in data/ is untouched."
    ;;
  restart)
    launchctl kickstart -k "$DOMAIN/$LABEL" && echo "Restarted."
    ;;
  status)
    if launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1; then
      echo "Service installed."
      curl -fsS -o /dev/null http://127.0.0.1:3000/api/health && echo "App is answering at http://localhost:3000" || echo "App isn't answering yet: see the logs."
    else
      echo "Service not installed."
    fi
    if [ -f "$MPLIST" ]; then
      echo "Morning run scheduled daily at $(/usr/libexec/PlistBuddy -c 'Print :StartCalendarInterval:Hour' "$MPLIST"):$(printf '%02d' "$(/usr/libexec/PlistBuddy -c 'Print :StartCalendarInterval:Minute' "$MPLIST")"). Log: $MLOG"
    else
      echo "Morning run not scheduled (run: $0 schedule)."
    fi
    ;;
  logs)
    tail -n 50 -f "$LOG"
    ;;
  schedule)
    TIME="${2:-07:30}"
    [[ "$TIME" =~ ^([01]?[0-9]|2[0-3]):([0-5][0-9])$ ]] || { echo "Time must be HH:MM, e.g. 07:30"; exit 1; }
    HOUR=$((10#${BASH_REMATCH[1]})); MINUTE=$((10#${BASH_REMATCH[2]}))
    command -v claude >/dev/null || echo "Warning: 'claude' isn't on your PATH in this terminal; the morning run can't score with Claude Code."
    SERVICE_PATH="$(xml_path)"
    mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
    # StartCalendarInterval: if the Mac is asleep at that time, launchd runs the job when it wakes.
    cat > "$MPLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$MLABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/zsh</string><string>-lc</string>
    <string>cd "$REPO" &amp;&amp; exec npm run -s cli -- morning --notify</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>$SERVICE_PATH</string>
  </dict>
  <key>StartCalendarInterval</key>
  <dict>
    <key>Hour</key><integer>$HOUR</integer>
    <key>Minute</key><integer>$MINUTE</integer>
  </dict>
  <key>StandardOutPath</key><string>$MLOG</string>
  <key>StandardErrorPath</key><string>$MLOG</string>
</dict>
</plist>
PLIST
    launchctl bootout "$DOMAIN/$MLABEL" 2>/dev/null || true
    launchctl bootstrap "$DOMAIN" "$MPLIST"
    printf 'Scheduled: the morning run happens every day at %02d:%02d (or when your Mac next wakes, if it was asleep).\n' "$HOUR" "$MINUTE"
    command -v terminal-notifier >/dev/null || echo "Tip: brew install terminal-notifier, so clicking the notification opens Today's picks."
    echo "Log: $MLOG"
    ;;
  unschedule)
    launchctl bootout "$DOMAIN/$MLABEL" 2>/dev/null || true
    rm -f "$MPLIST"
    echo "Morning run unscheduled."
    ;;
  run-now)
    launchctl kickstart "$DOMAIN/$MLABEL" && echo "Morning run started. Watch it with: $0 morning-logs"
    ;;
  morning-logs)
    tail -n 50 -f "$MLOG"
    ;;
  remote)
    case "${2:-}" in
      on)
        require_tailscale
        curl -fsS -o /dev/null "$APP_URL/api/health" || { echo "The app isn't answering at $APP_URL. Start it first (run: $0 status, or $0 logs)."; exit 1; }
        "$TS" serve --bg 3000 || { echo "'tailscale serve' failed. Make sure Tailscale is open and signed in. If it asks you to enable HTTPS, follow the link it prints (see docs/REMOTE_ACCESS.md)."; exit 1; }
        HOST="$("$TS" status --json | dns_name_from_status)" || HOST=""
        [ -n "$HOST" ] || { echo "Couldn't read this Mac's Tailscale name. Is Tailscale signed in? Check: $TS status"; exit 1; }
        env_set_remote_hosts "$ENV_FILE" "$HOST"
        echo "Saved REMOTE_HOSTS=$HOST in $ENV_FILE."
        restart_if_installed
        echo
        echo "Remote access is on: https://$HOST"
        echo "Only devices signed in to your Tailscale account can open it. Install Tailscale on your phone and sign in with the same account."
        echo "Your Mac must stay awake and logged in for the app to be reachable."
        ;;
      off)
        require_tailscale
        if ! "$TS" serve --https=443 off 2>/dev/null; then
          "$TS" serve reset || { echo "Couldn't turn off 'tailscale serve'. Nothing was changed in $ENV_FILE. Check: $TS serve status"; exit 1; }
        fi
        env_remove_remote_hosts "$ENV_FILE"
        restart_if_installed
        echo "Remote access is off. The app is reachable on this Mac only."
        ;;
      status)
        require_tailscale
        SERVE="$("$TS" serve status 2>&1 || true)"
        HOST="$("$TS" status --json 2>/dev/null | dns_name_from_status 2>/dev/null || true)"
        CONFIGURED="$(env_get_remote_hosts "$ENV_FILE")"
        if printf '%s' "$SERVE" | grep -qE '(127\.0\.0\.1|localhost):3000'; then
          echo "Tailscale serve: on"
          [ -n "$HOST" ] && echo "URL: https://$HOST"
        else
          echo "Tailscale serve: off (or pointing somewhere else). Details:"
          printf '%s\n' "$SERVE" | sed 's/^/  /'
        fi
        if [ -z "$CONFIGURED" ]; then
          echo "REMOTE_HOSTS: not set in $ENV_FILE"
        elif [ -n "$HOST" ] && [ "$CONFIGURED" = "$HOST" ]; then
          echo "REMOTE_HOSTS: $CONFIGURED (matches this Mac)"
        else
          echo "REMOTE_HOSTS: $CONFIGURED (does NOT match this Mac's name${HOST:+ $HOST}; run: $0 remote on)"
        fi
        ;;
      *)
        echo "Usage: $0 remote on | off | status"; exit 1 ;;
    esac
    ;;
  *)
    echo "Usage: $0 install | uninstall | status | restart | logs | schedule [HH:MM] | unschedule | run-now | morning-logs | remote on|off|status"; exit 1 ;;
esac
