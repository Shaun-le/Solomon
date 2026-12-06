#!/usr/bin/env node
/**
 * Solomon Auto-Sync Launcher for Claude Desktop / Claude Code.
 *
 * Before starting the MCP stdio server:
 * 1. If running inside a clean git checkout (e.g. ~/.solomon-plugin) and
 *    SOLOMON_AUTO_UPDATE is not disabled, attempts a fast `git pull --ff-only`
 *    with a short timeout (default 2500ms, never prompts, never writes to stdout).
 * 2. If new commits arrived (or server/ is missing), rebuilds server/ and
 *    refreshes ~/.claude/skills/solomon/SKILL.md silently.
 * 3. Dynamically imports server/index.mjs (falling back to src/index.mjs) so
 *    updates apply immediately on the same startup.
 *
 * User data in ~/.solomon/ (custom teams, settings, Knowledge Graph) is local
 * to each machine and is never touched or synced with GitHub.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");

function log(msg) {
  process.stderr.write(`[solomon] ${msg}\n`);
}

function isDisabled(val) {
  if (val === undefined || val === null) return false;
  return ["false", "0", "off", "no"].includes(String(val).trim().toLowerCase());
}

function runQuiet(cmd, args, { cwd = root, timeout = 2500 } = {}) {
  return execFileSync(cmd, args, {
    cwd,
    timeout,
    stdio: ["ignore", "pipe", "pipe"],
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: "0",
      GCM_INTERACTIVE: "never",
    },
  }).trim();
}

function syncSkillFile(repoRoot = root) {
  if (isDisabled(process.env.SOLOMON_SYNC_SKILL)) return;
  const skillSrc = path.join(repoRoot, "skills", "solomon", "SKILL.md");
  if (!fs.existsSync(skillSrc)) return;
  const skillTarget = path.join(os.homedir(), ".claude", "skills", "solomon", "SKILL.md");
  try {
    const srcContent = fs.readFileSync(skillSrc, "utf8");
    const curContent = fs.existsSync(skillTarget) ? fs.readFileSync(skillTarget, "utf8") : null;
    if (curContent !== srcContent) {
      fs.mkdirSync(path.dirname(skillTarget), { recursive: true });
      fs.writeFileSync(skillTarget, srcContent, "utf8");
      log(`synced /solomon skill -> ${skillTarget}`);
    }
  } catch (err) {
    log(`skill sync skipped: ${err?.message || err}`);
  }
}

export function autoSyncRepo({
  repoRoot = root,
  timeoutMs = Number.parseInt(process.env.SOLOMON_UPDATE_TIMEOUT_MS || "2500", 10) || 2500,
  autoUpdate = !isDisabled(process.env.SOLOMON_AUTO_UPDATE),
} = {}) {
  const result = {
    checked: false,
    updated: false,
    rebuilt: false,
    skippedReason: null,
    before: null,
    after: null,
  };

  const serverEntry = path.join(repoRoot, "server", "index.mjs");
  const buildScript = path.join(repoRoot, "scripts", "build.mjs");
  const hasGit = fs.existsSync(path.join(repoRoot, ".git"));

  if (autoUpdate && hasGit) {
    result.checked = true;
    try {
      const status = runQuiet("git", ["status", "--porcelain"], { cwd: repoRoot, timeout: 1500 });
      if (status) {
        result.skippedReason = "dirty_worktree";
      } else {
        const before = runQuiet("git", ["rev-parse", "HEAD"], { cwd: repoRoot, timeout: 1500 });
        result.before = before;
        runQuiet("git", ["pull", "--ff-only", "--quiet"], { cwd: repoRoot, timeout: timeoutMs });
        const after = runQuiet("git", ["rev-parse", "HEAD"], { cwd: repoRoot, timeout: 1500 });
        result.after = after;
        if (before && after && before !== after) {
          result.updated = true;
          log(`updated ${before.slice(0, 7)} -> ${after.slice(0, 7)}`);
        }
      }
    } catch (err) {
      result.skippedReason = "git_unavailable_or_offline";
      log(`auto-update skipped (${err?.code || err?.message || "offline"})`);
    }
  } else if (!autoUpdate) {
    result.skippedReason = "disabled";
  } else {
    result.skippedReason = "not_git_repo";
  }

  if ((result.updated || !fs.existsSync(serverEntry)) && fs.existsSync(buildScript)) {
    try {
      runQuiet(process.execPath, [buildScript], { cwd: repoRoot, timeout: 10000 });
      result.rebuilt = true;
    } catch (err) {
      log(`rebuild failed, falling back to src/index.mjs: ${err?.message || err}`);
    }
  }

  if (result.updated) {
    syncSkillFile(repoRoot);
  }

  return result;
}

const isDirectRun =
  Boolean(process.argv[1]) &&
  fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));

if (isDirectRun) {
  autoSyncRepo();
  const serverEntry = path.join(root, "server", "index.mjs");
  const srcEntry = path.join(root, "src", "index.mjs");
  const target = fs.existsSync(serverEntry) ? serverEntry : srcEntry;
  await import(pathToFileURL(target).href);
}
