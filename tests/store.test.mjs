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

test("store starts clean with zero pre-installed workflows and defaults to smart auto_mode + English", () => {
  const { dir, store } = makeTempStore({
    SOLOMON_AUTO_MODE: "${user_config.auto_mode}",
    SOLOMON_LANGUAGE: "${user_config.language}",
    SOLOMON_DEFAULT_TEAM: "${user_config.default_team}",
  });
  try {
    const settings = store.getSettings();
    assert.equal(settings.auto_mode, "smart");
    assert.equal(settings.default_team, "");
    assert.equal(settings.language, "en");

    const teams = store.listTeams();
    assert.equal(teams.length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("store saves, auto-sets first default, duplicates, and deletes user workflows cleanly", () => {
  const { dir, store } = makeTempStore();
  try {
    // First workflow created via chat automatically becomes default_team
    const legal = store.saveTeam({
      name: "Đội Pháp lý & Tài chính",
      icon: "",
      mode: "debate",
      agents: [
        { name: "Luật sư", role: "Legal", prompt: "Đánh giá rủi ro pháp lý." },
        { name: "CFO", role: "Finance", prompt: "Đánh giá dòng tiền và ROI." },
        { name: "CEO", role: "Chair", is_synthesizer: true, prompt: "Chốt quyết định cuối." },
      ],
    });
    assert.equal(legal.id, "doi-phap-ly-tai-chinh");
    assert.equal(legal.builtin, false);
    assert.equal(store.listTeams().length, 1);
    assert.equal(store.getSettings().default_team, legal.id);

    // Duplicating keeps existing valid default_team
    const copy = store.duplicateTeam(legal.id, "Đội Copy");
    assert.equal(copy.id, "doi-copy");
    assert.equal(store.listTeams().length, 2);
    assert.equal(store.getSettings().default_team, legal.id);

    // Deleting active default_team falls back cleanly to the next remaining workflow
    const delFirst = store.deleteTeam(legal.id);
    assert.equal(delFirst.action, "deleted");
    assert.equal(store.getSettings().default_team, copy.id);

    // Deleting the last remaining workflow resets default_team back to ""
    const delLast = store.deleteTeam(copy.id);
    assert.equal(delLast.action, "deleted");
    assert.equal(store.listTeams().length, 0);
    assert.equal(store.getSettings().default_team, "");

    // Deleting a non-existent workflow throws cleanly
    assert.throws(() => store.deleteTeam("non-existent"), /not found/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
