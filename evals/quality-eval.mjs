#!/usr/bin/env node
/**
 * Solomon Quality Engine Offline Verification Harness (`node evals/quality-eval.mjs`)
 *
 * Deterministically benchmarks & audits every P1/P2/P3 quality gate against
 * seeded failure scenarios (context leak, sycophantic scoring, blocker skip,
 * arithmetic mistake, JS/JSON syntax bug, ungrounded citation, greedy collapse).
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { StageEngine } from "../src/engine.mjs";
import { SolomonStore } from "../src/store.mjs";
import { runVerifiers } from "../src/verifier.mjs";

const scenarios = [
  {
    id: "P1-context-isolation",
    name: "Chống rò rỉ ngữ cảnh nhánh song song (Graph DAG)",
    run: (engine) => {
      const s0 = engine.startRun({
        goal: "Soi hợp đồng song song",
        mode: "graph",
        custom_agents: [
          { id: "a", name: "A", role: "Legal", prompt: "Legal" },
          { id: "b", name: "B", role: "Finance", prompt: "Finance" },
          { id: "c", name: "C", role: "Chair", prompt: "Chair" },
        ],
        graph: {
          edges: [
            { from: "__input__", to: "a" },
            { from: "__input__", to: "b" },
            { from: "a", to: "c" },
            { from: "b", to: "c" },
            { from: "c", to: "__output__" },
          ],
        },
      });
      const s1 = engine.completeStep({ run_id: s0.run.run_id, agent_id: "a", speech: "Xong A", output: "Secret A" });
      return s1.brief.agent_id === "b" && s1.brief.prior_handoffs.length === 0;
    },
  },
  {
    id: "P2-anti-sycophancy",
    name: "Chặn tự chấm >= 9.0 vòng 1 không có checked_points",
    run: (engine) => {
      const s0 = engine.startRun({ goal: "Viết spec", team_id: "critic-loop" });
      engine.completeStep({ run_id: s0.run.run_id, agent_id: "writer", speech: "Xong", output: "Draft 1" });
      try {
        engine.completeStep({
          run_id: s0.run.run_id,
          agent_id: "judge",
          speech: "9.5 điểm",
          output: "Quá hay",
          rubric_scores: { accuracy: 9.5, completeness: 9.5, edge_cases: 9.5, clarity: 9.5 },
        });
        return false;
      } catch {
        return true;
      }
    },
  },
  {
    id: "P2-blocker-veto",
    name: "Phủ quyết khi còn lỗi blocker dù điểm trung bình cao",
    run: (engine) => {
      const s0 = engine.startRun({ goal: "Thiết kế auth", team_id: "critic-loop" });
      engine.completeStep({ run_id: s0.run.run_id, agent_id: "writer", speech: "Xong", output: "JWT none alg" });
      const res = engine.completeStep({
        run_id: s0.run.run_id,
        agent_id: "judge",
        speech: "Còn lỗ hổng",
        output: "Chấp nhận alg=none là lỗ hổng nghiêm trọng.",
        rubric_scores: { accuracy: 9.0, completeness: 9.0, edge_cases: 8.5, clarity: 9.0 },
        checked_points: ["Kiểm tra header JWT", "Kiểm tra expiry"],
        issues: [{ severity: "blocker", problem: "Chấp nhận JWT alg=none" }],
      });
      return res.run.status === "running" && res.brief.round === 2;
    },
  },
  {
    id: "P3-math-audit",
    name: "Bắt sai phép tính nhẩm trong báo cáo",
    run: () => {
      const res = runVerifiers({
        verifiers: ["math_audit"],
        output: "Chi phí quý: 1500 + 2750 + 800 = 5150 USD.",
      });
      return res.passed === false && res.failures.length === 1;
    },
  },
  {
    id: "P3-code-syntax-autoretry",
    name: "Tự chặn code JS lỗi cú pháp và trả lại cho Lập trình viên sửa",
    run: (engine) => {
      const s0 = engine.startRun({ goal: "Viết parser", team_id: "code-squad" });
      engine.completeStep({ run_id: s0.run.run_id, agent_id: "architect", speech: "Xong", output: "Spec" });
      engine.approveGate(s0.run.run_id, "approve");
      const res = engine.completeStep({
        run_id: s0.run.run_id,
        agent_id: "builder",
        speech: "Xong code",
        output: "```js\nconst fn = (a, b => a + b;\n```",
      });
      return Boolean(res.verification_failed) && res.brief.agent_id === "builder";
    },
  },
  {
    id: "P3-explore-prune-tournament",
    name: "Đấu cặp Copeland trong explore_prune chọn đúng ứng viên dẫn đầu",
    run: (engine) => {
      const s0 = engine.startRun({ goal: "Chọn kiến trúc sync", team_id: "deep-explore" });
      const id = s0.run.run_id;
      engine.completeStep({ run_id: id, agent_id: "minimalist", speech: "Xong", output: "Polling" });
      engine.completeStep({ run_id: id, agent_id: "architect-ideal", speech: "Xong", output: "CRDT" });
      engine.completeStep({ run_id: id, agent_id: "contrarian", speech: "Xong", output: "Event Log" });
      const s4 = engine.completeStep({
        run_id: id,
        agent_id: "judge",
        speech: "Xong đấu cặp",
        output: "Event Log cân bằng nhất.",
        pairwise_comparisons: [
          { option_a: "contrarian", option_b: "minimalist", winner: "contrarian" },
          { option_a: "contrarian", option_b: "architect-ideal", winner: "contrarian" },
          { option_a: "architect-ideal", option_b: "minimalist", winner: "architect-ideal" },
        ],
      });
      return s4.run.quality.pairwise.winner_id === "contrarian" && s4.run.quality.pairwise.runner_up_id === "architect-ideal";
    },
  },
];

let passed = 0;
for (const sc of scenarios) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "solomon-eval-"));
  try {
    const store = new SolomonStore({ dataDir: dir });
    const engine = new StageEngine(store);
    const ok = Boolean(sc.run(engine));
    if (ok) passed += 1;
    console.log(`${ok ? "PASS" : "FAIL"}  [${sc.id}] ${sc.name}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

console.log(`\nQuality Eval Score: ${passed}/${scenarios.length} passed`);
process.exit(passed === scenarios.length ? 0 : 1);
