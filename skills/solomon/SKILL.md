---
name: solomon
description: Invoke the Solomon multi-agent stage explicitly in chat via /solomon, @solomon, or $solomon (create, debate, loop, explore, router, graph, now, @workflow, studio, teams, memory). Works independently across Claude Desktop, Claude Code, Google Antigravity, and OpenAI Codex.
argument-hint: "[create|debate|loop|explore|router|graph|now|studio|teams|memory|@workflow] <goal>"
---

# Solomon Multi-Agent Stage (`/solomon` / `@solomon` / `$solomon`)

Execute the user's explicit `/solomon`, `@solomon`, or Codex `$solomon` invocation using the connected Solomon MCP server tools (`solomon` or Antigravity's `solomon_stage`).

- **Explicit activation only**: Solomon defaults to `auto_mode: "manual"` — never auto-activate Solomon on ordinary prompts unless the user invokes `/solomon`, `@solomon`, or `$solomon`.
- **Preview before running**: By default (`auto_start: false`), `summon_stage` prepares the multi-agent system in `ready` state. Present the proposed agents, roles, responsibilities, and execution flow (sequential vs parallel waves) so the user can review or edit on Canvas (`Customize`) or in chat. Do **not** execute `step_complete` until the user clicks **Run** or confirms in chat (unless they used `/solomon now <goal>`).
- **Match the user's question language**: Always compose agent names, roles, prompts, preview summaries, short `speech` status labels, `output`, and final answer in the language of the user's question (Vietnamese if asked in Vietnamese, English if asked in English).
- **Zero pre-installed workflows**: Solomon ships with no built-in workflows. Users create reusable workflows via chat (`save_team`) or Canvas, and whenever no workflow is installed yet (or no saved workflow matches a requested mode), compose a tailored ad-hoc squad via `custom_agents`.

Input arguments: `$ARGUMENTS`

## Command Routing

Parse `$ARGUMENTS` (ignoring any repeated leading `/solomon`, `@solomon`, or `$solomon`) and call the corresponding Solomon MCP tool directly:

1. **Empty or `help` / `?`**:
   - Call `list_teams` and show a concise cheat sheet of `/solomon` / `@solomon` (or `$solomon`) subcommands plus the user's installed workflows (or how to create their first one via chat).
2. **`create [description]` / `new [description]` / `setup [description]` / `install [description]`**:
   - Design a tailored 2–8 agent workflow matching the user's description & language (with crisp role-specific prompts, best orchestration `mode`, optional `rubric`/`verifiers`/`approval_after`/`graph`, and matching SoloBots visuals) and save it immediately with `save_team`.
   - If no description is provided, ask 1–2 brief questions about their tasks & desired agent roles, then save with `save_team`.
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
9. **`now [@workflow_id|mode] <goal>` / `run [@workflow_id|mode] <goal>`**:
   - Call `summon_stage` with `auto_start: true` to skip preview and begin executing immediately.
10. **`plan [@workflow_id|mode] <goal>` or any orchestration mode shortcut (`debate`, `loop`, `explore`, `router`, `graph`, `pipeline`) + `<goal>`**:
    - `debate <topic>` or `council <topic>` -> `mode: "debate"`
    - `loop <task>` or `critic <task>` -> `mode: "critic_loop"`
    - `explore <goal>` or `tot <goal>` -> `mode: "explore_prune"`
    - `router <goal>` or `smart <goal>` -> `mode: "auto_router"`
    - `graph <goal>` or `parallel <goal>` -> `mode: "graph"`
    - `pipeline <goal>` -> `mode: "pipeline"`
    - Use a matching user-installed workflow if one fits, otherwise compose 2–5 tailored `custom_agents` matching the user's goal & language, and call `summon_stage(goal, custom_agents, mode, auto_start: false)` so the user can review/edit before clicking `Run`.
11. **`@<workflow_id> <goal>`**:
    - Call `summon_stage(goal, team_id: "<workflow_id>", auto_start: false)` and present the workflow overview before running.
12. **Any other `<goal>`**:
    - If the user has installed workflows, call `summon_stage(goal, auto_start: false)` using their default workflow.
    - If the user has **no installed workflows yet**, compose 2–4 tailored `custom_agents` matching the user's goal & language and call `summon_stage(goal, custom_agents, mode, auto_start: false)` to preview the squad first.

## Execution Rules

- **When `status === "ready"`**: STOP and present a crisp overview of the multi-agent system in the user's language (workflow mode, each agent's name, role, task, and sequential/parallel execution waves). Tell the user they can tweak agents/prompts/graph via **Customize (Canvas)** or ask in chat to adjust, and click **Run** (or confirm in chat) when ready.
- **When the user clicks `Run` or confirms**: Call `start_stage_run(run_id)` (if not already started) and play each active agent faithfully via `step_complete` (keeping `speech` to a short 2–5 word activity label in the user's language and placing full substantive work in `output`).
- **Parallel waves**: When a brief includes `parallel_briefs` (multiple independent agents active in the same wave), if your host supports parallel subagents or parallel tool calls you may execute those independent agents concurrently and submit `step_complete` for each `agent_id`.
- Pause cleanly whenever `status === "waiting_approval"`.
- Present a clear, well-structured final answer in the user's language once `status === "completed"`. If the completed workflow is unsaved (ad-hoc `custom_agents`) or was modified during the run, concisely ask the user at the end whether they would like to save this workflow for future reuse (and if they agree, call `save_team`).
- Note for terminal CLI hosts (e.g. Codex CLI / Claude Code): if the user wants to watch the animated SoloBots stage & Canvas in a browser while running in the terminal, mention `npx solomon stage --host codex` (or `--host claude`).
