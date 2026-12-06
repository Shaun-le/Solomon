<p align="center">
  <strong>English</strong> &nbsp;·&nbsp; <a href="README.vi.md">Tiếng Việt</a>
</p>

<h1 align="center">solomon.</h1>

<p align="center">
  A minimalist multi-agent stage &amp; visual workflow canvas for <strong>Claude Desktop</strong>, <strong>Google Antigravity</strong>, <strong>OpenAI Codex</strong>, and <strong>Claude Code</strong>.<br />
  Turn your everyday AI chat into a collaborative team of specialists — visually.
</p>

<p align="center">
  <img src="docs/images/stage-live.png" alt="Solomon Live Multi-Agent Stage" width="100%" />
</p>

<p align="center">
  <em>Animated SoloBots working together on a calm, distraction-free stage.</em>
</p>

---

## Supported Apps

**Solomon** brings an interactive multi-agent workspace right inside the AI apps you already use on **macOS, Windows, and Linux**. Describe a task or design a custom squad visually, preview the plan before it starts, and watch your agents collaborate toward a stronger final answer.

| App | Stage & Canvas Experience | How to Summon |
| --- | --- | --- |
| **Claude Desktop** | Built-in Stage & Canvas | `/solomon` or `@solomon` |
| **Google Antigravity** | Built-in Stage, Side Pane (`+`) & Left Sidebar | `/solomon` or `@solomon` |
| **OpenAI Codex** *(App / IDE / CLI)* | Built-in Stage *(App/IDE)* · Browser Stage *(CLI)* | `$solomon`, `/solomon`, or `@solomon` |
| **Claude Code** | Live Browser Stage | `/solomon` or `@solomon` |

---

## Installation

> **Requirements:** **Node.js 20+** and **Git** (on Windows, [Git for Windows](https://git-scm.com/downloads/win) includes **Git Bash**). Run these commands in your system terminal, then restart your AI app.

### macOS, Linux & Windows (Git Bash)

```bash
# Auto-detect and install for your installed AI apps
curl -fsSL https://raw.githubusercontent.com/Shaun-le/Solomon/main/scripts/install.sh | bash

# Or install for a specific app
curl -fsSL https://raw.githubusercontent.com/Shaun-le/Solomon/main/scripts/install.sh | bash -s -- --target claude
curl -fsSL https://raw.githubusercontent.com/Shaun-le/Solomon/main/scripts/install.sh | bash -s -- --target antigravity
curl -fsSL https://raw.githubusercontent.com/Shaun-le/Solomon/main/scripts/install.sh | bash -s -- --target codex
curl -fsSL https://raw.githubusercontent.com/Shaun-le/Solomon/main/scripts/install.sh | bash -s -- --target all
```

### Windows (PowerShell)

```powershell
git clone https://github.com/Shaun-le/Solomon.git "$env:USERPROFILE\.solomon-plugin"
cd "$env:USERPROFILE\.solomon-plugin"
npm run install:all   # or: install:claude | install:antigravity | install:codex
```

Restart your AI app once installation finishes and you're ready to go.

<details>
<summary><strong>Other install options (Claude Desktop drag-and-drop / Claude Code CLI)</strong></summary>

- **Claude Desktop (`.mcpb` bundle):** Download [`solomon.mcpb`](https://github.com/Shaun-le/Solomon/releases/download/latest/solomon.mcpb) from GitHub Releases, then open **Claude Desktop → Settings → Extensions** and drag it in.
- **Claude Code:**
  ```bash
  claude mcp add solomon -- npx -y github:Shaun-le/Solomon
  ```

</details>

### Browser Stage for Terminal Users (Codex CLI & Claude Code)

Using Codex or Claude Code in the terminal? Open the live stage and visual canvas in your browser with one command:

```bash
# Watch Codex CLI sessions
npx -y github:Shaun-le/Solomon stage --host codex

# Watch Claude Code sessions
npx -y github:Shaun-le/Solomon stage --host claude
```

---

## Highlights

### Calm Live Stage

- **Adaptive `solomon.` header**: Shifts styling to match the mood of your task.
- **Expressive SoloBots**: See at a glance who is waiting, typing, brainstorming, done, or sitting this one out.
- **Zero visual clutter**: Active agents show only brief status pills instead of noisy walls of text.

### Visual Workflow Canvas

Click **Customize** on the stage (or type `/solomon studio`) to design and edit multi-agent workflows visually. Pan across the board, zoom in or out, drag agents into place, wire up parallel branches, edit instructions, add human approval checkpoints, and customize each SoloBot with live previews.

<p align="center">
  <img src="docs/images/stage-studio.png" alt="Solomon Visual Workflow Canvas" width="100%" />
</p>

### Outfits & Dark Mode

Dress your whole squad in one click (**Default**, **Xmas**, **Pool**, **Beach**) or mix and match hats, glasses, sweaters, and props for each agent.

<p align="center">
  <img src="docs/images/stage-outfits.png" alt="Solomon Outfits" width="100%" />
</p>

Solomon automatically matches your app's light and dark theme:

<p align="center">
  <img src="docs/images/stage-dark.png" alt="Solomon Stage in Dark Mode" width="100%" />
</p>

---

## Basic Usage

### 1. Start with a Goal

Type `/solomon` (or `@solomon`, or `$solomon` in Codex) followed by what you want to work on:

```text
/solomon Audit our onboarding flow and propose 3 high-impact improvements
```

By default, Solomon opens a **preview** of the workflow and squad so you can review each role, make quick edits in Canvas, or click **Run**. To skip the preview and start immediately, use `/solomon now <goal>`.

<p align="center">
  <img src="docs/images/stage-ready.png" alt="Solomon Stage Preview Before Running" width="100%" />
</p>

### 2. Create Your Own Workflows in Chat

Solomon starts clean with no rigid built-in templates. Just describe the team you want in plain language:

```text
/solomon create A 3-agent code review team with Architect, Security Reviewer, and QA
```

You can also ask naturally — for example: *"Create a debate workflow with a Lawyer, CFO, and Founder and set it as my default."* If you run `/solomon <goal>` before saving any workflow, Solomon assembles a tailored team on the spot and asks afterward if you want to save it.

### 3. Collaboration Styles

| Style | Best For | Command |
| --- | --- | --- |
| **Parallel** | Exploring independent angles simultaneously before combining findings | `/solomon graph <goal>` |
| **Sequential** | Passing structured work step-by-step from one specialist to the next | `/solomon <goal>` |
| **Debate** | Challenging ideas from opposing perspectives before reaching a verdict | `/solomon debate <topic>` |
| **Review Loop** | Iteratively drafting, critiquing, and refining until quality hits the mark | `/solomon loop <task>` |
| **Explore & Compare** | Generating diverse directions, comparing options, and merging the best parts | `/solomon explore <goal>` |
| **Smart Routing** | Automatically summoning only the specialists your request needs | `/solomon router <goal>` |

### 4. Quick Commands

| Command | Action |
| --- | --- |
| `/solomon <goal>` | Preview the workflow and team, then click **Run** |
| `/solomon now <goal>` | Skip preview and run right away |
| `/solomon create <description>` | Design and save a custom workflow from chat |
| `/solomon @<workflow> <goal>` | Run a specific saved workflow |
| `/solomon studio [workflow]` | Open the Visual Workflow Canvas |
| `/solomon teams` | View your saved workflows |
| `/solomon view` | Reopen the latest stage |
| `/solomon stop` | Stop the active run |
| `/solomon memory [topic]` | View remembered project context |
| `/solomon forget [topic]` | Clear remembered context (by topic or all) |

### Good to Know

- **Only runs when summoned**: Solomon stays quiet in regular chats and only shows up when you call `/solomon`, `@solomon`, or `$solomon`.
- **Automatic language matching**: Ask in English or Vietnamese, and your squad automatically works in that language.
- **Private & local**: Your saved workflows, history, and preferences stay strictly on your device, kept completely separate for each app.

---

## License

[MIT](LICENSE)
