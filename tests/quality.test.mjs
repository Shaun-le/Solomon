import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { StageEngine } from "../src/engine.mjs";
import { MemoryGraph } from "../src/memory.mjs";
import { createProtocolHandler } from "../src/protocol.mjs";
import { evaluatePairwiseRankings } from "../src/quality.mjs";
import { SolomonStore } from "../src/store.mjs";
import { evaluateArithmeticExpression, runVerifiers } from "../src/verifier.mjs";

function makeHarness() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "solomon-quality-"));
  const store = new SolomonStore({ dataDir: dir });
  const engine = new StageEngine(store);
  const proto = createProtocolHandler({ store, engine });
  return { dir, store, engine, proto };
}

const TEST_TRIO = [
  { id: "analyst", name: "Phân tích", role: "Analyst", prompt: "Phân tích bài toán." },
  { id: "critic", name: "Phản biện", role: "Critic", prompt: "Phản biện lỗ hổng và giả định." },
  { id: "synthesizer", name: "Tổng hợp", role: "Synthesizer", prompt: "Tổng hợp phương án cuối." },
];

const TEST_CRITIC_LOOP = {
  mode: "critic_loop",
  loop: { max_rounds: 3, target_score: 8.5 },
  rubric: [
    { id: "accuracy", label: "Độ chính xác", weight: 0.35, min: 7.5 },
    { id: "completeness", label: "Độ đầy đủ", weight: 0.25, min: 7.0 },
    { id: "edge_cases", label: "Trường hợp biên", weight: 0.2, min: 6.5 },
    { id: "clarity", label: "Rõ ràng", weight: 0.2, min: 7.0 },
  ],
  custom_agents: [
    { id: "writer", name: "Tác giả", role: "Writer", prompt: "Viết và sửa bản thảo." },
    { id: "judge", name: "Giám khảo", role: "Judge", is_critic: true, prompt: "Chấm điểm theo rubric." },
  ],
};

const TEST_CODE_SQUAD = [
  { id: "architect", name: "Kiến trúc sư", role: "Architect", approval_after: true, prompt: "Thiết kế kiến trúc." },
  { id: "builder", name: "Lập trình viên", role: "Builder", verify_after: ["code_syntax"], prompt: "Triển khai code." },
  { id: "reviewer", name: "QA & Bảo mật", role: "Reviewer", prompt: "Soi lỗi và bảo mật." },
];

const TEST_EXPLORE_PRUNE = [
  { id: "minimalist", name: "Tối giản", role: "Zero-Bloat Explorer", prompt: "Đề xuất phương án tối giản." },
  { id: "architect-ideal", name: "Bền vững", role: "Scalable Designer", prompt: "Đề xuất phương án mở rộng." },
  { id: "contrarian", name: "Đảo ngược", role: "First-Principles Explorer", prompt: "Lật ngược giả định đề bài." },
  { id: "judge", name: "Trọng tài", role: "Pairwise Evaluator", is_judge: true, prompt: "So sánh đấu cặp từng đôi." },
  { id: "synthesizer", name: "Lai ghép", role: "Crossover Synthesizer", is_synthesizer: true, prompt: "Lai ghép phương án dẫn đầu và á quân." },
];

// ============================================================================
// P1: Context Isolation (DAG Graph, Blind Debate, Critic Loop Window)
// ============================================================================

test("P1: graph mode isolates parallel sibling branches and routes ONLY direct DAG parents", () => {
  const { dir, engine } = makeHarness();
  try {
    const start = engine.startRun({
      goal: "Kiểm toán kiến trúc đa chiều",
      mode: "graph",
      custom_agents: [
        { id: "legal", name: "Luật sư", role: "Legal", prompt: "Soi điều khoản pháp lý" },
        { id: "finance", name: "CFO", role: "Finance", prompt: "Soi dòng tiền" },
        { id: "side", name: "Nhánh phụ", role: "Side", prompt: "Ghi chú riêng" },
        { id: "chair", name: "Chủ toạ", role: "Chair", prompt: "Tổng hợp pháp lý và tài chính" },
      ],
      graph: {
        edges: [
          { from: "__input__", to: "legal" },
          { from: "__input__", to: "finance" },
          { from: "__input__", to: "side" },
          { from: "legal", to: "chair" },
          { from: "finance", to: "chair" },
          { from: "chair", to: "__output__" },
        ],
      },
    });
    const runId = start.run.run_id;

    // Complete legal first; finance (sibling in Wave 0) MUST NOT see legal's output
    const afterLegal = engine.completeStep({
      run_id: runId,
      agent_id: "legal",
      speech: "Xong pháp lý",
      output: "Rủi ro điều khoản bồi thường vô hạn.",
    });
    assert.equal(afterLegal.brief.agent_id, "finance");
    assert.deepEqual(afterLegal.brief.prior_handoffs, []);

    const afterFinance = engine.completeStep({
      run_id: runId,
      agent_id: "finance",
      speech: "Xong tài chính",
      output: "Biên lợi nhuận âm nếu trễ 2 tháng.",
    });
    assert.equal(afterFinance.brief.agent_id, "side");
    assert.deepEqual(afterFinance.brief.prior_handoffs, []);

    // Complete unrelated side branch -> chair ONLY receives legal & finance (NOT side!)
    const afterSide = engine.completeStep({
      run_id: runId,
      agent_id: "side",
      speech: "Xong nhánh phụ",
      output: "Ghi chú không liên quan.",
    });
    assert.equal(afterSide.brief.agent_id, "chair");
    const parentIds = afterSide.brief.prior_handoffs.map((h) => h.agent_id).sort();
    assert.deepEqual(parentIds, ["finance", "legal"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("P1: debate mode enforces Blind Opening in round 1 and cross-panelist rebuttal in round 2", () => {
  const { dir, engine } = makeHarness();
  try {
    const start = engine.startRun({
      goal: "Có nên viết lại backend sang Rust?",
      mode: "debate",
      custom_agents: [
        { id: "pro", name: "Ủng hộ", role: "Pro", prompt: "Bảo vệ phương án Rust" },
        { id: "con", name: "Phản đối", role: "Con", prompt: "Phản đối viết lại" },
        { id: "chair", name: "Chủ toạ", role: "Chair", is_synthesizer: true, prompt: "Chốt quyết định" },
      ],
    });
    // Manually test 2-round debate via saved team
    const { store } = { store: engine.store };
    const team = store.saveTeam({
      id: "debate-2r",
      name: "Tranh biện 2 vòng",
      mode: "debate",
      debate_rounds: 2,
      agents: [
        { id: "pro", name: "Ủng hộ", role: "Pro", prompt: "Bảo vệ phương án Rust" },
        { id: "con", name: "Phản đối", role: "Con", prompt: "Phản đối viết lại" },
        { id: "chair", name: "Chủ toạ", role: "Chair", is_synthesizer: true, prompt: "Chốt" },
      ],
    });
    assert.equal(start.run.status, "running");

    const d0 = engine.startRun({ goal: "Rust vs Node", team_id: team.id });
    assert.equal(d0.brief.phase, "opening");
    assert.deepEqual(d0.brief.prior_handoffs, []);

    // Pro completes opening -> Con MUST still get empty prior_handoffs (Blind Opening)
    const d1 = engine.completeStep({
      run_id: d0.run.run_id,
      agent_id: "pro",
      speech: "Lập luận mở đầu",
      output: "Rust giảm 60% chi phí CPU.",
    });
    assert.equal(d1.brief.agent_id, "con");
    assert.equal(d1.brief.phase, "opening");
    assert.deepEqual(d1.brief.prior_handoffs, []);

    // Con completes opening -> Round 2 Rebuttal: Pro ONLY receives Con's opening (not Pro's own)
    const d2 = engine.completeStep({
      run_id: d0.run.run_id,
      agent_id: "con",
      speech: "Phản biện mở đầu",
      output: "Chi phí đào tạo đội ngũ quá cao.",
    });
    assert.equal(d2.brief.agent_id, "pro");
    assert.equal(d2.brief.phase, "rebuttal");
    assert.deepEqual(
      d2.brief.prior_handoffs.map((h) => h.agent_id),
      ["con"]
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ============================================================================
// P1 + P3: Memory v2 (Scope Isolation, IDF, Anti-Pattern Quality Rules)
// ============================================================================

test("P1/P3: MemoryGraph isolates project scopes, uses IDF ranking, and promotes recurring critic issues to Quality Rules", async () => {
  const { dir, store, engine, proto } = makeHarness();
  try {
    const mem = new MemoryGraph({ dataDir: dir });

    // Record scoped facts for two different projects
    mem.recordFacts(
      [
        { subject: "AlphaPay", subject_type: "project", relation: "uses", object: "PostgreSQL", scope: "alphapay" },
        { subject: "BetaShop", subject_type: "project", relation: "uses", object: "SQLite", scope: "betashop" },
        { subject: "user", subject_type: "preference", relation: "prefers", object: "Trả lời súc tích" },
      ],
      { runId: "r-scope" }
    );

    const alphaCtx = mem.queryContext("Thiết kế database cho dịch vụ", { scope: "alphapay" });
    assert.doesNotMatch(alphaCtx.text, /SQLite/);
    assert.match(alphaCtx.text, /Trả lời súc tích/);

    // Recurring quality flaw: 1st mention tracks only; 2nd mention promotes to active quality_rule
    const q1 = mem.recordQualityIssue(
      { problem: "Thiếu xử lý lỗi timeout khi gọi API ngoài", severity: "major" },
      { scope: "alphapay" }
    );
    assert.equal(q1.promoted, false);

    const q2 = mem.recordQualityIssue(
      { problem: "Thiếu xử lý lỗi timeout khi gọi API ngoài", severity: "major" },
      { scope: "alphapay" }
    );
    assert.equal(q2.promoted, true);

    const rulesAlpha = mem.queryQualityRules("API timeout", { scope: "alphapay" });
    assert.match(rulesAlpha.text, /timeout/);

    // Scoped rule must NOT leak into betashop
    const rulesBeta = mem.queryQualityRules("API timeout", { scope: "betashop" });
    assert.doesNotMatch(rulesBeta.text, /timeout/);

    // Verify quality rules inject ONLY on critic/reviewer turns and NEVER in Stage UI payload
    store.memory.recordQualityIssue(
      { problem: "Hay bỏ sót kiểm tra đầu vào rỗng", severity: "blocker" },
      { scope: "global", forcePromote: true }
    );
    const runStart = engine.startRun({ goal: "Viết hàm xử lý đơn hàng", custom_agents: TEST_TRIO });
    // Analyst (step 1) is NOT a critic -> no quality checklist
    assert.doesNotMatch(runStart.brief.instructions, /CHECKLIST PHÒNG LỖI LẶP LẠI/);

    const afterAnalyst = engine.completeStep({
      run_id: runStart.run.run_id,
      agent_id: "analyst",
      speech: "Đã phân tích",
      output: "Phân tích đơn hàng xong.",
    });
    // Critic (step 2) DOES receive the silent quality rules checklist
    assert.equal(afterAnalyst.brief.agent_id, "critic");
    assert.match(afterAnalyst.brief.instructions, /CHECKLIST PHÒNG LỖI LẶP LẠI/);
    assert.match(afterAnalyst.brief.instructions, /đầu vào rỗng/);

    // UI payload stays 100% clean
    const payload = engine.getAppPayload({ runId: runStart.run.run_id });
    assert.equal("memory_context" in payload.run, false);
    assert.equal("quality_rules_context" in payload.run, false);

    // Explicit `inspect_memory` tool returns stored facts & quality rules
    const insp = await proto.handleMessage({
      jsonrpc: "2.0",
      id: 42,
      method: "tools/call",
      params: { name: "inspect_memory", arguments: {} },
    });
    assert.equal(insp.result.isError, undefined);
    assert.ok(insp.result.structuredContent.quality_rules.length >= 1);

    // Conservative fallback ignores chatter without decision/constraint signal
    const chatterRes = mem.ingestCompletedRunFallback({
      run_id: "r-chatter",
      status: "completed",
      goal: "Hôm nay thời tiết ngoài trời ở Sài Gòn có đẹp không nhỉ?",
      final_output: "Xin chào bạn nhé, hôm nay trời khá mát mẻ và dễ chịu vào buổi sáng, hy vọng bạn có một ngày thật nhiều năng lượng.",
      team: { id: "my-trio", name: "My Trio" },
    });
    assert.equal(chatterRes.added, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ============================================================================
// P2: Strict Rubric, Anti-Sycophancy, Blocker Veto, Issue Ledger, Anti-Regression
// ============================================================================

test("P2: critic_loop enforces server-computed rubric, anti-sycophancy, blocker veto, issue resolution, and anti-regression", () => {
  const { dir, engine } = makeHarness();
  try {
    const start = engine.startRun({ goal: "Viết RFC thiết kế rate limiter", ...TEST_CRITIC_LOOP });
    const runId = start.run.run_id;

    // Round 1 Draft
    engine.completeStep({
      run_id: runId,
      agent_id: "writer",
      speech: "Xong bản nháp 1",
      output: "Draft V1: Token bucket cơ bản.",
    });

    // Anti-sycophancy #1: scoring >= 9.0 on round 1 without checked_points MUST fail
    assert.throws(
      () =>
        engine.completeStep({
          run_id: runId,
          agent_id: "judge",
          speech: "Tuyệt vời",
          output: "Rất tốt",
          rubric_scores: { accuracy: 9.5, completeness: 9.2, edge_cases: 9.0, clarity: 9.5 },
        }),
      /checked_points/
    );

    // Anti-sycophancy #2: scoring < 8.5 with 0 issues MUST fail
    assert.throws(
      () =>
        engine.completeStep({
          run_id: runId,
          agent_id: "judge",
          speech: "Chưa đạt",
          output: "Hơi chung chung",
          rubric_scores: { accuracy: 7.5, completeness: 7.5, edge_cases: 7.0, clarity: 8.0 },
        }),
      /issues/
    );

    // Blocker veto: even with high weighted average (~8.9), an open blocker forces another round!
    const r1Critique = engine.completeStep({
      run_id: runId,
      agent_id: "judge",
      speech: "Còn lỗi blocker",
      output: "Điểm trung bình cao nhưng thiếu xử lý race condition phân tán.",
      rubric_scores: { accuracy: 9.0, completeness: 9.0, edge_cases: 8.5, clarity: 9.0 },
      checked_points: ["Kiểm tra công thức token refill", "Kiểm tra hành vi burst"],
      issues: [
        {
          severity: "blocker",
          location: "Mục concurrency",
          problem: "Không dùng atomic Lua/transaction gây race condition",
          fix_hint: "Dùng atomic script hoặc CAS",
        },
      ],
    });
    assert.equal(r1Critique.run.status, "running");
    assert.equal(r1Critique.brief.agent_id, "writer");
    assert.equal(r1Critique.brief.round, 2);
    assert.match(r1Critique.brief.instructions, /ISS-1/);

    // Closed-loop Issue Ledger: Producer on round 2 MUST address open blocker ISS-1 in resolved_issues
    assert.throws(
      () =>
        engine.completeStep({
          run_id: runId,
          agent_id: "writer",
          speech: "Xong bản nháp 2",
          output: "Draft V2 chưa giải trình blocker",
        }),
      /resolved_issues/
    );

    // Producer properly resolves ISS-1
    const r2Draft = engine.completeStep({
      run_id: runId,
      agent_id: "writer",
      speech: "Đã vá race condition",
      output: "Draft V2 (Clean): Dùng atomic CAS + giới hạn burst.",
      resolved_issues: [{ id: "ISS-1", resolution: "Bổ sung cơ chế atomic CAS để loại bỏ race condition." }],
    });
    assert.equal(r2Draft.brief.agent_id, "judge");
    assert.match(r2Draft.brief.instructions, /Tác giả giải trình/);

    // Critic verifies ISS-1 fixed, but introduces floor failure on edge_cases (6.0 < 6.5) -> still loops to round 3!
    // Meanwhile Draft V2 has 0 blockers so anti-regression ranks V2 ahead of V1 (even though V1 had higher avg 8.9!)
    const r2Critique = engine.completeStep({
      run_id: runId,
      agent_id: "judge",
      speech: "Hết blocker nhưng điểm biên thấp",
      output: "Đã sửa race condition nhưng thiếu ca clock skew.",
      rubric_scores: { accuracy: 9.0, completeness: 9.0, edge_cases: 6.0, clarity: 9.0 },
      issue_updates: [{ id: "ISS-1", status: "fixed" }],
      issues: [{ severity: "minor", problem: "Chưa nêu clock skew" }],
    });
    assert.equal(r2Critique.run.status, "running");
    assert.equal(r2Critique.brief.round, 3);
    assert.equal(r2Critique.run.loop.best_round, 2); // 0 blockers beats round 1's 1 blocker!
    // P1: Round 3 producer receives ONLY round 2 handoffs (drops stale round 1)
    assert.ok(r2Critique.brief.prior_handoffs.length >= 2);
    assert.ok(r2Critique.brief.prior_handoffs.every((h) => h.round === 2));

    // Round 3: passes everything cleanly!
    engine.completeStep({
      run_id: runId,
      agent_id: "writer",
      speech: "Đã bổ sung clock skew",
      output: "Draft V3 (Final): Atomic CAS + monotonic clock xử lý clock skew.",
      resolved_issues: [{ id: "ISS-2", resolution: "Dùng monotonic clock." }],
    });
    const r3Done = engine.completeStep({
      run_id: runId,
      agent_id: "judge",
      speech: "Đạt chuẩn toàn diện",
      output: "Mọi trục đạt chuẩn, không còn lỗi.",
      rubric_scores: { accuracy: 9.0, completeness: 8.8, edge_cases: 8.5, clarity: 9.0 },
      issue_updates: [{ id: "ISS-2", status: "fixed" }],
    });
    assert.equal(r3Done.run.status, "completed");
    assert.equal(r3Done.run.loop.stop_reason, "target_reached");
    assert.equal(r3Done.run.loop.best_round, 3);
    assert.equal(r3Done.run.final_output, "Draft V3 (Final): Atomic CAS + monotonic clock xử lý clock skew.");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ============================================================================
// P2: Epistemic Claim & Assumption Ledger
// ============================================================================

test("P2: Claim Ledger routes high-risk assumptions to Critic attack queue and falsified verdicts to Synthesizer", () => {
  const { dir, engine } = makeHarness();
  try {
    const start = engine.startRun({ goal: "Ước lượng chi phí hạ tầng AI", custom_agents: TEST_TRIO });
    const runId = start.run.run_id;

    const afterAnalyst = engine.completeStep({
      run_id: runId,
      agent_id: "analyst",
      speech: "Đã phân tích",
      output: "Đề xuất chạy 1 server nhỏ là đủ cho 100k user đồng thời.",
      claims: [
        {
          id: "C1",
          statement: "1 máy chủ 4 vCPU chịu được 100k user đồng thời",
          basis: "assumption",
          risk_if_false: "high",
        },
        {
          id: "C2",
          statement: "Đề bài yêu cầu tối ưu chi phí vận hành",
          basis: "verified",
          source: "user goal",
          risk_if_false: "low",
        },
      ],
    });
    assert.equal(afterAnalyst.brief.agent_id, "critic");
    assert.match(afterAnalyst.brief.instructions, /HÀNG ĐỢI TẤN CÔNG GIẢ ĐỊNH/);
    assert.match(afterAnalyst.brief.instructions, /C1/);

    const afterCritic = engine.completeStep({
      run_id: runId,
      agent_id: "critic",
      speech: "Đã bác bỏ C1",
      output: "100k kết nối đồng thời sẽ chạm giới hạn file descriptor và RAM.",
      claim_verdicts: [
        {
          id: "C1",
          verdict: "falsified",
          counter_example: "100k TLS sockets tiêu tốn ~3–6 GB RAM chỉ riêng buffer kernel.",
        },
      ],
    });
    assert.equal(afterCritic.brief.agent_id, "synthesizer");
    assert.match(afterCritic.brief.instructions, /KIỂM TOÁN NHẬN THỨC/);
    assert.match(afterCritic.brief.instructions, /bác bỏ/);
    assert.match(afterCritic.brief.instructions, /C1/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ============================================================================
// P3: Deterministic Verifiers (constraints, math_audit, code_syntax, grounding, command)
// ============================================================================

test("P3: Deterministic verifiers catch arithmetic, syntax, constraint, grounding, and opt-in command errors", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "solomon-ver-"));
  try {
    // 1. Safe recursive arithmetic parser
    assert.equal(evaluateArithmeticExpression("120 + 350 * 2"), 820);
    assert.equal(evaluateArithmeticExpression("(100 + 50) / 3"), 50);
    assert.equal(evaluateArithmeticExpression("process.exit(1)"), null);

    // 2. math_audit catches wrong inline & explicit calculation
    const mathFail = runVerifiers({
      verifiers: ["math_audit"],
      output: "Tổng chi phí là 120 + 350 = 500 USD.",
      calculations: [{ label: "margin", expression: "(500 - 400) / 500", claimed_result: 0.3 }],
    });
    assert.equal(mathFail.passed, false);
    assert.equal(mathFail.failures.length, 2);

    const mathPass = runVerifiers({
      verifiers: ["math_audit"],
      output: "Tổng chi phí là 120 + 350 = 470 USD.",
      calculations: [{ label: "margin", expression: "(500 - 400) / 500", claimed_result: 0.2 }],
    });
    assert.equal(mathPass.passed, true);

    // 3. constraints verifier
    const constFail = runVerifiers({
      verifiers: [
        {
          kind: "constraints",
          max_words: 10,
          required_sections: ["Kết luận"],
          forbidden_phrases: ["chắc chắn 100%"],
        },
      ],
      output: "Đây là câu trả lời chắc chắn 100% dài hơn rất nhiều so với giới hạn mười từ đã đặt ra.",
    });
    assert.equal(constFail.passed, false);
    assert.equal(constFail.failures.length, 3);

    // 4. code_syntax verifier catches broken JS, broken ESM, broken JSON, unbalanced HTML
    const synFail = runVerifiers({
      verifiers: ["code_syntax"],
      output: "```js\nfunction broken( { return 1; }\n```\n```json\n{\"a\": }\n```",
    });
    assert.equal(synFail.passed, false);
    assert.equal(synFail.failures.length, 2);

    const synPass = runVerifiers({
      verifiers: ["code_syntax"],
      output: "```mjs\nexport function add(a, b) { return a + b; }\n```\n```json\n{\"ok\": true}\n```",
    });
    assert.equal(synPass.passed, true);

    // 5. grounding verifier catches fabricated quote & missing file / path traversal
    fs.writeFileSync(path.join(dir, "real.txt"), "hello", "utf8");
    const groundFail = runVerifiers({
      verifiers: ["grounding"],
      context: "Báo cáo doanh thu quý 4 đạt 12 tỷ đồng.",
      cwd: dir,
      claims: [
        { id: "C1", basis: "verified", statement: "Doanh thu 99 tỷ", quote: "doanh thu quý 4 đạt 99 tỷ" },
        { id: "C2", basis: "verified", statement: "File ảo", file_path: "missing.js" },
        { id: "C3", basis: "verified", statement: "Traversal", file_path: "../../etc/passwd" },
      ],
    });
    assert.equal(groundFail.passed, false);
    assert.equal(groundFail.failures.length, 3);

    // 6. command verifier: skipped by default, blocks disallowed commands, runs allowlisted node --check
    const cmdSkipped = runVerifiers({
      verifiers: [{ kind: "command", argv: ["node", "--check", "x.js"] }],
      settings: { allow_command_verifiers: false },
      cwd: dir,
    });
    assert.equal(cmdSkipped.passed, true);
    assert.equal(cmdSkipped.results[0].skipped, true);

    const cmdBlocked = runVerifiers({
      verifiers: [{ kind: "command", argv: ["rm", "-rf", "/"] }],
      settings: { allow_command_verifiers: true },
      cwd: dir,
    });
    assert.equal(cmdBlocked.passed, false);

    fs.writeFileSync(path.join(dir, "ok.mjs"), "export const x = 1;\n", "utf8");
    const cmdOk = runVerifiers({
      verifiers: [{ kind: "command", argv: ["node", "--check", "ok.mjs"] }],
      settings: { allow_command_verifiers: true },
      cwd: dir,
    });
    assert.equal(cmdOk.passed, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("P3: StageEngine auto-retries agent when attached deterministic verifier fails (builder code_syntax)", () => {
  const { dir, engine } = makeHarness();
  try {
    const start = engine.startRun({ goal: "Viết hàm parse CSV", custom_agents: TEST_CODE_SQUAD });
    const runId = start.run.run_id;

    // Approve architect
    engine.completeStep({ run_id: runId, agent_id: "architect", speech: "Xong thiết kế", output: "Thiết kế gọn." });
    const afterApprove = engine.approveGate(runId, "approve");
    assert.equal(afterApprove.brief.agent_id, "builder");

    // Builder submits syntactically broken JS -> verifier bounces it right back to builder!
    const failed = engine.completeStep({
      run_id: runId,
      agent_id: "builder",
      speech: "Đã viết code",
      output: "Đây là mã:\n```js\nfunction parseCsv(s { return s.split(','); }\n```",
    });
    assert.ok(failed.verification_failed);
    assert.equal(failed.verification_failed.passed, false);
    assert.equal(failed.brief.agent_id, "builder"); // Stayed on builder!
    assert.match(failed.brief.instructions, /KIỂM CHỨNG TẤT ĐỊNH THẤT BẠI/);

    // Builder fixes syntax -> advances cleanly to reviewer!
    const fixed = engine.completeStep({
      run_id: runId,
      agent_id: "builder",
      speech: "Đã sửa cú pháp",
      output: "Đây là mã đã sửa:\n```js\nfunction parseCsv(s) { return s.split(','); }\n```",
    });
    assert.equal(fixed.verification_failed, undefined);
    assert.equal(fixed.brief.agent_id, "reviewer");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ============================================================================
// P3: explore_prune Mode & Pre-Flight Ambiguity Gate
// ============================================================================

test("P3: explore_prune runs blind parallel divergence, Copeland pairwise judge, and crossover synthesis", () => {
  const { dir, engine } = makeHarness();
  try {
    // Also unit-test cycle detection
    const cyclic = evaluatePairwiseRankings(["a", "b", "c"], [
      { option_a: "a", option_b: "b", winner: "a" },
      { option_a: "b", option_b: "c", winner: "b" },
      { option_a: "c", option_b: "a", winner: "c" },
    ]);
    assert.equal(cyclic.has_cycle, true);

    const start = engine.startRun({
      goal: "Thiết kế bộ nhớ đệm phân tán",
      mode: "explore_prune",
      custom_agents: TEST_EXPLORE_PRUNE,
    });
    const runId = start.run.run_id;

    // Wave 0: all 3 explorers run in parallel and are blind to each other
    assert.deepEqual(start.brief.parallel_agent_ids.sort(), ["architect-ideal", "contrarian", "minimalist"]);
    assert.deepEqual(start.brief.prior_handoffs, []);

    const s1 = engine.completeStep({
      run_id: runId,
      agent_id: "minimalist",
      speech: "Đề xuất in-memory LRU",
      core_mechanism: "Single-node LRU + stale-while-revalidate",
      output: "Phương án 1: LRU nội bộ.",
    });
    assert.deepEqual(s1.brief.prior_handoffs, []); // Sibling stays blind!

    const s2 = engine.completeStep({
      run_id: runId,
      agent_id: "architect-ideal",
      speech: "Đề xuất Redis cluster",
      core_mechanism: "Consistent-hash Redis Cluster",
      output: "Phương án 2: Redis Cluster.",
    });
    assert.deepEqual(s2.brief.prior_handoffs, []);

    const s3 = engine.completeStep({
      run_id: runId,
      agent_id: "contrarian",
      speech: "Đề xuất HTTP CDN cache",
      core_mechanism: "Edge Cache-Control + ETag",
      output: "Phương án 3: Đẩy hẳn cache ra CDN edge.",
    });

    // Wave 1: Pairwise Judge receives all 3 explorer outputs
    assert.equal(s3.brief.agent_id, "judge");
    assert.equal(s3.brief.phase, "pairwise_judge");
    assert.equal(s3.brief.prior_handoffs.length, 3);

    const s4 = engine.completeStep({
      run_id: runId,
      agent_id: "judge",
      speech: "Đã đấu cặp xong",
      output: "CDN edge thắng về độ trễ đọc; LRU thắng về độ đơn giản.",
      pairwise_comparisons: [
        { option_a: "contrarian", option_b: "minimalist", winner: "contrarian", scenario: "Traffic tăng 10x", reason: "CDN gánh tải tốt hơn" },
        { option_a: "contrarian", option_b: "architect-ideal", winner: "contrarian", scenario: "Chi phí vận hành", reason: "Không cần quản trị cluster" },
        { option_a: "minimalist", option_b: "architect-ideal", winner: "minimalist", scenario: "Đội ngũ 2 người", reason: "Ít nợ vận hành" },
      ],
    });

    // Wave 2: Crossover Synthesizer receives deterministic standings (winner=contrarian, runner_up=minimalist)
    assert.equal(s4.brief.agent_id, "synthesizer");
    assert.equal(s4.brief.phase, "crossover");
    assert.equal(s4.run.quality.pairwise.winner_id, "contrarian");
    assert.equal(s4.run.quality.pairwise.runner_up_id, "minimalist");
    assert.match(s4.brief.instructions, /`contrarian`/);
    assert.match(s4.brief.instructions, /`minimalist`/);

    const done = engine.completeStep({
      run_id: runId,
      agent_id: "synthesizer",
      speech: "Đã lai ghép tối ưu",
      output: "Giải pháp lai ghép: CDN Edge Cache + In-memory LRU fallback.",
    });
    assert.equal(done.run.status, "completed");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("P3: Pre-Flight Ambiguity Gate pauses on high ambiguity and injects user clarification into run context", () => {
  const { dir, engine } = makeHarness();
  try {
    const start = engine.startRun({
      goal: "Thiết kế hệ thống thanh toán",
      custom_agents: TEST_TRIO,
      preflight: true,
    });
    const runId = start.run.run_id;
    assert.equal(start.brief.phase, "preflight");

    const paused = engine.completeStep({
      run_id: runId,
      agent_id: "analyst",
      speech: "Cần làm rõ 2 yếu tố",
      output: "Thiếu thông tin về thị trường và lưu lượng.",
      ambiguity: "high",
      clarifying_questions: [
        "Thanh toán nội địa VN hay quốc tế (Stripe)?",
        "Lưu lượng dự kiến bao nhiêu giao dịch/ngày?",
      ],
      default_assumptions: ["Nội địa VN qua VietQR", "< 10.000 giao dịch/ngày"],
    });
    assert.equal(paused.run.status, "waiting_approval");
    assert.equal(paused.waiting_approval.kind, "clarification");
    assert.equal(paused.waiting_approval.questions.length, 2);

    const resumed = engine.approveGate(runId, "approve", "Thanh toán quốc tế qua Stripe, 50k giao dịch/ngày.");
    assert.equal(resumed.run.status, "running");
    assert.equal(resumed.brief.agent_id, "analyst");
    assert.equal(resumed.brief.phase, "execute");
    assert.match(resumed.brief.context, /Stripe/);
    assert.match(resumed.brief.context, /50k/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
