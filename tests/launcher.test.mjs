import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { autoSyncRepo } from "../scripts/launcher.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function git(cwd, args) {
  return execFileSync("git", args, {
    cwd,
    stdio: ["ignore", "pipe", "pipe"],
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    },
  }).trim();
}

function copyMinimalRepo(dest) {
  fs.mkdirSync(path.join(dest, "src", "ui"), { recursive: true });
  fs.mkdirSync(path.join(dest, "scripts"), { recursive: true });
  fs.mkdirSync(path.join(dest, "skills", "solomon"), { recursive: true });
  for (const f of ["index.mjs", "protocol.mjs", "engine.mjs", "quality.mjs", "verifier.mjs", "store.mjs", "memory.mjs", "slash.mjs", "types.mjs", "web.mjs"]) {
    fs.copyFileSync(path.join(root, "src", f), path.join(dest, "src", f));
  }
  fs.copyFileSync(path.join(root, "src", "ui", "stage.html"), path.join(dest, "src", "ui", "stage.html"));
  fs.copyFileSync(path.join(root, "scripts", "build.mjs"), path.join(dest, "scripts", "build.mjs"));
  fs.copyFileSync(path.join(root, "scripts", "install-antigravity.mjs"), path.join(dest, "scripts", "install-antigravity.mjs"));
  fs.copyFileSync(path.join(root, "scripts", "launcher.mjs"), path.join(dest, "scripts", "launcher.mjs"));
  fs.copyFileSync(path.join(root, "skills", "solomon", "SKILL.md"), path.join(dest, "skills", "solomon", "SKILL.md"));
  fs.copyFileSync(path.join(root, "package.json"), path.join(dest, "package.json"));
  fs.copyFileSync(path.join(root, ".gitignore"), path.join(dest, ".gitignore"));
  fs.copyFileSync(path.join(root, "icon.png"), path.join(dest, "icon.png"));
}

test("launcher auto-pulls new remote commits, rebuilds server, refreshes ONLY active host skill, preserves user data, and keeps MCP stdout pure JSON-RPC", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "solomon-sync-"));
  const bareRemote = path.join(tmp, "remote.git");
  const authorRepo = path.join(tmp, "author");
  const installedDir = path.join(tmp, "installed-plugin");
  const fakeHome = path.join(tmp, "home");
  const solomonHome = path.join(fakeHome, ".solomon", "antigravity");
  let child = null;

  try {
    fs.mkdirSync(bareRemote, { recursive: true });
    git(bareRemote, ["init", "--bare", "-b", "main"]);

    copyMinimalRepo(authorRepo);
    git(authorRepo, ["init", "-b", "main"]);
    git(authorRepo, ["add", "."]);
    git(authorRepo, ["commit", "-m", "initial"]);
    git(authorRepo, ["remote", "add", "origin", bareRemote]);
    git(authorRepo, ["push", "-u", "origin", "main"]);

    // Simulate user machine installing via install.sh
    git(tmp, ["clone", "--single-branch", bareRemote, installedDir]);
    execFileSync(process.execPath, [path.join(installedDir, "scripts", "build.mjs")], {
      cwd: installedDir,
      stdio: "pipe",
    });
    // Ensure build.mjs leaves the git checkout clean so auto-sync runs cleanly
    assert.equal(git(installedDir, ["status", "--porcelain"]), "");

    // Seed Antigravity plugin AND sibling Codex/Claude configs to verify strict host isolation
    const fakeAgyDir = path.join(fakeHome, ".gemini", "config", "plugins", "solomon");
    fs.mkdirSync(fakeAgyDir, { recursive: true });
    fs.writeFileSync(path.join(fakeAgyDir, "plugin.json"), '{"name":"solomon"}\n', "utf8");
    const fakeCodexSkill = path.join(fakeHome, ".codex", "skills", "solomon", "SKILL.md");
    fs.mkdirSync(path.dirname(fakeCodexSkill), { recursive: true });
    fs.writeFileSync(fakeCodexSkill, "codex-pinned-v1\n", "utf8");
    const fakeClaudeSkill = path.join(fakeHome, ".claude", "skills", "solomon", "SKILL.md");
    fs.mkdirSync(path.dirname(fakeClaudeSkill), { recursive: true });
    fs.writeFileSync(fakeClaudeSkill, "claude-pinned-v1\n", "utf8");

    // Seed private user data in SOLOMON_HOME (must remain untouched after update)
    fs.mkdirSync(path.join(solomonHome, "memory"), { recursive: true });
    const privateGraphPath = path.join(solomonHome, "memory", "graph.json");
    const privateMarker = JSON.stringify({ version: 1, nodes: { secret: { id: "secret", label: "MySecret" } }, edges: [] });
    fs.writeFileSync(privateGraphPath, privateMarker, "utf8");

    // Author pushes a new version, updated skill, AND updated Antigravity rules to GitHub
    const protoFile = path.join(authorRepo, "src", "protocol.mjs");
    fs.writeFileSync(
      protoFile,
      fs.readFileSync(protoFile, "utf8").replace('export const SERVER_VERSION = "2.0.0";', 'export const SERVER_VERSION = "2.9.9-synced";'),
      "utf8"
    );
    const skillFile = path.join(authorRepo, "skills", "solomon", "SKILL.md");
    fs.writeFileSync(skillFile, fs.readFileSync(skillFile, "utf8") + "\n<!-- synced-v2.9.9 -->\n", "utf8");
    const agyInstallerFile = path.join(authorRepo, "scripts", "install-antigravity.mjs");
    fs.writeFileSync(
      agyInstallerFile,
      fs.readFileSync(agyInstallerFile, "utf8").replace(
        "# Solomon Multi-Agent Stage",
        "# Solomon Multi-Agent Stage (synced-rules-v2.9.9)"
      ),
      "utf8"
    );
    git(authorRepo, ["add", "."]);
    git(authorRepo, ["commit", "-m", "release 2.9.9-synced"]);
    git(authorRepo, ["push", "origin", "main"]);

    // Spawn launcher.mjs as Antigravity host and immediately write initialize on stdin
    child = spawn(process.execPath, [path.join(installedDir, "scripts", "launcher.mjs")], {
      env: {
        ...process.env,
        HOME: fakeHome,
        USERPROFILE: fakeHome,
        SOLOMON_HOST: "antigravity",
        SOLOMON_AUTO_UPDATE: "true",
        SOLOMON_UPDATE_TIMEOUT_MS: "5000",
      },
      stdio: ["pipe", "pipe", "pipe"],
    });

    let stdoutBuf = "";
    const responses = [];
    child.stdout.on("data", (chunk) => {
      stdoutBuf += chunk.toString("utf8");
      let idx;
      while ((idx = stdoutBuf.indexOf("\n")) >= 0) {
        const line = stdoutBuf.slice(0, idx).trim();
        stdoutBuf = stdoutBuf.slice(idx + 1);
        if (line) responses.push(JSON.parse(line));
      }
    });

    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }) + "\n");

    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Timeout waiting for synced launcher initialize response")), 8000);
      const poll = setInterval(() => {
        if (responses.length >= 1) {
          clearInterval(poll);
          clearTimeout(timer);
          resolve();
        }
      }, 20);
    });

    // Verify stdout contained ONLY clean JSON-RPC running the NEW pulled version
    assert.equal(responses[0].result.serverInfo.name, "solomon");
    assert.equal(responses[0].result.serverInfo.version, "2.9.9-synced");

    // Verify ONLY Antigravity's skill & FRESH post-pull rules were refreshed; Claude & Codex remain untouched!
    const syncedAgySkill = fs.readFileSync(
      path.join(fakeAgyDir, "skills", "solomon", "SKILL.md"),
      "utf8"
    );
    assert.match(syncedAgySkill, /synced-v2\.9\.9/);
    const syncedAgyRules = fs.readFileSync(
      path.join(fakeAgyDir, "rules", "AGENTS.md"),
      "utf8"
    );
    assert.match(syncedAgyRules, /synced-rules-v2\.9\.9/);
    assert.match(syncedAgyRules, /NEVER call `save_team` automatically/);
    assert.equal(fs.readFileSync(fakeClaudeSkill, "utf8"), "claude-pinned-v1\n");
    assert.equal(fs.readFileSync(fakeCodexSkill, "utf8"), "codex-pinned-v1\n");

    // Verify user's private local data was NEVER modified
    assert.equal(fs.readFileSync(privateGraphPath, "utf8"), privateMarker);
  } finally {
    if (child && child.exitCode === null && !child.killed) {
      child.stdin.end();
      child.kill("SIGTERM");
      await new Promise((resolve) => child.once("exit", resolve));
    }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("autoSyncRepo skips git pull on dirty working trees and when SOLOMON_AUTO_UPDATE=false", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "solomon-dirty-"));
  try {
    copyMinimalRepo(tmp);
    git(tmp, ["init", "-b", "main"]);
    git(tmp, ["add", "."]);
    git(tmp, ["commit", "-m", "init"]);

    // Disabled explicitly
    const disabled = autoSyncRepo({ repoRoot: tmp, autoUpdate: false });
    assert.equal(disabled.checked, false);
    assert.equal(disabled.skippedReason, "disabled");

    // Dirty working tree should never auto-pull or overwrite user edits
    fs.writeFileSync(path.join(tmp, "UNCOMMITTED.txt"), "wip", "utf8");
    const dirty = autoSyncRepo({ repoRoot: tmp, autoUpdate: true });
    assert.equal(dirty.checked, true);
    assert.equal(dirty.updated, false);
    assert.equal(dirty.skippedReason, "dirty_worktree");
    assert.ok(fs.existsSync(path.join(tmp, "UNCOMMITTED.txt")));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("autoSyncRepo realigns clean managed .solomon-plugin after upstream force-push, self-heals stale rules, and protects non-managed dev repos", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "solomon-diverge-"));
  const bareRemote = path.join(tmp, "remote.git");
  const authorRepo = path.join(tmp, "author");
  const managedInstall = path.join(tmp, ".solomon-plugin");
  const devCheckout = path.join(tmp, "dev-solomon");
  const fakeAgyDir = path.join(tmp, "agy-plugin");
  const prevAgyDir = process.env.SOLOMON_ANTIGRAVITY_PLUGIN_DIR;

  try {
    fs.mkdirSync(bareRemote, { recursive: true });
    git(bareRemote, ["init", "--bare", "-b", "main"]);

    copyMinimalRepo(authorRepo);
    git(authorRepo, ["init", "-b", "main"]);
    git(authorRepo, ["add", "."]);
    git(authorRepo, ["commit", "-m", "old history v1"]);
    git(authorRepo, ["remote", "add", "origin", bareRemote]);
    git(authorRepo, ["push", "-u", "origin", "main"]);

    git(tmp, ["clone", "--single-branch", bareRemote, managedInstall]);
    git(tmp, ["clone", "--single-branch", bareRemote, devCheckout]);

    // Seed Antigravity plugin dir with stale rules & skill
    fs.mkdirSync(path.join(fakeAgyDir, "rules"), { recursive: true });
    fs.mkdirSync(path.join(fakeAgyDir, "skills", "solomon"), { recursive: true });
    fs.writeFileSync(path.join(fakeAgyDir, "plugin.json"), '{"name":"solomon"}\n', "utf8");
    fs.writeFileSync(path.join(fakeAgyDir, "rules", "AGENTS.md"), "STALE OLD AUTO_START TRUE\n", "utf8");
    fs.writeFileSync(path.join(fakeAgyDir, "skills", "solomon", "SKILL.md"), "STALE SKILL\n", "utf8");

    // Simulate upstream force-push with an unrelated rewritten history (like a repo reset/squash)
    const rewrittenAuthor = path.join(tmp, "author-rewritten");
    copyMinimalRepo(rewrittenAuthor);
    const agyInstaller = path.join(rewrittenAuthor, "scripts", "install-antigravity.mjs");
    fs.writeFileSync(
      agyInstaller,
      fs.readFileSync(agyInstaller, "utf8").replace(
        "# Solomon Multi-Agent Stage",
        "# Solomon Multi-Agent Stage (rewritten-preview-first)"
      ),
      "utf8"
    );
    git(rewrittenAuthor, ["init", "-b", "main"]);
    git(rewrittenAuthor, ["add", "."]);
    git(rewrittenAuthor, ["commit", "-m", "rewritten clean history"]);
    git(rewrittenAuthor, ["remote", "add", "origin", bareRemote]);
    git(rewrittenAuthor, ["push", "--force", "origin", "main"]);

    process.env.SOLOMON_ANTIGRAVITY_PLUGIN_DIR = fakeAgyDir;

    // 1. Non-managed dev checkout must NEVER hard-reset on diverged history
    const devRes = autoSyncRepo({
      repoRoot: devCheckout,
      autoUpdate: true,
      host: "antigravity",
      syncSkills: false,
      timeoutMs: 5000,
    });
    assert.equal(devRes.updated, false);
    assert.equal(devRes.reset, false);
    assert.equal(devRes.skippedReason, "diverged");

    // 2. Managed ~/.solomon-plugin clean install auto-recovers via reset, rebuilds server, and refreshes fresh rules
    const managedRes = autoSyncRepo({
      repoRoot: managedInstall,
      autoUpdate: true,
      host: "antigravity",
      timeoutMs: 5000,
    });
    assert.equal(managedRes.updated, true);
    assert.equal(managedRes.reset, true);
    assert.equal(managedRes.rebuilt, true);
    assert.match(
      fs.readFileSync(path.join(fakeAgyDir, "rules", "AGENTS.md"), "utf8"),
      /rewritten-preview-first/
    );
    assert.match(
      fs.readFileSync(path.join(fakeAgyDir, "skills", "solomon", "SKILL.md"), "utf8"),
      /Mandatory workflow confirmation before running/
    );

    // 3. Self-healing when already up-to-date (before === after): stale rules & server still recover
    fs.writeFileSync(path.join(fakeAgyDir, "rules", "AGENTS.md"), "CORRUPTED STALE RULES\n", "utf8");
    fs.writeFileSync(path.join(managedInstall, "server", "protocol.mjs"), "// stale\n", "utf8");
    const healRes = autoSyncRepo({
      repoRoot: managedInstall,
      autoUpdate: true,
      host: "antigravity",
      timeoutMs: 5000,
    });
    assert.equal(healRes.updated, false);
    assert.equal(healRes.rebuilt, true);
    assert.match(
      fs.readFileSync(path.join(fakeAgyDir, "rules", "AGENTS.md"), "utf8"),
      /rewritten-preview-first/
    );
  } finally {
    if (prevAgyDir === undefined) delete process.env.SOLOMON_ANTIGRAVITY_PLUGIN_DIR;
    else process.env.SOLOMON_ANTIGRAVITY_PLUGIN_DIR = prevAgyDir;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
