import assert from "node:assert/strict";
import test from "node:test";
import { buildSlashPromptMessage, parseSolomonCommand } from "../src/slash.mjs";

test("parseSolomonCommand routes /solomon, @solomon, $solomon with preview-first default (auto_start: false) and /solomon now for immediate run", () => {
  assert.deepEqual(parseSolomonCommand(""), { action: "help" });
  assert.deepEqual(parseSolomonCommand("/solomon"), { action: "help" });
  assert.deepEqual(parseSolomonCommand("@solomon"), { action: "help" });
  assert.deepEqual(parseSolomonCommand("/solomon help"), { action: "help" });

  assert.deepEqual(parseSolomonCommand("/solomon create"), { action: "create" });
  assert.deepEqual(parseSolomonCommand("@solomon create 3-agent PR review workflow"), {
    action: "create",
    description: "3-agent PR review workflow",
  });
  assert.deepEqual(parseSolomonCommand("/solomon setup Debate team for architecture"), {
    action: "create",
    description: "Debate team for architecture",
  });
  assert.deepEqual(parseSolomonCommand("/solomon install Writer and Editor loop"), {
    action: "create",
    description: "Writer and Editor loop",
  });

  // Preview-first by default (`auto_start: false`)
  assert.deepEqual(parseSolomonCommand("/solomon Thiết kế API auth"), {
    action: "summon",
    goal: "Thiết kế API auth",
    auto_start: false,
  });

  assert.deepEqual(parseSolomonCommand("@solomon Thiết kế API auth"), {
    action: "summon",
    goal: "Thiết kế API auth",
    auto_start: false,
  });

  assert.deepEqual(parseSolomonCommand("/solomon debate Node hay Go?"), {
    action: "summon",
    mode: "debate",
    goal: "Node hay Go?",
    auto_start: false,
  });

  assert.deepEqual(parseSolomonCommand("loop Viết lại trang chủ"), {
    action: "summon",
    mode: "critic_loop",
    goal: "Viết lại trang chủ",
    auto_start: false,
  });

  assert.deepEqual(parseSolomonCommand("/solomon graph Analyze market and competitors"), {
    action: "summon",
    mode: "graph",
    goal: "Analyze market and competitors",
    auto_start: false,
  });

  assert.deepEqual(parseSolomonCommand("/solomon router Optimize database queries"), {
    action: "summon",
    mode: "auto_router",
    goal: "Optimize database queries",
    auto_start: false,
  });

  assert.deepEqual(parseSolomonCommand("/solomon @my-custom-squad Phân tích thị trường"), {
    action: "summon",
    team_id: "my-custom-squad",
    goal: "Phân tích thị trường",
    auto_start: false,
  });

  // Explicit immediate execution alias via `now` / `run`
  assert.deepEqual(parseSolomonCommand("/solomon now Thiết kế API auth"), {
    action: "summon",
    goal: "Thiết kế API auth",
    auto_start: true,
  });
  assert.deepEqual(parseSolomonCommand("@solomon run debate Node vs Go"), {
    action: "summon",
    mode: "debate",
    goal: "Node vs Go",
    auto_start: true,
  });

  // Explicit preview-before-run opt-in via `plan`
  assert.deepEqual(parseSolomonCommand("/solomon plan @my-squad Kiến trúc microservices"), {
    action: "summon",
    team_id: "my-squad",
    goal: "Kiến trúc microservices",
    auto_start: false,
  });

  assert.deepEqual(parseSolomonCommand("/solomon plan debate Postgres vs SQLite"), {
    action: "summon",
    mode: "debate",
    goal: "Postgres vs SQLite",
    auto_start: false,
  });

  assert.deepEqual(parseSolomonCommand("/solomon plan Lên lộ trình Q4"), {
    action: "summon",
    goal: "Lên lộ trình Q4",
    auto_start: false,
  });

  assert.deepEqual(parseSolomonCommand("/solomon studio"), { action: "studio" });
  assert.deepEqual(parseSolomonCommand("@solomon canvas @my-squad"), {
    action: "studio",
    team_id: "my-squad",
  });
  assert.deepEqual(parseSolomonCommand("/solomon teams"), { action: "teams" });
  assert.deepEqual(parseSolomonCommand("/solomon workflows"), { action: "teams" });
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
    mode: "explore_prune",
    goal: "Thiết kế cache phân tán",
    auto_start: false,
  });

  // Bare mode with no goal routes to chat workflow creation for that mode
  assert.deepEqual(parseSolomonCommand("/solomon debate"), { action: "create", mode: "debate" });

  // Codex `$solomon` skill invocation syntax
  assert.deepEqual(parseSolomonCommand("$solomon"), { action: "help" });
  assert.deepEqual(parseSolomonCommand("$solomon debate Postgres vs SQLite"), {
    action: "summon",
    mode: "debate",
    goal: "Postgres vs SQLite",
    auto_start: false,
  });
  assert.deepEqual(parseSolomonCommand("$solomon studio"), { action: "studio" });
});

test("buildSlashPromptMessage generates preview-first MCP instructions by default and immediate run for /solomon now", () => {
  const createMsg = buildSlashPromptMessage("/solomon create 3-agent PR review workflow");
  assert.match(createMsg, /save_team/);
  assert.match(createMsg, /3-agent PR review workflow/);

  const adHocGoal = buildSlashPromptMessage("@solomon Design a rate limiter", []);
  assert.match(adHocGoal, /custom_agents/);
  assert.match(adHocGoal, /auto_start=false/);
  assert.match(adHocGoal, /do NOT run `step_complete` yet/i);
  assert.match(adHocGoal, /NEVER call `save_team` automatically/);
  assert.match(adHocGoal, /user_confirmed: true/);

  const immediateGoal = buildSlashPromptMessage("/solomon now Design a rate limiter", []);
  assert.match(immediateGoal, /auto_start=true/);
  assert.match(immediateGoal, /immediately execute active waves/i);

  const withInstalled = buildSlashPromptMessage("/solomon Design a rate limiter", [
    { id: "eng-squad", name: "Engineering Squad", mode: "pipeline" },
  ]);
  assert.match(withInstalled, /summon_stage/);
  assert.match(withInstalled, /auto_start=false/);
  assert.doesNotMatch(withInstalled, /No workflows are installed yet/);

  const debateMsg = buildSlashPromptMessage("/solomon debate Có nên tách monolith?", []);
  assert.match(debateMsg, /summon_stage/);
  assert.match(debateMsg, /mode="debate"/);
  assert.match(debateMsg, /custom_agents/);
  assert.match(debateMsg, /auto_start=false/);
  assert.match(debateMsg, /Có nên tách monolith\?/);

  const planMsg = buildSlashPromptMessage("/solomon plan Tạo spec tính năng", []);
  assert.match(planMsg, /auto_start=false/);
  assert.match(planMsg, /do NOT run `step_complete` yet/i);

  const studioMsg = buildSlashPromptMessage("/solomon studio");
  assert.match(studioMsg, /open_studio/);

  const helpMsg = buildSlashPromptMessage("", []);
  assert.match(helpMsg, /\/solomon create/);
  assert.match(helpMsg, /@solomon/);
  assert.match(helpMsg, /\/solomon debate/);
  assert.match(helpMsg, /none yet/i);
});
