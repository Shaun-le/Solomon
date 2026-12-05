import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  AUTO_MODES,
  BOT_ACCESSORIES,
  BOT_COLORS,
  BOT_HEADS,
  LANGUAGES,
  STAGE_THEMES,
  TEAM_MODES,
} from "./types.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const SERVER_VERSION = "1.0.0";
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
    .map((t) => `- \`${t.id}\` (${t.icon} ${t.name}, mode: ${t.mode}, ${t.agents.length} agents): ${t.description}`)
    .join("\n");

  let triggerPolicy;
  if (settings.auto_mode === "always") {
    triggerPolicy =
      "AUTO-STAGE MODE = ALWAYS: Unless the user explicitly asks for a quick direct reply without agents, call `summon_stage` first for every user question so the Solomon pixel-bot stage appears live inside Claude.";
  } else if (settings.auto_mode === "manual") {
    triggerPolicy =
      "AUTO-STAGE MODE = MANUAL: Only call `summon_stage` when the user asks to use Solomon, a team, multi-agent, debate, critic loop, or stage.";
  } else {
    triggerPolicy =
      "AUTO-STAGE MODE = SMART (default): Proactively call `summon_stage` whenever the user's request benefits from multiple perspectives, analysis, planning, brainstorming, writing/editing, architecture/code design, review, comparison, or decision-making. Skip the stage for trivial greetings, 1-line factual lookups, or tiny clarifications.";
  }

  return [
    "Solomon is a customizable multi-agent stage plugin inside Claude Desktop. YOU (Claude) play every agent role in turn while Solomon orchestrates the flow (Pipeline, Debate Council, Critic-Refiner Loop, Auto-Router, Human Approval Gates) and renders the live pixel-bot stage right in the conversation.",
    "",
    triggerPolicy,
    `Default team: \`${settings.default_team}\`. Preferred UI language: \`${settings.language}\`.`,
    "",
    "AVAILABLE TEAMS:",
    teamLines,
    "",
    "EXECUTION LOOP (fast & authentic):",
    "1. Call `summon_stage(goal, team_id?)` — opens the live Agent Stage AND returns Agent #1's brief immediately. You can also pass `custom_agents` to invent an instant ad-hoc squad.",
    "2. Roleplay the active agent faithfully following its `instructions` and `prior_handoffs`, then call `step_complete(run_id, agent_id, speech, output, score?, selected_agents?)`.",
    "   - Keep `speech` short, lively, and in-character (1 punchy sentence <= 120 chars) — it appears in that pixel bot's live speech bubble on stage.",
    "   - Put the agent's real substantive work in `output`.",
    "   - If the phase is `critique`, ALWAYS pass numeric `score` (0–10).",
    "   - If the phase is `route`, ALWAYS pass `selected_agents` (array of chosen specialist IDs).",
    "   - For long turns, you may optionally call `agent_speak` once mid-turn to update the bot's bubble.",
    "3. `step_complete` immediately returns the next agent's brief. Repeat until status is `completed` or `waiting_approval`.",
    "4. If status is `waiting_approval`, pause and summarize the proposal so the user can click Approve / Revise / Stop on the stage (or reply in chat).",
    "5. When `completed`, present a clear, well-structured final answer to the user.",
    "",
    "CUSTOMIZATION:",
    "- If the user wants to customize teams, prompts, bot colors/hats/accessories, or auto-stage settings visually, call `open_studio`.",
    "- If the user asks you in chat to create/edit/delete a team or change settings, call `save_team` / `delete_team` / `set_settings` directly (and optionally `open_studio` so they can see and tweak it).",
  ].join("\n");
}

function textResult(text, structured) {
  const out = { content: [{ type: "text", text }] };
  if (structured !== undefined) out.structuredContent = structured;
  return out;
}

function summarizeRunText(run, brief, waitingApproval) {
  const lines = [
    `${run.team.icon} ${run.team.name} [${run.run_id}] — status: ${run.status}`,
    `Mục tiêu: ${run.goal}`,
  ];
  for (const a of run.team.agents) {
    const st = run.agent_states[a.id] || {};
    const scorePart = st.score !== null && st.score !== undefined ? ` (${st.score}/10)` : "";
    const speechPart = st.speech ? ` — "${st.speech}"` : "";
    lines.push(`- ${a.name} (${a.id}): ${st.status || "pending"}${scorePart}${speechPart}`);
  }
  if (waitingApproval) {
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
          color: { type: "string", enum: BOT_COLORS },
          head: { type: "string", enum: BOT_HEADS },
          accessory: { type: "string", enum: BOT_ACCESSORIES },
        },
      },
    },
  };

  const TOOLS = [
    {
      name: "summon_stage",
      title: "Solomon: Mở Sân khấu Agent",
      description:
        "Start a multi-agent stage session in Claude Desktop, render the live pixel-bot stage, and immediately receive the first agent's brief.",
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
            description: "Orchestration mode when using custom_agents (default: pipeline).",
          },
          title: { type: "string", description: "Optional short title displayed on stage header." },
          context: { type: "string", description: "Optional extra background context or constraints." },
          stage_theme: { type: "string", enum: STAGE_THEMES },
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
      name: "step_complete",
      title: "Solomon: Hoàn thành lượt Agent",
      description:
        "Submit the active agent's speech bubble and substantive output, animate the handoff on stage, and receive the next agent's brief (or approval pause / completion).",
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
            description: "Short lively in-character sentence (<= 120 chars) shown in the bot's speech bubble.",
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
      title: "Solomon: Cập nhật bong bóng thoại",
      description: "Post a live speech-bubble update for the currently active agent mid-turn.",
      stage: false,
      readOnly: false,
      inputSchema: {
        type: "object",
        required: ["run_id", "agent_id", "message"],
        properties: {
          run_id: { type: "string" },
          agent_id: { type: "string" },
          message: { type: "string", description: "One short sentence shown on stage." },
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
      title: "Solomon: Mở Studio tuỳ biến",
      description:
        "Open the interactive Solomon Studio MCP App directly inside Claude Desktop so the user can create/edit multi-agent teams, prompts, pixel-bot visuals, and auto-stage settings.",
      stage: true,
      readOnly: true,
      inputSchema: {
        type: "object",
        properties: {
          team_id: { type: "string", description: "Optional team ID to pre-select in Studio." },
        },
      },
      handler: async (args) => {
        const payload = engine.getAppPayload({ initialTab: "studio" });
        if (args?.team_id) payload.focus_team_id = args.team_id;
        return textResult(
          `Đã mở Solomon Studio với ${payload.teams.length} đội agent (chế độ tự động: ${payload.settings.auto_mode}, đội mặc định: ${payload.settings.default_team}).`,
          payload
        );
      },
    },
    {
      name: "view_stage",
      title: "Solomon: Xem Sân khấu",
      description: "Reopen the live Agent Stage view for a specific run_id or the most recent run.",
      stage: true,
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
            `- ${t.icon} ${t.name} (\`${t.id}\`) [${t.mode}]${t.id === settings.default_team ? " ★ MẶC ĐỊNH" : ""}: ${t.agents.map((a) => a.name).join(" → ")}`
        );
        return textResult(
          `Chế độ tự động: ${settings.auto_mode} | Đội mặc định: ${settings.default_team}\n\n${lines.join("\n")}`,
          { teams, settings }
        );
      },
    },
    {
      name: "save_team",
      title: "Solomon: Lưu đội Agent",
      description:
        "Create a new custom multi-agent team or update an existing team (agents, prompts, mode, loop settings, pixel-bot visuals).",
      stage: false,
      readOnly: false,
      inputSchema: {
        type: "object",
        required: ["name", "agents"],
        properties: {
          id: { type: "string", description: "Optional slug ID (omit to derive from name)." },
          name: { type: "string" },
          icon: { type: "string", description: "Emoji icon for the team." },
          description: { type: "string" },
          mode: { type: "string", enum: TEAM_MODES },
          stage_theme: { type: "string", enum: STAGE_THEMES },
          debate_rounds: { type: "integer", minimum: 1, maximum: 3 },
          loop: {
            type: "object",
            properties: {
              max_rounds: { type: "integer", minimum: 1, maximum: 5 },
              target_score: { type: "number", minimum: 1, maximum: 10 },
            },
          },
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
          `Đã lưu đội ${team.icon} ${team.name} (\`${team.id}\`) gồm ${team.agents.length} agent [${team.mode}].`,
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
        return textResult(`Đã nhân bản thành ${team.icon} ${team.name} (\`${team.id}\`).`, {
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
        "Update Solomon settings: auto_mode ('smart' | 'always' | 'manual'), default_team, language ('vi' | 'en'), stage_theme.",
      stage: false,
      readOnly: false,
      inputSchema: {
        type: "object",
        properties: {
          auto_mode: { type: "string", enum: AUTO_MODES },
          default_team: { type: "string" },
          language: { type: "string", enum: LANGUAGES },
          stage_theme: { type: "string", enum: STAGE_THEMES },
          show_prompts: { type: "boolean" },
        },
      },
      handler: async (args) => {
        const settings = store.saveSettings(args || {});
        return textResult(
          `Đã cập nhật cài đặt Solomon: auto_mode=${settings.auto_mode}, default_team=${settings.default_team}, language=${settings.language}.`,
          { settings, teams: store.listTeams() }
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
          tab: { type: "string", enum: ["stage", "studio", "settings"] },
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
      title: "Solomon: Mở Studio Tuỳ biến",
      description: "Mở giao diện tạo/chỉnh sửa đội multi-agent, prompt và pixel bot ngay trong Claude.",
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
    title: "Solomon: Sân khấu & Studio Multi-Agent",
    description:
      "Interactive pixel-bot agent stage & team customization studio running inside Claude Desktop.",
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
      entry._meta = { ui, "ui/resourceUri": STAGE_URI };
    }
    return entry;
  }

  function getPromptResponse(name, args = {}) {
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
        description: "Mở Solomon Studio",
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: "Hãy gọi `open_studio` để mở Solomon Studio cho tôi tuỳ biến đội multi-agent ngay tại đây.",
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
    if (!("method" in msg)) return null; // response to something we didn't send
    const id = msg.id;
    if (id === undefined || id === null) return null; // notification (initialized, cancelled...)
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
