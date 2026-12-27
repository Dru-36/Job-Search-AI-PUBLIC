#!/usr/bin/env bash
# One-time setup for Job Search AI on macOS or Linux. Safe to re-run.
set -euo pipefail
cd "$(dirname "$0")/.."

ok()   { printf '  \033[32m✓\033[0m %s\n' "$1"; }
warn() { printf '  \033[33m!\033[0m %s\n' "$1"; }
fail() { printf '  \033[31m✗\033[0m %s\n' "$1"; exit 1; }

echo "Checking prerequisites"
command -v node >/dev/null || fail "Node.js not found. Install Node 22.5 or newer (https://nodejs.org or: brew install node)."
node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=5)?0:1)' \
  || fail "Node $(node -v) is too old: this app needs 22.5+ for its built-in SQLite."
ok "Node $(node -v)"
if command -v claude >/dev/null; then ok "Claude Code $(claude --version 2>/dev/null | head -1)"; else warn "Claude Code not found: install it and run 'claude' once to log in with your Pro account (needed for scoring and tailoring)."; fi
if command -v ollama >/dev/null; then ok "Ollama found (Scenario C available)"; else warn "Ollama not found: optional, only for Scenario C (local scoring)."; fi

echo "Installing dependencies"
npm ci --no-audit --no-fund
ok "npm packages"
if [ -n "${CHROMIUM_PATH:-}" ]; then ok "Using CHROMIUM_PATH=$CHROMIUM_PATH for PDFs"; else npx playwright install chromium >/dev/null && ok "Chromium for PDF rendering"; fi

echo "Creating your personal files (git-ignored)"
[ -f profile/profile.json ] && ok "profile/profile.json already exists" || { cp profile/profile.example.json profile/profile.json; warn "Created profile/profile.json from the example: fill in your real roles and achievements."; }
[ -f config/companies.json ] && ok "config/companies.json already exists" || { cp config/companies.example.json config/companies.json; warn "Created config/companies.json from the example: replace it with your watch list."; }
mkdir -p data

echo "Building"
npm run build >/dev/null
ok "Production build"

echo "Engine check"
npm run -s cli -- health 2>/dev/null || true

cat <<'MSG'

Setup complete. Next:
  • Start now:              npm run start      (then open http://localhost:3000)
  • Or keep it always on:   ./scripts/service-macos.sh install
  • Check for jobs daily:   ./scripts/service-macos.sh schedule 07:30   (then see http://127.0.0.1:3000/today)
  • Load the extension:     chrome://extensions → Developer mode → Load unpacked → extension/
MSG
