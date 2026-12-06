---
name: solomon
description: Invoke the Solomon multi-agent stage directly in chat (/solomon or $solomon — debate, loop, explore, code, router, plan, @team, studio, teams, memory). Works across Claude Desktop, Claude Code, Google Antigravity, and OpenAI Codex.
argument-hint: "[debate|loop|explore|code|router|plan|studio|teams|memory|@team] <goal>"
---

# Solomon Multi-Agent Stage (`/solomon` / `$solomon`)

Execute the user's `/solomon` (or Codex `$solomon`) invocation using the connected Solomon MCP server tools (`solomon` or Antigravity's `solomon_stage`). Honor this command immediately even if Solomon's `auto_mode` is set to `manual`.

Input arguments: `$ARGUMENTS`

## Command Routing

Parse `$ARGUMENTS` (ignoring any repeated leading `/solomon` or `$solomon`) and call the corresponding Solomon MCP tool directly:

1. **Empty or `help` / `?`**:
   - Call `list_teams` and show a concise cheat sheet of `/solomon` (or `$solomon`) subcommands plus available teams.
2. **`studio [team_id]` / `canvas [team_id]` / `edit [team_id]`**:
   - Call `open_studio` (pass `team_id` if provided, stripping any leading `@`).
3. **`teams` / `list`**:
   - Call `list_teams` and summarize available teams and how to invoke them via `/solomon @<team_id> <goal>`.
4. **`view [run_id]` / `stage [run_id]`**:
   - Call `view_stage` (pass `run_id` if provided).
5. **`stop [run_id]` / `cancel [run_id]`**:
   - Call `cancel_run` for the given `run_id` (or the active run).
6. **`memory [topic]`**:
   - Call `inspect_memory` (pass `topic` if provided) to show stored Knowledge Graph facts and learned Quality Rules.
7. **`forget [topic]`**:
   - Call `forget_memory` (pass `topic` if provided, or omit to clear Solomon's silent background Knowledge Graph).
8. **`plan [@team_id|alias] <goal>`**:
   - Call `summon_stage` with `auto_start: false` (and matching `team_id` if specified) so the stage opens ready for Canvas customization before clicking `Run`.
9. **Preset aliases + `<goal>`**:
   - `debate <topic>` or `council <topic>` -> `summon_stage(goal, team_id: "devils-council")`
   - `loop <task>` or `critic <task>` -> `summon_stage(goal, team_id: "critic-loop")`
   - `explore <goal>` or `tot <goal>` -> `summon_stage(goal, team_id: "deep-explore")`
   - `code <task>` or `review <task>` -> `summon_stage(goal, team_id: "code-squad")`
   - `router <goal>` or `smart <goal>` -> `summon_stage(goal, team_id: "smart-router")`
   - `trio <goal>` or `quick <goal>` -> `summon_stage(goal, team_id: "quick-trio")`
10. **`@<team_id> <goal>`**:
    - Call `summon_stage(goal, team_id: "<team_id>")`.
11. **Any other `<goal>`**:
    - Call `summon_stage(goal)` using the user's default team.

## Execution Rules

- After `summon_stage` returns Agent #1's brief, roleplay each active agent faithfully and advance via `step_complete` (keeping `speech` to a short 2–5 word activity label and placing full substantive work in `output`).
- Pause cleanly whenever `status === "waiting_approval"` or `status === "ready"`.
- Present a clear, well-structured final answer once `status === "completed"`.
- Note for terminal CLI hosts (e.g. Codex CLI / Claude Code): if the user wants to watch the animated SoloBots stage & Canvas in a browser while running in the terminal, mention `npx solomon stage` (or `npm run stage` in the Solomon install directory).
