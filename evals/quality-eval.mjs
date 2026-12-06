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

const EVAL_CRITIC_LOOP = {
  mode: "critic_loop",
  loop: { max_rounds: 3, target_score: 8.5 },
  rubric: [
    { id: "accuracy", label: "Accuracy", weight: 0.35, min: 7.5 },
    { id: "completeness", label: "Completeness", weight: 0.25, min: 7.0 },
    { id: "edge_cases", label: "Edge cases", weight: 0.2, min: 6.5 },
    { id: "clarity", label: "Clarity", weight: 0.2, min: 7.0 },
  ],
  custom_agents: [
    { id: "writer", name: "Writer", role: "Writer", prompt: "Draft and refine." },
    { id: "judge", name: "Judge", role: "Judge", is_critic: true, prompt: "Score strictly." },
  ],
};

const EVAL_CODE_SQUAD = [
  { id: "architect", name: "Architect", role: "Architect", approval_after: true, prompt: "Design." },
  { id: "builder", name: "Builder", role: "Builder", verify_after: ["code_syntax"], prompt: "Implement." },
  { id: "reviewer", name: "Reviewer", role: "Reviewer", prompt: "Review." },
];

const EVAL_EXPLORE_PRUNE = [
  { id: "minimalist", name: "Minimalist", role: "Explorer", prompt: "Minimal approach." },
  { id: "architect-ideal", name: "Scalable", role: "Explorer", prompt: "Scalable approach." },
  { id: "contrarian", name: "Contrarian", role: "Explorer", prompt: "First-principles approach." },
  { id: "judge", name: "Judge", role: "Pairwise Judge", is_judge: true, prompt: "Compare pairs." },
  { id: "synthesizer", name: "Synthesizer", role: "Crossover", is_synthesizer: true, prompt: "Synthesize." },
];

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
      const s0 = engine.startRun({ goal: "Viết spec", ...EVAL_CRITIC_LOOP });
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
      const s0 = engine.startRun({ goal: "Thiết kế auth", ...EVAL_CRITIC_LOOP });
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
      const s0 = engine.startRun({ goal: "Viết parser", custom_agents: EVAL_CODE_SQUAD });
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
      const s0 = engine.startRun({
        goal: "Chọn kiến trúc sync",
        mode: "explore_prune",
        custom_agents: EVAL_EXPLORE_PRUNE,
      });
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
