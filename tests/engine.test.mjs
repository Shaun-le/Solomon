import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { StageEngine } from "../src/engine.mjs";
import { SolomonStore } from "../src/store.mjs";

function makeEngine() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "solomon-engine-"));
  const store = new SolomonStore({ dataDir: dir });
  const engine = new StageEngine(store);
  return { dir, store, engine };
}

const TRIO_AGENTS = [
  { id: "analyst", name: "Phân tích", role: "Analyst", prompt: "Phân tích yêu cầu." },
  { id: "critic", name: "Phản biện", role: "Critic", prompt: "Chỉ ra rủi ro và điểm yếu." },
  { id: "synthesizer", name: "Tổng hợp", role: "Synthesizer", prompt: "Tổng hợp phương án cuối." },
];

const CRITIC_LOOP_AGENTS = [
  { id: "writer", name: "Tác giả", role: "Writer", prompt: "Viết bản thảo hoàn chỉnh." },
  { id: "judge", name: "Giám khảo", role: "Judge", is_critic: true, prompt: "Chấm điểm khắt khe." },
];

const ROUTER_AGENTS = [
  { id: "lead", name: "Lead", role: "Coordinator", prompt: "Chọn chuyên gia phù hợp." },
  { id: "researcher", name: "Nghiên cứu", role: "Researcher", prompt: "Nghiên cứu nền tảng." },
  { id: "strategist", name: "Chiến lược", role: "Strategist", prompt: "Hoạch định chiến lược." },
  { id: "engineer", name: "Kỹ thuật", role: "Engineer", prompt: "Giải pháp kỹ thuật." },
  { id: "critic", name: "Kiểm định", role: "Auditor", prompt: "Soi rủi ro." },
];

const CODE_SQUAD_AGENTS = [
  { id: "architect", name: "Kiến trúc sư", role: "Architect", approval_after: true, prompt: "Thiết kế kiến trúc." },
  { id: "builder", name: "Lập trình viên", role: "Engineer", verify_after: ["code_syntax"], prompt: "Triển khai code." },
  { id: "reviewer", name: "QA & Bảo mật", role: "Reviewer", prompt: "Soi bug và bảo mật." },
];

test("pipeline mode runs sequential handoffs and live speech", () => {
  const { dir, engine } = makeEngine();
  try {
    const s0 = engine.startRun({
      goal: "Thiết kế chiến lược ra mắt sản phẩm",
      mode: "pipeline",
      custom_agents: TRIO_AGENTS,
    });
    assert.equal(s0.run.status, "running");
    assert.equal(s0.brief.agent_id, "analyst");

    engine.agentSpeak(s0.run.run_id, "analyst", "Đang phân tách tệp khách hàng mục tiêu…");
    assert.equal(s0.run.agent_states.analyst.speech, "Đang phân tách tệp khách hàng mục tiêu…");

    const s1 = engine.completeStep({
      run_id: s0.run.run_id,
      agent_id: "analyst",
      speech: "Đã vạch xong 3 trụ cột ra mắt!",
      output: "Phân tích chi tiết 3 trụ cột...",
    });
    assert.equal(s1.brief.agent_id, "critic");
    assert.equal(s1.run.handoff.from, "analyst");
    assert.equal(s1.run.handoff.to, "critic");

    const s2 = engine.completeStep({
      run_id: s0.run.run_id,
      agent_id: "critic",
      speech: "Cẩn thận chi phí kéo user đầu tiên.",
      output: "Phản biện 2 điểm yếu...",
    });
    assert.equal(s2.brief.agent_id, "synthesizer");

    const s3 = engine.completeStep({
      run_id: s0.run.run_id,
      agent_id: "synthesizer",
      speech: "Chốt kế hoạch gọn nhẹ 4 tuần!",
      output: "Kế hoạch cuối cùng hoàn chỉnh.",
    });
    assert.equal(s3.run.status, "completed");
    assert.equal(s3.brief, null);
    assert.equal(s3.run.final_output, "Kế hoạch cuối cùng hoàn chỉnh.");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("critic_loop repeats until target score or max_rounds and retains highest-scoring draft", () => {
  const { dir, engine } = makeEngine();
  try {
    const start = engine.startRun({
      goal: "Viết landing page cho Solomon",
      mode: "critic_loop",
      loop: { max_rounds: 3, target_score: 8.5 },
      custom_agents: CRITIC_LOOP_AGENTS,
    });
    const runId = start.run.run_id;
    assert.equal(start.brief.agent_id, "writer");
    assert.equal(start.brief.round, 1);

    // Round 1 -> score 7.0 (< 8.5) -> loops to Round 2
    let step = engine.completeStep({ run_id: runId, agent_id: "writer", speech: "Xong nháp 1", output: "Draft V1" });
    assert.equal(step.brief.agent_id, "judge");
    step = engine.completeStep({ run_id: runId, agent_id: "judge", speech: "Cần sắc hơn", output: "Thiếu ví dụ", score: 7.0 });
    assert.equal(step.run.status, "running");
    assert.equal(step.brief.agent_id, "writer");
    assert.equal(step.brief.round, 2);

    // Round 2 -> score 8.2 (< 8.5) -> loops to Round 3
    step = engine.completeStep({ run_id: runId, agent_id: "writer", speech: "Xong nháp 2", output: "Draft V2 (Best)" });
    step = engine.completeStep({ run_id: runId, agent_id: "judge", speech: "Khá tốt rồi", output: "Tốt nhưng còn dài", score: 8.2 });
    assert.equal(step.brief.round, 3);

    // Round 3 -> score 7.8 (lower than V2) -> stops at max_rounds, keeps V2!
    step = engine.completeStep({ run_id: runId, agent_id: "writer", speech: "Xong nháp 3", output: "Draft V3 (Too short)" });
    step = engine.completeStep({ run_id: runId, agent_id: "judge", speech: "Hơi cụt ý", output: "Mất chi tiết", score: 7.8 });
    assert.equal(step.run.status, "completed");
    assert.equal(step.run.loop.stop_reason, "max_rounds");
    assert.equal(step.run.loop.best_round, 2);
    assert.equal(step.run.loop.best_score, 8.2);
    assert.equal(step.run.final_output, "Draft V2 (Best)");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("auto_router summons only chosen specialists and skips the rest", () => {
  const { dir, engine } = makeEngine();
  try {
    const start = engine.startRun({
      goal: "Tối ưu hiệu năng WebSocket",
      mode: "auto_router",
      custom_agents: ROUTER_AGENTS,
    });
    const runId = start.run.run_id;
    assert.equal(start.brief.phase, "route");

    let step = engine.completeStep({
      run_id: runId,
      agent_id: "lead",
      speech: "Triệu tập Kỹ thuật & Kiểm định!",
      output: "Bài toán thuần kỹ thuật và rủi ro tải cao.",
      selected_agents: ["engineer", "critic"],
    });
    assert.equal(step.brief.agent_id, "engineer");
    assert.equal(step.run.agent_states.researcher.status, "skipped");
    assert.equal(step.run.agent_states.strategist.status, "skipped");

    step = engine.completeStep({ run_id: runId, agent_id: "engineer", speech: "Đề xuất backpressure", output: "Giải pháp kỹ thuật" });
    assert.equal(step.brief.agent_id, "critic");

    step = engine.completeStep({ run_id: runId, agent_id: "critic", speech: "Soi memory leak", output: "Rủi ro bộ nhớ" });
    assert.equal(step.brief.agent_id, "lead");
    assert.equal(step.brief.phase, "synthesize");

    step = engine.completeStep({ run_id: runId, agent_id: "lead", speech: "Chốt phương án!", output: "Tổng hợp hoàn chỉnh" });
    assert.equal(step.run.status, "completed");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("approval gate supports revise with feedback and then approve", () => {
  const { dir, engine } = makeEngine();
  try {
    const start = engine.startRun({
      goal: "Xây hệ thống plugin mới",
      mode: "pipeline",
      custom_agents: CODE_SQUAD_AGENTS,
    });
    const runId = start.run.run_id;

    // Architect has approval_after: true
    const paused = engine.completeStep({
      run_id: runId,
      agent_id: "architect",
      speech: "Đã xong bản thiết kế v1",
      output: "Kiến trúc ban đầu",
    });
    assert.equal(paused.run.status, "waiting_approval");
    assert.equal(paused.waiting_approval.agent_id, "architect");

    // Request revision with feedback -> architect runs again with feedback injected
    const revised = engine.approveGate(runId, "revise", "Bỏ Redis, dùng file JSON cục bộ thôi");
    assert.equal(revised.run.status, "running");
    assert.equal(revised.brief.agent_id, "architect");
    assert.match(revised.brief.instructions, /Bỏ Redis/);

    // Resubmit architect -> pauses again -> approve -> advances to builder
    engine.completeStep({
      run_id: runId,
      agent_id: "architect",
      speech: "Đã bỏ Redis, dùng JSON cục bộ!",
      output: "Kiến trúc v2 siêu gọn",
    });
    const approved = engine.approveGate(runId, "approve", "Rất ổn");
    assert.equal(approved.run.status, "running");
    assert.equal(approved.brief.agent_id, "builder");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("staged ready mode supports manual Run, Canvas team sync, and Stop", () => {
  const { dir, store, engine } = makeEngine();
  try {
    const saved = store.saveTeam({
      id: "my-trio",
      name: "My Trio",
      mode: "pipeline",
      agents: TRIO_AGENTS,
    });
    const staged = engine.startRun({
      goal: "Khảo sát thị trường game indie 2026",
      team_id: saved.id,
      outfit: "xmas",
      auto_start: false,
    });
    assert.equal(staged.run.status, "ready");
    assert.equal(staged.brief, null);
    assert.equal(staged.run.team.outfit, "xmas");
    assert.equal(staged.run.agent_states.analyst.status, "pending");

    const started = engine.startPreparedRun(staged.run.run_id);
    assert.equal(started.run.status, "running");
    assert.equal(started.brief.agent_id, "analyst");
    assert.equal(started.run.agent_states.analyst.status, "running");

    const stopped = engine.cancelRun(staged.run.run_id);
    assert.equal(stopped.status, "cancelled");
    assert.equal(stopped.agent_states.analyst.status, "pending");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("graph mode executes parallel waves simultaneously before advancing to synthesizer", () => {
  const { dir, engine } = makeEngine();
  try {
    const start = engine.startRun({
      goal: "Phân tích thị trường game",
      mode: "graph",
      custom_agents: [
        { id: "market", name: "Thị trường", role: "Market", prompt: "Phân tích quy mô", bot: { color: "#3B9EF5", head: "visor", outfit: ["beach"] } },
        { id: "competitor", name: "Đối thủ", role: "Competitor", prompt: "Soi đối thủ", bot: { color: "#F59E0B", head: "hat", outfit: ["pool"] } },
        { id: "chair", name: "Chủ toạ", role: "Chair", prompt: "Tổng hợp", bot: { color: "#5B5BE6", head: "antenna2" } },
      ],
      graph: {
        edges: [
          { from: "__input__", to: "market" },
          { from: "__input__", to: "competitor" },
          { from: "market", to: "chair" },
          { from: "competitor", to: "chair" },
          { from: "chair", to: "__output__" },
        ],
      },
    });
    const runId = start.run.run_id;
    // Wave 0: both market & competitor run simultaneously
    assert.equal(start.run.agent_states.market.status, "running");
    assert.equal(start.run.agent_states.competitor.status, "running");
    assert.equal(start.run.agent_states.chair.status, "pending");

    // Can complete competitor first (out of array order within same parallel wave!)
    const s1 = engine.completeStep({
      run_id: runId,
      agent_id: "competitor",
      speech: "Đã quét đối thủ",
      output: "Bản đồ đối thủ",
    });
    assert.equal(s1.run.agent_states.competitor.status, "done");
    assert.equal(s1.run.agent_states.market.status, "running");
    assert.equal(s1.run.agent_states.chair.status, "pending");
    assert.equal(s1.brief.agent_id, "market");

    // Completing market advances to Wave 1 (chair)
    const s2 = engine.completeStep({
      run_id: runId,
      agent_id: "market",
      speech: "Đã phân tích quy mô",
      output: "Báo cáo quy mô",
    });
    assert.equal(s2.run.agent_states.chair.status, "running");
    assert.equal(s2.brief.agent_id, "chair");

    const s3 = engine.completeStep({
      run_id: runId,
      agent_id: "chair",
      speech: "Đã chốt khuyến nghị",
      output: "Khuyến nghị cuối",
    });
    assert.equal(s3.run.status, "completed");
    assert.equal(s3.run.final_output, "Khuyến nghị cuối");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("auto language detection matches user prompt language (Vietnamese vs English) and exposes parallel_briefs", () => {
  const { dir, engine } = makeEngine();
  try {
    const enRun = engine.startRun({
      goal: "Compare PostgreSQL vs SQLite for a local-first desktop app",
      mode: "debate",
      custom_agents: [
        { id: "pro", name: "Postgres Advocate", role: "Pro", prompt: "Defend Postgres." },
        { id: "con", name: "SQLite Advocate", role: "Con", prompt: "Defend SQLite." },
        { id: "chair", name: "Chair", role: "Chair", is_synthesizer: true, prompt: "Synthesize tradeoffs." },
      ],
    });
    assert.equal(enRun.run.language, "en");
    assert.equal(enRun.run.agent_states.pro.status, "running");
    assert.equal(enRun.run.agent_states.con.status, "running");
    assert.equal(enRun.run.agent_states.pro.speech, "Drafting stance");
    assert.match(enRun.brief.instructions, /LANGUAGE: Use English/);
    assert.equal(enRun.brief.parallel_briefs.length, 2);
    assert.deepEqual(enRun.brief.parallel_briefs.map((b) => b.agent_id).sort(), ["con", "pro"]);

    const waves = engine.describeExecutionWaves(enRun.run);
    assert.equal(waves[0].parallel, true);
    assert.equal(waves[1].parallel, false);

    const viRun = engine.startRun({
      goal: "So sánh PostgreSQL và SQLite cho ứng dụng desktop cục bộ",
      mode: "pipeline",
      custom_agents: TRIO_AGENTS,
    });
    assert.equal(viRun.run.language, "vi");
    assert.equal(viRun.run.agent_states.analyst.speech, "Đang suy nghĩ");
    assert.match(viRun.brief.instructions, /NGÔN NGỮ: Luôn suy luận/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("workflow-driven auto-parallelism promotes branching graph edges, auto-infers edge-less graph fan-out, and runs independent auto_router specialists concurrently", () => {
  const { dir, store, engine } = makeEngine();
  try {
    // 1. Saved workflow with parallel graph.edges auto-promotes even when mode was left as "pipeline"
    const saved = store.saveTeam({
      id: "parallel-review",
      name: "Parallel Review",
      mode: "pipeline",
      agents: [
        { id: "sec", name: "Security", role: "Security", prompt: "Audit security." },
        { id: "perf", name: "Performance", role: "Perf", prompt: "Audit performance." },
        { id: "lead", name: "Lead", role: "Synthesizer", prompt: "Synthesize findings." },
      ],
      graph: {
        edges: [
          { from: "__input__", to: "sec" },
          { from: "__input__", to: "perf" },
          { from: "sec", to: "lead" },
          { from: "perf", to: "lead" },
          { from: "lead", to: "__output__" },
        ],
      },
    });
    assert.equal(saved.mode, "graph");
    const r1 = engine.startRun({ goal: "Review codebase", team_id: saved.id });
    assert.equal(r1.brief.parallel_briefs.length, 2);
    assert.deepEqual(r1.wave.total_agent_ids.sort(), ["perf", "sec"]);
    assert.equal(r1.run.agent_states.sec.status, "running");
    assert.equal(r1.run.agent_states.perf.status, "running");

    // 2. mode: "graph" without explicit graph.edges auto-infers parallel fan-out -> synthesizer
    const r2 = engine.startRun({
      goal: "Analyze market and tech",
      mode: "graph",
      custom_agents: [
        { id: "mkt", name: "Market", role: "Market", prompt: "Analyze market." },
        { id: "tech", name: "Tech", role: "Tech", prompt: "Analyze tech." },
        { id: "chair", name: "Chair", role: "Chair", prompt: "Combine." },
      ],
    });
    assert.equal(r2.brief.parallel_briefs.length, 2);
    assert.deepEqual(r2.wave.total_agent_ids.sort(), ["mkt", "tech"]);
    const r2Mid = engine.completeStep({
      run_id: r2.run.run_id,
      agent_id: "mkt",
      speech: "Market done",
      output: "Secret market insight",
    });
    assert.equal(r2Mid.wave_status, "waiting_siblings");
    // Sibling tech must NOT see mkt's output in Wave 0!
    assert.equal(r2Mid.brief.prior_handoffs.length, 0);
    const r2Next = engine.completeStep({
      run_id: r2.run.run_id,
      agent_id: "tech",
      speech: "Tech done",
      output: "Tech insight",
    });
    assert.equal(r2Next.wave_status, "next_wave_ready");
    assert.equal(r2Next.brief.agent_id, "chair");
    assert.equal(r2Next.brief.prior_handoffs.length, 2);

    // 3. auto_router automatically runs multiple independent specialists concurrently, then critic, then lead
    const r3 = engine.startRun({
      goal: "Launch mobile banking MVP",
      mode: "auto_router",
      custom_agents: ROUTER_AGENTS,
    });
    const routed = engine.completeStep({
      run_id: r3.run.run_id,
      agent_id: "lead",
      speech: "Triệu tập 3 chuyên gia + kiểm định",
      output: "Cần Nghiên cứu, Chiến lược, Kỹ thuật chạy song song rồi Kiểm định.",
      selected_agents: ["researcher", "strategist", "engineer", "critic"],
    });
    assert.equal(routed.wave.is_parallel, true);
    assert.deepEqual(routed.wave.total_agent_ids.sort(), ["engineer", "researcher", "strategist"]);
    assert.equal(routed.brief.parallel_briefs.length, 3);

    // Completing researcher does not leak into parallel sibling strategist
    const r3a = engine.completeStep({
      run_id: r3.run.run_id,
      agent_id: "researcher",
      speech: "Xong nghiên cứu",
      output: "Research secret 123",
    });
    assert.equal(r3a.wave_status, "waiting_siblings");
    assert.ok(r3a.brief.prior_handoffs.every((h) => !h.output.includes("Research secret 123")));

    engine.completeStep({ run_id: r3.run.run_id, agent_id: "strategist", speech: "Xong chiến lược", output: "Strategy" });
    const r3Critic = engine.completeStep({ run_id: r3.run.run_id, agent_id: "engineer", speech: "Xong kỹ thuật", output: "Engineering" });
    assert.equal(r3Critic.wave_status, "next_wave_ready");
    assert.equal(r3Critic.brief.agent_id, "critic");
    // Critic receives all 3 parallel specialist outputs
    assert.ok(r3Critic.brief.prior_handoffs.some((h) => h.agent_id === "researcher"));
    assert.ok(r3Critic.brief.prior_handoffs.some((h) => h.agent_id === "strategist"));
    assert.ok(r3Critic.brief.prior_handoffs.some((h) => h.agent_id === "engineer"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("normalizeGraph resolves snake_case, uppercase, and Vietnamese edge references and auto-wires missing boundaries", () => {
  const { dir, engine } = makeEngine();
  try {
    const start = engine.startRun({
      goal: "Nghiên cứu ngách YouTube hot",
      mode: "graph",
      auto_start: false,
      custom_agents: [
        { id: "trend_hunter", name: "Thợ Săn Xu Hướng", role: "Trend", prompt: "Soi xu hướng." },
        { id: "revenue_expert", name: "Chuyên Gia Doanh Thu", role: "Revenue", prompt: "Soi RPM." },
        { id: "red_team", name: "Kiểm Toán Phản Biện", role: "Auditor", is_critic: true, prompt: "Phản biện rủi ro." },
        { id: "channel_strategist", name: "Chiến Lược Gia Kênh", role: "Lead", is_synthesizer: true, prompt: "Tổng hợp." },
      ],
      graph: {
        edges: [
          // Mix of snake_case IDs, uppercase, and accented Vietnamese names without __input__/__output__
          { from: "trend_hunter", to: "Kiểm Toán Phản Biện" },
          { from: "REVENUE_EXPERT", to: "red_team" },
          { from: "Thợ Săn Xu Hướng", to: "channel_strategist" },
          { from: "revenue_expert", to: "Chiến Lược Gia Kênh" },
          { from: "red_team", to: "channel_strategist" },
        ],
      },
    });

    const edges = start.run.team.graph?.edges || [];
    const edgeStrings = edges.map((e) => `${e.from}->${e.to}`);
    assert.ok(edgeStrings.includes("__input__->trend-hunter"));
    assert.ok(edgeStrings.includes("__input__->revenue-expert"));
    assert.ok(edgeStrings.includes("trend-hunter->red-team"));
    assert.ok(edgeStrings.includes("revenue-expert->red-team"));
    assert.ok(edgeStrings.includes("trend-hunter->channel-strategist"));
    assert.ok(edgeStrings.includes("revenue-expert->channel-strategist"));
    assert.ok(edgeStrings.includes("red-team->channel-strategist"));
    assert.ok(edgeStrings.includes("channel-strategist->__output__"));

    const waves = engine.describeExecutionWaves(start.run);
    assert.equal(waves.length, 3);
    assert.equal(waves[0].parallel, true);
    assert.deepEqual(waves[0].steps.map((s) => s.agent_id).sort(), ["revenue-expert", "trend-hunter"]);
    assert.deepEqual(waves[1].steps.map((s) => s.agent_id), ["red-team"]);
    assert.equal(waves[1].steps[0].phase, "audit");
    assert.deepEqual(waves[2].steps.map((s) => s.agent_id), ["channel-strategist"]);
    assert.equal(waves[2].steps[0].phase, "synthesis");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("deep 3-wave graph isolates red-team audit & pairwise judge and feeds claim verdicts, issues, and standings to synthesis", () => {
  const { dir, engine } = makeEngine();
  try {
    const start = engine.startRun({
      goal: "Design a multi-tenant SaaS billing architecture",
      mode: "graph",
      custom_agents: [
        {
          id: "data-arch",
          name: "Data Architect",
          role: "Storage",
          prior_lens: "Ledger immutability & ACID consistency",
          prompt: "Design billing ledger schema.",
        },
        {
          id: "ops-arch",
          name: "Ops Architect",
          role: "Reliability",
          prior_lens: "Webhook idempotency & failure recovery",
          prompt: "Design payment retries and webhooks.",
        },
        {
          id: "red-team",
          name: "Red-Team Auditor",
          role: "Security & Risk",
          is_critic: true,
          prompt: "Attack billing failure modes and double-charge risks.",
        },
        {
          id: "judge",
          name: "Tradeoff Judge",
          role: "Pairwise Evaluator",
          is_judge: true,
          prompt: "Compare architectural approaches head-to-head.",
        },
        {
          id: "chief",
          name: "Chief Architect",
          role: "Synthesizer",
          is_synthesizer: true,
          prompt: "Synthesize final billing blueprint.",
        },
      ],
      graph: {
        edges: [
          { from: "data-arch", to: "red-team" },
          { from: "ops-arch", to: "red-team" },
          { from: "data-arch", to: "judge" },
          { from: "ops-arch", to: "judge" },
          { from: "data-arch", to: "chief" },
          { from: "ops-arch", to: "chief" },
          { from: "red-team", to: "chief" },
          { from: "judge", to: "chief" },
        ],
      },
    });
    const runId = start.run.run_id;

    // Wave 0: parallel discovery with prior_lens and claims guidance
    assert.equal(start.brief.parallel_briefs.length, 2);
    const dataBrief = start.brief.parallel_briefs.find((b) => b.agent_id === "data-arch");
    assert.match(dataBrief.instructions, /Ledger immutability/);
    assert.match(dataBrief.instructions, /`claims`/);

    engine.completeStep({
      run_id: runId,
      agent_id: "data-arch",
      speech: "Designed ledger",
      output: "Use float balances with async nightly reconciliation.",
      claims: [
        {
          statement: "Floating-point balance columns have negligible rounding error",
          basis: "assumption",
          risk_if_false: "high",
        },
      ],
    });
    const wave1 = engine.completeStep({
      run_id: runId,
      agent_id: "ops-arch",
      speech: "Designed webhooks",
      output: "Use idempotency keys per invoice event with dead-letter queues.",
    });

    // Wave 1: red-team (audit) and judge (pairwise_judge) run in parallel & isolated
    assert.equal(wave1.wave_status, "next_wave_ready");
    assert.equal(wave1.brief.parallel_briefs.length, 2);
    const auditBrief = wave1.brief.parallel_briefs.find((b) => b.agent_id === "red-team");
    const judgeBrief = wave1.brief.parallel_briefs.find((b) => b.agent_id === "judge");
    assert.equal(auditBrief.phase, "audit");
    assert.equal(auditBrief.isolation.required, true);
    assert.match(auditBrief.instructions, /CLAIM ATTACK QUEUE/);
    assert.match(auditBrief.instructions, /C1/);
    assert.equal(judgeBrief.phase, "pairwise_judge");
    assert.match(judgeBrief.instructions, /data-arch/);
    assert.match(judgeBrief.instructions, /ops-arch/);

    engine.completeStep({
      run_id: runId,
      agent_id: "red-team",
      speech: "Found billing blockers",
      output: "Float balances cause drift and audit failures.",
      claim_verdicts: [
        {
          id: "C1",
          verdict: "falsified",
          counter_example: "0.1 + 0.2 !== 0.3 breaks invoice cent reconciliation",
        },
      ],
      issues: [
        {
          severity: "blocker",
          location: "data-arch",
          problem: "Floating-point money storage causes rounding drift",
          fix_hint: "Store integer minor units (cents) in an append-only ledger",
        },
      ],
    });

    const wave2 = engine.completeStep({
      run_id: runId,
      agent_id: "judge",
      speech: "Ranked options",
      output: "ops-arch handles failure modes more cleanly than data-arch.",
      pairwise_comparisons: [
        {
          option_a: "data-arch",
          option_b: "ops-arch",
          winner: "ops-arch",
          scenario: "Duplicate Stripe webhook during DB failover",
          reason: "Idempotency key prevents double charges",
        },
      ],
    });

    // Wave 2: chief synthesizer receives skip-edges + wave 1 outputs + epistemic audit + audit blockers + pairwise standings
    assert.equal(wave2.wave_status, "next_wave_ready");
    assert.equal(wave2.brief.agent_id, "chief");
    assert.equal(wave2.brief.phase, "synthesis");
    assert.deepEqual(
      wave2.brief.prior_handoffs.map((h) => h.agent_id).sort(),
      ["data-arch", "judge", "ops-arch", "red-team"]
    );
    assert.match(wave2.brief.instructions, /EPISTEMIC AUDIT/);
    assert.match(wave2.brief.instructions, /0\.1 \+ 0\.2 !== 0\.3/);
    assert.match(wave2.brief.instructions, /OPEN ISSUES FROM AUDIT/);
    assert.match(wave2.brief.instructions, /Floating-point money storage/);
    assert.match(wave2.brief.instructions, /PAIRWISE JUDGE STANDINGS/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("edge-less mode: 'graph' with is_critic + is_synthesizer auto-infers 3 layered waves with isolated audit", () => {
  const { dir, engine } = makeEngine();
  try {
    const start = engine.startRun({
      goal: "Evaluate entering the B2B analytics market",
      mode: "graph",
      custom_agents: [
        { id: "mkt", name: "Market", role: "Market", prompt: "Analyze demand." },
        { id: "pricing", name: "Pricing", role: "Pricing", prompt: "Analyze unit economics." },
        { id: "skeptic", name: "Skeptic", role: "Red-Team", is_critic: true, prompt: "Challenge assumptions." },
        { id: "lead", name: "Lead", role: "Synthesizer", is_synthesizer: true, prompt: "Decide go/no-go." },
      ],
    });
    const waves = engine.describeExecutionWaves(start.run);
    assert.equal(waves.length, 3);
    assert.equal(waves[0].parallel, true);
    assert.deepEqual(waves[0].steps.map((s) => s.agent_id).sort(), ["mkt", "pricing"]);
    assert.deepEqual(waves[1].steps.map((s) => s.agent_id), ["skeptic"]);
    assert.equal(waves[1].steps[0].phase, "audit");
    assert.deepEqual(waves[2].steps.map((s) => s.agent_id), ["lead"]);
    assert.equal(waves[2].steps[0].phase, "synthesis");

    // Advance Wave 0 -> Wave 1 (single isolated audit agent must require isolation!)
    engine.completeStep({ run_id: start.run.run_id, agent_id: "mkt", speech: "Done", output: "Strong demand" });
    const w1 = engine.completeStep({ run_id: start.run.run_id, agent_id: "pricing", speech: "Done", output: "Good margin" });
    assert.equal(w1.brief.agent_id, "skeptic");
    assert.equal(w1.brief.phase, "audit");
    assert.equal(w1.brief.isolation.required, true);
    assert.equal(w1.brief.prior_handoffs.length, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
