#!/usr/bin/env bash
# One-line installer for Solomon (Multi-Agent Stage plugin for Claude Desktop)
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/Shaun-le/Solomon/main/scripts/install.sh | bash

set -euo pipefail

REPO_URL="${SOLOMON_REPO_URL:-https://github.com/Shaun-le/Solomon.git}"
INSTALL_DIR="${SOLOMON_INSTALL_DIR:-$HOME/.solomon-plugin}"

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js >= 20 is required. Install from https://nodejs.org" >&2
  exit 1
fi

if ! command -v git >/dev/null 2>&1; then
  echo "Error: git is required." >&2
  exit 1
fi

if [ -d "$INSTALL_DIR/.git" ]; then
  echo "Updating Solomon in $INSTALL_DIR..."
  git -C "$INSTALL_DIR" pull --ff-only
else
  echo "Cloning Solomon into $INSTALL_DIR..."
  rm -rf "$INSTALL_DIR"
  git clone --single-branch "$REPO_URL" "$INSTALL_DIR"
fi

node "$INSTALL_DIR/scripts/build.mjs"
node "$INSTALL_DIR/scripts/pack-mcpb.mjs"
node "$INSTALL_DIR/scripts/install-claude.mjs"

echo ""
echo "Solomon installed successfully!"
echo "- Auto-sync enabled: restarting Claude pulls new commits from GitHub automatically."
echo "- Personal data & memory stay strictly private & local in: ~/.solomon/"
echo "- MCPB bundle also built at: $INSTALL_DIR/dist/solomon.mcpb"
echo "- Slash command skill installed at: ~/.claude/skills/solomon/SKILL.md"
echo "- Restart Claude Desktop and type /solomon <goal> (or /solomon studio)."
