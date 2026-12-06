/**
 * Solomon Deterministic Verifier Engine — ground-truth checks executed locally in Node.js.
 *
 * Tier 1 (always safe, pure JS / non-executing syntax check):
 * - `constraints`: word/char limits, required sections, forbidden phrases, JSON validity & required keys.
 * - `math_audit`: safe recursive-descent arithmetic verification (zero eval/Function) on explicit
 *   `calculations` and inline `expr = number` equations.
 * - `code_syntax`: validates fenced JSON, JS/MJS/CJS (via `node --check`, never executes), and HTML tag balance.
 * - `grounding`: checks `verified` claims with `quote` (against run context) or `file_path` (inside cwd).
 *
 * Tier 2 (opt-in local command check, disabled by default):
 * - `command`: runs an allowlisted dev check (`npm test`, `npm run build`, `node --test`, `node --check`,
 *   `npx tsc --noEmit`) with `execFileSync` (no shell), strict timeout, and bounded output.
 *
 * Zero external runtime dependencies — pure Node.js ESM (>=20).
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

export const VERIFIER_KINDS = [
  "constraints",
  "math_audit",
  "code_syntax",
  "grounding",
  "command",
];

const DEFAULT_ALLOWED_COMMANDS = [
  ["npm", "test"],
  ["npm", "run", "build"],
  ["npm", "run", "lint"],
  ["node", "--test"],
  ["node", "--check"],
  ["npx", "tsc", "--noEmit"],
];

function normalizeTextFold(s) {
  return String(s || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase();
}

/**
 * Normalize a single verifier spec (string shorthand or config object).
 */
export function normalizeVerifierSpec(raw) {
  if (!raw) return null;
  if (typeof raw === "string") {
    const kind = raw.trim().toLowerCase();
    return VERIFIER_KINDS.includes(kind) ? { kind, max_retries: 2 } : null;
  }
  if (typeof raw !== "object") return null;
  const kind = String(raw.kind || raw.type || "").trim().toLowerCase();
  if (!VERIFIER_KINDS.includes(kind)) return null;

  const maxRetriesRaw = Number.parseInt(String(raw.max_retries ?? 2), 10);
  const max_retries = Number.isFinite(maxRetriesRaw)
    ? Math.max(0, Math.min(3, maxRetriesRaw))
    : 2;

  const out = { kind, max_retries };
  if (kind === "constraints") {
    if (Number.isFinite(Number(raw.max_words))) out.max_words = Math.max(1, Math.round(Number(raw.max_words)));
    if (Number.isFinite(Number(raw.min_words))) out.min_words = Math.max(1, Math.round(Number(raw.min_words)));
    if (Number.isFinite(Number(raw.max_chars))) out.max_chars = Math.max(1, Math.round(Number(raw.max_chars)));
    if (Array.isArray(raw.required_sections)) {
      out.required_sections = raw.required_sections.map((s) => String(s || "").trim()).filter(Boolean).slice(0, 12);
    }
    if (Array.isArray(raw.forbidden_phrases)) {
      out.forbidden_phrases = raw.forbidden_phrases.map((s) => String(s || "").trim()).filter(Boolean).slice(0, 12);
    }
    if (raw.require_json) out.require_json = true;
    if (Array.isArray(raw.required_keys)) {
      out.required_keys = raw.required_keys.map((s) => String(s || "").trim()).filter(Boolean).slice(0, 20);
    }
  } else if (kind === "math_audit") {
    if (Number.isFinite(Number(raw.tolerance))) {
      out.tolerance = Math.max(0, Number(raw.tolerance));
    }
    out.scan_inline = raw.scan_inline !== false;
  } else if (kind === "code_syntax") {
    out.require_code = Boolean(raw.require_code);
  } else if (kind === "grounding") {
    out.require_verified_quote = Boolean(raw.require_verified_quote);
  } else if (kind === "command") {
    if (Array.isArray(raw.argv)) {
      out.argv = raw.argv.map((s) => String(s || "").trim()).filter(Boolean).slice(0, 12);
    }
    if (Number.isFinite(Number(raw.timeout_ms))) {
      out.timeout_ms = Math.max(1000, Math.min(30_000, Math.round(Number(raw.timeout_ms))));
    }
  }
  return out;
}

export function normalizeVerifiers(list) {
  if (!Array.isArray(list)) return [];
  return list.map(normalizeVerifierSpec).filter(Boolean).slice(0, 6);
}

// ============================================================================
// Safe Recursive-Descent Arithmetic Evaluator (zero eval / zero Function)
// Supports: numbers (with commas/decimals), +, -, *, /, %, ^, unary +/-, (...)
// ============================================================================

export function evaluateArithmeticExpression(expr) {
  const clean = String(expr || "")
    .replace(/×/g, "*")
    .replace(/÷/g, "/")
    .replace(/−/g, "-")
    .replace(/(\d),(?=\d{3}\b)/g, "$1")
    .trim();

  if (!clean || clean.length > 160) return null;
  if (!/^[0-9+\-*/%^().\s]+$/.test(clean)) return null;

  const tokens = [];
  let i = 0;
  while (i < clean.length) {
    const ch = clean[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let numStr = "";
      let dots = 0;
      while (i < clean.length && /[0-9.]/.test(clean[i])) {
        if (clean[i] === ".") dots += 1;
        numStr += clean[i++];
      }
      if (dots > 1 || numStr === ".") return null;
      const val = Number(numStr);
      if (!Number.isFinite(val)) return null;
      tokens.push({ type: "num", val });
      continue;
    }
    tokens.push({ type: "op", val: ch });
    i += 1;
  }

  let pos = 0;
  const peek = () => tokens[pos] || null;
  const consume = () => tokens[pos++];

  function parseExpr() {
    let left = parseTerm();
    while (peek()?.type === "op" && (peek().val === "+" || peek().val === "-")) {
      const op = consume().val;
      const right = parseTerm();
      left = op === "+" ? left + right : left - right;
    }
    return left;
  }

  function parseTerm() {
    let left = parsePower();
    while (peek()?.type === "op" && (peek().val === "*" || peek().val === "/" || peek().val === "%")) {
      const op = consume().val;
      const right = parsePower();
      if ((op === "/" || op === "%") && right === 0) throw new Error("Division by zero");
      left = op === "*" ? left * right : op === "/" ? left / right : left % right;
    }
    return left;
  }

  function parsePower() {
    let base = parseUnary();
    if (peek()?.type === "op" && peek().val === "^") {
      consume();
      const exp = parsePower();
      if (Math.abs(exp) > 100) throw new Error("Exponent out of range");
      base = Math.pow(base, exp);
    }
    return base;
  }

  function parseUnary() {
    if (peek()?.type === "op" && (peek().val === "+" || peek().val === "-")) {
      const op = consume().val;
      const val = parseUnary();
      return op === "-" ? -val : val;
    }
    return parsePrimary();
  }

  function parsePrimary() {
    const t = peek();
    if (!t) throw new Error("Unexpected end");
    if (t.type === "num") {
      consume();
      return t.val;
    }
    if (t.type === "op" && t.val === "(") {
      consume();
      const val = parseExpr();
      if (peek()?.type !== "op" || peek().val !== ")") throw new Error("Unclosed paren");
      consume();
      return val;
    }
    throw new Error("Unexpected token");
  }

  try {
    const value = parseExpr();
    if (pos !== tokens.length || !Number.isFinite(value)) return null;
    return value;
  } catch {
    return null;
  }
}

// ============================================================================
// Individual Verifier Implementations
// ============================================================================

function verifyConstraints(spec, { output }) {
  const failures = [];
  const text = String(output || "");
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;

  if (spec.max_words && words > spec.max_words) {
    failures.push(`Vượt giới hạn số từ: ${words} > ${spec.max_words} từ.`);
  }
  if (spec.min_words && words < spec.min_words) {
    failures.push(`Chưa đạt số từ tối thiểu: ${words} < ${spec.min_words} từ.`);
  }
  if (spec.max_chars && text.length > spec.max_chars) {
    failures.push(`Vượt giới hạn ký tự: ${text.length} > ${spec.max_chars} ký tự.`);
  }

  const folded = normalizeTextFold(text);
  for (const sec of spec.required_sections || []) {
    if (!folded.includes(normalizeTextFold(sec))) {
      failures.push(`Thiếu mục bắt buộc: "${sec}".`);
    }
  }
  for (const phrase of spec.forbidden_phrases || []) {
    if (folded.includes(normalizeTextFold(phrase))) {
      failures.push(`Chứa cụm từ bị cấm: "${phrase}".`);
    }
  }

  if (spec.require_json) {
    const jsonMatch = text.match(/```json\s*([\s\S]*?)```/i);
    const candidate = jsonMatch ? jsonMatch[1].trim() : text.trim();
    try {
      const parsed = JSON.parse(candidate);
      if (Array.isArray(spec.required_keys) && spec.required_keys.length) {
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          failures.push("JSON hợp lệ nhưng không phải object để kiểm tra `required_keys`.");
        } else {
          for (const key of spec.required_keys) {
            if (!(key in parsed)) {
              failures.push(`JSON thiếu khoá bắt buộc: "${key}".`);
            }
          }
        }
      }
    } catch (err) {
      failures.push(`JSON không hợp lệ: ${err?.message || "parse error"}`);
    }
  }

  return { kind: "constraints", passed: failures.length === 0, failures };
}

function verifyMathAudit(spec, { output, calculations }) {
  const failures = [];
  const checked = [];
  const defaultTol = spec.tolerance ?? 0.01;

  const checkPair = (label, expression, claimedRaw, tol) => {
    const claimed = Number(String(claimedRaw).replace(/(\d),(?=\d{3}\b)/g, "$1"));
    if (!Number.isFinite(claimed)) return;
    const expected = evaluateArithmeticExpression(expression);
    if (expected === null) return;
    const allowedErr = Math.max(tol, Math.abs(expected) * 0.001);
    const diff = Math.abs(expected - claimed);
    checked.push({ label, expression, claimed, expected });
    if (diff > allowedErr) {
      const expFmt = Math.round(expected * 10000) / 10000;
      failures.push(
        `Sai phép tính${label ? ` (${label})` : ""}: \`${expression}\` = ${expFmt}, nhưng ghi là ${claimed}.`
      );
    }
  };

  if (Array.isArray(calculations)) {
    for (const calc of calculations) {
      if (!calc || typeof calc !== "object") continue;
      checkPair(
        calc.label || "",
        calc.expression || "",
        calc.claimed_result,
        Number.isFinite(Number(calc.tolerance)) ? Number(calc.tolerance) : defaultTol
      );
    }
  }

  if (spec.scan_inline !== false) {
    // Scan pure arithmetic inline equations like `120 + 350 = 470` or `(100 * 1.2) = 120`
    const text = String(output || "");
    const re =
      /(?:^|[\s(`])(\(?-?\d[\d,]*(?:\.\d+)?(?:\s*[+\-*/×÷]\s*\(?-?\d[\d,]*(?:\.\d+)?\)?)+)\s*=\s*(-?\d[\d,]*(?:\.\d+)?)(?=$|[\s)`.,;!?])/gm;
    let m;
    let count = 0;
    while ((m = re.exec(text)) !== null && count < 20) {
      count += 1;
      const expr = m[1].trim();
      const claimed = m[2].trim();
      // Skip trivial date-like strings such as 2026-12-06
      if (/^\d{4}-\d{2}-\d{2}$/.test(expr)) continue;
      checkPair("", expr, claimed, defaultTol);
    }
  }

  return { kind: "math_audit", passed: failures.length === 0, checked_count: checked.length, failures };
}

function checkJsSyntax(code) {
  // Fast path: try vm.Script (covers classic JS synchronously with zero subprocess)
  try {
    new vm.Script(code, { filename: "solomon-check.js" });
    return null;
  } catch (scriptErr) {
    // If it uses ESM syntax (`import` / `export` / top-level `await`), verify via `node --check` without executing!
    const looksEsm = /\b(import|export|await)\b/.test(code);
    if (!looksEsm) {
      return scriptErr?.message || "JavaScript syntax error";
    }
    try {
      execFileSync(process.execPath, ["--input-type=module", "--check"], {
        input: code,
        stdio: ["pipe", "pipe", "pipe"],
        timeout: 2500,
        encoding: "utf8",
      });
      return null;
    } catch (esmErr) {
      const stderr = String(esmErr?.stderr || esmErr?.message || "ESM syntax error").trim();
      const firstLines = stderr.split("\n").slice(0, 4).join(" | ");
      return firstLines || "ESM syntax error";
    }
  }
}

function checkHtmlBalance(code) {
  const criticalTags = ["script", "style", "div", "table", "svg"];
  const errs = [];
  for (const tag of criticalTags) {
    const opens = (code.match(new RegExp(`<${tag}(?:\\s[^>]*)?>`, "gi")) || []).filter(
      (m) => !m.endsWith("/>")
    ).length;
    const closes = (code.match(new RegExp(`</${tag}\\s*>`, "gi")) || []).length;
    if (opens !== closes) {
      errs.push(`Thẻ <${tag}> không cân bằng (${opens} mở, ${closes} đóng)`);
    }
  }
  return errs.length ? errs.join("; ") : null;
}

function verifyCodeSyntax(spec, { output }) {
  const text = String(output || "");
  const failures = [];
  const blockRe = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
  let m;
  let blockCount = 0;

  while ((m = blockRe.exec(text)) !== null) {
    blockCount += 1;
    const lang = (m[1] || "").toLowerCase();
    const code = m[2] || "";
    if (!code.trim()) continue;

    if (lang === "json") {
      try {
        JSON.parse(code);
      } catch (err) {
        failures.push(`Lỗi cú pháp JSON (block #${blockCount}): ${err?.message || "invalid JSON"}`);
      }
    } else if (["js", "mjs", "cjs", "javascript"].includes(lang)) {
      const err = checkJsSyntax(code);
      if (err) {
        failures.push(`Lỗi cú pháp JavaScript (block #${blockCount}): ${err}`);
      }
    } else if (lang === "html" || lang === "htm") {
      const err = checkHtmlBalance(code);
      if (err) {
        failures.push(`Lỗi cấu trúc HTML (block #${blockCount}): ${err}`);
      }
    }
  }

  if (spec.require_code && blockCount === 0) {
    failures.push("Bắt buộc có ít nhất 1 khối mã nguồn (fenced code block).");
  }

  return { kind: "code_syntax", passed: failures.length === 0, blocks_checked: blockCount, failures };
}

function verifyGrounding(spec, { claims, context, cwd }) {
  const failures = [];
  const normCtx = normalizeTextFold(context || "");
  const verifiedClaims = (Array.isArray(claims) ? claims : []).filter(
    (c) => String(c?.basis || "").toLowerCase() === "verified"
  );

  for (const claim of verifiedClaims) {
    const id = claim.id || claim.statement?.slice(0, 32) || "claim";
    if (claim.quote && normCtx) {
      const normQuote = normalizeTextFold(claim.quote).replace(/\s+/g, " ").trim();
      const collapsedCtx = normCtx.replace(/\s+/g, " ");
      if (normQuote.length >= 8 && !collapsedCtx.includes(normQuote)) {
        failures.push(
          `Trích dẫn của tuyên bố verified (${id}) không tồn tại trong ngữ cảnh gốc: "${claim.quote.slice(0, 80)}"`
        );
      }
    } else if (spec.require_verified_quote && !claim.quote && !claim.file_path && !claim.source) {
      failures.push(`Tuyên bố verified (${id}) thiếu dẫn chứng (\`quote\`, \`file_path\`, hoặc \`source\`).`);
    }

    if (claim.file_path && cwd) {
      const base = path.resolve(cwd);
      const resolved = path.resolve(base, claim.file_path);
      const insideBase = resolved === base || resolved.startsWith(base + path.sep);
      if (!insideBase) {
        failures.push(`Đường dẫn file của tuyên bố (${id}) nằm ngoài thư mục làm việc: ${claim.file_path}`);
      } else if (!fs.existsSync(resolved)) {
        failures.push(`File trích dẫn trong tuyên bố verified (${id}) không tồn tại: ${claim.file_path}`);
      }
    }
  }

  return { kind: "grounding", passed: failures.length === 0, verified_claims_checked: verifiedClaims.length, failures };
}

function isCommandAllowlisted(argv) {
  if (!Array.isArray(argv) || argv.length === 0) return false;
  return DEFAULT_ALLOWED_COMMANDS.some(
    (prefix) => prefix.length <= argv.length && prefix.every((tok, idx) => argv[idx] === tok)
  );
}

function verifyCommand(spec, { settings, cwd }) {
  if (!settings?.allow_command_verifiers) {
    return {
      kind: "command",
      passed: true,
      skipped: true,
      failures: [],
      note: "Command verifier bị tắt mặc định (bật `allow_command_verifiers: true` trong cài đặt để kích hoạt).",
    };
  }
  const argv = spec.argv || [];
  if (!isCommandAllowlisted(argv)) {
    return {
      kind: "command",
      passed: false,
      failures: [
        `Lệnh \`${argv.join(" ")}\` không nằm trong danh sách an toàn (npm test, npm run build, npm run lint, node --test, node --check, npx tsc --noEmit).`,
      ],
    };
  }
  try {
    const cmd = argv[0] === "node" ? process.execPath : argv[0];
    const useShell = process.platform === "win32" && (cmd === "npm" || cmd === "npx");
    execFileSync(cmd, argv.slice(1), {
      cwd: cwd || process.cwd(),
      stdio: ["ignore", "pipe", "pipe"],
      timeout: spec.timeout_ms || 15_000,
      encoding: "utf8",
      ...(useShell ? { shell: true } : {}),
    });
    return { kind: "command", passed: true, failures: [] };
  } catch (err) {
    const stderr = String(err?.stderr || "").trim();
    const stdout = String(err?.stdout || "").trim();
    const tail = (stderr || stdout || err?.message || "Command failed").slice(-1400);
    return {
      kind: "command",
      passed: false,
      failures: [`Lệnh kiểm chứng \`${argv.join(" ")}\` thất bại:\n${tail}`],
    };
  }
}

/**
 * Run all configured deterministic verifiers for a step.
 */
export function runVerifiers({
  verifiers = [],
  output = "",
  claims = [],
  calculations = [],
  context = "",
  settings = {},
  cwd = null,
}) {
  const specs = normalizeVerifiers(verifiers);
  if (!specs.length) {
    return { passed: true, failures: [], results: [], max_retries: 0 };
  }

  const results = [];
  const failures = [];
  let maxRetries = 0;

  for (const spec of specs) {
    maxRetries = Math.max(maxRetries, spec.max_retries ?? 2);
    let res;
    switch (spec.kind) {
      case "constraints":
        res = verifyConstraints(spec, { output });
        break;
      case "math_audit":
        res = verifyMathAudit(spec, { output, calculations });
        break;
      case "code_syntax":
        res = verifyCodeSyntax(spec, { output });
        break;
      case "grounding":
        res = verifyGrounding(spec, { claims, context, cwd });
        break;
      case "command":
        res = verifyCommand(spec, { settings, cwd });
        break;
      default:
        res = { kind: spec.kind, passed: true, failures: [] };
    }
    results.push(res);
    for (const msg of res.failures || []) {
      failures.push({ kind: spec.kind, message: msg });
    }
  }

  return {
    passed: failures.length === 0,
    failures,
    results,
    max_retries: maxRetries,
  };
}
