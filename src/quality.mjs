/**
 * Solomon Quality Engine — deterministic reasoning & evaluation accounting.
 *
 * Enforces:
 * 1. Multi-axis weighted rubrics with per-dimension floor scores & blocker vetoes.
 * 2. Closed-loop Issue Ledger (ISS-1..N) requiring producers to resolve open blockers.
 * 3. Anti-regression draft ranking (zero blockers > weighted score > min axis score).
 * 4. Epistemic Claim & Assumption Ledger (verified / inferred / assumption) + attack queues.
 * 5. Pairwise tournament ranking (Copeland scoring) for `explore_prune` mode.
 *
 * Zero external runtime dependencies — pure Node.js ESM (>=20).
 */

import { slugify } from "./types.mjs";

export const ISSUE_SEVERITIES = ["blocker", "major", "minor"];
export const ISSUE_STATUSES = ["open", "fixed", "regressed"];
export const CLAIM_BASES = ["verified", "inferred", "assumption"];
export const CLAIM_RISKS = ["high", "medium", "low"];
export const CLAIM_VERDICTS = ["pending", "holds", "weakened", "falsified"];

export const DEFAULT_CRITIC_RUBRIC = [
  { id: "accuracy", label: "Độ chính xác", weight: 0.35, min: 7.5 },
  { id: "completeness", label: "Độ đầy đủ", weight: 0.25, min: 7.0 },
  { id: "edge_cases", label: "Trường hợp biên & rủi ro", weight: 0.2, min: 6.5 },
  { id: "clarity", label: "Rõ ràng & khả thi", weight: 0.2, min: 7.0 },
];

function clampScore(v, fallback = null) {
  if (v === undefined || v === null || v === "") return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(10, Math.round(n * 10) / 10));
}

function cleanStr(v, maxLen = 280) {
  return String(v ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

/**
 * Normalize a team's rubric definition so weights always sum cleanly to 1.0.
 * Returns null if rawRubric is empty/not provided.
 * @param {any} rawRubric
 */
export function normalizeRubric(rawRubric) {
  if (!Array.isArray(rawRubric) || rawRubric.length === 0) return null;
  const dims = [];
  const seen = new Set();

  for (let i = 0; i < rawRubric.length && dims.length < 8; i += 1) {
    const item = rawRubric[i];
    if (!item || typeof item !== "object") continue;
    const rawId = item.id || item.name || item.label || `dim-${i + 1}`;
    const id = slugify(rawId, `dim-${i + 1}`);
    if (seen.has(id)) continue;
    seen.add(id);

    const label = cleanStr(item.label || item.name || id, 64) || id;
    const rawWeight = Number(item.weight);
    const weight = Number.isFinite(rawWeight) && rawWeight > 0 ? rawWeight : 1;
    const min = clampScore(item.min, 6.5);
    dims.push({ id, label, weight, min });
  }

  if (!dims.length) return null;
  const totalWeight = dims.reduce((acc, d) => acc + d.weight, 0) || 1;
  return dims.map((d) => ({
    ...d,
    weight: Math.round((d.weight / totalWeight) * 1000) / 1000,
  }));
}

/**
 * Validate that a Producer explicitly addressed every open blocker issue from the ledger.
 * Only enforces when open blocker issues exist in the ledger (backward compatible).
 */
export function validateProducerResolution({ issueLedger = [], resolvedIssues = [] }) {
  const openBlockers = issueLedger.filter(
    (iss) => iss.status !== "fixed" && iss.severity === "blocker"
  );
  if (!openBlockers.length) {
    return { valid: true, missingBlockers: [], normalizedResolutions: normalizeResolutions(resolvedIssues) };
  }

  const normalized = normalizeResolutions(resolvedIssues);
  const addressedSet = new Set(normalized.map((r) => r.id.toUpperCase()));
  const missingBlockers = openBlockers.filter((iss) => !addressedSet.has(iss.id.toUpperCase()));

  if (missingBlockers.length) {
    const missingList = missingBlockers.map((b) => `${b.id} (${b.problem})`).join("; ");
    return {
      valid: false,
      missingBlockers,
      normalizedResolutions: normalized,
      error: `Bắt buộc giải trình các lỗi blocker đang mở trong \`resolved_issues\` trước khi nộp bản mới: ${missingList}`,
    };
  }

  return { valid: true, missingBlockers: [], normalizedResolutions: normalized };
}

function normalizeResolutions(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const id = cleanStr(item.id, 24).toUpperCase();
    const resolution = cleanStr(item.resolution || item.how || item.note || "", 260);
    if (id && resolution) out.push({ id, resolution });
  }
  return out;
}

/**
 * Record producer resolutions onto existing ledger entries (keeps status open until Critic verifies).
 */
export function attachProducerResolutions(issueLedger, resolvedIssues, round) {
  const normalized = normalizeResolutions(resolvedIssues);
  const byId = new Map(normalized.map((r) => [r.id.toUpperCase(), r.resolution]));
  for (const iss of issueLedger) {
    const res = byId.get(iss.id.toUpperCase());
    if (res) {
      iss.producer_resolution = res;
      iss.producer_round = round;
    }
  }
  return normalized;
}

/**
 * Record audit / red-team issues from non-loop turns (e.g. deep graph audit wave)
 * directly into `issueLedger` so downstream synthesizers/refiners must address them.
 */
export function recordIssues(issueLedger, rawIssues, { round = 1, authorId = null } = {}) {
  if (!Array.isArray(rawIssues) || !rawIssues.length) return [];
  const added = [];
  let nextNum = issueLedger.length + 1;
  for (const rawIss of rawIssues.slice(0, 12)) {
    if (!rawIss || typeof rawIss !== "object") continue;
    const problem = cleanStr(rawIss.problem || rawIss.description || rawIss.message || "", 260);
    if (!problem) continue;
    const rawSev = String(rawIss.severity || "major").toLowerCase();
    const severity = ISSUE_SEVERITIES.includes(rawSev) ? rawSev : "major";
    let id = cleanStr(rawIss.id, 16).toUpperCase() || `ISS-${nextNum++}`;
    if (issueLedger.some((x) => x.id.toUpperCase() === id.toUpperCase())) {
      id = `ISS-${nextNum++}`;
    }
    const entry = {
      id,
      severity,
      location: cleanStr(rawIss.location || rawIss.quote_or_location || "", 120),
      problem,
      fix_hint: cleanStr(rawIss.fix_hint || rawIss.suggestion || "", 220),
      status: "open",
      raised_round: round,
      updated_round: round,
      ...(authorId ? { author_id: authorId } : {}),
    };
    issueLedger.push(entry);
    added.push(entry);
  }
  return added;
}

/**
 * Evaluate a Critic turn deterministically:
 * - Server-computes weighted rubric score when `rubric_scores` is supplied.
 * - Enforces anti-sycophancy checks (no <target score with 0 issues; no >=9.0 round 1 without checked_points).
 * - Updates existing issues and appends new issues into the closed-loop Issue Ledger.
 * - Checks per-dimension floor minimums and blocker veto.
 */
export function evaluateCritique({
  rubric,
  rubricScores,
  rawScore,
  issues,
  issueUpdates,
  checkedPoints,
  targetScore = 8.5,
  round = 1,
  issueLedger = [],
}) {
  const activeRubric = normalizeRubric(rubric) || DEFAULT_CRITIC_RUBRIC;
  const hasRubricScores =
    rubricScores && typeof rubricScores === "object" && Object.keys(rubricScores).length > 0;

  let computedScore = null;
  const normalizedScores = {};
  const failedDimensions = [];
  let minDimScore = null;

  if (hasRubricScores) {
    let weightedSum = 0;
    let coveredWeight = 0;

    for (const dim of activeRubric) {
      const candidate =
        rubricScores[dim.id] ??
        rubricScores[dim.label] ??
        rubricScores[dim.id.replace(/-/g, "_")];
      const val = clampScore(candidate, null);
      if (val !== null) {
        normalizedScores[dim.id] = val;
        weightedSum += val * dim.weight;
        coveredWeight += dim.weight;
        if (minDimScore === null || val < minDimScore) minDimScore = val;
        if (val < dim.min) {
          failedDimensions.push({ id: dim.id, label: dim.label, score: val, min: dim.min });
        }
      }
    }

    // Also include any extra custom rubric keys if caller supplied custom axes
    if (coveredWeight === 0) {
      const vals = Object.entries(rubricScores)
        .map(([k, v]) => [slugify(k, k), clampScore(v, null)])
        .filter(([, v]) => v !== null);
      if (vals.length) {
        for (const [k, v] of vals) {
          normalizedScores[k] = v;
          if (minDimScore === null || v < minDimScore) minDimScore = v;
        }
        computedScore =
          Math.round((vals.reduce((acc, [, v]) => acc + v, 0) / vals.length) * 10) / 10;
      }
    } else {
      computedScore = Math.round((weightedSum / coveredWeight) * 10) / 10;
    }
  }

  if (computedScore === null) {
    computedScore = clampScore(rawScore, 7.0);
    minDimScore = computedScore;
  }

  const cleanChecked = Array.isArray(checkedPoints)
    ? checkedPoints.map((c) => cleanStr(c, 180)).filter(Boolean)
    : [];

  // Apply issue updates on existing ledger (using a copy first so validation errors leave ledger clean)
  const nextLedger = issueLedger.map((i) => ({ ...i }));
  if (Array.isArray(issueUpdates)) {
    for (const upd of issueUpdates) {
      if (!upd || typeof upd !== "object") continue;
      const targetId = cleanStr(upd.id, 24).toUpperCase();
      const status = ISSUE_STATUSES.includes(String(upd.status || "").toLowerCase())
        ? String(upd.status).toLowerCase()
        : null;
      if (!targetId || !status) continue;
      const entry = nextLedger.find((i) => i.id.toUpperCase() === targetId);
      if (entry) {
        entry.status = status;
        entry.updated_round = round;
        if (upd.note) entry.critic_note = cleanStr(upd.note, 220);
      }
    }
  }

  // Append newly reported issues
  let nextNum = nextLedger.length + 1;
  const newIssues = [];
  if (Array.isArray(issues)) {
    for (const rawIss of issues.slice(0, 12)) {
      if (!rawIss || typeof rawIss !== "object") continue;
      const problem = cleanStr(rawIss.problem || rawIss.description || rawIss.message || "", 260);
      if (!problem) continue;
      const rawSev = String(rawIss.severity || "major").toLowerCase();
      const severity = ISSUE_SEVERITIES.includes(rawSev) ? rawSev : "major";
      const entry = {
        id: cleanStr(rawIss.id, 16).toUpperCase() || `ISS-${nextNum++}`,
        severity,
        location: cleanStr(rawIss.location || rawIss.quote_or_location || "", 120),
        problem,
        fix_hint: cleanStr(rawIss.fix_hint || rawIss.suggestion || "", 220),
        status: "open",
        raised_round: round,
        updated_round: round,
      };
      // Avoid duplicate IDs
      if (nextLedger.some((x) => x.id.toUpperCase() === entry.id.toUpperCase())) {
        entry.id = `ISS-${nextNum++}`;
      }
      nextLedger.push(entry);
      newIssues.push(entry);
    }
  }

  const openIssues = nextLedger.filter((i) => i.status !== "fixed");
  const openBlockers = openIssues.filter((i) => i.severity === "blocker");
  const openMajors = openIssues.filter((i) => i.severity === "major");

  // Anti-sycophancy validation (only active when caller uses structured rubric_scores)
  if (hasRubricScores) {
    if (computedScore < targetScore && openIssues.length === 0) {
      return {
        valid: false,
        error: `Điểm chấm ${computedScore}/10 thấp hơn ngưỡng ${targetScore}/10 nhưng chưa liệt kê lỗi cụ thể trong \`issues\`. Hãy chỉ ra ít nhất 1 lỗi cụ thể để Tác giả sửa.`,
      };
    }
    if (round === 1 && computedScore >= 9.0 && cleanChecked.length < 2) {
      return {
        valid: false,
        error: `Chấm >= 9.0/10 ngay ở vòng 1 yêu cầu truyền ít nhất 2 mục đã kiểm tra thực tế trong \`checked_points\` để tránh tự chấm nương tay.`,
      };
    }
  }

  const blockerVeto = openBlockers.length > 0;
  const floorFailed = failedDimensions.length > 0;
  const passed = computedScore >= targetScore && !blockerVeto && !floorFailed;

  let failReason = null;
  if (!passed) {
    const reasons = [];
    if (blockerVeto) reasons.push(`còn ${openBlockers.length} lỗi blocker`);
    if (floorFailed) {
      reasons.push(
        `điểm liệt: ${failedDimensions.map((d) => `${d.id}=${d.score}<${d.min}`).join(", ")}`
      );
    }
    if (computedScore < targetScore) reasons.push(`điểm ${computedScore}<${targetScore}`);
    failReason = reasons.join(" · ");
  }

  return {
    valid: true,
    used_rubric: hasRubricScores,
    computed_score: computedScore,
    rubric_scores: normalizedScores,
    min_dim_score: minDimScore ?? computedScore,
    failed_dimensions: failedDimensions,
    blocker_veto: blockerVeto,
    open_blockers: openBlockers.length,
    open_majors: openMajors.length,
    open_issues: openIssues,
    new_issues: newIssues,
    checked_points: cleanChecked,
    next_ledger: nextLedger,
    passed,
    fail_reason: failReason,
    quality_tuple: [blockerVeto ? 0 : 1, computedScore, minDimScore ?? computedScore],
  };
}

/**
 * Anti-regression comparison: returns true if `candidate` tuple beats or ties `best`.
 * Tuple order: [zeroBlockers (1|0), computedScore, minDimensionScore].
 */
export function isBetterQualityTuple(candidate, best) {
  if (!Array.isArray(best) || best.length < 3) return true;
  if (candidate[0] !== best[0]) return candidate[0] > best[0];
  if (candidate[1] !== best[1]) return candidate[1] > best[1];
  return candidate[2] >= best[2];
}

// ============================================================================
// Epistemic Claim & Assumption Ledger
// ============================================================================

/**
 * Record claims submitted by an agent into `claimLedger` (mutates & returns added entries).
 */
export function recordClaims(claimLedger, rawClaims, { agentId, agentName, round = 1 } = {}) {
  if (!Array.isArray(rawClaims) || !rawClaims.length) return [];
  const added = [];
  let nextNum = claimLedger.length + 1;

  for (const raw of rawClaims.slice(0, 10)) {
    if (!raw || typeof raw !== "object") continue;
    const statement = cleanStr(raw.statement || raw.claim || "", 260);
    if (!statement) continue;
    const rawBasis = String(raw.basis || "inferred").toLowerCase();
    const basis = CLAIM_BASES.includes(rawBasis) ? rawBasis : "inferred";
    const rawRisk = String(raw.risk_if_false || (basis === "assumption" ? "medium" : "low")).toLowerCase();
    const risk_if_false = CLAIM_RISKS.includes(rawRisk) ? rawRisk : "medium";

    let id = cleanStr(raw.id, 16).toUpperCase() || `C${nextNum++}`;
    if (claimLedger.some((c) => c.id.toUpperCase() === id.toUpperCase())) {
      id = `C${nextNum++}`;
    }

    const entry = {
      id,
      statement,
      basis,
      source: cleanStr(raw.source || "", 160),
      quote: cleanStr(raw.quote || "", 220),
      file_path: cleanStr(raw.file_path || "", 200),
      risk_if_false,
      author_id: agentId || null,
      author_name: agentName || null,
      round,
      verdict: "pending",
      counter_example: "",
      reviewed_by: null,
    };
    claimLedger.push(entry);
    added.push(entry);
  }
  return added;
}

/**
 * Apply Critic/Skeptic verdicts onto existing claims in `claimLedger`.
 */
export function applyClaimVerdicts(claimLedger, rawVerdicts, { reviewerId, round = 1 } = {}) {
  if (!Array.isArray(rawVerdicts) || !rawVerdicts.length) return [];
  const updated = [];
  for (const raw of rawVerdicts) {
    if (!raw || typeof raw !== "object") continue;
    const id = cleanStr(raw.id, 16).toUpperCase();
    const rawVerdict = String(raw.verdict || "").toLowerCase();
    if (!id || !CLAIM_VERDICTS.includes(rawVerdict)) continue;
    const target = claimLedger.find((c) => c.id.toUpperCase() === id);
    if (!target) continue;
    target.verdict = rawVerdict;
    target.counter_example = cleanStr(raw.counter_example || raw.reason || "", 260);
    target.reviewed_by = reviewerId || null;
    target.reviewed_round = round;
    updated.push(target);
  }
  return updated;
}

/**
 * Build a prioritized Attack Queue of claims for Critic / Skeptic / Rebuttal agents.
 */
export function buildClaimAttackQueue(claimLedger = [], { excludeAuthorId = null } = {}) {
  const candidates = claimLedger.filter((c) => {
    if (excludeAuthorId && c.author_id === excludeAuthorId) return false;
    return c.basis !== "verified" || c.risk_if_false === "high" || c.verdict === "weakened";
  });

  const priority = (c) => {
    let p = 0;
    if (c.basis === "assumption") p += 4;
    if (c.risk_if_false === "high") p += 4;
    else if (c.risk_if_false === "medium") p += 2;
    if (c.verdict === "pending") p += 2;
    return p;
  };

  return candidates.sort((a, b) => priority(b) - priority(a)).slice(0, 8);
}

/**
 * Build an epistemic summary for the final Synthesizer / Crossover agent.
 */
export function buildSynthesisEpistemicSummary(claimLedger = []) {
  return {
    total: claimLedger.length,
    verified_count: claimLedger.filter((c) => c.basis === "verified").length,
    falsified: claimLedger.filter((c) => c.verdict === "falsified"),
    weakened: claimLedger.filter((c) => c.verdict === "weakened"),
    unresolved_high_risk: claimLedger.filter(
      (c) =>
        c.basis === "assumption" &&
        c.risk_if_false === "high" &&
        c.verdict !== "holds" &&
        c.verdict !== "falsified"
    ),
  };
}

// ============================================================================
// Pairwise Tournament Ranking (for `explore_prune` mode)
// ============================================================================

/**
 * Compute deterministic Copeland tournament standings from pairwise comparisons.
 *
 * @param {string[]} optionIds
 * @param {Array<{ option_a: string, option_b: string, winner: string, reason?: string, scenario?: string }>} comparisons
 */
export function evaluatePairwiseRankings(optionIds, comparisons = []) {
  const ids = [...new Set((optionIds || []).map((id) => String(id).trim()).filter(Boolean))];
  const stats = new Map(
    ids.map((id) => [id, { id, wins: 0, losses: 0, ties: 0, score: 0 }])
  );

  const normalized = [];
  const beats = new Map(ids.map((id) => [id, new Set()]));

  for (const raw of Array.isArray(comparisons) ? comparisons : []) {
    if (!raw || typeof raw !== "object") continue;
    const a = String(raw.option_a || raw.a || "").trim();
    const b = String(raw.option_b || raw.b || "").trim();
    const w = String(raw.winner || "").trim();
    if (!stats.has(a) || !stats.has(b) || a === b) continue;

    let resolvedWinner = "tie";
    if (w === a || w.toLowerCase() === "a") resolvedWinner = a;
    else if (w === b || w.toLowerCase() === "b") resolvedWinner = b;

    if (resolvedWinner === a) {
      stats.get(a).wins += 1;
      stats.get(a).score += 1;
      stats.get(b).losses += 1;
      stats.get(b).score -= 1;
      beats.get(a).add(b);
    } else if (resolvedWinner === b) {
      stats.get(b).wins += 1;
      stats.get(b).score += 1;
      stats.get(a).losses += 1;
      stats.get(a).score -= 1;
      beats.get(b).add(a);
    } else {
      stats.get(a).ties += 1;
      stats.get(b).ties += 1;
    }

    normalized.push({
      option_a: a,
      option_b: b,
      winner: resolvedWinner,
      scenario: cleanStr(raw.scenario || "", 120),
      reason: cleanStr(raw.reason || "", 240),
    });
  }

  // Detect 3-way intransitive cycle (A > B > C > A)
  let hasCycle = false;
  for (const a of ids) {
    for (const b of beats.get(a)) {
      for (const c of beats.get(b)) {
        if (beats.get(c).has(a)) hasCycle = true;
      }
    }
  }

  const standings = Array.from(stats.values()).sort(
    (x, y) => y.score - x.score || y.wins - x.wins || x.losses - y.losses
  );

  return {
    comparisons: normalized,
    standings,
    winner_id: standings[0]?.id || null,
    runner_up_id: standings[1]?.id || null,
    has_cycle: hasCycle,
  };
}
