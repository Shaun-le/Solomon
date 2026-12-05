#!/usr/bin/env node
/**
 * Helper to register Solomon in Claude Desktop's claude_desktop_config.json
 * (alternative to dragging dist/solomon.mcpb into Settings -> Extensions).
 * Usage: node scripts/install-claude.mjs [--dry-run]
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const entryPoint = path.join(root, "server", "index.mjs");
const dryRun = process.argv.includes("--dry-run");

function claudeConfigPath() {
  if (process.platform === "darwin") {
    return path.join(os.homedir(), "Library", "Application Support", "Claude", "claude_desktop_config.json");
  }
  if (process.platform === "win32") {
    return path.join(process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), "Claude", "claude_desktop_config.json");
  }
  return path.join(os.homedir(), ".config", "Claude", "claude_desktop_config.json");
}

const configPath = claudeConfigPath();
let current = {};
if (fs.existsSync(configPath)) {
  current = JSON.parse(fs.readFileSync(configPath, "utf8"));
}
current.mcpServers = current.mcpServers || {};
current.mcpServers.solomon = {
  command: process.execPath,
  args: [entryPoint],
  env: {
    SOLOMON_AUTO_MODE: "smart",
    SOLOMON_LANGUAGE: "vi",
  },
};

if (dryRun) {
  console.log(`Target: ${configPath}`);
  console.log(JSON.stringify(current, null, 2));
  process.exit(0);
}

fs.mkdirSync(path.dirname(configPath), { recursive: true });
if (fs.existsSync(configPath)) {
  const backupPath = `${configPath}.bak`;
  fs.copyFileSync(configPath, backupPath);
  console.log(`Backed up existing config -> ${backupPath}`);
}
fs.writeFileSync(configPath, JSON.stringify(current, null, 2) + "\n", "utf8");
console.log(`Registered "solomon" in ${configPath}`);
console.log("Restart Claude Desktop to activate Solomon.");
