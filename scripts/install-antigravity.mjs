#!/usr/bin/env node
/**
 * Installer for Google Antigravity — packages Solomon as a native Antigravity Plugin
 * at ~/.gemini/config/plugins/solomon/ (auto-discovered by Antigravity without restart).
 *
 * Bundle layout:
 *   ~/.gemini/config/plugins/solomon/
 *   ├── plugin.json
 *   ├── mcp_config.json        (server "stage" -> namespaced "solomon_stage")
 *   ├── skills/solomon/SKILL.md
 *   ├── rules/AGENTS.md
 *   ├── assets/icon.png
 *   └── README.md
 *
 * Usage:
 *   node scripts/install-antigravity.mjs [--dry-run] [--no-auto-update] [--dir <path>]
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultRoot = path.resolve(__dirname, "..");

export const ANTIGRAVITY_RULES_MD = `# Solomon Multi-Agent Stage

When the \`solomon_stage\` MCP server is connected, honor these behaviors cleanly:

- **Explicit trigger only (\`/solomon\` or \`@solomon\`)**: By default (\`auto_mode = manual\`), NEVER auto-trigger Solomon on ordinary prompts. Only invoke Solomon MCP tools when the user explicitly writes \`/solomon\` or \`@solomon\` (case-insensitive) or explicitly asks to use Solomon. Honor \`/solomon\` / \`@solomon\` immediately even in \`manual\` mode.
- **Preview before running**: When summoned via \`summon_stage\`, open the stage in \`ready\` state (\`auto_start: false\`, the default) FIRST. Briefly present the proposed multi-agent system (agents, roles, responsibilities, and sequential/parallel execution flow) so the user can review or customize in Canvas (\`Customize\`) or chat. Do NOT run \`step_complete\` until the user clicks **Run** or confirms in chat.
- **Zero pre-installed workflows & save after completion**: Solomon ships with no built-in workflows. When the user asks to create or install a workflow in chat, design tailored agents and save them with \`save_team\`. When running \`summon_stage\` before any workflow is installed, compose 2–5 tailored \`custom_agents\` on the fly, present them for review first, and after the task completes concisely ask the user whether they would like to save this workflow via \`save_team\` for future reuse.
- **Match user language**: Always compose agent names, roles, prompts, preview summaries, \`speech\` labels, and \`output\` in the language of the user's question (Vietnamese if asked in Vietnamese, English if asked in English).
- **Clean stage updates**: When stepping through agents via \`step_complete\`, keep \`speech\` to a brief 2–5 word activity phrase and put the full substantive work in \`output\`.
- **Silent memory**: Do not announce or dump Solomon's background Knowledge Graph unless the user explicitly asks or invokes \`/solomon memory\` / \`/solomon forget\`.
`;

const PLUGIN_README_MD = `# Solomon — Multi-Agent Stage

Minimalist animated multi-agent stage and visual workflow canvas inside Google Antigravity (isolated local data in \`~/.solomon/antigravity/\`).

## Quick Commands (\`/solomon\` or \`@solomon\`)

- \`/solomon <goal>\` or \`@solomon <goal>\` — prepare your workflow (or ad-hoc squad) for review before clicking \`Run\`
- \`/solomon create <description>\` — design and install a custom multi-agent workflow via chat
- \`/solomon debate <topic>\` — prepare a multi-perspective Debate Council (\`debate\` mode)
- \`/solomon loop <task>\` — prepare a scored Critic–Refiner loop (\`critic_loop\` mode)
- \`/solomon explore <goal>\` — prepare Explore-Prune divergence, pairwise judging & crossover
- \`/solomon graph <goal>\` — prepare parallel DAG branches converging to a synthesis
- \`/solomon studio\` — open the visual Workflow Canvas customizer

You can also open **Solomon Stage** or **Solomon Canvas** from Antigravity's Side Pane (\`+\` menu) or Left Sidebar.
`;

export function defaultAntigravityPluginDir(homeDir = os.homedir()) {
  if (process.env.SOLOMON_ANTIGRAVITY_PLUGIN_DIR) {
    return path.resolve(process.env.SOLOMON_ANTIGRAVITY_PLUGIN_DIR);
  }
  return path.join(homeDir, ".gemini", "config", "plugins", "solomon");
}

export function buildAntigravityPluginManifest(version = "2.0.0") {
  return {
    name: "solomon",
    displayName: "Solomon — Multi-Agent Stage",
    description:
      "Minimalist animated multi-agent stage and visual workflow canvas (MCP Server + MCP App) with parallel graphs, debate councils, critic-refiner loops, and custom SoloBots squads.",
    version,
    author: "Lê Hữu Lợi",
    homepage: "https://github.com/Shaun-le/Solomon",
    repository: "https://github.com/Shaun-le/Solomon",
    logo: "assets/icon.png",
    suggestedPrompts: [
      "/solomon create A 3-agent code review workflow with Architect, Security Reviewer, and QA",
      "/solomon debate Should we build a monolith or microservices first?",
      "/solomon studio",
    ],
  };
}

export function installAntigravityPlugin({
  repoRoot = defaultRoot,
  pluginDir = defaultAntigravityPluginDir(),
  nodePath = process.execPath,
  dryRun = false,
  noAutoUpdate = false,
  autoMode = null,
} = {}) {
  const launcherEntry = path.join(repoRoot, "scripts", "launcher.mjs");
  const serverEntry = path.join(repoRoot, "server", "index.mjs");
  const skillSrc = path.join(repoRoot, "skills", "solomon", "SKILL.md");
  const iconSrc = path.join(repoRoot, "icon.png");
  const pkgPath = path.join(repoRoot, "package.json");

  let version = "2.0.0";
  if (fs.existsSync(pkgPath)) {
    try {
      version = JSON.parse(fs.readFileSync(pkgPath, "utf8")).version || version;
    } catch {
      // Keep default version
    }
  }

  const mcpConfigPath = path.join(pluginDir, "mcp_config.json");
  let prevEnv = {};
  if (fs.existsSync(mcpConfigPath)) {
    try {
      const existing = JSON.parse(fs.readFileSync(mcpConfigPath, "utf8"));
      const existingServer = existing?.mcpServers?.stage || existing?.mcpServers?.solomon;
      if (existingServer && typeof existingServer.env === "object" && existingServer.env) {
        prevEnv = existingServer.env;
      }
    } catch {
      prevEnv = {};
    }
  }

  const entryPoint = noAutoUpdate ? serverEntry : launcherEntry;
  const nextEnv = {
    SOLOMON_HOST: "antigravity",
    SOLOMON_AUTO_MODE: "manual",
    SOLOMON_LANGUAGE: "en",
    ...prevEnv,
  };
  if (!nextEnv.SOLOMON_HOST) nextEnv.SOLOMON_HOST = "antigravity";
  if (autoMode && ["manual", "smart", "always"].includes(autoMode)) {
    nextEnv.SOLOMON_AUTO_MODE = autoMode;
  }
  if (noAutoUpdate) {
    nextEnv.SOLOMON_AUTO_UPDATE = "false";
  } else if (!("SOLOMON_AUTO_UPDATE" in prevEnv)) {
    nextEnv.SOLOMON_AUTO_UPDATE = "true";
  }

  const pluginJson = buildAntigravityPluginManifest(version);
  const mcpConfig = {
    mcpServers: {
      stage: {
        command: nodePath,
        args: [entryPoint],
        env: nextEnv,
      },
    },
  };

  if (dryRun) {
    return {
      dryRun: true,
      pluginDir,
      pluginJson,
      mcpConfig,
    };
  }

  fs.mkdirSync(path.join(pluginDir, "skills", "solomon"), { recursive: true });
  fs.mkdirSync(path.join(pluginDir, "rules"), { recursive: true });
  fs.mkdirSync(path.join(pluginDir, "assets"), { recursive: true });

  fs.writeFileSync(
    path.join(pluginDir, "plugin.json"),
    JSON.stringify(pluginJson, null, 2) + "\n",
    "utf8"
  );
  fs.writeFileSync(
    mcpConfigPath,
    JSON.stringify(mcpConfig, null, 2) + "\n",
    "utf8"
  );
  if (fs.existsSync(skillSrc)) {
    fs.copyFileSync(skillSrc, path.join(pluginDir, "skills", "solomon", "SKILL.md"));
  }
  fs.writeFileSync(path.join(pluginDir, "rules", "AGENTS.md"), ANTIGRAVITY_RULES_MD, "utf8");
  fs.writeFileSync(path.join(pluginDir, "README.md"), PLUGIN_README_MD, "utf8");
  if (fs.existsSync(iconSrc)) {
    fs.copyFileSync(iconSrc, path.join(pluginDir, "assets", "icon.png"));
  }

  return {
    dryRun: false,
    pluginDir,
    pluginJson,
    mcpConfig,
  };
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const noAutoUpdate = args.includes("--no-auto-update");
  const dirIdx = args.indexOf("--dir");
  const modeIdx = args.indexOf("--auto-mode");
  const pluginDir =
    dirIdx >= 0 && args[dirIdx + 1] ? path.resolve(args[dirIdx + 1]) : defaultAntigravityPluginDir();
  const autoMode = modeIdx >= 0 && args[modeIdx + 1] ? args[modeIdx + 1] : null;

  const res = installAntigravityPlugin({ pluginDir, dryRun, noAutoUpdate, autoMode });
  if (dryRun) {
    console.log(`Target Antigravity Plugin: ${res.pluginDir}`);
    console.log("plugin.json:");
    console.log(JSON.stringify(res.pluginJson, null, 2));
    console.log("mcp_config.json:");
    console.log(JSON.stringify(res.mcpConfig, null, 2));
  } else {
    console.log(
      `Installed Solomon Antigravity plugin (${noAutoUpdate ? "static" : "auto-sync"}) -> ${res.pluginDir}`
    );
    console.log("Antigravity auto-discovers plugins immediately (no restart required for new plugins).");
    console.log("Type /solomon <goal> or open Solomon Stage / Solomon Canvas from the Side Pane '+' menu.");
  }
}
