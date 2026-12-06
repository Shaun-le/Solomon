import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { StageEngine } from "./engine.mjs";
import { createProtocolHandler, SERVER_VERSION } from "./protocol.mjs";
import { SolomonStore } from "./store.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const MAX_BODY_BYTES = 1024 * 1024;
const ALLOWED_WEB_TOOLS = new Set([
  "get_stage_state",
  "list_teams",
  "save_team",
  "duplicate_team",
  "delete_team",
  "set_settings",
  "update_run_team",
  "start_stage_run",
  "cancel_run",
  "approve_gate",
]);

function resolveStageHtml(overridePath) {
  const candidates = [
    overridePath,
    path.join(__dirname, "stage.html"),
    path.join(__dirname, "ui", "stage.html"),
  ].filter(Boolean);
  for (const file of candidates) {
    if (fs.existsSync(file)) return fs.readFileSync(file, "utf8");
  }
  throw new Error("Solomon stage.html not found.");
}

function isAllowedHostHeader(hostHeader) {
  if (!hostHeader) return false;
  const h = String(hostHeader).trim().toLowerCase();
  return (
    h === "localhost" ||
    h.startsWith("localhost:") ||
    h === "127.0.0.1" ||
    h.startsWith("127.0.0.1:") ||
    h === "[::1]" ||
    h.startsWith("[::1]:")
  );
}

function isAllowedOriginHeader(originHeader, actualPort) {
  if (!originHeader) return true;
  const o = String(originHeader).trim().toLowerCase();
  return (
    o === `http://127.0.0.1:${actualPort}` ||
    o === `http://localhost:${actualPort}` ||
    o === `http://[::1]:${actualPort}`
  );
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("Payload too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8").trim();
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function buildWrapperHtml({ dataDir }) {
  const escapedDir = String(dataDir || "~/.solomon").replace(/[<>&"']/g, (c) => ({
    "<": "&lt;",
    ">": "&gt;",
    "&": "&amp;",
    '"': "&quot;",
    "'": "&#39;",
  })[c]);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>solomon. — Live Stage</title>
<style>
  :root {
    --bg: #f6f6f4;
    --panel: #ffffff;
    --border: rgba(20, 20, 24, 0.10);
    --text: #18181b;
    --muted: #71717a;
    --accent: #5b5be6;
    --ok: #16a34a;
  }
  :root[data-theme="dark"] {
    --bg: #111216;
    --panel: #191a20;
    --border: rgba(255, 255, 255, 0.10);
    --text: #f4f4f5;
    --muted: #a1a1aa;
    --accent: #818cf8;
    --ok: #4ade80;
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    background: var(--bg);
    color: var(--text);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    overflow: hidden;
  }
  .shell {
    display: flex;
    flex-direction: column;
    height: 100vh;
    width: 100vw;
  }
  .bar {
    height: 40px;
    padding: 0 14px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    background: var(--panel);
    border-bottom: 1px solid var(--border);
    font-size: 12px;
    flex-shrink: 0;
  }
  .bar-left, .bar-right {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--ok);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--ok) 22%, transparent);
    flex-shrink: 0;
  }
  .title { font-weight: 700; letter-spacing: -0.02em; }
  .meta {
    color: var(--muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .btn {
    appearance: none;
    border: 1px solid var(--border);
    background: transparent;
    color: var(--text);
    border-radius: 7px;
    padding: 4px 10px;
    font-size: 11.5px;
    font-weight: 500;
    cursor: pointer;
  }
  .btn:hover { background: color-mix(in srgb, var(--text) 6%, transparent); }
  .btn-accent {
    background: var(--accent);
    color: #fff;
    border-color: transparent;
  }
  .btn-accent:hover { filter: brightness(1.06); background: var(--accent); }
  .frame-wrap {
    flex: 1;
    min-height: 0;
    display: flex;
    justify-content: center;
    align-items: flex-start;
    padding: 14px;
    overflow: auto;
  }
  iframe {
    width: 100%;
    max-width: 976px;
    height: 260px;
    border: 0;
    background: transparent;
  }
  .prompt-bar {
    display: none;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 8px 14px;
    background: var(--panel);
    border-top: 1px solid var(--border);
    font-size: 12px;
  }
  .prompt-bar.show { display: flex; }
  .prompt-text {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--muted);
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 11.5px;
  }
</style>
</head>
<body>
<div class="shell">
  <div class="bar">
    <div class="bar-left">
      <span class="dot" title="Connected"></span>
      <span class="title">solomon.</span>
      <span class="meta">Local Web Stage · Live sync (${escapedDir})</span>
    </div>
    <div class="bar-right">
      <button class="btn" id="themeBtn" type="button">Theme</button>
    </div>
  </div>
  <div class="frame-wrap">
    <iframe id="stageFrame" src="/stage.html" title="Solomon Multi-Agent Stage"></iframe>
  </div>
  <div class="prompt-bar" id="promptBar">
    <span class="prompt-text" id="promptText"></span>
    <button class="btn btn-accent" id="copyBtn" type="button">Copy for CLI</button>
    <button class="btn" id="closePromptBtn" type="button">Dismiss</button>
  </div>
</div>
<script>
(() => {
  const frame = document.getElementById("stageFrame");
  const themeBtn = document.getElementById("themeBtn");
  const promptBar = document.getElementById("promptBar");
  const promptText = document.getElementById("promptText");
  const copyBtn = document.getElementById("copyBtn");
  const closePromptBtn = document.getElementById("closePromptBtn");

  const mq = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)");
  let currentTheme = mq && mq.matches ? "dark" : "light";
  let lastPrompt = "";

  function applyTheme(next) {
    currentTheme = next === "dark" ? "dark" : "light";
    document.documentElement.dataset.theme = currentTheme;
    themeBtn.textContent = currentTheme === "dark" ? "Light" : "Dark";
    if (frame.contentWindow) {
      frame.contentWindow.postMessage({
        jsonrpc: "2.0",
        method: "ui/notifications/host-context-changed",
        params: { theme: currentTheme, followLatest: true },
      }, window.location.origin);
    }
  }

  themeBtn.addEventListener("click", () => applyTheme(currentTheme === "dark" ? "light" : "dark"));
  if (mq && mq.addEventListener) {
    mq.addEventListener("change", (ev) => applyTheme(ev.matches ? "dark" : "light"));
  }
  applyTheme(currentTheme);

  function showCopyPrompt(text) {
    lastPrompt = String(text || "").trim();
    if (!lastPrompt) return;
    promptText.textContent = lastPrompt;
    copyBtn.textContent = "Copy for CLI";
    promptBar.classList.add("show");
  }

  copyBtn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(lastPrompt);
      copyBtn.textContent = "Copied!";
    } catch {
      copyBtn.textContent = "Select & copy";
    }
  });
  closePromptBtn.addEventListener("click", () => promptBar.classList.remove("show"));

  function reply(id, result, error) {
    if (!frame.contentWindow || id === undefined || id === null) return;
    frame.contentWindow.postMessage(
      error
        ? { jsonrpc: "2.0", id, error }
        : { jsonrpc: "2.0", id, result },
      window.location.origin
    );
  }

  window.addEventListener("message", async (ev) => {
    if (ev.source !== frame.contentWindow) return;
    const m = ev.data;
    if (!m || m.jsonrpc !== "2.0" || !m.method) return;

    if (m.method === "ui/initialize") {
      reply(m.id, {
        protocolVersion: "2026-01-26",
        hostInfo: { name: "solomon-web", version: "${SERVER_VERSION}" },
        hostCapabilities: { serverTools: {} },
        hostContext: { theme: currentTheme, platform: "web", displayMode: "inline", followLatest: true },
      });
      return;
    }

    if (m.method === "ui/notifications/initialized") {
      return;
    }

    if (m.method === "ui/notifications/size-changed") {
      const h = Number(m.params && m.params.height);
      if (Number.isFinite(h) && h > 0) {
        frame.style.height = Math.ceil(h) + "px";
      }
      return;
    }

    if (m.method === "solomon/copy-prompt") {
      showCopyPrompt(m.params && m.params.text);
      return;
    }

    if (m.method === "ui/message") {
      const blocks = (m.params && Array.isArray(m.params.content)) ? m.params.content : [];
      const text = blocks.map((b) => b && b.text).filter(Boolean).join("\\n");
      showCopyPrompt(text);
      reply(m.id, {});
      return;
    }

    if (m.method === "tools/call") {
      try {
        const resp = await fetch("/api/rpc", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(m.params || {}),
        });
        const data = await resp.json();
        if (!resp.ok) {
          reply(m.id, null, { code: -32000, message: data.error || "RPC error" });
        } else {
          reply(m.id, data);
        }
      } catch (err) {
        reply(m.id, null, { code: -32000, message: String(err && err.message || err) });
      }
      return;
    }

    if (m.id !== undefined) reply(m.id, {});
  });
})();
</script>
</body>
</html>`;
}

function tryOpenBrowser(url) {
  try {
    if (process.platform === "darwin") {
      spawn("open", [url], { detached: true, stdio: "ignore" }).unref();
    } else if (process.platform === "win32") {
      spawn("cmd", ["/c", "start", "", url], { detached: true, stdio: "ignore" }).unref();
    } else {
      spawn("xdg-open", [url], { detached: true, stdio: "ignore" }).unref();
    }
  } catch {
    // Non-fatal in headless environments
  }
}

/**
 * Build the HTTP request handler for Solomon's Local Web Stage.
 * Separated from `http.createServer().listen(...)` for clean in-process testing.
 */
export function createWebStageHandler({
  host = "127.0.0.1",
  getPort = () => 4747,
  dataDir,
  stageHtmlPath,
} = {}) {
  const store = new SolomonStore({ dataDir });
  const engine = new StageEngine(store, { syncDisk: true });
  const protocol = createProtocolHandler({ store, engine, stageHtmlPath });

  const handler = async (req, res) => {
    const actualPort = getPort();
    if (!isAllowedHostHeader(req.headers.host)) {
      res.writeHead(403, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Forbidden host" }));
      return;
    }

    const urlObj = new URL(req.url || "/", `http://${host}:${actualPort}`);

    if (req.method === "GET" && urlObj.pathname === "/") {
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(buildWrapperHtml({ dataDir: store.dataDir }));
      return;
    }

    if (req.method === "GET" && urlObj.pathname === "/stage.html") {
      try {
        const html = resolveStageHtml(stageHtmlPath);
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
        });
        res.end(html);
      } catch (err) {
        res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
        res.end(err.message);
      }
      return;
    }

    if (req.method === "GET" && urlObj.pathname === "/healthz") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, server: "solomon-web", version: SERVER_VERSION }));
      return;
    }

    if (req.method === "POST" && urlObj.pathname === "/api/rpc") {
      if (!isAllowedOriginHeader(req.headers.origin, actualPort)) {
        res.writeHead(403, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Forbidden origin" }));
        return;
      }
      try {
        const body = await readJsonBody(req);
        const name = String(body?.name || "");
        if (!ALLOWED_WEB_TOOLS.has(name)) {
          res.writeHead(403, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: `Tool not permitted in web stage: ${name}` }));
          return;
        }
        const args =
          body?.arguments && typeof body.arguments === "object" ? body.arguments : {};
        const result = await protocol.dispatch("tools/call", { name, arguments: args });
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        });
        res.end(JSON.stringify(result));
      } catch (err) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: err?.message || "Bad request" }));
      }
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Not found" }));
  };

  return { handler, store, engine, protocol };
}

/**
 * Start Solomon's Local Web Stage server bound strictly to 127.0.0.1.
 * Reads live state from ~/.solomon (or dataDir) so terminal MCP hosts
 * such as Codex CLI and Claude Code get a real-time animated Stage & Canvas.
 */
export async function startWebStage({
  port = 4747,
  host = "127.0.0.1",
  dataDir,
  stageHtmlPath,
  openBrowser = false,
  fallbackEphemeral = true,
  quiet = false,
} = {}) {
  let actualPort = port;
  const { handler, store } = createWebStageHandler({
    host,
    getPort: () => actualPort,
    dataDir,
    stageHtmlPath,
  });

  const server = http.createServer(handler);

  await new Promise((resolve, reject) => {
    const onError = (err) => {
      if (err && err.code === "EADDRINUSE" && fallbackEphemeral && port !== 0) {
        server.off("error", onError);
        server.once("error", reject);
        server.listen(0, host, resolve);
        return;
      }
      reject(err);
    };
    server.once("error", onError);
    server.listen(port, host, () => {
      server.off("error", onError);
      resolve();
    });
  });

  const addr = server.address();
  actualPort = typeof addr === "object" && addr ? addr.port : port;
  const url = `http://${host}:${actualPort}`;

  if (!quiet) {
    process.stderr.write(`[solomon] Local Web Stage running at ${url}\n`);
    process.stderr.write(`[solomon] Watching live runs in ${store.dataDir} (Ctrl+C to stop)\n`);
  }
  if (openBrowser) {
    tryOpenBrowser(url);
  }

  return {
    server,
    port: actualPort,
    url,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
      }),
  };
}
