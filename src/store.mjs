import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { MemoryGraph } from "./memory.mjs";
import { PRESET_TEAMS } from "./presets.mjs";
import {
  cleanEnvValue,
  normalizeSettings,
  normalizeTeam,
  slugify,
} from "./types.mjs";

const MAX_SAVED_RUNS = 30;

/**
 * Local JSON store rooted at ~/.solomon (or SOLOMON_HOME env / custom dataDir).
 * Persists custom teams, preset overrides, settings, and recent run snapshots.
 */
export class SolomonStore {
  /**
   * @param {{ dataDir?: string, env?: Record<string, string | undefined> }} [opts]
   */
  constructor(opts = {}) {
    this.env = opts.env || process.env;
    this.dataDir =
      opts.dataDir ||
      cleanEnvValue(this.env.SOLOMON_HOME) ||
      path.join(os.homedir(), ".solomon");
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
    const envLang = cleanEnvValue(this.env.SOLOMON_LANGUAGE);
    const envTeam = cleanEnvValue(this.env.SOLOMON_DEFAULT_TEAM);
    const envMem = cleanEnvValue(this.env.SOLOMON_MEMORY);
    if (envAuto) envFallback.auto_mode = envAuto;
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
   * Return all teams: built-in presets (overridden if user customized one with same ID)
   * plus all user-created teams.
   */
  listTeams() {
    this.ensureDirs();
    const byId = new Map();
    for (const preset of PRESET_TEAMS) {
      byId.set(preset.id, structuredClone(preset));
    }

    for (const file of fs.readdirSync(this.teamsDir)) {
      if (!file.endsWith(".json")) continue;
      try {
        const raw = JSON.parse(fs.readFileSync(path.join(this.teamsDir, file), "utf8"));
        const isPreset = PRESET_TEAMS.some((p) => p.id === raw.id);
        const team = normalizeTeam(raw, { builtin: isPreset });
        team.customized = isPreset;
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
    const isPreset = PRESET_TEAMS.some((p) => p.id === slugify(rawTeam?.id || rawTeam?.name || ""));
    const team = normalizeTeam(
      { ...rawTeam, updated_at: new Date().toISOString() },
      { builtin: isPreset }
    );
    const filePath = path.join(this.teamsDir, `${team.id}.json`);
    fs.writeFileSync(filePath, JSON.stringify(team, null, 2) + "\n", "utf8");
    if (isPreset) team.customized = true;
    return team;
  }

  duplicateTeam(sourceId, newName) {
    const src = this.getTeam(sourceId);
    if (!src) throw new Error(`Không tìm thấy đội "${sourceId}".`);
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
   * Delete a custom team, or reset a customized preset back to factory default.
   */
  deleteTeam(teamId) {
    const id = slugify(teamId, "");
    const filePath = path.join(this.teamsDir, `${id}.json`);
    const isPreset = PRESET_TEAMS.some((p) => p.id === id);

    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      if (isPreset) {
        return { action: "reset_preset", id };
      }
      // If deleted team was default_team, fall back to quick-trio
      const settings = this.getSettings();
      if (settings.default_team === id) {
        this.saveSettings({ default_team: "quick-trio" });
      }
      return { action: "deleted", id };
    }
    if (isPreset) {
      throw new Error(`"${id}" là đội mẫu mặc định, không thể xoá (bạn có thể nhân bản hoặc chỉnh sửa).`);
    }
    throw new Error(`Không tìm thấy đội "${id}".`);
  }

  // ---------------------------------------------------------------------- runs

  saveRunSnapshot(run) {
    this.ensureDirs();
    const filePath = path.join(this.runsDir, `${run.run_id}.json`);
    fs.writeFileSync(filePath, JSON.stringify(run, null, 2) + "\n", "utf8");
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
