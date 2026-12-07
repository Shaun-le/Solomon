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
 * Supported forms (all summoning commands ALWAYS open in `ready` state for workflow confirmation before Run):
 * - `/solomon <goal>` or `@solomon <goal>` -> prepare default workflow (or ad-hoc squad) in `ready` state so the user can confirm, add/adjust anything, and click Run
 * - `/solomon create|new|setup|install [description]` -> design & install a workflow via chat
 * - `/solomon debate|loop|explore|router|graph|pipeline <goal>` -> prepare squad in that mode in `ready` state for confirmation before Run
 * - `/solomon @<team_id> <goal>` -> prepare specific user-installed workflow in `ready` state for confirmation before Run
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
 *   auto_start?: false,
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

  // Legacy/optional action prefixes (`plan`, `ready`, `draft`, `run`, `now`) all require workflow confirmation first (`auto_start: false`).
  if (cmd === "plan" || cmd === "ready" || cmd === "draft" || cmd === "now" || cmd === "run") {
    if (!rest) return { action: cmd === "now" || cmd === "run" ? "help" : "studio" };
    const inner = parseTarget(rest);
    if (!inner.goal) {
      if (inner.team_id) return { action: "studio", team_id: inner.team_id };
      if (inner.mode) return { action: "create", mode: inner.mode };
      return { action: cmd === "now" || cmd === "run" ? "help" : "studio" };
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
        "Design a deep, high-rigor Solomon multi-agent workflow based on the user's description and install it via `save_team(..., user_confirmed: true)` (for complex goals, design a 3–4 wave DAG with 4–7 agents: Wave 1 parallel specialists with orthogonal `prior_lens` & `output_hint` -> Wave 2 isolated `is_critic`/`is_judge` red-team/audit layer -> Wave 3 `is_synthesizer` wired with both Wave-2 critiques and Wave-1 skip-edges via explicit `graph.edges`, plus optional `rubric`/`verifiers`/`approval_after` and matching SoloBots visuals).",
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
    const stageAction =
      "to prepare the workflow in `ready` state (MANDATORY confirmation before running — do NOT call `start_stage_run` or `step_complete` yet): STOP and ask the user to confirm the workflow and whether they want to add or adjust anything (via chat `update_run_team` or Canvas `Customize`) before clicking `Run` (on MCP App hosts keep your reply to 1–2 concise lines since the Stage card already displays the full squad & waves; on terminal-only CLIs briefly summarize the proposed agents & waves)";

    if (parsed.team_id) {
      return `Call \`summon_stage\` (team_id="${parsed.team_id}") ${stageAction} for the following request:\n\n${parsed.goal}`;
    }

    if (parsed.mode) {
      const matching = teams.filter((t) => t.mode === parsed.mode);
      const depthHint =
        parsed.mode === "graph"
          ? "Design a deep 3–4 wave DAG (4–7 agents with orthogonal `prior_lens` + `output_hint`, Wave 1 parallel discovery -> Wave 2 isolated `is_critic`/`is_judge` red-team/audit -> Wave 3 `is_synthesizer` with skip-edges from Wave 1, explicit `graph.edges` including `__input__` and `__output__`, and optional `verifiers`/`rubric`)."
          : `Compose 3–6 tailored \`custom_agents\` with \`mode="${parsed.mode}"\` matching the user's goal & language.`;
      const strategy = matching.length
        ? `You may use an existing matching workflow (${matching.map((t) => `\`@${t.id}\``).join(", ")}) or ${depthHint}`
        : `${depthHint} (No pre-installed workflow needed.)`;
      return `Call \`summon_stage\` ${stageAction}. ${strategy}\n\nGoal:\n${parsed.goal}`;
    }

    if (teams.length > 0) {
      return `Call \`summon_stage\` using the user's default workflow (or pick the best matching installed workflow) ${stageAction} for:\n\n${parsed.goal}`;
    }

    return `No workflows are installed yet. Compose tailored \`custom_agents\` matching the user's goal & language with adaptive depth: keep simple tasks lean (3–4 agents), and for complex research, strategy, business, product, or engineering goals design a **deep 3–4 wave DAG** (\`mode="graph"\`, 5–7 agents, explicit \`graph.edges\` with \`__input__\`/\`__output__\` and skip-edges): Wave 1 parallel specialists with distinct \`prior_lens\` & \`output_hint\` -> Wave 2 isolated Red-Team / Audit / Judge layer (\`is_critic: true\` and/or \`is_judge: true\`) -> Wave 3 Chief Synthesizer (\`is_synthesizer: true\`) reconciling raw Wave-1 evidence + Wave-2 critiques (+ optional Wave 4 QA/execution or \`verifiers\`/\`rubric\`). Use \`debate\`, \`explore_prune\`, \`critic_loop\`, \`auto_router\`, or \`pipeline\` when they fit better. Then call \`summon_stage\` ${stageAction}. NEVER call \`save_team\` automatically before or right after the run — after presenting the final answer, properly ask the user whether they would like to save this workflow (and preferred name / default option), STOP, and only call \`save_team(..., user_confirmed: true)\` after they explicitly confirm.\n\nGoal:\n${parsed.goal}`;
  }

  const teamLine = teams.length
    ? `Installed workflows: ${teams.map((t) => `\`@${t.id}\` (${t.name})`).join(", ")}.`
    : "Installed workflows: none yet — describe the workflow you want in chat (or run `/solomon create <description>`) to install your first one, or run `/solomon <goal>` / `@solomon <goal>` to propose an ad-hoc squad for confirmation before running.";

  return [
    "Show a concise cheat sheet of `/solomon` / `@solomon` commands (call `list_teams` if helpful):",
    "- `/solomon <goal>` or `@solomon <goal>` — prepare your workflow (or ad-hoc squad) for confirmation and optional additions before clicking `Run`",
    "- `/solomon create <description>` — design and install a custom workflow via chat (`save_team`)",
    "- `/solomon debate <topic>` — prepare a multi-perspective Debate Council (`debate` mode) for confirmation",
    "- `/solomon loop <task>` — prepare a scored Critic–Refiner loop (`critic_loop` mode) for confirmation",
    "- `/solomon explore <goal>` — prepare Explore-Prune divergence, pairwise judge & crossover (`explore_prune` mode) for confirmation",
    "- `/solomon router <goal>` — prepare a dynamic specialist router (`auto_router` mode) for confirmation",
    "- `/solomon graph <goal>` — prepare parallel DAG branches converging to a synthesis (`graph` mode) for confirmation",
    "- `/solomon @<workflow_id> <goal>` — prepare a specific installed workflow for confirmation & run",
    "- `/solomon studio [workflow_id]` — open the Visual Workflow Canvas customizer",
    "- `/solomon teams` / `/solomon view` / `/solomon stop` / `/solomon memory [topic]` / `/solomon forget [topic]`",
    teamLine,
  ].join("\n");
}
