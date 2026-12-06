import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { SolomonStore } from "../src/store.mjs";

function makeTempStore(env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "solomon-store-"));
  const store = new SolomonStore({ dataDir: dir, env });
  return { dir, store };
}

test("store seeds 6 presets and defaults to smart auto_mode", () => {
  const { dir, store } = makeTempStore({
    SOLOMON_AUTO_MODE: "${user_config.auto_mode}",
    SOLOMON_LANGUAGE: "${user_config.language}",
  });
  try {
    const settings = store.getSettings();
    assert.equal(settings.auto_mode, "smart");
    assert.equal(settings.default_team, "quick-trio");
    assert.equal(settings.language, "vi");

    const teams = store.listTeams();
    assert.equal(teams.length, 6);
    assert.ok(teams.some((t) => t.id === "quick-trio"));
    assert.ok(teams.some((t) => t.id === "devils-council"));
    assert.ok(teams.some((t) => t.id === "critic-loop"));
    assert.ok(teams.some((t) => t.id === "code-squad"));
    assert.ok(teams.some((t) => t.id === "smart-router"));
    assert.ok(teams.some((t) => t.id === "deep-explore"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("store saves, duplicates, deletes custom teams and resets customized presets", () => {
  const { dir, store } = makeTempStore();
  try {
    const custom = store.saveTeam({
      name: "Đội Pháp lý & Tài chính",
      icon: "🏛️",
      mode: "debate",
      agents: [
        { name: "Luật sư", role: "Legal", prompt: "Đánh giá rủi ro pháp lý." },
        { name: "CFO", role: "Finance", prompt: "Đánh giá dòng tiền và ROI." },
        { name: "CEO", role: "Chair", is_synthesizer: true, prompt: "Chốt quyết định cuối." },
      ],
    });
    assert.equal(custom.id, "doi-phap-ly-tai-chinh");
    assert.equal(store.listTeams().length, 7);

    store.saveSettings({ default_team: custom.id });
    assert.equal(store.getSettings().default_team, custom.id);

    const copy = store.duplicateTeam(custom.id, "Đội Copy");
    assert.equal(copy.id, "doi-copy");
    assert.equal(store.listTeams().length, 8);

    // Deleting active default_team falls back cleanly to quick-trio
    const delRes = store.deleteTeam(custom.id);
    assert.equal(delRes.action, "deleted");
    assert.equal(store.getSettings().default_team, "quick-trio");

    // Customizing a preset and resetting it restores factory name
    const orig = store.getTeam("quick-trio");
    store.saveTeam({ ...orig, name: "Quick Trio Custom" });
    assert.equal(store.getTeam("quick-trio").name, "Quick Trio Custom");
    assert.equal(store.getTeam("quick-trio").customized, true);

    const reset = store.deleteTeam("quick-trio");
    assert.equal(reset.action, "reset_preset");
    assert.equal(store.getTeam("quick-trio").name, orig.name);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
