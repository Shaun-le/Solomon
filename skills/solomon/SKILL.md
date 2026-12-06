---
name: solomon
description: Invoke the Solomon multi-agent stage directly in chat (/solomon or $solomon — create, debate, loop, explore, router, graph, plan, @workflow, studio, teams, memory). Works across Claude Desktop, Claude Code, Google Antigravity, and OpenAI Codex.
argument-hint: "[create|debate|loop|explore|router|graph|plan|studio|teams|memory|@workflow] <goal>"
---

# Solomon Multi-Agent Stage (`/solomon` / `$solomon`)

Execute the user's `/solomon` (or Codex `$solomon`) invocation using the connected Solomon MCP server tools (`solomon` or Antigravity's `solomon_stage`). Honor this command immediately even if Solomon's `auto_mode` is set to `manual`.

Solomon ships with **zero pre-installed workflows**. Users create and install their own reusable workflows via chat (`save_team`) or on Canvas, and whenever no workflow is installed yet (or no saved workflow matches a requested mode), compose a tailored ad-hoc squad via `custom_agents` so the stage runs immediately.

Input arguments: `$ARGUMENTS`

## Command Routing

Parse `$ARGUMENTS` (ignoring any repeated leading `/solomon` or `$solomon`) and call the corresponding Solomon MCP tool directly:

1. **Empty or `help` / `?`**:
   - Call `list_teams` and show a concise cheat sheet of `/solomon` (or `$solomon`) subcommands plus the user's installed workflows (or how to create their first one via chat).
2. **`create [description]` / `new [description]` / `setup [description]` / `install [description]`**:
   - Design a tailored 2–8 agent workflow matching the user's description (with crisp role-specific prompts, best orchestration `mode`, optional `rubric`/`verifiers`/`approval_after`/`graph`, and matching SoloBots visuals) and save it immediately with `save_team`.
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
9. **`plan [@workflow_id|mode] <goal>`**:
   - Call `summon_stage` with `auto_start: false` (using the specified `@workflow_id`, or tailored `custom_agents` if using a mode or no workflow is installed yet) so the stage opens ready for Canvas customization before clicking `Run`.
10. **Orchestration mode shortcuts + `<goal>`**:
    - `debate <topic>` or `council <topic>` -> `mode: "debate"`
    - `loop <task>` or `critic <task>` -> `mode: "critic_loop"`
    - `explore <goal>` or `tot <goal>` -> `mode: "explore_prune"`
    - `router <goal>` or `smart <goal>` -> `mode: "auto_router"`
    - `graph <goal>` or `parallel <goal>` -> `mode: "graph"`
    - `pipeline <goal>` -> `mode: "pipeline"`
    - Use a matching user-installed workflow if one fits, otherwise compose 2–5 tailored `custom_agents` for the goal & language and call `summon_stage(goal, custom_agents, mode)`.
11. **`@<workflow_id> <goal>`**:
    - Call `summon_stage(goal, team_id: "<workflow_id>")`.
12. **Any other `<goal>`**:
    - If the user has installed workflows, call `summon_stage(goal)` using their default workflow.
    - If the user has **no installed workflows yet**, compose 2–4 tailored `custom_agents` matching the goal & language and call `summon_stage(goal, custom_agents, mode)` right away.

## Execution Rules

- After `summon_stage` returns Agent #1's brief, roleplay each active agent faithfully and advance via `step_complete` (keeping `speech` to a short 2–5 word activity label and placing full substantive work in `output`).
- Pause cleanly whenever `status === "waiting_approval"` or `status === "ready"`.
- Present a clear, well-structured final answer once `status === "completed"`. If the run used an ad-hoc `custom_agents` squad, briefly offer to save it as a reusable workflow via `save_team` if the user liked it.
- Note for terminal CLI hosts (e.g. Codex CLI / Claude Code): if the user wants to watch the animated SoloBots stage & Canvas in a browser while running in the terminal, mention `npx solomon stage` (or `npm run stage` in the Solomon install directory).
