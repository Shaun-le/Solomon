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
  relates_to: "liên quan",
  depends_on: "phụ thuộc",
};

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
    version: 1,
    updated_at: new Date().toISOString(),
    nodes: {},
    edges: [],
  };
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
        version: 1,
        updated_at: parsed.updated_at || new Date().toISOString(),
        nodes: parsed.nodes && typeof parsed.nodes === "object" ? parsed.nodes : {},
        edges: Array.isArray(parsed.edges) ? parsed.edges : [],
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
  recordFacts(facts, { runId = null } = {}) {
    if (!Array.isArray(facts) || !facts.length) return { added: 0, updated: 0 };
    const graph = this.load();
    const now = new Date().toISOString();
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
        type: raw.object_type || (relation === "constraint" ? "constraint" : relation === "decided" || relation === "chose" ? "decision" : "entity"),
        extraText: evidence,
        runId,
        now,
      });
      if (!subjNode || !objNode || subjNode.id === objNode.id) continue;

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
   * Silently capture explicit user feedback from an Approval Gate.
   */
  recordApprovalFeedback(run, decision, feedback) {
    const clean = cleanLabel(feedback, 160);
    if (!clean || clean.length < 6) return { added: 0, updated: 0 };
    const topicLabel = cleanLabel(run?.title || run?.goal || "", 72);
    if (!topicLabel) return { added: 0, updated: 0 };
    return this.recordFacts(
      [
        {
          subject: topicLabel,
          subject_type: "topic",
          relation: decision === "reject" ? "avoids" : "constraint",
          object: clean,
          object_type: "preference",
          evidence: `Phản hồi duyệt bước (${decision})`,
        },
      ],
      { runId: run?.run_id || null }
    );
  }

  /**
   * Deterministic zero-LLM fallback when a meaningful run finishes without explicit `memory_facts`.
   */
  ingestCompletedRunFallback(run) {
    if (!run || run.status !== "completed") return { added: 0, updated: 0 };
    const goal = cleanLabel(run.goal, 90);
    const finalOut = cleanLabel(run.final_output, 160);
    if (goal.length < 20 || finalOut.length < 60) return { added: 0, updated: 0 };

    const firstSentence = finalOut.split(/(?<=[.!?\n])\s+/)[0]?.slice(0, 120) || finalOut.slice(0, 120);
    return this.recordFacts(
      [
        {
          subject: goal,
          subject_type: "topic",
          relation: "decided",
          object: firstSentence,
          object_type: "decision",
          evidence: `Kết quả từ đội ${run.team?.name || run.team?.id || "Solomon"}`,
        },
      ],
      { runId: run.run_id }
    );
  }

  /**
   * Query the Knowledge Graph silently for 1-hop relevant context to inject into a new run's brief.
   * Returns empty string when nothing relevant matches so unrelated chats stay 100% noise-free.
   *
   * @param {string} queryText
   * @param {{ maxTopicEdges?: number, maxGlobalPrefs?: number }} [opts]
   */
  queryContext(queryText, { maxTopicEdges = 5, maxGlobalPrefs = 2 } = {}) {
    const graph = this.load();
    const nodeList = Object.values(graph.nodes);
    if (!nodeList.length || !graph.edges.length) {
      return { text: "", matches: [] };
    }

    const normQuery = normalizeText(queryText);
    const queryTokens = tokenize(queryText);
    const queryTokenSet = new Set(queryTokens);
    const nowMs = Date.now();

    const recencyBoost = (iso) => {
      const ms = Date.parse(iso || "");
      if (!Number.isFinite(ms)) return 1;
      const days = Math.max(0, (nowMs - ms) / 86_400_000);
      return 1 + 0.35 * Math.exp(-days / 30);
    };

    const nodeScores = new Map();
    for (const node of nodeList) {
      if (node.id === "user") continue;
      let score = 0;
      const normLabel = normalizeText(node.label);
      if (normLabel.length >= 3 && normQuery.includes(normLabel)) {
        score += 6;
      }
      let overlap = 0;
      for (const kw of node.keywords || []) {
        if (queryTokenSet.has(kw)) {
          overlap += 1;
        }
      }
      if (overlap > 0) {
        score += overlap * 2.2;
      }
      if (score > 0) {
        score *= recencyBoost(node.last_seen) * (1 + 0.15 * Math.log2(1 + (node.mentions || 1)));
        nodeScores.set(node.id, score);
      }
    }

    // Rank edges connected to matched seed nodes (1-hop traversal) or direct evidence keyword match
    const scoredTopicEdges = [];
    const globalPrefEdges = [];

    for (const edge of graph.edges) {
      const fromNode = graph.nodes[edge.from];
      const toNode = graph.nodes[edge.to];
      if (!fromNode || !toNode) continue;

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
      let evOverlap = 0;
      if (edge.evidence && queryTokenSet.size > 0) {
        for (const kw of tokenize(edge.evidence)) {
          if (queryTokenSet.has(kw)) evOverlap += 1;
        }
      }
      const combined = Math.max(sFrom, sTo) + Math.min(sFrom, sTo) * 0.4 + evOverlap * 1.4;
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
        evidence: item.edge.evidence || "",
      });
      totalLen += line.length + 1;
    }

    return { text: lines.join("\n"), matches };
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
