import fs from "node:fs";
import path from "node:path";
import { slugify } from "./types.mjs";

export const MEMORY_NODE_TYPES = [
  "project",
  "topic",
  "decision",
  "preference",
  "constraint",
  "tech",
  "goal",
  "quality_rule",
  "entity",
];

export const MEMORY_RELATIONS = [
  "chose",
  "rejected",
  "prefers",
  "avoids",
  "constraint",
  "uses",
  "decided",
  "avoid_mistake",
  "relates_to",
  "depends_on",
];

const OPPOSITE_RELATIONS = {
  chose: "rejected",
  rejected: "chose",
  prefers: "avoids",
  avoids: "prefers",
};

const RELATION_LABELS = {
  chose: "đã chọn",
  rejected: "đã loại",
  prefers: "ưu tiên",
  avoids: "tránh",
  constraint: "ràng buộc",
  uses: "đang dùng",
  decided: "đã chốt",
  avoid_mistake: "quy tắc tránh lỗi",
  relates_to: "liên quan",
  depends_on: "phụ thuộc",
};

const DECISION_SIGNAL_RE =
  /\b(chot|chon|dung|su dung|tranh|khong dung|uu tien|rang buoc|quyet dinh|decided|chose|choose|prefer|avoid|must|constraint|use|architecture)\b/i;

const MAX_NODES = 200;
const MAX_EDGES = 400;
const MAX_SOURCE_RUNS = 6;
const MAX_CONTEXT_CHARS = 760;

const STOPWORDS = new Set([
  // Vietnamese common function words
  "va", "cua", "cho", "voi", "cac", "nhung", "mot", "nay", "kia", "hay", "hoac",
  "khong", "duoc", "trong", "cung", "ban", "toi", "minh", "chung", "lam", "sao",
  "giup", "de", "la", "thi", "ma", "nhu", "khi", "neu", "tai", "tu", "den", "ve",
  "co", "da", "se", "dang", "rat", "nen", "can", "phai", "them", "hon", "nhat",
  "cai", "nay", "gi", "nao", "bao", "nhieu", "het", "chi", "con", "roi", "nua",
  "viet", "tao", "phan", "tich", "hoi", "dap", "xem", "thu",
  // English common function words
  "the", "and", "for", "with", "that", "this", "from", "into", "about", "what",
  "which", "when", "where", "how", "why", "should", "could", "would", "have",
  "has", "had", "are", "was", "were", "been", "being", "not", "but", "can",
  "will", "just", "than", "then", "also", "very", "more", "most", "some", "any",
  "our", "your", "their", "its", "all", "new", "use", "using", "make", "help",
  "need", "want", "please",
]);

/**
 * Normalize Vietnamese/English text to ASCII-folded lowercase for matching.
 * @param {string} text
 * @returns {string}
 */
export function normalizeText(text) {
  return String(text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase();
}

/**
 * Tokenize text into meaningful normalized search keywords.
 * @param {string} text
 * @returns {string[]}
 */
export function tokenize(text) {
  const norm = normalizeText(text);
  const raw = norm.split(/[^a-z0-9+#.-]+/g).filter(Boolean);
  const out = [];
  const seen = new Set();
  for (const tok of raw) {
    const clean = tok.replace(/^[.-]+|[.-]+$/g, "");
    if (!clean) continue;
    if (clean.length < 2 && clean !== "c" && clean !== "r") continue;
    if (STOPWORDS.has(clean)) continue;
    if (!seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

function emptyGraph() {
  return {
    version: 2,
    updated_at: new Date().toISOString(),
    nodes: {},
    edges: [],
    quality_issues: {},
  };
}

function normalizeScope(rawScope) {
  const s = slugify(rawScope || "", "");
  return s && s !== "global" ? s : "global";
}

function normalizeNodeType(raw) {
  const t = String(raw || "").trim().toLowerCase();
  return MEMORY_NODE_TYPES.includes(t) ? t : "entity";
}

function normalizeRelation(raw) {
  const r = String(raw || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (MEMORY_RELATIONS.includes(r)) return r;
  const aliases = {
    choose: "chose",
    selected: "chose",
    pick: "chose",
    picked: "chose",
    reject: "rejected",
    dropped: "rejected",
    prefer: "prefers",
    likes: "prefers",
    avoid: "avoids",
    dislike: "avoids",
    dislikes: "avoids",
    requires: "constraint",
    must: "constraint",
    rule: "constraint",
    using: "uses",
    built_with: "uses",
    decide: "decided",
    decision: "decided",
    related: "relates_to",
    related_to: "relates_to",
    depends: "depends_on",
  };
  return aliases[r] || "relates_to";
}

function isUserSubject(label, id) {
  const norm = normalizeText(label || id);
  return norm === "user" || norm === "nguoi dung" || norm === "me" || norm === "toi";
}

function cleanLabel(raw, maxLen = 96) {
  return String(raw || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

/**
 * Silent, zero-UI local Knowledge Graph stored at `<dataDir>/memory/graph.json`.
 * Captures durable project/user/decision triples across runs and injects only
 * highly relevant 1-hop context silently into future agent briefs.
 */
export class MemoryGraph {
  /**
   * @param {{ dataDir: string }} opts
   */
  constructor({ dataDir }) {
    this.memoryDir = path.join(dataDir, "memory");
    this.graphFile = path.join(this.memoryDir, "graph.json");
  }

  ensureDir() {
    fs.mkdirSync(this.memoryDir, { recursive: true });
  }

  /**
   * Load the graph from disk (resilient to missing or malformed files).
   */
  load() {
    if (!fs.existsSync(this.graphFile)) {
      return emptyGraph();
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(this.graphFile, "utf8"));
      if (!parsed || typeof parsed !== "object") return emptyGraph();
      return {
        version: parsed.version || 2,
        updated_at: parsed.updated_at || new Date().toISOString(),
        nodes: parsed.nodes && typeof parsed.nodes === "object" ? parsed.nodes : {},
        edges: Array.isArray(parsed.edges) ? parsed.edges : [],
        quality_issues:
          parsed.quality_issues && typeof parsed.quality_issues === "object"
            ? parsed.quality_issues
            : {},
      };
    } catch {
      return emptyGraph();
    }
  }

  /**
   * Persist the graph atomically to disk.
   */
  save(graph) {
    this.ensureDir();
    graph.updated_at = new Date().toISOString();
    this.prune(graph);
    const tmp = `${this.graphFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(graph, null, 2) + "\n", "utf8");
    fs.renameSync(tmp, this.graphFile);
    return graph;
  }

  /**
   * Upsert a single node inside a loaded graph object.
   */
  upsertNode(graph, { label, type = "entity", extraText = "", runId = null, now }) {
    const clean = cleanLabel(label);
    if (!clean) return null;
    const canonicalUser = isUserSubject(clean, "");
    const id = canonicalUser ? "user" : slugify(clean, "");
    if (!id) return null;

    const existing = graph.nodes[id];
    const nextType = canonicalUser ? "preference" : normalizeNodeType(type);
    const kwSet = new Set([
      ...(existing?.keywords || []),
      ...tokenize(clean),
      ...tokenize(extraText),
    ]);
    const sourceRuns = [...(existing?.source_runs || [])];
    if (runId && !sourceRuns.includes(runId)) {
      sourceRuns.push(runId);
    }

    graph.nodes[id] = {
      id,
      label: canonicalUser ? "Người dùng" : existing?.label && existing.label.length >= clean.length ? existing.label : clean,
      type: existing?.type && existing.type !== "entity" && nextType === "entity" ? existing.type : nextType,
      keywords: Array.from(kwSet).slice(0, 24),
      mentions: (existing?.mentions || 0) + 1,
      first_seen: existing?.first_seen || now,
      last_seen: now,
      source_runs: sourceRuns.slice(-MAX_SOURCE_RUNS),
    };
    return graph.nodes[id];
  }

  /**
   * Record structured knowledge graph triples distilled during a run.
   * Resolves direct contradictions (chose <-> rejected, prefers <-> avoids).
   *
   * @param {Array<{
   *   subject: string,
   *   subject_type?: string,
   *   relation: string,
   *   object: string,
   *   object_type?: string,
   *   evidence?: string,
   * }>} facts
   * @param {{ runId?: string }} [opts]
   */
  recordFacts(facts, { runId = null, scope = null } = {}) {
    if (!Array.isArray(facts) || !facts.length) return { added: 0, updated: 0 };
    const graph = this.load();
    const now = new Date().toISOString();
    const defaultScope = scope ? normalizeScope(scope) : null;
    let added = 0;
    let updated = 0;

    for (const raw of facts.slice(0, 8)) {
      if (!raw || typeof raw !== "object") continue;
      const subjLabel = cleanLabel(raw.subject, 80);
      const objLabel = cleanLabel(raw.object, 120);
      if (!subjLabel || !objLabel) continue;
      const relation = normalizeRelation(raw.relation);
      const evidence = cleanLabel(raw.evidence || "", 180);

      const subjNode = this.upsertNode(graph, {
        label: subjLabel,
        type: raw.subject_type || "entity",
        extraText: evidence,
        runId,
        now,
      });
      const objNode = this.upsertNode(graph, {
        label: objLabel,
        type:
          raw.object_type ||
          (relation === "constraint"
            ? "constraint"
            : relation === "avoid_mistake"
              ? "quality_rule"
              : relation === "decided" || relation === "chose"
                ? "decision"
                : "entity"),
        extraText: evidence,
        runId,
        now,
      });
      if (!subjNode || !objNode || subjNode.id === objNode.id) continue;

      const edgeScope = raw.scope
        ? normalizeScope(raw.scope)
        : defaultScope ||
          (subjNode.type === "project"
            ? subjNode.id
            : objNode.type === "project"
              ? objNode.id
              : "global");

      // Supersede opposite relation if present (e.g. rejected -> chose)
      const opposite = OPPOSITE_RELATIONS[relation];
      if (opposite) {
        const oppId = `${subjNode.id}|${opposite}|${objNode.id}`;
        graph.edges = graph.edges.filter((e) => e.id !== oppId);
      }

      const edgeId = `${subjNode.id}|${relation}|${objNode.id}`;
      const existingEdge = graph.edges.find((e) => e.id === edgeId);
      if (existingEdge) {
        existingEdge.mentions = (existingEdge.mentions || 1) + 1;
        existingEdge.updated_at = now;
        if (edgeScope !== "global") existingEdge.scope = edgeScope;
        if (evidence && evidence.length >= (existingEdge.evidence || "").length) {
          existingEdge.evidence = evidence;
        }
        if (runId) existingEdge.source_run = runId;
        updated += 1;
      } else {
        graph.edges.push({
          id: edgeId,
          from: subjNode.id,
          relation,
          to: objNode.id,
          scope: edgeScope,
          evidence,
          mentions: 1,
          updated_at: now,
          source_run: runId || null,
        });
        added += 1;
      }
    }

    if (added > 0 || updated > 0) {
      this.save(graph);
    }
    return { added, updated };
  }

  /**
   * Silently capture explicit user feedback from an Approval Gate
   * and promote actionable revision/rejection constraints into Quality Rules.
   */
  recordApprovalFeedback(run, decision, feedback) {
    const clean = cleanLabel(feedback, 160);
    if (!clean || clean.length < 6) return { added: 0, updated: 0 };
    const topicLabel = cleanLabel(run?.title || run?.goal || "", 72);
    if (!topicLabel) return { added: 0, updated: 0 };
    const scope = run?.scope ? normalizeScope(run.scope) : "global";
    const res = this.recordFacts(
      [
        {
          subject: topicLabel,
          subject_type: "topic",
          relation: decision === "reject" ? "avoids" : "constraint",
          object: clean,
          object_type: "preference",
          scope,
          evidence: `Phản hồi duyệt bước (${decision})`,
        },
      ],
      { runId: run?.run_id || null, scope }
    );
    if (decision === "revise" || decision === "reject") {
      this.recordQualityIssue(
        {
          problem: clean,
          severity: decision === "reject" ? "blocker" : "major",
          category: "user_feedback",
        },
        { scope, runId: run?.run_id || null, forcePromote: true }
      );
    }
    return res;
  }

  /**
   * Track recurring critic/user flaws and promote repeated defects (>= 2 occurrences
   * or forcePromote) into active Quality Rules injected into future Critic briefs.
   *
   * @param {{ problem: string, severity?: string, category?: string, fix_hint?: string }} issue
   * @param {{ scope?: string, runId?: string | null, forcePromote?: boolean }} [opts]
   */
  recordQualityIssue(issue, { scope = "global", runId = null, forcePromote = false } = {}) {
    const problem = cleanLabel(issue?.problem || "", 140);
    if (!problem || problem.length < 6) return { tracked: false, promoted: false };
    const tokens = tokenize(problem).slice(0, 6);
    const patternKey = tokens.length ? tokens.sort().join("-") : slugify(problem, "");
    if (!patternKey) return { tracked: false, promoted: false };

    const normScope = normalizeScope(scope);
    const graph = this.load();
    const now = new Date().toISOString();
    const existing = graph.quality_issues[patternKey];
    const nextCount = (existing?.count || 0) + 1;
    const ruleText = cleanLabel(issue?.fix_hint ? `${problem} -> ${issue.fix_hint}` : problem, 140);
    const promoted = Boolean(forcePromote || nextCount >= 2 || existing?.promoted);

    graph.quality_issues[patternKey] = {
      key: patternKey,
      label: existing?.label && existing.label.length >= problem.length ? existing.label : problem,
      rule: ruleText,
      severity: issue?.severity || existing?.severity || "major",
      category: issue?.category || existing?.category || "critic_issue",
      scope: normScope !== "global" ? normScope : existing?.scope || "global",
      count: nextCount,
      promoted,
      last_seen: now,
      source_run: runId || existing?.source_run || null,
    };

    // Keep quality_issues bounded
    const keys = Object.keys(graph.quality_issues);
    if (keys.length > 80) {
      keys
        .sort((a, b) => {
          const ia = graph.quality_issues[a];
          const ib = graph.quality_issues[b];
          return (ib.count || 1) - (ia.count || 1) || String(ib.last_seen).localeCompare(String(ia.last_seen));
        })
        .slice(80)
        .forEach((k) => delete graph.quality_issues[k]);
    }

    this.save(graph);

    if (promoted) {
      this.recordFacts(
        [
          {
            subject: "user",
            subject_type: "preference",
            relation: "avoid_mistake",
            object: ruleText,
            object_type: "quality_rule",
            scope: normScope,
            evidence:
              issue?.category === "user_feedback"
                ? "Học từ phản hồi chỉnh sửa của người dùng"
                : `Lỗi lặp lại ${nextCount} lần từ Giám khảo`,
          },
        ],
        { runId, scope: normScope }
      );
    }

    return { tracked: true, count: nextCount, promoted, key: patternKey };
  }

  /**
   * Conservative fallback when a completed run had no explicit `memory_facts`.
   * Only records sentences with clear decision/constraint signals to avoid polluting memory with chatter.
   */
  ingestCompletedRunFallback(run) {
    if (!run || run.status !== "completed") return { added: 0, updated: 0 };
    const goal = cleanLabel(run.goal, 90);
    const finalOut = cleanLabel(run.final_output, 240);
    if (goal.length < 20 || finalOut.length < 60) return { added: 0, updated: 0 };

    const sentences = finalOut.split(/(?<=[.!?\n])\s+/).map((s) => s.trim()).filter(Boolean);
    const signalSentence = sentences.find((s) => s.length >= 24 && DECISION_SIGNAL_RE.test(normalizeText(s)));
    if (!signalSentence) return { added: 0, updated: 0 };

    const scope = run.scope ? normalizeScope(run.scope) : "global";
    return this.recordFacts(
      [
        {
          subject: goal,
          subject_type: "topic",
          relation: "decided",
          object: signalSentence.slice(0, 120),
          object_type: "decision",
          scope,
          evidence: `Kết quả từ đội ${run.team?.name || run.team?.id || "Solomon"}`,
        },
      ],
      { runId: run.run_id, scope }
    );
  }

  /**
   * Query active Anti-Pattern / Quality Rules for Critic/Reviewer pre-flight checklists.
   * @param {string} queryText
   * @param {{ scope?: string, maxRules?: number }} [opts]
   */
  queryQualityRules(queryText = "", { scope = null, maxRules = 4 } = {}) {
    const graph = this.load();
    const targetScope = scope ? normalizeScope(scope) : null;
    const queryTokens = new Set(tokenize(queryText));
    const scored = [];

    for (const edge of graph.edges) {
      if (edge.relation !== "avoid_mistake") continue;
      const toNode = graph.nodes[edge.to];
      if (!toNode) continue;
      const edgeScope = normalizeScope(edge.scope || "global");
      if (targetScope && targetScope !== "global" && edgeScope !== "global" && edgeScope !== targetScope) {
        continue;
      }
      let score = 1 + 0.3 * Math.log2(1 + (edge.mentions || 1));
      if (targetScope && edgeScope === targetScope && targetScope !== "global") {
        score += 2.0;
      }
      for (const kw of toNode.keywords || []) {
        if (queryTokens.has(kw)) score += 1.2;
      }
      scored.push({ rule: toNode.label, scope: edgeScope, evidence: edge.evidence || "", score });
    }

    scored.sort((a, b) => b.score - a.score);
    const picked = scored.slice(0, maxRules);
    return {
      rules: picked,
      text: picked.map((r) => `- ${r.rule}${r.evidence ? ` (${r.evidence})` : ""}`).join("\n"),
    };
  }

  /**
   * Query the Knowledge Graph silently for 1-hop relevant context using IDF-weighted
   * token matching and scope isolation.
   * Returns empty string when nothing relevant matches so unrelated chats stay 100% noise-free.
   *
   * @param {string} queryText
   * @param {{ maxTopicEdges?: number, maxGlobalPrefs?: number, scope?: string | null }} [opts]
   */
  queryContext(queryText, { maxTopicEdges = 5, maxGlobalPrefs = 2, scope = null } = {}) {
    const graph = this.load();
    const nodeList = Object.values(graph.nodes);
    if (!nodeList.length || !graph.edges.length) {
      return { text: "", matches: [] };
    }

    const normQuery = normalizeText(queryText);
    const queryTokens = tokenize(queryText);
    const queryTokenSet = new Set(queryTokens);
    const targetScope = scope ? normalizeScope(scope) : null;
    const nowMs = Date.now();

    // Compute IDF across graph nodes so rare entity/project tokens outrank generic terms
    const docFreq = new Map();
    const nonUserNodes = nodeList.filter((n) => n.id !== "user");
    const docCount = Math.max(1, nonUserNodes.length);
    for (const node of nonUserNodes) {
      for (const kw of new Set(node.keywords || [])) {
        docFreq.set(kw, (docFreq.get(kw) || 0) + 1);
      }
    }
    const tokenIdf = (tok) => {
      const df = docFreq.get(tok) || 0;
      return 1 + Math.log((docCount + 1) / (df + 1));
    };

    const recencyBoost = (iso) => {
      const ms = Date.parse(iso || "");
      if (!Number.isFinite(ms)) return 1;
      const days = Math.max(0, (nowMs - ms) / 86_400_000);
      return 1 + 0.35 * Math.exp(-days / 30);
    };

    const nodeScores = new Map();
    for (const node of nonUserNodes) {
      let score = 0;
      const normLabel = normalizeText(node.label);
      if (normLabel.length >= 3 && normQuery.includes(normLabel)) {
        score += 6;
      }
      let weightedOverlap = 0;
      for (const kw of node.keywords || []) {
        if (queryTokenSet.has(kw)) {
          weightedOverlap += 1.6 * tokenIdf(kw);
        }
      }
      if (weightedOverlap > 0) {
        score += weightedOverlap;
      }
      if (score > 0) {
        score *= recencyBoost(node.last_seen) * (1 + 0.15 * Math.log2(1 + (node.mentions || 1)));
        nodeScores.set(node.id, score);
      }
    }

    // Rank edges connected to matched seed nodes (1-hop traversal) with scope filtering
    const scoredTopicEdges = [];
    const globalPrefEdges = [];

    for (const edge of graph.edges) {
      if (edge.relation === "avoid_mistake") continue; // Injected via dedicated quality rules checklist
      const fromNode = graph.nodes[edge.from];
      const toNode = graph.nodes[edge.to];
      if (!fromNode || !toNode) continue;

      const edgeScope = normalizeScope(edge.scope || "global");
      if (targetScope && targetScope !== "global" && edgeScope !== "global" && edgeScope !== targetScope) {
        continue;
      }

      if (
        edge.from === "user" &&
        (edge.relation === "prefers" || edge.relation === "avoids" || edge.relation === "constraint")
      ) {
        const gScore =
          recencyBoost(edge.updated_at) * (1 + 0.25 * Math.log2(1 + (edge.mentions || 1)));
        globalPrefEdges.push({ edge, fromNode, toNode, score: gScore });
        continue;
      }

      const sFrom = nodeScores.get(edge.from) || 0;
      const sTo = nodeScores.get(edge.to) || 0;
      let evScore = 0;
      if (edge.evidence && queryTokenSet.size > 0) {
        for (const kw of tokenize(edge.evidence)) {
          if (queryTokenSet.has(kw)) evScore += 1.1 * tokenIdf(kw);
        }
      }
      let combined = Math.max(sFrom, sTo) + Math.min(sFrom, sTo) * 0.4 + evScore;
      if (targetScope && targetScope !== "global" && edgeScope === targetScope) {
        combined *= 1.35;
      }
      if (combined >= 2.1) {
        const total =
          combined * recencyBoost(edge.updated_at) * (1 + 0.12 * Math.log2(1 + (edge.mentions || 1)));
        scoredTopicEdges.push({ edge, fromNode, toNode, score: total });
      }
    }

    scoredTopicEdges.sort((a, b) => b.score - a.score);
    globalPrefEdges.sort((a, b) => b.score - a.score);

    const chosen = [
      ...scoredTopicEdges.slice(0, maxTopicEdges),
      ...globalPrefEdges.slice(0, maxGlobalPrefs),
    ];

    if (!chosen.length) {
      return { text: "", matches: [] };
    }

    const lines = [];
    const matches = [];
    let totalLen = 0;

    for (const item of chosen) {
      const relLabel = RELATION_LABELS[item.edge.relation] || item.edge.relation;
      const evPart = item.edge.evidence ? ` — ${item.edge.evidence}` : "";
      const line = `- ${item.fromNode.label} [${relLabel}] ${item.toNode.label}${evPart}`;
      if (totalLen + line.length > MAX_CONTEXT_CHARS && lines.length > 0) break;
      lines.push(line);
      matches.push({
        from: item.fromNode.label,
        relation: item.edge.relation,
        to: item.toNode.label,
        scope: item.edge.scope || "global",
        evidence: item.edge.evidence || "",
      });
      totalLen += line.length + 1;
    }

    return { text: lines.join("\n"), matches };
  }

  /**
   * Read-only inspection of stored Knowledge Graph facts & learned Quality Rules
   * (only invoked when the user explicitly requests `/solomon memory [topic]`).
   * @param {string} [topic]
   */
  inspect(topic = "") {
    const graph = this.load();
    const cleanTopic = cleanLabel(topic, 120);
    const normTopic = normalizeText(cleanTopic);
    const topicTokens = tokenize(cleanTopic);

    const matchesFilter = (str) => {
      if (!cleanTopic) return true;
      const n = normalizeText(str);
      if (n.includes(normTopic)) return true;
      return topicTokens.length > 0 && topicTokens.every((t) => n.includes(t));
    };

    const facts = [];
    const qualityRules = [];
    for (const edge of graph.edges) {
      const fromNode = graph.nodes[edge.from];
      const toNode = graph.nodes[edge.to];
      if (!fromNode || !toNode) continue;
      const combined = `${fromNode.label} ${toNode.label} ${edge.scope || ""} ${edge.evidence || ""}`;
      if (!matchesFilter(combined)) continue;
      const entry = {
        from: fromNode.label,
        relation: edge.relation,
        relation_label: RELATION_LABELS[edge.relation] || edge.relation,
        to: toNode.label,
        scope: edge.scope || "global",
        evidence: edge.evidence || "",
        mentions: edge.mentions || 1,
        updated_at: edge.updated_at,
      };
      if (edge.relation === "avoid_mistake") {
        qualityRules.push(entry);
      } else {
        facts.push(entry);
      }
    }

    return {
      query: cleanTopic || null,
      total_nodes: Object.keys(graph.nodes).length,
      total_edges: graph.edges.length,
      facts: facts.slice(0, 30),
      quality_rules: qualityRules.slice(0, 15),
    };
  }

  /**
   * Quietly forget either matching topic nodes/edges or the entire Knowledge Graph.
   * @param {string} [topic]
   */
  forget(topic = "") {
    const graph = this.load();
    const beforeNodes = Object.keys(graph.nodes).length;
    const beforeEdges = graph.edges.length;
    const cleanTopic = cleanLabel(topic, 120);

    if (!cleanTopic) {
      this.save(emptyGraph());
      return {
        cleared_all: true,
        removed_nodes: beforeNodes,
        removed_edges: beforeEdges,
        remaining_nodes: 0,
        remaining_edges: 0,
      };
    }

    const normTopic = normalizeText(cleanTopic);
    const topicTokens = tokenize(cleanTopic);
    const matchesText = (str) => {
      const n = normalizeText(str);
      if (!n) return false;
      if (n.includes(normTopic)) return true;
      return topicTokens.length > 0 && topicTokens.every((t) => n.includes(t));
    };

    const doomedNodeIds = new Set();
    for (const node of Object.values(graph.nodes)) {
      if (node.id === "user") continue;
      if (matchesText(node.label) || matchesText(node.id) || (node.keywords || []).some((k) => k === normTopic)) {
        doomedNodeIds.add(node.id);
      }
    }

    graph.edges = graph.edges.filter((edge) => {
      if (doomedNodeIds.has(edge.from) || doomedNodeIds.has(edge.to)) return false;
      if (matchesText(edge.evidence)) return false;
      return true;
    });

    for (const id of doomedNodeIds) {
      delete graph.nodes[id];
    }

    // Also remove matching tracked quality issues
    if (graph.quality_issues && typeof graph.quality_issues === "object") {
      for (const [key, item] of Object.entries(graph.quality_issues)) {
        if (matchesText(item?.label || "") || matchesText(item?.rule || "") || matchesText(item?.scope || "")) {
          delete graph.quality_issues[key];
        }
      }
    }

    // Clean up orphaned nodes with no remaining edges
    const activeIds = new Set();
    for (const e of graph.edges) {
      activeIds.add(e.from);
      activeIds.add(e.to);
    }
    for (const id of Object.keys(graph.nodes)) {
      if (!activeIds.has(id)) delete graph.nodes[id];
    }

    this.save(graph);
    const afterNodes = Object.keys(graph.nodes).length;
    const afterEdges = graph.edges.length;
    return {
      cleared_all: false,
      query: cleanTopic,
      removed_nodes: Math.max(0, beforeNodes - afterNodes),
      removed_edges: Math.max(0, beforeEdges - afterEdges),
      remaining_nodes: afterNodes,
      remaining_edges: afterEdges,
    };
  }

  /**
   * Keep graph bounded under MAX_NODES and MAX_EDGES by pruning lowest-value stale entries.
   */
  prune(graph) {
    if (graph.edges.length > MAX_EDGES) {
      graph.edges.sort((a, b) => {
        const scoreA = (a.mentions || 1) * 1e10 + (Date.parse(a.updated_at || "") || 0);
        const scoreB = (b.mentions || 1) * 1e10 + (Date.parse(b.updated_at || "") || 0);
        return scoreB - scoreA;
      });
      graph.edges = graph.edges.slice(0, MAX_EDGES);
    }

    const nodeIds = Object.keys(graph.nodes);
    if (nodeIds.length > MAX_NODES) {
      const keep = nodeIds
        .sort((a, b) => {
          if (a === "user") return -1;
          if (b === "user") return 1;
          const na = graph.nodes[a];
          const nb = graph.nodes[b];
          const sa = (na.mentions || 1) * 1e10 + (Date.parse(na.last_seen || "") || 0);
          const sb = (nb.mentions || 1) * 1e10 + (Date.parse(nb.last_seen || "") || 0);
          return sb - sa;
        })
        .slice(0, MAX_NODES);
      const keepSet = new Set(keep);
      for (const id of nodeIds) {
        if (!keepSet.has(id)) delete graph.nodes[id];
      }
      graph.edges = graph.edges.filter((e) => keepSet.has(e.from) && keepSet.has(e.to));
    }
  }
}
