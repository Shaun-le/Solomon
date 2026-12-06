#!/usr/bin/env node
/**
 * Installer for OpenAI Codex (CLI, Desktop App & IDE extensions).
 *
 * 1. Safely registers or updates `[mcp_servers.solomon]` in `~/.codex/config.toml`
 *    (preserving all unrelated settings, comments, and other MCP servers).
 * 2. Installs the `/solomon` (`$solomon`) Agent Skill into `~/.codex/skills/solomon/SKILL.md`
 *    (and optionally `~/.agents/skills/solomon/SKILL.md` with `--agents-skill`).
 *
 * Usage:
 *   node scripts/install-codex.mjs [--dry-run] [--no-skill] [--no-auto-update] [--agents-skill] [--config <path>] [--skill-dir <path>]
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultRoot = path.resolve(__dirname, "..");

export function defaultCodexConfigPath(homeDir = os.homedir()) {
  if (process.env.CODEX_HOME) {
    return path.join(path.resolve(process.env.CODEX_HOME), "config.toml");
  }
  return path.join(homeDir, ".codex", "config.toml");
}

export function defaultCodexSkillDir(homeDir = os.homedir()) {
  if (process.env.CODEX_HOME) {
    return path.join(path.resolve(process.env.CODEX_HOME), "skills", "solomon");
  }
  return path.join(homeDir, ".codex", "skills", "solomon");
}

function unquoteTomlString(raw) {
  const s = String(raw || "").trim();
  if (s.startsWith('"') && s.endsWith('"')) {
    try {
      return JSON.parse(s);
    } catch {
      return s.slice(1, -1);
    }
  }
  if (s.startsWith("'") && s.endsWith("'")) {
    return s.slice(1, -1);
  }
  return s;
}

function parseExistingSolomonEnv(tomlText) {
  const env = {};
  const lines = String(tomlText || "").split(/\r?\n/);
  let currentSection = "";

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    const secMatch = trimmed.match(/^\[([^\]]+)\]\s*(?:#.*)?$/);
    if (secMatch) {
      currentSection = secMatch[1].trim();
      continue;
    }

    if (currentSection === "mcp_servers.solomon.env") {
      const kv = trimmed.match(/^([A-Za-z0-9_.-]+)\s*=\s*(.+?)\s*(?:#.*)?$/);
      if (kv) {
        env[kv[1]] = unquoteTomlString(kv[2]);
      }
    } else if (currentSection === "mcp_servers.solomon" && /^env\s*=\s*\{/.test(trimmed)) {
      const braceMatch = trimmed.match(/^env\s*=\s*\{([^}]*)\}/);
      if (braceMatch) {
        for (const pair of braceMatch[1].split(",")) {
          const kv = pair.trim().match(/^([A-Za-z0-9_.-]+)\s*=\s*(.+)$/);
          if (kv) env[kv[1]] = unquoteTomlString(kv[2]);
        }
      }
    }
  }

  return env;
}

function stripSolomonSections(tomlText) {
  const lines = String(tomlText || "").split(/\r?\n/);
  const kept = [];
  let skipping = false;

  for (const line of lines) {
    const trimmed = line.trim();
    const secMatch = trimmed.match(/^\[([^\]]+)\]\s*(?:#.*)?$/);
    if (secMatch) {
      const secName = secMatch[1].trim();
      skipping =
        secName === "mcp_servers.solomon" || secName === "mcp_servers.solomon.env";
    }
    if (!skipping) {
      kept.push(line);
    }
  }

  while (kept.length && kept[kept.length - 1].trim() === "") {
    kept.pop();
  }
  return kept.join("\n");
}

function tomlStr(val) {
  return JSON.stringify(String(val));
}

/**
 * Upsert `[mcp_servers.solomon]` and `[mcp_servers.solomon.env]` into a Codex `config.toml`
 * string while preserving all other settings, comments, and MCP servers verbatim.
 */
export function upsertCodexMcpConfig(
  existingToml,
  { command, args, env = {}, startupTimeoutSec = 15 }
) {
  const prevEnv = parseExistingSolomonEnv(existingToml);
  const mergedEnv = {
    SOLOMON_HOST: "codex",
    SOLOMON_AUTO_MODE: "manual",
    SOLOMON_LANGUAGE: "en",
    ...prevEnv,
    ...env,
  };
  if (!mergedEnv.SOLOMON_HOST) mergedEnv.SOLOMON_HOST = "codex";

  const base = stripSolomonSections(existingToml);
  const blockLines = [
    "[mcp_servers.solomon]",
    `command = ${tomlStr(command)}`,
    `args = [${args.map(tomlStr).join(", ")}]`,
    `startup_timeout_sec = ${startupTimeoutSec}`,
    "",
    "[mcp_servers.solomon.env]",
    ...Object.entries(mergedEnv).map(([k, v]) => `${k} = ${tomlStr(v)}`),
  ];

  if (!base.trim()) {
    return blockLines.join("\n") + "\n";
  }
  return base + "\n\n" + blockLines.join("\n") + "\n";
}

export function installCodex({
  repoRoot = defaultRoot,
  configPath = defaultCodexConfigPath(),
  skillDir = defaultCodexSkillDir(),
  agentsSkillPath = path.join(os.homedir(), ".agents", "skills", "solomon", "SKILL.md"),
  installAgentsSkill = false,
  nodePath = process.execPath,
  dryRun = false,
  skipSkill = false,
  noAutoUpdate = false,
  autoMode = null,
} = {}) {
  const launcherEntry = path.join(repoRoot, "scripts", "launcher.mjs");
  const serverEntry = path.join(repoRoot, "server", "index.mjs");
  const skillSrc = path.join(repoRoot, "skills", "solomon", "SKILL.md");

  const existingToml = fs.existsSync(configPath) ? fs.readFileSync(configPath, "utf8") : "";
  const prevEnv = parseExistingSolomonEnv(existingToml);
  const entryPoint = noAutoUpdate ? serverEntry : launcherEntry;

  const envPatch = {};
  if (noAutoUpdate) {
    envPatch.SOLOMON_AUTO_UPDATE = "false";
  } else if (!("SOLOMON_AUTO_UPDATE" in prevEnv)) {
    envPatch.SOLOMON_AUTO_UPDATE = "true";
  }
  if (autoMode && ["manual", "smart", "always"].includes(autoMode)) {
    envPatch.SOLOMON_AUTO_MODE = autoMode;
  }

  const nextToml = upsertCodexMcpConfig(existingToml, {
    command: nodePath,
    args: [entryPoint],
    env: envPatch,
    startupTimeoutSec: 15,
  });

  const skillTarget = path.join(skillDir, "SKILL.md");
  const shouldSyncAgentsSkill = installAgentsSkill || fs.existsSync(agentsSkillPath);

  if (dryRun) {
    return {
      dryRun: true,
      configPath,
      toml: nextToml,
      skillTarget: skipSkill ? null : skillTarget,
      agentsSkillTarget: !skipSkill && shouldSyncAgentsSkill ? agentsSkillPath : null,
    };
  }

  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  let backupPath = null;
  if (fs.existsSync(configPath)) {
    backupPath = `${configPath}.bak`;
    fs.copyFileSync(configPath, backupPath);
  }
  fs.writeFileSync(configPath, nextToml, "utf8");

  let installedSkill = null;
  let installedAgentsSkill = null;
  if (!skipSkill && fs.existsSync(skillSrc)) {
    fs.mkdirSync(path.dirname(skillTarget), { recursive: true });
    fs.copyFileSync(skillSrc, skillTarget);
    installedSkill = skillTarget;

    if (shouldSyncAgentsSkill) {
      fs.mkdirSync(path.dirname(agentsSkillPath), { recursive: true });
      fs.copyFileSync(skillSrc, agentsSkillPath);
      installedAgentsSkill = agentsSkillPath;
    }
  }

  return {
    dryRun: false,
    configPath,
    backupPath,
    toml: nextToml,
    skillTarget: installedSkill,
    agentsSkillTarget: installedAgentsSkill,
  };
}

function samePath(a, b) {
  const normA = path.resolve(a);
  const normB = path.resolve(b);
  return process.platform === "win32" ? normA.toLowerCase() === normB.toLowerCase() : normA === normB;
}

const isDirectRun = Boolean(process.argv[1]) && samePath(process.argv[1], fileURLToPath(import.meta.url));

if (isDirectRun) {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const skipSkill = args.includes("--no-skill");
  const noAutoUpdate = args.includes("--no-auto-update");
  const installAgentsSkill = args.includes("--agents-skill");
  const cfgIdx = args.indexOf("--config");
  const skillIdx = args.indexOf("--skill-dir");
  const modeIdx = args.indexOf("--auto-mode");

  const configPath =
    cfgIdx >= 0 && args[cfgIdx + 1] ? path.resolve(args[cfgIdx + 1]) : defaultCodexConfigPath();
  const skillDir =
    skillIdx >= 0 && args[skillIdx + 1] ? path.resolve(args[skillIdx + 1]) : defaultCodexSkillDir();
  const autoMode = modeIdx >= 0 && args[modeIdx + 1] ? args[modeIdx + 1] : null;

  const res = installCodex({
    configPath,
    skillDir,
    installAgentsSkill,
    dryRun,
    skipSkill,
    noAutoUpdate,
    autoMode,
  });

  if (dryRun) {
    console.log(`Target Codex config: ${res.configPath}`);
    console.log(res.toml);
    if (res.skillTarget) console.log(`Target Codex skill: ${res.skillTarget}`);
    if (res.agentsSkillTarget) console.log(`Target Agents skill: ${res.agentsSkillTarget}`);
  } else {
    if (res.backupPath) console.log(`Backed up existing config -> ${res.backupPath}`);
    console.log(`Registered "solomon" (${noAutoUpdate ? "static" : "auto-sync"}) in ${res.configPath}`);
    if (res.skillTarget) console.log(`Installed $solomon skill -> ${res.skillTarget}`);
    if (res.agentsSkillTarget) console.log(`Installed shared skill -> ${res.agentsSkillTarget}`);
    console.log("Restart Codex (or open a new Codex session) and invoke $solomon <goal> (or /solomon or @solomon <goal>).");
    console.log("Tip for Codex CLI: run `npx solomon stage --host codex` to watch the live animated stage in your browser.");
  }
}
