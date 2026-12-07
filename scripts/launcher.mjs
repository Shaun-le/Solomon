#!/usr/bin/env node
/**
 * Solomon Auto-Sync Launcher for Claude Desktop, Claude Code, Google Antigravity, and OpenAI Codex.
 *
 * Before starting the MCP stdio server:
 * 1. If running inside a clean git checkout (e.g. ~/.solomon-plugin) and
 *    SOLOMON_AUTO_UPDATE is not disabled, attempts a fast `git pull --ff-only`
 *    with a short timeout (default 2500ms, never prompts, never writes to stdout).
 * 2. If new commits arrived (or server/ is missing), rebuilds server/ and
 *    silently refreshes installed host skills/plugin assets (Claude, Antigravity, Codex).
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

const SERVER_SRC_MAP = [
  ["src/index.mjs", "server/index.mjs"],
  ["src/protocol.mjs", "server/protocol.mjs"],
  ["src/engine.mjs", "server/engine.mjs"],
  ["src/quality.mjs", "server/quality.mjs"],
  ["src/verifier.mjs", "server/verifier.mjs"],
  ["src/store.mjs", "server/store.mjs"],
  ["src/memory.mjs", "server/memory.mjs"],
  ["src/slash.mjs", "server/slash.mjs"],
  ["src/types.mjs", "server/types.mjs"],
  ["src/web.mjs", "server/web.mjs"],
  ["src/ui/stage.html", "server/stage.html"],
];

function log(msg) {
  process.stderr.write(`[solomon] ${msg}\n`);
}

function isDisabled(val) {
  if (val === undefined || val === null) return false;
  return ["false", "0", "off", "no"].includes(String(val).trim().toLowerCase());
}

function runQuiet(cmd, args, { cwd = root, timeout = 4000, trim = true } = {}) {
  const out = execFileSync(cmd, args, {
    cwd,
    timeout,
    stdio: ["ignore", "pipe", "pipe"],
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: "0",
      GCM_INTERACTIVE: "never",
    },
  });
  return trim ? out.trim() : out;
}

function writeIfChanged(targetPath, content, label) {
  try {
    const cur = fs.existsSync(targetPath) ? fs.readFileSync(targetPath) : null;
    const nextBuf = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
    if (!cur || !cur.equals(nextBuf)) {
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      fs.writeFileSync(targetPath, nextBuf);
      log(`synced ${label} -> ${targetPath}`);
    }
  } catch (err) {
    log(`${label} sync skipped: ${err?.message || err}`);
  }
}

function isManagedInstallRepo(repoRoot) {
  const base = path.basename(path.resolve(repoRoot)).toLowerCase();
  if (base === ".solomon-plugin") return true;
  if (process.env.SOLOMON_INSTALL_DIR && sameRealPath(repoRoot, process.env.SOLOMON_INSTALL_DIR)) {
    return true;
  }
  return false;
}

/**
 * Load ANTIGRAVITY_RULES_MD dynamically from disk AFTER git sync so newly
 * pulled rules take effect on the very same startup (avoiding stale top-level ESM cache).
 */
function loadFreshAntigravityRules(repoRoot) {
  const installerPath = path.join(repoRoot, "scripts", "install-antigravity.mjs");
  if (!fs.existsSync(installerPath)) return null;
  try {
    const moduleUrl = pathToFileURL(installerPath).href;
    const out = runQuiet(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        "const m = await import(process.argv[1]); if (typeof m.ANTIGRAVITY_RULES_MD === 'string') process.stdout.write(m.ANTIGRAVITY_RULES_MD);",
        moduleUrl,
      ],
      { cwd: repoRoot, timeout: 4000, trim: false }
    );
    return out || null;
  } catch (err) {
    log(`failed to load fresh Antigravity rules: ${err?.message || err}`);
    return null;
  }
}

function needsServerRebuild(repoRoot) {
  for (const [srcRel, dstRel] of SERVER_SRC_MAP) {
    const srcPath = path.join(repoRoot, srcRel);
    const dstPath = path.join(repoRoot, dstRel);
    if (!fs.existsSync(srcPath)) continue;
    if (!fs.existsSync(dstPath)) return true;
    try {
      const srcBuf = fs.readFileSync(srcPath);
      const dstBuf = fs.readFileSync(dstPath);
      if (!srcBuf.equals(dstBuf)) return true;
    } catch {
      return true;
    }
  }
  return false;
}

function syncSkillFile(repoRoot = root, { host = process.env.SOLOMON_HOST } = {}) {
  if (isDisabled(process.env.SOLOMON_SYNC_SKILL)) return;
  const skillSrc = path.join(repoRoot, "skills", "solomon", "SKILL.md");
  if (!fs.existsSync(skillSrc)) return;
  const srcContent = fs.readFileSync(skillSrc, "utf8");
  const home = os.homedir();
  const activeHost = String(host || "").trim().toLowerCase();

  // Keep each host strictly independent: when SOLOMON_HOST is set, ONLY refresh
  // that host's own skill/plugin assets and never touch sibling hosts.
  const syncClaude = () => {
    const target = path.join(home, ".claude", "skills", "solomon", "SKILL.md");
    if (activeHost === "claude" || fs.existsSync(target)) {
      writeIfChanged(target, srcContent, "Claude /solomon skill");
    }
  };

  const syncCodex = () => {
    const codexRoot = process.env.CODEX_HOME
      ? path.resolve(process.env.CODEX_HOME)
      : path.join(home, ".codex");
    const codexSkillTarget = path.join(codexRoot, "skills", "solomon", "SKILL.md");
    if (
      activeHost === "codex" ||
      fs.existsSync(codexSkillTarget) ||
      fs.existsSync(path.join(codexRoot, "config.toml"))
    ) {
      writeIfChanged(codexSkillTarget, srcContent, "Codex $solomon skill");
    }
    const agentsSkillTarget = path.join(home, ".agents", "skills", "solomon", "SKILL.md");
    if (fs.existsSync(agentsSkillTarget)) {
      writeIfChanged(agentsSkillTarget, srcContent, "shared agents skill");
    }
  };

  const syncAntigravity = () => {
    const agyPluginDir = process.env.SOLOMON_ANTIGRAVITY_PLUGIN_DIR
      ? path.resolve(process.env.SOLOMON_ANTIGRAVITY_PLUGIN_DIR)
      : path.join(home, ".gemini", "config", "plugins", "solomon");
    if (fs.existsSync(path.join(agyPluginDir, "plugin.json"))) {
      writeIfChanged(
        path.join(agyPluginDir, "skills", "solomon", "SKILL.md"),
        srcContent,
        "Antigravity /solomon skill"
      );
      const freshRules = loadFreshAntigravityRules(repoRoot);
      if (freshRules) {
        writeIfChanged(
          path.join(agyPluginDir, "rules", "AGENTS.md"),
          freshRules,
          "Antigravity rules"
        );
      }
      const iconSrc = path.join(repoRoot, "icon.png");
      if (fs.existsSync(iconSrc)) {
        writeIfChanged(
          path.join(agyPluginDir, "assets", "icon.png"),
          fs.readFileSync(iconSrc),
          "Antigravity plugin icon"
        );
      }
    }
  };

  if (activeHost === "claude") {
    syncClaude();
  } else if (activeHost === "codex") {
    syncCodex();
  } else if (activeHost === "antigravity" || activeHost === "agy") {
    syncAntigravity();
  } else {
    // Legacy fallback when SOLOMON_HOST is unset: only refresh already-installed hosts
    syncClaude();
    syncCodex();
    syncAntigravity();
  }
}

export function autoSyncRepo({
  repoRoot = root,
  timeoutMs = Number.parseInt(process.env.SOLOMON_UPDATE_TIMEOUT_MS || "4000", 10) || 4000,
  autoUpdate = !isDisabled(process.env.SOLOMON_AUTO_UPDATE),
  host = process.env.SOLOMON_HOST,
  resetOnDiverged = isManagedInstallRepo(repoRoot),
  syncSkills = !isDisabled(process.env.SOLOMON_SYNC_SKILL),
} = {}) {
  const result = {
    checked: false,
    updated: false,
    reset: false,
    rebuilt: false,
    skippedReason: null,
    before: null,
    after: null,
  };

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

        let upstream = null;
        try {
          upstream = runQuiet(
            "git",
            ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"],
            { cwd: repoRoot, timeout: 1500 }
          );
        } catch {
          upstream = null;
        }

        if (upstream) {
          runQuiet("git", ["fetch", "--quiet"], { cwd: repoRoot, timeout: timeoutMs });
          const target = runQuiet("git", ["rev-parse", upstream], { cwd: repoRoot, timeout: 1500 });
          if (target && target !== before) {
            try {
              runQuiet("git", ["merge", "--ff-only", "--quiet", upstream], {
                cwd: repoRoot,
                timeout: 3000,
              });
            } catch {
              if (resetOnDiverged) {
                runQuiet("git", ["reset", "--hard", "--quiet", upstream], {
                  cwd: repoRoot,
                  timeout: 3000,
                });
                result.reset = true;
                log(`realigned diverged install to ${upstream} (${target.slice(0, 7)})`);
              } else {
                result.skippedReason = "diverged";
                log(`auto-update skipped (local branch diverged from ${upstream})`);
              }
            }
          }
        } else {
          runQuiet("git", ["pull", "--ff-only", "--quiet"], { cwd: repoRoot, timeout: timeoutMs });
        }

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

  if ((result.updated || needsServerRebuild(repoRoot)) && fs.existsSync(buildScript)) {
    try {
      runQuiet(process.execPath, [buildScript], { cwd: repoRoot, timeout: 10000 });
      result.rebuilt = true;
    } catch (err) {
      log(`rebuild failed, falling back to src/index.mjs: ${err?.message || err}`);
    }
  }

  const canSelfHealSkills =
    syncSkills &&
    (result.updated ||
      (autoUpdate &&
        result.skippedReason !== "dirty_worktree" &&
        result.skippedReason !== "disabled" &&
        result.skippedReason !== "not_git_repo"));

  if (canSelfHealSkills) {
    syncSkillFile(repoRoot, { host });
  }

  return result;
}

function sameRealPath(a, b) {
  try {
    const realA = fs.realpathSync(a);
    const realB = fs.realpathSync(b);
    return process.platform === "win32" ? realA.toLowerCase() === realB.toLowerCase() : realA === realB;
  } catch {
    return false;
  }
}

const isDirectRun = Boolean(process.argv[1]) && sameRealPath(process.argv[1], fileURLToPath(import.meta.url));

if (isDirectRun) {
  autoSyncRepo();
  const serverEntry = path.join(root, "server", "index.mjs");
  const srcEntry = path.join(root, "src", "index.mjs");
  const target = fs.existsSync(serverEntry) ? serverEntry : srcEntry;
  await import(pathToFileURL(target).href);
}
