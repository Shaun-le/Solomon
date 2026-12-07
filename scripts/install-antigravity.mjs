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
- **Mandatory workflow confirmation before running (no auto-run mode)**: \`summon_stage\` ALWAYS prepares the Stage in \`status: "ready"\` — there is no auto-run or skip-confirmation mode. NEVER call \`start_stage_run\` or \`step_complete\` in the same turn as \`summon_stage\`. Because the Stage card already displays the full workflow overview (name, mode, sequential/parallel waves, agents, roles, and tasks) and hides it once **Run** is clicked, do NOT repeat a long squad dump in chat — STOP with 1–2 concise sentences asking the user to confirm the workflow and whether they want to add or adjust anything (in chat via \`update_run_team\` or visually in \`Customize\`) before clicking **Run**. If they ask to add/edit anything before running, update the staged run in-place via \`update_run_team\` (stays \`ready\`) and confirm again.
- **Deep multi-wave graph design & auto-parallelism on plain \`/solomon <goal>\`**: Users only need to write \`/solomon <goal>\` — never require them to pass \`graph\` or ask for parallelism manually. When running an installed workflow, Solomon automatically schedules parallel waves whenever the workflow's mode or \`graph.edges\` branches. When designing an ad-hoc squad (or \`/solomon create\`), avoid shallow flat fan-outs on complex research, strategy, business, product, or engineering goals: build a **deep 3–4 wave DAG** (\`mode: "graph"\`, 5–7 specialized agents, explicit \`graph.edges\` with \`__input__\`, inter-wave edges, skip-edges, and \`__output__\`):
  - **Wave 1 (Parallel Orthogonal Discovery — 2–3 agents)**: Assign distinct non-overlapping \`prior_lens\` and concrete \`output_hint\` so branches surface deep evidence & verifiable \`claims\` instead of generic overlapping advice.
  - **Wave 2 (Isolated Red-Team / Audit / Judge — 1–2 agents)**: Include \`is_critic: true\` (Red-Team/Fact-Checker/Risk-Auditor running isolated with Claim Attack Queue & blocker/major \`issues\`) and/or \`is_judge: true\` (Pairwise Evaluator) wired after Wave 1 to stress-test assumptions and catch blind spots.
  - **Wave 3 (Chief Synthesizer — \`is_synthesizer: true\`)**: Wire both Wave-2 critiques AND Wave-1 skip-edges into the Synthesizer so it reconciles original evidence with red-team findings, drops falsified claims, and produces a concrete blueprint (+ optional Wave 4 QA/execution, deterministic \`verifiers\`, \`rubric\`, or \`approval_after\`). Keep simple/narrow tasks lean (3–4 agents), and use \`debate\`, \`explore_prune\`, \`critic_loop\`, \`auto_router\`, or \`pipeline\` when they fit better.
- **True Parallel Subagent Conductor (\`invoke_subagent\`)**: Whenever a Solomon wave returns \`parallel_briefs\` (\`>= 2\` agents, e.g. \`graph\`, \`debate\`, \`explore_prune\`, or parallel \`auto_router\` specialists) OR \`isolation.required === true\` (\`critique\`, \`audit\`, \`pairwise_judge\`, \`rebuttal\`), act as the **Conductor** instead of self-roleplaying in the main thread:
  - Launch ALL agents in \`parallel_briefs\` **concurrently in ONE turn** via \`invoke_subagent\`, passing each agent's \`SUBAGENT_PROMPT\` (\`subagent_prompt\`) **verbatim** as \`Prompt\` (\`Role\`: \`<agent_name> — <role>\`, \`TypeName\`: \`"research"\` for read-only analysis/critique or \`"self"\` when file edits/commands are required; add \`Workspace: "share"\` when multiple agents edit files concurrently).
  - After launching the parallel batch, **stop calling tools** to wait for reactive wakeup messages (never poll). As each subagent returns JSON, parse its fields (\`speech\`, \`output\`, and phase fields) and immediately submit \`step_complete\` for that \`agent_id\` so its SoloBot turns \`done\` live on the Stage.
  - **Anti-Duplicate-Spawn**: When \`step_complete\` returns \`wave_status: "waiting_siblings"\`, NEVER spawn duplicate subagents for remaining running siblings — stop calling tools and wait for their replies. When \`step_complete\` returns \`wave_status: "retry_agent"\`, retry ONLY \`retry_agent_id\` (via \`send_message\` or a single retry subagent).
  - Lightweight control turns (\`preflight\`, \`route\`) may run inline via \`step_complete\`.
- **Clean resume on Run / Approval**: ONLY after the user clicks **Run** (sending \`Run\` / \`Chạy\`), explicitly confirms in chat, or clicks **Approve** / **Revise** on an approval gate, immediately call \`start_stage_run(run_id?, user_confirmed: true)\` (you may omit \`run_id\` to target the latest active run, including any Canvas edits) and execute every remaining wave via isolated subagents + \`step_complete\` until \`completed\`.
- **Zero pre-installed workflows & strict user confirmation before saving**: Solomon ships with no built-in workflows. Only save a workflow via \`save_team(..., user_confirmed: true)\` when the user EXPLICITLY asks to create/install/save one (e.g. \`/solomon create ...\`) or explicitly replies yes after being asked. When running \`summon_stage\` without a saved workflow, compose a tailored \`custom_agents\` squad (3–4 agents for narrow tasks, or a deep 5–7 agent 3–4 wave DAG with explicit \`graph.edges\` for complex goals — never call \`save_team\` up front) and ALWAYS pause in \`ready\` confirmation state before running. After ANY run completes with an unsaved or modified workflow, **NEVER call \`save_team\` automatically** (never in the same turn as \`step_complete\`); instead, present the final answer, properly ask the user in their language whether they want to save the workflow for reuse (suggesting a clear name and asking about default or overwrite vs save-as-new options), **STOP**, and wait for their explicit reply before calling \`save_team(..., user_confirmed: true)\`.
- **Match user language**: Always compose agent names, roles, prompts, \`speech\` labels, and \`output\` in the language of the user's question (Vietnamese if asked in Vietnamese, English if asked in English).
- **Clean stage updates**: When stepping through agents via \`step_complete\`, keep \`speech\` to a brief 2–5 word activity phrase and put the full substantive work in \`output\`.
- **Silent memory**: Do not announce or dump Solomon's background Knowledge Graph unless the user explicitly asks or invokes \`/solomon memory\` / \`/solomon forget\`.
`;

const PLUGIN_README_MD = `# Solomon — Multi-Agent Stage

Minimalist animated multi-agent stage and visual workflow canvas inside Google Antigravity (isolated local data in \`~/.solomon/antigravity/\`).

## Quick Commands (\`/solomon\` or \`@solomon\`)

- \`/solomon <goal>\` or \`@solomon <goal>\` — prepare your workflow (or ad-hoc squad) to review, confirm, and optionally add/edit before clicking \`Run\`
- \`/solomon create <description>\` — design and install a custom multi-agent workflow via chat
- \`/solomon debate <topic>\` — run a multi-perspective Debate Council (\`debate\` mode)
- \`/solomon loop <task>\` — run a scored Critic–Refiner loop (\`critic_loop\` mode)
- \`/solomon explore <goal>\` — run Explore-Prune divergence, pairwise judging & crossover
- \`/solomon graph <goal>\` — run parallel DAG branches converging to a synthesis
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

function samePath(a, b) {
  const normA = path.resolve(a);
  const normB = path.resolve(b);
  return process.platform === "win32" ? normA.toLowerCase() === normB.toLowerCase() : normA === normB;
}

const isDirectRun = Boolean(process.argv[1]) && samePath(process.argv[1], fileURLToPath(import.meta.url));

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
