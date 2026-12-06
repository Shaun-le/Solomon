#!/usr/bin/env node
/**
 * Helper to register Solomon in Claude Desktop's claude_desktop_config.json
 * using the auto-sync launcher (scripts/launcher.mjs), and install the
 * `/solomon` Claude Skill into ~/.claude/skills/solomon/SKILL.md.
 *
 * When installed from a git clone (e.g. ~/.solomon-plugin via install.sh),
 * Solomon automatically pulls new commits from GitHub on startup while keeping
 * user data strictly private & local inside ~/.solomon/.
 *
 * Usage: node scripts/install-claude.mjs [--dry-run] [--no-skill] [--no-auto-update]
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const launcherEntry = path.join(root, "scripts", "launcher.mjs");
const serverEntry = path.join(root, "server", "index.mjs");
const skillSrc = path.join(root, "skills", "solomon", "SKILL.md");
const dryRun = process.argv.includes("--dry-run");
const skipSkill = process.argv.includes("--no-skill");
const noAutoUpdate = process.argv.includes("--no-auto-update");
const modeIdx = process.argv.indexOf("--auto-mode");
const autoMode = modeIdx >= 0 && process.argv[modeIdx + 1] ? process.argv[modeIdx + 1] : null;

function claudeConfigPath() {
  if (process.platform === "darwin") {
    return path.join(os.homedir(), "Library", "Application Support", "Claude", "claude_desktop_config.json");
  }
  if (process.platform === "win32") {
    return path.join(process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "Claude", "claude_desktop_config.json");
  }
  return path.join(os.homedir(), ".config", "Claude", "claude_desktop_config.json");
}

function claudeSkillTargetPath() {
  return path.join(os.homedir(), ".claude", "skills", "solomon", "SKILL.md");
}

const configPath = claudeConfigPath();
const skillTarget = claudeSkillTargetPath();
let current = {};
if (fs.existsSync(configPath)) {
  current = JSON.parse(fs.readFileSync(configPath, "utf8"));
}
current.mcpServers = current.mcpServers || {};
const prevEnv =
  current.mcpServers.solomon &&
  typeof current.mcpServers.solomon.env === "object" &&
  current.mcpServers.solomon.env
    ? current.mcpServers.solomon.env
    : {};

const entryPoint = noAutoUpdate ? serverEntry : launcherEntry;
const nextEnv = {
  SOLOMON_HOST: "claude",
  SOLOMON_AUTO_MODE: "manual",
  SOLOMON_LANGUAGE: "en",
  ...prevEnv,
};
if (!nextEnv.SOLOMON_HOST) nextEnv.SOLOMON_HOST = "claude";
if (autoMode && ["manual", "smart", "always"].includes(autoMode)) {
  nextEnv.SOLOMON_AUTO_MODE = autoMode;
}
if (noAutoUpdate) {
  nextEnv.SOLOMON_AUTO_UPDATE = "false";
} else if (!("SOLOMON_AUTO_UPDATE" in prevEnv)) {
  nextEnv.SOLOMON_AUTO_UPDATE = "true";
}

current.mcpServers.solomon = {
  command: process.execPath,
  args: [entryPoint],
  env: nextEnv,
};

if (dryRun) {
  console.log(`Target MCP config: ${configPath}`);
  console.log(JSON.stringify(current, null, 2));
  if (!skipSkill && fs.existsSync(skillSrc)) {
    console.log(`Target Claude Skill: ${skillTarget}`);
  }
  process.exit(0);
}

fs.mkdirSync(path.dirname(configPath), { recursive: true });
if (fs.existsSync(configPath)) {
  const backupPath = `${configPath}.bak`;
  fs.copyFileSync(configPath, backupPath);
  console.log(`Backed up existing config -> ${backupPath}`);
}
fs.writeFileSync(configPath, JSON.stringify(current, null, 2) + "\n", "utf8");
console.log(`Registered "solomon" (${noAutoUpdate ? "static" : "auto-sync"}) in ${configPath}`);

if (!skipSkill && fs.existsSync(skillSrc)) {
  fs.mkdirSync(path.dirname(skillTarget), { recursive: true });
  fs.copyFileSync(skillSrc, skillTarget);
  console.log(`Installed /solomon skill -> ${skillTarget}`);
}

console.log("Restart Claude Desktop to activate Solomon.");
