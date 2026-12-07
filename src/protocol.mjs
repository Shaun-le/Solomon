import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveExecutionStrategy } from "./engine.mjs";
import { MEMORY_NODE_TYPES, MEMORY_RELATIONS } from "./memory.mjs";
import {
  CLAIM_BASES,
  CLAIM_RISKS,
  CLAIM_VERDICTS,
  ISSUE_SEVERITIES,
  ISSUE_STATUSES,
} from "./quality.mjs";
import { buildSlashPromptMessage } from "./slash.mjs";
import { VERIFIER_KINDS } from "./verifier.mjs";
import {
  AUTO_MODES,
  BOT_ACCESSORIES,
  BOT_CASTS,
  BOT_HEADS,
  BOT_PROPS,
  EXECUTION_MODES,
  LANGUAGES,
  LOGO_THEMES,
  OUTFIT_PIECES,
  OUTFIT_SETS,
  STAGE_THEMES,
  TEAM_MODES,
} from "./types.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const SERVER_VERSION = "2.0.0";
export const SUPPORTED_PROTOCOL_VERSIONS = [
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
];
export const STAGE_URI = "ui://solomon/stage";
export const STAGE_MIME = "text/html;profile=mcp-app";

export class McpError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function loadStageHtml(overridePath) {
  const candidates = [
    overridePath,
    path.join(__dirname, "stage.html"),
    path.join(__dirname, "ui", "stage.html"),
  ].filter(Boolean);
  for (const file of candidates) {
    if (fs.existsSync(file)) {
      return fs.readFileSync(file, "utf8");
    }
  }
  throw new McpError(-32002, "Solomon stage UI HTML not found.");
}

function buildConductorInstructionBlock(strategy) {
  if (strategy.mode === "inline") {
    return [
      "EXECUTION STRATEGY = INLINE (single-thread host):",
      "- Execute each active agent turn faithfully in sequence via `step_complete` following its `instructions` and topology-isolated `prior_handoffs`.",
      "- On parallel waves (`parallel_briefs`), reason independently for each branch without copying sibling views and submit `step_complete` for each `agent_id`.",
    ].join("\n");
  }

  if (strategy.adapter === "antigravity") {
    return [
      "PARALLEL SUBAGENT CONDUCTOR (ANTIGRAVITY — TRUE CONCURRENCY & CONTEXT ISOLATION):",
      "- On Google Antigravity, YOU act as the **Conductor** — do NOT self-roleplay parallel branches or adversarial critique/judge turns in the main chat thread.",
      "- Whenever a wave has `parallel_briefs` (`>= 2` agents, e.g. `graph`, `debate`, `explore_prune`) OR `isolation.required === true` (`critique`, `audit`, `pairwise_judge`, `rebuttal`), launch **isolated subagents concurrently in ONE turn** via `invoke_subagent`:",
      "  - Pass each agent's `subagent_prompt` **verbatim** as `Prompt` (NEVER add sibling outputs or extra chat history — this guarantees real Transformer-level context isolation).",
      "  - Set `Role` to `<agent_name> — <role>` and `TypeName` to `\"research\"` for read-only analysis/debate/review or `\"self\"` when file edits/commands are needed (pass `Workspace: \"share\"` if multiple coding agents edit files concurrently).",
      "  - After invoking all parallel subagents in that turn, **STOP calling tools** so Antigravity wakes you reactively as each subagent completes (never poll).",
      "- As EACH subagent replies, parse its JSON fields (`speech`, `output`, plus any phase fields like `rubric_scores`, `issues`, `claims`, `pairwise_comparisons`, `calculations`) and immediately call `step_complete(run_id, agent_id, ...)` so its SoloBot updates live on the Stage.",
      "- **ANTI-DUPLICATE-SPAWN RULE**: When `step_complete` returns `wave_status: \"waiting_siblings\"`, NEVER spawn duplicate subagents for the remaining sibling agents — simply stop calling tools and wait for the already-running subagents to finish.",
      "- **TARGETED VERIFIER RETRY**: When `step_complete` returns `wave_status: \"retry_agent\"`, retry ONLY `retry_agent_id` (via `send_message` to that subagent or a single new subagent with the verifier error feedback) without touching running siblings.",
      "- Lightweight control turns (`preflight`, `route`) may run inline via `step_complete` for minimal latency.",
    ].join("\n");
  }

  if (strategy.adapter === "claude-code") {
    return [
      "PARALLEL SUBAGENT CONDUCTOR (CLAUDE CODE — TRUE CONCURRENCY & CONTEXT ISOLATION):",
      "- On Claude Code, YOU act as the **Conductor** — do NOT self-roleplay parallel branches or adversarial critique/judge turns in the main thread.",
      "- Whenever a wave has `parallel_briefs` (`>= 2` agents) OR `isolation.required === true` (`critique`, `audit`, `pairwise_judge`, `rebuttal`), invoke the `Agent` tool **concurrently in ONE turn** for every agent in the wave:",
      "  - Pass each agent's `subagent_prompt` **verbatim** as the prompt (do NOT inject sibling outputs — this guarantees true context window isolation).",
      "  - For concurrent coding agents that modify repository files in parallel, pass `isolation: \"worktree\"`.",
      "- Parse each subagent's returned JSON (`speech`, `output`, plus any phase fields) and submit `step_complete(run_id, agent_id, ...)` for each completed `agent_id`.",
      "- **ANTI-DUPLICATE-SPAWN RULE**: If `step_complete` returns `wave_status: \"waiting_siblings\"` while background subagents are still running, NEVER spawn duplicate subagents — only wait and submit `step_complete` as remaining subagents finish.",
      "- **TARGETED VERIFIER RETRY**: On `wave_status: \"retry_agent\"`, retry ONLY `retry_agent_id` with the verifier error feedback.",
      "- Lightweight control turns (`preflight`, `route`) may run inline via `step_complete`.",
    ].join("\n");
  }

  if (strategy.adapter === "codex") {
    return [
      "PARALLEL SUBAGENT CONDUCTOR (CODEX — TRUE CONCURRENCY & CONTEXT ISOLATION):",
      "- On OpenAI Codex, act as the **Conductor** whenever multi-agent subagents (`spawn_agent` / `wait`) are available in this session:",
      "  - For any wave with `parallel_briefs` (`>= 2` agents) OR `isolation.required === true` (`critique`, `audit`, `pairwise_judge`, `rebuttal`), launch all active agents **concurrently in ONE turn** via `spawn_agent`, passing each agent's `subagent_prompt` **verbatim** (zero sibling leakage).",
      "  - Call `wait` for the spawned agent IDs, parse each returned JSON (`speech`, `output`, and phase fields), and submit `step_complete(run_id, agent_id, ...)` for each `agent_id`.",
      "  - **ANTI-DUPLICATE-SPAWN RULE**: On `wave_status: \"waiting_siblings\"`, NEVER spawn duplicate subagents for siblings that are already running.",
      "  - **TARGETED VERIFIER RETRY**: On `wave_status: \"retry_agent\"`, retry ONLY `retry_agent_id`.",
      "- If `spawn_agent` is disabled in the current Codex session, fall back cleanly to inline execution via `step_complete` while respecting each brief's isolated `prior_handoffs`.",
    ].join("\n");
  }

  return [
    "PARALLEL SUBAGENT CONDUCTOR (AUTO-ADAPTIVE):",
    "- If your host provides a native isolated subagent tool (Antigravity `invoke_subagent`, Claude Code `Agent`, Codex `spawn_agent`), act as the **Conductor**: dispatch all agents in `parallel_briefs` (and `isolation.required === true` turns like `critique` / `audit` / `pairwise_judge` / `rebuttal`) concurrently in ONE turn by passing each item's `subagent_prompt` **verbatim**, then parse returned JSON and submit `step_complete` for each `agent_id`.",
    "- On `wave_status: \"waiting_siblings\"`, NEVER duplicate-spawn already-running siblings; wait for their replies and submit `step_complete`. On `wave_status: \"retry_agent\"`, retry ONLY `retry_agent_id`.",
    "- On single-thread chat hosts without subagents (e.g. Claude Desktop), execute turns directly inline via `step_complete`.",
  ].join("\n");
}

function buildInstructions(store, clientInfo = null) {
  const settings = store.getSettings();
  const strategy = resolveExecutionStrategy({
    host: store.host,
    settings,
    clientName: clientInfo?.name || "",
  });
  const teams = store.listTeams();
  const defaultTeam =
    (settings.default_team && teams.find((t) => t.id === settings.default_team)) ||
    teams[0] ||
    null;
  const teamLines = teams.length
    ? teams
        .map((t) => `- \`${t.id}\` (${t.name}, mode: ${t.mode}, ${t.agents.length} agents): ${t.description}`)
        .join("\n")
    : "- (None installed yet — Solomon ships with zero pre-installed workflows. Users create and install their own workflows conversationally in chat via `save_team` or visually in Canvas.)";

  let triggerPolicy;
  if (settings.auto_mode === "always") {
    triggerPolicy =
      "AUTO-STAGE MODE = ALWAYS: Unless the user explicitly asks for a quick direct reply without agents, call `summon_stage` first for every user question to prepare the workflow on stage for user confirmation (never auto-running before confirmation).";
  } else if (settings.auto_mode === "smart") {
    triggerPolicy =
      "AUTO-STAGE MODE = SMART: Proactively call `summon_stage` whenever the user's request benefits from multiple perspectives, analysis, planning, brainstorming, writing/editing, architecture/code design, review, comparison, or decision-making, preparing the workflow for user confirmation before running. Skip the stage for trivial greetings, 1-line factual lookups, or tiny clarifications.";
  } else {
    triggerPolicy =
      "AUTO-STAGE MODE = MANUAL (default): NEVER auto-trigger or summon Solomon on ordinary messages. ONLY invoke Solomon tools when the user explicitly writes `/solomon`, `@solomon`, or `$solomon` (or explicitly asks for Solomon by name).";
  }

  return [
    "Solomon is a minimalist multi-agent stage & Quality Engine plugin for MCP hosts (Claude Desktop, Claude Code, Google Antigravity, OpenAI Codex). Each host keeps its own isolated local data directory. On subagent-capable hosts (Antigravity, Claude Code, Codex), Solomon runs true parallel waves & isolated contexts via native host subagents; on chat-only hosts (Claude Desktop), the host AI executes turns inline while Solomon orchestrates the flow (Pipeline, Parallel Graph Waves, Blind Debate Council, Rubric-Gated Critic-Refiner Loop, Explore-Prune Tournament, Auto-Router, Pre-Flight Ambiguity Gate, Deterministic Verifiers, Human Approval Gates) and renders the animated SoloBots stage right in the conversation (or via the companion Local Web Stage for terminal clients).",
    "",
    triggerPolicy,
    `Default workflow: ${defaultTeam ? `\`${defaultTeam.id}\`` : "(none installed yet — compose ad-hoc `custom_agents` on the fly)"}. Execution mode: \`${strategy.mode}\` (adapter: \`${strategy.adapter}\`). UI fallback language: \`${settings.language}\` (agent language always follows the user's question). Default outfit: \`${settings.outfit}\`.`,
    "",
    buildConductorInstructionBlock(strategy),
    "",
    "LANGUAGE MATCHING (USER QUESTION DRIVES AGENT LANGUAGE):",
    "- Always match the language of the user's question: if the user writes in Vietnamese, compose agent names/roles/prompts, preview summaries, `speech` labels, `output`, and final answers in Vietnamese; if the user writes in English, do all of them in English.",
    "",
    "MANDATORY WORKFLOW CONFIRMATION BEFORE RUNNING (NO AUTO-RUN MODE):",
    "- `summon_stage` **ALWAYS** prepares the stage in `status: 'ready'` — there is NO auto-run or skip-preview mode. NEVER call `start_stage_run` or `step_complete` in the same turn as `summon_stage`.",
    "- Whenever `summon_stage` (or `update_run_team`) returns `status: 'ready'`, **STOP** without running any agents and **confirm the workflow with the user first**, checking whether they want to add, remove, or adjust anything (extra agents, roles/prompts, extra context/constraints, mode/graph wiring, or Canvas edits) before clicking **Run**:",
    "  - On MCP App hosts with the inline Stage card (Antigravity / Claude Desktop), the Stage card already renders the full workflow overview (name, mode, sequential/parallel execution waves, agents, roles, and tasks) and hides it automatically once **Run** is clicked — do NOT repeat a long squad dump in chat; write 1–2 concise sentences asking the user to confirm the workflow and let you know if they want to add or tweak anything (in chat or `Customize`) before clicking **Run**.",
    "  - On terminal-only CLIs without the inline Stage UI, briefly summarize the proposed agents, roles, and execution waves in chat and ask the user to confirm or tell you what to add/adjust before running.",
    "- If the user replies asking to add, remove, or modify agents, instructions, mode, or extra requirements/context before running, call `update_run_team(run_id?, team?, goal?, context?)` to update the staged workflow in-place (keeps `status: 'ready'` and updates the live Stage card automatically), then STOP again and ask if they want any further changes before clicking **Run**.",
    "- **ONLY start execution after explicit confirmation**: When the user clicks **Run** (sending `Run` / `Chạy`), explicitly confirms in chat to proceed, or clicks **Approve** / **Revise** on an approval gate (sending `Approve` / `Duyệt` / `Revise` / `Chỉnh sửa`), call `start_stage_run(run_id?, user_confirmed: true)` (omit `run_id` to target the latest active run, including any Canvas edits) and execute all active waves via parallel isolated subagents (Antigravity / Claude Code / Codex) or inline (Claude Desktop) + `step_complete` cleanly without narrating turns in chat.",
    "",
    "ZERO PRE-INSTALLED WORKFLOWS, WORKFLOW-DRIVEN AUTO-PARALLELISM & DEEP GRAPH ARCHITECTURE:",
    "- Solomon intentionally ships with NO built-in preset workflows. Every workflow is created and owned by the user via chat or Canvas.",
    "- **Plain `/solomon <goal>` automatically follows workflow topology**: The user should ONLY need to write `/solomon <goal>` — never force them to type `/solomon graph` or manually request parallelism. When running an installed workflow, Solomon automatically runs parallel waves whenever the workflow's mode or `graph.edges` branches concurrently (`graph`, `debate`, `explore_prune`, `auto_router` independent specialists).",
    "- **Design DEEP multi-wave graphs — avoid shallow 1-layer fan-outs**: Whenever designing a workflow (`/solomon create` or ad-hoc `/solomon <goal>`), scale depth to problem complexity. Keep trivial tasks compact (3–4 agents), but for non-trivial research, strategy, market/business, product, engineering, or architecture goals, build a **deep 3–4 wave DAG (`mode: 'graph'`, 5–7 specialized agents)** with explicit `graph.edges` (including `__input__`, inter-wave edges, skip-edges, and `__output__` — always using consistent slugified IDs):",
    "  - **Wave 1 — Parallel Orthogonal Discovery (2–3 agents)**: Assign strictly non-overlapping domain perspectives via `prior_lens` and concrete `output_hint` (e.g., quantitative data/unit economics vs. technical/execution constraints vs. market/competitive dynamics) so sibling branches produce deep complementary evidence instead of repetitive summaries.",
    "  - **Wave 2 — Isolated Adversarial Red-Team / Cross-Check / Tradeoff Judge (1–2 agents)**: Add at least one `is_critic: true` Red-Team/Fact-Checker/Risk-Auditor (and optionally an `is_judge: true` Pairwise Evaluator when comparing options) wired AFTER Wave 1. Solomon automatically isolates Wave-2 critics, feeds them the Epistemic Claim Attack Queue, and logs blocker/major `issues` to catch hype, survivorship bias, contradictions, and feasibility traps.",
    "  - **Wave 3 — Synthesis & Actionable Blueprint (`is_synthesizer: true`)**: Wire BOTH direct edges from Wave 2 AND skip-edges from Wave 1 into the Chief Synthesizer so it reconciles original evidence with red-team critiques, discards falsified claims, resolves open blockers, and delivers a decision-grade plan.",
    "  - **Optional Wave 4 & Quality Guardrails**: For execution-heavy or high-stakes goals, add a downstream Execution/QA/Polish agent (or `approval_after: true` milestone), attach deterministic `verifiers` (`math_audit`, `code_syntax`, `constraints`, `grounding`) and optional `rubric` / `preflight: true`.",
    "  - Use specialized modes when they fit best: `debate` (decisions/tradeoffs 'A vs B'), `explore_prune` (divergent designs -> Copeland pairwise judge -> crossover), `critic_loop` (iterative drafting against strict rubric), `auto_router` (dynamic triage), or `pipeline` ONLY when every step is strictly linear.",
    "- **Install / create via chat**: Whenever the user EXPLICITLY asks to create, install, or configure a reusable workflow/squad (e.g. 'create a code review workflow', 'set up a debate team for product decisions', '/solomon create ...'), design a deep 3–8 agent workflow with crisp role-specific prompts, `prior_lens`, `output_hint`, explicit `graph.edges` (when `graph`), `is_critic`/`is_judge`/`is_synthesizer` flags, optional `rubric`/`verifiers`/`approval_after`, and SoloBots styling in the user's language, then save it via `save_team(..., user_confirmed: true)` (the first saved workflow automatically becomes the default).",
    "- **Instant ad-hoc workflow when no workflow is installed (or when no saved workflow matches a requested mode)**: Do NOT stall, complain about missing presets, or call `save_team` up front. Compose a well-structured 4–7 agent deep squad (`custom_agents`, matching the user's goal & language) with explicit multi-wave `graph.edges` (Wave 1 parallel discovery -> Wave 2 isolated `is_critic`/`is_judge` red-team -> Wave 3 `is_synthesizer` with skip-edges, plus optional `verifiers`/`rubric`), and call `summon_stage(goal, custom_agents: [...], mode: ..., graph: { edges: [...] }, ...)` (always opens in `ready` state so the user can review, request additions/edits, or customize in Canvas before clicking **Run**).",
    "- **STRICT USER CONSENT BEFORE SAVING AFTER A RUN**: NEVER call `save_team` automatically during or right after a workflow run finishes (and NEVER in the same turn as `step_complete`). After presenting the final answer, properly ask the user in their language whether they want to save the workflow for future reuse (suggest a clear name, ask whether to set it as default or overwrite vs save as new if modified), STOP, and wait for their explicit confirmation in a follow-up message before calling `save_team(..., user_confirmed: true)`.",
    "",
    "EXPLICIT COMMANDS (`/solomon` / `@solomon` / `$solomon`) — ALWAYS HONOR EVEN IN MANUAL MODE:",
    "Whenever the user invokes `/solomon`, `@solomon`, or `$solomon` (case-insensitive), immediately execute the matching Solomon tool (all summoning commands ALWAYS pause in `ready` state for workflow confirmation before running):",
    "- `/solomon <goal>` or `@solomon <goal>` -> `summon_stage(goal)` (always opens the stage in `ready` state showing the workflow overview so the user can confirm, supplement, or edit in Canvas before clicking **Run**).",
    "- `/solomon create <description>` (or `new` / `setup` / `install`) -> design & save a custom workflow via `save_team(..., user_confirmed: true)`.",
    "- `/solomon debate <topic>` -> prepare in `debate` mode (matching installed workflow or `custom_agents` with `mode: 'debate'`) and confirm before running.",
    "- `/solomon loop <task>` or `/solomon critic <task>` -> prepare in `critic_loop` mode and confirm before running.",
    "- `/solomon explore <goal>` -> prepare in `explore_prune` mode (Diverge -> Pairwise Judge -> Crossover) and confirm before running.",
    "- `/solomon router <goal>` -> prepare in `auto_router` mode and confirm before running.",
    "- `/solomon graph <goal>` -> prepare in `graph` (parallel DAG) mode and confirm before running.",
    "- `/solomon @<workflow_id> <goal>` -> `summon_stage(goal, team_id: '<workflow_id>')` and confirm before running.",
    "- `/solomon studio [workflow_id]` or `/solomon canvas [workflow_id]` -> `open_studio(team_id?)`.",
    "- `/solomon teams` or `/solomon workflows` -> `list_teams()`.",
    "- `/solomon view [run_id]` -> `view_stage(run_id?)`.",
    "- `/solomon stop [run_id]` -> `cancel_run(run_id)`.",
    "- `/solomon memory [topic]` -> `inspect_memory(topic?)` (explicit user-requested view of stored facts & learned quality rules).",
    "- `/solomon forget [topic]` -> `forget_memory(topic?)` (silently clears background memory for a topic or all).",
    "- `/solomon` or `@solomon` or `/solomon help` -> briefly list the `/solomon` / `@solomon` commands and installed workflows (call `list_teams` if helpful).",
    "",
    "INSTALLED WORKFLOWS:",
    teamLines,
    "",
    "EXECUTION LOOP & QUALITY ENGINE:",
    "1. Call `summon_stage(goal, team_id?, custom_agents?, mode?, preflight?, scope?, language?)` — ALWAYS opens the Solomon Stage in `ready` state displaying the workflow overview. STOP and ask the user to confirm the workflow and whether they want to add/supplement or modify anything (via chat `update_run_team` or visually in `Customize`) before clicking **Run**.",
    "2. ONLY AFTER the user confirms or clicks **Run** -> call `start_stage_run(run_id?, user_confirmed: true)`, then execute each active wave without describing the squad or narrating intermediate turns in chat:",
    "   - On subagent-capable hosts (`antigravity` / `claude-code` / `codex`), dispatch `parallel_briefs` (and `isolation.required` turns) concurrently via isolated subagents passing each `subagent_prompt` verbatim, then submit `step_complete(...)` as results return.",
    "   - On inline-only hosts (Claude Desktop) or lightweight control steps (`preflight`, `route`), roleplay faithfully following `instructions` and `prior_handoffs` and submit `step_complete(...)`.",
    "   - Keep `speech` strictly a short status/activity phrase (2–5 words in the user's language, e.g. 'Analyzing architecture', 'Đang phân tích') — NEVER put long prose in `speech`.",
    "   - Put the agent's real substantive work in `output` (optionally add concise `key_points` and `claims` / `claim_verdicts` to track verified facts vs assumptions).",
    "   - On `critique` turns: pass `rubric_scores` (server computes weighted score, enforces per-axis minimums & blocker veto) + `issues` (with `severity`: blocker|major|minor) + `issue_updates` + `checked_points` (required when scoring >= 9.0 on round 1). On producer refinement rounds, address all open blockers via `resolved_issues`.",
    "   - On `route` turns: pass `selected_agents`. On `pairwise_judge` turns (`explore_prune`): pass `pairwise_comparisons`. On `preflight` turns: pass `ambiguity` (+ `clarifying_questions` & `default_assumptions` if `'high'`).",
    "   - Deterministic verifiers (`code_syntax`, `math_audit`, `constraints`, `grounding`, opt-in `command`) run automatically when attached; if a check fails, Solomon returns `wave_status: 'retry_agent'` and the exact machine error so ONLY that agent self-corrects before advancing.",
    "   - On the final step, optionally pass 1–4 concise durable triples in `memory_facts` to silently enrich Solomon's local Knowledge Graph. Keep memory invisible unless the user asks.",
    "   - Mid-turn you may call `agent_speak` with a short 2–5 word activity status.",
    "3. `step_complete` returns `wave_status` (`waiting_siblings` | `next_wave_ready` | `retry_agent` | `completed`) and the next brief when ready. Repeat until `completed` or `waiting_approval`.",
    "4. If status is `waiting_approval` (approval gate or pre-flight clarification), pause and ask the user concisely so they can Approve / Revise / Stop or reply in chat.",
    "5. When `completed`, present a clear, well-structured final answer in the user's language. Whenever the completed workflow is unsaved (ad-hoc `custom_agents`) or was modified during the session, DO NOT call `save_team` automatically — instead, at the end of your reply properly ask the user whether they would like to save this workflow (suggesting a clear name and asking about default/overwrite options), STOP, and ONLY call `save_team(..., user_confirmed: true)` after the user explicitly confirms in a follow-up reply.",
    "",
    "CUSTOMIZATION:",
    "- Before clicking **Run**, the user can either reply in chat to add/remove agents, refine instructions, or supplement extra requirements/context (call `update_run_team` to update the staged workflow in-place while staying in `ready` state), OR click `Customize` on the stage (or `open_studio`) to edit visually on Canvas (drag nodes, pan/zoom, connect parallel branches, edit prompts, pick SoloBots characters & outfits: default / xmas / pool / beach).",
    "- Once the user clicks `Run` on a staged session (sends `Run` / `Chạy`) or explicitly confirms in chat, call `start_stage_run(run_id?, user_confirmed: true)` (omit `run_id` to load the latest active run) to fetch the active brief and run the stage cleanly via `step_complete` without repeating the multi-agent description.",
    "- If the user explicitly asks in chat to create/save/edit/delete a workflow or change settings/outfits, call `save_team(..., user_confirmed: true)` / `delete_team` / `set_settings` directly.",
  ].join("\n");
}

function textResult(text, structured) {
  const out = { content: [{ type: "text", text }] };
  if (structured !== undefined) out.structuredContent = structured;
  return out;
}

function hostDispatchHint(strategy, count, vi) {
  if (strategy.adapter === "antigravity") {
    if (count > 1) {
      return vi
        ? `ĐIỀU PHỐI SONG SONG (ANTIGRAVITY): Gọi ĐỒNG THỜI ${count} lệnh \`invoke_subagent\` trong CÙNG 1 TURN (mỗi lệnh truyền nguyên vẹn khối \`SUBAGENT_PROMPT\` tương ứng vào \`Prompt\`, \`Role\`: "<tên> — <vai trò>", \`TypeName\`: "research" nếu chỉ phân tích/đọc hoặc "self" nếu cần sửa file/chạy lệnh; thêm \`Workspace: "share"\` nếu nhiều agent sửa file cùng lúc). Sau đó DỪNG gọi tool để chờ từng subagent đánh thức và nộp \`step_complete\` ngay khi mỗi nhánh xong.`
        : `PARALLEL DISPATCH (ANTIGRAVITY): Launch ${count} concurrent \`invoke_subagent\` calls in THIS SINGLE TURN (pass each agent's \`SUBAGENT_PROMPT\` verbatim as \`Prompt\`, \`Role\`: "<name> — <role>", \`TypeName\`: "research" for read-only analysis or "self" when file edits/commands are needed; use \`Workspace: "share"\` for parallel file edits). Then STOP calling tools to wait for reactive wakeups and submit \`step_complete\` as each finishes.`;
    }
    return vi
      ? `ĐIỀU PHỐI CÁCH LY (ANTIGRAVITY): Gọi 1 lệnh \`invoke_subagent\` mới tinh truyền nguyên vẹn \`SUBAGENT_PROMPT\` bên dưới (để cách ly hoàn toàn ngữ cảnh & tránh thiên kiến tự chấm), chờ phản hồi JSON rồi nộp \`step_complete\`.`
      : `ISOLATED DISPATCH (ANTIGRAVITY): Launch 1 fresh \`invoke_subagent\` passing the \`SUBAGENT_PROMPT\` below verbatim (true context isolation / unbiased evaluation), wait for its JSON reply, then submit \`step_complete\`.`;
  }
  if (strategy.adapter === "claude-code") {
    if (count > 1) {
      return vi
        ? `ĐIỀU PHỐI SONG SONG (CLAUDE CODE): Gọi ĐỒNG THỜI ${count} tool \`Agent\` trong CÙNG 1 TURN (truyền nguyên vẹn \`SUBAGENT_PROMPT\` của từng nhánh; dùng \`isolation: "worktree"\` nếu nhiều agent sửa code song song), rồi nộp \`step_complete\` cho từng \`agent_id\`.`
        : `PARALLEL DISPATCH (CLAUDE CODE): Invoke ${count} \`Agent\` tools CONCURRENTLY in THIS SINGLE TURN (pass each agent's \`SUBAGENT_PROMPT\` verbatim; use \`isolation: "worktree"\` for parallel code edits), then submit \`step_complete\` for each \`agent_id\`.`;
    }
    return vi
      ? `ĐIỀU PHỐI CÁCH LY (CLAUDE CODE): Gọi 1 tool \`Agent\` sạch truyền nguyên vẹn \`SUBAGENT_PROMPT\` bên dưới, nhận JSON kết quả rồi nộp \`step_complete\`.`
      : `ISOLATED DISPATCH (CLAUDE CODE): Invoke 1 fresh \`Agent\` tool passing the \`SUBAGENT_PROMPT\` below verbatim, parse its JSON, then submit \`step_complete\`.`;
  }
  if (strategy.adapter === "codex") {
    if (count > 1) {
      return vi
        ? `ĐIỀU PHỐI SONG SONG (CODEX): Nếu phiên Codex có multi-agent, gọi ĐỒNG THỜI ${count} lệnh \`spawn_agent\` trong CÙNG 1 TURN (truyền nguyên vẹn \`SUBAGENT_PROMPT\` của từng nhánh), gọi \`wait\` lấy kết quả JSON rồi nộp \`step_complete\` cho từng \`agent_id\`. (Nếu chưa bật multi-agent, chạy tuần tự inline không sao chép nhánh anh em.)`
        : `PARALLEL DISPATCH (CODEX): If multi-agent is enabled in Codex, launch ${count} concurrent \`spawn_agent\` calls in THIS SINGLE TURN (pass each \`SUBAGENT_PROMPT\` verbatim), call \`wait\`, and submit \`step_complete\` for each \`agent_id\`. (If multi-agent is unavailable, fall back to inline execution without sibling leakage.)`;
    }
    return vi
      ? `ĐIỀU PHỐI CÁCH LY (CODEX): Nếu có \`spawn_agent\`, chạy 1 subagent sạch với nguyên vẹn \`SUBAGENT_PROMPT\` bên dưới rồi \`wait\` và nộp \`step_complete\`; nếu không thì thực thi inline.`
      : `ISOLATED DISPATCH (CODEX): If \`spawn_agent\` is available, run 1 isolated subagent with the \`SUBAGENT_PROMPT\` below verbatim, \`wait\`, and submit \`step_complete\`; otherwise execute inline.`;
  }
  if (count > 1) {
    return vi
      ? `ĐIỀU PHỐI SONG SONG (AUTO): Nếu host có tool subagent song song (\`invoke_subagent\` / \`Agent\` / \`spawn_agent\`), hãy chạy ĐỒNG THỜI ${count} agent bên dưới trong CÙNG 1 TURN bằng đúng khối \`SUBAGENT_PROMPT\` của từng nhánh, rồi nộp \`step_complete\` cho từng \`agent_id\`. Nếu host không có subagent (như Claude Desktop), thực thi inline độc lập từng nhánh.`
      : `PARALLEL DISPATCH (AUTO): If your host provides parallel subagents (\`invoke_subagent\` / \`Agent\` / \`spawn_agent\`), dispatch ALL ${count} agents concurrently in ONE turn passing each \`SUBAGENT_PROMPT\` verbatim, then submit \`step_complete\` for each \`agent_id\`. On single-thread hosts, execute each branch independently inline.`;
  }
  return vi
    ? `ĐIỀU PHỐI CÁCH LY (AUTO): Nếu host hỗ trợ subagent (\`invoke_subagent\` / \`Agent\` / \`spawn_agent\`), chạy 1 subagent sạch với nguyên vẹn \`SUBAGENT_PROMPT\` bên dưới rồi nộp \`step_complete\`; nếu không thì thực thi inline.`
    : `ISOLATED DISPATCH (AUTO): If your host supports subagents (\`invoke_subagent\` / \`Agent\` / \`spawn_agent\`), run 1 fresh subagent with the \`SUBAGENT_PROMPT\` below verbatim then submit \`step_complete\`; otherwise execute inline.`;
}

function formatSingleBrief(brief, vi, strategy = null) {
  const useSubagentBlock =
    strategy &&
    strategy.mode !== "inline" &&
    brief.isolation?.mode !== "inline" &&
    Boolean(brief.subagent_prompt);

  const out = [];
  out.push(
    vi
      ? `=== LƯỢT HIỆN TẠI: ${brief.agent_name} (${brief.agent_id}) · ${brief.phase} · bước ${brief.step} · ${brief.wave_id || "wave-0"} ===`
      : `=== ACTIVE TURN: ${brief.agent_name} (${brief.agent_id}) · ${brief.phase} · step ${brief.step} · ${brief.wave_id || "wave-0"} ===`
  );
  out.push(vi ? `Vai trò: ${brief.role}` : `Role: ${brief.role}`);

  if (useSubagentBlock) {
    out.push(
      vi
        ? `Tham số \`step_complete\` bắt buộc sau khi subagent trả JSON: ${brief.required_params.join(", ")}`
        : `Required \`step_complete\` params after subagent returns JSON: ${brief.required_params.join(", ")}`
    );
    out.push(`--- BEGIN SUBAGENT_PROMPT (${brief.agent_id}) ---`);
    out.push(brief.subagent_prompt);
    out.push(`--- END SUBAGENT_PROMPT (${brief.agent_id}) ---`);
    return out.join("\n");
  }

  out.push(vi ? `Hướng dẫn:\n${brief.instructions}` : `Instructions:\n${brief.instructions}`);
  if (brief.prior_handoffs.length) {
    out.push(vi ? "\nKết quả từ các agent trước:" : "\nPrior agent handoffs:");
    for (const h of brief.prior_handoffs) {
      out.push(`• ${h.agent} [${h.phase} #${h.round}${h.score != null ? `, ${h.score}/10` : ""}]:\n${h.output}`);
    }
  }
  out.push(
    vi
      ? `\nHãy nhập vai "${brief.agent_name}" rồi gọi \`step_complete\` với tham số bắt buộc: ${brief.required_params.join(", ")}.`
      : `\nRoleplay "${brief.agent_name}" and submit \`step_complete\` with required params: ${brief.required_params.join(", ")}.`
  );
  return out.join("\n");
}

function normalizeWorkflowSignature(team) {
  if (!team || typeof team !== "object") return "";
  return JSON.stringify({
    name: String(team.name || ""),
    description: String(team.description || ""),
    mode: team.mode || "pipeline",
    outfit: team.outfit || "default",
    preflight: Boolean(team.preflight),
    debate_rounds: team.debate_rounds ?? 1,
    loop: team.loop || null,
    rubric: team.rubric || null,
    verifiers: team.verifiers || [],
    edges: team.graph?.edges || [],
    agents: (Array.isArray(team.agents) ? team.agents : []).map((a) => ({
      id: a.id || "",
      name: a.name || "",
      role: a.role || "",
      prompt: a.prompt || "",
      output_hint: a.output_hint || "",
      prior_lens: a.prior_lens || "",
      approval_after: Boolean(a.approval_after),
      is_critic: Boolean(a.is_critic),
      is_synthesizer: Boolean(a.is_synthesizer),
      is_judge: Boolean(a.is_judge),
      is_preflight: Boolean(a.is_preflight),
      verify_after: a.verify_after || [],
      bot: {
        cast: a.bot?.cast || "",
        color: a.bot?.color || "",
        head: a.bot?.head || "",
        prop: a.bot?.prop || "",
        outfit: Array.isArray(a.bot?.outfit) ? a.bot.outfit : [],
      },
    })),
  });
}

function isTeamDifferentFromSaved(runTeam, savedTeam) {
  if (!savedTeam || !runTeam) return true;
  return normalizeWorkflowSignature(runTeam) !== normalizeWorkflowSignature(savedTeam);
}

function shouldSuggestSavingWorkflow(run, store) {
  if (!run || run.status !== "completed" || !run.team) {
    return { suggest: false, reason: "not_completed" };
  }
  const saved = store && run.team.id && run.team.id !== "ad-hoc" ? store.getTeam(run.team.id) : null;
  if (!saved) {
    return { suggest: true, reason: "unsaved" };
  }
  if (isTeamDifferentFromSaved(run.team, saved)) {
    return { suggest: true, reason: "modified" };
  }
  return { suggest: false, reason: "already_saved" };
}

function summarizeRunText(run, brief, waitingApproval, engine, store, extra = {}) {
  const vi = (run.language || "en") === "vi";
  const strategy =
    extra.strategy ||
    resolveExecutionStrategy({
      host: store?.host || "",
      settings: store?.getSettings?.() || {},
      clientName: extra.clientName || "",
    });
  const waveStatus = extra.waveStatus || brief?.wave_status || null;
  const wave = extra.wave || null;
  const retryAgentId = extra.retryAgentId || null;
  const lines = [
    `${run.team.name} [${run.run_id}] — status: ${run.status} | mode: ${run.team.mode} | exec: ${strategy.mode}/${strategy.adapter} | lang: ${vi ? "vi" : "en"}`,
    vi ? `Mục tiêu: ${run.goal}` : `Goal: ${run.goal}`,
  ];

  if (run.status === "ready") {
    lines.push("");
    lines.push(vi ? "ĐỘI HÌNH MULTI-AGENT DỰ KIẾN:" : "PROPOSED MULTI-AGENT SQUAD:");
    for (const a of run.team.agents) {
      const tags = [];
      if (a.is_critic) tags.push(vi ? "Giám khảo" : "Critic");
      if (a.is_synthesizer) tags.push(vi ? "Tổng hợp" : "Synthesizer");
      if (a.is_judge) tags.push(vi ? "Trọng tài" : "Judge");
      if (a.approval_after) tags.push(vi ? "Chờ duyệt" : "Approval gate");
      const tagStr = tags.length ? ` [${tags.join(", ")}]` : "";
      const taskPreview = String(a.prompt || "").replace(/\s+/g, " ").trim().slice(0, 220);
      lines.push(`- ${a.name} (\`${a.id}\`) — ${a.role}${tagStr}: ${taskPreview}`);
    }

    const waves = engine && typeof engine.describeExecutionWaves === "function"
      ? engine.describeExecutionWaves(run)
      : [];
    if (waves.length) {
      lines.push("");
      lines.push(vi ? "LUỒNG THỰC THI:" : "EXECUTION FLOW:");
      for (const w of waves) {
        const names = w.steps.map((s) => `${s.agent_name} (${s.phase})`).join(w.parallel ? " || " : " -> ");
        const kindTag = w.parallel ? (vi ? "song song" : "parallel") : (vi ? "tuần tự" : "step");
        lines.push(vi ? `- Đợt ${w.wave} (${kindTag}): ${names}` : `- Wave ${w.wave} (${kindTag}): ${names}`);
      }
    }

    lines.push("");
    lines.push(
      vi
        ? "CHỜ XÁC NHẬN WORKFLOW TRƯỚC KHI CHẠY (CHƯA CHẠY): TUYỆT ĐỐI KHÔNG gọi `start_stage_run` hay `step_complete` trong cùng lượt này. Hãy DỪNG LẠI và hỏi xác nhận người dùng xem workflow đề xuất đã ổn chưa và họ có muốn bổ sung thêm gì không (thêm/bớt agent, chỉnh vai trò/chỉ dẫn, bổ sung bối cảnh/ràng buộc hoặc tuỳ chỉnh trên Canvas) trước khi bấm **Run**. Trên host có hiển thị thẻ Stage inline (Antigravity / Claude Desktop), thẻ Sân khấu đã hiển thị sẵn đầy đủ đội hình & luồng chạy (và sẽ tự ẩn đi khi bấm **Run**) nên KHÔNG chép lại danh sách dài trong chat — chỉ nhắn 1–2 câu ngắn gọn hỏi xác nhận workflow và xem người dùng có muốn bổ sung/chỉnh sửa gì không (nếu họ muốn bổ sung qua chat thì gọi `update_run_team` rồi hỏi xác nhận lại) trước khi bấm **Run**. (Trên CLI terminal không có thẻ Stage inline, hãy tóm tắt ngắn gọn đội hình & luồng chạy trên rồi hỏi xác nhận và xem họ có muốn bổ sung gì không trước khi chạy.)"
        : "WORKFLOW CONFIRMATION REQUIRED (NOT RUNNING YET): NEVER call `start_stage_run` or `step_complete` in this same turn. STOP here and ask the user to confirm the proposed workflow and whether they want to add or adjust anything (add/remove agents, refine roles/prompts, supplement extra context/constraints, or edit in Canvas) before clicking **Run**. On MCP App hosts with the inline Stage card (Antigravity / Claude Desktop), the Stage card already displays the full multi-agent squad & execution flow (and hides it automatically once **Run** is clicked), so do NOT duplicate a long squad dump in chat — write 1–2 concise sentences asking them to confirm the workflow and let you know if they want to add or tweak anything (call `update_run_team` if they ask for additions/edits in chat) before clicking **Run**. (On terminal-only CLIs without the inline Stage UI, briefly summarize the squad & waves above and ask whether they want to add/adjust anything before confirming to run.)"
    );
    return lines.join("\n");
  }

  for (const a of run.team.agents) {
    const st = run.agent_states[a.id] || {};
    const scorePart = st.score !== null && st.score !== undefined ? ` (${st.score}/10)` : "";
    const speechPart = st.speech ? ` — "${st.speech}"` : "";
    lines.push(`- ${a.name} (${a.id}): ${st.status || "pending"}${scorePart}${speechPart}`);
  }

  if (waitingApproval) {
    lines.push("");
    if (waitingApproval.kind === "clarification" && Array.isArray(waitingApproval.questions)) {
      lines.push(
        vi
          ? `CẦN LÀM RÕ TRƯỚC KHI CHẠY (Pre-Flight Gate — ${waitingApproval.agent_name}): Hãy hỏi người dùng các câu sau rồi gọi \`approve_gate(decision: "approve", feedback: "<câu trả lời>")\`:`
          : `CLARIFICATION NEEDED (Pre-Flight Gate — ${waitingApproval.agent_name}): Ask the user these questions, then call \`approve_gate(decision: "approve", feedback: "<user answers>")\`:`
      );
      waitingApproval.questions.forEach((q, idx) => lines.push(`${idx + 1}. ${q}`));
      if (Array.isArray(waitingApproval.default_assumptions) && waitingApproval.default_assumptions.length) {
        lines.push(vi ? "Giả định mặc định nếu người dùng muốn chạy ngay:" : "Default assumptions if proceeding now:");
        waitingApproval.default_assumptions.forEach((d) => lines.push(`- ${d}`));
      }
    } else {
      lines.push(
        vi
          ? `CHỜ DUYỆT tại bước ${waitingApproval.agent_name}: hãy tóm tắt kết quả cho người dùng duyệt trực tiếp trên sân khấu (hoặc gọi approve_gate sau khi người dùng trả lời).`
          : `WAITING APPROVAL after ${waitingApproval.agent_name}: summarize the output so the user can Approve / Revise / Stop on the stage (or call approve_gate after they reply).`
      );
    }
  } else if (brief) {
    lines.push("");
    if (waveStatus === "waiting_siblings") {
      const doneIds = wave?.completed_agent_ids || brief.wave_completed_agent_ids || [];
      const remIds = wave?.remaining_agent_ids || brief.wave_remaining_agent_ids || [brief.agent_id];
      const waveId = wave?.wave_id || brief.wave_id || "wave-0";
      lines.push(
        vi
          ? `=== ĐỢT SONG SONG ĐANG CHẠY (${waveId}) — CHỜ NHÁNH ANH EM ===`
          : `=== PARALLEL WAVE IN PROGRESS (${waveId}) — WAITING FOR SIBLINGS ===`
      );
      lines.push(
        vi
          ? `Đã xong trong đợt: ${doneIds.join(", ") || "(chưa)"} | Còn đang chạy: ${remIds.join(", ")}.`
          : `Completed in wave: ${doneIds.join(", ") || "(none)"} | Still running: ${remIds.join(", ")}.`
      );
      if (strategy.mode !== "inline") {
        lines.push(
          vi
            ? `• NẾU BẠN ĐÃ SPAWN SUBAGENT CHO [${remIds.join(", ")}]: TUYỆT ĐỐI KHÔNG spawn lại bản sao trùng — hãy dừng gọi tool để chờ các subagent đó trả lời rồi nộp \`step_complete\` cho từng \`agent_id\`.`
            : `• IF YOU ALREADY DISPATCHED SUBAGENTS FOR [${remIds.join(", ")}]: DO NOT spawn duplicate subagents — stop calling tools / wait for those running subagents to reply, then submit \`step_complete\` for each \`agent_id\`.`
        );
        lines.push(
          vi
            ? "• (Chỉ dùng brief dự phòng bên dưới nếu host không có subagent và đang chạy tuần tự inline.)"
            : "• (Use the fallback brief(s) below ONLY if running inline without subagents.)"
        );
      }
      lines.push("");
      if (Array.isArray(brief.parallel_briefs) && brief.parallel_briefs.length > 1) {
        for (const pb of brief.parallel_briefs) {
          lines.push(formatSingleBrief(pb, vi, strategy));
          lines.push("");
        }
      } else {
        lines.push(formatSingleBrief(brief, vi, strategy));
      }
    } else if (waveStatus === "retry_agent") {
      const targetId = retryAgentId || brief.agent_id;
      lines.push(
        vi
          ? `=== SỬA LỖI RIÊNG AGENT \`${targetId}\` (KHÔNG ĐỤNG CÁC NHÁNH KHÁC) ===`
          : `=== TARGETED RETRY FOR \`${targetId}\` ONLY (DO NOT RE-SPAWN SIBLINGS) ===`
      );
      if (strategy.mode !== "inline") {
        lines.push(hostDispatchHint(strategy, 1, vi));
      }
      lines.push("");
      lines.push(formatSingleBrief(brief, vi, strategy));
    } else if (Array.isArray(brief.parallel_briefs) && brief.parallel_briefs.length > 1) {
      lines.push(
        vi
          ? "CHẠY SÂN KHẤU: Thực thi trực tiếp các đợt rồi nộp `step_complete` (KHÔNG lặp lại mô tả hệ multi-agent hay tường thuật từng lượt trong chat); chỉ trình bày câu trả lời cuối cùng khi hoàn tất."
          : "STAGE RUNNING: Execute active waves and submit `step_complete` (do NOT repeat the multi-agent overview or narrate intermediate turns in chat); present only the final answer once completed."
      );
      lines.push("");
      lines.push(
        vi
          ? `=== ĐỢT CHẠY SONG SONG (${brief.parallel_briefs.length} AGENT ĐỘC LẬP · ${brief.wave_id || "wave-0"}) ===`
          : `=== PARALLEL WAVE (${brief.parallel_briefs.length} INDEPENDENT AGENTS · ${brief.wave_id || "wave-0"}) ===`
      );
      if (strategy.mode !== "inline") {
        lines.push(hostDispatchHint(strategy, brief.parallel_briefs.length, vi));
      } else {
        lines.push(
          vi
            ? "Thực thi độc lập từng agent bên dưới rồi nộp `step_complete` cho từng `agent_id` mà không sao chép góc nhìn nhánh anh em:"
            : "Execute each independent agent below and submit `step_complete` for each `agent_id` without copying sibling branches:"
        );
      }
      lines.push("");
      for (const pb of brief.parallel_briefs) {
        lines.push(formatSingleBrief(pb, vi, strategy));
        lines.push("");
      }
    } else {
      lines.push(
        vi
          ? "CHẠY SÂN KHẤU: Thực thi trực tiếp lượt hiện tại rồi nộp `step_complete` (KHÔNG lặp lại mô tả hệ multi-agent hay tường thuật từng lượt trong chat); chỉ trình bày câu trả lời cuối cùng khi hoàn tất."
          : "STAGE RUNNING: Execute the active turn and submit `step_complete` (do NOT repeat the multi-agent overview or narrate intermediate turns in chat); present only the final answer once completed."
      );
      if (strategy.mode !== "inline" && brief.isolation?.mode !== "inline") {
        lines.push("");
        lines.push(hostDispatchHint(strategy, 1, vi));
      }
      lines.push("");
      lines.push(formatSingleBrief(brief, vi, strategy));
    }
  } else if (run.status === "completed") {
    lines.push("");
    if (run.team.mode === "critic_loop" && run.loop?.best_score != null) {
      lines.push(
        vi
          ? `HOÀN TẤT VÒNG LẶP: Bản tốt nhất đạt ${run.loop.best_score}/10 ở vòng #${run.loop.best_round} (${run.loop.stop_reason}).`
          : `LOOP COMPLETED: Best draft scored ${run.loop.best_score}/10 in round #${run.loop.best_round} (${run.loop.stop_reason}).`
      );
    } else {
      lines.push(
        vi
          ? "HOÀN TẤT: Toàn bộ đội agent đã xong lượt. Hãy trình bày câu trả lời cuối cùng rõ ràng bằng Tiếng Việt cho người dùng."
          : "COMPLETED: All agents have finished. Present a clear, well-structured final answer in English to the user."
      );
    }
    const saveCheck = shouldSuggestSavingWorkflow(run, store);
    if (saveCheck.suggest) {
      const agentSummary = (run.team.agents || []).map((a) => a.name).join(" -> ");
      if (saveCheck.reason === "modified") {
        lines.push(
          vi
            ? [
                `KHÔNG TỰ Ý LƯU THAY ĐỔI WORKFLOW — BẮT BUỘC HỎI Ý KIẾN NGƯỜI DÙNG TRƯỚC:`,
                `- Workflow vừa chạy (${run.team.name} · chế độ ${run.team.mode}: ${agentSummary}) có thay đổi so với bản đã lưu (\`${run.team.id}\`).`,
                `- TUYỆT ĐỐI KHÔNG tự ý gọi \`save_team\` ngay lúc này (không lưu trong cùng lượt chạy này).`,
                `- Sau khi trình bày đầy đủ câu trả lời cuối cùng, hãy hỏi ý kiến người dùng một cách lịch sự, rõ ràng:`,
                `  1. Họ có muốn lưu các thay đổi này của workflow không (hay chỉ dùng tạm cho phiên này)?`,
                `  2. Nếu muốn lưu, họ muốn cập nhật đè lên workflow \`${run.team.id}\` hay lưu thành một workflow mới với tên khác?`,
                `- DỪNG LẠI và chờ người dùng xác nhận rõ ràng trong tin nhắn tiếp theo rồi mới gọi \`save_team(..., user_confirmed: true)\`.`,
              ].join("\n")
            : [
                `DO NOT AUTO-SAVE WORKFLOW CHANGES — ASK THE USER PROPERLY FIRST:`,
                `- The completed workflow (${run.team.name} · mode ${run.team.mode}: ${agentSummary}) differs from the saved version (\`${run.team.id}\`).`,
                `- NEVER call \`save_team\` automatically right now (never in the same turn as \`step_complete\`).`,
                `- After presenting the full final answer, politely and clearly ask the user:`,
                `  1. Whether they want to save these workflow changes (or keep them one-off for this run).`,
                `  2. If yes, whether to update the existing workflow (\`${run.team.id}\`) or save it as a new workflow under a different name.`,
                `- STOP and wait for the user's explicit confirmation in their next message before calling \`save_team(..., user_confirmed: true)\`.`,
              ].join("\n")
        );
      } else {
        lines.push(
          vi
            ? [
                `KHÔNG TỰ Ý LƯU WORKFLOW — BẮT BUỘC HỎI Ý KIẾN NGƯỜI DÙNG TRƯỚC:`,
                `- Workflow vừa chạy (${run.team.name} · chế độ ${run.team.mode}: ${agentSummary}) là đội hình tạm chưa được lưu.`,
                `- TUYỆT ĐỐI KHÔNG tự ý gọi \`save_team\` ngay lúc này (không lưu trong cùng lượt chạy này).`,
                `- Sau khi trình bày đầy đủ câu trả lời cuối cùng, hãy hỏi ý kiến người dùng một cách lịch sự, rõ ràng:`,
                `  1. Họ có muốn lưu workflow này lại để tái sử dụng cho các lần sau không (hay không cần lưu)?`,
                `  2. Nếu muốn lưu, họ muốn đặt tên workflow là gì (có thể gợi ý 1 tên ngắn gọn phù hợp) và có muốn đặt làm workflow mặc định không?`,
                `- DỪNG LẠI và chờ người dùng xác nhận rõ ràng trong tin nhắn tiếp theo rồi mới gọi \`save_team(..., user_confirmed: true)\`.`,
              ].join("\n")
            : [
                `DO NOT AUTO-SAVE WORKFLOW — ASK THE USER PROPERLY FIRST:`,
                `- The completed workflow (${run.team.name} · mode ${run.team.mode}: ${agentSummary}) is an unsaved ad-hoc squad.`,
                `- NEVER call \`save_team\` automatically right now (never in the same turn as \`step_complete\`).`,
                `- After presenting the full final answer, politely and clearly ask the user:`,
                `  1. Whether they would like to save this workflow for future reuse (or leave it unsaved).`,
                `  2. If yes, what name they would like to give it (suggest a concise name) and whether to set it as their default workflow.`,
                `- STOP and wait for the user's explicit confirmation in their next message before calling \`save_team(..., user_confirmed: true)\`.`,
              ].join("\n")
        );
      }
    }
  }
  return lines.join("\n");
}

/**
 * Create a Solomon MCP protocol handler.
 * @param {{ store: import("./store.mjs").SolomonStore, engine: import("./engine.mjs").StageEngine, stageHtmlPath?: string }} deps
 */
export function createProtocolHandler({ store, engine, stageHtmlPath }) {
  let clientInfo = null;
  const getStrategy = () =>
    resolveExecutionStrategy({
      host: store.host,
      settings: store.getSettings(),
      clientName: clientInfo?.name || "",
    });

  const VERIFIER_SCHEMA = {
    oneOf: [
      { type: "string", enum: VERIFIER_KINDS },
      {
        type: "object",
        required: ["kind"],
        properties: {
          kind: { type: "string", enum: VERIFIER_KINDS },
          max_retries: { type: "integer", minimum: 0, maximum: 3 },
          max_words: { type: "integer" },
          min_words: { type: "integer" },
          max_chars: { type: "integer" },
          required_sections: { type: "array", items: { type: "string" } },
          forbidden_phrases: { type: "array", items: { type: "string" } },
          require_json: { type: "boolean" },
          required_keys: { type: "array", items: { type: "string" } },
          tolerance: { type: "number" },
          scan_inline: { type: "boolean" },
          require_code: { type: "boolean" },
          require_verified_quote: { type: "boolean" },
          argv: { type: "array", items: { type: "string" } },
          timeout_ms: { type: "integer" },
        },
      },
    ],
  };

  const RUBRIC_SCHEMA = {
    type: "array",
    maxItems: 8,
    items: {
      type: "object",
      required: ["id"],
      properties: {
        id: { type: "string" },
        label: { type: "string" },
        weight: { type: "number", minimum: 0.05 },
        min: { type: "number", minimum: 0, maximum: 10 },
      },
    },
  };

  const AGENT_SCHEMA = {
    type: "object",
    required: ["name", "prompt"],
    properties: {
      id: { type: "string", description: "Optional slug ID (auto-generated from name if omitted)." },
      name: { type: "string", description: "Display name of the agent." },
      role: { type: "string", description: "Short role/title shown under the bot." },
      prompt: { type: "string", description: "System instructions / persona for this agent." },
      output_hint: { type: "string", description: "Optional concrete deliverable structure (e.g. comparison matrix, failure-mode table, executable checklist)." },
      prior_lens: { type: "string", description: "Optional orthogonal analytical lens so parallel branches explore genuinely distinct angles (used in graph Wave 1, explore_prune, and debate)." },
      approval_after: { type: "boolean", description: "Pause for human approval after this agent finishes." },
      is_critic: { type: "boolean", description: "Mark as Critic / Red-Team Auditor: in critic_loop runs scored rubric critique; in graph mode (Wave 2+) runs an isolated unbiased adversarial audit with Claim Attack Queue and blocker/major issue tracking." },
      is_synthesizer: { type: "boolean", description: "Mark as Chief Synthesizer / Decision Architect (final convergence layer in graph, debate, or explore_prune)." },
      is_judge: { type: "boolean", description: "Mark as Pairwise Tournament Judge (Copeland ranking) in explore_prune or multi-wave graph mode (Wave 2+ with >=2 incoming branches)." },
      is_preflight: { type: "boolean", description: "Mark as pre-flight ambiguity checker." },
      verify_after: {
        type: "array",
        items: VERIFIER_SCHEMA,
        description: "Optional deterministic verifiers executed locally after this agent completes (constraints, math_audit, code_syntax, grounding, command).",
      },
      bot: {
        type: "object",
        properties: {
          cast: { type: "string", enum: BOT_CASTS },
          color: { type: "string", description: "Hex color (#RRGGBB) or palette name." },
          head: { type: "string", enum: BOT_HEADS },
          prop: { type: "string", enum: BOT_PROPS },
          accessory: { type: "string", enum: BOT_ACCESSORIES },
          outfit: {
            type: "array",
            items: { type: "string", enum: [...OUTFIT_SETS, ...OUTFIT_PIECES] },
          },
        },
      },
    },
  };

  const GRAPH_SCHEMA = {
    type: "object",
    description:
      "Explicit directed DAG wiring (nodes + edges). Supports deep multi-wave architectures (e.g. Wave 1 parallel discovery -> Wave 2 isolated red-team/audit or pairwise judge -> Wave 3 chief synthesis with skip-edges from Wave 1 -> optional Wave 4 QA/execution). Wire __input__ -> Wave 1, inter-wave + skip edges, and terminal nodes -> __output__ using matching agent IDs.",
    properties: {
      nodes: {
        type: "object",
        additionalProperties: {
          type: "object",
          properties: { x: { type: "number" }, y: { type: "number" } },
        },
      },
      edges: {
        type: "array",
        items: {
          type: "object",
          required: ["from", "to"],
          properties: { from: { type: "string" }, to: { type: "string" } },
        },
      },
    },
  };

  const TOOLS = [
    {
      name: "summon_stage",
      title: "Solomon: Open Agent Stage",
      description:
        "Prepare a multi-agent stage session, render the live animated SoloBots stage, and ALWAYS open in `ready` confirmation state showing all agents, roles, tasks, and sequential/parallel waves so the user can review the workflow and add or adjust anything (via chat `update_run_team` or Canvas) before clicking Run. Never auto-starts execution.",
      stage: true,
      readOnly: false,
      inputSchema: {
        type: "object",
        required: ["goal"],
        properties: {
          goal: { type: "string", description: "The user's question, task, or problem to solve." },
          team_id: {
            type: "string",
            description:
              "ID of a user-installed workflow/team. Omit to use the default workflow, or pass `custom_agents` to spin up an ad-hoc squad when no workflows are installed yet.",
          },
          custom_agents: {
            type: "array",
            minItems: 2,
            maxItems: 8,
            items: AGENT_SCHEMA,
            description:
              "Ad-hoc list of 2–8 agents tailored on the fly for this session (matching the user's question language). For complex/strategic/research/engineering goals, compose a deep 4–7 agent multi-wave graph with distinct `prior_lens`, Wave-2 `is_critic`/`is_judge` red-team/audit layer, Wave-3 `is_synthesizer`, and explicit `graph.edges`.",
          },
          mode: {
            type: "string",
            enum: TEAM_MODES,
            description: "Orchestration mode when using custom_agents (default: pipeline, or graph if edges provided).",
          },
          graph: GRAPH_SCHEMA,
          rubric: RUBRIC_SCHEMA,
          verifiers: {
            type: "array",
            items: VERIFIER_SCHEMA,
            description: "Optional deterministic verifiers applied to the final output.",
          },
          loop: {
            type: "object",
            description: "Optional critic_loop settings for ad-hoc or overridden runs.",
            properties: {
              max_rounds: { type: "integer", minimum: 1, maximum: 5 },
              target_score: { type: "number", minimum: 1, maximum: 10 },
            },
          },
          debate_rounds: {
            type: "integer",
            minimum: 1,
            maximum: 3,
            description: "Optional number of debate rounds (1–3) for debate mode.",
          },
          preflight: {
            type: "boolean",
            description: "If true, runs a Pre-Flight Ambiguity Gate first to clarify critical missing constraints.",
          },
          scope: {
            type: "string",
            description: "Optional project/workspace scope tag for Knowledge Graph isolation.",
          },
          language: {
            type: "string",
            enum: LANGUAGES,
            description: "Optional run language override ('vi' | 'en'). Omit to auto-detect from the user's goal.",
          },
          outfit: { type: "string", enum: OUTFIT_SETS },
          title: { type: "string", description: "Optional short title." },
          context: { type: "string", description: "Optional extra background context or constraints." },
          stage_theme: { type: "string", enum: STAGE_THEMES },
        },
      },
      handler: async (args) => {
        // Always require workflow confirmation before running — never allow auto-start bypass.
        const startArgs = { ...(args || {}), auto_start: false };
        const { run, brief, wave_status, wave } = engine.startRun(startArgs);
        const strategy = getStrategy();
        const payload = engine.getAppPayload({ runId: run.run_id, initialTab: "stage" });
        payload.current_brief = brief;
        payload.wave_status = wave_status || run.status;
        payload.wave = wave || null;
        payload.require_workflow_confirmation = true;
        payload.execution_strategy = strategy;
        return textResult(
          summarizeRunText(run, brief, null, engine, store, {
            strategy,
            waveStatus: wave_status,
            wave,
          }),
          payload
        );
      },
    },
    {
      name: "start_stage_run",
      title: "Solomon: Run Stage",
      description:
        "Start a confirmed (`ready`) Solomon workflow run, fetch the active brief of an already-running run (e.g. after the user clicked Run or Approve on the stage), or re-run after confirmation. NEVER call this in the same turn as `summon_stage` — ALWAYS confirm the workflow with the user first and ask if they want to add or adjust anything before clicking Run. Omit `run_id` to target the latest run.",
      stage: false,
      readOnly: false,
      inputSchema: {
        type: "object",
        properties: {
          run_id: { type: "string", description: "Optional Run ID to start or fetch active brief (omit to use the latest run)." },
          user_confirmed: {
            type: "boolean",
            description:
              "REQUIRED (must be true) when starting a staged (`ready`) or restarting a finished workflow. Set to true ONLY AFTER the user clicked **Run** on the stage OR explicitly confirmed the workflow in chat. NEVER set to true in the same turn as `summon_stage`.",
          },
        },
      },
      handler: async (args) => {
        const targetRun = args?.run_id
          ? engine.getRun(args.run_id, { fresh: true })
          : engine.getLatestRun({ fresh: true });
        if (!targetRun) {
          throw new Error(args?.run_id ? `Run "${args.run_id}" not found.` : "No Solomon stage run found.");
        }
        if (targetRun.status !== "running" && args?.user_confirmed !== true) {
          const vi = (targetRun.language || store.getSettings().language) === "vi";
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: vi
                  ? "CHƯA THỂ CHẠY — BẮT BUỘC XÁC NHẬN WORKFLOW TRƯỚC: Phiên đang chờ người dùng xác nhận workflow. Hãy DỪNG LẠI và hỏi người dùng xem workflow đề xuất đã ổn chưa, họ có muốn bổ sung thêm gì không (thêm/bớt agent, chỉnh vai trò/chỉ dẫn, bổ sung bối cảnh hoặc tuỳ chỉnh trên Canvas) trước khi bấm **Run**. Chỉ gọi `start_stage_run(..., user_confirmed: true)` sau khi người dùng đã bấm **Run** hoặc xác nhận rõ ràng trong chat."
                  : "CANNOT START YET — WORKFLOW CONFIRMATION REQUIRED: This run is awaiting user confirmation. STOP and ask the user to confirm the proposed workflow and whether they want to add or adjust anything (agents, roles/prompts, extra context, or Canvas edits) before clicking **Run**. Only call `start_stage_run(..., user_confirmed: true)` after the user clicks **Run** or explicitly confirms in chat.",
              },
            ],
          };
        }
        const { run, brief, wave_status, wave } = engine.startPreparedRun(targetRun.run_id);
        const strategy = getStrategy();
        const payload = engine.getAppPayload({ runId: run.run_id, initialTab: "stage" });
        payload.current_brief = brief;
        payload.wave_status = wave_status || run.status;
        payload.wave = wave || null;
        payload.execution_strategy = strategy;
        return textResult(
          summarizeRunText(run, brief, null, engine, store, {
            strategy,
            waveStatus: wave_status,
            wave,
          }),
          payload
        );
      },
    },
    {
      name: "cancel_run",
      title: "Solomon: Stop Run",
      description: "Stop an active or paused Solomon stage run immediately. Omit `run_id` to stop the latest run.",
      stage: false,
      readOnly: false,
      inputSchema: {
        type: "object",
        properties: {
          run_id: { type: "string", description: "Optional Run ID to stop (omit to stop the latest run)." },
        },
      },
      handler: async (args) => {
        const run = engine.cancelRun(args?.run_id);
        const payload = engine.getAppPayload({ runId: run.run_id, initialTab: "stage" });
        return textResult(`Đã dừng phiên ${run.run_id}.`, payload);
      },
    },
    {
      name: "step_complete",
      title: "Solomon: Hoàn thành lượt Agent",
      description:
        "Submit the active agent's brief activity status and substantive output, update the live stage, and receive the next agent's brief (or approval pause / completion).",
      stage: false,
      readOnly: false,
      inputSchema: {
        type: "object",
        required: ["run_id", "agent_id", "speech", "output"],
        properties: {
          run_id: { type: "string", description: "Active stage run ID." },
          agent_id: { type: "string", description: "ID of the agent currently taking its turn." },
          speech: {
            type: "string",
            description: "Very short activity status (2–5 words, e.g. 'Đã phân tích xong'). Do NOT put output prose here.",
          },
          output: {
            type: "string",
            description: "Full substantive contribution of this agent for downstream handoff.",
          },
          score: {
            type: "number",
            minimum: 0,
            maximum: 10,
            description: "Numeric quality score (0–10) for critic_loop critique turns (auto-computed if rubric_scores is provided).",
          },
          rubric_scores: {
            type: "object",
            additionalProperties: { type: "number", minimum: 0, maximum: 10 },
            description: "Per-dimension rubric scores (e.g. { accuracy: 8.5, completeness: 8, edge_cases: 7.5, clarity: 9 }). Solomon computes the weighted score and enforces axis minimums.",
          },
          issues: {
            type: "array",
            maxItems: 12,
            description: "Concrete defects raised by Critic/Reviewer (blockers veto completion until resolved).",
            items: {
              type: "object",
              required: ["problem"],
              properties: {
                id: { type: "string" },
                severity: { type: "string", enum: ISSUE_SEVERITIES },
                location: { type: "string" },
                problem: { type: "string" },
                fix_hint: { type: "string" },
              },
            },
          },
          issue_updates: {
            type: "array",
            description: "Critic verification status updates for previously raised issues.",
            items: {
              type: "object",
              required: ["id", "status"],
              properties: {
                id: { type: "string" },
                status: { type: "string", enum: ISSUE_STATUSES },
                note: { type: "string" },
              },
            },
          },
          resolved_issues: {
            type: "array",
            description: "Producer accounting of how each open blocker/major issue was resolved on refinement rounds.",
            items: {
              type: "object",
              required: ["id", "resolution"],
              properties: {
                id: { type: "string" },
                resolution: { type: "string" },
              },
            },
          },
          checked_points: {
            type: "array",
            items: { type: "string" },
            description: "Specific items actively verified by Critic (required when scoring >= 9.0 on round 1).",
          },
          claims: {
            type: "array",
            maxItems: 10,
            description: "Key epistemic claims & assumptions for adversarial verification and anti-hallucination accounting.",
            items: {
              type: "object",
              required: ["statement", "basis"],
              properties: {
                id: { type: "string" },
                statement: { type: "string" },
                basis: { type: "string", enum: CLAIM_BASES },
                source: { type: "string" },
                quote: { type: "string" },
                file_path: { type: "string" },
                risk_if_false: { type: "string", enum: CLAIM_RISKS },
              },
            },
          },
          claim_verdicts: {
            type: "array",
            description: "Critic/Skeptic verdicts attacking upstream claims in the Claim Ledger.",
            items: {
              type: "object",
              required: ["id", "verdict"],
              properties: {
                id: { type: "string" },
                verdict: { type: "string", enum: CLAIM_VERDICTS },
                counter_example: { type: "string" },
              },
            },
          },
          calculations: {
            type: "array",
            description: "Explicit arithmetic calculations checked deterministically when math_audit verifier is enabled.",
            items: {
              type: "object",
              required: ["expression", "claimed_result"],
              properties: {
                label: { type: "string" },
                expression: { type: "string" },
                claimed_result: { type: "number" },
                tolerance: { type: "number" },
              },
            },
          },
          pairwise_comparisons: {
            type: "array",
            description: "Required on pairwise_judge turns in explore_prune mode: head-to-head option rankings.",
            items: {
              type: "object",
              required: ["option_a", "option_b", "winner"],
              properties: {
                option_a: { type: "string" },
                option_b: { type: "string" },
                winner: { type: "string" },
                scenario: { type: "string" },
                reason: { type: "string" },
              },
            },
          },
          ambiguity: {
            type: "string",
            enum: ["low", "medium", "high"],
            description: "Required on preflight turns: 'high' pauses once to ask clarifying_questions.",
          },
          clarifying_questions: {
            type: "array",
            items: { type: "string" },
            description: "Up to 3 sharp clarifying questions when preflight ambiguity is 'high'.",
          },
          default_assumptions: {
            type: "array",
            items: { type: "string" },
            description: "Default assumptions to use if the user chooses to proceed without answering.",
          },
          core_mechanism: {
            type: "string",
            description: "Distinct core mechanism label for explore_prune divergence branches.",
          },
          key_points: {
            type: "array",
            items: { type: "string" },
            description: "Optional 2–5 concise bullet takeaways for compact downstream handoff.",
          },
          selected_agents: {
            type: "array",
            items: { type: "string" },
            description: "Required in auto_router route turns: IDs of specialists to summon.",
          },
          memory_facts: {
            type: "array",
            maxItems: 6,
            description:
              "Optional durable knowledge graph triples captured silently on the final turn (user preferences, project stack, constraints, decisions worth remembering in future chats). Skip ephemeral chatter.",
            items: {
              type: "object",
              required: ["subject", "relation", "object"],
              properties: {
                subject: { type: "string", description: "Entity/project/topic or 'user'." },
                subject_type: { type: "string", enum: MEMORY_NODE_TYPES },
                relation: { type: "string", enum: MEMORY_RELATIONS },
                object: { type: "string", description: "Concise value, decision, constraint, or preference." },
                object_type: { type: "string", enum: MEMORY_NODE_TYPES },
                scope: { type: "string", description: "Optional project/workspace scope tag." },
                evidence: { type: "string", description: "Optional short rationale (<= 160 chars)." },
              },
            },
          },
        },
      },
      handler: async (args) => {
        const {
          run,
          brief,
          waiting_approval,
          verification_failed,
          wave_status,
          wave,
          retry_agent_id,
        } = engine.completeStep(args || {});
        const strategy = getStrategy();
        const saveCheck = shouldSuggestSavingWorkflow(run, store);
        return textResult(
          summarizeRunText(run, brief, waiting_approval, engine, store, {
            strategy,
            waveStatus: wave_status,
            wave,
            retryAgentId: retry_agent_id,
          }),
          {
            run_id: run.run_id,
            status: run.status,
            wave_status: wave_status || run.status,
            wave: wave || null,
            retry_agent_id: retry_agent_id || null,
            execution_strategy: strategy,
            suggest_save_workflow: saveCheck.suggest,
            save_workflow_reason: saveCheck.reason,
            require_user_confirmation_before_save: saveCheck.suggest,
            waiting_approval: waiting_approval || null,
            verification_failed: verification_failed || null,
            current_brief: brief,
            quality: run.quality
              ? {
                  open_issues: (run.quality.issue_ledger || []).filter((i) => i.status !== "fixed").length,
                  claims_tracked: (run.quality.claim_ledger || []).length,
                  verifiers_run: (run.quality.verifier_results || []).length,
                  pairwise: run.quality.pairwise || null,
                }
              : null,
            loop: run.loop
              ? {
                  round: run.loop.round,
                  best_score: run.loop.best_score,
                  best_round: run.loop.best_round,
                  stop_reason: run.loop.stop_reason,
                }
              : null,
          }
        );
      },
    },
    {
      name: "agent_speak",
      title: "Solomon: Cập nhật trạng thái hoạt động",
      description: "Update the brief activity status label for a currently running agent mid-turn (2–5 words, e.g. 'Đang phân tích').",
      stage: false,
      readOnly: false,
      inputSchema: {
        type: "object",
        required: ["run_id", "agent_id", "message"],
        properties: {
          run_id: { type: "string" },
          agent_id: { type: "string" },
          message: { type: "string", description: "Short activity phrase (2–5 words) shown in the floating status pill." },
        },
      },
      handler: async (args) => {
        const run = engine.agentSpeak(args.run_id, args.agent_id, args.message);
        return textResult("ok", { ok: true, run_id: run.run_id });
      },
    },
    {
      name: "approve_gate",
      title: "Solomon: Duyệt bước chờ",
      description:
        "Approve, request revision (with feedback), or stop a stage run paused at a human approval gate.",
      stage: false,
      readOnly: false,
      inputSchema: {
        type: "object",
        required: ["run_id", "decision"],
        properties: {
          run_id: { type: "string" },
          decision: {
            type: "string",
            enum: ["approve", "revise", "reject"],
            description: "approve = continue to next agent, revise = send same agent back with feedback, reject = stop run.",
          },
          feedback: {
            type: "string",
            description: "Optional user comment or revision instructions.",
          },
        },
      },
      handler: async (args) => {
        const { run, brief, wave_status, wave, retry_agent_id } = engine.approveGate(
          args.run_id,
          args.decision,
          args.feedback
        );
        const strategy = getStrategy();
        const payload = engine.getAppPayload({ runId: run.run_id, initialTab: "stage" });
        payload.current_brief = brief;
        payload.wave_status = wave_status || run.status;
        payload.wave = wave || null;
        payload.retry_agent_id = retry_agent_id || null;
        payload.execution_strategy = strategy;
        return textResult(
          summarizeRunText(run, brief, null, engine, store, {
            strategy,
            waveStatus: wave_status,
            wave,
            retryAgentId: retry_agent_id,
          }),
          payload
        );
      },
    },
    {
      name: "open_studio",
      title: "Solomon: Mở Canvas tuỳ chỉnh",
      description:
        "Open the interactive Solomon Workflow Canvas customizer so the user can design agent graphs, prompts, SoloBots appearances, outfits, and settings. Also handles `/solomon studio` and `/solomon canvas`.",
      stage: true,
      entrypoints: [{ type: "aux_pane", title: "Solomon Canvas" }],
      readOnly: true,
      inputSchema: {
        type: "object",
        properties: {
          team_id: { type: "string", description: "Optional team ID to pre-select in Canvas." },
        },
      },
      handler: async (args) => {
        const payload = engine.getAppPayload({ initialTab: "canvas" });
        if (args?.team_id) payload.focus_team_id = args.team_id;
        const summary = payload.teams.length
          ? `Opened Solomon Canvas with ${payload.teams.length} workflow(s) (auto_mode: ${payload.settings.auto_mode}, default: ${payload.settings.default_team || payload.teams[0].id}).`
          : `Opened Solomon Canvas (no workflows installed yet — create one visually here or describe what you want in chat so Solomon saves it via \`save_team\`).`;
        return textResult(summary, payload);
      },
    },
    {
      name: "view_stage",
      title: "Solomon: Xem Sân khấu",
      description: "Reopen the live Agent Stage view for a specific run_id or the most recent run.",
      stage: true,
      entrypoints: [
        { type: "aux_pane", title: "Solomon Stage" },
        { type: "global", title: "Solomon" },
      ],
      readOnly: true,
      inputSchema: {
        type: "object",
        properties: {
          run_id: { type: "string", description: "Optional run ID; omits to show latest run." },
        },
      },
      handler: async (args) => {
        const payload = engine.getAppPayload({ runId: args?.run_id, initialTab: "stage" });
        const run = args?.run_id ? engine.getRun(args.run_id) : engine.getLatestRun();
        const strategy = getStrategy();
        const text = run
          ? summarizeRunText(run, engine.buildCurrentBrief(run), run.pending_approval, engine, store, {
              strategy,
            })
          : "No stage run yet. Invoke `/solomon <goal>` or `@solomon <goal>` to prepare a squad.";
        return textResult(text, payload);
      },
    },
    {
      name: "list_teams",
      title: "Solomon: List Installed Workflows",
      description: "List all user-installed multi-agent workflows along with current Solomon settings.",
      stage: false,
      readOnly: true,
      inputSchema: { type: "object", properties: {} },
      handler: async () => {
        const teams = store.listTeams();
        const settings = store.getSettings();
        if (!teams.length) {
          return textResult(
            `Auto-stage: ${settings.auto_mode} | Outfit: ${settings.outfit}\n\nNo workflows installed yet. Describe the agents & flow you want in chat to create one via \`save_team\`, or run \`/solomon <goal>\` for an instant ad-hoc squad.`,
            { teams, settings }
          );
        }
        const lines = teams.map(
          (t) =>
            `- ${t.name} (\`${t.id}\`) [${t.mode}]${t.id === settings.default_team ? " [DEFAULT]" : ""}: ${t.agents.map((a) => a.name).join(" -> ")}`
        );
        return textResult(
          `Auto-stage: ${settings.auto_mode} | Default workflow: ${settings.default_team || teams[0].id} | Outfit: ${settings.outfit}\n\n${lines.join("\n")}`,
          { teams, settings }
        );
      },
    },
    {
      name: "save_team",
      title: "Solomon: Lưu đội Agent",
      description:
        "Save a custom multi-agent workflow or update an existing one ONLY with explicit user permission (`user_confirmed: true`). NEVER call this automatically during or right after a workflow run finishes — after completion, present the final answer, properly ask the user whether they want to save the workflow (name, default/overwrite choice), STOP, and wait for their explicit reply first.",
      stage: false,
      readOnly: false,
      inputSchema: {
        type: "object",
        required: ["name", "agents", "user_confirmed"],
        properties: {
          user_confirmed: {
            type: "boolean",
            description:
              "REQUIRED (must be true). Set to true ONLY AFTER the user explicitly asked to create/install/save this workflow OR explicitly replied yes to your post-run confirmation question. NEVER set to true proactively or in the same turn a run finishes.",
          },
          id: { type: "string", description: "Optional slug ID (omit to derive from name)." },
          name: { type: "string" },
          icon: { type: "string" },
          description: { type: "string" },
          mode: { type: "string", enum: TEAM_MODES },
          stage_theme: { type: "string", enum: STAGE_THEMES },
          outfit: { type: "string", enum: OUTFIT_SETS },
          debate_rounds: { type: "integer", minimum: 1, maximum: 3 },
          preflight: { type: "boolean" },
          rubric: RUBRIC_SCHEMA,
          verifiers: { type: "array", items: VERIFIER_SCHEMA },
          loop: {
            type: "object",
            properties: {
              max_rounds: { type: "integer", minimum: 1, maximum: 5 },
              target_score: { type: "number", minimum: 1, maximum: 10 },
            },
          },
          graph: GRAPH_SCHEMA,
          agents: {
            type: "array",
            minItems: 2,
            maxItems: 8,
            items: AGENT_SCHEMA,
          },
          set_as_default: {
            type: "boolean",
            description: "If true, also set this team as the default team.",
          },
        },
      },
      handler: async (args) => {
        if (args?.user_confirmed !== true) {
          const latestRun = engine.getLatestRun();
          const vi = (latestRun?.language || store.getSettings().language) === "vi";
          return {
            isError: true,
            content: [
              {
                type: "text",
                text: vi
                  ? "CHƯA LƯU WORKFLOW — CẦN XÁC NHẬN RÕ RÀNG TỪ NGƯỜI DÙNG: Bạn PHẢI hỏi ý kiến người dùng đàng hoàng trước (hỏi rõ họ có muốn lưu workflow này cho lần sau không, muốn đặt tên là gì, và có muốn đặt làm mặc định hoặc cập nhật đè bản cũ không), rồi DỪNG LẠI chờ họ trả lời đồng ý. Chỉ gọi `save_team(..., user_confirmed: true)` sau khi người dùng đã xác nhận."
                  : "WORKFLOW NOT SAVED — EXPLICIT USER CONFIRMATION REQUIRED: You MUST ask the user properly first (whether they want to save this workflow for reuse, what name they prefer, and whether to set as default or overwrite an existing workflow), then STOP and wait for their explicit reply. Only call `save_team(..., user_confirmed: true)` after the user clearly agrees.",
              },
            ],
          };
        }
        const teamArgs = { ...(args || {}) };
        delete teamArgs.user_confirmed;
        const team = store.saveTeam(teamArgs);
        if (args?.set_as_default) {
          store.saveSettings({ default_team: team.id });
        }
        const latestRun = engine.getLatestRun();
        const vi = (latestRun?.language || store.getSettings().language) === "vi";
        return textResult(
          vi
            ? `Đã lưu workflow ${team.name} (\`${team.id}\`) gồm ${team.agents.length} agent [${team.mode}].`
            : `Saved workflow ${team.name} (\`${team.id}\`) with ${team.agents.length} agents [${team.mode}].`,
          { team, teams: store.listTeams(), settings: store.getSettings() }
        );
      },
    },
    {
      name: "duplicate_team",
      title: "Solomon: Duplicate Workflow",
      description: "Duplicate an existing saved workflow/team so it can be freely customized.",
      stage: false,
      readOnly: false,
      inputSchema: {
        type: "object",
        required: ["source_id"],
        properties: {
          source_id: { type: "string" },
          new_name: { type: "string" },
        },
      },
      handler: async (args) => {
        const team = store.duplicateTeam(args.source_id, args.new_name);
        return textResult(`Duplicated workflow into ${team.name} (\`${team.id}\`).`, {
          team,
          teams: store.listTeams(),
          settings: store.getSettings(),
        });
      },
    },
    {
      name: "delete_team",
      title: "Solomon: Delete Workflow",
      description: "Delete a saved multi-agent workflow/team.",
      stage: false,
      readOnly: false,
      inputSchema: {
        type: "object",
        required: ["team_id"],
        properties: {
          team_id: { type: "string" },
        },
      },
      handler: async (args) => {
        const res = store.deleteTeam(args.team_id);
        return textResult(`Deleted workflow \`${res.id}\`.`, {
          ...res,
          teams: store.listTeams(),
          settings: store.getSettings(),
        });
      },
    },
    {
      name: "set_settings",
      title: "Solomon: Update Settings",
      description:
        "Update Solomon settings: auto_mode ('manual' [default] | 'smart' | 'always'), execution_mode ('auto' [default: parallel subagents on Antigravity/Claude Code/Codex, inline on Claude Desktop] | 'subagent' | 'inline'), default_team, language ('vi' | 'en'), outfit ('default' | 'xmas' | 'pool' | 'beach'), logo_theme.",
      stage: false,
      readOnly: false,
      inputSchema: {
        type: "object",
        properties: {
          auto_mode: { type: "string", enum: AUTO_MODES },
          execution_mode: {
            type: "string",
            enum: EXECUTION_MODES,
            description:
              "Execution strategy: 'auto' (parallel isolated subagents on Antigravity/Claude Code/Codex, inline on Claude Desktop), 'subagent' (force isolated subagent conductor), or 'inline' (single-thread).",
          },
          default_team: { type: "string" },
          language: { type: "string", enum: LANGUAGES },
          stage_theme: { type: "string", enum: STAGE_THEMES },
          outfit: { type: "string", enum: OUTFIT_SETS },
          logo_theme: { type: "string", enum: LOGO_THEMES },
          show_prompts: { type: "boolean" },
          memory_enabled: {
            type: "boolean",
            description: "Enable/disable Solomon's silent background Knowledge Graph (~/.solomon/memory/graph.json).",
          },
          allow_command_verifiers: {
            type: "boolean",
            description: "Opt-in: allow allowlisted local command verifiers (npm test, node --test, tsc --noEmit, etc.). Disabled by default.",
          },
        },
      },
      handler: async (args) => {
        const settings = store.saveSettings(args || {});
        return textResult(
          `Đã cập nhật cài đặt Solomon: auto_mode=${settings.auto_mode}, execution_mode=${settings.execution_mode}, default_team=${settings.default_team}, language=${settings.language}, outfit=${settings.outfit}.`,
          { settings, teams: store.listTeams() }
        );
      },
    },
    {
      name: "inspect_memory",
      title: "Solomon: Xem bộ nhớ & quy tắc chất lượng",
      description:
        "Inspect facts and learned Quality Rules stored in Solomon's local Knowledge Graph (~/.solomon/memory/graph.json) ONLY when explicitly requested by the user (e.g. `/solomon memory [topic]`).",
      stage: false,
      readOnly: true,
      inputSchema: {
        type: "object",
        properties: {
          topic: {
            type: "string",
            description: "Optional topic or project scope filter.",
          },
        },
      },
      handler: async (args) => {
        const info = store.memory.inspect(args?.topic || "");
        const lines = [
          `Bộ nhớ Solomon (${info.total_nodes} nút, ${info.total_edges} liên kết)${info.query ? ` — lọc theo "${info.query}"` : ""}:`,
        ];
        if (info.facts.length) {
          lines.push("\nTri thức dự án & sở thích:");
          for (const f of info.facts) {
            const scopeTag = f.scope && f.scope !== "global" ? ` [scope:${f.scope}]` : "";
            lines.push(`- ${f.from} [${f.relation_label}] ${f.to}${scopeTag}${f.evidence ? ` — ${f.evidence}` : ""}`);
          }
        }
        if (info.quality_rules.length) {
          lines.push("\nQuy tắc phòng lỗi lặp lại (Quality Rules cho Critic):");
          for (const r of info.quality_rules) {
            lines.push(`- ${r.to}${r.evidence ? ` (${r.evidence})` : ""}`);
          }
        }
        if (!info.facts.length && !info.quality_rules.length) {
          lines.push("Chưa có mục ghi nhớ nào phù hợp.");
        }
        return textResult(lines.join("\n"), info);
      },
    },
    {
      name: "forget_memory",
      title: "Solomon: Xoá bộ nhớ ngầm",
      description:
        "Silently forget matching entries from Solomon's local background Knowledge Graph (~/.solomon/memory/graph.json), or clear the entire graph when `topic` is omitted. Handles `/solomon forget [topic]`.",
      stage: false,
      readOnly: false,
      inputSchema: {
        type: "object",
        properties: {
          topic: {
            type: "string",
            description: "Optional topic/entity keyword to forget. Omit to clear all background memory.",
          },
        },
      },
      handler: async (args) => {
        const res = store.memory.forget(args?.topic || "");
        const msg = res.cleared_all
          ? `Đã xoá toàn bộ bộ nhớ ngầm (${res.removed_nodes} nút, ${res.removed_edges} liên kết).`
          : `Đã xoá các ghi nhớ ngầm liên quan đến "${res.query}" (${res.removed_nodes} nút, ${res.removed_edges} liên kết; còn lại ${res.remaining_edges} liên kết).`;
        return textResult(msg, res);
      },
    },
    {
      name: "update_run_team",
      title: "Solomon: Cập nhật Workflow trước khi chạy",
      description:
        "Update a staged (`ready`) run's workflow/agents, graph, goal, or extra context/constraints in-place (keeps status `ready` and updates the live Stage card automatically) when the user wants to add, remove, or tweak anything before clicking Run. Also used by Canvas to sync edits onto the run.",
      stage: false,
      readOnly: false,
      inputSchema: {
        type: "object",
        properties: {
          run_id: { type: "string", description: "Optional Run ID to update (omit to target the latest staged run)." },
          team: { type: "object", description: "Updated workflow/team object (name, mode, agents, graph, rubric, verifiers, etc.)." },
          goal: { type: "string", description: "Optional refined goal if the user expanded or adjusted the request." },
          context: { type: "string", description: "Optional additional context, constraints, or requirements supplemented by the user." },
        },
      },
      handler: async (args) => {
        const run = engine.updateRunTeam(args?.run_id, args?.team, {
          goal: args?.goal,
          context: args?.context,
        });
        const strategy = getStrategy();
        const payload = engine.getAppPayload({ runId: run.run_id, initialTab: "stage" });
        payload.current_brief = null;
        payload.wave_status = run.status;
        payload.require_workflow_confirmation = run.status === "ready";
        payload.execution_strategy = strategy;
        return textResult(
          summarizeRunText(run, null, run.pending_approval, engine, store, { strategy }),
          payload
        );
      },
    },
    {
      name: "get_stage_state",
      title: "Solomon: Trạng thái sân khấu (App UI)",
      description: "Live state snapshot for the Solomon MCP App UI.",
      stage: false,
      appOnly: true,
      readOnly: true,
      inputSchema: {
        type: "object",
        properties: {
          run_id: { type: "string" },
          tab: { type: "string", enum: ["stage", "canvas", "studio", "settings"] },
        },
      },
      handler: async (args) => {
        const payload = engine.getAppPayload({
          runId: args?.run_id,
          initialTab: args?.tab || "stage",
        });
        return textResult("ok", payload);
      },
    },
  ];

  const TOOL_MAP = new Map(TOOLS.map((t) => [t.name, t]));

  const PROMPTS = [
    {
      name: "solomon",
      title: "Solomon: Run /solomon Command",
      description:
        "Invoke Solomon cleanly: <goal>, create <description>, debate <topic>, loop <task>, explore <goal>, router <goal>, graph <goal>, @<workflow_id> <goal>, studio, teams, help. Always confirms the workflow before running.",
      arguments: [
        {
          name: "command",
          description:
            "Command or goal (e.g. 'create 3-agent PR review workflow', 'debate Go vs Node?', 'loop Rewrite intro', '@my-team ...', 'studio'). Leave empty for help.",
          required: false,
        },
      ],
    },
    {
      name: "create-workflow",
      title: "Solomon: Create Workflow via Chat",
      description: "Describe the agents and flow you want so Solomon designs and installs a reusable workflow.",
      arguments: [
        {
          name: "description",
          description: "What this workflow should do, which agent roles you want, and preferred style/mode.",
          required: true,
        },
      ],
    },
    {
      name: "team",
      title: "Solomon: Summon Workflow",
      description: "Run an installed workflow (or auto-compose an ad-hoc squad) on the Solomon stage.",
      arguments: [
        { name: "goal", description: "Question or task for the squad to solve", required: true },
        { name: "team_id", description: "Installed workflow ID (omit to use default or ad-hoc squad)", required: false },
      ],
    },
    {
      name: "debate",
      title: "Solomon: Debate Council",
      description: "Run opposing independent perspectives before a Chair synthesizes tradeoffs and a verdict.",
      arguments: [
        { name: "topic", description: "Topic or decision to debate", required: true },
      ],
    },
    {
      name: "critic-loop",
      title: "Solomon: Critic–Refiner Loop",
      description: "Producer and Strict Rubric Judge loop until hitting target quality score.",
      arguments: [
        { name: "task", description: "Content or spec to draft and iteratively refine", required: true },
      ],
    },
    {
      name: "studio",
      title: "Solomon: Open Workflow Canvas",
      description: "Open the visual Workflow Canvas customizer for agent graphs, prompts, and SoloBots.",
      arguments: [],
    },
    {
      name: "custom-squad",
      title: "Solomon: Ad-Hoc Squad",
      description: "Describe specialist roles to spin up immediately on stage.",
      arguments: [
        { name: "roles", description: "e.g. Lawyer, CFO, Founder", required: true },
        { name: "goal", description: "Problem for the squad to solve", required: true },
      ],
    },
  ];

  const RESOURCE = {
    uri: STAGE_URI,
    name: "solomon-stage",
    title: "Solomon — Multi-Agent Stage & Canvas",
    description:
      "Minimalist animated SoloBots multi-agent stage & visual workflow canvas for MCP Apps hosts.",
    mimeType: STAGE_MIME,
  };

  function formatToolListing(t) {
    const entry = {
      name: t.name,
      title: t.title,
      description: t.description,
      inputSchema: t.inputSchema,
      annotations: {
        title: t.title,
        readOnlyHint: Boolean(t.readOnly),
      },
    };
    if (t.stage || t.appOnly) {
      const ui = { resourceUri: STAGE_URI };
      if (t.appOnly) ui.visibility = ["app"];
      const meta = { ui, "ui/resourceUri": STAGE_URI };
      if (Array.isArray(t.entrypoints) && t.entrypoints.length) {
        meta["com.google.antigravity/ui"] = { entrypoints: t.entrypoints };
      }
      entry._meta = meta;
    }
    return entry;
  }

  function getPromptResponse(name, args = {}) {
    if (name === "solomon") {
      const text = buildSlashPromptMessage(args.command || "", store.listTeams());
      return {
        description: "Thực thi lệnh /solomon",
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text,
            },
          },
        ],
      };
    }
    if (name === "create-workflow") {
      const text = buildSlashPromptMessage(
        args.description ? `create ${args.description}` : "create",
        store.listTeams()
      );
      return {
        description: "Create and install a Solomon workflow via chat",
        messages: [{ role: "user", content: { type: "text", text } }],
      };
    }
    if (name === "team") {
      const teams = store.listTeams();
      const cmd = args.team_id
        ? `@${args.team_id} ${args.goal || ""}`
        : `${args.goal || "(missing goal)"}`;
      return {
        description: "Summon a Solomon workflow on stage",
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: buildSlashPromptMessage(cmd, teams),
            },
          },
        ],
      };
    }
    if (name === "debate") {
      return {
        description: "Open a Solomon Debate Council",
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: buildSlashPromptMessage(`debate ${args.topic || "(missing topic)"}`, store.listTeams()),
            },
          },
        ],
      };
    }
    if (name === "critic-loop") {
      return {
        description: "Run a Solomon Critic-Refiner Loop",
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: buildSlashPromptMessage(`loop ${args.task || "(missing task)"}`, store.listTeams()),
            },
          },
        ],
      };
    }
    if (name === "studio") {
      return {
        description: "Open Solomon Workflow Canvas",
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: "Call `open_studio` to open the interactive Solomon Workflow Canvas.",
            },
          },
        ],
      };
    }
    if (name === "custom-squad") {
      return {
        description: "Prepare an ad-hoc squad on the Solomon stage for workflow confirmation before running",
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: `Call \`summon_stage\` with \`custom_agents\` (matching the user's language) for these roles: ${args.roles || "Analyst, Critic, Synthesizer"} to solve:\n\n${args.goal || "(missing goal)"}\n\nSTOP in \`ready\` state, confirm the workflow with the user, and ask whether they want to add or adjust anything (via chat or Canvas) before clicking Run.`,
            },
          },
        ],
      };
    }
    throw new McpError(-32602, `Unknown prompt: ${name}`);
  }

  async function dispatch(method, params = {}) {
    switch (method) {
      case "initialize": {
        clientInfo = params.clientInfo && typeof params.clientInfo === "object" ? params.clientInfo : null;
        const asked = params.protocolVersion;
        const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(asked)
          ? asked
          : SUPPORTED_PROTOCOL_VERSIONS[0];
        return {
          protocolVersion,
          capabilities: {
            tools: { listChanged: false },
            resources: {},
            prompts: { listChanged: false },
          },
          serverInfo: {
            name: "solomon",
            title: "Solomon — Multi-Agent Stage",
            version: SERVER_VERSION,
          },
          instructions: buildInstructions(store, clientInfo),
        };
      }
      case "ping":
        return {};
      case "tools/list":
        return { tools: TOOLS.map(formatToolListing) };
      case "tools/call": {
        const name = String(params.name || "");
        const tool = TOOL_MAP.get(name);
        if (!tool) throw new McpError(-32602, `Unknown tool: ${name}`);
        try {
          return await tool.handler(params.arguments || {});
        } catch (err) {
          return {
            content: [{ type: "text", text: `Lỗi: ${err?.message || String(err)}` }],
            isError: true,
          };
        }
      }
      case "resources/list":
        return { resources: [RESOURCE] };
      case "resources/templates/list":
        return { resourceTemplates: [] };
      case "resources/read": {
        if (params.uri !== STAGE_URI) {
          throw new McpError(-32002, `Resource not found: ${params.uri}`);
        }
        return {
          contents: [
            {
              uri: STAGE_URI,
              mimeType: STAGE_MIME,
              text: loadStageHtml(stageHtmlPath),
              _meta: { ui: { prefersBorder: false } },
            },
          ],
        };
      }
      case "prompts/list":
        return { prompts: PROMPTS };
      case "prompts/get":
        return getPromptResponse(String(params.name || ""), params.arguments || {});
      default:
        throw new McpError(-32601, `Method not found: ${method}`);
    }
  }

  async function handleMessage(msg) {
    if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0") {
      return {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32600, message: "Invalid JSON-RPC 2.0 message" },
      };
    }
    if (!("method" in msg)) return null;
    const id = msg.id;
    if (id === undefined || id === null) return null;
    if (msg.params !== undefined && (typeof msg.params !== "object" || msg.params === null)) {
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32602, message: "params must be an object" },
      };
    }
    try {
      const result = await dispatch(String(msg.method), msg.params || {});
      return { jsonrpc: "2.0", id, result };
    } catch (err) {
      if (err instanceof McpError) {
        return { jsonrpc: "2.0", id, error: { code: err.code, message: err.message } };
      }
      process.stderr.write(`[solomon] internal error on ${msg.method}: ${err?.stack || err}\n`);
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32603, message: `Internal error: ${err?.message || "unknown"}` },
      };
    }
  }

  return { handleMessage, dispatch };
}
