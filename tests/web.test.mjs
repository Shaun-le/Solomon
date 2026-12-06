import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { StageEngine } from "../src/engine.mjs";
import { SolomonStore } from "../src/store.mjs";
import { createWebStageHandler, startWebStage } from "../src/web.mjs";

async function invokeHandler(handler, { method = "GET", url = "/", headers = {}, body } = {}) {
  const req = new EventEmitter();
  req.method = method;
  req.url = url;
  req.headers = { host: "127.0.0.1:4747", ...headers };
  req.destroy = () => {};

  const out = { status: 200, headers: {}, text: "" };
  const res = {
    writeHead(status, h = {}) {
      out.status = status;
      out.headers = h;
    },
    end(chunk = "") {
      out.text += Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk);
    },
  };

  const pending = handler(req, res);
  if (body !== undefined) {
    req.emit("data", Buffer.from(JSON.stringify(body), "utf8"));
  }
  req.emit("end");
  await pending;
  return out;
}

function httpRequest({ port, method = "GET", reqPath = "/", headers = {}, body }) {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? JSON.stringify(body) : null;
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        method,
        path: reqPath,
        headers: {
          ...(payload
            ? {
                "Content-Type": "application/json",
                "Content-Length": Buffer.byteLength(payload),
              }
            : {}),
          ...headers,
        },
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            text: Buffer.concat(chunks).toString("utf8"),
          });
        });
      }
    );
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

test("Local Web Stage handler serves UI, syncs live runs across processes, and enforces localhost security", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "solomon-web-handler-"));
  try {
    const { handler } = createWebStageHandler({ dataDir: dir, getPort: () => 4747 });

    const health = await invokeHandler(handler, { url: "/healthz" });
    assert.equal(health.status, 200);
    assert.equal(JSON.parse(health.text).ok, true);

    const index = await invokeHandler(handler, { url: "/" });
    assert.equal(index.status, 200);
    assert.match(index.text, /<iframe id="stageFrame" src="\/stage\.html"/);
    assert.match(index.text, /frame\.style\.height = Math\.ceil\(h\) \+ "px"/);
    const scriptMatch = index.text.match(/<script>([\s\S]*?)<\/script>/);
    assert.ok(scriptMatch, "wrapper HTML must contain an inline <script> block");
    assert.doesNotThrow(() => new Function(scriptMatch[1]), "wrapper script must be valid JS");

    const stage = await invokeHandler(handler, { url: "/stage.html" });
    assert.equal(stage.status, 200);
    assert.match(stage.text, /ui\/initialize/);
    assert.match(stage.text, /data-ready-brief/);
    assert.doesNotMatch(stage.text, /I clicked Run on the Solomon stage/);
    assert.doesNotMatch(stage.text, /Tôi đã bấm Run trên sân khấu Solomon/);
    const stageScriptMatch = stage.text.match(/<script>([\s\S]*?)<\/script>/);
    assert.ok(stageScriptMatch, "stage.html must contain an inline <script> block");
    assert.doesNotThrow(() => new Function(stageScriptMatch[1]), "stage.html script must be valid JS");

    // Simulate a separate Codex CLI MCP process creating a workflow & starting a run
    const cliStore = new SolomonStore({ dataDir: dir });
    cliStore.saveTeam({
      id: "debate-council",
      name: "Debate Council",
      mode: "debate",
      agents: [
        { id: "pro", name: "Advocate", role: "Pro", prompt: "Argue for option A." },
        { id: "con", name: "Skeptic", role: "Con", prompt: "Argue against option A." },
        { id: "chair", name: "Chair", role: "Chair", is_synthesizer: true, prompt: "Synthesize." },
      ],
    });
    const cliEngine = new StageEngine(cliStore);
    const { run } = cliEngine.startRun({ goal: "Evaluate Rust vs Go", team_id: "debate-council" });

    // Web Stage RPC fetches live run state from disk
    const stateResp = await invokeHandler(handler, {
      method: "POST",
      url: "/api/rpc",
      headers: { origin: "http://127.0.0.1:4747" },
      body: { name: "get_stage_state", arguments: { tab: "stage" } },
    });
    assert.equal(stateResp.status, 200);
    const stateJson = JSON.parse(stateResp.text);
    assert.equal(stateJson.structuredContent.run.run_id, run.run_id);
    assert.equal(stateJson.structuredContent.run.team.id, "debate-council");

    // Security: disallowed tool rejected
    const forbiddenTool = await invokeHandler(handler, {
      method: "POST",
      url: "/api/rpc",
      headers: { origin: "http://127.0.0.1:4747" },
      body: { name: "forget_memory", arguments: {} },
    });
    assert.equal(forbiddenTool.status, 403);

    // Security: cross-origin rejected
    const badOrigin = await invokeHandler(handler, {
      method: "POST",
      url: "/api/rpc",
      headers: { origin: "https://evil.example" },
      body: { name: "get_stage_state", arguments: {} },
    });
    assert.equal(badOrigin.status, 403);

    // Security: DNS rebinding host header rejected
    const badHost = await invokeHandler(handler, {
      url: "/healthz",
      headers: { host: "evil.example:4747" },
    });
    assert.equal(badHost.status, 403);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("startWebStage binds loopback HTTP server cleanly", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "solomon-web-net-"));
  let web = null;
  try {
    web = await startWebStage({ port: 0, dataDir: dir, openBrowser: false, quiet: true });
    assert.ok(web.port > 0);
    assert.match(web.url, /^http:\/\/127\.0\.0\.1:\d+$/);
    try {
      const health = await httpRequest({ port: web.port, reqPath: "/healthz" });
      assert.equal(health.status, 200);
      assert.equal(JSON.parse(health.text).ok, true);
    } catch (err) {
      if (err && (err.code === "EPERM" || err.code === "EACCES")) {
        t.skip("Loopback TCP client connect is blocked in this sandbox");
        return;
      }
      throw err;
    }
  } catch (err) {
    if (err && (err.code === "EPERM" || err.code === "EACCES")) {
      t.skip("Loopback socket bind is blocked in this sandbox");
      return;
    }
    throw err;
  } finally {
    if (web) await web.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
