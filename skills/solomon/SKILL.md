---
name: solomon
description: Invoke the Solomon multi-agent stage explicitly in chat via /solomon, @solomon, or $solomon (create, debate, loop, explore, router, graph, @workflow, studio, teams, memory). Works independently across Claude Desktop, Claude Code, Google Antigravity, and OpenAI Codex.
argument-hint: "[create|debate|loop|explore|router|graph|studio|teams|memory|@workflow] <goal>"
---

# Solomon Multi-Agent Stage (`/solomon` / `@solomon` / `$solomon`)

Execute the user's explicit `/solomon`, `@solomon`, or Codex `$solomon` invocation using the connected Solomon MCP server tools (`solomon` or Antigravity's `solomon_stage`).

- **Explicit activation only**: Solomon defaults to `auto_mode: "manual"` — never auto-activate Solomon on ordinary prompts unless the user invokes `/solomon`, `@solomon`, or `$solomon`.
- **Mandatory workflow confirmation before running (no auto-run mode)**: `summon_stage` **ALWAYS** opens the Stage in `ready` state showing the complete workflow overview (workflow name, mode, sequential/parallel waves, agents, roles, and tasks) — there is no auto-run or skip-confirmation mode. NEVER call `start_stage_run` or `step_complete` in the same turn as `summon_stage`. Always STOP and ask the user to confirm the workflow and whether they want to add, remove, or adjust anything (via chat `update_run_team` or Canvas `Customize`) before clicking **Run**. Only after the user clicks **Run** or explicitly confirms in chat, call `start_stage_run(..., user_confirmed: true)` and dispatch parallel/isolated waves via native host subagents on Antigravity (`invoke_subagent`), Claude Code (`Agent`), and Codex (`spawn_agent`), or inline via `step_complete` on Claude Desktop, without narrating intermediate turns in chat, and present the final result once `completed`.
- **Match the user's question language**: Always compose agent names, roles, prompts, short `speech` status labels, `output`, and final answer in the language of the user's question (Vietnamese if asked in Vietnamese, English if asked in English).
- **Zero pre-installed workflows**: Solomon ships with no built-in workflows. Users create reusable workflows via chat (`save_team(..., user_confirmed: true)` when they explicitly ask to create/install one) or Canvas. Whenever no workflow is installed yet (or no saved workflow matches a requested mode), compose a tailored ad-hoc squad via `custom_agents` and open it in `ready` confirmation state — NEVER auto-run it and NEVER auto-save it without explicit user confirmation.

Input arguments: `$ARGUMENTS`

## Command Routing

Parse `$ARGUMENTS` (ignoring any repeated leading `/solomon`, `@solomon`, or `$solomon`) and call the corresponding Solomon MCP tool directly:

1. **Empty or `help` / `?`**:
   - Call `list_teams` and show a concise cheat sheet of `/solomon` / `@solomon` (or `$solomon`) subcommands plus the user's installed workflows (or how to create their first one via chat).
2. **`create [description]` / `new [description]` / `setup [description]` / `install [description]`**:
   - Design a deep, high-rigor 3–8 agent workflow matching the user's description & language: for complex research/strategy/engineering/business domains, prefer a **3–4 wave DAG (`mode: "graph"`)** with explicit `graph.edges` (Wave 1 parallel orthogonal specialists with `prior_lens` + `output_hint` -> Wave 2 isolated `is_critic`/`is_judge` red-team/audit layer -> Wave 3 `is_synthesizer` receiving both Wave-2 critiques and Wave-1 skip-edges -> optional Wave 4 QA/execution, `rubric`, `verifiers`, `approval_after`, and matching SoloBots visuals), then save it with `save_team(..., user_confirmed: true)`.
   - If no description is provided, ask 1–2 brief questions about their tasks & desired agent roles, then save with `save_team(..., user_confirmed: true)` once they confirm.
3. **`studio [workflow_id]` / `canvas [workflow_id]` / `edit [workflow_id]`**:
   - Call `open_studio` (pass `team_id` if provided, stripping any leading `@`).
4. **`teams` / `workflows` / `list`**:
   - Call `list_teams` and summarize installed workflows (or invite the user to describe one in chat to install via `save_team`).
5. **`view [run_id]` / `stage [run_id]`**:
   - Call `view_stage` (pass `run_id` if provided).
6. **`stop [run_id]` / `cancel [run_id]`**:
   - Call `cancel_run` for the given `run_id` (or the active run).
7. **`memory [topic]`**:
   - Call `inspect_memory` (pass `topic` if provided) to show stored Knowledge Graph facts and learned Quality Rules.
8. **`forget [topic]`**:
   - Call `forget_memory` (pass `topic` if provided, or omit to clear Solomon's silent background Knowledge Graph).
9. **Orchestration mode shortcuts (`debate`, `loop`, `explore`, `router`, `graph`, `pipeline`) + `<goal>`**:
   - `debate <topic>` or `council <topic>` -> `mode: "debate"`
   - `loop <task>` or `critic <task>` -> `mode: "critic_loop"`
   - `explore <goal>` or `tot <goal>` -> `mode: "explore_prune"`
   - `router <goal>` or `smart <goal>` -> `mode: "auto_router"`
   - `graph <goal>` or `parallel <goal>` -> `mode: "graph"`
   - `pipeline <goal>` -> `mode: "pipeline"`
   - Use a matching user-installed workflow if one fits, otherwise compose a well-structured squad matching the user's goal & language (for `graph`, build a **deep 3–4 wave DAG** of 4–7 agents with orthogonal `prior_lens`, Wave-2 `is_critic`/`is_judge` red-team/audit, Wave-3 `is_synthesizer`, and explicit `graph.edges` + skip-edges), and call `summon_stage(goal, custom_agents, mode, graph?)` so the user can confirm or supplement the workflow before clicking **Run**.
10. **`@<workflow_id> <goal>`**:
    - Call `summon_stage(goal, team_id: "<workflow_id>")` and wait in `ready` state for the user to confirm (or add/adjust anything) before clicking **Run**.
11. **Any other `<goal>` (plain `/solomon <goal>` — mandatory workflow confirmation + deep multi-wave auto-parallelism)**:
    - If the user has installed workflows, pick the best matching installed workflow (or their default workflow) and call `summon_stage(goal, team_id?)`. The Stage displays the full workflow overview (including parallel waves whenever that workflow's topology branches via `graph.edges`, `debate`, `explore_prune`, or `auto_router`) — the user never needs to specify `/solomon graph` manually.
    - If the user has **no installed workflows yet**, avoid shallow 1-layer fan-outs on non-trivial goals: scale depth to complexity (3–4 agents for narrow tasks; **5–7 agents across 3–4 waves** for research, strategy, business, product, architecture, or coding goals) using `mode: "graph"` with explicit `graph.edges` (`__input__` -> Wave 1 parallel specialists with distinct `prior_lens` & `output_hint` -> Wave 2 isolated `is_critic`/`is_judge` Red-Team/Audit/Pairwise Judge -> Wave 3 `is_synthesizer` receiving both Wave-2 critiques and Wave-1 skip-edges -> optional Wave 4 QA/execution or `verifiers`/`rubric` -> `__output__`), or choose `debate`, `explore_prune`, `critic_loop`, `auto_router`, or `pipeline` when strictly linear. Then call `summon_stage(goal, custom_agents, mode, graph)` to confirm the workflow before running.

## Execution Rules

- **Mandatory workflow confirmation (`status === "ready"`, always)**: STOP without calling `start_stage_run` or `step_complete`. On MCP App hosts (Antigravity, Claude Desktop), the Stage card already renders the complete multi-agent workflow overview (name, mode, sequential/parallel waves, agents, roles, and tasks) and hides it automatically once **Run** is clicked — write 1–2 concise sentences asking the user to confirm the workflow and whether they want to add or adjust anything (in chat via `update_run_team` or visually in `Customize`) before clicking **Run**. On terminal-only CLIs without the inline Stage UI, briefly summarize the agents, roles, and waves in chat and ask whether they want to add/adjust anything before confirming to run.
- **Supplementing or adjusting before Run**: If the user replies asking to add/remove agents, refine roles/prompts, or add extra constraints/context before clicking **Run**, call `update_run_team(run_id?, team?, goal?, context?)` to update the staged run in-place (stays in `ready` state and updates the live Stage card), then STOP again and ask if they want any other changes before clicking **Run**.
- **When running (`status === "running"`, ONLY after clicking `Run` or explicit user confirmation -> `start_stage_run(..., user_confirmed: true)`)**: Immediately execute active waves and submit `step_complete` without narrating intermediate turns in chat — let the animated stage show live progress and present only the final answer once `completed`. Keep `speech` to a short 2–5 word activity label in the user's language and place full substantive work in `output`.
- **True Parallel Subagent Conductor (Antigravity, Claude Code & Codex)**:
  - Whenever a wave has `parallel_briefs` (`>= 2` independent agents: `graph`, `debate`, `explore_prune`) **or** `isolation.required === true` (`critique`, `audit`, `pairwise_judge`, `rebuttal`), act as the **Conductor** — do **NOT** self-roleplay those turns in the main thread:
    - **Google Antigravity**: Launch ALL agents in `parallel_briefs` **concurrently in ONE turn** via `invoke_subagent`, passing each item's `SUBAGENT_PROMPT` (`subagent_prompt`) **verbatim** as `Prompt` (set `Role` to `<agent_name> — <role>`, `TypeName` to `"research"` for read-only analysis/critique or `"self"` when file edits/commands are needed; use `Workspace: "share"` for parallel coding edits). Stop calling tools to wait for reactive wakeup messages; as each subagent replies, parse its JSON and immediately call `step_complete` for that `agent_id`.
    - **Claude Code**: Invoke ALL agents in `parallel_briefs` **concurrently in ONE turn** via parallel `Agent` tool calls passing each `SUBAGENT_PROMPT` verbatim (pass `isolation: "worktree"` for concurrent repo edits), parse returned JSON, and submit `step_complete` for each `agent_id`.
    - **OpenAI Codex**: When multi-agent subagents (`spawn_agent` / `wait`) are enabled, launch ALL agents in `parallel_briefs` **concurrently in ONE turn** via `spawn_agent` passing each `SUBAGENT_PROMPT` verbatim, call `wait`, parse JSON, and submit `step_complete` for each `agent_id`. (If multi-agent is disabled in that Codex session, fall back cleanly to inline execution.)
    - **Claude Desktop** (no native subagent tool): Gracefully fall back to executing turns inline via `step_complete`.
  - **Anti-Duplicate-Spawn**: When `step_complete` returns `wave_status: "waiting_siblings"`, NEVER spawn duplicate subagents for remaining running siblings — stop calling tools and wait for their replies.
  - **Targeted Verifier Retry**: When `step_complete` returns `wave_status: "retry_agent"`, retry ONLY `retry_agent_id` (message that subagent or spawn 1 replacement for `retry_agent_id`) without touching running siblings.
  - Lightweight control steps (`preflight`, `route`) may run inline via `step_complete`.
- **When the user clicks `Run` (sending `Run` / `Chạy`), explicitly confirms in chat to proceed, or clicks `Approve` / `Revise` on an approval gate (sending `Approve` / `Duyệt` / `Revise` / `Chỉnh sửa`)**: Immediately call `start_stage_run(run_id?, user_confirmed: true)` (omit `run_id` to load the latest active run, including any Canvas edits) and execute all remaining waves via `step_complete` (using parallel isolated subagents on Antigravity / Claude Code / Codex) without narrating turns in chat.
- Pause cleanly whenever `status === "waiting_approval"`.
- Present a clear, well-structured final answer in the user's language once `status === "completed"`. If the completed workflow is unsaved (ad-hoc `custom_agents`) or was modified during the run, **NEVER call `save_team` automatically** (and never in the same turn as `step_complete`). Instead, at the end of your reply properly ask the user whether they would like to save this workflow for future reuse (suggesting a concise name, and asking whether to set it as default or overwrite vs save as new if modified), **STOP**, and wait for their explicit confirmation in a follow-up reply before calling `save_team(..., user_confirmed: true)`.
- Note for terminal CLI hosts (e.g. Codex CLI / Claude Code): if the user wants to watch the animated SoloBots stage & Canvas in a browser while running in the terminal, mention `npx solomon stage --host codex` (or `--host claude`).
