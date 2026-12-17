#!/usr/bin/env sh
# Start Golaam: the golaam command, and golaam-next, its second name (macOS/Linux; run-golaam-next.ps1 is the same for Windows).
#
# From the old Golaam's run-golaam-web.sh. golaam-next keeps its keys and
# settings in its own home (~/.golaam-next, Settings > Keys), so there is no
# .env to load here: this starts the web server on Bun, and the web
# server starts OpenCode itself. It prints the address to open, with
# the access token every request needs. Ctrl+C stops it.
#
#   PORT                 the port (default 3747; the old Golaam uses 3737)
#   GOLAAM_WEB_TOKEN     a fixed token instead of a new one each start
set -eu

# Resolve symlinks, so the installer's link in ~/.local/bin finds this checkout.
self="$0"
while [ -L "$self" ]; do
  target="$(readlink "$self")"
  case "$target" in
    /*) self="$target" ;;
    *) self="$(dirname "$self")/$target" ;;
  esac
done
golaam_dir="$(cd "$(dirname "$self")" && pwd)"

# On PATH, else where the installer puts it (~/.bun/bin): a terminal opened before the install, or an app
# started from a Mac's Dock, does not have the new PATH (step 9).
if ! command -v bun >/dev/null 2>&1; then
  if [ -x "$HOME/.bun/bin/bun" ]; then PATH="$HOME/.bun/bin:$PATH"; export PATH
  else
    echo "Golaam needs Bun, the program it runs on. Run its installer again (sh $golaam_dir/install.sh): it sets Bun up." >&2
    exit 1
  fi
fi
# The server runs on bun, never on a node found first on PATH: an older node
# (20, or 22 before 22.18) cannot load the .ts files it imports (break-it C1).

echo "Golaam: starting on http://localhost:${PORT:-3747} (Ctrl+C to stop)."
cd "$golaam_dir/.."
exec bun "$golaam_dir/web-ui/server.js" "$@"
