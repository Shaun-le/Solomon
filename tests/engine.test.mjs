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
