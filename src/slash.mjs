import { slugify } from "./types.mjs";

/**
 * Built-in subcommand aliases for `/solomon ...` chat invocations.
 */
export const SLASH_TEAM_ALIASES = {
  debate: "devils-council",
  council: "devils-council",
  "tranh-bien": "devils-council",
  loop: "critic-loop",
  critic: "critic-loop",
  "cham-diem": "critic-loop",
  code: "code-squad",
  dev: "code-squad",
  review: "code-squad",
  router: "smart-router",
  smart: "smart-router",
  explore: "deep-explore",
  "kham-pha": "deep-explore",
  tot: "deep-explore",
  trio: "quick-trio",
  quick: "quick-trio",
};

/**
 * Parse a `/solomon ...` chat command or unified `solomon` MCP prompt input.
 *
 * Supported forms:
 * - `/solomon <goal>` -> summon default team
 * - `/solomon debate|loop|code|router <goal>` -> summon preset team
 * - `/solomon @<team_id> <goal>` -> summon specific preset or custom team
 * - `/solomon plan [@team_id|alias] <goal>` -> open stage in ready state (auto_start: false)
 * - `/solomon studio [team_id]` or `/solomon canvas [team_id]` -> open Workflow Canvas
 * - `/solomon teams` or `/solomon list` -> list available teams & settings
 * - `/solomon view [run_id]` -> reopen latest or specific stage run
 * - `/solomon stop [run_id]` -> stop active run
 * - `/solomon forget [topic]` -> forget background Knowledge Graph entries
 * - `/solomon help` or bare `/solomon` -> show command help
 *
 * @param {string} rawInput
 * @returns {{
 *   action: "summon" | "studio" | "teams" | "view" | "stop" | "forget" | "help",
 *   goal?: string,
 *   team_id?: string,
 *   auto_start?: boolean,
 *   run_id?: string,
 *   topic?: string,
 * }}
 */
export function parseSolomonCommand(rawInput) {
  let text = String(rawInput || "").trim();
  // Strip optional leading `/solomon`, `$solomon`, or `solomon` prefix
  text = text.replace(/^[/$]?solomon(?:\s+|$)/i, "").trim();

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

  if (cmd === "studio" || cmd === "canvas" || cmd === "customize" || cmd === "edit") {
    const teamId = rest ? slugify(rest.replace(/^@/, ""), "") : undefined;
    return teamId ? { action: "studio", team_id: teamId } : { action: "studio" };
  }

  if (cmd === "teams" || cmd === "list" || cmd === "squads") {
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

  if (cmd === "plan" || cmd === "ready" || cmd === "draft") {
    if (!rest) return { action: "studio" };
    const inner = parseTeamTarget(rest);
    if (!inner.goal) {
      return inner.team_id ? { action: "studio", team_id: inner.team_id } : { action: "studio" };
    }
    return {
      action: "summon",
      ...(inner.team_id ? { team_id: inner.team_id } : {}),
      goal: inner.goal,
      auto_start: false,
    };
  }

  const target = parseTeamTarget(text);
  if (!target.goal) {
    return target.team_id ? { action: "studio", team_id: target.team_id } : { action: "help" };
  }
  return {
    action: "summon",
    ...(target.team_id ? { team_id: target.team_id } : {}),
    goal: target.goal,
    auto_start: true,
  };
}

function parseTeamTarget(input) {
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

  const aliasTeam = SLASH_TEAM_ALIASES[head.toLowerCase()];
  if (aliasTeam) {
    return { team_id: aliasTeam, goal: rest };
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

  if (parsed.action === "studio") {
    const teamHint = parsed.team_id ? ` với team_id="${parsed.team_id}"` : "";
    return `Hãy gọi \`open_studio\`${teamHint} để mở Canvas tuỳ chỉnh đội multi-agent của Solomon ngay tại đây.`;
  }

  if (parsed.action === "teams") {
    return "Hãy gọi `list_teams` và trình bày gọn gàng danh sách các đội Solomon cùng cách gọi bằng `/solomon @<team_id> <mục tiêu>`.";
  }

  if (parsed.action === "view") {
    const runHint = parsed.run_id ? ` với run_id="${parsed.run_id}"` : "";
    return `Hãy gọi \`view_stage\`${runHint} để mở lại sân khấu Solomon hiện tại.`;
  }

  if (parsed.action === "stop") {
    const runHint = parsed.run_id ? ` với run_id="${parsed.run_id}"` : " cho phiên đang chạy gần nhất";
    return `Hãy gọi \`cancel_run\`${runHint} để dừng phiên sân khấu Solomon hiện tại.`;
  }

  if (parsed.action === "memory") {
    const topicHint = parsed.topic ? ` với topic="${parsed.topic}"` : "";
    return `Hãy gọi \`inspect_memory\`${topicHint} để hiển thị ngắn gọn các tri thức và quy tắc phòng lỗi Solomon đang ghi nhớ.`;
  }

  if (parsed.action === "forget") {
    const topicHint = parsed.topic ? ` với topic="${parsed.topic}"` : " (không truyền topic để xoá toàn bộ)";
    return `Hãy gọi \`forget_memory\`${topicHint} để xoá dữ liệu khỏi bộ nhớ đồ thị tri thức ngầm của Solomon.`;
  }

  if (parsed.action === "summon") {
    const parts = [];
    if (parsed.team_id) parts.push(`team_id="${parsed.team_id}"`);
    if (parsed.auto_start === false) parts.push("auto_start=false");
    const opts = parts.length ? ` (${parts.join(", ")})` : "";
    const tail =
      parsed.auto_start === false
        ? " để mở sân khấu ở trạng thái sẵn sàng cho người dùng chỉnh trên Canvas rồi bấm Run"
        : " và chạy trọn vẹn từng lượt agent trên sân khấu Solomon";
    return `Hãy gọi \`summon_stage\`${opts}${tail} cho yêu cầu sau:\n\n${parsed.goal}`;
  }

  const teamIds = teams.length
    ? teams.map((t) => `\`@${t.id}\` (${t.name})`).join(", ")
    : "`@quick-trio`, `@devils-council`, `@critic-loop`, `@code-squad`, `@smart-router`";

  return [
    "Hãy hiển thị bảng hướng dẫn ngắn gọn các lệnh `/solomon` hiện có (và gọi `list_teams` nếu cần xem thêm đội tuỳ chỉnh):",
    "- `/solomon <mục tiêu>` — triệu tập đội mặc định",
    "- `/solomon debate <chủ đề>` — Hội đồng Tranh biện (`devils-council`)",
    "- `/solomon loop <nội dung>` — Vòng lặp Viết & Chấm điểm (`critic-loop`)",
    "- `/solomon explore <mục tiêu>` — Khám phá 3 nhánh, Đấu cặp & Lai ghép (`deep-explore`)",
    "- `/solomon code <yêu cầu>` — Đội Kỹ thuật & Review (`code-squad`)",
    "- `/solomon router <yêu cầu>` — Điều phối Thông minh (`smart-router`)",
    "- `/solomon plan [@đội] <mục tiêu>` — mở sân khấu sẵn sàng để chỉnh trên Canvas trước khi bấm `Run`",
    "- `/solomon @<team_id> <mục tiêu>` — chọn trực tiếp một đội bất kỳ",
    "- `/solomon studio` — mở Canvas tuỳ chỉnh đội hình & trang phục",
    "- `/solomon teams` / `/solomon view` / `/solomon stop` / `/solomon memory [chủ đề]` / `/solomon forget [chủ đề]`",
    `Các đội hiện có: ${teamIds}.`,
  ].join("\n");
}
