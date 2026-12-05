import crypto from "node:crypto";
import { normalizeTeam } from "./types.mjs";

const MAX_FEED = 60;

/**
 * Multi-agent stage orchestration engine.
 * Manages active and persisted runs, turn scheduling across 4 modes
 * (pipeline, debate, critic_loop, auto_router), score-gated loops,
 * human approval gates, and live stage state for the MCP App UI.
 */
export class StageEngine {
  /**
   * @param {import("./store.mjs").SolomonStore} store
   */
  constructor(store) {
    this.store = store;
    /** @type {Map<string, any>} */
    this.runs = new Map();
    /** @type {string | null} */
    this.latestRunId = null;
  }

  // ------------------------------------------------------------------ helpers

  newRunId() {
    const ts = Date.now().toString(36);
    const rand = crypto.randomBytes(2).toString("hex");
    return `run-${ts}-${rand}`;
  }

  getRun(runId) {
    if (!runId) return null;
    if (this.runs.has(runId)) return this.runs.get(runId);
    const loaded = this.store.loadRunSnapshot(runId);
    if (loaded) {
      this.runs.set(runId, loaded);
      return loaded;
    }
    return null;
  }

  getLatestRun() {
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
    this.store.saveRunSnapshot(run);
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
   * Start a new multi-agent stage session and return both the run state
   * and the first agent's brief.
   */
  startRun({ goal, team_id, custom_agents, mode, title, context, stage_theme }) {
    const cleanGoal = String(goal || "").trim();
    if (!cleanGoal) {
      throw new Error("Cần cung cấp `goal` (câu hỏi hoặc mục tiêu cho sân khấu agent).");
    }

    const settings = this.store.getSettings();
    let team;

    if (Array.isArray(custom_agents) && custom_agents.length >= 2) {
      team = normalizeTeam(
        {
          id: "ad-hoc",
          name: title || "Đội tuỳ biến nhanh",
          icon: "✨",
          description: "Đội hình tạo tức thời cho phiên này.",
          mode: mode || "pipeline",
          stage_theme: stage_theme || settings.stage_theme || "studio",
          agents: custom_agents,
        },
        { builtin: false }
      );
    } else {
      const targetId = team_id || settings.default_team || "quick-trio";
      team = this.store.getTeam(targetId) || this.store.getTeam("quick-trio");
      if (!team) {
        throw new Error(`Không tìm thấy đội "${targetId}".`);
      }
      if (stage_theme) {
        team = { ...team, stage_theme };
      }
    }

    const now = new Date().toISOString();
    const runId = this.newRunId();
    const agentStates = {};
    for (const a of team.agents) {
      agentStates[a.id] = {
        status: "pending",
        speech: "",
        output: "",
        round: 0,
        score: null,
        notes: [],
        updated_at: now,
      };
    }

    const queue = this.buildInitialQueue(team);

    const run = {
      run_id: runId,
      title: String(title || cleanGoal).slice(0, 120),
      goal: cleanGoal,
      context: String(context || "").trim().slice(0, 6000),
      team,
      status: "running",
      created_at: now,
      updated_at: now,
      queue,
      cursor: 0,
      agent_states: agentStates,
      handoff: null,
      pending_approval: null,
      revision_feedback: null,
      selected_specialists: null,
      loop: {
        round: 1,
        max_rounds: team.loop?.max_rounds || 1,
        target_score: team.loop?.target_score || 8.5,
        best_score: null,
        best_round: null,
        best_output: "",
        stop_reason: null,
        history: [],
      },
      history: [],
      feed: [],
      final_output: "",
    };

    this.pushFeed(run, {
      kind: "start",
      text: `Khởi chạy ${team.icon} ${team.name} (${team.agents.length} agent)`,
    });

    this.activateCurrentTurn(run, null);
    this.persist(run);

    return {
      run,
      brief: this.buildCurrentBrief(run),
    };
  }

  buildInitialQueue(team) {
    const agents = team.agents;
    if (team.mode === "debate") {
      const synth = agents.find((a) => a.is_synthesizer) || agents[agents.length - 1];
      const panelists = agents.filter((a) => a.id !== synth.id);
      const rounds = team.debate_rounds || 1;
      const q = [];
      for (let r = 1; r <= rounds; r += 1) {
        for (const p of panelists) {
          q.push({
            agent_id: p.id,
            phase: r === 1 ? "opening" : "rebuttal",
            round: r,
          });
        }
      }
      q.push({ agent_id: synth.id, phase: "synthesis", round: rounds });
      return q;
    }

    if (team.mode === "critic_loop") {
      const critic = agents.find((a) => a.is_critic) || agents[agents.length - 1];
      const producers = agents.filter((a) => a.id !== critic.id);
      return [
        ...producers.map((p) => ({ agent_id: p.id, phase: "produce", round: 1 })),
        { agent_id: critic.id, phase: "critique", round: 1 },
      ];
    }

    if (team.mode === "auto_router") {
      return [{ agent_id: agents[0].id, phase: "route", round: 1 }];
    }

    // Default: pipeline
    return agents.map((a) => ({ agent_id: a.id, phase: "execute", round: 1 }));
  }

  activateCurrentTurn(run, fromAgentId) {
    const turn = run.queue[run.cursor];
    if (!turn) {
      run.status = "completed";
      run.handoff = null;
      return;
    }
    const agent = run.team.agents.find((a) => a.id === turn.agent_id);
    const st = run.agent_states[turn.agent_id];
    st.status = "running";
    st.round = turn.round;
    st.speech = this.defaultThinkingLabel(turn.phase);
    st.updated_at = new Date().toISOString();

    if (fromAgentId && fromAgentId !== turn.agent_id) {
      const fromAgent = run.team.agents.find((a) => a.id === fromAgentId);
      run.handoff = {
        from: fromAgentId,
        to: turn.agent_id,
        label: `${fromAgent?.name || fromAgentId} → ${agent?.name || turn.agent_id}`,
        at: new Date().toISOString(),
      };
      this.pushFeed(run, {
        kind: "handoff",
        agent_id: turn.agent_id,
        agent_name: agent?.name,
        text: `Chuyển gậy: ${fromAgent?.name || fromAgentId} → ${agent?.name || turn.agent_id}`,
      });
    } else {
      run.handoff = null;
    }
  }

  defaultThinkingLabel(phase) {
    switch (phase) {
      case "route":
        return "Đang chọn chuyên gia phù hợp…";
      case "opening":
        return "Đang lập luận mở đầu…";
      case "rebuttal":
        return "Đang phản biện chéo…";
      case "synthesis":
      case "synthesize":
        return "Đang tổng hợp kết luận…";
      case "critique":
        return "Đang chấm điểm & soi lỗi…";
      case "produce":
        return "Đang soạn thảo bản thảo…";
      default:
        return "Đang suy nghĩ…";
    }
  }

  // --------------------------------------------------------------- live speak

  agentSpeak(runId, agentId, message) {
    const run = this.getRun(runId);
    if (!run) throw new Error(`Không tìm thấy phiên ${runId}.`);
    const st = run.agent_states[agentId];
    if (!st) throw new Error(`Không có agent "${agentId}" trong phiên ${runId}.`);
    const text = String(message || "").trim().slice(0, 220);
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

  /**
   * Complete the current agent's turn, apply routing / scoring / approval rules,
   * and return the updated run + next brief (or pause/completion info).
   */
  completeStep({ run_id, agent_id, speech, output, score, selected_agents }) {
    const run = this.getRun(run_id);
    if (!run) throw new Error(`Không tìm thấy phiên "${run_id}".`);
    if (run.status === "waiting_approval") {
      throw new Error(
        `Phiên "${run_id}" đang chờ người dùng duyệt bước "${run.pending_approval?.agent_name}". Hãy hỏi người dùng hoặc dùng approve_gate trước.`
      );
    }
    if (run.status !== "running") {
      throw new Error(`Phiên "${run_id}" đã kết thúc (${run.status}).`);
    }

    const turn = run.queue[run.cursor];
    if (!turn) {
      run.status = "completed";
      this.persist(run);
      return { run, brief: null };
    }
    if (agent_id && turn.agent_id !== agent_id) {
      throw new Error(
        `Hiện đang là lượt của agent "${turn.agent_id}", không phải "${agent_id}".`
      );
    }

    const agent = run.team.agents.find((a) => a.id === turn.agent_id);
    const st = run.agent_states[turn.agent_id];
    const cleanSpeech = String(speech || "").trim().slice(0, 180) || "Đã hoàn thành lượt.";
    const cleanOutput = String(output || "").trim();
    if (!cleanOutput) {
      throw new Error("Cần truyền `output` (kết quả thực tế của agent này).");
    }

    const numericScore =
      score !== undefined && score !== null && !Number.isNaN(Number(score))
        ? Math.max(0, Math.min(10, Math.round(Number(score) * 10) / 10))
        : null;

    const now = new Date().toISOString();
    st.speech = cleanSpeech;
    st.output = cleanOutput;
    st.round = turn.round;
    if (numericScore !== null) st.score = numericScore;
    st.notes = [...(st.notes || []).slice(-7), cleanSpeech];
    st.updated_at = now;

    const record = {
      step_index: run.cursor,
      agent_id: agent.id,
      agent_name: agent.name,
      role: agent.role,
      phase: turn.phase,
      round: turn.round,
      speech: cleanSpeech,
      output: cleanOutput,
      score: numericScore,
      at: now,
    };
    run.history.push(record);
    run.revision_feedback = null;

    this.pushFeed(run, {
      kind: numericScore !== null ? "score" : "complete",
      agent_id: agent.id,
      agent_name: agent.name,
      score: numericScore,
      round: turn.round,
      text:
        numericScore !== null
          ? `${cleanSpeech} (${numericScore}/10)`
          : cleanSpeech,
    });

    // Mode-specific branching BEFORE advancing cursor
    if (run.team.mode === "auto_router" && turn.phase === "route") {
      this.handleAutoRoute(run, selected_agents);
    } else if (run.team.mode === "critic_loop" && turn.phase === "critique") {
      this.handleCriticLoopEvaluation(run, record);
    }

    // Check human approval gate
    const hasMoreAfter = run.cursor + 1 < run.queue.length;
    if (agent.approval_after && hasMoreAfter) {
      st.status = "waiting";
      run.status = "waiting_approval";
      run.pending_approval = {
        agent_id: agent.id,
        agent_name: agent.name,
        step_index: run.cursor,
        summary: cleanSpeech,
        output_preview: cleanOutput.slice(0, 600),
      };
      this.pushFeed(run, {
        kind: "approval",
        agent_id: agent.id,
        agent_name: agent.name,
        text: `Đang chờ bạn duyệt kết quả của ${agent.name}`,
      });
      this.persist(run);
      return {
        run,
        brief: null,
        waiting_approval: run.pending_approval,
      };
    }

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
    // Deduplicate while keeping order
    chosen = [...new Set(chosen)];
    if (chosen.length === 0) {
      chosen = specialists.slice(0, Math.min(2, specialists.length)).map((s) => s.id);
    }
    run.selected_specialists = chosen;
    const chosenSet = new Set(chosen);
    for (const spec of specialists) {
      if (!chosenSet.has(spec.id)) {
        run.agent_states[spec.id].status = "skipped";
        run.agent_states[spec.id].speech = "Không cần triệu tập";
      }
    }
    for (const specId of chosen) {
      run.queue.push({ agent_id: specId, phase: "specialist", round: 1 });
    }
    run.queue.push({ agent_id: lead.id, phase: "synthesize", round: 2 });
  }

  handleCriticLoopEvaluation(run, critiqueRecord) {
    const critic = run.team.agents.find((a) => a.is_critic) || run.team.agents[run.team.agents.length - 1];
    const producers = run.team.agents.filter((a) => a.id !== critic.id);
    const round = critiqueRecord.round;
    // Latest producer output from this round
    const roundDrafts = run.history.filter(
      (h) => h.round === round && h.phase === "produce"
    );
    const latestDraft = roundDrafts.length ? roundDrafts[roundDrafts.length - 1].output : "";
    const score = critiqueRecord.score ?? 7.0;

    run.loop.history.push({
      round,
      score,
      critique: critiqueRecord.output,
      draft: latestDraft,
    });

    if (run.loop.best_score === null || score >= run.loop.best_score) {
      run.loop.best_score = score;
      run.loop.best_round = round;
      run.loop.best_output = latestDraft;
    }

    const target = run.loop.target_score;
    const maxRounds = run.loop.max_rounds;

    if (score >= target) {
      run.loop.stop_reason = "target_reached";
    } else if (round >= maxRounds) {
      run.loop.stop_reason = "max_rounds";
    } else {
      const nextRound = round + 1;
      run.loop.round = nextRound;
      for (const p of producers) {
        run.queue.push({ agent_id: p.id, phase: "produce", round: nextRound });
      }
      run.queue.push({ agent_id: critic.id, phase: "critique", round: nextRound });
    }
  }

  advanceRun(run, fromAgentId, lastOutput) {
    run.cursor += 1;
    if (run.cursor >= run.queue.length) {
      run.status = "completed";
      run.handoff = null;
      run.final_output =
        run.team.mode === "critic_loop" && run.loop.best_output
          ? run.loop.best_output
          : lastOutput;
      this.pushFeed(run, {
        kind: "done",
        text:
          run.team.mode === "critic_loop" && run.loop.best_score !== null
            ? `Hoàn tất sau ${run.loop.history.length} vòng — bản tốt nhất: ${run.loop.best_score}/10 (vòng #${run.loop.best_round})`
            : `Đội ${run.team.name} đã hoàn tất!`,
      });
      this.persist(run);
      return { run, brief: null };
    }

    this.activateCurrentTurn(run, fromAgentId);
    this.persist(run);
    return {
      run,
      brief: this.buildCurrentBrief(run),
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

    if (cleanDecision === "reject" || cleanDecision === "cancel") {
      st.status = "failed";
      st.speech = cleanFeedback || "Người dùng đã dừng phiên";
      run.status = "cancelled";
      run.pending_approval = null;
      this.pushFeed(run, {
        kind: "approval",
        agent_id: pending.agent_id,
        agent_name: pending.agent_name,
        text: `Đã dừng tại bước ${pending.agent_name}${cleanFeedback ? `: ${cleanFeedback}` : ""}`,
      });
      this.persist(run);
      return { run, brief: null };
    }

    if (cleanDecision === "revise") {
      st.status = "running";
      st.speech = "Đang sửa theo góp ý của bạn…";
      run.status = "running";
      run.pending_approval = null;
      run.revision_feedback = cleanFeedback || "Hãy chỉnh sửa lại cho chặt chẽ hơn.";
      this.pushFeed(run, {
        kind: "approval",
        agent_id: pending.agent_id,
        agent_name: pending.agent_name,
        text: `Yêu cầu ${pending.agent_name} sửa lại: ${run.revision_feedback}`,
      });
      this.persist(run);
      return { run, brief: this.buildCurrentBrief(run) };
    }

    // Default: approve
    st.status = "done";
    run.status = "running";
    run.pending_approval = null;
    this.pushFeed(run, {
      kind: "approval",
      agent_id: pending.agent_id,
      agent_name: pending.agent_name,
      text: `Đã duyệt bước ${pending.agent_name}${cleanFeedback ? ` (${cleanFeedback})` : ""}`,
    });
    if (cleanFeedback) {
      run.revision_feedback = `Ghi chú bổ sung từ người dùng sau khi duyệt: ${cleanFeedback}`;
    }
    return this.advanceRun(run, pending.agent_id, st.output);
  }

  // ------------------------------------------------------------ brief builder

  buildCurrentBrief(run) {
    if (run.status !== "running") return null;
    const turn = run.queue[run.cursor];
    if (!turn) return null;
    const agent = run.team.agents.find((a) => a.id === turn.agent_id);
    if (!agent) return null;

    const extras = [];
    if (turn.phase === "route") {
      const roster = run.team.agents
        .slice(1)
        .map((s) => `- \`${s.id}\` (${s.name} — ${s.role}): ${s.prompt}`)
        .join("\n");
      extras.push(
        `NHIỆM VỤ ĐIỀU PHỐI: Chọn 2–3 chuyên gia phù hợp nhất từ danh sách bên dưới và truyền mảng ID vào tham số \`selected_agents\` khi gọi \`step_complete\`.\nDanh sách chuyên gia:\n${roster}`
      );
    } else if (turn.phase === "opening") {
      extras.push(
        "GIAI ĐOẠN TRANH BIỆN (Lập luận mở đầu): Giữ vững lập trường riêng của vai trò này, không vội thoả hiệp với góc nhìn khác."
      );
    } else if (turn.phase === "rebuttal") {
      extras.push(
        "GIAI ĐOẠN PHẢN BIỆN CHÉO: Đọc lập luận của các thành viên khác ở vòng trước, chỉ ra chỗ họ sai hoặc thiếu và củng cố lập trường của bạn."
      );
    } else if (turn.phase === "synthesis" || turn.phase === "synthesize") {
      extras.push(
        "GIAI ĐOẠN TỔNG HỢP CUỐI: Cân đo tất cả đóng góp từ các agent trước, nêu rõ đánh đổi và chốt câu trả lời hoàn chỉnh cho người dùng."
      );
    } else if (turn.phase === "critique") {
      extras.push(
        `GIAI ĐOẠN CHẤM ĐIỂM (Vòng ${turn.round}/${run.loop.max_rounds}, ngưỡng đạt ≥ ${run.loop.target_score}/10): BẮT BUỘC truyền tham số \`score\` (0–10) khi gọi \`step_complete\`. Chấm khắt khe, chỉ rõ lỗi cụ thể nếu dưới ngưỡng.`
      );
    } else if (turn.phase === "produce" && turn.round > 1) {
      const lastLoop = run.loop.history[run.loop.history.length - 1];
      if (lastLoop) {
        extras.push(
          `VÒNG CẢI THIỆN #${turn.round}/${run.loop.max_rounds}: Vòng trước đạt ${lastLoop.score}/10 (mục tiêu ≥ ${run.loop.target_score}/10). Hãy sửa triệt để các điểm Giám khảo đã chỉ ra.`
        );
      }
    }

    if (run.revision_feedback) {
      extras.push(`PHẢN HỒI TRỰC TIẾP TỪ NGƯỜI DÙNG: ${run.revision_feedback}`);
    }
    if (agent.output_hint) {
      extras.push(`Định dạng mong muốn: ${agent.output_hint}`);
    }

    const priorHandoffs = run.history.slice(-6).map((h) => ({
      agent: `${h.agent_name} (${h.role})`,
      phase: h.phase,
      round: h.round,
      score: h.score,
      output: h.output,
    }));

    return {
      run_id: run.run_id,
      step: `${run.cursor + 1}/${run.queue.length}`,
      agent_id: agent.id,
      agent_name: agent.name,
      role: agent.role,
      phase: turn.phase,
      round: turn.round,
      goal: run.goal,
      context: run.context || undefined,
      instructions: [agent.prompt, ...extras].join("\n\n"),
      prior_handoffs: priorHandoffs,
      required_params:
        turn.phase === "critique"
          ? ["run_id", "agent_id", "speech", "output", "score"]
          : turn.phase === "route"
            ? ["run_id", "agent_id", "speech", "output", "selected_agents"]
            : ["run_id", "agent_id", "speech", "output"],
    };
  }

  // ------------------------------------------------------------- view payload

  /**
   * Build the structured payload consumed by the MCP App UI (`ui://solomon/stage`).
   */
  getAppPayload({ runId, initialTab = "stage" } = {}) {
    const run = runId ? this.getRun(runId) : this.getLatestRun();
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
            status: run.status,
            created_at: run.created_at,
            updated_at: run.updated_at,
            team: run.team,
            cursor: run.cursor,
            total_steps: run.queue.length,
            active_agent_id:
              run.status === "running" && run.queue[run.cursor]
                ? run.queue[run.cursor].agent_id
                : null,
            active_phase:
              run.status === "running" && run.queue[run.cursor]
                ? run.queue[run.cursor].phase
                : null,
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
