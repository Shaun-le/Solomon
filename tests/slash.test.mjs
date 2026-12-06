import assert from "node:assert/strict";
import test from "node:test";
import { buildSlashPromptMessage, parseSolomonCommand } from "../src/slash.mjs";

test("parseSolomonCommand routes default goals, preset aliases, @team, plan, and utility subcommands", () => {
  assert.deepEqual(parseSolomonCommand(""), { action: "help" });
  assert.deepEqual(parseSolomonCommand("/solomon"), { action: "help" });
  assert.deepEqual(parseSolomonCommand("/solomon help"), { action: "help" });

  assert.deepEqual(parseSolomonCommand("/solomon Thiết kế API auth"), {
    action: "summon",
    goal: "Thiết kế API auth",
    auto_start: true,
  });

  assert.deepEqual(parseSolomonCommand("/solomon debate Node hay Go?"), {
    action: "summon",
    team_id: "devils-council",
    goal: "Node hay Go?",
    auto_start: true,
  });

  assert.deepEqual(parseSolomonCommand("loop Viết lại trang chủ"), {
    action: "summon",
    team_id: "critic-loop",
    goal: "Viết lại trang chủ",
    auto_start: true,
  });

  assert.deepEqual(parseSolomonCommand("/solomon code Review hàm thanh toán"), {
    action: "summon",
    team_id: "code-squad",
    goal: "Review hàm thanh toán",
    auto_start: true,
  });

  assert.deepEqual(parseSolomonCommand("/solomon @my-custom-squad Phân tích thị trường"), {
    action: "summon",
    team_id: "my-custom-squad",
    goal: "Phân tích thị trường",
    auto_start: true,
  });

  assert.deepEqual(parseSolomonCommand("/solomon plan @code-squad Kiến trúc microservices"), {
    action: "summon",
    team_id: "code-squad",
    goal: "Kiến trúc microservices",
    auto_start: false,
  });

  assert.deepEqual(parseSolomonCommand("/solomon plan Lên lộ trình Q4"), {
    action: "summon",
    goal: "Lên lộ trình Q4",
    auto_start: false,
  });

  assert.deepEqual(parseSolomonCommand("/solomon studio"), { action: "studio" });
  assert.deepEqual(parseSolomonCommand("/solomon canvas @devils-council"), {
    action: "studio",
    team_id: "devils-council",
  });
  assert.deepEqual(parseSolomonCommand("/solomon teams"), { action: "teams" });
  assert.deepEqual(parseSolomonCommand("/solomon view run-123"), { action: "view", run_id: "run-123" });
  assert.deepEqual(parseSolomonCommand("/solomon stop"), { action: "stop" });
  assert.deepEqual(parseSolomonCommand("/solomon forget"), { action: "forget" });
  assert.deepEqual(parseSolomonCommand("/solomon forget FinTrack"), {
    action: "forget",
    topic: "FinTrack",
  });
  assert.deepEqual(parseSolomonCommand("/solomon memory"), { action: "memory" });
  assert.deepEqual(parseSolomonCommand("/solomon memory FinTrack"), {
    action: "memory",
    topic: "FinTrack",
  });
  assert.deepEqual(parseSolomonCommand("/solomon explore Thiết kế cache phân tán"), {
    action: "summon",
    team_id: "deep-explore",
    goal: "Thiết kế cache phân tán",
    auto_start: true,
  });

  // Codex `$solomon` skill invocation syntax
  assert.deepEqual(parseSolomonCommand("$solomon"), { action: "help" });
  assert.deepEqual(parseSolomonCommand("$solomon debate Postgres vs SQLite"), {
    action: "summon",
    team_id: "devils-council",
    goal: "Postgres vs SQLite",
    auto_start: true,
  });
  assert.deepEqual(parseSolomonCommand("$solomon studio"), { action: "studio" });
});

test("buildSlashPromptMessage generates clear MCP tool instructions", () => {
  const debateMsg = buildSlashPromptMessage("/solomon debate Có nên tách monolith?");
  assert.match(debateMsg, /summon_stage/);
  assert.match(debateMsg, /team_id="devils-council"/);
  assert.match(debateMsg, /Có nên tách monolith\?/);

  const planMsg = buildSlashPromptMessage("/solomon plan Tạo spec tính năng");
  assert.match(planMsg, /auto_start=false/);

  const studioMsg = buildSlashPromptMessage("/solomon studio");
  assert.match(studioMsg, /open_studio/);

  const helpMsg = buildSlashPromptMessage("");
  assert.match(helpMsg, /\/solomon debate/);
});
