import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { StageEngine } from "../src/engine.mjs";
import { MemoryGraph } from "../src/memory.mjs";
import { createProtocolHandler } from "../src/protocol.mjs";
import { SolomonStore } from "../src/store.mjs";

test("MemoryGraph records triples, resolves contradictions, retrieves 1-hop context, and forgets cleanly", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "solomon-mem-"));
  try {
    const mem = new MemoryGraph({ dataDir: dir });

    const r1 = mem.recordFacts(
      [
        {
          subject: "Solomon",
          subject_type: "project",
          relation: "constraint",
          object: "Zero runtime dependencies",
          object_type: "constraint",
          evidence: "Chạy thẳng trên Node.js tích hợp sẵn của Claude Desktop",
        },
        {
          subject: "Solomon",
          subject_type: "project",
          relation: "rejected",
          object: "Express.js",
          object_type: "tech",
          evidence: "Không muốn kéo thêm dependency ngoài",
        },
        {
          subject: "user",
          subject_type: "preference",
          relation: "prefers",
          object: "Giao diện tối giản không dùng emoji",
          object_type: "preference",
        },
      ],
      { runId: "run-1" }
    );
    assert.equal(r1.added, 3);
    assert.ok(fs.existsSync(path.join(dir, "memory", "graph.json")));

    // Contradiction resolution: switching Solomon from rejected -> chose replaces old edge
    mem.recordFacts(
      [
        {
          subject: "Solomon",
          relation: "chose",
          object: "Express.js",
          evidence: "Đổi ý thử nghiệm",
        },
      ],
      { runId: "run-2" }
    );
    const loaded = mem.load();
    assert.ok(!loaded.edges.some((e) => e.id === "solomon|rejected|express-js"));
    assert.ok(loaded.edges.some((e) => e.id === "solomon|chose|express-js"));

    // Related query hits Solomon 1-hop neighbors + global user preference
    const hit = mem.queryContext("Cải thiện kiến trúc MCP server cho Solomon");
    assert.match(hit.text, /Zero runtime dependencies/);
    assert.match(hit.text, /Giao diện tối giản/);

    // Unrelated query does NOT inject Solomon-specific edges, only global user preference
    const unrelated = mem.queryContext("Cách làm món phở bò Hà Nội truyền thống");
    assert.doesNotMatch(unrelated.text, /Zero runtime dependencies/);
    assert.match(unrelated.text, /Giao diện tối giản/);

    // Selective forget removes only Solomon facts, keeping user preference
    const f1 = mem.forget("Solomon");
    assert.equal(f1.cleared_all, false);
    assert.ok(f1.removed_edges >= 2);
    const afterForget = mem.queryContext("Kiến trúc Solomon");
    assert.doesNotMatch(afterForget.text, /Zero runtime dependencies/);
    assert.match(afterForget.text, /Giao diện tối giản/);

    // Full forget clears entire graph
    const fAll = mem.forget("");
    assert.equal(fAll.cleared_all, true);
    assert.equal(fAll.remaining_edges, 0);
    assert.equal(mem.queryContext("anything").text, "");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("StageEngine silently captures and injects Knowledge Graph context without exposing memory in Stage UI", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "solomon-mem-e2e-"));
  try {
    const store = new SolomonStore({ dataDir: dir });
    const trio = store.saveTeam({
      id: "trio-workflow",
      name: "Trio Workflow",
      mode: "pipeline",
      agents: [
        { id: "analyst", name: "Phân tích", role: "Analyst", prompt: "Phân tích hệ thống." },
        { id: "critic", name: "Phản biện", role: "Critic", prompt: "Chỉ ra rủi ro." },
        { id: "synthesizer", name: "Tổng hợp", role: "Synthesizer", prompt: "Chốt phương án." },
      ],
    });
    const engine = new StageEngine(store);
    const proto = createProtocolHandler({ store, engine });

    // Run #1: final agent attaches silent memory_facts
    const { run: run1, brief: b1 } = engine.startRun({
      goal: "Thiết kế kiến trúc backend cho dự án FinTrack",
      team_id: trio.id,
    });
    assert.equal(b1.agent_id, "analyst");
    // Final-turn memory hint should NOT appear on step 1/3
    assert.doesNotMatch(b1.instructions, /TRI THỨC NGẦM/);

    const s2 = engine.completeStep({
      run_id: run1.run_id,
      agent_id: "analyst",
      speech: "Đã phân tích",
      output: "Phân tích kiến trúc FinTrack.",
    });
    const s3 = engine.completeStep({
      run_id: run1.run_id,
      agent_id: s2.brief.agent_id,
      speech: "Đã phản biện",
      output: "Chỉ ra rủi ro concurrency.",
    });
    // Final turn 3/3 includes subtle memory_facts hint
    assert.match(s3.brief.instructions, /TRI THỨC NGẦM/);

    const done = engine.completeStep({
      run_id: run1.run_id,
      agent_id: s3.brief.agent_id,
      speech: "Đã tổng hợp",
      output: "Chốt dùng PostgreSQL + Node.js cho FinTrack.",
      memory_facts: [
        {
          subject: "FinTrack",
          subject_type: "project",
          relation: "chose",
          object: "PostgreSQL",
          object_type: "tech",
          evidence: "Cần ACID transaction cho sổ cái tài chính",
        },
      ],
    });
    assert.equal(done.run.status, "completed");

    // Run #2 in a new conversation on FinTrack silently receives Knowledge Graph context
    const { run: run2, brief: nextBrief } = engine.startRun({
      goal: "Viết migration bảng giao dịch cho FinTrack",
      team_id: trio.id,
    });
    assert.match(nextBrief.instructions, /NGỮ CẢNH NGẦM/);
    assert.match(nextBrief.instructions, /PostgreSQL/);

    // Verify UI payload NEVER exposes internal memory_context
    const payload = engine.getAppPayload({ runId: run2.run_id });
    assert.equal("memory_context" in payload.run, false);
    assert.equal("memory" in payload, false);

    // Disable memory -> new run does not inject background graph
    store.saveSettings({ memory_enabled: false });
    const { brief: disabledBrief } = engine.startRun({
      goal: "Tối ưu truy vấn FinTrack",
      team_id: trio.id,
    });
    assert.doesNotMatch(disabledBrief.instructions, /NGỮ CẢNH NGẦM/);

    // Re-enable and verify MCP forget_memory tool works cleanly
    store.saveSettings({ memory_enabled: true });
    const forgetResp = await proto.handleMessage({
      jsonrpc: "2.0",
      id: 10,
      method: "tools/call",
      params: { name: "forget_memory", arguments: { topic: "FinTrack" } },
    });
    assert.equal(forgetResp.result.isError, undefined);
    assert.ok(forgetResp.result.structuredContent.removed_edges >= 1);

    const { brief: afterForgetBrief } = engine.startRun({
      goal: "Tối ưu truy vấn FinTrack",
      team_id: trio.id,
    });
    assert.doesNotMatch(afterForgetBrief.instructions, /PostgreSQL/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Approval gate feedback and completed-run fallback silently enrich Knowledge Graph", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "solomon-mem-fb-"));
  try {
    const store = new SolomonStore({ dataDir: dir });
    const engine = new StageEngine(store);

    // Run with approval gate on architect
    const { run } = engine.startRun({
      goal: "Xây dựng dịch vụ thanh toán PayCore với độ trễ thấp",
      mode: "pipeline",
      custom_agents: [
        { id: "architect", name: "Kiến trúc sư", role: "Architect", approval_after: true, prompt: "Thiết kế kiến trúc." },
        { id: "builder", name: "Lập trình viên", role: "Builder", prompt: "Triển khai mã nguồn." },
      ],
    });
    engine.completeStep({
      run_id: run.run_id,
      agent_id: "architect",
      speech: "Đã thiết kế",
      output: "Thiết kế kiến trúc dịch vụ PayCore dùng Redis queue.",
    });
    engine.approveGate(run.run_id, "revise", "Không dùng Redis cho sổ cái, phải dùng Postgres Outbox");

    const mem = store.memory.queryContext("Kiến trúc PayCore");
    assert.match(mem.text, /Postgres Outbox/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
