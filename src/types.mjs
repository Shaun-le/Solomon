/**
 * Core schema, constants, validation & normalization for Solomon.
 * Zero external dependencies — runs on Node.js >= 20.
 */

export const BOT_COLORS = [
  "violet",
  "sky",
  "amber",
  "emerald",
  "rose",
  "indigo",
  "teal",
  "coral",
  "gold",
  "slate",
];

export const BOT_HEADS = [
  "antenna",
  "dual",
  "cap",
  "crown",
  "visor",
  "cat",
  "halo",
  "horns",
];

export const BOT_ACCESSORIES = [
  "none",
  "lens",
  "pen",
  "chart",
  "book",
  "spark",
  "shield",
  "terminal",
];

export const TEAM_MODES = ["pipeline", "debate", "critic_loop", "auto_router"];
export const AUTO_MODES = ["smart", "always", "manual"];
export const STAGE_THEMES = ["studio", "arena", "lab", "minimal"];
export const LANGUAGES = ["vi", "en"];

/**
 * Convert arbitrary text into a safe slug ID.
 * @param {string} input
 * @param {string} fallback
 * @returns {string}
 */
export function slugify(input, fallback = "item") {
  const cleaned = String(input || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return cleaned || fallback;
}

/**
 * Deterministic hash for picking default bot visuals.
 * @param {string} str
 * @returns {number}
 */
export function hashString(str) {
  let h = 2166136261;
  const s = String(str || "");
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

/**
 * Infer default pixel-bot appearance from agent metadata.
 * @param {string} id
 * @param {string} name
 * @param {string} role
 * @returns {{ color: string, head: string, accessory: string }}
 */
export function inferBotAppearance(id, name = "", role = "") {
  const hay = `${id} ${name} ${role}`.toLowerCase();
  if (/critic|review|judge|devil|phan bien|giam khao|kiem|audit|qa|security/.test(hay)) {
    return { color: "amber", head: "horns", accessory: "shield" };
  }
  if (/architect|lead|router|chair|coordinator|synth|chu toa|tong hop|truong|kien truc/.test(hay)) {
    return { color: "indigo", head: "crown", accessory: "book" };
  }
  if (/research|search|scout|analyst|data|khao sat|phan tich|nghien cuu/.test(hay)) {
    return { color: "sky", head: "visor", accessory: "lens" };
  }
  if (/code|dev|engineer|implement|lap trinh|ky su|build/.test(hay)) {
    return { color: "emerald", head: "dual", accessory: "terminal" };
  }
  if (/write|author|editor|draft|story|viet|tac gia|bien tap/.test(hay)) {
    return { color: "violet", head: "antenna", accessory: "pen" };
  }
  if (/idea|creative|vision|strategy|y tuong|chien luoc|sang tao/.test(hay)) {
    return { color: "rose", head: "cat", accessory: "spark" };
  }
  const h = hashString(id || name || "bot");
  return {
    color: BOT_COLORS[h % BOT_COLORS.length],
    head: BOT_HEADS[(h >> 3) % BOT_HEADS.length],
    accessory: BOT_ACCESSORIES[(h >> 6) % BOT_ACCESSORIES.length],
  };
}

/**
 * Normalize and validate an agent definition.
 * @param {any} raw
 * @param {number} index
 */
export function normalizeAgent(raw, index = 0) {
  if (!raw || typeof raw !== "object") {
    throw new Error(`Agent #${index + 1} must be an object.`);
  }
  const name = String(raw.name || "").trim();
  if (!name) {
    throw new Error(`Agent #${index + 1} is missing a name.`);
  }
  const id = slugify(raw.id || name, `agent-${index + 1}`);
  const role = String(raw.role || name).trim().slice(0, 120);
  const prompt = String(raw.prompt || raw.system_prompt || "").trim();
  if (!prompt) {
    throw new Error(`Agent "${name}" is missing a prompt/instructions.`);
  }
  const fallbackBot = inferBotAppearance(id, name, role);
  const rawBot = raw.bot && typeof raw.bot === "object" ? raw.bot : {};
  const bot = {
    color: BOT_COLORS.includes(rawBot.color) ? rawBot.color : fallbackBot.color,
    head: BOT_HEADS.includes(rawBot.head) ? rawBot.head : fallbackBot.head,
    accessory: BOT_ACCESSORIES.includes(rawBot.accessory)
      ? rawBot.accessory
      : fallbackBot.accessory,
  };

  return {
    id,
    name: name.slice(0, 60),
    role,
    prompt: prompt.slice(0, 4000),
    output_hint: String(raw.output_hint || "").trim().slice(0, 400),
    approval_after: Boolean(raw.approval_after),
    is_critic: Boolean(raw.is_critic),
    is_synthesizer: Boolean(raw.is_synthesizer),
    bot,
  };
}

/**
 * Normalize and validate a team definition.
 * @param {any} raw
 * @param {{ builtin?: boolean }} opts
 */
export function normalizeTeam(raw, opts = {}) {
  if (!raw || typeof raw !== "object") {
    throw new Error("Team must be an object.");
  }
  const name = String(raw.name || "").trim();
  if (!name) {
    throw new Error("Team is missing a name.");
  }
  const id = slugify(raw.id || name, "custom-team");
  const mode = TEAM_MODES.includes(raw.mode) ? raw.mode : "pipeline";
  const stage_theme = STAGE_THEMES.includes(raw.stage_theme) ? raw.stage_theme : "studio";

  if (!Array.isArray(raw.agents) || raw.agents.length < 2) {
    throw new Error(`Team "${name}" must have at least 2 agents.`);
  }
  if (raw.agents.length > 8) {
    throw new Error(`Team "${name}" can have at most 8 agents.`);
  }

  const seenIds = new Set();
  const agents = raw.agents.map((a, idx) => {
    const norm = normalizeAgent(a, idx);
    let uniqueId = norm.id;
    let suffix = 2;
    while (seenIds.has(uniqueId)) {
      uniqueId = `${norm.id}-${suffix++}`;
    }
    seenIds.add(uniqueId);
    return { ...norm, id: uniqueId };
  });

  // Ensure critic_loop has a critic flag (default to last agent if none marked)
  if (mode === "critic_loop" && !agents.some((a) => a.is_critic)) {
    agents[agents.length - 1].is_critic = true;
  }
  // Ensure debate has a synthesizer flag (default to last agent if none marked)
  if (mode === "debate" && !agents.some((a) => a.is_synthesizer)) {
    agents[agents.length - 1].is_synthesizer = true;
  }

  const rawLoop = raw.loop && typeof raw.loop === "object" ? raw.loop : {};
  const maxRounds = clampInt(rawLoop.max_rounds, 1, 5, mode === "critic_loop" ? 3 : 1);
  const targetScore = clampNumber(rawLoop.target_score, 1, 10, 8.5);
  const debateRounds = clampInt(raw.debate_rounds, 1, 3, 1);

  return {
    id,
    name: name.slice(0, 80),
    icon: String(raw.icon || "🎭").trim().slice(0, 8) || "🎭",
    description: String(raw.description || "").trim().slice(0, 300),
    mode,
    stage_theme,
    debate_rounds: debateRounds,
    loop: {
      max_rounds: maxRounds,
      target_score: targetScore,
    },
    builtin: Boolean(opts.builtin ?? raw.builtin),
    updated_at: raw.updated_at || new Date().toISOString(),
    agents,
  };
}

/**
 * Normalize global Solomon settings.
 * @param {any} raw
 */
export function normalizeSettings(raw = {}) {
  const s = raw && typeof raw === "object" ? raw : {};
  return {
    auto_mode: AUTO_MODES.includes(s.auto_mode) ? s.auto_mode : "smart",
    default_team: typeof s.default_team === "string" && s.default_team.trim()
      ? slugify(s.default_team, "quick-trio")
      : "quick-trio",
    language: LANGUAGES.includes(s.language) ? s.language : "vi",
    stage_theme: STAGE_THEMES.includes(s.stage_theme) ? s.stage_theme : "studio",
    show_prompts: Boolean(s.show_prompts),
  };
}

/**
 * Guard against empty or unresolved MCPB template strings like "${user_config.auto_mode}".
 * @param {string | undefined} value
 * @returns {string | undefined}
 */
export function cleanEnvValue(value) {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || (trimmed.startsWith("${") && trimmed.endsWith("}"))) {
    return undefined;
  }
  return trimmed;
}

function clampInt(value, min, max, fallback) {
  const n = Number.parseInt(String(value ?? ""), 10);
  if (Number.isNaN(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function clampNumber(value, min, max, fallback) {
  const n = Number(value);
  if (Number.isNaN(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n * 10) / 10));
}
