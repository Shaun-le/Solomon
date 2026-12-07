import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { resolveExecutionStrategy, StageEngine } from "../src/engine.mjs";
import { createProtocolHandler, STAGE_MIME, STAGE_URI } from "../src/protocol.mjs";
import { SolomonStore } from "../src/store.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("MCP protocol exposes tools, prompts, mandatory workflow confirmation instructions, and valid MCP App HTML", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "solomon-proto-"));
  try {
    const store = new SolomonStore({ dataDir: dir });
    const engine = new StageEngine(store);
    const proto = createProtocolHandler({ store, engine });

    const init = await proto.handleMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-11-25" },
    });
    assert.equal(init.result.serverInfo.name, "solomon");
    assert.match(init.result.instructions, /AUTO-STAGE MODE = MANUAL \(default\)/);
    assert.match(init.result.instructions, /MANDATORY WORKFLOW CONFIRMATION BEFORE RUNNING/);
    assert.match(init.result.instructions, /LANGUAGE MATCHING/);

    const listed = await proto.handleMessage({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    const tools = listed.result.tools;
    const summon = tools.find((t) => t.name === "summon_stage");
    const startStage = tools.find((t) => t.name === "start_stage_run");
    const updateRunTeam = tools.find((t) => t.name === "update_run_team");
    const viewStage = tools.find((t) => t.name === "view_stage");
    const openStudio = tools.find((t) => t.name === "open_studio");
    const stateTool = tools.find((t) => t.name === "get_stage_state");
    assert.equal(summon.inputSchema.properties.auto_start, undefined, "summon_stage must not expose auto_start bypass");
    assert.ok(startStage.inputSchema.properties.user_confirmed, "start_stage_run must expose user_confirmed guard");
    assert.equal(updateRunTeam._meta, undefined, "update_run_team must be callable by chat AI to supplement workflow before Run");
    assert.equal(summon._meta.ui.resourceUri, STAGE_URI);
    assert.equal(summon._meta["com.google.antigravity/ui"], undefined);
    assert.deepEqual(viewStage._meta["com.google.antigravity/ui"].entrypoints, [
      { type: "aux_pane", title: "Solomon Stage" },
      { type: "global", title: "Solomon" },
    ]);
    assert.deepEqual(openStudio._meta["com.google.antigravity/ui"].entrypoints, [
      { type: "aux_pane", title: "Solomon Canvas" },
    ]);
    assert.deepEqual(stateTool._meta.ui.visibility, ["app"]);

    const resRead = await proto.handleMessage({
      jsonrpc: "2.0",
      id: 3,
      method: "resources/read",
      params: { uri: STAGE_URI },
    });
    const html = resRead.result.contents[0].text;
    assert.equal(resRead.result.contents[0].mimeType, STAGE_MIME);
    assert.equal(resRead.result.contents[0]._meta?.ui?.prefersBorder, false);
    assert.match(html, /ui\/initialize/);

    // Verify inline JavaScript inside stage.html parses with zero syntax errors and supports canvas pan/zoom
    const match = html.match(/<script>([\s\S]*?)<\/script>/);
    assert.ok(match, "stage.html must contain an inline <script> block");
    assert.doesNotThrow(() => new Function(match[1]), "stage.html inline script must be valid JS");
    assert.match(html, /addEventListener\("wheel"/);
    assert.match(html, /zoomCanvasAt/);
    assert.match(html, /is-panning/);
    assert.match(html, /data-save-run-wf/);
    assert.match(html, /function applyDraftToCurrentRun\(/);
    assert.match(html, /arg\.user_confirmed = true;/);
    assert.match(html, /arguments:\s*\{\s*run_id:\s*run\.run_id,\s*user_confirmed:\s*true\s*\}/);
    assert.doesNotMatch(html, /\/solomon now/);
    assert.match(html, /save_wf_decline/);
    // Canvas Run must NOT silently call saveDraftTeam() on active runs
    const canvasRunBlock = html.match(/if \(el\.dataset\.canvasRun !== undefined\) \{[\s\S]*?return;\s*\}/);
    assert.ok(canvasRunBlock, "stage.html must handle data-canvas-run");
    assert.doesNotMatch(canvasRunBlock[0], /saveDraftTeam\(/);
    assert.match(canvasRunBlock[0], /applyDraftToCurrentRun\(/);
    // Ensure iframe auto-resize measures #app content height (never documentElement.scrollHeight which can't shrink)
    assert.match(html, /function measureContentHeight\(/);
    assert.doesNotMatch(html, /el\.scrollHeight/);

    // Verify Canvas defaultEdgesForTeam matches engine parallel graph inference (2-wave & 3-wave layered DAGs)
    const defaultEdgesFnMatch = match[1].match(/function defaultEdgesForTeam\(team\) \{[\s\S]*?\n  \}\n\n  function ensureBoundaryEdges/);
    assert.ok(defaultEdgesFnMatch, "stage.html must define defaultEdgesForTeam before ensureBoundaryEdges");
    const defaultEdgesForTeam = new Function(
      "team",
      defaultEdgesFnMatch[0].replace(/\n\n  function ensureBoundaryEdges$/, "") + "\nreturn defaultEdgesForTeam(team);"
    );
    const twoWaveEdges = defaultEdgesForTeam({
      mode: "graph",
      agents: [
        { id: "trend" },
        { id: "revenue" },
        { id: "competition" },
        { id: "strategist" },
      ],
    }).map((e) => `${e.from}->${e.to}`);
    assert.ok(twoWaveEdges.includes("__input__->trend"));
    assert.ok(twoWaveEdges.includes("__input__->revenue"));
    assert.ok(twoWaveEdges.includes("__input__->competition"));
    assert.ok(twoWaveEdges.includes("trend->strategist"));
    assert.ok(twoWaveEdges.includes("revenue->strategist"));
    assert.ok(twoWaveEdges.includes("competition->strategist"));
    assert.ok(twoWaveEdges.includes("strategist->__output__"));
    assert.ok(!twoWaveEdges.includes("trend->revenue"), "parallel graph workers must not be chained sequentially");

    const threeWaveEdges = defaultEdgesForTeam({
      mode: "graph",
      agents: [
        { id: "a" },
        { id: "b" },
        { id: "red-team", is_critic: true },
        { id: "chief", is_synthesizer: true },
      ],
    }).map((e) => `${e.from}->${e.to}`);
    assert.ok(threeWaveEdges.includes("__input__->a"));
    assert.ok(threeWaveEdges.includes("__input__->b"));
    assert.ok(threeWaveEdges.includes("a->red-team"));
    assert.ok(threeWaveEdges.includes("b->red-team"));
    assert.ok(threeWaveEdges.includes("a->chief"));
    assert.ok(threeWaveEdges.includes("b->chief"));
    assert.ok(threeWaveEdges.includes("red-team->chief"));
    assert.ok(threeWaveEdges.includes("chief->__output__"));

    const prompts = await proto.handleMessage({ jsonrpc: "2.0", id: 4, method: "prompts/list" });
    assert.equal(prompts.result.prompts[0].name, "solomon");
    assert.ok(prompts.result.prompts.some((p) => p.name === "create-workflow"));
    assert.ok(prompts.result.prompts.some((p) => p.name === "studio"));
    assert.ok(prompts.result.prompts.some((p) => p.name === "debate"));
    assert.match(init.result.instructions, /ZERO PRE-INSTALLED WORKFLOWS/);
    assert.match(init.result.instructions, /DEEP GRAPH ARCHITECTURE/);
    assert.match(init.result.instructions, /EXPLICIT COMMANDS \(`\/solomon` \/ `@solomon` \/ `\$solomon`\)/);

    const slashPrompt = await proto.handleMessage({
      jsonrpc: "2.0",
      id: 5,
      method: "prompts/get",
      params: { name: "solomon", arguments: { command: "debate Node vs Go" } },
    });
    assert.match(slashPrompt.result.messages[0].content.text, /mode="debate"/);
    assert.match(slashPrompt.result.messages[0].content.text, /custom_agents/);
    assert.match(slashPrompt.result.messages[0].content.text, /Node vs Go/);

    // Fresh install has 0 workflows; summon_stage without custom_agents returns actionable error
    const emptyTeams = await proto.handleMessage({
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: { name: "list_teams", arguments: {} },
    });
    assert.equal(emptyTeams.result.structuredContent.teams.length, 0);

    const noTeamErr = await proto.handleMessage({
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: { name: "summon_stage", arguments: { goal: "Missing team check" } },
    });
    assert.equal(noTeamErr.result.isError, true);
    assert.match(noTeamErr.result.content[0].text, /custom_agents/);
    assert.match(noTeamErr.result.content[0].text, /save_team/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("stdio server enforces mandatory workflow confirmation, chat supplementation, and user_confirmed Run guard", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "solomon-stdio-"));
  const entry = fs.existsSync(path.join(root, "server", "index.mjs"))
    ? path.join(root, "server", "index.mjs")
    : path.join(root, "src", "index.mjs");
  let child = null;

  try {
    child = spawn(process.execPath, [entry], {
      env: { ...process.env, SOLOMON_HOME: dir },
      stdio: ["pipe", "pipe", "pipe"],
    });

    const responses = [];
    let buffer = "";
    child.stdout.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      let idx;
      while ((idx = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        if (line) responses.push(JSON.parse(line));
      }
    });

    const sendAndWait = (msg, expectedCount) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Timeout waiting for response #${expectedCount}`)), 5000);
        const check = setInterval(() => {
          if (responses.length >= expectedCount) {
            clearInterval(check);
            clearTimeout(timer);
            resolve(responses[expectedCount - 1]);
          }
        }, 15);
        child.stdin.write(JSON.stringify(msg) + "\n");
      });

    const r1 = await sendAndWait({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }, 1);
    assert.equal(r1.result.serverInfo.name, "solomon");

    // Default summon_stage (auto_start omitted) opens in `ready` preview state showing workflow overview
    const r2 = await sendAndWait(
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "summon_stage",
          arguments: {
            goal: "Test stdio stage in English",
            custom_agents: [
              { id: "analyst", name: "Analyst", role: "Analyst", prompt: "Analyze the goal." },
              { id: "critic", name: "Critic", role: "Critic", prompt: "Critique the analysis." },
            ],
          },
        },
      },
      2
    );
    assert.equal(r2.result.structuredContent.run.team.id, "ad-hoc");
    assert.equal(r2.result.structuredContent.run.status, "ready");
    assert.equal(r2.result.structuredContent.run.language, "en");
    assert.equal(r2.result.structuredContent.current_brief, null);
    assert.equal(r2.result.structuredContent.require_workflow_confirmation, true);
    assert.match(r2.result.content[0].text, /PROPOSED MULTI-AGENT SQUAD/);
    assert.match(r2.result.content[0].text, /WORKFLOW CONFIRMATION REQUIRED/);

    // Premature start_stage_run without user_confirmed: true is blocked while status === "ready"
    const r2Blocked = await sendAndWait(
      {
        jsonrpc: "2.0",
        id: 20,
        method: "tools/call",
        params: {
          name: "start_stage_run",
          arguments: { run_id: r2.result.structuredContent.run.run_id },
        },
      },
      3
    );
    assert.equal(r2Blocked.result.isError, true);
    assert.match(r2Blocked.result.content[0].text, /WORKFLOW CONFIRMATION REQUIRED/);

    // User supplements extra constraint & adds a 3rd agent before clicking Run via update_run_team
    const supplementedTeam = structuredClone(r2.result.structuredContent.run.team);
    supplementedTeam.agents.push({
      id: "security",
      name: "Security",
      role: "Security Auditor",
      prompt: "Audit security threats.",
    });
    const r2Updated = await sendAndWait(
      {
        jsonrpc: "2.0",
        id: 201,
        method: "tools/call",
        params: {
          name: "update_run_team",
          arguments: {
            run_id: r2.result.structuredContent.run.run_id,
            team: supplementedTeam,
            context: "Keep latency under 50ms.",
          },
        },
      },
      4
    );
    assert.equal(r2Updated.result.structuredContent.run.status, "ready");
    assert.equal(r2Updated.result.structuredContent.run.team.agents.length, 3);
    assert.equal(r2Updated.result.structuredContent.run.context, "Keep latency under 50ms.");

    // Clicking Run calls start_stage_run with user_confirmed: true -> activates Agent #1 with English brief & supplemented context
    const r2Run = await sendAndWait(
      {
        jsonrpc: "2.0",
        id: 21,
        method: "tools/call",
        params: {
          name: "start_stage_run",
          arguments: { run_id: r2.result.structuredContent.run.run_id, user_confirmed: true },
        },
      },
      5
    );
    assert.equal(r2Run.result.structuredContent.run.status, "running");
    assert.equal(r2Run.result.structuredContent.current_brief.agent_id, "analyst");
    assert.equal(r2Run.result.structuredContent.current_brief.language, "en");
    assert.equal(r2Run.result.structuredContent.current_brief.context, "Keep latency under 50ms.");

    // save_team without explicit user_confirmed: true must be rejected without saving
    const r3Denied = await sendAndWait(
      {
        jsonrpc: "2.0",
        id: 30,
        method: "tools/call",
        params: {
          name: "save_team",
          arguments: {
            id: "my-trio",
            name: "My Trio",
            mode: "pipeline",
            agents: [
              { id: "planner", name: "Planner", role: "Planner", prompt: "Plan the work." },
              { id: "reviewer", name: "Reviewer", role: "Reviewer", prompt: "Review the plan." },
            ],
          },
        },
      },
      6
    );
    assert.equal(r3Denied.result.isError, true);
    assert.match(r3Denied.result.content[0].text, /CONFIRMATION REQUIRED|XÁC NHẬN RÕ RÀNG/);

    // Creating a workflow via chat (save_team with user_confirmed: true) makes it the default for subsequent summon_stage calls
    const r3 = await sendAndWait(
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "save_team",
          arguments: {
            id: "my-trio",
            name: "My Trio",
            mode: "pipeline",
            user_confirmed: true,
            agents: [
              { id: "planner", name: "Planner", role: "Planner", prompt: "Plan the work." },
              { id: "reviewer", name: "Reviewer", role: "Reviewer", prompt: "Review the plan." },
            ],
          },
        },
      },
      7
    );
    assert.equal(r3.result.structuredContent.team.id, "my-trio");

    // Even if a caller passes legacy auto_start: true, summon_stage MUST still open in `ready` state awaiting workflow confirmation
    const r4 = await sendAndWait(
      {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: {
          name: "summon_stage",
          arguments: { goal: "Run saved default workflow", auto_start: true },
        },
      },
      8
    );
    assert.equal(r4.result.structuredContent.run.team.id, "my-trio");
    assert.equal(r4.result.structuredContent.run.status, "ready");
    assert.equal(r4.result.structuredContent.current_brief, null);
    assert.equal(r4.result.structuredContent.require_workflow_confirmation, true);
  } finally {
    if (child && !child.killed) {
      child.stdin.end();
      child.kill("SIGTERM");
      await new Promise((resolve) => child.once("exit", resolve));
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("StageEngine syncDisk reloads live updates written by a separate MCP process", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "solomon-disksync-"));
  try {
    const cliStore = new SolomonStore({ dataDir: dir });
    const cliEngine = new StageEngine(cliStore);

    const webStore = new SolomonStore({ dataDir: dir });
    const webEngine = new StageEngine(webStore, { syncDisk: true });

    // Before any run exists
    assert.equal(webEngine.getAppPayload().run, null);

    // Codex CLI process starts an ad-hoc run (no pre-installed workflow needed)
    const { run } = cliEngine.startRun({
      goal: "Compare Bun and Node",
      custom_agents: [
        { id: "analyst", name: "Analyst", role: "Analyst", prompt: "Analyze Bun vs Node." },
        { id: "critic", name: "Critic", role: "Critic", prompt: "Critique the tradeoffs." },
      ],
    });
    const snap1 = webEngine.getAppPayload();
    assert.equal(snap1.run.run_id, run.run_id);
    assert.equal(snap1.run.status, "running");
    assert.equal(snap1.run.active_agent_id, "analyst");

    // Codex CLI process completes first step
    cliEngine.completeStep({
      run_id: run.run_id,
      agent_id: "analyst",
      speech: "Đã phân tích",
      output: "Phân tích Bun vs Node chi tiết.",
    });

    const snap2 = webEngine.getAppPayload();
    assert.equal(snap2.run.agent_states.analyst.status, "done");
    assert.equal(snap2.run.active_agent_id, "critic");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("completed run prompts to save unsaved/modified workflows and skips prompt when already saved unchanged", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "solomon-save-prompt-"));
  try {
    const store = new SolomonStore({ dataDir: dir });
    const engine = new StageEngine(store);
    const proto = createProtocolHandler({ store, engine });

    // 1. Ad-hoc Vietnamese run completes -> prompts user to save workflow
    const s1 = await proto.handleMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "summon_stage",
        arguments: {
          goal: "Đánh giá kiến trúc microservices",
          custom_agents: [
            { id: "a1", name: "Phân tích", role: "Analyst", prompt: "Phân tích." },
            { id: "a2", name: "Tổng hợp", role: "Synthesizer", prompt: "Tổng hợp." },
          ],
        },
      },
    });
    const runId1 = s1.result.structuredContent.run.run_id;
    assert.equal(s1.result.structuredContent.run.status, "ready");
    await proto.handleMessage({
      jsonrpc: "2.0",
      id: 11,
      method: "tools/call",
      params: { name: "start_stage_run", arguments: { run_id: runId1, user_confirmed: true } },
    });
    await proto.handleMessage({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "step_complete", arguments: { run_id: runId1, agent_id: "a1", speech: "Xong", output: "PT." } },
    });
    const done1 = await proto.handleMessage({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "step_complete", arguments: { run_id: runId1, agent_id: "a2", speech: "Xong", output: "TH." } },
    });
    assert.equal(done1.result.structuredContent.status, "completed");
    assert.equal(done1.result.structuredContent.suggest_save_workflow, true);
    assert.equal(done1.result.structuredContent.require_user_confirmation_before_save, true);
    assert.equal(done1.result.structuredContent.save_workflow_reason, "unsaved");
    assert.match(done1.result.content[0].text, /KHÔNG TỰ Ý LƯU WORKFLOW/);
    assert.match(done1.result.content[0].text, /TUYỆT ĐỐI KHÔNG tự ý gọi `save_team`/);

    // Premature save_team with user_confirmed: false (or omitted) is blocked and leaves store empty
    const blockedSave = await proto.handleMessage({
      jsonrpc: "2.0",
      id: 31,
      method: "tools/call",
      params: {
        name: "save_team",
        arguments: {
          name: "Microservices Review",
          user_confirmed: false,
          agents: [
            { id: "a1", name: "Phân tích", role: "Analyst", prompt: "Phân tích." },
            { id: "a2", name: "Tổng hợp", role: "Synthesizer", prompt: "Tổng hợp." },
          ],
        },
      },
    });
    assert.equal(blockedSave.result.isError, true);
    assert.equal(store.listTeams().length, 0);

    // 2. Saved unchanged English workflow completes -> no redundant save prompt
    store.saveTeam({
      id: "saved-pair",
      name: "Saved Pair",
      mode: "pipeline",
      agents: [
        { id: "a1", name: "Analyst", role: "Analyst", prompt: "Analyze." },
        { id: "a2", name: "Synthesizer", role: "Synthesizer", prompt: "Synthesize." },
      ],
    });
    const s2 = await proto.handleMessage({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "summon_stage", arguments: { goal: "Review API design", team_id: "saved-pair" } },
    });
    const runId2 = s2.result.structuredContent.run.run_id;
    await proto.handleMessage({
      jsonrpc: "2.0",
      id: 41,
      method: "tools/call",
      params: { name: "start_stage_run", arguments: { run_id: runId2, user_confirmed: true } },
    });
    await proto.handleMessage({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "step_complete", arguments: { run_id: runId2, agent_id: "a1", speech: "Done", output: "Analysis." } },
    });
    const done2 = await proto.handleMessage({
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: { name: "step_complete", arguments: { run_id: runId2, agent_id: "a2", speech: "Done", output: "Summary." } },
    });
    assert.equal(done2.result.structuredContent.status, "completed");
    assert.equal(done2.result.structuredContent.suggest_save_workflow, false);
    assert.equal(done2.result.structuredContent.require_user_confirmation_before_save, false);
    assert.doesNotMatch(done2.result.content[0].text, /DO NOT AUTO-SAVE/);

    // 3. Saved workflow modified on Canvas (via update_run_team without saving) completes -> asks before saving changes
    const s3 = await proto.handleMessage({
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: { name: "summon_stage", arguments: { goal: "Review API v2", team_id: "saved-pair" } },
    });
    const runId3 = s3.result.structuredContent.run.run_id;
    const editedTeam = structuredClone(s3.result.structuredContent.run.team);
    editedTeam.outfit = "pool";
    await proto.handleMessage({
      jsonrpc: "2.0",
      id: 8,
      method: "tools/call",
      params: { name: "update_run_team", arguments: { run_id: runId3, team: editedTeam } },
    });
    await proto.handleMessage({
      jsonrpc: "2.0",
      id: 9,
      method: "tools/call",
      params: { name: "start_stage_run", arguments: { run_id: runId3, user_confirmed: true } },
    });
    await proto.handleMessage({
      jsonrpc: "2.0",
      id: 10,
      method: "tools/call",
      params: { name: "step_complete", arguments: { run_id: runId3, agent_id: "a1", speech: "Done", output: "Analysis v2." } },
    });
    const done3 = await proto.handleMessage({
      jsonrpc: "2.0",
      id: 11,
      method: "tools/call",
      params: { name: "step_complete", arguments: { run_id: runId3, agent_id: "a2", speech: "Done", output: "Summary v2." } },
    });
    assert.equal(done3.result.structuredContent.status, "completed");
    assert.equal(done3.result.structuredContent.suggest_save_workflow, true);
    assert.equal(done3.result.structuredContent.require_user_confirmation_before_save, true);
    assert.equal(done3.result.structuredContent.save_workflow_reason, "modified");
    assert.match(done3.result.content[0].text, /DO NOT AUTO-SAVE WORKFLOW CHANGES/);
    // Saved workflow on disk remains untouched until the user confirms
    assert.equal(store.getTeam("saved-pair").outfit, "default");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("start_stage_run and cancel_run support optional run_id and keep running output focused", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "solomon-opt-runid-"));
  try {
    const store = new SolomonStore({ dataDir: dir });
    const engine = new StageEngine(store);
    const proto = createProtocolHandler({ store, engine });

    const staged = await proto.handleMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "summon_stage",
        arguments: {
          goal: "Design cache invalidation",
          custom_agents: [
            { id: "arch", name: "Architect", role: "Architect", prompt: "Design caching strategy." },
            { id: "rev", name: "Reviewer", role: "Reviewer", prompt: "Review failure modes." },
          ],
        },
      },
    });
    const runId = staged.result.structuredContent.run.run_id;
    assert.equal(staged.result.structuredContent.run.status, "ready");
    assert.ok(Array.isArray(staged.result.structuredContent.run.execution_waves));

    // Omitting user_confirmed on a ready run is rejected
    const blockedStart = await proto.handleMessage({
      jsonrpc: "2.0",
      id: 19,
      method: "tools/call",
      params: { name: "start_stage_run", arguments: {} },
    });
    assert.equal(blockedStart.result.isError, true);

    // Omitting run_id with user_confirmed: true starts the latest ready run cleanly (used after user confirms / clicks Run)
    const started = await proto.handleMessage({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "start_stage_run", arguments: { user_confirmed: true } },
    });
    assert.equal(started.result.structuredContent.run.run_id, runId);
    assert.equal(started.result.structuredContent.run.status, "running");
    assert.equal(started.result.structuredContent.current_brief.agent_id, "arch");
    assert.match(started.result.content[0].text, /STAGE RUNNING/);

    // Calling start_stage_run again while already running returns active brief idempotently (even if user_confirmed omitted)
    const resumed = await proto.handleMessage({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "start_stage_run", arguments: {} },
    });
    assert.equal(resumed.result.structuredContent.run.run_id, runId);
    assert.equal(resumed.result.structuredContent.current_brief.agent_id, "arch");

    // Omitting run_id cancels the latest run cleanly
    const stopped = await proto.handleMessage({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "cancel_run", arguments: {} },
    });
    assert.equal(stopped.result.structuredContent.run.run_id, runId);
    assert.equal(stopped.result.structuredContent.run.status, "cancelled");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("resolveExecutionStrategy selects parallel subagent conductor for Antigravity, Claude Code, Codex and inline fallback for Claude Desktop", () => {
  const agy = resolveExecutionStrategy({ host: "antigravity" });
  assert.equal(agy.mode, "subagent");
  assert.equal(agy.adapter, "antigravity");
  assert.equal(agy.subagent_tool, "invoke_subagent");

  const ccByHost = resolveExecutionStrategy({ host: "claude-code" });
  assert.equal(ccByHost.mode, "subagent");
  assert.equal(ccByHost.adapter, "claude-code");
  assert.equal(ccByHost.subagent_tool, "Agent");

  // Claude Code detected via MCP initialize clientInfo even when SOLOMON_HOST is unset
  const ccByClient = resolveExecutionStrategy({ host: "", clientName: "claude-code" });
  assert.equal(ccByClient.mode, "subagent");
  assert.equal(ccByClient.adapter, "claude-code");
  assert.equal(ccByClient.subagent_tool, "Agent");

  const codex = resolveExecutionStrategy({ host: "codex" });
  assert.equal(codex.mode, "subagent");
  assert.equal(codex.adapter, "codex");
  assert.equal(codex.subagent_tool, "spawn_agent");

  const desktop = resolveExecutionStrategy({ host: "claude", clientName: "claude-ai" });
  assert.equal(desktop.mode, "inline");
  assert.equal(desktop.adapter, "claude-desktop");
  assert.equal(desktop.supports_subagents, false);

  // Explicit user override works regardless of host
  const forcedInline = resolveExecutionStrategy({ host: "antigravity", settings: { execution_mode: "inline" } });
  assert.equal(forcedInline.mode, "inline");
  const forcedSubagent = resolveExecutionStrategy({ host: "claude", settings: { execution_mode: "subagent" } });
  assert.equal(forcedSubagent.mode, "subagent");
});

test("Subagent Conductor emits isolated subagent_prompts, prevents duplicate sibling spawns, and isolates parallel verifier retries", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "solomon-parallel-conductor-"));
  try {
    const store = new SolomonStore({ dataDir: dir, host: "antigravity" });
    const engine = new StageEngine(store);
    const proto = createProtocolHandler({ store, engine });

    const init = await proto.handleMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-11-25", clientInfo: { name: "antigravity", version: "2.0" } },
    });
    assert.match(init.result.instructions, /PARALLEL SUBAGENT CONDUCTOR \(ANTIGRAVITY/);
    assert.match(init.result.instructions, /invoke_subagent/);
    assert.match(init.result.instructions, /waiting_siblings/);

    const staged = await proto.handleMessage({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "summon_stage",
        arguments: {
          goal: "Build a parallel JSON API module",
          mode: "graph",
          custom_agents: [
            { id: "coder", name: "Coder", role: "Engineer", verify_after: ["code_syntax"], prompt: "Write JS helper." },
            { id: "auditor", name: "Auditor", role: "Security", prompt: "Audit threat model." },
            { id: "lead", name: "Lead", role: "Chair", prompt: "Combine code and audit." },
          ],
          graph: {
            edges: [
              { from: "__input__", to: "coder" },
              { from: "__input__", to: "auditor" },
              { from: "coder", to: "lead" },
              { from: "auditor", to: "lead" },
              { from: "lead", to: "__output__" },
            ],
          },
        },
      },
    });
    const runId = staged.result.structuredContent.run.run_id;
    const started = await proto.handleMessage({
      jsonrpc: "2.0",
      id: 21,
      method: "tools/call",
      params: {
        name: "start_stage_run",
        arguments: { run_id: runId, user_confirmed: true },
      },
    });
    const sc0 = started.result.structuredContent;
    assert.equal(sc0.wave_status, "wave_started");
    assert.equal(sc0.wave.is_parallel, true);
    assert.deepEqual(sc0.wave.total_agent_ids, ["coder", "auditor"]);
    assert.equal(sc0.execution_strategy.adapter, "antigravity");
    assert.equal(sc0.current_brief.parallel_briefs.length, 2);
    assert.equal(sc0.current_brief.isolation.mode, "parallel_subagents");
    assert.equal(sc0.current_brief.isolation.required, true);
    assert.match(started.result.content[0].text, /invoke_subagent/);
    assert.match(started.result.content[0].text, /BEGIN SUBAGENT_PROMPT \(coder\)/);
    assert.match(started.result.content[0].text, /BEGIN SUBAGENT_PROMPT \(auditor\)/);

    // Coder fails deterministic code_syntax verifier -> targeted retry ONLY for coder without leaking into auditor
    const badCode = await proto.handleMessage({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: {
        name: "step_complete",
        arguments: {
          run_id: runId,
          agent_id: "coder",
          speech: "Drafted helper",
          output: "```js\nfunction broken( {\n```",
        },
      },
    });
    const scRetry = badCode.result.structuredContent;
    assert.equal(scRetry.wave_status, "retry_agent");
    assert.equal(scRetry.retry_agent_id, "coder");
    assert.equal(scRetry.current_brief.agent_id, "coder");
    assert.equal(scRetry.current_brief.retry_only, true);
    assert.equal(scRetry.current_brief.parallel_briefs, undefined);
    assert.match(badCode.result.content[0].text, /TARGETED RETRY FOR `coder` ONLY/);

    // Auditor completes while coder is retrying -> wave_status is waiting_siblings (no duplicate spawn!)
    const audDone = await proto.handleMessage({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: {
        name: "step_complete",
        arguments: {
          run_id: runId,
          agent_id: "auditor",
          speech: "Audit complete",
          output: "Secret audit finding XYZ",
        },
      },
    });
    const scWait = audDone.result.structuredContent;
    assert.equal(scWait.wave_status, "waiting_siblings");
    assert.deepEqual(scWait.wave.completed_agent_ids, ["auditor"]);
    assert.deepEqual(scWait.wave.remaining_agent_ids, ["coder"]);
    assert.equal(scWait.current_brief.already_dispatched_siblings, true);
    assert.match(audDone.result.content[0].text, /WAITING FOR SIBLINGS/);
    assert.match(audDone.result.content[0].text, /DO NOT spawn duplicate subagents/);
    // Coder's isolated subagent_prompt must STILL not leak Auditor's sibling output!
    assert.doesNotMatch(scWait.current_brief.subagent_prompt, /Secret audit finding XYZ/);

    // Coder submits valid JS -> wave 0 completes -> advances cleanly to wave 1 (lead) with BOTH handoffs
    const coderFixed = await proto.handleMessage({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: {
        name: "step_complete",
        arguments: {
          run_id: runId,
          agent_id: "coder",
          speech: "Fixed syntax",
          output: "```js\nexport function ok() { return 42; }\n```",
        },
      },
    });
    const scNext = coderFixed.result.structuredContent;
    assert.equal(scNext.wave_status, "next_wave_ready");
    assert.equal(scNext.current_brief.agent_id, "lead");
    assert.equal(scNext.current_brief.prior_handoffs.length, 2);
    assert.match(scNext.current_brief.subagent_prompt, /Secret audit finding XYZ/);
    assert.match(scNext.current_brief.subagent_prompt, /return 42/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("stdio server serializes simultaneous parallel step_complete bursts without losing wave state", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "solomon-stdio-burst-"));
  const entry = fs.existsSync(path.join(root, "server", "index.mjs"))
    ? path.join(root, "server", "index.mjs")
    : path.join(root, "src", "index.mjs");
  let child = null;

  try {
    child = spawn(process.execPath, [entry], {
      env: { ...process.env, SOLOMON_HOME: dir, SOLOMON_HOST: "codex" },
      stdio: ["pipe", "pipe", "pipe"],
    });

    const responses = new Map();
    let buffer = "";
    child.stdout.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      let idx;
      while ((idx = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        if (line) {
          const parsed = JSON.parse(line);
          if (parsed.id !== undefined && parsed.id !== null) responses.set(parsed.id, parsed);
        }
      }
    });

    const waitForIds = (ids) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Timeout waiting for ids ${ids.join(",")}`)), 5000);
        const check = setInterval(() => {
          if (ids.every((id) => responses.has(id))) {
            clearInterval(check);
            clearTimeout(timer);
            resolve(ids.map((id) => responses.get(id)));
          }
        }, 15);
      });

    child.stdin.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-11-25", clientInfo: { name: "codex-cli", version: "1.0" } },
      }) + "\n"
    );
    const [initResp] = await waitForIds([1]);
    assert.match(initResp.result.instructions, /PARALLEL SUBAGENT CONDUCTOR \(CODEX/);

    child.stdin.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "summon_stage",
          arguments: {
            goal: "Parallel burst test",
            mode: "graph",
            custom_agents: [
              { id: "a", name: "Branch A", role: "A", prompt: "Analyze A." },
              { id: "b", name: "Branch B", role: "B", prompt: "Analyze B." },
              { id: "c", name: "Synthesizer", role: "Chair", prompt: "Synthesize A and B." },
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
          },
        },
      }) + "\n"
    );
    const [stageResp] = await waitForIds([2]);
    const runId = stageResp.result.structuredContent.run.run_id;
    assert.equal(stageResp.result.structuredContent.run.status, "ready");
    child.stdin.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 21,
        method: "tools/call",
        params: {
          name: "start_stage_run",
          arguments: { run_id: runId, user_confirmed: true },
        },
      }) + "\n"
    );
    await waitForIds([21]);

    // Fire BOTH parallel step_complete requests back-to-back in a single write burst!
    child.stdin.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "step_complete", arguments: { run_id: runId, agent_id: "b", speech: "Done B", output: "Output B" } },
      }) +
        "\n" +
        JSON.stringify({
          jsonrpc: "2.0",
          id: 4,
          method: "tools/call",
          params: { name: "step_complete", arguments: { run_id: runId, agent_id: "a", speech: "Done A", output: "Output A" } },
        }) +
        "\n"
    );
    const [rB, rA] = await waitForIds([3, 4]);
    assert.equal(rB.result.structuredContent.wave_status, "waiting_siblings");
    assert.equal(rA.result.structuredContent.wave_status, "next_wave_ready");
    assert.equal(rA.result.structuredContent.current_brief.agent_id, "c");
    assert.equal(rA.result.structuredContent.current_brief.prior_handoffs.length, 2);
  } finally {
    if (child && !child.killed) {
      child.stdin.end();
      child.kill("SIGTERM");
      await new Promise((resolve) => child.once("exit", resolve));
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
