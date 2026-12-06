import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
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

function buildInstructions(store) {
  const settings = store.getSettings();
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
      "AUTO-STAGE MODE = ALWAYS: Unless the user explicitly asks for a quick direct reply without agents, call `summon_stage` first for every user question so the Solomon stage appears in the conversation.";
  } else if (settings.auto_mode === "smart") {
    triggerPolicy =
      "AUTO-STAGE MODE = SMART: Proactively call `summon_stage` whenever the user's request benefits from multiple perspectives, analysis, planning, brainstorming, writing/editing, architecture/code design, review, comparison, or decision-making. Skip the stage for trivial greetings, 1-line factual lookups, or tiny clarifications.";
  } else {
    triggerPolicy =
      "AUTO-STAGE MODE = MANUAL (default): NEVER auto-trigger or summon Solomon on ordinary messages. ONLY invoke Solomon tools when the user explicitly writes `/solomon`, `@solomon`, or `$solomon` (or explicitly asks for Solomon by name).";
  }

  return [
    "Solomon is a minimalist multi-agent stage & Quality Engine plugin for MCP hosts (Claude Desktop, Claude Code, Google Antigravity, OpenAI Codex). Each host keeps its own isolated local data directory. YOU (the host AI) play every agent role while Solomon orchestrates the flow (Pipeline, Parallel Graph Waves, Blind Debate Council, Rubric-Gated Critic-Refiner Loop, Explore-Prune Tournament, Auto-Router, Pre-Flight Ambiguity Gate, Deterministic Verifiers, Human Approval Gates) and renders the animated SoloBots stage right in the conversation (or via the companion Local Web Stage for terminal clients).",
    "",
    triggerPolicy,
    `Default workflow: ${defaultTeam ? `\`${defaultTeam.id}\`` : "(none installed yet — compose ad-hoc `custom_agents` on the fly)"}. UI fallback language: \`${settings.language}\` (agent language always follows the user's question). Default outfit: \`${settings.outfit}\`.`,
    "",
    "LANGUAGE MATCHING (USER QUESTION DRIVES AGENT LANGUAGE):",
    "- Always match the language of the user's question: if the user writes in Vietnamese, compose agent names/roles/prompts, preview summaries, `speech` labels, `output`, and final answers in Vietnamese; if the user writes in English, do all of them in English.",
    "",
    "PREVIEW-FIRST WORKFLOW (REVIEW & EDIT BEFORE RUNNING):",
    "- `summon_stage` defaults to `auto_start: false` (`status: 'ready'`). NEVER rush straight into `step_complete` after creating or loading a multi-agent system unless the user explicitly asked to run immediately (`/solomon now ...` or `auto_start: true`).",
    "- Whenever `summon_stage` returns `status: 'ready'`, STOP and present a clear, concise overview of the multi-agent system in chat (workflow mode, each agent's name, role, task/responsibility, and which agents run sequentially vs in parallel).",
    "- Invite the user to edit agents, prompts, or graph connections in **Customize (Canvas)** on the stage or ask in chat to adjust the lineup, and click **Run** (or reply in chat to confirm) when ready.",
    "- Only after the user clicks **Run** or confirms in chat, call `start_stage_run(run_id)` (if still `ready`) and proceed with `step_complete`.",
    "",
    "ZERO PRE-INSTALLED WORKFLOWS (CHAT-FIRST WORKFLOW CREATION):",
    "- Solomon intentionally ships with NO built-in preset workflows. Every workflow is created and owned by the user via chat or Canvas.",
    "- **Install / create via chat**: Whenever the user asks to create, install, or configure a workflow/squad (e.g. 'create a code review workflow', 'set up a debate team for product decisions', '/solomon create ...'), design 2–8 specialized agents with crisp role-specific prompts in the user's language, choose the right `mode` (`pipeline` | `graph` | `debate` | `critic_loop` | `explore_prune` | `auto_router`), attach optional `rubric`, `verifiers`, `approval_after`, `graph`, and SoloBots styling, then save it immediately via `save_team` (the first saved workflow automatically becomes the default).",
    "- **Instant ad-hoc runs when no workflow is installed (or when no saved workflow matches a requested mode)**: Do NOT stall or complain about missing presets. Compose 2–5 tailored `custom_agents` (matching the user's goal & language) and call `summon_stage(goal, custom_agents: [...], mode: ...)` in `ready` state so the user can review/edit before running. Once the run finishes and you present the final answer, briefly offer to save that squad as a reusable workflow via `save_team` if the user liked it.",
    "",
    "EXPLICIT COMMANDS (`/solomon` / `@solomon` / `$solomon`) — ALWAYS HONOR EVEN IN MANUAL MODE:",
    "Whenever the user invokes `/solomon`, `@solomon`, or `$solomon` (case-insensitive), immediately execute the matching Solomon tool:",
    "- `/solomon <goal>` or `@solomon <goal>` -> `summon_stage(goal)` (defaults to `auto_start: false` preview-first; uses default workflow or tailored `custom_agents` if none installed).",
    "- `/solomon now <goal>` or `@solomon now <goal>` -> `summon_stage(goal, auto_start: true)` to run immediately without preview.",
    "- `/solomon create <description>` (or `new` / `setup` / `install`) -> design & save a custom workflow via `save_team`.",
    "- `/solomon debate <topic>` -> prepare in `debate` mode (matching installed workflow or `custom_agents` with `mode: 'debate'`).",
    "- `/solomon loop <task>` or `/solomon critic <task>` -> prepare in `critic_loop` mode.",
    "- `/solomon explore <goal>` -> prepare in `explore_prune` mode (Diverge -> Pairwise Judge -> Crossover).",
    "- `/solomon router <goal>` -> prepare in `auto_router` mode.",
    "- `/solomon graph <goal>` -> prepare in `graph` (parallel DAG) mode.",
    "- `/solomon plan [@workflow_id|mode] <goal>` -> `summon_stage(goal, ..., auto_start: false)` so the user can edit on Canvas before clicking `Run`.",
    "- `/solomon @<workflow_id> <goal>` -> `summon_stage(goal, team_id: '<workflow_id>')`.",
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
    "1. Call `summon_stage(goal, team_id?, custom_agents?, mode?, auto_start?, preflight?, scope?, language?)` — opens the Solomon Stage in `ready` state by default (`auto_start: false`). Present the agents, roles, tasks, and execution flow to the user and WAIT until they click `Run` or confirm (unless `auto_start: true`).",
    "2. Once running (after `start_stage_run` or `auto_start: true`), roleplay the active agent faithfully following its `instructions` and topology-isolated `prior_handoffs`, then call `step_complete(...)`.",
    "   - If `parallel_briefs` contains multiple independent agents in the same wave and your host supports parallel subagents or parallel tool calls, you may execute them concurrently and submit `step_complete` for each `agent_id`.",
    "   - Keep `speech` strictly a short status/activity phrase (2–5 words in the user's language, e.g. 'Analyzing architecture', 'Đang phân tích') — NEVER put long prose in `speech`.",
    "   - Put the agent's real substantive work in `output` (optionally add concise `key_points` and `claims` / `claim_verdicts` to track verified facts vs assumptions).",
    "   - On `critique` turns: pass `rubric_scores` (server computes weighted score, enforces per-axis minimums & blocker veto) + `issues` (with `severity`: blocker|major|minor) + `issue_updates` + `checked_points` (required when scoring >= 9.0 on round 1). On producer refinement rounds, address all open blockers via `resolved_issues`.",
    "   - On `route` turns: pass `selected_agents`. On `pairwise_judge` turns (`explore_prune`): pass `pairwise_comparisons`. On `preflight` turns: pass `ambiguity` (+ `clarifying_questions` & `default_assumptions` if `'high'`).",
    "   - Deterministic verifiers (`code_syntax`, `math_audit`, `constraints`, `grounding`, opt-in `command`) run automatically when attached; if a check fails, Solomon returns the exact machine error so the agent self-corrects before advancing.",
    "   - On the final step, optionally pass 1–4 concise durable triples in `memory_facts` to silently enrich Solomon's local Knowledge Graph. Keep memory invisible unless the user asks.",
    "   - Mid-turn you may call `agent_speak` with a short 2–5 word activity status.",
    "3. `step_complete` returns the next agent's brief. Repeat until status is `completed` or `waiting_approval`.",
    "4. If status is `waiting_approval` (approval gate or pre-flight clarification), pause and ask the user concisely so they can Approve / Revise / Stop or reply in chat.",
    "5. When `completed`, present a clear, well-structured final answer in the user's language. Whenever the completed workflow is unsaved (ad-hoc `custom_agents`) or was modified during the session, concisely ask the user at the end if they would like to save this workflow for future reuse (and if they agree, call `save_team` with a clear name).",
    "",
    "CUSTOMIZATION:",
    "- The user can click `Customize` on the stage (or you can call `open_studio`) to open the visual Workflow Canvas customizer (drag nodes, pan/zoom the canvas, connect parallel branches, edit prompts, pick SoloBots characters & outfits: default / xmas / pool / beach).",
    "- If the user clicks `Run` on a staged session, call `start_stage_run(run_id)` (if still `ready`) to fetch the first brief and execute the team.",
    "- If the user asks in chat to create/edit/delete a workflow or change settings/outfits, call `save_team` / `delete_team` / `set_settings` directly.",
  ].join("\n");
}

function textResult(text, structured) {
  const out = { content: [{ type: "text", text }] };
  if (structured !== undefined) out.structuredContent = structured;
  return out;
}

function formatSingleBrief(brief, vi) {
  const out = [];
  out.push(
    vi
      ? `=== LƯỢT HIỆN TẠI: ${brief.agent_name} (${brief.agent_id}) · ${brief.phase} · bước ${brief.step} ===`
      : `=== ACTIVE TURN: ${brief.agent_name} (${brief.agent_id}) · ${brief.phase} · step ${brief.step} ===`
  );
  out.push(vi ? `Vai trò: ${brief.role}` : `Role: ${brief.role}`);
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

function isTeamDifferentFromSaved(runTeam, savedTeam) {
  if (!savedTeam || !runTeam) return true;
  if (savedTeam.mode !== runTeam.mode) return true;
  const a1 = Array.isArray(savedTeam.agents) ? savedTeam.agents : [];
  const a2 = Array.isArray(runTeam.agents) ? runTeam.agents : [];
  if (a1.length !== a2.length) return true;
  for (let i = 0; i < a1.length; i += 1) {
    if (
      a1[i].id !== a2[i].id ||
      a1[i].name !== a2[i].name ||
      a1[i].role !== a2[i].role ||
      a1[i].prompt !== a2[i].prompt
    ) {
      return true;
    }
  }
  const e1 = JSON.stringify(savedTeam.graph?.edges || []);
  const e2 = JSON.stringify(runTeam.graph?.edges || []);
  return e1 !== e2;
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

function summarizeRunText(run, brief, waitingApproval, engine, store) {
  const vi = (run.language || "en") === "vi";
  const lines = [
    `${run.team.name} [${run.run_id}] — status: ${run.status} | mode: ${run.team.mode} | lang: ${vi ? "vi" : "en"}`,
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
        ? "SÂN KHẤU ĐÃ SẴN SÀNG (CHƯA CHẠY): KHÔNG gọi `step_complete` hay `start_stage_run` ngay. Hãy trình bày ngắn gọn cho người dùng biết hệ multi-agent đang có những agent nào, vai trò/nhiệm vụ gì và chạy tuần tự hay song song; mời họ chỉnh sửa thêm trên Canvas (`Tuỳ chỉnh`) hoặc góp ý trong chat, và khi ổn thì bấm nút **Run** trên sân khấu (hoặc nhắn xác nhận chạy)."
        : "STAGE READY (NOT RUNNING YET): Do NOT call `step_complete` or `start_stage_run` yet. Present a concise overview of this multi-agent system (agents, roles, responsibilities, and sequential/parallel waves) to the user; invite them to customize via Canvas (`Customize`) or chat, and wait until they click **Run** on the stage (or confirm in chat)."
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
    if (Array.isArray(brief.parallel_briefs) && brief.parallel_briefs.length > 1) {
      lines.push(
        vi
          ? `=== ĐỢT CHẠY SONG SONG (${brief.parallel_briefs.length} AGENT ĐỘC LẬP) ===`
          : `=== PARALLEL WAVE (${brief.parallel_briefs.length} INDEPENDENT AGENTS) ===`
      );
      lines.push(
        vi
          ? "Bạn có thể chạy đồng thời các agent bên dưới (qua subagent song song hoặc gọi `step_complete` song song cho từng `agent_id`) mà không để nhánh này sao chép nhánh kia:\n"
          : "You may execute these independent agents concurrently (via parallel subagents or parallel `step_complete` calls for each `agent_id`) without leaking sibling branches:\n"
      );
      for (const pb of brief.parallel_briefs) {
        lines.push(formatSingleBrief(pb, vi));
        lines.push("");
      }
    } else {
      lines.push(formatSingleBrief(brief, vi));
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
      if (saveCheck.reason === "modified") {
        lines.push(
          vi
            ? `GỢI Ý LƯU WORKFLOW: Workflow vừa chạy có thay đổi so với bản đã lưu (\`${run.team.id}\`). Sau khi trình bày kết quả cuối, hãy hỏi ngắn gọn người dùng xem họ có muốn lưu lại phiên bản workflow này bằng \`save_team\` không.`
            : `SAVE WORKFLOW PROMPT: This run's workflow differs from the saved version (\`${run.team.id}\`). After presenting the final answer, concisely ask the user whether they would like to save this updated workflow via \`save_team\`.`
        );
      } else {
        lines.push(
          vi
            ? "GỢI Ý LƯU WORKFLOW: Sau khi trình bày kết quả cuối cùng, hãy hỏi ngắn gọn người dùng xem họ có muốn lưu workflow này lại để dùng cho các lần sau không (nếu người dùng đồng ý, gọi `save_team` với tên rõ ràng; có thể hỏi thêm có đặt làm mặc định không)."
            : "SAVE WORKFLOW PROMPT: After presenting the final answer, concisely ask the user whether they would like to save this workflow for future reuse (if they agree, call `save_team` with a clear name and optionally `set_as_default: true`)."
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
      output_hint: { type: "string", description: "Optional expected output format." },
      prior_lens: { type: "string", description: "Optional orthogonal framing lens (used in explore_prune / debate)." },
      approval_after: { type: "boolean", description: "Pause for human approval after this agent finishes." },
      is_critic: { type: "boolean", description: "Mark as scoring critic in critic_loop mode." },
      is_synthesizer: { type: "boolean", description: "Mark as final chair/synthesizer in debate or explore_prune mode." },
      is_judge: { type: "boolean", description: "Mark as pairwise tournament judge in explore_prune mode." },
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
        "Prepare (or start) a multi-agent stage session, render the live animated SoloBots stage, and by default (auto_start: false) return a ready-state overview of all agents, roles, tasks, and execution waves so the user can review/edit before clicking Run. Also handles `/solomon`, `@solomon`, and `$solomon` commands.",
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
            description: "Ad-hoc list of 2–8 agents tailored on the fly for this session (matching the user's question language).",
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
          auto_start: {
            type: "boolean",
            description:
              "Default: false (preview-first). Opens stage in ready state so the user reviews agents & tasks or customizes in Canvas before clicking Run. Pass true ONLY if the user explicitly asked to run immediately without preview.",
          },
        },
      },
      handler: async (args) => {
        const startArgs = { ...(args || {}) };
        if (startArgs.auto_start === undefined) startArgs.auto_start = false;
        const { run, brief } = engine.startRun(startArgs);
        const payload = engine.getAppPayload({ runId: run.run_id, initialTab: "stage" });
        payload.current_brief = brief;
        return textResult(summarizeRunText(run, brief, null, engine, store), payload);
      },
    },
    {
      name: "start_stage_run",
      title: "Solomon: Chạy Sân khấu",
      description:
        "Start a staged (ready) Solomon run or re-run an existing run from the beginning, returning Agent #1's brief.",
      stage: false,
      readOnly: false,
      inputSchema: {
        type: "object",
        required: ["run_id"],
        properties: {
          run_id: { type: "string", description: "Run ID to start or re-run." },
        },
      },
      handler: async (args) => {
        const { run, brief } = engine.startPreparedRun(args.run_id);
        const payload = engine.getAppPayload({ runId: run.run_id, initialTab: "stage" });
        payload.current_brief = brief;
        return textResult(summarizeRunText(run, brief, null, engine, store), payload);
      },
    },
    {
      name: "cancel_run",
      title: "Solomon: Dừng phiên",
      description: "Stop an active or paused Solomon stage run immediately.",
      stage: false,
      readOnly: false,
      inputSchema: {
        type: "object",
        required: ["run_id"],
        properties: {
          run_id: { type: "string", description: "Run ID to stop." },
        },
      },
      handler: async (args) => {
        const run = engine.cancelRun(args.run_id);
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
        const { run, brief, waiting_approval, verification_failed } = engine.completeStep(args || {});
        const saveCheck = shouldSuggestSavingWorkflow(run, store);
        return textResult(summarizeRunText(run, brief, waiting_approval, engine, store), {
          run_id: run.run_id,
          status: run.status,
          suggest_save_workflow: saveCheck.suggest,
          save_workflow_reason: saveCheck.reason,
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
        });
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
        const { run, brief } = engine.approveGate(args.run_id, args.decision, args.feedback);
        const payload = engine.getAppPayload({ runId: run.run_id, initialTab: "stage" });
        payload.current_brief = brief;
        return textResult(summarizeRunText(run, brief, null, engine, store), payload);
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
        const text = run
          ? summarizeRunText(run, engine.buildCurrentBrief(run), run.pending_approval, engine, store)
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
        "Create a new custom multi-agent team or update an existing team (agents, workflow graph, prompts, mode, loop settings, SoloBots visuals & outfits).",
      stage: false,
      readOnly: false,
      inputSchema: {
        type: "object",
        required: ["name", "agents"],
        properties: {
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
        const team = store.saveTeam(args || {});
        if (args?.set_as_default) {
          store.saveSettings({ default_team: team.id });
        }
        return textResult(
          `Đã lưu đội ${team.name} (\`${team.id}\`) gồm ${team.agents.length} agent [${team.mode}].`,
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
        "Update Solomon settings: auto_mode ('manual' [default] | 'smart' | 'always'), default_team, language ('vi' | 'en'), outfit ('default' | 'xmas' | 'pool' | 'beach'), logo_theme.",
      stage: false,
      readOnly: false,
      inputSchema: {
        type: "object",
        properties: {
          auto_mode: { type: "string", enum: AUTO_MODES },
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
          `Đã cập nhật cài đặt Solomon: auto_mode=${settings.auto_mode}, default_team=${settings.default_team}, language=${settings.language}, outfit=${settings.outfit}.`,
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
      title: "Solomon: Cập nhật đội của phiên (App UI)",
      description: "Sync edited Canvas workflow team onto an active/ready run.",
      stage: false,
      appOnly: true,
      readOnly: false,
      inputSchema: {
        type: "object",
        required: ["run_id", "team"],
        properties: {
          run_id: { type: "string" },
          team: { type: "object" },
        },
      },
      handler: async (args) => {
        const run = engine.updateRunTeam(args.run_id, args.team);
        const payload = engine.getAppPayload({ runId: run.run_id, initialTab: "stage" });
        return textResult("ok", payload);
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
        "Invoke Solomon cleanly: <goal>, create <description>, debate <topic>, loop <task>, explore <goal>, router <goal>, graph <goal>, plan <goal>, @<workflow_id> <goal>, studio, teams, help.",
      arguments: [
        {
          name: "command",
          description:
            "Command or goal (e.g. 'create 3-agent PR review workflow', 'debate Go vs Node?', 'loop Rewrite intro', 'plan ...', '@my-team ...', 'studio'). Leave empty for help.",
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
        description: "Spin up an ad-hoc squad on the Solomon stage (preview before running)",
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: `Call \`summon_stage\` with \`auto_start=false\` and \`custom_agents\` (matching the user's language) for these roles: ${args.roles || "Analyst, Critic, Synthesizer"} to solve:\n\n${args.goal || "(missing goal)"}\n\nPresent the proposed agents, roles, tasks, and execution flow to the user first so they can review or customize before clicking Run.`,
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
          instructions: buildInstructions(store),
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
              _meta: { ui: { prefersBorder: true } },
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
