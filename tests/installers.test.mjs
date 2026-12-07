import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { installAntigravityPlugin } from "../scripts/install-antigravity.mjs";
import { installCodex, upsertCodexMcpConfig } from "../scripts/install-codex.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const ALLOWED_ANTIGRAVITY_PLUGIN_KEYS = new Set([
  "name",
  "displayName",
  "description",
  "version",
  "author",
  "homepage",
  "repository",
  "logo",
  "suggestedPrompts",
  "disabled",
]);

test("installAntigravityPlugin writes a compliant Antigravity plugin bundle and preserves env on re-install", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "solomon-agy-"));
  const pluginDir = path.join(tmp, "plugins", "solomon");

  try {
    const dry = installAntigravityPlugin({ repoRoot: root, pluginDir, dryRun: true });
    assert.equal(dry.dryRun, true);
    assert.equal(fs.existsSync(pluginDir), false);

    const res = installAntigravityPlugin({ repoRoot: root, pluginDir });
    assert.equal(res.dryRun, false);

    // plugin.json schema compliance (no unknown top-level keys, <=3 suggestedPrompts, relative logo)
    const pluginJson = JSON.parse(fs.readFileSync(path.join(pluginDir, "plugin.json"), "utf8"));
    assert.equal(pluginJson.name, "solomon");
    assert.equal(pluginJson.logo, "assets/icon.png");
    assert.equal(pluginJson.suggestedPrompts.length, 3);
    for (const key of Object.keys(pluginJson)) {
      assert.ok(ALLOWED_ANTIGRAVITY_PLUGIN_KEYS.has(key), `Unexpected plugin.json key: ${key}`);
    }

    // mcp_config.json uses launcher.mjs under server key "stage" (namespaced solomon_stage)
    const mcpConfig = JSON.parse(fs.readFileSync(path.join(pluginDir, "mcp_config.json"), "utf8"));
    assert.ok(mcpConfig.mcpServers.stage);
    assert.match(mcpConfig.mcpServers.stage.args[0], /scripts[/\\]launcher\.mjs$/);
    assert.equal(mcpConfig.mcpServers.stage.env.SOLOMON_AUTO_UPDATE, "true");

    // Required bundled assets exist; rules/AGENTS.md has NO YAML frontmatter
    const skillText = fs.readFileSync(path.join(pluginDir, "skills", "solomon", "SKILL.md"), "utf8");
    assert.match(skillText, /name: solomon/);
    const rulesText = fs.readFileSync(path.join(pluginDir, "rules", "AGENTS.md"), "utf8");
    assert.ok(!rulesText.startsWith("---"), "Plugin rules/AGENTS.md must not include frontmatter");
    assert.match(rulesText, /solomon_stage/);
    assert.ok(fs.existsSync(path.join(pluginDir, "assets", "icon.png")));
    assert.ok(fs.existsSync(path.join(pluginDir, "README.md")));

    // Default host isolation, manual activation, and English UI fallback
    assert.equal(mcpConfig.mcpServers.stage.env.SOLOMON_HOST, "antigravity");
    assert.equal(mcpConfig.mcpServers.stage.env.SOLOMON_AUTO_MODE, "manual");
    assert.equal(mcpConfig.mcpServers.stage.env.SOLOMON_LANGUAGE, "en");
    assert.match(rulesText, /@solomon/);
    assert.match(rulesText, /Mandatory workflow confirmation before running/);
    assert.doesNotMatch(rulesText, /\/solomon now/);
    assert.doesNotMatch(skillText, /\/solomon now/);
    assert.match(rulesText, /invoke_subagent/);
    assert.match(rulesText, /waiting_siblings/);
    assert.match(rulesText, /NEVER call `save_team` automatically/);
    assert.match(rulesText, /user_confirmed: true/);
    assert.match(skillText, /NEVER call `save_team` automatically/);
    assert.match(skillText, /invoke_subagent/);
    assert.match(skillText, /spawn_agent/);
    assert.match(skillText, /waiting_siblings/);

    // User customizes language -> re-install preserves SOLOMON_LANGUAGE
    mcpConfig.mcpServers.stage.env.SOLOMON_LANGUAGE = "vi";
    fs.writeFileSync(path.join(pluginDir, "mcp_config.json"), JSON.stringify(mcpConfig, null, 2), "utf8");
    installAntigravityPlugin({ repoRoot: root, pluginDir, noAutoUpdate: true });

    const updatedMcp = JSON.parse(fs.readFileSync(path.join(pluginDir, "mcp_config.json"), "utf8"));
    assert.equal(updatedMcp.mcpServers.stage.env.SOLOMON_LANGUAGE, "vi");
    assert.equal(updatedMcp.mcpServers.stage.env.SOLOMON_AUTO_UPDATE, "false");
    assert.match(updatedMcp.mcpServers.stage.args[0], /server[/\\]index\.mjs$/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("upsertCodexMcpConfig preserves unrelated Codex settings, comments, and other servers", () => {
  const original = [
    "# Personal Codex configuration",
    'model = "gpt-5.4"',
    "",
    "[mcp_servers.github]",
    'url = "https://api.githubcopilot.com/mcp"',
    "",
    "[mcp_servers.solomon]",
    'command = "npx"',
    'args = ["-y", "github:Shaun-le/Solomon"]',
    "",
    "[mcp_servers.solomon.env]",
    'SOLOMON_LANGUAGE = "vi"',
    'SOLOMON_AUTO_MODE = "manual"',
    "",
    "[mcp_servers.solomon_extra]",
    'command = "echo"',
  ].join("\n");

  const updated = upsertCodexMcpConfig(original, {
    command: "/usr/local/bin/node",
    args: ["/Users/demo/.solomon-plugin/scripts/launcher.mjs"],
    env: { SOLOMON_AUTO_UPDATE: "true" },
  });

  // Unrelated content preserved verbatim
  assert.match(updated, /# Personal Codex configuration/);
  assert.match(updated, /model = "gpt-5\.4"/);
  assert.match(updated, /\[mcp_servers\.github\]/);
  assert.match(updated, /\[mcp_servers\.solomon_extra\]/);

  // Only one [mcp_servers.solomon] block exists
  assert.equal((updated.match(/^\[mcp_servers\.solomon\]$/gm) || []).length, 1);
  assert.equal((updated.match(/^\[mcp_servers\.solomon\.env\]$/gm) || []).length, 1);

  // Previous user env preferences preserved alongside new command/args
  assert.match(updated, /command = "\/usr\/local\/bin\/node"/);
  assert.match(updated, /SOLOMON_LANGUAGE = "vi"/);
  assert.match(updated, /SOLOMON_AUTO_MODE = "manual"/);
  assert.match(updated, /SOLOMON_AUTO_UPDATE = "true"/);
});

test("installCodex registers config.toml with backup and installs $solomon skill", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "solomon-codex-"));
  const configPath = path.join(tmp, ".codex", "config.toml");
  const skillDir = path.join(tmp, ".codex", "skills", "solomon");
  const agentsSkillPath = path.join(tmp, ".agents", "skills", "solomon", "SKILL.md");

  try {
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    fs.writeFileSync(configPath, 'model = "gpt-5.4"\n', "utf8");

    const res = installCodex({
      repoRoot: root,
      configPath,
      skillDir,
      agentsSkillPath,
      installAgentsSkill: true,
    });

    assert.equal(res.dryRun, false);
    assert.ok(fs.existsSync(`${configPath}.bak`));
    const toml = fs.readFileSync(configPath, "utf8");
    assert.match(toml, /model = "gpt-5\.4"/);
    assert.match(toml, /\[mcp_servers\.solomon\]/);
    assert.match(toml, /SOLOMON_HOST = "codex"/);
    assert.match(toml, /SOLOMON_AUTO_MODE = "manual"/);
    assert.match(toml, /SOLOMON_LANGUAGE = "en"/);
    assert.match(toml, /scripts[/\\\\]+launcher\.mjs/);
    assert.ok(fs.existsSync(path.join(skillDir, "SKILL.md")));
    assert.ok(fs.existsSync(agentsSkillPath));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("Codex plugin manifest (.codex-plugin/plugin.json and .mcp.json) is valid", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, ".codex-plugin", "plugin.json"), "utf8"));
  const mcp = JSON.parse(fs.readFileSync(path.join(root, ".mcp.json"), "utf8"));

  assert.equal(manifest.name, "solomon");
  assert.equal(manifest.skills, "./skills/");
  assert.equal(manifest.mcpServers, "./.mcp.json");
  assert.ok(fs.existsSync(path.join(root, manifest.skills, "solomon", "SKILL.md")));
  assert.ok(mcp.mcpServers.solomon);
  assert.equal(mcp.mcpServers.solomon.command, "npx");
  assert.equal(mcp.mcpServers.solomon.env.SOLOMON_HOST, "codex");
  assert.equal(mcp.mcpServers.solomon.env.SOLOMON_AUTO_MODE, "manual");

  const mcpb = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
  assert.equal(mcpb.server.mcp_config.env.SOLOMON_HOST, "claude");
  assert.equal(mcpb.user_config.auto_mode.default, "manual");
  assert.ok(mcpb.platforms.includes("win32"));
});

test("scripts/install.sh has valid bash syntax and supports Windows Git Bash paths", () => {
  const installShPath = path.join(root, "scripts", "install.sh");
  const scriptText = fs.readFileSync(installShPath, "utf8");

  assert.match(scriptText, /cygpath -m/);
  assert.match(scriptText, /AppData\/Roaming\/Claude/);
  assert.match(scriptText, /APPDATA/);

  if (process.platform !== "win32") {
    execFileSync("bash", ["-n", installShPath], { stdio: "pipe" });
  }
});
