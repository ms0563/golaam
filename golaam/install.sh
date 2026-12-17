#!/usr/bin/env sh
# Golaam's installer for macOS and Linux.
#
#   sh golaam/install.sh                 install (from the checkout's folder)
#   sh golaam/install.sh --uninstall     remove everything it added
#   sh golaam/install.sh --skip-packages the command only
#
# Every command it prints is a full path, so it works from any folder.
#
# From the old Golaam's install.sh. Installs the packages this checkout needs
# and links `golaam` (and `golaam-next`, its second name) into ~/.local/bin.
# Never touches another program's files: a golaam it did not make (the old
# Golaam's makes one) stays, and golaam-next is the command then (board "The
# command becomes golaam", 2026-12-11).
#
# When ~/.local/bin is not on PATH (a Mac's default), it is put there for new
# terminals, as install.ps1 does on Windows: one line marked "# golaam-next" in
# the shell's own startup file (zsh ~/.zshrc; bash ~/.bash_profile on a Mac,
# ~/.bashrc elsewhere; other shells ~/.profile; fish is told its own way).
# --uninstall takes that line out again.
#
# Step 9, as install.ps1: with no Bun, the official release is fetched into
# ~/.bun/bin and used only when its SHA-256 matches the release's own
# SHASUMS256.txt (never a script from the web); its folder goes on PATH for new
# terminals in the same startup file, on a line of its own ("# bun, set up by
# Golaam"), which --uninstall leaves: Bun is a program of its own. The app is
# installed too: on a Mac "Golaam" in ~/Applications (Electron's app, named and
# marked Golaam's, its icon, signed for this computer); on Linux a menu entry.
# It ends with Golaam's setup checks, the same list as /setup-golaam.
#
# For tests only: GOLAAM_NEXT_INSTALL_BIN (instead of ~/.local/bin),
# GOLAAM_NEXT_INSTALL_PROFILE (the startup file), GOLAAM_NEXT_INSTALL_BUN
# (where Bun goes; only that folder counts as Bun found), GOLAAM_NEXT_BUN_DOWNLOAD
# (where the release is fetched from), GOLAAM_NEXT_INSTALL_APPS (instead of
# ~/Applications), GOLAAM_NEXT_INSTALL_DESKTOP (instead of
# ~/.local/share/applications) and GOLAAM_NEXT_INSTALL_ELECTRON (Electron's
# package folder: its path.txt and dist).
set -eu

golaam_dir="$(cd "$(dirname "$0")" && pwd)"
repo_dir="$(dirname "$golaam_dir")"
bin_dir="${GOLAAM_NEXT_INSTALL_BIN:-$HOME/.local/bin}"
link="$bin_dir/golaam-next"
main_link="$bin_dir/golaam"
launcher="$golaam_dir/run-golaam-next.sh"

# Bun: the version Golaam is built and tested on (install.ps1 names the same one); where Bun installs itself.
bun_version="1.4.4"
bun_home="${GOLAAM_NEXT_INSTALL_BUN:-$HOME/.bun}"
bun_bin="$bun_home/bin/bun"

# The app (step 9): Electron's program, fetched by the installer; "Golaam" made from it.
electron_pkg="${GOLAAM_NEXT_INSTALL_ELECTRON:-$golaam_dir/app/node_modules/electron}"
electron_dist="$electron_pkg/dist"
app_main="$golaam_dir/app/main.cjs"
apps_dir="${GOLAAM_NEXT_INSTALL_APPS:-$HOME/Applications}"
mac_app="$apps_dir/Golaam.app"
mac_marker="$mac_app/Contents/Resources/golaam-next"
desktop_dir="${GOLAAM_NEXT_INSTALL_DESKTOP:-$HOME/.local/share/applications}"
desktop="$desktop_dir/golaam-next.desktop"

mark="# golaam-next"
bun_mark="# bun, set up by Golaam"

# The startup file a new terminal of this user's shell reads; empty for fish (its own way).
profile_for() {
  if [ -n "${GOLAAM_NEXT_INSTALL_PROFILE:-}" ]; then echo "$GOLAAM_NEXT_INSTALL_PROFILE"; return; fi
  case "$(basename "${SHELL:-sh}")" in
    zsh) echo "$HOME/.zshrc" ;;
    bash) if [ "$(uname -s)" = Darwin ]; then echo "$HOME/.bash_profile"; else echo "$HOME/.bashrc"; fi ;;
    fish) echo "" ;;
    *) echo "$HOME/.profile" ;;
  esac
}

# Takes the marked PATH line out of one file, leaving everything else as it was.
unprofile() {
  f="$1"
  [ -f "$f" ] || return 0
  grep -q "^export PATH=.* $mark\$" "$f" 2>/dev/null || return 0
  tmp="$f.golaam-next-tmp"
  grep -v "^export PATH=.* $mark\$" "$f" > "$tmp" || true
  cat "$tmp" > "$f"
  rm -f "$tmp"
  echo "removed   the PATH line from $f"
}

# Adds `dir` to PATH for new terminals: one line with `tag` in the startup file, once. Says what it did.
add_to_path() {
  dir="$1"; tag="$2"
  case ":${PATH}:" in *":$dir:"*) return 0 ;; esac
  profile="$(profile_for)"
  if [ -z "$profile" ]; then
    echo "Add $dir to your PATH:    fish_add_path $dir"
  elif ! grep -q "^export PATH=\"$dir:.* $tag\$" "$profile" 2>/dev/null; then
    # On a line of its own, also after a last line with no newline.
    if [ -s "$profile" ] && [ -n "$(tail -c 1 "$profile")" ]; then echo >> "$profile"; fi
    echo "export PATH=\"$dir:\$PATH\" $tag" >> "$profile"
    echo "PATH      $dir, for new terminals ($profile)"
  fi
  return 1
}

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | awk '{print $1}'; else shasum -a 256 "$1" | awk '{print $1}'; fi
}

# Bun found: the one this installer put in place, else the first on PATH (not in tests: GOLAAM_NEXT_INSTALL_BUN).
find_bun() {
  if [ -x "$bun_bin" ]; then echo "$bun_bin"; return 0; fi
  [ -n "${GOLAAM_NEXT_INSTALL_BUN:-}" ] && return 0
  command -v bun 2>/dev/null || true
}

# The release's build for this computer, as Bun's own installer picks it (an Apple chip under Rosetta takes
# its own; an Intel Mac or Linux without AVX2 the "baseline" build); empty where Bun is not made.
bun_target() {
  arch="$(uname -m)"
  case "$(uname -s)" in
    Darwin)
      if [ "$arch" = x86_64 ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || echo 0)" = 1 ]; then arch=arm64; fi
      case "$arch" in
        arm64) echo bun-darwin-aarch64 ;;
        *) if sysctl -a 2>/dev/null | grep -q 'machdep.cpu.*AVX2'; then echo bun-darwin-x64; else echo bun-darwin-x64-baseline; fi ;;
      esac ;;
    Linux)
      case "$arch" in
        aarch64|arm64) echo bun-linux-aarch64 ;;
        *) if grep -q avx2 /proc/cpuinfo 2>/dev/null; then echo bun-linux-x64; else echo bun-linux-x64-baseline; fi ;;
      esac ;;
  esac
}

# True when this Bun names a version older than Golaam's (launch night, 2026-12-15: Bun 1.3.14 from bun.sh
# stopped at "Unknown lockfile version"). A newer one, or one that names no version, is used as it is.
bun_older() {
  said="$("$1" --version 2>/dev/null | head -n 1)"
  case "$said" in [0-9]*.[0-9]*.[0-9]*) ;; *) return 1 ;; esac
  awk -v a="$said" -v b="$bun_version" 'BEGIN { split(a, x, /[.-]/); split(b, y, /[.-]/); for (i = 1; i <= 3; i++) { if (x[i] + 0 < y[i] + 0) exit 0; if (x[i] + 0 > y[i] + 0) exit 1 } exit 1 }'
}

install_bun() {
  why="${1:-not found}"
  target="$(bun_target)"
  if [ -z "$target" ]; then
    echo "Bun, the program Golaam runs on, is not made for this system ($(uname -s) $(uname -m)). Install it from bun.sh, then run this again." >&2
    exit 1
  fi
  base="${GOLAAM_NEXT_BUN_DOWNLOAD:-https://github.com/oven-sh/bun/releases/download/bun-v$bun_version}"
  work="$(mktemp -d "${TMPDIR:-/tmp}/golaam-bun.XXXXXX")"
  echo "Bun       $why: fetching Bun $bun_version ($target) from $base"
  if ! curl -fsSL "$base/$target.zip" -o "$work/$target.zip" || ! curl -fsSL "$base/SHASUMS256.txt" -o "$work/SHASUMS256.txt"; then
    rm -rf "$work"
    echo "Bun could not be downloaded from $base. Check the connection and run this again, or install Bun from bun.sh." >&2
    exit 1
  fi
  want="$(awk -v f="$target.zip" '$2 == f || $2 == "*" f { print $1; exit }' "$work/SHASUMS256.txt")"
  got="$(sha256_of "$work/$target.zip")"
  if [ -z "$want" ] || [ "$want" != "$got" ]; then
    rm -rf "$work"
    echo "The Bun download did not match its checksum (expected ${want:-none listed}, got $got), so it was not used. Try again; if it happens again, install Bun from bun.sh." >&2
    exit 1
  fi
  if ! unzip -q -o "$work/$target.zip" -d "$work"; then
    rm -rf "$work"
    echo "Bun's download could not be unpacked (is unzip installed?). Install Bun from bun.sh, then run this again." >&2
    exit 1
  fi
  mkdir -p "$bun_home/bin"
  cp "$work/$target/bun" "$bun_bin"
  chmod +x "$bun_bin"
  rm -rf "$work"
  add_to_path "$bun_home/bin" "$bun_mark" || true
  echo "Bun       installed in $bun_home/bin (checksum checked)"
}

# The program Electron fetched (path.txt names it in dist), or empty.
electron_program() {
  [ -f "$electron_pkg/path.txt" ] || return 0
  p="$electron_dist/$(cat "$electron_pkg/path.txt")"
  [ -e "$p" ] && echo "$p"
  return 0
}

# A Mac: "Golaam" in ~/Applications. Electron's own app, copied, starting this checkout's main.cjs, named Golaam,
# with Golaam's icon, and signed for this computer (ad hoc: the renamed app's old signature no longer matches).
# Only an app this installer made (its marker) is ever replaced or removed.
make_mac_app() {
  if [ -e "$mac_app" ] && [ ! -f "$mac_marker" ]; then
    echo "app       $mac_app is there already and was not made by this installer: left as it is"
    return 0
  fi
  rm -rf "$mac_app"
  mkdir -p "$apps_dir"
  ditto "$electron_dist/Electron.app" "$mac_app" 2>/dev/null || cp -R "$electron_dist/Electron.app" "$mac_app"
  res="$mac_app/Contents/Resources"
  mkdir -p "$res/app"
  printf '{ "name": "golaam", "productName": "Golaam", "main": "index.js" }\n' > "$res/app/package.json"
  # The app is this checkout's: index.js starts its main.cjs where it is.
  printf 'require(%s);\n' "\"$(printf '%s' "$app_main" | sed 's/\\/\\\\/g; s/"/\\"/g')\"" > "$res/app/index.js"
  printf '%s\n' "$golaam_dir" > "$mac_marker"
  plutil -replace CFBundleName -string Golaam "$mac_app/Contents/Info.plist"
  plutil -replace CFBundleDisplayName -string Golaam "$mac_app/Contents/Info.plist"
  # Golaam's icon in place of Electron's (the file Info.plist names), made from the orb at every size a Mac asks.
  icon_png="$golaam_dir/web-ui/public/golaam-512.png"
  set_dir="$(mktemp -d "${TMPDIR:-/tmp}/golaam-icon.XXXXXX")/golaam.iconset"
  mkdir -p "$set_dir"
  for size in 16 32 128 256 512; do
    sips -z "$size" "$size" "$icon_png" --out "$set_dir/icon_${size}x${size}.png" >/dev/null 2>&1 || true
    double=$((size * 2))
    [ "$double" -le 512 ] && { sips -z "$double" "$double" "$icon_png" --out "$set_dir/icon_${size}x${size}@2x.png" >/dev/null 2>&1 || true; }
  done
  icon_file="$(plutil -extract CFBundleIconFile raw "$mac_app/Contents/Info.plist" 2>/dev/null || echo electron.icns)"
  case "$icon_file" in *.icns) ;; *) icon_file="$icon_file.icns" ;; esac
  iconutil -c icns "$set_dir" -o "$res/$icon_file" 2>/dev/null || echo "app       kept Electron's icon (the orb could not be converted)"
  rm -rf "$(dirname "$set_dir")"
  if codesign --force --deep --sign - "$mac_app" >/dev/null 2>&1; then :; else echo "app       could not be signed for this computer: macOS may refuse to open it"; fi
  echo "app       $mac_app (open Golaam from Applications, Launchpad or Spotlight)"
}

# Linux: a menu entry starting the app.
make_desktop_entry() {
  program="$1"
  mkdir -p "$desktop_dir"
  cat > "$desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Golaam
Comment=Your own AI helper, on your own computer
Exec="$program" "$app_main"
Icon=$golaam_dir/web-ui/public/golaam-512.png
Terminal=false
Categories=Utility;
X-Golaam-Next=$golaam_dir
EOF
  echo "app       $desktop (Golaam in your applications menu)"
  # Electron keeps each page it shows in a sandbox; on Linux its helper must belong to the system (root) to
  # do that (a fresh Ubuntu 24.04: "The SUID sandbox helper binary was found, but is not configured
  # correctly", and the app did not open). Never turned off: Golaam's browser shows real websites. One
  # admin step, said in full, as an app installed from a package would do it.
  helper="$electron_dist/chrome-sandbox"
  if [ -f "$helper" ] && ! { [ "$(stat -c %u "$helper" 2>/dev/null)" = 0 ] && [ -u "$helper" ]; }; then
    echo "app       one step needs your admin password, once: the app's safety sandbox must belong to the system."
    echo "          Run:  sudo chown root:root \"$helper\" && sudo chmod 4755 \"$helper\""
  fi
}

# A golaam is ours when it is a link to a Golaam checkout's launcher (this one's or another clone's); the old
# Golaam's links its own golaam.sh, and any other program's is something else: those are never touched.
our_main_link() {
  if [ -L "$main_link" ]; then
    case "$(readlink "$main_link")" in */golaam/run-golaam-next.sh) return 0 ;; esac
    return 1
  fi
  # Where ln -s copies instead (Git's sh on Windows): a copy of this launcher, byte for byte.
  [ -f "$main_link" ] && cmp -s "$main_link" "$launcher"
}

uninstall=0
skip_packages=0
for arg in "$@"; do
  case "$arg" in
    --uninstall) uninstall=1 ;;
    --skip-packages) skip_packages=1 ;;
    *) echo "unknown option: $arg" >&2; exit 2 ;;
  esac
done

if [ "$uninstall" = 1 ]; then
  if [ -L "$link" ] || [ -e "$link" ]; then rm -f "$link"; echo "removed $link"; fi
  # Only a golaam this installer made: another program's stays.
  if our_main_link; then rm -f "$main_link"; echo "removed $main_link"; fi
  for f in "${GOLAAM_NEXT_INSTALL_PROFILE:-}" "$HOME/.zshrc" "$HOME/.bashrc" "$HOME/.bash_profile" "$HOME/.profile"; do
    [ -n "$f" ] && unprofile "$f"
  done
  # Only what this installer made: Golaam.app with its marker, the menu entry with its own key.
  if [ -f "$mac_marker" ]; then rm -rf "$mac_app"; echo "removed $mac_app"; fi
  if [ -f "$desktop" ] && grep -q '^X-Golaam-Next=' "$desktop"; then rm -f "$desktop"; echo "removed $desktop"; fi
  echo ""
  echo "Uninstalled. This checkout, Golaam's home (~/.golaam-next) and Bun are untouched."
  exit 0
fi

[ -f "$launcher" ] || { echo "run-golaam-next.sh not found next to install.sh (looked in $golaam_dir)" >&2; exit 1; }

# 1. Bun: OpenCode runs on it. Found, or fetched (step 9).
bun="$(find_bun)"
if [ -z "$bun" ]; then install_bun; bun="$bun_bin"
elif bun_older "$bun"; then install_bun "Bun $("$bun" --version 2>/dev/null | head -n 1) is older than Golaam needs ($bun_version)"; bun="$bun_bin"
else echo "Bun       $bun"; fi
# This run uses that Bun, wherever it is.
PATH="$(dirname "$bun"):$PATH"
export PATH

if [ "$skip_packages" = 0 ]; then
  echo "packages  OpenCode ($repo_dir)"
  (cd "$repo_dir" && bun install --frozen-lockfile --ignore-scripts)
  echo "packages  Golaam's own ($golaam_dir/src)"
  (cd "$golaam_dir/src" && bun install --frozen-lockfile)
  # Golaam's plugins and engines: without them it does not start (the fresh-install test, 2026-10-29).
  echo "packages  Golaam's plugins ($golaam_dir/plugins)"
  (cd "$golaam_dir/plugins" && bun install --frozen-lockfile)
  echo "packages  Golaam's engines ($golaam_dir/engines)"
  (cd "$golaam_dir/engines" && bun install --frozen-lockfile)
  echo "packages  Claude on the plan ($golaam_dir/providers/claude-plan)"
  (cd "$golaam_dir/providers/claude-plan" && bun install --frozen-lockfile)
  echo "packages  Local models (Ollama) ($golaam_dir/providers/ollama)"
  (cd "$golaam_dir/providers/ollama" && bun install --frozen-lockfile)
  # The app (step 9): its packages, then Electron's program (about 110 MB once; Electron 42 fetches it on
  # first start otherwise). Optional: when it cannot be fetched, Golaam is still there in a browser.
  echo "packages  The Golaam app ($golaam_dir/app)"
  { (cd "$golaam_dir/app" && bun install --frozen-lockfile) && (cd "$golaam_dir/app" && bun node_modules/electron/install.js); } || echo "app       could not be fetched now: Golaam opens in a browser instead. Run this installer again to try once more."
fi

chmod +x "$launcher"
mkdir -p "$bin_dir"
ln -sf "$launcher" "$link"
# golaam too, when it is free or already ours (decision 1 of the board).
if { [ ! -e "$main_link" ] && [ ! -L "$main_link" ]; } || our_main_link; then
  ln -sf "$launcher" "$main_link"
  cmd=golaam; cmd_path="$main_link"
  echo "command   $main_link (and golaam-next)"
else
  cmd=golaam-next; cmd_path="$link"
  echo "command   $link"
  echo "          golaam is already another program's ($main_link), so Golaam's command here is golaam-next."
fi

on_path=1
add_to_path "$bin_dir" "$mark" || on_path=0

# 2. The app among the computer's applications, when its program is there.
program="$(electron_program)"
if [ -n "$program" ]; then
  case "$(uname -s)" in
    Darwin) make_mac_app ;;
    Linux) make_desktop_entry "$program" ;;
    *) echo "app       on this system, Golaam's own installer is install.cmd" ;;
  esac
else
  echo "app       not installed: Golaam opens in a browser ($cmd, then the address it prints)"
fi

# 3. What is ready and what is missing: the same checks as /setup-golaam, in words. After a real install only.
if [ "$skip_packages" = 0 ]; then
  echo ""
  bun "$golaam_dir/web-ui/list-setup.mjs" --no-update --text || true
fi

echo ""
if [ -n "$program" ] && [ "$(uname -s)" = Darwin ]; then echo "Golaam is among your applications: open it from Applications, Launchpad or Spotlight."
elif [ -n "$program" ] && [ "$(uname -s)" = Linux ]; then echo "Golaam is in your applications menu."; fi
echo "Done. Open a new terminal and run:   $cmd"
[ "$on_path" = 1 ] || echo "(In this terminal, until then:  $cmd_path)"
echo "It prints an address: open it in your browser."
echo "Undo anytime with:  sh \"$golaam_dir/install.sh\" --uninstall"
