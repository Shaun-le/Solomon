/**
 * Core schema, constants, validation & normalization for Solomon.
 * Supports the 20x23 rigged SoloBots cast, outfits, adaptive wordmark themes,
 * and editable workflow DAG graphs. Zero external dependencies — Node.js >= 20.
 */

export const BOT_CASTS = [
  "scout",
  "method",
  "cross",
  "empirical",
  "idea",
  "critic",
  "lead",
  "novelty",
  "experiment",
  "chief",
];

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

export const BOT_COLOR_HEX = {
  sky: "#3B9EF5",
  indigo: "#5B5BE6",
  rose: "#F0435A",
  emerald: "#16B47E",
  violet: "#9B5CF6",
  amber: "#F59E0B",
  teal: "#14B8A6",
  slate: "#64748B",
  coral: "#F43F5E",
  gold: "#EAB308",
};

export const BOT_HEADS = [
  "visor",
  "antenna",
  "antenna2",
  "cat",
  "hat",
  "crown",
  // Legacy aliases kept valid for older saved ~/.solomon teams
  "dual",
  "cap",
  "halo",
  "horns",
];

export const BOT_PROPS = [
  "none",
  "magnifier",
  "pen",
  "stamp",
  "book",
];

export const BOT_ACCESSORIES = [
  "none",
  "magnifier",
  "pen",
  "stamp",
  "book",
  // Legacy aliases
  "lens",
  "chart",
  "spark",
  "shield",
  "terminal",
];

export const OUTFIT_SETS = ["default", "xmas", "pool", "beach"];

export const OUTFIT_PIECES = [
  "santa",
  "goggles",
  "flower",
  "shades",
  "shadesUp",
  "sweater",
  "scarf",
  "trunks",
  "bikini",
  "ring",
];

export const LOGO_THEMES = [
  "auto",
  "minimal",
  "game",
  "research",
  "code",
  "media",
  "office",
];

export const TEAM_MODES = [
  "pipeline",
  "debate",
  "critic_loop",
  "auto_router",
  "graph",
  "explore_prune",
];
export const AUTO_MODES = ["smart", "always", "manual"];
export const EXECUTION_MODES = ["auto", "subagent", "inline"];
export const STAGE_THEMES = ["studio", "arena", "lab", "minimal"];
export const LANGUAGES = ["vi", "en"];

const VI_DIACRITIC_RE =
  /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i;
const VI_UNACCENTED_RE =
  /\b(khong|nhung|nguoi|duoc|tieng viet|giup minh|cho toi|hay viet|phan tich|tranh bien|thiet ke|he thong|toi muon|cua toi|nhu the nao|tai sao)\b/i;

/**
 * Detect whether a user prompt/goal is Vietnamese or English so Solomon agents
 * automatically match the user's question language.
 * @param {string} text
 * @param {"vi" | "en"} [fallback]
 * @returns {"vi" | "en"}
 */
export function detectLanguage(text, fallback = "en") {
  const safeFallback = LANGUAGES.includes(fallback) ? fallback : "en";
  const s = String(text || "").trim();
  if (!s) return safeFallback;
  if (/\b(in english|answer in english|reply in english)\b|bằng tiếng anh|trả lời tiếng anh/i.test(s)) {
    return "en";
  }
  if (/\b(in vietnamese|answer in vietnamese|reply in vietnamese)\b|bằng tiếng việt|trả lời tiếng việt/i.test(s)) {
    return "vi";
  }
  if (VI_DIACRITIC_RE.test(s) || VI_UNACCENTED_RE.test(s)) return "vi";
  if (/[a-zA-Z]/.test(s)) return "en";
  return safeFallback;
}

const LEGACY_HEAD_MAP = {
  dual: "antenna2",
  cap: "hat",
  halo: "antenna",
  horns: "hat",
};

const LEGACY_PROP_MAP = {
  lens: "magnifier",
  pen: "pen",
  book: "book",
  stamp: "stamp",
  magnifier: "magnifier",
  shield: "stamp",
  chart: "book",
  spark: "none",
  terminal: "none",
  none: "none",
};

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
 * Normalize a color name or hex color into a valid #RRGGBB hex string.
 */
export function normalizeBotColor(rawColor, fallback = "#5B5BE6") {
  if (typeof rawColor === "string") {
    const c = rawColor.trim();
    if (/^#[0-9a-fA-F]{6}$/.test(c)) return c.toUpperCase();
    const lower = c.toLowerCase();
    if (BOT_COLOR_HEX[lower]) return BOT_COLOR_HEX[lower];
  }
  if (typeof fallback === "string") {
    if (/^#[0-9a-fA-F]{6}$/.test(fallback)) return fallback.toUpperCase();
    if (BOT_COLOR_HEX[fallback]) return BOT_COLOR_HEX[fallback];
  }
  return "#5B5BE6";
}

/**
 * Normalize headgear into official SoloBots head types.
 */
export function normalizeBotHead(rawHead, fallback = "antenna") {
  if (typeof rawHead === "string") {
    const h = rawHead.trim();
    if (["visor", "antenna", "antenna2", "cat", "hat", "crown"].includes(h)) return h;
    if (LEGACY_HEAD_MAP[h]) return LEGACY_HEAD_MAP[h];
  }
  return ["visor", "antenna", "antenna2", "cat", "hat", "crown"].includes(fallback)
    ? fallback
    : "antenna";
}

/**
 * Normalize prop/accessory into official SoloBots props.
 */
export function normalizeBotProp(rawProp, rawAccessory, fallback = "none") {
  const candidate = rawProp ?? rawAccessory;
  if (typeof candidate === "string") {
    const p = candidate.trim();
    if (BOT_PROPS.includes(p)) return p;
    if (LEGACY_PROP_MAP[p]) return LEGACY_PROP_MAP[p];
  }
  return BOT_PROPS.includes(fallback) ? fallback : "none";
}

/**
 * Normalize outfit list (preset names and/or individual pieces).
 */
export function normalizeOutfitList(rawOutfit) {
  if (!rawOutfit) return [];
  const items = Array.isArray(rawOutfit) ? rawOutfit : [rawOutfit];
  const valid = new Set([...OUTFIT_SETS.filter((s) => s !== "default"), ...OUTFIT_PIECES]);
  const out = [];
  for (const item of items) {
    const k = String(item || "").trim();
    if (k && valid.has(k) && !out.includes(k)) out.push(k);
  }
  return out;
}

/**
 * Infer default 20x23 SoloBots appearance from agent metadata.
 */
export function inferBotAppearance(id, name = "", role = "") {
  const hay = `${id} ${name} ${role}`.toLowerCase();
  if (/critic|review|judge|devil|phan bien|giam khao|kiem|audit|qa|security|hoai nghi/.test(hay)) {
    return { cast: "critic", color: "#F59E0B", head: "hat", prop: "stamp", accessory: "stamp", outfit: [] };
  }
  if (/architect|lead|router|chair|coordinator|synth|chu toa|tong hop|truong|kien truc/.test(hay)) {
    return { cast: "lead", color: "#5B5BE6", head: "antenna2", prop: "book", accessory: "book", outfit: [] };
  }
  if (/research|search|scout|analyst|data|khao sat|phan tich|nghien cuu|trinh sat/.test(hay)) {
    return { cast: "scout", color: "#3B9EF5", head: "visor", prop: "magnifier", accessory: "magnifier", outfit: [] };
  }
  if (/code|dev|engineer|implement|lap trinh|ky su|build|thuc dung/.test(hay)) {
    return { cast: "empirical", color: "#16B47E", head: "antenna2", prop: "none", accessory: "none", outfit: [] };
  }
  if (/write|author|editor|draft|story|viet|tac gia|bien tap/.test(hay)) {
    return { cast: "idea", color: "#9B5CF6", head: "antenna", prop: "pen", accessory: "pen", outfit: [] };
  }
  if (/idea|creative|vision|strategy|y tuong|chien luoc|sang tao/.test(hay)) {
    return { cast: "cross", color: "#F0435A", head: "cat", prop: "none", accessory: "none", outfit: [] };
  }
  const h = hashString(id || name || "bot");
  const palette = ["#3B9EF5", "#5B5BE6", "#F0435A", "#16B47E", "#9B5CF6", "#F59E0B", "#14B8A6", "#64748B", "#22C55E", "#2563EB"];
  const heads = ["visor", "antenna", "antenna2", "cat", "hat"];
  const props = ["none", "magnifier", "pen", "stamp", "book"];
  const prop = props[(h >> 6) % props.length];
  return {
    cast: BOT_CASTS[h % BOT_CASTS.length],
    color: palette[h % palette.length],
    head: heads[(h >> 3) % heads.length],
    prop,
    accessory: prop,
    outfit: [],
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
  const cast = BOT_CASTS.includes(rawBot.cast) ? rawBot.cast : fallbackBot.cast;
  const color = normalizeBotColor(rawBot.color, fallbackBot.color);
  const head = normalizeBotHead(rawBot.head, fallbackBot.head);
  const prop = normalizeBotProp(rawBot.prop, rawBot.accessory, fallbackBot.prop);
  const outfit = normalizeOutfitList(rawBot.outfit);

  const bot = {
    cast,
    color,
    head,
    prop,
    accessory: prop,
    outfit,
  };
  if (typeof rawBot.eye === "string" && /^#[0-9a-fA-F]{6}$/.test(rawBot.eye.trim())) {
    bot.eye = rawBot.eye.trim();
  }

  const verify_after = normalizeVerifierListLight(raw.verify_after);

  return {
    id,
    name: name.slice(0, 60),
    role,
    prompt: prompt.slice(0, 4000),
    output_hint: String(raw.output_hint || "").trim().slice(0, 400),
    prior_lens: String(raw.prior_lens || "").trim().slice(0, 200),
    approval_after: Boolean(raw.approval_after),
    is_critic: Boolean(raw.is_critic),
    is_synthesizer: Boolean(raw.is_synthesizer),
    is_judge: Boolean(raw.is_judge),
    is_preflight: Boolean(raw.is_preflight),
    ...(verify_after.length ? { verify_after } : {}),
    bot,
  };
}

/**
 * Infer layered parallel structure for edge-less `mode: "graph"` workflows:
 * Wave 0: independent workers -> Wave 1 (optional): critics/judges -> Final Wave: synthesizer.
 * Shared across engine wave scheduling and Canvas auto-wiring for 100% Stage<->Canvas parity.
 */
export function inferGraphLayers(agents) {
  if (!Array.isArray(agents) || !agents.length) {
    return { workers: [], reviewers: [], synth: null };
  }
  const explicitSynth = agents.find((a) => a.is_synthesizer) || null;
  const synth = explicitSynth || (agents.length >= 3 ? agents[agents.length - 1] : null);
  const nonSynth = synth ? agents.filter((a) => a.id !== synth.id) : [...agents];
  const explicitReviewers = nonSynth.filter((a) => a.is_critic || a.is_judge);
  const workers = nonSynth.filter((a) => !a.is_critic && !a.is_judge);

  if (workers.length > 0 && explicitReviewers.length > 0) {
    return { workers, reviewers: explicitReviewers, synth };
  }
  return { workers: nonSynth, reviewers: [], synth };
}

function buildNodeAliasMap(agents, rawAgents = null) {
  const aliasMap = new Map();
  const ambiguous = new Set();
  const register = (key, targetId) => {
    const clean = String(key || "").trim();
    if (!clean || clean === "__input__" || clean === "__output__") return;
    for (const variant of [clean, clean.toLowerCase(), slugify(clean, "")]) {
      if (!variant) continue;
      if (ambiguous.has(variant)) continue;
      if (aliasMap.has(variant) && aliasMap.get(variant) !== targetId) {
        aliasMap.delete(variant);
        ambiguous.add(variant);
      } else {
        aliasMap.set(variant, targetId);
      }
    }
  };

  agents.forEach((ag, idx) => {
    register(ag.id, ag.id);
    register(ag.name, ag.id);
    const raw = Array.isArray(rawAgents) ? rawAgents[idx] : null;
    if (raw && typeof raw === "object") {
      register(raw.id, ag.id);
      register(raw.name, ag.id);
    }
  });
  return aliasMap;
}

/**
 * Normalize optional Canvas workflow graph (node positions + directed edges).
 * Resolves unslugified / accented / snake_case agent references and auto-wires
 * missing `__input__` / `__output__` boundary edges when agent edges are present.
 */
export function normalizeGraph(rawGraph, agents, rawAgents = null) {
  if (!rawGraph || typeof rawGraph !== "object") return null;
  const agentIds = agents.map((a) => a.id);
  const agentIdSet = new Set(agentIds);
  const validNodeIds = new Set(["__input__", "__output__", ...agentIds]);
  const aliasMap = buildNodeAliasMap(agents, rawAgents);

  const resolveNodeId = (rawVal) => {
    const s = String(rawVal || "").trim();
    if (!s) return null;
    if (validNodeIds.has(s)) return s;
    const lower = s.toLowerCase();
    if (aliasMap.has(s)) return aliasMap.get(s);
    if (aliasMap.has(lower)) return aliasMap.get(lower);
    const slug = slugify(s, "");
    if (slug && validNodeIds.has(slug)) return slug;
    if (slug && aliasMap.has(slug)) return aliasMap.get(slug);
    if (lower === "input" || lower === "__start__" || lower === "start") return "__input__";
    if (lower === "output" || lower === "__end__" || lower === "end") return "__output__";
    return null;
  };

  const nodes = {};
  if (rawGraph.nodes && typeof rawGraph.nodes === "object") {
    for (const [rawNid, pos] of Object.entries(rawGraph.nodes)) {
      const nid = resolveNodeId(rawNid);
      if (!nid || !pos || typeof pos !== "object") continue;
      const x = Number(pos.x);
      const y = Number(pos.y);
      if (Number.isFinite(x) && Number.isFinite(y)) {
        nodes[nid] = {
          x: Math.round(Math.max(-200, Math.min(2400, x))),
          y: Math.round(Math.max(-200, Math.min(1800, y))),
        };
      }
    }
  }
  const seenEdge = new Set();
  const edges = [];
  if (Array.isArray(rawGraph.edges)) {
    for (const e of rawGraph.edges) {
      if (!e || typeof e !== "object") continue;
      const from = resolveNodeId(e.from);
      const to = resolveNodeId(e.to);
      if (!from || !to || from === to) continue;
      if (from === "__output__" || to === "__input__") continue;
      if (from === "__input__" && to === "__output__") continue;
      const key = `${from}->${to}`;
      if (seenEdge.has(key)) continue;
      seenEdge.add(key);
      edges.push({ from, to });
    }
  }

  // Auto-wire missing __input__ / __output__ boundaries when agent edges were specified
  if (edges.length > 0 && agentIds.length > 0) {
    const inDeg = new Map(agentIds.map((id) => [id, 0]));
    const outDeg = new Map(agentIds.map((id) => [id, 0]));
    let hasInputEdge = false;
    let hasOutputEdge = false;
    for (const e of edges) {
      if (e.from === "__input__") hasInputEdge = true;
      if (e.to === "__output__") hasOutputEdge = true;
      if (agentIdSet.has(e.from) && agentIdSet.has(e.to)) {
        outDeg.set(e.from, outDeg.get(e.from) + 1);
        inDeg.set(e.to, inDeg.get(e.to) + 1);
      }
    }
    if (!hasInputEdge) {
      const roots = agentIds.filter((id) => inDeg.get(id) === 0);
      const prepend = [];
      for (const id of roots) {
        const key = `__input__->${id}`;
        if (!seenEdge.has(key)) {
          seenEdge.add(key);
          prepend.push({ from: "__input__", to: id });
        }
      }
      if (prepend.length) edges.unshift(...prepend);
    }
    if (!hasOutputEdge) {
      const leaves = agentIds.filter((id) => outDeg.get(id) === 0);
      for (const id of leaves) {
        const key = `${id}->__output__`;
        if (!seenEdge.has(key)) {
          seenEdge.add(key);
          edges.push({ from: id, to: "__output__" });
        }
      }
    }
  }

  if (!Object.keys(nodes).length && !edges.length) return null;
  return { nodes, edges };
}

function graphHasParallelBranches(graph, agents) {
  if (!graph || !Array.isArray(graph.edges) || !graph.edges.length) return false;
  const agentIds = new Set(agents.map((a) => a.id));
  const outBySource = new Map();
  const inDeg = new Map(agents.map((a) => [a.id, 0]));
  let hasAgentEdge = false;

  for (const e of graph.edges) {
    if (e.from === "__input__" && agentIds.has(e.to)) {
      outBySource.set("__input__", (outBySource.get("__input__") || 0) + 1);
    } else if (agentIds.has(e.from) && agentIds.has(e.to) && e.from !== e.to) {
      hasAgentEdge = true;
      outBySource.set(e.from, (outBySource.get(e.from) || 0) + 1);
      inDeg.set(e.to, (inDeg.get(e.to) || 0) + 1);
    }
  }

  for (const count of outBySource.values()) {
    if (count > 1) return true;
  }
  let rootCount = 0;
  for (const deg of inDeg.values()) {
    if (deg === 0) rootCount += 1;
  }
  return rootCount > 1 && (hasAgentEdge || (outBySource.get("__input__") || 0) > 1);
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
  let mode = TEAM_MODES.includes(raw.mode) ? raw.mode : "pipeline";
  const stage_theme = STAGE_THEMES.includes(raw.stage_theme) ? raw.stage_theme : "minimal";
  const outfit = OUTFIT_SETS.includes(raw.outfit) ? raw.outfit : "default";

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

  const graph = normalizeGraph(raw.graph, agents, raw.agents);
  // Automatically honor parallel DAG topology when edges branch even if mode defaulted to "pipeline"
  if (mode === "pipeline" && graphHasParallelBranches(graph, agents)) {
    mode = "graph";
  }

  if (mode === "critic_loop" && !agents.some((a) => a.is_critic)) {
    agents[agents.length - 1].is_critic = true;
  }
  if (mode === "debate" && !agents.some((a) => a.is_synthesizer)) {
    agents[agents.length - 1].is_synthesizer = true;
  }
  if (mode === "explore_prune") {
    if (!agents.some((a) => a.is_synthesizer)) {
      agents[agents.length - 1].is_synthesizer = true;
    }
    if (agents.length >= 4 && !agents.some((a) => a.is_judge)) {
      const synthIdx = agents.findIndex((a) => a.is_synthesizer);
      const judgeIdx = synthIdx === agents.length - 1 ? agents.length - 2 : agents.length - 1;
      if (judgeIdx >= 0 && agents[judgeIdx]) agents[judgeIdx].is_judge = true;
    }
  }

  const rawLoop = raw.loop && typeof raw.loop === "object" ? raw.loop : {};
  const maxRounds = clampInt(rawLoop.max_rounds, 1, 5, mode === "critic_loop" ? 3 : 1);
  const targetScore = clampNumber(rawLoop.target_score, 1, 10, 8.5);
  const debateRounds = clampInt(raw.debate_rounds, 1, 3, 1);
  const rubric = normalizeRubricLight(raw.rubric);
  const verifiers = normalizeVerifierListLight(raw.verifiers);

  return {
    id,
    name: name.slice(0, 80),
    icon: String(raw.icon || "").trim().slice(0, 8),
    description: String(raw.description || "").trim().slice(0, 300),
    mode,
    stage_theme,
    outfit,
    debate_rounds: debateRounds,
    preflight: Boolean(raw.preflight),
    ...(rubric ? { rubric } : {}),
    ...(verifiers.length ? { verifiers } : {}),
    loop: {
      max_rounds: maxRounds,
      target_score: targetScore,
    },
    graph,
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
    auto_mode: AUTO_MODES.includes(s.auto_mode) ? s.auto_mode : "manual",
    execution_mode: EXECUTION_MODES.includes(s.execution_mode) ? s.execution_mode : "auto",
    default_team:
      typeof s.default_team === "string" && s.default_team.trim()
        ? slugify(s.default_team, "")
        : "",
    language: LANGUAGES.includes(s.language) ? s.language : "en",
    stage_theme: STAGE_THEMES.includes(s.stage_theme) ? s.stage_theme : "minimal",
    outfit: OUTFIT_SETS.includes(s.outfit) ? s.outfit : "default",
    logo_theme: LOGO_THEMES.includes(s.logo_theme) ? s.logo_theme : "auto",
    show_prompts: Boolean(s.show_prompts),
    memory_enabled: s.memory_enabled === undefined ? true : Boolean(s.memory_enabled),
    allow_command_verifiers: Boolean(s.allow_command_verifiers),
  };
}

const VALID_VERIFIER_KINDS = new Set([
  "constraints",
  "math_audit",
  "code_syntax",
  "grounding",
  "command",
]);

function normalizeVerifierListLight(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list.slice(0, 6)) {
    if (typeof item === "string") {
      const k = item.trim().toLowerCase();
      if (VALID_VERIFIER_KINDS.has(k)) out.push({ kind: k, max_retries: 2 });
    } else if (item && typeof item === "object") {
      const k = String(item.kind || item.type || "").trim().toLowerCase();
      if (VALID_VERIFIER_KINDS.has(k)) {
        out.push({ ...item, kind: k });
      }
    }
  }
  return out;
}

function normalizeRubricLight(raw) {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const dims = [];
  const seen = new Set();
  for (let i = 0; i < raw.length && dims.length < 8; i += 1) {
    const d = raw[i];
    if (!d || typeof d !== "object") continue;
    const id = slugify(d.id || d.name || d.label || `dim-${i + 1}`, `dim-${i + 1}`);
    if (seen.has(id)) continue;
    seen.add(id);
    const weight = Number.isFinite(Number(d.weight)) && Number(d.weight) > 0 ? Number(d.weight) : 1;
    dims.push({
      id,
      label: String(d.label || d.name || id).trim().slice(0, 64),
      weight,
      min: clampNumber(d.min, 0, 10, 6.5),
    });
  }
  if (!dims.length) return null;
  const total = dims.reduce((acc, d) => acc + d.weight, 0) || 1;
  return dims.map((d) => ({ ...d, weight: Math.round((d.weight / total) * 1000) / 1000 }));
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
