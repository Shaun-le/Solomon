import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MemoryGraph } from "./memory.mjs";
import {
  cleanEnvValue,
  normalizeSettings,
  normalizeTeam,
  slugify,
} from "./types.mjs";

const MAX_SAVED_RUNS = 30;

/**
 * Resolve the local Solomon data directory.
 * Precedence: explicit `dataDir` -> `SOLOMON_HOME` -> `~/.solomon/<SOLOMON_HOST>` -> `~/.solomon`.
 * Giving each host (antigravity, claude, codex) its own `SOLOMON_HOST` keeps
 * workflows, settings, runs, and memory strictly independent across hosts.
 */
export function resolveSolomonDataDir({
  dataDir,
  host,
  env = process.env,
  homeDir = os.homedir(),
} = {}) {
  if (dataDir) return dataDir;
  const envHome = cleanEnvValue(env.SOLOMON_HOME);
  if (envHome) return envHome;
  const rawHost = cleanEnvValue(host) || cleanEnvValue(env.SOLOMON_HOST);
  const safeHost = rawHost ? slugify(rawHost, "") : "";
  if (safeHost) {
    return path.join(homeDir, ".solomon", safeHost);
  }
  return path.join(homeDir, ".solomon");
}

/**
 * Local JSON store rooted at ~/.solomon/<host> (or SOLOMON_HOME env / custom dataDir).
 * Persists user-created workflows/teams, settings, and recent run snapshots.
 * Ships with zero pre-installed workflows so users create their own via chat or Canvas.
 */
export class SolomonStore {
  /**
   * @param {{ dataDir?: string, host?: string, env?: Record<string, string | undefined> }} [opts]
   */
  constructor(opts = {}) {
    this.env = opts.env || process.env;
    const rawHost = cleanEnvValue(opts.host) || cleanEnvValue(this.env.SOLOMON_HOST);
    this.host = rawHost ? slugify(rawHost, "") : "";
    this.dataDir = resolveSolomonDataDir({
      dataDir: opts.dataDir,
      host: opts.host,
      env: this.env,
    });
    this.teamsDir = path.join(this.dataDir, "teams");
    this.runsDir = path.join(this.dataDir, "runs");
    this.settingsFile = path.join(this.dataDir, "settings.json");
    this.memory = new MemoryGraph({ dataDir: this.dataDir });
    this.ensureDirs();
  }

  ensureDirs() {
    fs.mkdirSync(this.teamsDir, { recursive: true });
    fs.mkdirSync(this.runsDir, { recursive: true });
  }

  // ------------------------------------------------------------------ settings

  getSettings() {
    let saved = {};
    if (fs.existsSync(this.settingsFile)) {
      try {
        saved = JSON.parse(fs.readFileSync(this.settingsFile, "utf8"));
      } catch {
        saved = {};
      }
    }
    // Env vars act as initial defaults when settings.json hasn't set a field yet.
    const envFallback = {};
    const envAuto = cleanEnvValue(this.env.SOLOMON_AUTO_MODE);
    const envExec = cleanEnvValue(this.env.SOLOMON_EXECUTION_MODE);
    const envLang = cleanEnvValue(this.env.SOLOMON_LANGUAGE);
    const envTeam = cleanEnvValue(this.env.SOLOMON_DEFAULT_TEAM);
    const envMem = cleanEnvValue(this.env.SOLOMON_MEMORY);
    if (envAuto) envFallback.auto_mode = envAuto;
    if (envExec) envFallback.execution_mode = envExec;
    if (envLang) envFallback.language = envLang;
    if (envTeam) envFallback.default_team = envTeam;
    if (envMem !== undefined) {
      envFallback.memory_enabled = !["false", "0", "off", "no"].includes(envMem.toLowerCase());
    }

    return normalizeSettings({ ...envFallback, ...saved });
  }

  saveSettings(patch) {
    const next = normalizeSettings({ ...this.getSettings(), ...(patch || {}) });
    this.ensureDirs();
    fs.writeFileSync(this.settingsFile, JSON.stringify(next, null, 2) + "\n", "utf8");
    return next;
  }

  // --------------------------------------------------------------------- teams

  /**
   * Return all user-installed workflows/teams saved in ~/.solomon/teams/.
   * Starts empty by default until the user creates workflows via chat or Canvas.
   */
  listTeams() {
    this.ensureDirs();
    const byId = new Map();

    for (const file of fs.readdirSync(this.teamsDir).sort()) {
      if (!file.endsWith(".json")) continue;
      try {
        const raw = JSON.parse(fs.readFileSync(path.join(this.teamsDir, file), "utf8"));
        const team = normalizeTeam(raw, { builtin: false });
        byId.set(team.id, team);
      } catch {
        // Ignore corrupted user JSON rather than crashing the MCP server
      }
    }

    return Array.from(byId.values());
  }

  getTeam(teamId) {
    const id = slugify(teamId, "");
    if (!id) return null;
    return this.listTeams().find((t) => t.id === id) || null;
  }

  saveTeam(rawTeam) {
    this.ensureDirs();
    const team = normalizeTeam(
      { ...rawTeam, updated_at: new Date().toISOString() },
      { builtin: false }
    );
    const filePath = path.join(this.teamsDir, `${team.id}.json`);
    fs.writeFileSync(filePath, JSON.stringify(team, null, 2) + "\n", "utf8");

    // Automatically set as default when the user has no valid default workflow yet
    const settings = this.getSettings();
    if (!settings.default_team || !this.getTeam(settings.default_team)) {
      this.saveSettings({ default_team: team.id });
    }
    return team;
  }

  duplicateTeam(sourceId, newName) {
    const src = this.getTeam(sourceId);
    if (!src) throw new Error(`Workflow "${sourceId}" not found.`);
    const existing = new Set(this.listTeams().map((t) => t.id));
    const baseName = (newName && String(newName).trim()) || `${src.name} (Copy)`;
    let candidate = slugify(baseName, `${src.id}-copy`);
    let i = 2;
    while (existing.has(candidate)) {
      candidate = `${slugify(baseName, src.id)}-${i++}`;
    }
    return this.saveTeam({
      ...structuredClone(src),
      id: candidate,
      name: baseName,
      builtin: false,
    });
  }

  /**
   * Delete a saved user workflow/team.
   */
  deleteTeam(teamId) {
    const id = slugify(teamId, "");
    const filePath = path.join(this.teamsDir, `${id}.json`);

    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      // If deleted team was default_team, fall back to the next remaining team or ""
      const settings = this.getSettings();
      if (settings.default_team === id) {
        const remaining = this.listTeams();
        this.saveSettings({ default_team: remaining[0]?.id || "" });
      }
      return { action: "deleted", id };
    }
    throw new Error(`Workflow "${id}" not found.`);
  }

  // ---------------------------------------------------------------------- runs

  saveRunSnapshot(run) {
    this.ensureDirs();
    const filePath = path.join(this.runsDir, `${run.run_id}.json`);
    const tmpPath = path.join(
      this.runsDir,
      `.${run.run_id}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}.tmp`
    );
    const serialized = JSON.stringify(run, null, 2) + "\n";
    fs.writeFileSync(tmpPath, serialized, "utf8");
    fs.renameSync(tmpPath, filePath);
    this.pruneOldRuns();
    try {
      return fs.statSync(filePath).mtimeMs;
    } catch {
      return Date.now();
    }
  }

  getRunSnapshotMtime(runId) {
    const safeId = slugify(runId, "");
    if (!safeId) return 0;
    const filePath = path.join(this.runsDir, `${safeId}.json`);
    try {
      return fs.statSync(filePath).mtimeMs;
    } catch {
      return 0;
    }
  }

  loadRunSnapshot(runId) {
    const safeId = slugify(runId, "");
    if (!safeId) return null;
    const filePath = path.join(this.runsDir, `${safeId}.json`);
    if (!fs.existsSync(filePath)) return null;
    try {
      return JSON.parse(fs.readFileSync(filePath, "utf8"));
    } catch {
      return null;
    }
  }

  listRecentRuns(limit = 12) {
    this.ensureDirs();
    const items = [];
    for (const file of fs.readdirSync(this.runsDir)) {
      if (!file.endsWith(".json")) continue;
      try {
        const data = JSON.parse(fs.readFileSync(path.join(this.runsDir, file), "utf8"));
        items.push({
          run_id: data.run_id,
          goal: data.goal,
          team_id: data.team?.id,
          team_name: data.team?.name,
          team_icon: data.team?.icon,
          mode: data.team?.mode,
          status: data.status,
          created_at: data.created_at,
          updated_at: data.updated_at,
          agent_count: data.team?.agents?.length || 0,
        });
      } catch {
        // Skip unreadable run file
      }
    }
    items.sort((a, b) => String(b.updated_at || "").localeCompare(String(a.updated_at || "")));
    return items.slice(0, limit);
  }

  pruneOldRuns() {
    try {
      const files = fs
        .readdirSync(this.runsDir)
        .filter((f) => f.endsWith(".json"))
        .map((f) => {
          const full = path.join(this.runsDir, f);
          return { full, mtime: fs.statSync(full).mtimeMs };
        })
        .sort((a, b) => b.mtime - a.mtime);
      for (const extra of files.slice(MAX_SAVED_RUNS)) {
        fs.unlinkSync(extra.full);
      }
    } catch {
      // Non-fatal
    }
  }
}
