#!/usr/bin/env bash
# One-line installer for Solomon (Multi-Agent Stage plugin for Claude Desktop, Google Antigravity & OpenAI Codex)
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/Shaun-le/Solomon/main/scripts/install.sh | bash
#   curl -fsSL https://raw.githubusercontent.com/Shaun-le/Solomon/main/scripts/install.sh | bash -s -- --target all
#   curl -fsSL https://raw.githubusercontent.com/Shaun-le/Solomon/main/scripts/install.sh | bash -s -- --target antigravity
#   curl -fsSL https://raw.githubusercontent.com/Shaun-le/Solomon/main/scripts/install.sh | bash -s -- --target codex

set -euo pipefail

REPO_URL="${SOLOMON_REPO_URL:-https://github.com/Shaun-le/Solomon.git}"
INSTALL_DIR="${SOLOMON_INSTALL_DIR:-$HOME/.solomon-plugin}"
TARGET="${SOLOMON_TARGET:-auto}"

while [ $# -gt 0 ]; do
  case "$1" in
    --target|-t)
      TARGET="${2:-auto}"
      shift 2
      ;;
    --target=*)
      TARGET="${1#*=}"
      shift
      ;;
    claude|antigravity|codex|all|auto)
      TARGET="$1"
      shift
      ;;
    *)
      shift
      ;;
  esac
done

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js >= 20 is required. Install from https://nodejs.org" >&2
  exit 1
fi

if ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 20 ? 0 : 1)'; then
  echo "Error: Node.js >= 20 is required (found $(node -v)). Install from https://nodejs.org" >&2
  exit 1
fi

if ! command -v git >/dev/null 2>&1; then
  echo "Error: git is required." >&2
  exit 1
fi

if [ -d "$INSTALL_DIR/.git" ]; then
  echo "Updating Solomon in $INSTALL_DIR..."
  if ! git -C "$INSTALL_DIR" pull --ff-only; then
    if [ -z "$(git -C "$INSTALL_DIR" status --porcelain)" ]; then
      UPSTREAM="$(git -C "$INSTALL_DIR" rev-parse --abbrev-ref --symbolic-full-name '@{u}' 2>/dev/null || echo 'origin/main')"
      echo "Realigning clean checkout in $INSTALL_DIR to $UPSTREAM..."
      git -C "$INSTALL_DIR" fetch --quiet
      git -C "$INSTALL_DIR" reset --hard "$UPSTREAM"
    else
      echo "Error: $INSTALL_DIR has local changes and diverged from origin. Commit/stash or remove $INSTALL_DIR and re-run." >&2
      exit 1
    fi
  fi
else
  echo "Cloning Solomon into $INSTALL_DIR..."
  rm -rf "$INSTALL_DIR"
  git clone --single-branch "$REPO_URL" "$INSTALL_DIR"
fi

# On Windows (Git Bash / MSYS2 / Cygwin), convert POSIX paths to mixed Windows paths
# so native node.exe resolves them reliably even when MSYS_NO_PATHCONV=1 is set.
NODE_INSTALL_DIR="$INSTALL_DIR"
case "$(uname -s 2>/dev/null || true)" in
  MINGW*|MSYS*|CYGWIN*)
    if command -v cygpath >/dev/null 2>&1; then
      NODE_INSTALL_DIR="$(cygpath -m "$INSTALL_DIR")"
    fi
    ;;
esac

node "$NODE_INSTALL_DIR/scripts/build.mjs"
node "$NODE_INSTALL_DIR/scripts/pack-mcpb.mjs"

DO_CLAUDE=0
DO_ANTIGRAVITY=0
DO_CODEX=0

if [ "$TARGET" = "all" ]; then
  DO_CLAUDE=1
  DO_ANTIGRAVITY=1
  DO_CODEX=1
elif [ "$TARGET" = "auto" ]; then
  if [ -d "$HOME/Library/Application Support/Claude" ] \
    || [ -d "$HOME/.config/Claude" ] \
    || [ -d "$HOME/.claude" ] \
    || [ -d "$HOME/AppData/Roaming/Claude" ] \
    || { [ -n "${APPDATA:-}" ] && [ -d "$APPDATA/Claude" ]; }; then
    DO_CLAUDE=1
  fi
  if [ -d "$HOME/.gemini" ]; then
    DO_ANTIGRAVITY=1
  fi
  if [ -d "$HOME/.codex" ] || command -v codex >/dev/null 2>&1; then
    DO_CODEX=1
  fi
  if [ "$DO_CLAUDE" -eq 0 ] && [ "$DO_ANTIGRAVITY" -eq 0 ] && [ "$DO_CODEX" -eq 0 ]; then
    DO_CLAUDE=1
  fi
else
  IFS=',' read -ra PARTS <<< "$TARGET"
  for part in "${PARTS[@]}"; do
    case "$part" in
      claude) DO_CLAUDE=1 ;;
      antigravity|agy) DO_ANTIGRAVITY=1 ;;
      codex) DO_CODEX=1 ;;
      all) DO_CLAUDE=1; DO_ANTIGRAVITY=1; DO_CODEX=1 ;;
      *)
        echo "Warning: unknown target '$part' (valid: auto, all, claude, antigravity, codex)" >&2
        ;;
    esac
  done
fi

INSTALLED=()

if [ "$DO_CLAUDE" -eq 1 ]; then
  node "$NODE_INSTALL_DIR/scripts/install-claude.mjs"
  INSTALLED+=("Claude Desktop / Claude Code")
fi

if [ "$DO_ANTIGRAVITY" -eq 1 ]; then
  node "$NODE_INSTALL_DIR/scripts/install-antigravity.mjs"
  INSTALLED+=("Google Antigravity (~/.gemini/config/plugins/solomon)")
fi

if [ "$DO_CODEX" -eq 1 ]; then
  node "$NODE_INSTALL_DIR/scripts/install-codex.mjs"
  INSTALLED+=("OpenAI Codex (~/.codex/config.toml)")
fi

echo ""
echo "Solomon installed successfully!"
for item in "${INSTALLED[@]}"; do
  echo "- Installed for: $item"
done
echo "- Auto-sync enabled: restarting your host pulls new commits from GitHub automatically."
echo "- Personal data & memory stay strictly private, local, and isolated per host:"
echo "    Claude: ~/.solomon/claude/ | Antigravity: ~/.solomon/antigravity/ | Codex: ~/.solomon/codex/"
echo "- Default activation: manual only via /solomon or @solomon (or \$solomon in Codex)."
echo "- MCPB bundle also built at: $INSTALL_DIR/dist/solomon.mcpb"
if [ "$DO_CODEX" -eq 1 ]; then
  echo "- Codex CLI live web stage: run 'node $INSTALL_DIR/server/index.mjs stage --host codex' (or 'npx solomon stage --host codex')."
fi
