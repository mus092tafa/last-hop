#!/usr/bin/env bash
# Installs Last Hop and everything it needs (git, Node.js, Docker), on Linux and macOS:
#   curl -fsSL https://raw.githubusercontent.com/mus092tafa/last-hop/main/install.sh | bash
# Run it again to update. Settings: NETGAME_DIR (default ~/.netgame), NETGAME_REPO, NETGAME_SKIP_DOCKER=1.
set -euo pipefail

REPO="${NETGAME_REPO:-https://github.com/mus092tafa/last-hop.git}"
DIR="${NETGAME_DIR:-$HOME/.netgame}"
ME="$(id -un)"

say()  { printf '\033[36m›\033[0m %s\n' "$*"; }
ok()   { printf '\033[32m✔\033[0m %s\n' "$*"; }
warn() { printf '\033[33m!\033[0m %s\n' "$*"; }
die()  { printf '\033[31m✖\033[0m %s\n' "$*" >&2; exit 1; }
have() { command -v "$1" >/dev/null 2>&1; }
root() { if [ "$(id -u)" = 0 ]; then "$@"; elif have sudo; then sudo "$@"; else die "This needs administrator rights, and sudo is not installed: $*"; fi; }
node_ok() { have node && have npm && [ "$(node -p 'process.versions.node.split(".")[0]')" -ge 20 ]; }

install_macos() {
  if ! have brew; then
    [ -x /opt/homebrew/bin/brew ] && eval "$(/opt/homebrew/bin/brew shellenv)"
    [ -x /usr/local/bin/brew ] && eval "$(/usr/local/bin/brew shellenv)"
  fi
  if ! have brew; then
    say "Installing Homebrew (it asks for your password)…"
    /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)" </dev/tty
    [ -x /opt/homebrew/bin/brew ] && eval "$(/opt/homebrew/bin/brew shellenv)" || eval "$(/usr/local/bin/brew shellenv)"
  fi
  have git || brew install git
  node_ok || brew install node
  if [ -z "${NETGAME_SKIP_DOCKER:-}" ] && ! have docker && [ ! -d /Applications/Docker.app ]; then
    say "Installing Docker Desktop…"
    brew install --cask docker
  fi
}

install_linux() {
  local want=()
  if have pacman; then
    have git || want+=(git)
    node_ok || want+=(nodejs npm)
    if [ -z "${NETGAME_SKIP_DOCKER:-}" ]; then
      have docker || want+=(docker)
      docker compose version >/dev/null 2>&1 || want+=(docker-compose)
      have docker && ! docker buildx version >/dev/null 2>&1 && want+=(docker-buildx)
      have docker || want+=(docker-buildx)
    fi
    if [ ${#want[@]} -gt 0 ]; then
      say "Installing: ${want[*]}"
      root pacman -S --needed --noconfirm "${want[@]}" || die "pacman failed. If it reports missing packages, update the system first (sudo pacman -Syu) and run this again."
    fi
    return
  fi
  if have apt-get; then
    have git && have curl || { say "Installing git and curl…"; root apt-get update -qq; root apt-get install -y -qq git curl ca-certificates; }
    if ! node_ok; then
      say "Installing Node.js…"
      curl -fsSL https://deb.nodesource.com/setup_lts.x -o /tmp/netgame-node.sh
      root bash /tmp/netgame-node.sh >/dev/null
      rm -f /tmp/netgame-node.sh
      root apt-get install -y -qq nodejs
    fi
  elif have dnf; then
    have git || root dnf install -y -q git
    node_ok || { say "Installing Node.js…"; root dnf install -y -q nodejs npm; }
  else
    have git && node_ok || die "I don't know this Linux's package manager. Install git, Node.js 20+ and Docker yourself, then run this again."
  fi
  if [ -z "${NETGAME_SKIP_DOCKER:-}" ] && ! have docker; then
    say "Installing Docker with its official script…"
    curl -fsSL https://get.docker.com -o /tmp/netgame-docker.sh
    root sh /tmp/netgame-docker.sh >/dev/null
    rm -f /tmp/netgame-docker.sh
  fi
}

setup_docker_linux() {
  [ -z "${NETGAME_SKIP_DOCKER:-}" ] && have docker || return 0
  # Docker already usable (also Docker Desktop, or rootless)? Then leave the system alone.
  docker info >/dev/null 2>&1 && return 0
  if have systemctl && [ -d /run/systemd/system ]; then
    say "Turning on the Docker service…"
    root systemctl enable --now docker || warn "Couldn't start the Docker service."
  fi
  if [ "$(id -u)" != 0 ] && ! id -nG "$ME" | tr ' ' '\n' | grep -qx docker; then
    say "Allowing $ME to use Docker (group \"docker\", which gives as much power as root)…"
    root usermod -aG docker "$ME"
  fi
}

case "$(uname -s)" in
  Darwin) install_macos ;;
  Linux) install_linux; setup_docker_linux ;;
  *) die "On Windows, use install.ps1 (see the README)." ;;
esac
node_ok || die "Node.js 20 or newer is needed, but this system has: $(node -v 2>/dev/null || echo none). Install a newer one and run this again."

if [ -d "$DIR/.git" ]; then
  say "Updating the game in $DIR…"
  git -C "$DIR" checkout --quiet -- package-lock.json # npm edits this file by itself
  git -C "$DIR" pull --ff-only --quiet || die "Couldn't update $DIR (are there local changes?)."
elif [ -e "$DIR" ] && [ -n "$(ls -A "$DIR" 2>/dev/null)" ]; then
  die "$DIR already exists and isn't the game. Choose another folder with NETGAME_DIR=…"
else
  say "Downloading the game to $DIR…"
  git clone --quiet --depth 1 "$REPO" "$DIR"
fi

NETGAME_INSTALLER=1 node "$DIR/bin/netgame.mjs" install

# Make the command available in new terminals.
if ! printf '%s' ":$PATH:" | grep -q ":$HOME/.local/bin:"; then
  case "$(basename "${SHELL:-bash}")" in zsh) rc="$HOME/.zshrc" ;; *) rc="$HOME/.bashrc" ;; esac
  line='export PATH="$HOME/.local/bin:$PATH"'
  grep -qxF "$line" "$rc" 2>/dev/null || printf '\n# Last Hop\n%s\n' "$line" >> "$rc"
  ok "Installed. Open a new terminal and run: lasthop start"
else
  ok "Installed. Run: lasthop start"
fi
