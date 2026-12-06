import { slugify } from "./types.mjs";

/**
 * Built-in orchestration mode aliases for `/solomon ...` chat invocations.
 * Solomon ships with zero pre-installed workflows; mode shortcuts either use a
 * matching user-installed workflow or spin up a tailored ad-hoc squad on the fly.
 */
export const SLASH_MODE_ALIASES = {
  debate: "debate",
  council: "debate",
  "tranh-bien": "debate",
  loop: "critic_loop",
  critic: "critic_loop",
  "cham-diem": "critic_loop",
  explore: "explore_prune",
  "kham-pha": "explore_prune",
  tot: "explore_prune",
  router: "auto_router",
  smart: "auto_router",
  graph: "graph",
  parallel: "graph",
  pipeline: "pipeline",
};

/**
 * Parse a `/solomon ...`, `@solomon ...`, or `$solomon ...` chat command or MCP prompt input.
 *
 * Supported forms:
 * - `/solomon <goal>` or `@solomon <goal>` -> prepare default workflow (or ad-hoc squad) in `ready` preview state (`auto_start: false`) so the user sees workflow info and can edit before clicking Run
 * - `/solomon now|run [@team_id|mode] <goal>` -> skip preview and start running immediately (`auto_start: true`)
 * - `/solomon create|new|setup|install [description]` -> design & install a workflow via chat
 * - `/solomon debate|loop|explore|router|graph|pipeline <goal>` -> prepare squad in that mode in `ready` preview state (`auto_start: false`)
 * - `/solomon @<team_id> <goal>` -> prepare specific user-installed workflow in `ready` preview state (`auto_start: false`)
 * - `/solomon plan [@team_id|mode] <goal>` -> explicit alias for preview-first (`auto_start: false`)
 * - `/solomon studio [team_id]` or `/solomon canvas [team_id]` -> open Workflow Canvas
 * - `/solomon teams` or `/solomon workflows` or `/solomon list` -> list installed workflows & settings
 * - `/solomon view [run_id]` -> reopen latest or specific stage run
 * - `/solomon stop [run_id]` -> stop active run
 * - `/solomon memory [topic]` -> inspect background Knowledge Graph & Quality Rules
 * - `/solomon forget [topic]` -> forget background Knowledge Graph entries
 * - `/solomon help` or bare `/solomon` -> show command help
 *
 * @param {string} rawInput
 * @returns {{
 *   action: "summon" | "create" | "studio" | "teams" | "view" | "stop" | "memory" | "forget" | "help",
 *   goal?: string,
 *   team_id?: string,
 *   mode?: string,
 *   description?: string,
 *   auto_start?: boolean,
 *   run_id?: string,
 *   topic?: string,
 * }}
 */
export function parseSolomonCommand(rawInput) {
  let text = String(rawInput || "").trim();
  // Strip optional leading `/solomon`, `@solomon`, `$solomon`, or `solomon` prefix
  text = text.replace(/^[/\$@]?solomon(?:\s+|$)/i, "").trim();

  if (!text) {
    return { action: "help" };
  }

  const firstSpace = text.search(/\s/);
  const head = firstSpace === -1 ? text : text.slice(0, firstSpace);
  const rest = firstSpace === -1 ? "" : text.slice(firstSpace).trim();
  const cmd = head.toLowerCase();

  if (cmd === "help" || cmd === "?" || cmd === "-h" || cmd === "--help") {
    return { action: "help" };
  }

  if (cmd === "create" || cmd === "new" || cmd === "setup" || cmd === "install" || cmd === "add") {
    return rest ? { action: "create", description: rest } : { action: "create" };
  }

  if (cmd === "studio" || cmd === "canvas" || cmd === "customize" || cmd === "edit") {
    const teamId = rest ? slugify(rest.replace(/^@/, ""), "") : undefined;
    return teamId ? { action: "studio", team_id: teamId } : { action: "studio" };
  }

  if (cmd === "teams" || cmd === "workflows" || cmd === "list" || cmd === "squads") {
    return { action: "teams" };
  }

  if (cmd === "view" || cmd === "stage" || cmd === "status") {
    const runId = rest ? rest.split(/\s+/)[0] : undefined;
    return runId ? { action: "view", run_id: runId } : { action: "view" };
  }

  if (cmd === "stop" || cmd === "cancel") {
    const runId = rest ? rest.split(/\s+/)[0] : undefined;
    return runId ? { action: "stop", run_id: runId } : { action: "stop" };
  }

  if (cmd === "memory" || cmd === "mem" || cmd === "remembered") {
    return rest ? { action: "memory", topic: rest } : { action: "memory" };
  }

  if (cmd === "forget" || cmd === "clear-memory") {
    return rest ? { action: "forget", topic: rest } : { action: "forget" };
  }

  if (cmd === "now" || cmd === "run") {
    if (!rest) return { action: "help" };
    const inner = parseTarget(rest);
    if (!inner.goal) {
      if (inner.team_id) return { action: "studio", team_id: inner.team_id };
      if (inner.mode) return { action: "create", mode: inner.mode };
      return { action: "help" };
    }
    return {
      action: "summon",
      ...(inner.team_id ? { team_id: inner.team_id } : {}),
      ...(inner.mode ? { mode: inner.mode } : {}),
      goal: inner.goal,
      auto_start: true,
    };
  }

  if (cmd === "plan" || cmd === "ready" || cmd === "draft") {
    if (!rest) return { action: "studio" };
    const inner = parseTarget(rest);
    if (!inner.goal) {
      if (inner.team_id) return { action: "studio", team_id: inner.team_id };
      if (inner.mode) return { action: "create", mode: inner.mode };
      return { action: "studio" };
    }
    return {
      action: "summon",
      ...(inner.team_id ? { team_id: inner.team_id } : {}),
      ...(inner.mode ? { mode: inner.mode } : {}),
      goal: inner.goal,
      auto_start: false,
    };
  }

  const target = parseTarget(text);
  if (!target.goal) {
    if (target.team_id) return { action: "studio", team_id: target.team_id };
    if (target.mode) return { action: "create", mode: target.mode };
    return { action: "help" };
  }
  return {
    action: "summon",
    ...(target.team_id ? { team_id: target.team_id } : {}),
    ...(target.mode ? { mode: target.mode } : {}),
    goal: target.goal,
    auto_start: false,
  };
}

function parseTarget(input) {
  const clean = String(input || "").trim();
  if (!clean) return { goal: "" };

  const firstSpace = clean.search(/\s/);
  const head = firstSpace === -1 ? clean : clean.slice(0, firstSpace);
  const rest = firstSpace === -1 ? "" : clean.slice(firstSpace).trim();

  if (head.startsWith("@") && head.length > 1) {
    const teamId = slugify(head.slice(1), "");
    if (teamId) {
      return { team_id: teamId, goal: rest };
    }
  }

  const mode = SLASH_MODE_ALIASES[head.toLowerCase()];
  if (mode) {
    return { mode, goal: rest };
  }

  return { goal: clean };
}

/**
 * Build a concise prompt message instructing the host AI how to execute a parsed `/solomon` or `$solomon` command.
 * @param {string} rawInput
 * @param {Array<{ id: string, name: string, mode: string }>} [teams]
 */
export function buildSlashPromptMessage(rawInput, teams = []) {
  const parsed = parseSolomonCommand(rawInput);

  if (parsed.action === "create") {
    if (parsed.description) {
      return [
        "Design a tailored Solomon multi-agent workflow based on the user's description and install it via `save_team(..., user_confirmed: true)` (2–8 agents with crisp role-specific prompts, the best orchestration `mode` among `pipeline`, `graph`, `debate`, `critic_loop`, `explore_prune`, `auto_router`, optional `rubric`/`verifiers`/`approval_after`/`graph`, and matching SoloBots visuals).",
        `User description: ${parsed.description}`,
        "After saving, briefly summarize the installed workflow and how to invoke it with `/solomon @<id> <goal>` or tweak it visually with `/solomon studio`.",
      ].join("\n\n");
    }
    if (parsed.mode) {
      return `The user wants to set up a Solomon workflow using \`mode="${parsed.mode}"\`. Briefly ask 1–2 quick questions about their domain/roles (or propose a concrete agent lineup right away) and save it with \`save_team(..., user_confirmed: true)\` once confirmed.`;
    }
    return "The user wants to create and install a new Solomon workflow via chat. Ask 1–2 concise questions about what tasks they want help with and which agent roles or orchestration mode they prefer, then design and save the workflow using `save_team(..., user_confirmed: true)` once confirmed.";
  }

  if (parsed.action === "studio") {
    const teamHint = parsed.team_id ? ` with team_id="${parsed.team_id}"` : "";
    return `Call \`open_studio\`${teamHint} to open the interactive Solomon Workflow Canvas.`;
  }

  if (parsed.action === "teams") {
    return "Call `list_teams` and show the user's installed workflows (or, if none are installed yet, explain that they can describe any workflow in chat to install it via `save_team`).";
  }

  if (parsed.action === "view") {
    const runHint = parsed.run_id ? ` with run_id="${parsed.run_id}"` : "";
    return `Call \`view_stage\`${runHint} to reopen the current Solomon stage.`;
  }

  if (parsed.action === "stop") {
    const runHint = parsed.run_id ? ` with run_id="${parsed.run_id}"` : " for the latest active run";
    return `Call \`cancel_run\`${runHint} to stop the current Solomon stage run.`;
  }

  if (parsed.action === "memory") {
    const topicHint = parsed.topic ? ` with topic="${parsed.topic}"` : "";
    return `Call \`inspect_memory\`${topicHint} to display stored Knowledge Graph facts and learned Quality Rules.`;
  }

  if (parsed.action === "forget") {
    const topicHint = parsed.topic ? ` with topic="${parsed.topic}"` : " (omit topic to clear all)";
    return `Call \`forget_memory\`${topicHint} to clear matching entries from Solomon's silent background Knowledge Graph.`;
  }

  if (parsed.action === "summon") {
    const isPreview = parsed.auto_start !== true;
    const stageAction = isPreview
      ? "with `auto_start=false` (preview-first): do NOT run `step_complete` yet — the Stage card displays the full workflow overview (agents, roles, tasks, sequential/parallel waves) while ready and hides it automatically once the user clicks `Run` (on MCP App hosts stop with at most 1 short line; on terminal-only CLIs briefly summarize the agents & waves) and wait until they click `Run` or confirm"
      : "with `auto_start=true` and immediately execute active waves via parallel isolated subagents (or inline on Claude Desktop) + `step_complete` without pausing for `Run` or narrating turns in chat, then present the final answer once completed (matching the user's question language)";
    const autoParam = isPreview ? "auto_start=false" : "auto_start=true";

    if (parsed.team_id) {
      return `Call \`summon_stage\` (team_id="${parsed.team_id}", ${autoParam}) ${stageAction} for the following request:\n\n${parsed.goal}`;
    }

    if (parsed.mode) {
      const matching = teams.filter((t) => t.mode === parsed.mode);
      const strategy = matching.length
        ? `You may use an existing matching workflow (${matching.map((t) => `\`@${t.id}\``).join(", ")}) or compose 2–5 tailored \`custom_agents\` with \`mode="${parsed.mode}"\` matching the user's goal & language.`
        : `Compose 2–5 tailored \`custom_agents\` with \`mode="${parsed.mode}"\` matching the user's goal & language (no pre-installed workflow needed).`;
      return `Call \`summon_stage\` (${autoParam}) ${stageAction}. ${strategy}\n\nGoal:\n${parsed.goal}`;
    }

    if (teams.length > 0) {
      return `Call \`summon_stage\` (${autoParam}) using the user's default workflow (or pick the best matching installed workflow) ${stageAction} for:\n\n${parsed.goal}`;
    }

    return `No workflows are installed yet. Compose 2–5 tailored \`custom_agents\` matching the user's goal & language, and automatically choose the best orchestration topology based on task dependencies (prefer parallel \`mode="graph"\` with \`graph.edges\`, \`debate\`, or \`explore_prune\` whenever roles/perspectives are independent; use \`critic_loop\` for iterative polishing, \`auto_router\` for specialist triage, or \`pipeline\` only when steps are strictly sequential), then call \`summon_stage\` (${autoParam}) ${stageAction}. NEVER call \`save_team\` automatically before or right after the run — after presenting the final answer, properly ask the user whether they would like to save this workflow (and preferred name / default option), STOP, and only call \`save_team(..., user_confirmed: true)\` after they explicitly confirm.\n\nGoal:\n${parsed.goal}`;
  }

  const teamLine = teams.length
    ? `Installed workflows: ${teams.map((t) => `\`@${t.id}\` (${t.name})`).join(", ")}.`
    : "Installed workflows: none yet — describe the workflow you want in chat (or run `/solomon create <description>`) to install your first one, or run `/solomon <goal>` / `@solomon <goal>` to preview an instant ad-hoc squad before running.";

  return [
    "Show a concise cheat sheet of `/solomon` / `@solomon` commands (call `list_teams` if helpful):",
    "- `/solomon <goal>` or `@solomon <goal>` — open your workflow (or ad-hoc squad) in `ready` preview state to review/edit before clicking `Run` (`auto_start: false`)",
    "- `/solomon now <goal>` — skip preview and run immediately until the final result (`auto_start: true`)",
    "- `/solomon create <description>` — design and install a custom workflow via chat (`save_team`)",
    "- `/solomon debate <topic>` — prepare a multi-perspective Debate Council (`debate` mode)",
    "- `/solomon loop <task>` — prepare a scored Critic–Refiner loop (`critic_loop` mode)",
    "- `/solomon explore <goal>` — prepare Explore-Prune divergence, pairwise judge & crossover (`explore_prune` mode)",
    "- `/solomon router <goal>` — prepare a dynamic specialist router (`auto_router` mode)",
    "- `/solomon graph <goal>` — prepare parallel DAG branches converging to a synthesis (`graph` mode)",
    "- `/solomon @<workflow_id> <goal>` — prepare a specific installed workflow for review & run",
    "- `/solomon studio [workflow_id]` — open the Visual Workflow Canvas customizer",
    "- `/solomon teams` / `/solomon view` / `/solomon stop` / `/solomon memory [topic]` / `/solomon forget [topic]`",
    teamLine,
  ].join("\n");
}
