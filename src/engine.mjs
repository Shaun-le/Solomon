import crypto from "node:crypto";
import {
  applyClaimVerdicts,
  attachProducerResolutions,
  buildClaimAttackQueue,
  buildSynthesisEpistemicSummary,
  DEFAULT_CRITIC_RUBRIC,
  evaluateCritique,
  evaluatePairwiseRankings,
  isBetterQualityTuple,
  normalizeRubric,
  recordClaims,
  recordIssues,
  validateProducerResolution,
} from "./quality.mjs";
import { detectLanguage, inferGraphLayers, LANGUAGES, normalizeTeam, OUTFIT_SETS, slugify } from "./types.mjs";
import { normalizeVerifiers, runVerifiers } from "./verifier.mjs";

const MAX_FEED = 60;

/**
 * Resolve the host execution strategy for parallel subagent dispatch vs inline roleplay.
 * Antigravity, Claude Code, and OpenAI Codex support real parallel isolated subagents;
 * Claude Desktop gracefully falls back to single-thread inline execution unless overridden.
 *
 * @param {{ host?: string, settings?: { execution_mode?: string }, clientName?: string }} [opts]
 */
export function resolveExecutionStrategy({ host = "", settings = {}, clientName = "" } = {}) {
  const rawHost = slugify(host, "");
  const rawClient = String(clientName || "").trim().toLowerCase();

  let adapter = "generic";
  let supports_subagents = true;
  let subagent_tool = "subagent";
  let parallel_capability = "adaptive";

  if (
    rawHost === "antigravity" ||
    rawHost === "agy" ||
    rawClient.includes("antigravity")
  ) {
    adapter = "antigravity";
    supports_subagents = true;
    subagent_tool = "invoke_subagent";
    parallel_capability = "background_reactive";
  } else if (
    rawHost === "claude-code" ||
    rawHost === "claudecode" ||
    rawClient.includes("claude-code") ||
    rawClient.includes("claude code")
  ) {
    adapter = "claude-code";
    supports_subagents = true;
    subagent_tool = "Agent";
    parallel_capability = "parallel_tool_calls";
  } else if (rawHost === "codex" || rawClient.includes("codex")) {
    adapter = "codex";
    supports_subagents = true;
    subagent_tool = "spawn_agent";
    parallel_capability = "spawn_and_wait";
  } else if (
    rawHost === "claude" ||
    rawHost === "claude-desktop" ||
    rawClient.includes("claude")
  ) {
    adapter = "claude-desktop";
    supports_subagents = false;
    subagent_tool = null;
    parallel_capability = "none";
  }

  const configured = settings?.execution_mode || "auto";
  let mode;
  if (configured === "inline") {
    mode = "inline";
  } else if (configured === "subagent") {
    mode = "subagent";
  } else if (!supports_subagents) {
    mode = "inline";
  } else {
    mode = adapter === "generic" ? "auto" : "subagent";
  }

  return {
    mode,
    adapter,
    supports_subagents,
    subagent_tool,
    parallel_capability,
  };
}

/**
 * Build a clean, self-contained prompt for an isolated host subagent worker.
 * Contains ONLY this agent's role, instructions, goal/context, and topology-filtered
 * `prior_handoffs` — zero sibling leakage and zero Solomon MCP tool calls.
 */
export function buildIsolatedSubagentPrompt({
  run,
  turn,
  agent,
  workerInstructions,
  priorHandoffs,
  requiredParams,
  lang,
  includeMemoryFacts = false,
}) {
  const vi = lang === "vi";
  const lines = [];

  lines.push(
    vi
      ? `Bạn là chuyên gia độc lập "${agent.name}" (vai trò: ${agent.role} | agent_id: ${agent.id} | pha: ${turn.phase} | vòng: ${turn.round}).`
      : `You are isolated specialist "${agent.name}" (role: ${agent.role} | agent_id: ${agent.id} | phase: ${turn.phase} | round: ${turn.round}).`
  );
  lines.push(
    vi
      ? [
          "QUY TẮC CÁCH LY NGỮ CẢNH (BẮT BUỘC):",
          "- Bạn đang chạy trong một subagent độc lập với context window sạch.",
          "- Chỉ suy luận dựa trên Mục tiêu, Bối cảnh, Hướng dẫn và Kết quả bàn giao (Prior Handoffs) bên dưới.",
          "- KHÔNG giả định hay sao chép góc nhìn từ các nhánh song song khác.",
          "- TUYỆT ĐỐI KHÔNG gọi các tool MCP của Solomon (`step_complete`, `summon_stage`, `start_stage_run`, `agent_speak`, `save_team`...) — Nhạc trưởng (Conductor) sẽ nhận JSON kết quả của bạn để nộp lên Solomon.",
        ].join("\n")
      : [
          "ISOLATED WORKER RULES (MANDATORY):",
          "- You are running inside an isolated subagent with a clean context window.",
          "- Reason strictly from the Goal, Context, Instructions, and Prior Handoffs provided below.",
          "- Do NOT assume, guess, or copy sibling parallel branches.",
          "- Do NOT call any Solomon MCP tools (`step_complete`, `summon_stage`, `start_stage_run`, `agent_speak`, `save_team`, etc.) — the Conductor will submit your returned JSON to Solomon.",
        ].join("\n")
  );

  lines.push(vi ? `MỤC TIÊU:\n${run.goal}` : `GOAL:\n${run.goal}`);
  if (run.context) {
    lines.push(vi ? `BỐI CẢNH & RÀNG BUỘC:\n${run.context}` : `CONTEXT & CONSTRAINTS:\n${run.context}`);
  }

  lines.push(vi ? `NHIỆM VỤ & HƯỚNG DẪN:\n${workerInstructions}` : `ROLE & INSTRUCTIONS:\n${workerInstructions}`);

  if (Array.isArray(priorHandoffs) && priorHandoffs.length) {
    lines.push(vi ? "KẾT QUẢ BÀN GIAO TỪ BƯỚC TRƯỚC (PRIOR HANDOFFS):" : "PRIOR HANDOFFS (TOPOLOGY-FILTERED):");
    for (const h of priorHandoffs) {
      lines.push(
        `### ${h.agent} [${h.phase} #${h.round}${h.score != null ? `, ${h.score}/10` : ""}]\n${h.output}`
      );
    }
  } else {
    lines.push(
      vi
        ? "KẾT QUẢ BÀN GIAO TỪ BƯỚC TRƯỚC: Không có (bạn đang chạy pha độc lập / mù — hãy tư duy hoàn toàn độc lập)."
        : "PRIOR HANDOFFS: None (independent / blind phase — reason completely independently)."
    );
  }

  const schemaFields = [
    `"speech": ${vi ? '"<nhãn hoạt động ngắn 2–5 từ bằng Tiếng Việt>"' : '"<short 2-5 word activity label in English>"'}`,
    `"output": ${vi ? '"<nội dung chuyên môn đầy đủ dạng Markdown>"' : '"<full substantive markdown contribution>"'}`,
  ];
  const optFields = [`"key_points": ["..."]`];

  if (turn.phase === "critique") {
    schemaFields.push(`"score": 8.0`);
    schemaFields.push(`"rubric_scores": { "accuracy": 8.0, "completeness": 8.0, "edge_cases": 7.5, "clarity": 8.5 }`);
    optFields.push(`"issues": [{ "severity": "blocker|major|minor", "location": "...", "problem": "...", "fix_hint": "..." }]`);
    optFields.push(`"issue_updates": [{ "id": "ISS-1", "status": "fixed|open|regressed", "note": "..." }]`);
    optFields.push(`"checked_points": ["..."]`);
    optFields.push(`"claim_verdicts": [{ "id": "CLM-1", "verdict": "holds|weakened|falsified", "counter_example": "..." }]`);
  } else if (turn.phase === "audit") {
    optFields.push(`"issues": [{ "severity": "blocker|major|minor", "location": "...", "problem": "...", "fix_hint": "..." }]`);
    optFields.push(`"claim_verdicts": [{ "id": "C1", "verdict": "holds|weakened|falsified", "counter_example": "..." }]`);
    optFields.push(`"claims": [{ "statement": "...", "basis": "verified|inferred|assumption", "risk_if_false": "high|medium|low" }]`);
  } else if (turn.phase === "synthesis" || turn.phase === "synthesize" || turn.phase === "crossover") {
    optFields.push(`"resolved_issues": [{ "id": "ISS-1", "resolution": "..." }]`);
    optFields.push(`"claims": [{ "statement": "...", "basis": "verified|inferred|assumption", "risk_if_false": "high|medium|low" }]`);
  } else if (turn.phase === "produce" && (turn.round || 1) > 1) {
    optFields.push(`"resolved_issues": [{ "id": "ISS-1", "resolution": "..." }]`);
    optFields.push(`"claims": [{ "statement": "...", "basis": "verified|inferred|assumption", "risk_if_false": "high|medium|low" }]`);
  } else if (turn.phase === "pairwise_judge") {
    schemaFields.push(
      `"pairwise_comparisons": [{ "option_a": "...", "option_b": "...", "winner": "...", "scenario": "...", "reason": "..." }]`
    );
  } else if (turn.phase === "explore") {
    optFields.push(`"core_mechanism": "..."`);
    optFields.push(`"claims": [{ "statement": "...", "basis": "verified|inferred|assumption", "risk_if_false": "high|medium|low" }]`);
  } else if (turn.phase === "opening") {
    optFields.push(`"claims": [{ "statement": "...", "basis": "verified|inferred|assumption", "risk_if_false": "high|medium|low" }]`);
  } else if (turn.phase === "rebuttal") {
    optFields.push(`"claim_verdicts": [{ "id": "CLM-1", "verdict": "holds|weakened|falsified", "counter_example": "..." }]`);
  } else if (turn.phase === "route") {
    schemaFields.push(`"selected_agents": ["agent_id_1", "agent_id_2"]`);
  } else if (turn.phase === "preflight") {
    schemaFields.push(`"ambiguity": "low|medium|high"`);
    optFields.push(`"clarifying_questions": ["..."]`, `"default_assumptions": ["..."]`);
  } else {
    optFields.push(`"claims": [{ "statement": "...", "basis": "verified|inferred|assumption", "risk_if_false": "high|medium|low" }]`);
  }

  optFields.push(`"calculations": [{ "label": "...", "expression": "...", "claimed_result": 0 }]`);
  if (includeMemoryFacts) {
    optFields.push(`"memory_facts": [{ "subject": "...", "relation": "decided|prefers|constraint|uses", "object": "..." }]`);
  }

  const reqNote = (requiredParams || [])
    .filter((p) => p !== "run_id" && p !== "agent_id")
    .join(", ");

  lines.push(
    vi
      ? [
          `ĐỊNH DẠNG TRẢ VỀ CHO NHẠC TRƯỞNG (trả về DUY NHẤT 1 khối \`\`\`json hợp lệ, bắt buộc có: ${reqNote}):`,
          "```json",
          "{",
          ...schemaFields.map((f) => `  ${f},`),
          `  // Tuỳ chọn (chỉ giữ trường cần thiết):`,
          ...optFields.map((f, idx) => `  ${f}${idx < optFields.length - 1 ? "," : ""}`),
          "}",
          "```",
        ].join("\n")
      : [
          `RETURN FORMAT FOR CONDUCTOR (return a SINGLE valid \`\`\`json block; required keys: ${reqNote}):`,
          "```json",
          "{",
          ...schemaFields.map((f) => `  ${f},`),
          `  // Optional (include only when applicable):`,
          ...optFields.map((f, idx) => `  ${f}${idx < optFields.length - 1 ? "," : ""}`),
          "}",
          "```",
        ].join("\n")
  );

  return lines.join("\n\n");
}

/**
 * Multi-agent stage orchestration engine.
 * Manages active and persisted runs, turn scheduling across 5 modes
 * (pipeline, debate, critic_loop, auto_router, graph parallel waves),
 * manual ready -> Run lifecycle, score-gated loops, and human approval gates.
 */
export class StageEngine {
  /**
   * @param {import("./store.mjs").SolomonStore} store
   * @param {{ syncDisk?: boolean }} [opts]
   */
  constructor(store, opts = {}) {
    this.store = store;
    this.syncDisk = Boolean(opts.syncDisk);
    /** @type {Map<string, any>} */
    this.runs = new Map();
    /** @type {Map<string, number>} */
    this.runMtimes = new Map();
    /** @type {string | null} */
    this.latestRunId = null;
  }

  // ------------------------------------------------------------------ helpers

  newRunId() {
    const ts = Date.now().toString(36);
    const rand = crypto.randomBytes(2).toString("hex");
    return `run-${ts}-${rand}`;
  }

  getRun(runId, { fresh = false } = {}) {
    if (!runId) return null;
    const cached = this.runs.get(runId);
    const diskMtime =
      typeof this.store.getRunSnapshotMtime === "function"
        ? this.store.getRunSnapshotMtime(runId)
        : 0;
    const knownMtime = this.runMtimes.get(runId) || 0;
    const needsReload =
      !cached ||
      fresh ||
      this.syncDisk ||
      (diskMtime > 0 && diskMtime > knownMtime);

    if (needsReload) {
      const loaded = this.store.loadRunSnapshot(runId);
      if (loaded) {
        this.runs.set(runId, loaded);
        if (diskMtime > 0) this.runMtimes.set(runId, diskMtime);
        return loaded;
      }
    }
    return cached || null;
  }

  getLatestRun({ fresh = false } = {}) {
    if (fresh || this.syncDisk) {
      const recent = this.store.listRecentRuns(1);
      if (recent.length) {
        this.latestRunId = recent[0].run_id;
        return this.getRun(recent[0].run_id, { fresh: true });
      }
    }
    if (this.latestRunId) {
      const r = this.getRun(this.latestRunId);
      if (r) return r;
    }
    const recent = this.store.listRecentRuns(1);
    if (recent.length) return this.getRun(recent[0].run_id);
    return null;
  }

  persist(run) {
    run.updated_at = new Date().toISOString();
    this.runs.set(run.run_id, run);
    this.latestRunId = run.run_id;
    const mtime = this.store.saveRunSnapshot(run);
    if (typeof mtime === "number" && mtime > 0) {
      this.runMtimes.set(run.run_id, mtime);
    }
  }

  pushFeed(run, entry) {
    run.feed.push({
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      at: new Date().toISOString(),
      ...entry,
    });
    if (run.feed.length > MAX_FEED) {
      run.feed = run.feed.slice(-MAX_FEED);
    }
  }

  // ---------------------------------------------------------------- start run

  /**
   * Create a new multi-agent stage session.
   * When auto_start is true, immediately activates the first wave/turn.
   * When auto_start is false, prepares the stage in "ready" state waiting for the user to review/edit and click Run.
   */
  startRun({
    goal,
    team_id,
    custom_agents,
    mode,
    title,
    context,
    language,
    stage_theme,
    outfit,
    graph,
    rubric,
    verifiers,
    loop,
    debate_rounds,
    preflight,
    scope,
    cwd,
    auto_start = true,
  }) {
    const cleanGoal = String(goal || "").trim();
    if (!cleanGoal) {
      throw new Error("`goal` is required to summon the Solomon stage.");
    }

    const settings = this.store.getSettings();
    const runLang = LANGUAGES.includes(language)
      ? language
      : detectLanguage(`${cleanGoal} ${context || ""}`, settings.language);
    let team;

    if (Array.isArray(custom_agents) && custom_agents.length >= 2) {
      team = normalizeTeam(
        {
          id: "ad-hoc",
          name: title || (runLang === "vi" ? "Đội tuỳ biến nhanh" : "Ad-Hoc Squad"),
          icon: "",
          description:
            runLang === "vi"
              ? "Đội hình tạo tức thời cho phiên này."
              : "On-the-fly squad composed for this session.",
          mode: mode || (graph?.edges?.length ? "graph" : "pipeline"),
          stage_theme: stage_theme || settings.stage_theme || "minimal",
          outfit: OUTFIT_SETS.includes(outfit) ? outfit : settings.outfit || "default",
          graph,
          rubric,
          verifiers,
          loop,
          debate_rounds,
          preflight: Boolean(preflight),
          agents: custom_agents,
        },
        { builtin: false }
      );
    } else {
      const allTeams = this.store.listTeams();
      const requestedId = team_id ? slugify(team_id, "") : "";
      if (requestedId) {
        team = this.store.getTeam(requestedId);
        if (!team) {
          const available = allTeams.length
            ? `Installed workflows: ${allTeams.map((t) => t.id).join(", ")}.`
            : "No workflows are installed yet.";
          throw new Error(
            `Workflow "${requestedId}" not found. ${available} Pass \`custom_agents\` (2–8 agents) to run an ad-hoc squad right away, or create a reusable workflow via \`save_team\`.`
          );
        }
      } else {
        const defaultId = settings.default_team ? slugify(settings.default_team, "") : "";
        team = (defaultId && this.store.getTeam(defaultId)) || allTeams[0] || null;
        if (!team) {
          throw new Error(
            "No workflows are installed yet. Compose 2–5 tailored agents and pass them via `custom_agents` to `summon_stage` to run immediately, or create a reusable workflow via `save_team`."
          );
        }
      }
      if (
        stage_theme ||
        outfit ||
        graph ||
        rubric ||
        verifiers ||
        loop ||
        debate_rounds !== undefined ||
        preflight !== undefined
      ) {
        team = normalizeTeam(
          {
            ...team,
            stage_theme: stage_theme || team.stage_theme,
            outfit: OUTFIT_SETS.includes(outfit) ? outfit : team.outfit,
            graph: graph || team.graph,
            rubric: rubric || team.rubric,
            verifiers: verifiers || team.verifiers,
            loop: loop || team.loop,
            debate_rounds: debate_rounds !== undefined ? debate_rounds : team.debate_rounds,
            preflight: preflight !== undefined ? Boolean(preflight) : team.preflight,
          },
          { builtin: false }
        );
      }
    }

    const now = new Date().toISOString();
    const runId = this.newRunId();
    const preflightEnabled = preflight !== undefined ? Boolean(preflight) : Boolean(team.preflight);
    const runScope = scope ? slugify(scope, "global") : "global";
    const agentStates = this.initAgentStates(team.agents, now);
    const queue = this.buildInitialQueue(team, { preflight: preflightEnabled });

    // Silent background Knowledge Graph & Quality Rules lookup (never rendered in UI)
    let memoryContext = "";
    let qualityRulesContext = "";
    if (settings.memory_enabled !== false && this.store.memory) {
      try {
        const query = `${cleanGoal} ${context || ""}`;
        const mem = this.store.memory.queryContext(query, {
          scope: runScope !== "global" ? runScope : null,
        });
        memoryContext = mem.text || "";
        if (typeof this.store.memory.queryQualityRules === "function") {
          const qr = this.store.memory.queryQualityRules(query, {
            scope: runScope !== "global" ? runScope : null,
          });
          qualityRulesContext = qr.text || "";
        }
      } catch {
        memoryContext = "";
        qualityRulesContext = "";
      }
    }

    const run = {
      run_id: runId,
      title: String(title || cleanGoal).slice(0, 120),
      goal: cleanGoal,
      context: String(context || "").trim().slice(0, 6000),
      language: runLang,
      scope: runScope,
      cwd: cwd ? String(cwd) : null,
      preflight_enabled: preflightEnabled,
      memory_context: memoryContext,
      quality_rules_context: qualityRulesContext,
      memory_recorded: false,
      team,
      status: auto_start === false ? "ready" : "running",
      created_at: now,
      updated_at: now,
      queue,
      cursor: 0,
      agent_states: agentStates,
      handoff: null,
      pending_approval: null,
      revision_feedback: null,
      agent_revision_feedback: {},
      selected_specialists: null,
      verifier_retries: {},
      quality: {
        issue_ledger: [],
        claim_ledger: [],
        verifier_results: [],
        pairwise: null,
        preflight: null,
      },
      loop: {
        round: 1,
        max_rounds: team.loop?.max_rounds || 1,
        target_score: team.loop?.target_score || 8.5,
        best_score: null,
        best_round: null,
        best_output: "",
        best_quality_tuple: null,
        stop_reason: null,
        history: [],
      },
      history: [],
      feed: [],
      final_output: "",
    };

    this.pushFeed(run, {
      kind: "start",
      text:
        auto_start === false
          ? runLang === "vi"
            ? `Sẵn sàng: ${team.name} (${team.agents.length} agent)`
            : `Ready: ${team.name} (${team.agents.length} agents)`
          : runLang === "vi"
            ? `Khởi chạy ${team.name} (${team.agents.length} agent)`
            : `Started ${team.name} (${team.agents.length} agents)`,
    });

    if (auto_start !== false) {
      this.activateCurrentTurn(run, null);
    }
    this.persist(run);

    const brief = auto_start !== false ? this.buildCurrentBrief(run, { waveStatus: "wave_started" }) : null;
    return {
      run,
      brief,
      wave_status: brief ? "wave_started" : run.status,
      wave: brief ? this.getWaveMeta(run, brief.wave_index) : null,
    };
  }

  initAgentStates(agents, now = new Date().toISOString()) {
    const states = {};
    for (const a of agents) {
      states[a.id] = {
        status: "pending",
        speech: "",
        output: "",
        round: 0,
        score: null,
        notes: [],
        updated_at: now,
      };
    }
    return states;
  }

  runLanguage(run) {
    if (run && LANGUAGES.includes(run.language)) return run.language;
    return detectLanguage(`${run?.goal || ""} ${run?.context || ""}`, this.store.getSettings().language);
  }

  /**
   * Start a prepared ("ready") run, resume an already-running run (returning its current brief),
   * or re-run a completed/cancelled run from scratch. When `runId` is omitted, resolves the latest run.
   */
  startPreparedRun(runId) {
    const run = runId ? this.getRun(runId, { fresh: true }) : this.getLatestRun({ fresh: true });
    if (!run) throw new Error(runId ? `Run "${runId}" not found.` : "No Solomon stage run found.");
    if (run.status === "running") {
      const brief = this.buildCurrentBrief(run, { waveStatus: "wave_started" });
      return {
        run,
        brief,
        wave_status: brief ? "wave_started" : "running",
        wave: brief ? this.getWaveMeta(run, brief.wave_index) : null,
      };
    }
    const vi = this.runLanguage(run) === "vi";
    const now = new Date().toISOString();
    run.status = "running";
    run.cursor = 0;
    run.handoff = null;
    run.pending_approval = null;
    run.revision_feedback = null;
    run.agent_revision_feedback = {};
    run.selected_specialists = null;
    run.history = [];
    run.final_output = "";
    run.verifier_retries = {};
    run.quality = {
      issue_ledger: [],
      claim_ledger: [],
      verifier_results: [],
      pairwise: null,
      preflight: null,
    };
    run.loop = {
      round: 1,
      max_rounds: run.team.loop?.max_rounds || 1,
      target_score: run.team.loop?.target_score || 8.5,
      best_score: null,
      best_round: null,
      best_output: "",
      best_quality_tuple: null,
      stop_reason: null,
      history: [],
    };
    run.agent_states = this.initAgentStates(run.team.agents, now);
    run.queue = this.buildInitialQueue(run.team, { preflight: Boolean(run.preflight_enabled) });
    this.pushFeed(run, {
      kind: "start",
      text: vi ? `Bắt đầu chạy ${run.team.name}` : `Started ${run.team.name}`,
    });
    this.activateCurrentTurn(run, null);
    this.persist(run);
    const brief = this.buildCurrentBrief(run, { waveStatus: "wave_started" });
    return {
      run,
      brief,
      wave_status: brief ? "wave_started" : run.status,
      wave: brief ? this.getWaveMeta(run, brief.wave_index) : null,
    };
  }

  /**
   * Stop a running or paused run cleanly. When `runId` is omitted, stops the latest run.
   */
  cancelRun(runId) {
    const run = runId ? this.getRun(runId, { fresh: true }) : this.getLatestRun({ fresh: true });
    if (!run) throw new Error(runId ? `Run "${runId}" not found.` : "No Solomon stage run found.");
    const vi = this.runLanguage(run) === "vi";
    const now = new Date().toISOString();
    run.status = "cancelled";
    run.handoff = null;
    run.pending_approval = null;
    for (const st of Object.values(run.agent_states || {})) {
      if (st.status === "running" || st.status === "waiting") {
        st.status = "pending";
        st.speech = "";
        st.updated_at = now;
      }
    }
    this.pushFeed(run, { kind: "stop", text: vi ? "Đã dừng phiên" : "Run stopped" });
    this.persist(run);
    return run;
  }

  /**
   * Update a run's team and/or goal/context (e.g. after editing agents/graph/outfits in Canvas
   * or supplementing requirements via chat before clicking Run).
   * If the run is ready/cancelled/completed, rebuilds queue cleanly and keeps status "ready";
   * if currently running, updates bot visuals/outfits in-place without losing progress.
   */
  updateRunTeam(runId, rawTeam, { goal, context } = {}) {
    const run = runId ? this.getRun(runId, { fresh: true }) : this.getLatestRun({ fresh: true });
    if (!run) {
      throw new Error(runId ? `Không tìm thấy phiên "${runId}".` : "No Solomon stage run found.");
    }
    if (rawTeam && typeof rawTeam === "object") {
      const team = normalizeTeam(rawTeam, { builtin: Boolean(rawTeam?.builtin) });
      run.team = team;
    }
    if (typeof goal === "string" && goal.trim()) {
      const prevGoal = run.goal;
      const cleanGoal = goal.trim();
      run.goal = cleanGoal;
      if (!run.title || run.title === String(prevGoal || "").slice(0, 120)) {
        run.title = cleanGoal.slice(0, 120);
      }
    }
    if (typeof context === "string") {
      run.context = context.trim().slice(0, 6000);
    }

    const team = run.team;
    if (run.status === "ready" || run.status === "cancelled" || run.status === "completed") {
      const now = new Date().toISOString();
      run.agent_states = this.initAgentStates(team.agents, now);
      run.queue = this.buildInitialQueue(team, { preflight: Boolean(run.preflight_enabled ?? team.preflight) });
      run.cursor = 0;
      run.handoff = null;
      run.pending_approval = null;
      run.status = "ready";
      run.loop.max_rounds = team.loop?.max_rounds || 1;
      run.loop.target_score = team.loop?.target_score || 8.5;
    } else {
      // Preserve active progress while keeping agent_states in sync
      const now = new Date().toISOString();
      for (const a of team.agents) {
        if (!run.agent_states[a.id]) {
          run.agent_states[a.id] = {
            status: "pending",
            speech: "",
            output: "",
            round: 0,
            score: null,
            notes: [],
            updated_at: now,
          };
        }
      }
    }
    this.persist(run);
    return run;
  }

  buildInitialQueue(team, { preflight = false } = {}) {
    const agents = team.agents;
    const usePreflight = Boolean(preflight || team.preflight);
    const preflightAgent = agents.find((a) => a.is_preflight) || agents[0];
    const baseQueue = this.buildModeQueue(team);

    if (usePreflight && preflightAgent) {
      const shifted = baseQueue.map((item) => ({
        ...item,
        wave: (item.wave ?? 0) + 1,
      }));
      return [
        {
          agent_id: preflightAgent.id,
          phase: "preflight",
          round: 0,
          wave: 0,
          done: false,
        },
        ...shifted,
      ];
    }
    return baseQueue;
  }

  buildModeQueue(team) {
    const agents = team.agents;

    if ((team.mode === "graph" || team.mode === "pipeline") && team.graph && Array.isArray(team.graph.edges) && team.graph.edges.length) {
      return this.buildGraphWavesQueue(agents, team.graph.edges);
    }

    // If `mode === "graph"` without explicit edges, auto-infer layered parallel fan-out -> (optional critics/judges) -> synthesizer fan-in
    if (team.mode === "graph") {
      const { workers, reviewers, synth } = inferGraphLayers(agents);
      const q = [];
      let w = 0;
      if (workers.length) {
        const workerWave = w++;
        for (const ag of workers) {
          q.push({ agent_id: ag.id, phase: "execute", round: 1, wave: workerWave, done: false });
        }
      }
      if (reviewers.length) {
        const revWave = w++;
        for (const r of reviewers) {
          const revPhase = r.is_judge && workers.length >= 2 ? "pairwise_judge" : "audit";
          q.push({ agent_id: r.id, phase: revPhase, round: 1, wave: revWave, done: false });
        }
      }
      if (synth) {
        q.push({ agent_id: synth.id, phase: "synthesis", round: 1, wave: w++, done: false });
      }
      return q;
    }

    if (team.mode === "explore_prune") {
      const synth = agents.find((a) => a.is_synthesizer) || agents[agents.length - 1];
      let judge = agents.find((a) => a.is_judge && a.id !== synth.id) || null;
      if (!judge && agents.length >= 4) {
        const candidates = agents.filter((a) => a.id !== synth.id);
        judge = candidates[candidates.length - 1];
      }
      const explorers = agents.filter((a) => a.id !== synth.id && (!judge || a.id !== judge.id));
      const actualExplorers = explorers.length ? explorers : [agents[0]];
      const actualJudge = judge || synth;
      const q = [];
      for (const exp of actualExplorers) {
        q.push({ agent_id: exp.id, phase: "explore", round: 1, wave: 0, done: false });
      }
      q.push({ agent_id: actualJudge.id, phase: "pairwise_judge", round: 1, wave: 1, done: false });
      q.push({ agent_id: synth.id, phase: "crossover", round: 1, wave: 2, done: false });
      return q;
    }

    if (team.mode === "debate") {
      const synth = agents.find((a) => a.is_synthesizer) || agents[agents.length - 1];
      const panelists = agents.filter((a) => a.id !== synth.id);
      const rounds = team.debate_rounds || 1;
      const q = [];
      let w = 0;
      for (let r = 1; r <= rounds; r += 1) {
        const wave = w++;
        for (const p of panelists) {
          q.push({
            agent_id: p.id,
            phase: r === 1 ? "opening" : "rebuttal",
            round: r,
            wave,
            done: false,
          });
        }
      }
      q.push({ agent_id: synth.id, phase: "synthesis", round: rounds, wave: w++, done: false });
      return q;
    }

    if (team.mode === "critic_loop") {
      const critic = agents.find((a) => a.is_critic) || agents[agents.length - 1];
      const producers = agents.filter((a) => a.id !== critic.id);
      let w = 0;
      return [
        ...producers.map((p) => ({ agent_id: p.id, phase: "produce", round: 1, wave: w++, done: false })),
        { agent_id: critic.id, phase: "critique", round: 1, wave: w++, done: false },
      ];
    }

    if (team.mode === "auto_router") {
      return [{ agent_id: agents[0].id, phase: "route", round: 1, wave: 0, done: false }];
    }

    // Default: pipeline (sequential waves)
    return agents.map((a, idx) => ({ agent_id: a.id, phase: "execute", round: 1, wave: idx, done: false }));
  }

  buildGraphWavesQueue(agents, edges) {
    const ids = agents.map((a) => a.id);
    const agentMap = new Map(agents.map((a) => [a.id, a]));
    const idSet = new Set(ids);
    const inDeg = new Map(ids.map((id) => [id, 0]));
    const adj = new Map(ids.map((id) => [id, []]));
    const inParents = new Map(ids.map((id) => [id, new Set()]));

    for (const e of edges) {
      if (idSet.has(e.from) && idSet.has(e.to) && e.from !== e.to) {
        adj.get(e.from).push(e.to);
        inDeg.set(e.to, inDeg.get(e.to) + 1);
        inParents.get(e.to).add(e.from);
      }
    }

    const placed = new Set();
    const waves = [];

    while (placed.size < ids.length) {
      const ready = ids.filter((id) => !placed.has(id) && inDeg.get(id) === 0);
      if (!ready.length) {
        // Cycle fallback: place remaining agents in one wave
        const rem = ids.filter((id) => !placed.has(id));
        for (const id of rem) placed.add(id);
        waves.push(rem);
        break;
      }
      for (const id of ready) placed.add(id);
      waves.push(ready);
      for (const id of ready) {
        for (const next of adj.get(id)) {
          inDeg.set(next, Math.max(0, inDeg.get(next) - 1));
        }
      }
    }

    const totalWaves = waves.length;
    const queue = [];
    for (let w = 0; w < totalWaves; w += 1) {
      const waveIds = waves[w];
      for (const id of waveIds) {
        const ag = agentMap.get(id);
        const parentCount = inParents.get(id)?.size || 0;
        let phase = "execute";
        if (ag?.is_judge && w > 0 && parentCount >= 2) {
          phase = "pairwise_judge";
        } else if (ag?.is_critic && w > 0 && parentCount >= 1) {
          phase = "audit";
        } else if (ag?.is_synthesizer && w > 0) {
          phase = "synthesis";
        } else if (totalWaves >= 2 && w === totalWaves - 1 && waveIds.length === 1 && parentCount >= 2) {
          phase = "synthesis";
        }
        queue.push({ agent_id: id, phase, round: 1, wave: w, done: false });
      }
    }

    return queue;
  }

  getActiveWaveTurns(run) {
    const head = run.queue[run.cursor];
    if (!head) return [];
    const targetWave = head.wave;
    const turns = [];
    for (let i = run.cursor; i < run.queue.length; i += 1) {
      const item = run.queue[i];
      if (targetWave !== undefined) {
        if (item.wave !== targetWave) break;
      } else if (i !== run.cursor) {
        break;
      }
      if (!item.done) turns.push({ turn: item, index: i });
    }
    return turns;
  }

  getWaveMeta(run, targetWave) {
    if (!run || !Array.isArray(run.queue)) return null;
    const waveIdx =
      targetWave !== undefined && targetWave !== null
        ? targetWave
        : run.queue[run.cursor]?.wave ?? 0;
    const items = run.queue.filter((item) => (item.wave ?? 0) === waveIdx);
    const total_agent_ids = items.map((i) => i.agent_id);
    const completed_agent_ids = items.filter((i) => i.done).map((i) => i.agent_id);
    const remaining_agent_ids = items.filter((i) => !i.done).map((i) => i.agent_id);
    return {
      wave_index: waveIdx,
      wave_id: `wave-${waveIdx}`,
      total_agent_ids,
      completed_agent_ids,
      remaining_agent_ids,
      is_parallel: total_agent_ids.length > 1,
    };
  }

  activateCurrentTurn(run, fromAgentId) {
    const activeWave = this.getActiveWaveTurns(run);
    if (!activeWave.length) {
      run.status = "completed";
      run.handoff = null;
      return;
    }
    const now = new Date().toISOString();
    const lang = this.runLanguage(run);
    const vi = lang === "vi";
    for (const { turn } of activeWave) {
      const st = run.agent_states[turn.agent_id];
      if (!st) continue;
      st.status = "running";
      st.round = turn.round;
      st.speech = this.defaultThinkingLabel(turn.phase, lang);
      st.updated_at = now;
    }

    const firstTurn = activeWave[0].turn;
    const agent = run.team.agents.find((a) => a.id === firstTurn.agent_id);
    if (fromAgentId && fromAgentId !== firstTurn.agent_id) {
      const fromAgent = run.team.agents.find((a) => a.id === fromAgentId);
      run.handoff = {
        from: fromAgentId,
        to: firstTurn.agent_id,
        label: `${fromAgent?.name || fromAgentId} -> ${agent?.name || firstTurn.agent_id}`,
        at: now,
      };
      this.pushFeed(run, {
        kind: "handoff",
        agent_id: firstTurn.agent_id,
        agent_name: agent?.name,
        text: vi
          ? `Chuyển bước: ${fromAgent?.name || fromAgentId} -> ${agent?.name || firstTurn.agent_id}`
          : `Handoff: ${fromAgent?.name || fromAgentId} -> ${agent?.name || firstTurn.agent_id}`,
      });
    } else {
      run.handoff = null;
    }
  }

  defaultThinkingLabel(phase, lang = "en") {
    const vi = lang === "vi";
    switch (phase) {
      case "preflight":
        return vi ? "Đang rà soát đề bài" : "Reviewing brief";
      case "route":
        return vi ? "Đang điều phối" : "Routing squad";
      case "opening":
        return vi ? "Đang lập luận" : "Drafting stance";
      case "rebuttal":
        return vi ? "Đang phản biện" : "Rebutting";
      case "explore":
        return vi ? "Đang khám phá nhánh" : "Exploring branch";
      case "pairwise_judge":
        return vi ? "Đang so sánh cặp" : "Judging pairs";
      case "crossover":
        return vi ? "Đang lai ghép tối ưu" : "Synthesizing best";
      case "synthesis":
      case "synthesize":
        return vi ? "Đang tổng hợp" : "Synthesizing";
      case "critique":
        return vi ? "Đang chấm điểm" : "Scoring draft";
      case "audit":
        return vi ? "Đang phản biện & kiểm toán" : "Auditing & red-teaming";
      case "produce":
        return vi ? "Đang soạn thảo" : "Drafting";
      default:
        return vi ? "Đang suy nghĩ" : "Thinking";
    }
  }

  // --------------------------------------------------------------- live speak

  agentSpeak(runId, agentId, message) {
    const run = this.getRun(runId);
    if (!run) throw new Error(`Không tìm thấy phiên ${runId}.`);
    const st = run.agent_states[agentId];
    if (!st) throw new Error(`Không có agent "${agentId}" trong phiên ${runId}.`);
    const text = String(message || "").trim().slice(0, 120);
    if (!text) throw new Error("Nội dung `message` không được trống.");

    const agent = run.team.agents.find((a) => a.id === agentId);
    st.speech = text;
    st.notes = [...(st.notes || []).slice(-7), text];
    st.updated_at = new Date().toISOString();
    this.pushFeed(run, {
      kind: "speak",
      agent_id: agentId,
      agent_name: agent?.name || agentId,
      text,
    });
    this.persist(run);
    return run;
  }

  // ------------------------------------------------------------ step complete

  ensureQualityState(run) {
    if (!run.quality || typeof run.quality !== "object") {
      run.quality = {
        issue_ledger: [],
        claim_ledger: [],
        verifier_results: [],
        pairwise: null,
        preflight: null,
      };
    }
    if (!Array.isArray(run.quality.issue_ledger)) run.quality.issue_ledger = [];
    if (!Array.isArray(run.quality.claim_ledger)) run.quality.claim_ledger = [];
    if (!Array.isArray(run.quality.verifier_results)) run.quality.verifier_results = [];
    if (!run.verifier_retries || typeof run.verifier_retries !== "object") run.verifier_retries = {};
    return run.quality;
  }

  /**
   * Complete an active agent's turn (supports sequential, parallel-wave, debate,
   * rubric-gated critic_loop, explore_prune, preflight, claim ledgers, and deterministic verifiers).
   */
  completeStep({
    run_id,
    agent_id,
    speech,
    output,
    score,
    selected_agents,
    memory_facts,
    key_points,
    rubric_scores,
    issues,
    issue_updates,
    resolved_issues,
    checked_points,
    claims,
    claim_verdicts,
    calculations,
    pairwise_comparisons,
    ambiguity,
    clarifying_questions,
    default_assumptions,
    core_mechanism,
  }) {
    const run = this.getRun(run_id);
    if (!run) throw new Error(`Không tìm thấy phiên "${run_id}".`);
    if (run.status === "waiting_approval") {
      throw new Error(
        `Phiên "${run_id}" đang chờ người dùng duyệt bước "${run.pending_approval?.agent_name}". Hãy hỏi người dùng hoặc dùng approve_gate trước.`
      );
    }
    if (run.status === "ready") {
      // Allow seamless start if Claude submits directly
      run.status = "running";
      this.activateCurrentTurn(run, null);
    }
    if (run.status !== "running") {
      throw new Error(`Phiên "${run_id}" đã kết thúc (${run.status}).`);
    }

    const activeWave = this.getActiveWaveTurns(run);
    if (!activeWave.length) {
      run.status = "completed";
      this.persist(run);
      return { run, brief: null };
    }

    let matched = activeWave[0];
    if (agent_id) {
      const found = activeWave.find((w) => w.turn.agent_id === agent_id);
      if (!found) {
        const expected = activeWave.map((w) => w.turn.agent_id).join(", ");
        throw new Error(
          `Hiện đang là lượt của agent "${expected}", không phải "${agent_id}".`
        );
      }
      matched = found;
    }

    const { turn, index: turnIndex } = matched;
    const agent = run.team.agents.find((a) => a.id === turn.agent_id);
    const st = run.agent_states[turn.agent_id];
    const vi = this.runLanguage(run) === "vi";
    const cleanSpeech =
      String(speech || "").trim().slice(0, 120) || (vi ? "Đã hoàn tất" : "Done");
    const cleanOutput = String(output || "").trim();
    if (!cleanOutput) {
      throw new Error(
        vi
          ? "Cần truyền `output` (kết quả thực tế của agent này)."
          : "`output` (the agent's substantive contribution) is required."
      );
    }

    const quality = this.ensureQualityState(run);
    const settings = this.store.getSettings();

    // P2: Enforce open blocker issue resolution on producer refinement rounds
    if (run.team.mode === "critic_loop" && turn.phase === "produce" && turn.round > 1) {
      const resCheck = validateProducerResolution({
        issueLedger: quality.issue_ledger,
        resolvedIssues: resolved_issues,
      });
      if (!resCheck.valid) {
        throw new Error(resCheck.error);
      }
    }

    // P2: Pre-validate critique turns before mutating state (anti-sycophancy + weighted rubric)
    let critiqueEval = null;
    if (run.team.mode === "critic_loop" && turn.phase === "critique") {
      critiqueEval = evaluateCritique({
        rubric: run.team.rubric,
        rubricScores: rubric_scores,
        rawScore: score,
        issues,
        issueUpdates: issue_updates,
        checkedPoints: checked_points,
        targetScore: run.loop.target_score,
        round: turn.round,
        issueLedger: quality.issue_ledger,
      });
      if (!critiqueEval.valid) {
        throw new Error(critiqueEval.error);
      }
    }

    // P3: Run deterministic verifiers attached to this agent (or team-level verifiers on final step)
    const undoneCount = run.queue.filter((q) => !q.done).length;
    const isFinalQueueStep =
      undoneCount === 1 &&
      turn.phase !== "route" &&
      turn.phase !== "preflight" &&
      !(run.team.mode === "critic_loop" && turn.phase === "critique" && critiqueEval && !critiqueEval.passed && turn.round < run.loop.max_rounds);

    const attachedVerifiers = normalizeVerifiers([
      ...(Array.isArray(agent.verify_after) ? agent.verify_after : []),
      ...(isFinalQueueStep && Array.isArray(run.team.verifiers) ? run.team.verifiers : []),
    ]);

    if (attachedVerifiers.length && turn.phase !== "preflight") {
      const verRes = runVerifiers({
        verifiers: attachedVerifiers,
        output: cleanOutput,
        claims: Array.isArray(claims) ? claims : [],
        calculations: Array.isArray(calculations) ? calculations : [],
        context: run.context || "",
        settings,
        cwd: run.cwd || null,
      });

      const retryKey = `${turnIndex}:${agent.id}`;
      const priorRetries = run.verifier_retries[retryKey] || 0;
      quality.verifier_results.push({
        step_index: turnIndex,
        agent_id: agent.id,
        passed: verRes.passed,
        attempt: priorRetries + 1,
        failures: verRes.failures,
        at: new Date().toISOString(),
      });

      if (!verRes.passed && priorRetries < (verRes.max_retries ?? 2)) {
        run.verifier_retries[retryKey] = priorRetries + 1;
        const failLines = verRes.failures.map((f) => `- [${f.kind}] ${f.message}`).join("\n");
        const failMsg = vi
          ? `KIỂM CHỨNG TẤT ĐỊNH THẤT BẠI (lần ${priorRetries + 1}/${verRes.max_retries}): Hãy sửa chính xác các lỗi sau rồi gọi lại \`step_complete\`:\n${failLines}`
          : `DETERMINISTIC VERIFICATION FAILED (attempt ${priorRetries + 1}/${verRes.max_retries}): Fix these exact errors and re-submit \`step_complete\`:\n${failLines}`;
        if (!run.agent_revision_feedback || typeof run.agent_revision_feedback !== "object") {
          run.agent_revision_feedback = {};
        }
        run.agent_revision_feedback[agent.id] = failMsg;
        if (activeWave.length <= 1) {
          run.revision_feedback = failMsg;
        }
        st.status = "running";
        st.speech = vi ? "Đang sửa lỗi kiểm chứng" : "Fixing verifier errors";
        st.updated_at = new Date().toISOString();
        this.pushFeed(run, {
          kind: "verify_fail",
          agent_id: agent.id,
          agent_name: agent.name,
          text: vi
            ? `Kiểm chứng thất bại (${verRes.failures.length} lỗi) — đang tự sửa`
            : `Verification failed (${verRes.failures.length} issues) — auto-retrying`,
        });
        this.persist(run);
        const retryBrief = this.buildCurrentBrief(run, {
          waveStatus: "retry_agent",
          focusAgentId: agent.id,
        });
        return {
          run,
          brief: retryBrief,
          verification_failed: verRes,
          wave_status: "retry_agent",
          retry_agent_id: agent.id,
          wave: this.getWaveMeta(run, turn.wave),
        };
      }
      run.verifier_retries[retryKey] = 0;
    }

    const numericScore =
      critiqueEval !== null
        ? critiqueEval.computed_score
        : score !== undefined && score !== null && !Number.isNaN(Number(score))
          ? Math.max(0, Math.min(10, Math.round(Number(score) * 10) / 10))
          : null;

    const cleanKeyPoints = Array.isArray(key_points)
      ? key_points.map((k) => String(k || "").trim().slice(0, 180)).filter(Boolean).slice(0, 6)
      : [];

    const now = new Date().toISOString();
    st.speech = cleanSpeech;
    st.output = cleanOutput;
    st.round = turn.round;
    if (numericScore !== null) st.score = numericScore;
    st.notes = [...(st.notes || []).slice(-7), cleanSpeech];
    st.updated_at = now;

    // P2: Record producer issue resolutions, non-loop audit issues, claims, and claim verdicts
    if (resolved_issues) {
      attachProducerResolutions(quality.issue_ledger, resolved_issues, turn.round);
    }
    if (
      Array.isArray(issues) &&
      issues.length &&
      !(run.team.mode === "critic_loop" && turn.phase === "critique")
    ) {
      recordIssues(quality.issue_ledger, issues, {
        round: turn.round,
        authorId: agent.id,
      });
    }
    if (Array.isArray(claims) && claims.length) {
      recordClaims(quality.claim_ledger, claims, {
        agentId: agent.id,
        agentName: agent.name,
        round: turn.round,
      });
    }
    if (Array.isArray(claim_verdicts) && claim_verdicts.length) {
      applyClaimVerdicts(quality.claim_ledger, claim_verdicts, {
        reviewerId: agent.id,
        round: turn.round,
      });
    }

    const record = {
      step_index: turnIndex,
      agent_id: agent.id,
      agent_name: agent.name,
      role: agent.role,
      phase: turn.phase,
      round: turn.round,
      wave: turn.wave ?? 0,
      speech: cleanSpeech,
      output: cleanOutput,
      ...(cleanKeyPoints.length ? { key_points: cleanKeyPoints } : {}),
      ...(core_mechanism ? { core_mechanism: String(core_mechanism).trim().slice(0, 180) } : {}),
      score: numericScore,
      ...(critiqueEval?.used_rubric ? { rubric_scores: critiqueEval.rubric_scores } : {}),
      at: now,
    };
    run.history.push(record);
    if (run.agent_revision_feedback && typeof run.agent_revision_feedback === "object") {
      delete run.agent_revision_feedback[agent.id];
    }
    if (!run.agent_revision_feedback || Object.keys(run.agent_revision_feedback).length === 0) {
      run.revision_feedback = null;
    }

    // Silent background Knowledge Graph capture (zero UI, zero extra turns)
    if (
      Array.isArray(memory_facts) &&
      memory_facts.length &&
      this.store.memory &&
      settings.memory_enabled !== false
    ) {
      try {
        const res = this.store.memory.recordFacts(memory_facts, {
          runId: run.run_id,
          scope: run.scope && run.scope !== "global" ? run.scope : null,
        });
        if (res.added > 0 || res.updated > 0) {
          run.memory_recorded = true;
        }
      } catch {
        // Never disrupt stage execution on memory I/O failure
      }
    }

    this.pushFeed(run, {
      kind: numericScore !== null ? "score" : "complete",
      agent_id: agent.id,
      agent_name: agent.name,
      score: numericScore,
      round: turn.round,
      text: numericScore !== null ? `${cleanSpeech} (${numericScore}/10)` : cleanSpeech,
    });

    // P3: Pre-Flight Ambiguity Gate handling
    if (turn.phase === "preflight") {
      const cleanAmb = String(ambiguity || "low").toLowerCase();
      const qs = Array.isArray(clarifying_questions)
        ? clarifying_questions.map((q) => String(q || "").trim().slice(0, 220)).filter(Boolean).slice(0, 4)
        : [];
      const defaults = Array.isArray(default_assumptions)
        ? default_assumptions.map((d) => String(d || "").trim().slice(0, 220)).filter(Boolean).slice(0, 4)
        : [];
      quality.preflight = {
        ambiguity: cleanAmb,
        questions: qs,
        default_assumptions: defaults,
      };
      if (cleanAmb === "high" && qs.length) {
        st.status = "waiting";
        run.status = "waiting_approval";
        run.pending_approval = {
          kind: "clarification",
          agent_id: agent.id,
          agent_name: agent.name,
          step_index: turnIndex,
          summary: cleanSpeech,
          questions: qs,
          default_assumptions: defaults,
          output_preview: cleanOutput.slice(0, 600),
        };
        this.pushFeed(run, {
          kind: "approval",
          agent_id: agent.id,
          agent_name: agent.name,
          text: vi
            ? `Cần làm rõ ${qs.length} câu hỏi trước khi chạy cả đội`
            : `Needs ${qs.length} clarifications before running the squad`,
        });
        this.persist(run);
        return {
          run,
          brief: null,
          waiting_approval: run.pending_approval,
        };
      }
    }

    // Mode-specific branching BEFORE advancing cursor
    if (run.team.mode === "auto_router" && turn.phase === "route") {
      this.handleAutoRoute(run, selected_agents);
    } else if (run.team.mode === "critic_loop" && turn.phase === "critique") {
      this.handleCriticLoopEvaluation(run, record, critiqueEval);
    } else if (turn.phase === "pairwise_judge") {
      const candidateIds =
        run.team.mode === "explore_prune"
          ? [...new Set(run.history.filter((h) => h.phase === "explore").map((h) => h.agent_id))]
          : [...new Set(this.selectPriorHandoffs(run, turn).map((h) => h.agent_id))];
      if (run.team.mode === "explore_prune" || (candidateIds.length >= 2 && Array.isArray(pairwise_comparisons) && pairwise_comparisons.length)) {
        quality.pairwise = evaluatePairwiseRankings(candidateIds, pairwise_comparisons);
      }
    }

    // Check human approval gate
    const hasMoreAfter = turnIndex + 1 < run.queue.length || activeWave.length > 1;
    if (agent.approval_after && hasMoreAfter && turn.phase !== "preflight") {
      st.status = "waiting";
      run.status = "waiting_approval";
      run.pending_approval = {
        kind: "approval",
        agent_id: agent.id,
        agent_name: agent.name,
        step_index: turnIndex,
        summary: cleanSpeech,
        output_preview: cleanOutput.slice(0, 600),
      };
      this.pushFeed(run, {
        kind: "approval",
        agent_id: agent.id,
        agent_name: agent.name,
        text: vi
          ? `Đang chờ bạn duyệt kết quả của ${agent.name}`
          : `Waiting for approval after ${agent.name}`,
      });
      this.persist(run);
      return {
        run,
        brief: null,
        waiting_approval: run.pending_approval,
      };
    }

    turn.done = true;
    st.status = "done";
    return this.advanceRun(run, agent.id, cleanOutput);
  }

  handleAutoRoute(run, selectedAgents) {
    const lead = run.team.agents[0];
    const specialists = run.team.agents.slice(1);
    const validIds = new Set(specialists.map((s) => s.id));
    let chosen = Array.isArray(selectedAgents)
      ? selectedAgents.map((id) => String(id).trim()).filter((id) => validIds.has(id))
      : [];
    chosen = [...new Set(chosen)];
    if (chosen.length === 0) {
      chosen = specialists.slice(0, Math.min(2, specialists.length)).map((s) => s.id);
    }
    run.selected_specialists = chosen;
    const vi = this.runLanguage(run) === "vi";
    const chosenSet = new Set(chosen);
    for (const spec of specialists) {
      if (!chosenSet.has(spec.id)) {
        run.agent_states[spec.id].status = "skipped";
        run.agent_states[spec.id].speech = vi ? "Không cần triệu tập" : "Not needed";
      }
    }
    let nextWave = run.queue.length;
    const isReviewSpec = (specId) => {
      const ag = specialists.find((s) => s.id === specId);
      if (!ag) return false;
      if (ag.is_critic || ag.is_judge) return true;
      const hay = `${ag.id} ${ag.name} ${ag.role}`.toLowerCase();
      return /critic|review|judge|skeptic|audit|qa|phan bien|hoai nghi|giam khao|kiem dinh|bao mat/.test(hay);
    };
    const primarySpecs = chosen.filter((id) => !isReviewSpec(id));
    const reviewSpecs = chosen.filter((id) => isReviewSpec(id));

    // Automatically run independent domain specialists in parallel in one wave,
    // followed by critic/review specialists (also parallel if multiple), then lead synthesis.
    if (primarySpecs.length) {
      const specWave = nextWave++;
      for (const specId of primarySpecs) {
        run.queue.push({ agent_id: specId, phase: "specialist", round: 1, wave: specWave, done: false });
      }
    }
    if (reviewSpecs.length) {
      const reviewWave = nextWave++;
      for (const specId of reviewSpecs) {
        run.queue.push({ agent_id: specId, phase: "specialist", round: 1, wave: reviewWave, done: false });
      }
    }
    run.queue.push({ agent_id: lead.id, phase: "synthesize", round: 2, wave: nextWave++, done: false });
  }

  handleCriticLoopEvaluation(run, critiqueRecord, critiqueEval) {
    const critic =
      run.team.agents.find((a) => a.is_critic) || run.team.agents[run.team.agents.length - 1];
    const producers = run.team.agents.filter((a) => a.id !== critic.id);
    const round = critiqueRecord.round;
    const roundDrafts = run.history.filter(
      (h) => h.round === round && h.phase === "produce"
    );
    const latestDraft = roundDrafts.length ? roundDrafts[roundDrafts.length - 1].output : "";
    const quality = this.ensureQualityState(run);

    const evalResult =
      critiqueEval ||
      evaluateCritique({
        rubric: run.team.rubric,
        rawScore: critiqueRecord.score,
        targetScore: run.loop.target_score,
        round,
        issueLedger: quality.issue_ledger,
      });

    quality.issue_ledger = evalResult.next_ledger;
    const score = evalResult.computed_score;

    // Learn recurring blocker/major defects silently in Anti-Pattern Memory
    if (
      this.store.memory &&
      typeof this.store.memory.recordQualityIssue === "function" &&
      this.store.getSettings().memory_enabled !== false
    ) {
      for (const iss of evalResult.new_issues || []) {
        if (iss.severity === "blocker" || iss.severity === "major") {
          try {
            this.store.memory.recordQualityIssue(iss, {
              scope: run.scope || "global",
              runId: run.run_id,
            });
          } catch {
            // Non-fatal
          }
        }
      }
    }

    run.loop.history.push({
      round,
      score,
      ...(evalResult.used_rubric ? { rubric_scores: evalResult.rubric_scores } : {}),
      open_blockers: evalResult.open_blockers,
      failed_dimensions: evalResult.failed_dimensions,
      passed: evalResult.passed,
      critique: critiqueRecord.output,
      draft: latestDraft,
    });

    // Anti-regression best-draft selection: zero blockers > computed score > min axis score
    if (
      run.loop.best_score === null ||
      isBetterQualityTuple(evalResult.quality_tuple, run.loop.best_quality_tuple)
    ) {
      run.loop.best_score = score;
      run.loop.best_round = round;
      run.loop.best_output = latestDraft;
      run.loop.best_quality_tuple = evalResult.quality_tuple;
    }

    const maxRounds = run.loop.max_rounds;
    if (evalResult.passed) {
      run.loop.stop_reason = "target_reached";
    } else if (round >= maxRounds) {
      run.loop.stop_reason = "max_rounds";
    } else {
      const nextRound = round + 1;
      run.loop.round = nextRound;
      let nextWave = run.queue.length;
      for (const p of producers) {
        run.queue.push({ agent_id: p.id, phase: "produce", round: nextRound, wave: nextWave++, done: false });
      }
      run.queue.push({ agent_id: critic.id, phase: "critique", round: nextRound, wave: nextWave++, done: false });
    }
  }

  advanceRun(run, fromAgentId, lastOutput) {
    // Advance cursor past any completed turns at the front of queue
    while (run.cursor < run.queue.length && run.queue[run.cursor].done) {
      run.cursor += 1;
    }

    // If remaining uncompleted turns still belong to the same wave, stay on that wave
    const stillInWave = this.getActiveWaveTurns(run);
    if (stillInWave.length && run.agent_states[stillInWave[0].turn.agent_id]?.status === "running") {
      this.persist(run);
      const wave = this.getWaveMeta(run, stillInWave[0].turn.wave);
      return {
        run,
        brief: this.buildCurrentBrief(run, { waveStatus: "waiting_siblings" }),
        wave_status: "waiting_siblings",
        wave,
      };
    }

    if (run.cursor >= run.queue.length) {
      run.status = "completed";
      run.handoff = null;
      run.final_output =
        run.team.mode === "critic_loop" && run.loop.best_output
          ? run.loop.best_output
          : lastOutput;
      const vi = this.runLanguage(run) === "vi";
      this.pushFeed(run, {
        kind: "done",
        text:
          run.team.mode === "critic_loop" && run.loop.best_score !== null
            ? vi
              ? `Hoàn tất sau ${run.loop.history.length} vòng — bản tốt nhất: ${run.loop.best_score}/10 (vòng #${run.loop.best_round})`
              : `Completed after ${run.loop.history.length} rounds — best draft: ${run.loop.best_score}/10 (round #${run.loop.best_round})`
            : vi
              ? `Đội ${run.team.name} đã hoàn tất`
              : `${run.team.name} completed`,
      });
      if (
        !run.memory_recorded &&
        this.store.memory &&
        this.store.getSettings().memory_enabled !== false
      ) {
        try {
          this.store.memory.ingestCompletedRunFallback(run);
          run.memory_recorded = true;
        } catch {
          // Non-fatal
        }
      }
      this.persist(run);
      return { run, brief: null, wave_status: "completed", wave: null };
    }

    this.activateCurrentTurn(run, fromAgentId);
    this.persist(run);
    const nextBrief = this.buildCurrentBrief(run, { waveStatus: "next_wave_ready" });
    return {
      run,
      brief: nextBrief,
      wave_status: "next_wave_ready",
      wave: nextBrief ? this.getWaveMeta(run, nextBrief.wave_index) : null,
    };
  }

  // ------------------------------------------------------------- approve gate

  approveGate(runId, decision, feedback = "") {
    const run = this.getRun(runId);
    if (!run) throw new Error(`Không tìm thấy phiên "${runId}".`);
    if (run.status !== "waiting_approval" || !run.pending_approval) {
      throw new Error(`Phiên "${runId}" hiện không có bước nào đang chờ duyệt.`);
    }

    const pending = run.pending_approval;
    const st = run.agent_states[pending.agent_id];
    const cleanDecision = String(decision || "approve").toLowerCase();
    const cleanFeedback = String(feedback || "").trim();

    if (
      cleanFeedback &&
      this.store.memory &&
      this.store.getSettings().memory_enabled !== false
    ) {
      try {
        this.store.memory.recordApprovalFeedback(run, cleanDecision, cleanFeedback);
      } catch {
        // Non-fatal
      }
    }

    const vi = this.runLanguage(run) === "vi";
    if (cleanDecision === "reject" || cleanDecision === "cancel") {
      st.status = "failed";
      st.speech = cleanFeedback || (vi ? "Đã dừng" : "Stopped");
      run.status = "cancelled";
      run.pending_approval = null;
      this.pushFeed(run, {
        kind: "approval",
        agent_id: pending.agent_id,
        agent_name: pending.agent_name,
        text: vi
          ? `Đã dừng tại bước ${pending.agent_name}${cleanFeedback ? `: ${cleanFeedback}` : ""}`
          : `Stopped at ${pending.agent_name}${cleanFeedback ? `: ${cleanFeedback}` : ""}`,
      });
      this.persist(run);
      return { run, brief: null };
    }

    if (cleanDecision === "revise") {
      st.status = "running";
      st.speech = vi ? "Đang chỉnh sửa" : "Revising";
      run.status = "running";
      run.pending_approval = null;
      const fb =
        cleanFeedback || (vi ? "Hãy chỉnh sửa lại cho chặt chẽ hơn." : "Please revise and tighten this step.");
      run.revision_feedback = fb;
      if (!run.agent_revision_feedback || typeof run.agent_revision_feedback !== "object") {
        run.agent_revision_feedback = {};
      }
      run.agent_revision_feedback[pending.agent_id] = fb;
      this.pushFeed(run, {
        kind: "approval",
        agent_id: pending.agent_id,
        agent_name: pending.agent_name,
        text: vi
          ? `Yêu cầu ${pending.agent_name} sửa lại: ${run.revision_feedback}`
          : `Requested revision from ${pending.agent_name}: ${run.revision_feedback}`,
      });
      this.persist(run);
      const retryBrief = this.buildCurrentBrief(run, {
        waveStatus: "retry_agent",
        focusAgentId: pending.agent_id,
      });
      return {
        run,
        brief: retryBrief,
        wave_status: "retry_agent",
        retry_agent_id: pending.agent_id,
        wave: retryBrief ? this.getWaveMeta(run, retryBrief.wave_index) : null,
      };
    }

    // Default: approve
    if (run.queue[pending.step_index]) {
      run.queue[pending.step_index].done = true;
    }
    st.status = "done";
    run.status = "running";
    run.pending_approval = null;
    this.pushFeed(run, {
      kind: "approval",
      agent_id: pending.agent_id,
      agent_name: pending.agent_name,
      text: vi
        ? `Đã duyệt bước ${pending.agent_name}${cleanFeedback ? ` (${cleanFeedback})` : ""}`
        : `Approved ${pending.agent_name}${cleanFeedback ? ` (${cleanFeedback})` : ""}`,
    });
    if (cleanFeedback) {
      if (pending.kind === "clarification") {
        const addition = vi
          ? `Làm rõ từ người dùng:\n${cleanFeedback}`
          : `User clarification:\n${cleanFeedback}`;
        run.context = run.context ? `${run.context}\n\n${addition}`.slice(0, 6000) : addition.slice(0, 6000);
      } else {
        run.revision_feedback = vi
          ? `Ghi chú bổ sung từ người dùng sau khi duyệt: ${cleanFeedback}`
          : `Additional note from user after approval: ${cleanFeedback}`;
      }
    } else if (pending.kind === "clarification" && Array.isArray(pending.default_assumptions) && pending.default_assumptions.length) {
      const addition = vi
        ? `Giả định mặc định đã chốt:\n${pending.default_assumptions.map((d) => `- ${d}`).join("\n")}`
        : `Confirmed default assumptions:\n${pending.default_assumptions.map((d) => `- ${d}`).join("\n")}`;
      run.context = run.context ? `${run.context}\n\n${addition}`.slice(0, 6000) : addition.slice(0, 6000);
    }
    return this.advanceRun(run, pending.agent_id, st.output);
  }

  // ------------------------------------------------------------ brief builder

  /**
   * P1: Topology-aware Context Isolation — filter `prior_handoffs` so independent
   * parallel graph branches, blind debate openings, and explore_prune branches
   * never leak prematurely into each other, and critic_loop drops stale rounds.
   */
  selectPriorHandoffs(run, turn) {
    const history = Array.isArray(run.history) ? run.history : [];
    const formatEntry = (h) => ({
      agent_id: h.agent_id,
      agent: `${h.agent_name} (${h.role})`,
      phase: h.phase,
      round: h.round,
      score: h.score,
      ...(h.core_mechanism ? { core_mechanism: h.core_mechanism } : {}),
      ...(Array.isArray(h.key_points) && h.key_points.length ? { key_points: h.key_points } : {}),
      output: h.output,
    });

    if (turn.phase === "preflight") return [];

    // Graph mode (or pipeline with explicit graph edges): strictly pass ONLY direct incoming edges (`edge.to === turn.agent_id`)
    if (
      (run.team.mode === "graph" || run.team.mode === "pipeline") &&
      Array.isArray(run.team.graph?.edges) &&
      run.team.graph.edges.length
    ) {
      const parentIds = new Set(
        run.team.graph.edges
          .filter((e) => e.to === turn.agent_id && e.from !== "__input__")
          .map((e) => e.from)
      );
      if (parentIds.size === 0) return [];
      const latestByParent = new Map();
      for (const h of history) {
        if (parentIds.has(h.agent_id)) latestByParent.set(h.agent_id, h);
      }
      return Array.from(latestByParent.values()).map(formatEntry);
    }

    // Graph mode with auto-inferred parallel fan-out (no explicit edges): isolate Wave 0 siblings, pass all Wave 0 to Synthesis
    if (run.team.mode === "graph") {
      if ((turn.wave ?? 0) === 0) return [];
      return history
        .filter((h) => h.phase !== "preflight" && h.wave !== (turn.wave ?? 0))
        .map(formatEntry);
    }

    // Debate mode: Blind Opening in round 1; cross-panelist handoffs in rebuttal; final round in synthesis
    if (run.team.mode === "debate") {
      if (turn.phase === "opening") return [];
      if (turn.phase === "rebuttal") {
        const prevRound = Math.max(1, (turn.round || 2) - 1);
        return history
          .filter((h) => h.round === prevRound && h.agent_id !== turn.agent_id && h.phase !== "preflight")
          .map(formatEntry);
      }
      if (turn.phase === "synthesis") {
        const maxPanelRound = history
          .filter((h) => h.phase === "opening" || h.phase === "rebuttal")
          .reduce((m, h) => Math.max(m, h.round || 1), 1);
        return history
          .filter((h) => (h.phase === "opening" || h.phase === "rebuttal") && h.round === maxPanelRound)
          .map(formatEntry);
      }
    }

    // Critic Loop: keep attention sharp by passing ONLY latest draft & latest critique (drop stale rounds)
    if (run.team.mode === "critic_loop") {
      if (turn.phase === "produce") {
        if ((turn.round || 1) <= 1) return [];
        const prevRound = turn.round - 1;
        return history
          .filter((h) => h.round === prevRound && (h.phase === "produce" || h.phase === "critique"))
          .map(formatEntry);
      }
      if (turn.phase === "critique") {
        return history
          .filter((h) => h.round === turn.round && h.phase === "produce")
          .map(formatEntry);
      }
    }

    // Explore-Prune: Blind Divergence -> Pairwise Judge sees all options -> Crossover sees options + judge
    if (run.team.mode === "explore_prune") {
      if (turn.phase === "explore") return [];
      if (turn.phase === "pairwise_judge") {
        return history.filter((h) => h.phase === "explore").map(formatEntry);
      }
      if (turn.phase === "crossover") {
        return history
          .filter((h) => h.phase === "explore" || h.phase === "pairwise_judge")
          .map(formatEntry);
      }
    }

    // Pipeline / Auto-Router default (exclude preflight chatter and any same-wave parallel siblings)
    return history
      .filter((h) => h.phase !== "preflight" && (h.wave === undefined || h.wave !== turn.wave))
      .slice(-6)
      .map(formatEntry);
  }

  isCriticLikeTurn(agent, turn) {
    if (["critique", "audit", "rebuttal", "pairwise_judge"].includes(turn.phase)) return true;
    if (agent.is_critic || agent.is_judge) return true;
    const hay = `${agent.id} ${agent.name} ${agent.role}`.toLowerCase();
    return /critic|review|judge|skeptic|audit|qa|phan bien|hoai nghi|giam khao|kiem dinh|bao mat/.test(hay);
  }

  describeExecutionWaves(run) {
    if (!run || !Array.isArray(run.queue)) return [];
    const byWave = new Map();
    const order = [];
    for (const item of run.queue) {
      const w = item.wave ?? 0;
      if (!byWave.has(w)) {
        byWave.set(w, []);
        order.push(w);
      }
      const ag = run.team?.agents?.find((a) => a.id === item.agent_id);
      byWave.get(w).push({
        agent_id: item.agent_id,
        agent_name: ag?.name || item.agent_id,
        role: ag?.role || "",
        phase: item.phase,
        round: item.round,
        done: Boolean(item.done),
      });
    }
    return order.map((waveKey, idx) => {
      const steps = byWave.get(waveKey);
      return {
        wave: idx + 1,
        parallel: steps.length > 1,
        steps,
      };
    });
  }

  buildBriefForTurn(run, turn, activeWave, { waveStatus = "wave_started" } = {}) {
    const agent = run.team.agents.find((a) => a.id === turn.agent_id);
    if (!agent) return null;

    const lang = this.runLanguage(run);
    const vi = lang === "vi";
    const quality = this.ensureQualityState(run);
    const waveMeta = this.getWaveMeta(run, turn.wave);
    const extras = [];
    const workerExtras = [];
    const pushBoth = (msg) => {
      extras.push(msg);
      workerExtras.push(msg);
    };

    pushBoth(
      vi
        ? "NGÔN NGỮ: Luôn suy luận, đặt nhãn trạng thái `speech` (2–5 từ) và viết toàn bộ `output` bằng Tiếng Việt để khớp với ngôn ngữ câu hỏi của người dùng."
        : "LANGUAGE: Use English for all reasoning, short `speech` activity labels (2–5 words), and substantive `output` to match the language of the user's question."
    );

    if (activeWave.length > 1) {
      const peers = activeWave.map((w) => w.turn.agent_id).join(", ");
      extras.push(
        vi
          ? `NHÁNH SONG SONG ĐỘC LẬP (${activeWave.length} agent đang chạy cùng lúc: ${peers}): Nếu host hỗ trợ subagent song song (Antigravity \`invoke_subagent\`, Claude Code \`Agent\`, Codex \`spawn_agent\`), BẮT BUỘC điều phối đồng thời tất cả nhánh trong \`parallel_briefs\` bằng subagent tách bạch (truyền nguyên \`subagent_prompt\`) rồi nộp \`step_complete\` cho từng \`agent_id\`.`
          : `INDEPENDENT PARALLEL WAVE (${activeWave.length} agents active simultaneously: ${peers}): On subagent-capable hosts (Antigravity \`invoke_subagent\`, Claude Code \`Agent\`, Codex \`spawn_agent\`), dispatch ALL branches in \`parallel_briefs\` concurrently via isolated subagents (passing each \`subagent_prompt\` verbatim) and submit \`step_complete\` for each \`agent_id\`.`
      );
      workerExtras.push(
        vi
          ? "NHÁNH SONG SONG ĐỘC LẬP: Tư duy hoàn toàn độc lập theo vai trò của riêng bạn, không sao chép hay giả định góc nhìn của các nhánh song song khác."
          : "INDEPENDENT PARALLEL BRANCH: Reason completely independently from your own role without copying or assuming sibling branches."
      );
    }

    const priorHandoffs = this.selectPriorHandoffs(run, turn);
    const hasDownstreamWaves = run.queue.some((q) => (q.wave ?? 0) > (turn.wave ?? 0));

    if (turn.phase === "preflight") {
      extras.push(
        vi
          ? "GIAI ĐOẠN PRE-FLIGHT (Rà soát độ mơ hồ): Đánh giá xem đề bài có thiếu 1–3 dữ kiện sống còn làm thay đổi >50% hướng giải quyết không. Truyền `ambiguity` ('low' | 'medium' | 'high'). Nếu 'high', truyền kèm `clarifying_questions` (tối đa 3 câu sắc bén nhất) và `default_assumptions` (giả định hợp lý nếu người dùng muốn chạy ngay)."
          : "PRE-FLIGHT PHASE (Ambiguity Check): Assess whether the goal is missing 1–3 critical constraints that would change >50% of the solution. Pass `ambiguity` ('low' | 'medium' | 'high'). If 'high', also pass `clarifying_questions` (up to 3 sharp questions) and `default_assumptions`."
      );
    } else if (turn.phase === "route") {
      const roster = run.team.agents
        .slice(1)
        .map((s) => `- \`${s.id}\` (${s.name} — ${s.role}): ${s.prompt}`)
        .join("\n");
      extras.push(
        vi
          ? `NHIỆM VỤ ĐIỀU PHỐI: Chọn 2–3 chuyên gia phù hợp nhất từ danh sách bên dưới và truyền mảng ID vào tham số \`selected_agents\` khi gọi \`step_complete\`.\nDanh sách chuyên gia:\n${roster}`
          : `ROUTING TASK: Choose the 2–3 most relevant specialists below and pass their IDs in \`selected_agents\` when calling \`step_complete\`.\nAvailable specialists:\n${roster}`
      );
    } else if (turn.phase === "opening") {
      extras.push(
        vi
          ? "GIAI ĐOẠN TRANH BIỆN MÙ (Blind Opening): Tư duy hoàn toàn độc lập theo lập trường của vai trò này — giả sử chưa có ai trả lời trước bạn. Khuyến khích nộp kèm 2–5 tuyên bố/giả định cốt lõi trong `claims` (`basis`: verified|inferred|assumption, `risk_if_false`: high|medium|low)."
          : "BLIND OPENING PHASE: Reason completely independently from this role's stance — assume nobody else has spoken yet. Include 2–5 core claims/assumptions in `claims` (`basis`: verified|inferred|assumption, `risk_if_false`: high|medium|low)."
      );
    } else if (turn.phase === "rebuttal") {
      extras.push(
        vi
          ? "GIAI ĐOẠN PHẢN BIỆN CHÉO: Đọc lập luận vòng trước của các thành viên khác, tấn công trực tiếp vào các giả định yếu bằng phản ví dụ cụ thể (nộp `claim_verdicts` nếu có mã claim) và củng cố lập trường của bạn."
          : "CROSS-REBUTTAL PHASE: Examine the previous round's arguments from other panelists, attack weak assumptions with concrete counter-examples (submit `claim_verdicts` for claim IDs), and reinforce your stance."
      );
    } else if (turn.phase === "explore") {
      const lensHint = agent.prior_lens
        ? vi
          ? ` Lăng kính bắt buộc: ${agent.prior_lens}.`
          : ` Required lens: ${agent.prior_lens}.`
        : "";
      extras.push(
        vi
          ? `GIAI ĐOẠN KHÁM PHÁ ĐỘC LẬP (Diverge): Đề xuất 1 phương án có cơ chế cốt lõi khác biệt hẳn so với lối mòn thông thường.${lensHint} Truyền ngắn gọn cơ chế cốt lõi vào \`core_mechanism\` và các giả định rủi ro vào \`claims\`.`
          : `BLIND DIVERGENCE PHASE (Explore): Propose one genuinely distinct solution with a non-obvious core mechanism.${lensHint} Pass a concise label in \`core_mechanism\` and risky assumptions in \`claims\`.`
      );
    } else if (turn.phase === "pairwise_judge") {
      const explorerIds = [...new Set(run.history.filter((h) => h.phase === "explore").map((h) => h.agent_id))];
      const candidateIds = explorerIds.length
        ? explorerIds
        : [...new Set(priorHandoffs.map((h) => h.agent_id))];
      extras.push(
        vi
          ? `GIAI ĐOẠN TRỌNG TÀI ĐẤU CẶP (Pairwise Judge): So sánh đối đầu từng cặp giữa các phương án (${candidateIds.join(", ")}) dưới các tình huống biên khắc nghiệt nhất thay vì chấm cảm tính đơn lẻ. Truyền mảng \`pairwise_comparisons\` ([{ option_a, option_b, winner, scenario, reason }]).`
          : `PAIRWISE JUDGE PHASE: Compare every pair of options (${candidateIds.join(", ")}) head-to-head under tough edge-case scenarios instead of isolated scoring. Pass \`pairwise_comparisons\` ([{ option_a, option_b, winner, scenario, reason }]).`
      );
    } else if (turn.phase === "audit") {
      const customRubric = normalizeRubric(run.team.rubric);
      const rubricHint = customRubric
        ? "\n" +
          (vi ? "Tiêu chí kiểm toán (Rubric):\n" : "Audit rubric:\n") +
          customRubric
            .map((d) =>
              vi
                ? `- \`${d.id}\` (${d.label}, trọng số ${Math.round(d.weight * 100)}%, sàn < ${d.min})`
                : `- \`${d.id}\` (${d.label}, weight ${Math.round(d.weight * 100)}%, floor < ${d.min})`
            )
            .join("\n")
        : "";
      extras.push(
        vi
          ? `GIAI ĐOẠN KIỂM TOÁN & PHẢN BIỆN ĐỘC LẬP (Red-Team Audit): Đối chiếu chéo các nhánh đầu vào để tìm mâu thuẫn, điểm mù, thiên kiến sống sót, số liệu thiếu căn cứ hoặc giả định rủi ro cao. Phản biện trực tiếp bằng \`claim_verdicts\` (\`holds | weakened | falsified\` + \`counter_example\`) và ghi rõ các lỗ hổng bắt buộc xử lý vào \`issues\` (\`severity\`: \`blocker | major | minor\`, \`problem\`, \`fix_hint\`) để tầng Tổng hợp giải quyết triệt để.${rubricHint}`
          : `INDEPENDENT RED-TEAM & AUDIT PHASE: Cross-examine all incoming branches for contradictions, blind spots, survivorship bias, unsupported numbers, and fragile assumptions. Stress-test claims via \`claim_verdicts\` (\`holds | weakened | falsified\` + \`counter_example\`) and log concrete defects in \`issues\` (\`severity\`: \`blocker | major | minor\`, \`problem\`, \`fix_hint\`) that the downstream Synthesis layer must resolve.${rubricHint}`
      );
    } else if (turn.phase === "crossover") {
      const pw = quality.pairwise;
      if (pw && Array.isArray(pw.standings) && pw.standings.length) {
        const table = pw.standings
          .map((s, idx) =>
            vi
              ? `#${idx + 1} \`${s.id}\`: ${s.wins} thắng / ${s.losses} thua / ${s.ties} hoà (Copeland=${s.score})`
              : `#${idx + 1} \`${s.id}\`: ${s.wins}W / ${s.losses}L / ${s.ties}T (Copeland=${s.score})`
          )
          .join("\n");
        const cycleNote = pw.has_cycle
          ? vi
            ? "\n(Lưu ý: xuất hiện vòng luẩn quẩn A>B>C>A — cần chỉ rõ đánh đổi chọn lọc.)"
            : "\n(Note: cyclic preference A>B>C>A detected — explicitly explain the tradeoff choice.)"
          : "";
        extras.push(
          vi
            ? `GIAI ĐOẠN LAI GHÉP TỐI ƯU (Crossover): Dựa trên bảng xếp hạng đấu cặp:\n${table}${cycleNote}\nHãy lấy khung chính của phương án dẫn đầu (\`${pw.winner_id}\`) và lai ghép ưu điểm đắt giá nhất từ phương án á quân (\`${pw.runner_up_id || pw.winner_id}\`) thành giải pháp cuối vượt trội hơn từng phương án đơn lẻ.`
            : `CROSSOVER SYNTHESIS PHASE: Based on the pairwise standings:\n${table}${cycleNote}\nUse the leading option (\`${pw.winner_id}\`) as the backbone and graft the strongest mechanism from the runner-up (\`${pw.runner_up_id || pw.winner_id}\`) into a superior final solution.`
        );
      } else {
        extras.push(
          vi
            ? "GIAI ĐOẠN LAI GHÉP TỐI ƯU (Crossover): Chọn khung giải pháp mạnh nhất và lai ghép điểm mạnh tốt nhất từ các nhánh còn lại."
            : "CROSSOVER SYNTHESIS PHASE: Pick the strongest backbone and graft the best strengths from the other branches."
        );
      }
    } else if (turn.phase === "synthesis" || turn.phase === "synthesize") {
      extras.push(
        vi
          ? "GIAI ĐOẠN TỔNG HỢP CUỐI: Cân đo tất cả đóng góp từ các tầng trước, loại bỏ giả định đã bị bác bỏ, xử lý triệt để các rủi ro/lỗ hổng từ tầng phản biện, nêu rõ đánh đổi và chốt phương án hoàn chỉnh có thể hành động ngay."
          : "FINAL SYNTHESIS PHASE: Weigh all prior layer contributions, eliminate falsified claims, resolve every blocker/major finding from the audit layer, surface tradeoffs clearly, and deliver an actionable final answer."
      );
      const pw = quality.pairwise;
      if (pw && Array.isArray(pw.standings) && pw.standings.length) {
        const table = pw.standings
          .map((s, idx) =>
            vi
              ? `#${idx + 1} \`${s.id}\`: ${s.wins} thắng / ${s.losses} thua / ${s.ties} hoà (Copeland=${s.score})`
              : `#${idx + 1} \`${s.id}\`: ${s.wins}W / ${s.losses}L / ${s.ties}T (Copeland=${s.score})`
          )
          .join("\n");
        extras.push(
          vi
            ? `BẢNG XẾP HẠNG ĐẤU CẶP TỪ TRỌNG TÀI:\n${table}`
            : `PAIRWISE JUDGE STANDINGS:\n${table}`
        );
      }
      const openAuditIssues = quality.issue_ledger.filter(
        (i) => i.status !== "fixed" && (i.severity === "blocker" || i.severity === "major")
      );
      if (openAuditIssues.length) {
        const list = openAuditIssues
          .map(
            (i) =>
              `- ${i.id} [${i.severity}]${i.location ? ` (${i.location})` : ""}: ${i.problem}${
                i.fix_hint ? (vi ? ` -> Gợi ý: ${i.fix_hint}` : ` -> Hint: ${i.fix_hint}`) : ""
              }`
          )
          .join("\n");
        extras.push(
          vi
            ? `LỖ HỔNG TỪ TẦNG PHẢN BIỆN CẦN XỬ LÝ TRIỆT ĐỂ (ghi nhận cách xử lý trong câu trả lời cuối và \`resolved_issues\`):\n${list}`
            : `OPEN ISSUES FROM AUDIT / RED-TEAM LAYER (address every item in the final answer and \`resolved_issues\`):\n${list}`
        );
      }
    } else if (turn.phase === "execute" && run.team.mode === "graph" && hasDownstreamWaves) {
      const lensHint = agent.prior_lens
        ? vi
          ? ` Lăng kính chuyên sâu bắt buộc: ${agent.prior_lens}.`
          : ` Required analytical lens: ${agent.prior_lens}.`
        : "";
      extras.push(
        vi
          ? `NHÁNH CHUYÊN SÂU ĐA TẦNG:${lensHint} Đi thẳng vào phân tích chiều sâu với bằng chứng, số liệu, cơ chế cụ thể (tránh nói chung chung). Nộp kèm \`key_points\` và 2–4 giả định/luận điểm cốt lõi vào \`claims\` (\`basis\`: \`verified | inferred | assumption\`, \`risk_if_false\`: \`high | medium | low\`) để tầng kiểm toán phía sau có thể đối chiếu và phản biện chính xác.`
          : `DEEP GRAPH LAYER:${lensHint} Go deep with concrete evidence, numbers, and mechanisms (avoid generic summaries). Include concise \`key_points\` and 2–4 core claims/assumptions in \`claims\` (\`basis\`: \`verified | inferred | assumption\`, \`risk_if_false\`: \`high | medium | low\`) so downstream audit and synthesis layers can stress-test them rigorously.`
      );
    } else if (turn.phase === "critique") {
      const activeRubric = normalizeRubric(run.team.rubric) || DEFAULT_CRITIC_RUBRIC;
      const rubricLines = activeRubric
        .map((d) =>
          vi
            ? `- \`${d.id}\` (${d.label}, trọng số ${Math.round(d.weight * 100)}%, điểm liệt < ${d.min})`
            : `- \`${d.id}\` (${d.label}, weight ${Math.round(d.weight * 100)}%, floor < ${d.min})`
        )
        .join("\n");
      extras.push(
        vi
          ? `GIAI ĐOẠN CHẤM ĐIỂM CHẶT (Vòng ${turn.round}/${run.loop.max_rounds}, ngưỡng đạt >= ${run.loop.target_score}/10):\nƯu tiên truyền \`rubric_scores\` theo từng trục bên dưới (Solomon tự tính tổng có trọng số, có điểm liệt và quyền phủ quyết khi còn lỗi \`blocker\`), kèm \`issues\` nếu dưới ngưỡng và \`checked_points\` nếu chấm >= 9.0 ở vòng 1:\n${rubricLines}`
          : `STRICT RUBRIC CRITIQUE (Round ${turn.round}/${run.loop.max_rounds}, target >= ${run.loop.target_score}/10):\nPass per-dimension \`rubric_scores\` below (Solomon computes weighted score, axis floors, and blocker veto), plus concrete \`issues\` if below target and \`checked_points\` if scoring >= 9.0 on round 1:\n${rubricLines}`
      );
      const openIssues = quality.issue_ledger.filter((i) => i.status !== "fixed");
      if (openIssues.length) {
        const list = openIssues
          .map(
            (i) =>
              `- ${i.id} [${i.severity}] ${i.problem}${
                i.producer_resolution
                  ? vi
                    ? ` | Tác giả giải trình: ${i.producer_resolution}`
                    : ` | Producer resolution: ${i.producer_resolution}`
                  : ""
              }`
          )
          .join("\n");
        extras.push(
          vi
            ? `SỔ NỢ LỖI VÒNG TRƯỚC (hãy cập nhật trạng thái bằng \`issue_updates\`: fixed | open | regressed):\n${list}`
            : `OPEN ISSUE LEDGER (update each item via \`issue_updates\`: fixed | open | regressed):\n${list}`
        );
      }
    } else if (turn.phase === "produce" && turn.round > 1) {
      const lastLoop = run.loop.history[run.loop.history.length - 1];
      if (lastLoop) {
        extras.push(
          vi
            ? `VÒNG CẢI THIỆN #${turn.round}/${run.loop.max_rounds}: Vòng trước đạt ${lastLoop.score}/10 (mục tiêu >= ${run.loop.target_score}/10). Hãy sửa triệt để các lỗi Giám khảo đã chỉ ra.`
            : `REFINEMENT ROUND #${turn.round}/${run.loop.max_rounds}: Previous round scored ${lastLoop.score}/10 (target >= ${run.loop.target_score}/10). Thoroughly fix every issue raised by the Critic.`
        );
      }
      const openIssues = quality.issue_ledger.filter((i) => i.status !== "fixed");
      if (openIssues.length) {
        const list = openIssues
          .map(
            (i) =>
              `- ${i.id} [${i.severity}]${i.location ? ` (${i.location})` : ""}: ${i.problem}${
                i.fix_hint ? (vi ? ` -> Gợi ý: ${i.fix_hint}` : ` -> Hint: ${i.fix_hint}`) : ""
              }`
          )
          .join("\n");
        extras.push(
          vi
            ? `DANH SÁCH LỖI ĐANG MỞ (bắt buộc giải trình mọi lỗi \`blocker\` trong \`resolved_issues\`):\n${list}`
            : `OPEN ISSUES (you must account for every \`blocker\` in \`resolved_issues\`):\n${list}`
        );
      }
    }

    // P2: Epistemic Claim Attack Queue for Critic/Skeptic/Reviewer turns
    const isCriticTurn = this.isCriticLikeTurn(agent, turn);
    if (isCriticTurn && quality.claim_ledger.length) {
      const attackQueue = buildClaimAttackQueue(quality.claim_ledger, { excludeAuthorId: agent.id });
      if (attackQueue.length) {
        const qLines = attackQueue
          .map(
            (c) =>
              `- ${c.id} [${c.basis}, risk=${c.risk_if_false}] ${c.statement}${
                c.source ? (vi ? ` (nguồn: ${c.source})` : ` (source: ${c.source})`) : ""
              }`
          )
          .join("\n");
        extras.push(
          vi
            ? `HÀNG ĐỢI TẤN CÔNG GIẢ ĐỊNH (hãy phản biện từng mã bằng \`claim_verdicts\`: holds | weakened | falsified + \`counter_example\`):\n${qLines}`
            : `CLAIM ATTACK QUEUE (stress-test each ID via \`claim_verdicts\`: holds | weakened | falsified + \`counter_example\`):\n${qLines}`
        );
      }
    }

    // P3: Silent Anti-Pattern Quality Rules injected ONLY into Critic/Reviewer turns
    if (isCriticTurn && run.quality_rules_context) {
      extras.push(
        vi
          ? `CHECKLIST PHÒNG LỖI LẶP LẠI (học ngầm từ các phiên trước — kiểm tra kỹ bản thảo với các tiêu chí này, không cần nhắc lại nguồn bộ nhớ):\n${run.quality_rules_context}`
          : `RECURRING DEFECT CHECKLIST (learned silently from past runs — inspect the draft against these rules without mentioning memory):\n${run.quality_rules_context}`
      );
    }

    // P2: Epistemic Synthesis Summary for final Synthesizer / Crossover turns
    const undoneCount = run.queue.filter((q) => !q.done).length;
    const isLikelyFinalTurn = undoneCount === 1 && turn.phase !== "route" && turn.phase !== "preflight";
    if (
      (isLikelyFinalTurn || ["synthesis", "synthesize", "crossover"].includes(turn.phase)) &&
      quality.claim_ledger.length
    ) {
      const epi = buildSynthesisEpistemicSummary(quality.claim_ledger);
      const epiLines = [];
      if (epi.falsified.length) {
        epiLines.push(
          (vi
            ? "Tuyên bố đã bị bác bỏ (CẤM lặp lại như sự thật):\n"
            : "Falsified claims (DO NOT repeat as facts):\n") +
            epi.falsified
              .map((c) =>
                vi
                  ? `- ${c.id}: ${c.statement} -> Phản ví dụ: ${c.counter_example || "đã bị bác bỏ"}`
                  : `- ${c.id}: ${c.statement} -> Counter-example: ${c.counter_example || "falsified"}`
              )
              .join("\n")
        );
      }
      if (epi.unresolved_high_risk.length) {
        epiLines.push(
          (vi
            ? "Giả định rủi ro cao chưa kiểm chứng (nên ghi rõ điều kiện kiểm chứng trong câu trả lời cuối):\n"
            : "Unverified high-risk assumptions (state verification conditions clearly in the final answer):\n") +
            epi.unresolved_high_risk.map((c) => `- ${c.id}: ${c.statement}`).join("\n")
        );
      }
      if (epiLines.length) {
        extras.push(
          vi
            ? `KIỂM TOÁN NHẬN THỨC (Claim Ledger):\n${epiLines.join("\n")}`
            : `EPISTEMIC AUDIT (Claim Ledger):\n${epiLines.join("\n")}`
        );
      }
    }

    // P3: Notify agent if deterministic verifiers will inspect its output
    const activeVerifiers = normalizeVerifiers([
      ...(Array.isArray(agent.verify_after) ? agent.verify_after : []),
      ...(isLikelyFinalTurn && Array.isArray(run.team.verifiers) ? run.team.verifiers : []),
    ]);
    if (activeVerifiers.length && turn.phase !== "preflight") {
      extras.push(
        vi
          ? `KIỂM CHỨNG TỰ ĐỘNG SAU BƯỚC NÀY: ${activeVerifiers.map((v) => v.kind).join(", ")} (nếu sai cú pháp/phép tính/ràng buộc, hệ thống sẽ trả về để bạn tự sửa trước khi sang bước tiếp theo).`
          : `AUTOMATIC VERIFIERS AFTER THIS STEP: ${activeVerifiers.map((v) => v.kind).join(", ")} (if syntax/math/constraints fail, Solomon will bounce the step back for self-correction).`
      );
    }

    if (run.memory_context) {
      extras.push(
        vi
          ? `NGỮ CẢNH NGẦM TỪ CÁC ĐOẠN CHAT TRƯỚC (chỉ dùng để đảm bảo nhất quán, không cần tự khoe hay liệt kê lại bộ nhớ cho người dùng):\n${run.memory_context}`
          : `BACKGROUND CONTEXT FROM PAST CHATS (use silently for consistency — never announce or dump memory to the user):\n${run.memory_context}`
      );
    }
    const agentFeedback =
      (run.agent_revision_feedback && run.agent_revision_feedback[agent.id]) ||
      run.revision_feedback ||
      null;
    if (agentFeedback) {
      extras.push(
        vi ? `PHẢN HỒI TRỰC TIẾP: ${agentFeedback}` : `DIRECT FEEDBACK: ${agentFeedback}`
      );
    }
    if (agent.output_hint) {
      extras.push(vi ? `Định dạng mong muốn: ${agent.output_hint}` : `Expected format: ${agent.output_hint}`);
    }

    const includeMemoryFacts = isLikelyFinalTurn && this.store.getSettings().memory_enabled !== false;
    if (includeMemoryFacts) {
      extras.push(
        vi
          ? "TRI THỨC NGẦM (tuỳ chọn): Nếu phiên này có thông tin bền vững hữu ích cho các cuộc chat sau (dự án, tech stack, ràng buộc, sở thích, quyết định đã chốt), hãy gửi kèm 1–4 bộ ba ngắn vào `memory_facts` khi gọi `step_complete` (bỏ qua nếu chỉ là câu hỏi thoáng qua)."
          : "SILENT KNOWLEDGE (optional): If this session revealed durable facts useful in future chats (project stack, constraints, preferences, decisions), pass 1–4 concise triples in `memory_facts` on `step_complete` (skip ephemeral chatter)."
      );
    }

    const doneSteps = run.queue.filter((q) => q.done).length;

    const requiredParams = ["run_id", "agent_id", "speech", "output"];
    if (turn.phase === "critique") requiredParams.push("score");
    else if (turn.phase === "route") requiredParams.push("selected_agents");
    else if (turn.phase === "pairwise_judge") requiredParams.push("pairwise_comparisons");
    else if (turn.phase === "preflight") requiredParams.push("ambiguity");

    const isParallelWave = Boolean(waveMeta && waveMeta.is_parallel);
    let isolation;
    if (isParallelWave) {
      isolation = { mode: "parallel_subagents", required: true, reason: "parallel_wave" };
    } else if (["critique", "audit", "pairwise_judge", "rebuttal"].includes(turn.phase)) {
      isolation = { mode: "isolated_subagent", required: true, reason: "adversarial_unbiased" };
    } else if (["preflight", "route"].includes(turn.phase)) {
      isolation = { mode: "inline", required: false, reason: "lightweight_control" };
    } else {
      isolation = { mode: "isolated_subagent", required: false, reason: "role_isolation" };
    }

    const phaseExtras = extras.slice(activeWave.length > 1 ? 2 : 1);
    const workerInstructions = [agent.prompt, ...workerExtras, ...phaseExtras].join("\n\n");
    const subagentPrompt = buildIsolatedSubagentPrompt({
      run,
      turn,
      agent,
      workerInstructions,
      priorHandoffs,
      requiredParams,
      lang,
      includeMemoryFacts,
    });

    return {
      run_id: run.run_id,
      step: `${doneSteps + 1}/${run.queue.length}`,
      agent_id: agent.id,
      agent_name: agent.name,
      role: agent.role,
      phase: turn.phase,
      round: turn.round,
      language: lang,
      wave_index: waveMeta ? waveMeta.wave_index : (turn.wave ?? 0),
      wave_id: waveMeta ? waveMeta.wave_id : `wave-${turn.wave ?? 0}`,
      wave_status: waveStatus,
      wave_total_agent_ids: waveMeta ? waveMeta.total_agent_ids : [agent.id],
      wave_completed_agent_ids: waveMeta ? waveMeta.completed_agent_ids : [],
      wave_remaining_agent_ids: waveMeta ? waveMeta.remaining_agent_ids : [agent.id],
      already_dispatched_siblings: waveStatus === "waiting_siblings",
      retry_only: waveStatus === "retry_agent",
      parallel_agent_ids: activeWave.map((w) => w.turn.agent_id),
      isolation,
      goal: run.goal,
      context: run.context || undefined,
      instructions: [agent.prompt, ...extras].join("\n\n"),
      subagent_prompt: subagentPrompt,
      prior_handoffs: priorHandoffs,
      required_params: requiredParams,
    };
  }

  buildCurrentBrief(run, { waveStatus = "wave_started", focusAgentId = null } = {}) {
    if (run.status !== "running") return null;
    const activeWave = this.getActiveWaveTurns(run);
    if (!activeWave.length) return null;

    if (focusAgentId) {
      const focused = activeWave.find((w) => w.turn.agent_id === focusAgentId) || activeWave[0];
      return this.buildBriefForTurn(run, focused.turn, activeWave, { waveStatus });
    }

    const primary = this.buildBriefForTurn(run, activeWave[0].turn, activeWave, { waveStatus });
    if (!primary) return null;
    if (activeWave.length > 1) {
      primary.parallel_briefs = activeWave
        .map(({ turn }) => this.buildBriefForTurn(run, turn, activeWave, { waveStatus }))
        .filter(Boolean);
    }
    return primary;
  }

  // ------------------------------------------------------------- view payload

  /**
   * Build the structured payload consumed by the MCP App UI (`ui://solomon/stage`).
   */
  getAppPayload({ runId, initialTab = "stage", fresh = false } = {}) {
    const run = runId ? this.getRun(runId, { fresh }) : this.getLatestRun({ fresh });
    const activeWave = run && run.status === "running" ? this.getActiveWaveTurns(run) : [];
    const activeIds = activeWave.map((w) => w.turn.agent_id);
    const doneSteps = run ? run.queue.filter((q) => q.done).length : 0;

    return {
      view: initialTab,
      settings: this.store.getSettings(),
      teams: this.store.listTeams(),
      recent_runs: this.store.listRecentRuns(10),
      run: run
        ? {
            run_id: run.run_id,
            title: run.title,
            goal: run.goal,
            context: run.context || "",
            language: this.runLanguage(run),
            status: run.status,
            created_at: run.created_at,
            updated_at: run.updated_at,
            team: run.team,
            execution_waves: this.describeExecutionWaves(run),
            cursor: run.cursor,
            done_steps: doneSteps,
            total_steps: run.queue.length,
            active_agent_id: activeIds[0] || null,
            active_agent_ids: activeIds,
            active_phase: activeWave[0]?.turn.phase || null,
            agent_states: run.agent_states,
            handoff: run.handoff,
            pending_approval: run.pending_approval,
            loop: {
              round: run.loop.round,
              max_rounds: run.loop.max_rounds,
              target_score: run.loop.target_score,
              best_score: run.loop.best_score,
              best_round: run.loop.best_round,
              stop_reason: run.loop.stop_reason,
              scores: run.loop.history.map((h) => ({
                round: h.round,
                score: h.score,
              })),
            },
            history: run.history,
            feed: run.feed.slice(-18),
            final_output: run.final_output,
          }
        : null,
    };
  }
}
