import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MEMORY_NODE_TYPES, MEMORY_RELATIONS } from "./memory.mjs";
import { buildSlashPromptMessage } from "./slash.mjs";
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
  const teamLines = teams
    .map((t) => `- \`${t.id}\` (${t.name}, mode: ${t.mode}, ${t.agents.length} agents): ${t.description}`)
    .join("\n");

  let triggerPolicy;
  if (settings.auto_mode === "always") {
    triggerPolicy =
      "AUTO-STAGE MODE = ALWAYS: Unless the user explicitly asks for a quick direct reply without agents, call `summon_stage` first for every user question so the Solomon stage appears live in the conversation.";
  } else if (settings.auto_mode === "manual") {
    triggerPolicy =
      "AUTO-STAGE MODE = MANUAL: Only call `summon_stage` when the user asks to use Solomon, a team, multi-agent, debate, critic loop, or stage.";
  } else {
    triggerPolicy =
      "AUTO-STAGE MODE = SMART (default): Proactively call `summon_stage` whenever the user's request benefits from multiple perspectives, analysis, planning, brainstorming, writing/editing, architecture/code design, review, comparison, or decision-making. Skip the stage for trivial greetings, 1-line factual lookups, or tiny clarifications.";
  }

  return [
    "Solomon is a minimalist multi-agent stage plugin for MCP hosts (Claude Desktop, Claude Code, Google Antigravity, OpenAI Codex). YOU (the host AI) play every agent role in turn while Solomon orchestrates the flow (Pipeline, Parallel Graph Waves, Debate Council, Critic-Refiner Loop, Auto-Router, Human Approval Gates) and renders the animated SoloBots stage right in the conversation (or via the companion Local Web Stage for terminal clients).",
    "",
    triggerPolicy,
    `Default team: \`${settings.default_team}\`. Preferred UI language: \`${settings.language}\`. Default outfit: \`${settings.outfit}\`.`,
    "",
    "SLASH COMMANDS (`/solomon`) — ALWAYS HONOR EVEN IN MANUAL MODE (also `$solomon` in Codex):",
    "Whenever the user's message starts with `/solomon` or `$solomon` (case-insensitive), immediately execute the matching Solomon tool:",
    "- `/solomon <goal>` -> `summon_stage(goal)` with default team.",
    "- `/solomon debate <topic>` -> `summon_stage(goal, team_id: 'devils-council')`.",
    "- `/solomon loop <task>` or `/solomon critic <task>` -> `summon_stage(goal, team_id: 'critic-loop')`.",
    "- `/solomon code <task>` -> `summon_stage(goal, team_id: 'code-squad')`.",
    "- `/solomon router <goal>` -> `summon_stage(goal, team_id: 'smart-router')`.",
    "- `/solomon plan [@team_id] <goal>` -> `summon_stage(goal, team_id?, auto_start: false)` so the user can edit on Canvas before clicking `Run`.",
    "- `/solomon @<team_id> <goal>` -> `summon_stage(goal, team_id: '<team_id>')`.",
    "- `/solomon studio [team_id]` or `/solomon canvas [team_id]` -> `open_studio(team_id?)`.",
    "- `/solomon teams` -> `list_teams()`.",
    "- `/solomon view [run_id]` -> `view_stage(run_id?)`.",
    "- `/solomon stop [run_id]` -> `cancel_run(run_id)`.",
    "- `/solomon forget [topic]` -> `forget_memory(topic?)` (silently clears background memory for a topic or all).",
    "- `/solomon` or `/solomon help` -> briefly list the `/solomon` commands and available teams (call `list_teams` if helpful).",
    "",
    "AVAILABLE TEAMS:",
    teamLines,
    "",
    "EXECUTION LOOP (clean, minimal stage):",
    "1. Call `summon_stage(goal, team_id?, auto_start?)` — opens the live Solomon Stage. Pass `auto_start: false` when the user wants to inspect or customize the workflow canvas before clicking `Run`; otherwise it starts immediately and returns Agent #1's brief. You can also pass `custom_agents` (and optional `graph` edges for parallel waves) to build an ad-hoc squad.",
    "2. Roleplay the active agent faithfully following its `instructions` and `prior_handoffs`, then call `step_complete(run_id, agent_id, speech, output, score?, selected_agents?)`.",
    "   - Keep `speech` strictly a short status/activity phrase (2–5 words, e.g. 'Đang phân tích', 'Đang phản biện', 'Đã chốt phương án') — NEVER put long output text in `speech`; the stage shows brief activity pills only and never streams output prose.",
    "   - Put the agent's real substantive work in `output`.",
    "   - If the phase is `critique`, ALWAYS pass numeric `score` (0–10).",
    "   - If the phase is `route`, ALWAYS pass `selected_agents` (array of chosen specialist IDs).",
    "   - On the final step, optionally pass 1–4 concise durable triples in `memory_facts` (project stack, user preferences, constraints, decisions) to silently enrich Solomon's local background Knowledge Graph for future chats. Keep memory completely invisible — never mention or display internal memory unless the user asks.",
    "   - Mid-turn you may call `agent_speak` with a short 2–5 word activity status (e.g. 'Đang quét đối thủ').",
    "3. `step_complete` immediately returns the next agent's brief. Repeat until status is `completed` or `waiting_approval`.",
    "4. If status is `waiting_approval`, pause and summarize the proposal so the user can click Approve / Revise / Stop on the stage (or reply in chat).",
    "5. When `completed`, present a clear, well-structured final answer to the user.",
    "",
    "CUSTOMIZATION:",
    "- The user can click `Tuỳ chỉnh` on the stage (or you can call `open_studio`) to open the visual Workflow Canvas customizer (drag nodes, connect parallel branches, edit prompts, pick SoloBots characters & outfits: default / xmas / pool / beach).",
    "- If the user clicks `Run` on a staged session, call `start_stage_run(run_id)` to fetch the first brief and execute the team.",
    "- If the user asks in chat to create/edit/delete a team or change settings/outfits, call `save_team` / `delete_team` / `set_settings` directly.",
  ].join("\n");
}

function textResult(text, structured) {
  const out = { content: [{ type: "text", text }] };
  if (structured !== undefined) out.structuredContent = structured;
  return out;
}

function summarizeRunText(run, brief, waitingApproval) {
  const lines = [
    `${run.team.name} [${run.run_id}] — status: ${run.status}`,
    `Mục tiêu: ${run.goal}`,
  ];
  for (const a of run.team.agents) {
    const st = run.agent_states[a.id] || {};
    const scorePart = st.score !== null && st.score !== undefined ? ` (${st.score}/10)` : "";
    const speechPart = st.speech ? ` — "${st.speech}"` : "";
    lines.push(`- ${a.name} (${a.id}): ${st.status || "pending"}${scorePart}${speechPart}`);
  }
  if (run.status === "ready") {
    lines.push("");
    lines.push("SÂN KHẤU ĐÃ SẴN SÀNG: Người dùng có thể bấm `Run` để bắt đầu hoặc `Tuỳ chỉnh` để mở Canvas chỉnh sửa đội hình.");
  } else if (waitingApproval) {
    lines.push("");
    lines.push(
      `CHỜ DUYỆT tại bước ${waitingApproval.agent_name}: hãy tóm tắt kết quả cho người dùng duyệt trực tiếp trên sân khấu (hoặc gọi approve_gate sau khi người dùng trả lời).`
    );
  } else if (brief) {
    lines.push("");
    lines.push(`=== LƯỢT HIỆN TẠI: ${brief.agent_name} (${brief.agent_id}) · ${brief.phase} · bước ${brief.step} ===`);
    lines.push(`Vai trò: ${brief.role}`);
    lines.push(`Hướng dẫn:\n${brief.instructions}`);
    if (brief.prior_handoffs.length) {
      lines.push("\nKết quả từ các agent trước:");
      for (const h of brief.prior_handoffs) {
        lines.push(`• ${h.agent} [${h.phase} #${h.round}${h.score != null ? `, ${h.score}/10` : ""}]:\n${h.output}`);
      }
    }
    lines.push(
      `\nHãy nhập vai "${brief.agent_name}" rồi gọi \`step_complete\` với tham số bắt buộc: ${brief.required_params.join(", ")}.`
    );
  } else if (run.status === "completed") {
    lines.push("");
    if (run.team.mode === "critic_loop" && run.loop?.best_score != null) {
      lines.push(
        `HOÀN TẤT VÒNG LẶP: Bản tốt nhất đạt ${run.loop.best_score}/10 ở vòng #${run.loop.best_round} (${run.loop.stop_reason}).`
      );
    } else {
      lines.push("HOÀN TẤT: Toàn bộ đội agent đã xong lượt. Hãy trình bày câu trả lời cuối cùng rõ ràng cho người dùng.");
    }
  }
  return lines.join("\n");
}

/**
 * Create a Solomon MCP protocol handler.
 * @param {{ store: import("./store.mjs").SolomonStore, engine: import("./engine.mjs").StageEngine, stageHtmlPath?: string }} deps
 */
export function createProtocolHandler({ store, engine, stageHtmlPath }) {
  const AGENT_SCHEMA = {
    type: "object",
    required: ["name", "prompt"],
    properties: {
      id: { type: "string", description: "Optional slug ID (auto-generated from name if omitted)." },
      name: { type: "string", description: "Display name of the agent." },
      role: { type: "string", description: "Short role/title shown under the bot." },
      prompt: { type: "string", description: "System instructions / persona for this agent." },
      output_hint: { type: "string", description: "Optional expected output format." },
      approval_after: { type: "boolean", description: "Pause for human approval after this agent finishes." },
      is_critic: { type: "boolean", description: "Mark as scoring critic in critic_loop mode." },
      is_synthesizer: { type: "boolean", description: "Mark as final chair/synthesizer in debate mode." },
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
      title: "Solomon: Mở Sân khấu Agent",
      description:
        "Start or prepare a multi-agent stage session, render the live animated SoloBots stage (in MCP Apps hosts like Claude Desktop & Antigravity, with clean text fallback in CLI hosts), and return the first agent's brief (when auto_start is true). Also handles `/solomon` / `$solomon` commands.",
      stage: true,
      readOnly: false,
      inputSchema: {
        type: "object",
        required: ["goal"],
        properties: {
          goal: { type: "string", description: "The user's question, task, or problem to solve." },
          team_id: {
            type: "string",
            description: "ID of a preset or custom team. Omit to use the user's default team.",
          },
          custom_agents: {
            type: "array",
            minItems: 2,
            maxItems: 8,
            items: AGENT_SCHEMA,
            description: "Optional ad-hoc list of 2–8 agents created on the fly for this session.",
          },
          mode: {
            type: "string",
            enum: TEAM_MODES,
            description: "Orchestration mode when using custom_agents (default: pipeline, or graph if edges provided).",
          },
          graph: GRAPH_SCHEMA,
          outfit: { type: "string", enum: OUTFIT_SETS },
          title: { type: "string", description: "Optional short title." },
          context: { type: "string", description: "Optional extra background context or constraints." },
          stage_theme: { type: "string", enum: STAGE_THEMES },
          auto_start: {
            type: "boolean",
            description: "If false, opens the stage in ready state so the user can customize in Canvas or click Run.",
          },
        },
      },
      handler: async (args) => {
        const { run, brief } = engine.startRun(args || {});
        const payload = engine.getAppPayload({ runId: run.run_id, initialTab: "stage" });
        payload.current_brief = brief;
        return textResult(summarizeRunText(run, brief, null), payload);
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
        return textResult(summarizeRunText(run, brief, null), payload);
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
            description: "Required in critic_loop critique turns: quality score from 0 to 10.",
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
                evidence: { type: "string", description: "Optional short rationale (<= 160 chars)." },
              },
            },
          },
        },
      },
      handler: async (args) => {
        const { run, brief, waiting_approval } = engine.completeStep(args || {});
        return textResult(summarizeRunText(run, brief, waiting_approval), {
          run_id: run.run_id,
          status: run.status,
          waiting_approval: waiting_approval || null,
          current_brief: brief,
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
        return textResult(summarizeRunText(run, brief, null), payload);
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
        return textResult(
          `Đã mở Solomon Canvas với ${payload.teams.length} đội agent (chế độ tự động: ${payload.settings.auto_mode}, đội mặc định: ${payload.settings.default_team}).`,
          payload
        );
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
          ? summarizeRunText(run, engine.buildCurrentBrief(run), run.pending_approval)
          : "Chưa có phiên sân khấu nào. Hãy gọi `summon_stage` để bắt đầu.";
        return textResult(text, payload);
      },
    },
    {
      name: "list_teams",
      title: "Solomon: Danh sách đội Agent",
      description: "List all built-in and custom multi-agent teams along with current Solomon settings.",
      stage: false,
      readOnly: true,
      inputSchema: { type: "object", properties: {} },
      handler: async () => {
        const teams = store.listTeams();
        const settings = store.getSettings();
        const lines = teams.map(
          (t) =>
            `- ${t.name} (\`${t.id}\`) [${t.mode}]${t.id === settings.default_team ? " [DEFAULT]" : ""}: ${t.agents.map((a) => a.name).join(" -> ")}`
        );
        return textResult(
          `Chế độ tự động: ${settings.auto_mode} | Đội mặc định: ${settings.default_team} | Trang phục: ${settings.outfit}\n\n${lines.join("\n")}`,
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
      title: "Solomon: Nhân bản đội Agent",
      description: "Duplicate an existing preset or custom team so it can be freely customized.",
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
        return textResult(`Đã nhân bản thành ${team.name} (\`${team.id}\`).`, {
          team,
          teams: store.listTeams(),
          settings: store.getSettings(),
        });
      },
    },
    {
      name: "delete_team",
      title: "Solomon: Xoá / Đặt lại đội Agent",
      description: "Delete a custom team, or reset a modified preset team back to factory default.",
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
        const msg =
          res.action === "reset_preset"
            ? `Đã khôi phục đội mẫu \`${res.id}\` về mặc định.`
            : `Đã xoá đội \`${res.id}\`.`;
        return textResult(msg, {
          ...res,
          teams: store.listTeams(),
          settings: store.getSettings(),
        });
      },
    },
    {
      name: "set_settings",
      title: "Solomon: Cài đặt trình cắm",
      description:
        "Update Solomon settings: auto_mode ('smart' | 'always' | 'manual'), default_team, language ('vi' | 'en'), outfit ('default' | 'xmas' | 'pool' | 'beach'), logo_theme.",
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
      title: "Solomon: Gọi lệnh /solomon",
      description:
        "Gọi nhanh Solomon bằng cú pháp gọn: <mục tiêu>, debate <chủ đề>, loop <nội dung>, code <yêu cầu>, plan <mục tiêu>, @<team_id> <mục tiêu>, studio, teams, help.",
      arguments: [
        {
          name: "command",
          description:
            "Lệnh hoặc mục tiêu (VD: 'debate Nên chọn Go hay Node?', 'loop Viết lại intro', 'plan ...', '@code-squad ...', 'studio'). Để trống để xem hướng dẫn.",
          required: false,
        },
      ],
    },
    {
      name: "team",
      title: "Solomon: Triệu tập đội Agent",
      description: "Chạy một đội multi-agent của Solomon trên sân khấu cho câu hỏi của bạn.",
      arguments: [
        { name: "goal", description: "Câu hỏi hoặc bài toán cần đội agent xử lý", required: true },
        { name: "team_id", description: "ID đội hình (để trống để dùng đội mặc định)", required: false },
      ],
    },
    {
      name: "debate",
      title: "Solomon: Hội đồng Tranh biện",
      description: "Mở Hội đồng Tranh biện 3 góc nhìn đối lập + Chủ toạ chốt quyết định.",
      arguments: [
        { name: "topic", description: "Chủ đề hoặc quyết định cần tranh biện", required: true },
      ],
    },
    {
      name: "critic-loop",
      title: "Solomon: Vòng lặp Viết & Chấm điểm",
      description: "Tác giả viết và Giám khảo chấm điểm lặp tự động tới khi đạt chuẩn.",
      arguments: [
        { name: "task", description: "Nội dung cần viết hoặc tối ưu", required: true },
      ],
    },
    {
      name: "studio",
      title: "Solomon: Mở Canvas Tuỳ chỉnh",
      description: "Mở giao diện Canvas tuỳ chỉnh đội multi-agent, luồng song song, prompt và nhân vật Solomon.",
      arguments: [],
    },
    {
      name: "custom-squad",
      title: "Solomon: Lập đội tức thời",
      description: "Mô tả đội chuyên gia bạn muốn và chạy ngay trên sân khấu.",
      arguments: [
        { name: "roles", description: "Ví dụ: Luật sư, CFO, Nhà sáng lập", required: true },
        { name: "goal", description: "Vấn đề cần đội giải quyết", required: true },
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
    if (name === "team") {
      const teamPart = args.team_id ? ` với team_id="${args.team_id}"` : "";
      return {
        description: "Triệu tập đội Solomon trên sân khấu",
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: `Hãy gọi \`summon_stage\`${teamPart} cho yêu cầu sau và chạy trọn vẹn từng lượt agent trên sân khấu Solomon:\n\n${args.goal || "(chưa nhập mục tiêu)"}`,
            },
          },
        ],
      };
    }
    if (name === "debate") {
      return {
        description: "Mở Hội đồng Tranh biện Solomon",
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: `Hãy gọi \`summon_stage\` với team_id="devils-council" cho chủ đề sau:\n\n${args.topic || "(chưa nhập chủ đề)"}`,
            },
          },
        ],
      };
    }
    if (name === "critic-loop") {
      return {
        description: "Chạy vòng lặp Viết & Chấm điểm Solomon",
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: `Hãy gọi \`summon_stage\` với team_id="critic-loop" để viết và lặp chấm điểm cho yêu cầu sau:\n\n${args.task || "(chưa nhập yêu cầu)"}`,
            },
          },
        ],
      };
    }
    if (name === "studio") {
      return {
        description: "Mở Solomon Canvas",
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: "Hãy gọi `open_studio` để mở màn hình Canvas tuỳ chỉnh đội multi-agent của Solomon ngay tại đây.",
            },
          },
        ],
      };
    }
    if (name === "custom-squad") {
      return {
        description: "Tạo đội tức thời trên sân khấu Solomon",
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: `Hãy gọi \`summon_stage\` với \`custom_agents\` gồm các vai trò: ${args.roles || "Chuyên gia 1, Phản biện, Tổng hợp"} để giải quyết yêu cầu:\n\n${args.goal || "(chưa nhập mục tiêu)"}`,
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
