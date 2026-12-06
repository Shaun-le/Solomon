#!/usr/bin/env node
/**
 * Solomon MCP Server — stdio transport entrypoint (plus optional `solomon stage` Local Web Stage).
 * Speaks newline-delimited JSON-RPC 2.0 on stdin/stdout (logs on stderr only).
 * Zero external runtime dependencies; runs directly on Node.js >= 20.
 */

import readline from "node:readline";
import { StageEngine } from "./engine.mjs";
import { createProtocolHandler } from "./protocol.mjs";
import { resolveSolomonDataDir, SolomonStore } from "./store.mjs";

const cliArgs = process.argv.slice(2);
const firstArg = cliArgs[0] || "";

if (firstArg === "stage" || firstArg === "web" || firstArg === "--stage" || firstArg === "--web") {
  const { startWebStage } = await import("./web.mjs");
  const portFlagIdx = cliArgs.findIndex((a) => a === "--port" || a === "-p");
  const hostFlagIdx = cliArgs.findIndex((a) => a === "--host" || a === "-H");
  const dirFlagIdx = cliArgs.findIndex((a) => a === "--data-dir");
  const rawPort =
    portFlagIdx >= 0 && cliArgs[portFlagIdx + 1]
      ? cliArgs[portFlagIdx + 1]
      : process.env.SOLOMON_WEB_PORT || "4747";
  const parsedPort = Number.parseInt(rawPort, 10);
  const port = Number.isFinite(parsedPort) && parsedPort >= 0 && parsedPort <= 65535 ? parsedPort : 4747;
  const host = hostFlagIdx >= 0 && cliArgs[hostFlagIdx + 1] ? cliArgs[hostFlagIdx + 1] : undefined;
  const explicitDir = dirFlagIdx >= 0 && cliArgs[dirFlagIdx + 1] ? cliArgs[dirFlagIdx + 1] : undefined;
  const dataDir = resolveSolomonDataDir({ dataDir: explicitDir, host });
  const openBrowser = !cliArgs.includes("--no-open");

  const instance = await startWebStage({ port, openBrowser, dataDir });
  const shutdown = async () => {
    await instance.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
} else if (firstArg === "--help" || firstArg === "-h") {
  process.stdout.write(
    [
      "solomon — Multi-agent stage MCP server & visual workflow canvas",
      "",
      "Usage:",
      "  solomon                         Start MCP stdio server (for Claude, Antigravity, Codex)",
      "  solomon stage [--host codex|claude|antigravity] [--port 4747] [--no-open]",
      "                                  Start Local Web Stage companion UI (for Codex CLI / Claude Code)",
      "",
    ].join("\n")
  );
  process.exit(0);
} else {
  const store = new SolomonStore();
  const engine = new StageEngine(store);
  const protocol = createProtocolHandler({ store, engine });

  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });

  function writeResponse(obj) {
    if (!obj) return;
    process.stdout.write(JSON.stringify(obj) + "\n");
  }

  let messageQueue = Promise.resolve();

  rl.on("line", (rawLine) => {
    const line = rawLine.trim();
    if (!line) return;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      writeResponse({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Parse error" },
      });
      return;
    }
    messageQueue = messageQueue
      .then(async () => {
        const resp = await protocol.handleMessage(msg);
        if (resp) writeResponse(resp);
      })
      .catch((err) => {
        process.stderr.write(`[solomon] request queue error: ${err?.stack || err}\n`);
      });
  });

  rl.on("close", () => {
    messageQueue.finally(() => {
      process.exit(0);
    });
  });

  process.on("SIGINT", () => process.exit(0));
  process.on("SIGTERM", () => process.exit(0));
}
