#!/usr/bin/env node
/**
 * Solomon MCP Server — stdio transport entrypoint.
 * Speaks newline-delimited JSON-RPC 2.0 on stdin/stdout (logs on stderr only).
 * Zero external runtime dependencies; runs directly on Claude Desktop's built-in Node.js.
 */

import readline from "node:readline";
import { StageEngine } from "./engine.mjs";
import { createProtocolHandler } from "./protocol.mjs";
import { SolomonStore } from "./store.mjs";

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

rl.on("line", async (rawLine) => {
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
  const resp = await protocol.handleMessage(msg);
  if (resp) writeResponse(resp);
});

rl.on("close", () => {
  process.exit(0);
});

process.on("SIGINT", () => process.exit(0));
process.on("SIGTERM", () => process.exit(0));
