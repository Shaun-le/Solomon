import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { StageEngine } from "../src/engine.mjs";
import { createProtocolHandler, STAGE_MIME, STAGE_URI } from "../src/protocol.mjs";
import { SolomonStore } from "../src/store.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("MCP protocol exposes tools, prompts, smart instructions, and valid MCP App HTML", async () => {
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
    assert.match(init.result.instructions, /AUTO-STAGE MODE = SMART/);

    const listed = await proto.handleMessage({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    const tools = listed.result.tools;
    const summon = tools.find((t) => t.name === "summon_stage");
    const viewStage = tools.find((t) => t.name === "view_stage");
    const openStudio = tools.find((t) => t.name === "open_studio");
    const stateTool = tools.find((t) => t.name === "get_stage_state");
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
    assert.match(html, /ui\/initialize/);

    // Verify inline JavaScript inside stage.html parses with zero syntax errors
    const match = html.match(/<script>([\s\S]*?)<\/script>/);
    assert.ok(match, "stage.html must contain an inline <script> block");
    assert.doesNotThrow(() => new Function(match[1]), "stage.html inline script must be valid JS");

    const prompts = await proto.handleMessage({ jsonrpc: "2.0", id: 4, method: "prompts/list" });
    assert.equal(prompts.result.prompts[0].name, "solomon");
    assert.ok(prompts.result.prompts.some((p) => p.name === "create-workflow"));
    assert.ok(prompts.result.prompts.some((p) => p.name === "studio"));
    assert.ok(prompts.result.prompts.some((p) => p.name === "debate"));
    assert.match(init.result.instructions, /ZERO PRE-INSTALLED WORKFLOWS/);
    assert.match(init.result.instructions, /SLASH COMMANDS \(`\/solomon`\)/);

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

test("stdio server handles end-to-end JSON-RPC session", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "solomon-stdio-"));
  const entry = fs.existsSync(path.join(root, "server", "index.mjs"))
    ? path.join(root, "server", "index.mjs")
    : path.join(root, "src", "index.mjs");

  try {
    const child = spawn(process.execPath, [entry], {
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

    // With zero pre-installed workflows, ad-hoc custom_agents works immediately over stdio
    const r2 = await sendAndWait(
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "summon_stage",
          arguments: {
            goal: "Test stdio stage",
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
    assert.equal(r2.result.structuredContent.current_brief.agent_id, "analyst");

    // Creating a workflow via chat (save_team) makes it the default for subsequent summon_stage calls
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
            agents: [
              { id: "planner", name: "Planner", role: "Planner", prompt: "Plan the work." },
              { id: "reviewer", name: "Reviewer", role: "Reviewer", prompt: "Review the plan." },
            ],
          },
        },
      },
      3
    );
    assert.equal(r3.result.structuredContent.team.id, "my-trio");

    const r4 = await sendAndWait(
      {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "summon_stage", arguments: { goal: "Run saved default workflow" } },
      },
      4
    );
    assert.equal(r4.result.structuredContent.run.team.id, "my-trio");
    assert.equal(r4.result.structuredContent.current_brief.agent_id, "planner");

    child.stdin.end();
    await new Promise((resolve) => child.on("exit", resolve));
  } finally {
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
