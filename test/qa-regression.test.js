import { test } from "node:test";
import assert from "node:assert/strict";
import { createPrefsWriter, DEFAULT_PREFS, loadPrefs, savePrefs } from "../lib/settings.js";
import { jobPrefsPatch, reconcileJobDraft, isJobDirty } from "../lib/ui-settings.js";
import { parseBulkLinks } from "../lib/bulk-queue.js";
import { t } from "../lib/i18n.js";

const delay = () => new Promise(resolve => setTimeout(resolve, 1));
function makeStorage(initial = {}) {
  const state = structuredClone(initial);
  let failRead = false, failWrite = false;
  const api = {
    storage: { local: {
      async get() {
        const snapshot = structuredClone(state);
        await delay();
        if (failRead) { failRead = false; throw Error("read failed"); }
        return snapshot;
      },
      async set(value) {
        await delay();
        if (failWrite) { failWrite = false; throw Error("write failed"); }
        Object.assign(state, structuredClone(value));
      },
    }},
    i18n: { getUILanguage: () => "en-US" },
  };
  return { api, state, failRead: () => { failRead = true; }, failWrite: () => { failWrite = true; } };
}

test("QA-01: simultaneous writes across two clients preserve both settings 50/50", async () => {
  const { api, state } = makeStorage();
  let listener;
  api.runtime = {
    onMessage: { addListener: fn => { listener = fn; } },
    onConnect: { addListener() {} },
    sendMessage(msg) {
      return new Promise((resolve, reject) => {
        if (listener(msg, {}, resolve) !== true) reject(new Error("no reply"));
      });
    },
  };
  api.downloads = {};
  globalThis.chrome = api;
  try {
    await import("../background.js?qa-race");
    const clientA = await import("../lib/settings.js?clientA");
    const clientB = await import("../lib/settings.js?clientB");
    for (let i = 0; i < 50; i++) {
      await savePrefs({ theme: "light", lang: "en" });
      await Promise.all([clientA.savePrefs({ theme: "dark" }), clientB.savePrefs({ lang: "ru" })]);
      const p = await loadPrefs();
      assert.equal(p.theme, "dark");
      assert.equal(p.lang, "ru");
      assert.equal(state.sf_theme, p.theme);
      assert.equal(state.sf_lang, p.lang);
    }
    await Promise.all([clientA.savePrefs({ textures: true }), api.runtime.sendMessage({ action: "setDevMode", on: true })]);
    assert.equal(state.sf_prefs.textures, true);
    assert.equal(state.sf_prefs.devMode, true);
  } finally { delete globalThis.chrome; }
});

test("full concurrent settings matrix preserves all eight fields and mirrors", async () => {
  const { api, state } = makeStorage();
  const write = createPrefsWriter(api);
  const target = { theme: "dark", lang: "zh", textures: true, devMode: true, packMode: "glb", maxTextureEdge: 4096, saveAs: true, downloadFolder: "Models/Sub" };
  await Promise.all(Object.entries(target).map(([key,value]) => write({ [key]:value })));
  assert.deepEqual(state.sf_prefs, target);
  assert.equal(state.sf_download_textures, true);
  assert.equal(state.sf_dev_mode, true);
  assert.equal(state.sf_theme, "dark");
  assert.equal(state.sf_lang, "zh");
});
test("same-field updates retain the last queued value", async () => {
  const { api, state } = makeStorage();
  const write = createPrefsWriter(api);
  await Promise.all([write({ lang: "ru" }), write({ lang: "zh" }), write({ lang: "en" })]);
  assert.equal(state.sf_prefs.lang, "en");
});
test("legacy prefs are migrated without losing unchanged values", async () => {
  const { api, state } = makeStorage({ sf_lang: "ru", sf_theme: "dark", sf_dev_mode: true, sf_download_textures: true });
  const result = await createPrefsWriter(api)({ saveAs: true });
  assert.deepEqual(result, { ...DEFAULT_PREFS, lang: "ru", theme: "dark", devMode: true, textures: true, saveAs: true });
  assert.deepEqual(state.sf_prefs, result);
});
test("failed read never overwrites persisted prefs; later write succeeds", async () => {
  const { api, state, failRead } = makeStorage({ sf_prefs: { ...DEFAULT_PREFS, theme: "dark" } });
  const write = createPrefsWriter(api);
  failRead();
  const results = await Promise.allSettled([write({ theme: "light" }), write({ lang: "zh" })]);
  assert.equal(results[0].status, "rejected");
  assert.equal(results[1].status, "fulfilled");
  assert.equal(state.sf_prefs.theme, "dark");
  assert.equal(state.sf_prefs.lang, "zh");
});
test("failed storage write and invalid folder do not block queued updates", async () => {
  const { api, state, failWrite } = makeStorage({ sf_prefs: { ...DEFAULT_PREFS, theme: "dark" } });
  const write = createPrefsWriter(api);
  failWrite();
  const results = await Promise.allSettled([write({ theme: "light" }), write({ downloadFolder: "../escape" }), write({ saveAs: true })]);
  assert.deepEqual(results.map(r=>r.status),["rejected","rejected","fulfilled"]);
  assert.equal(state.sf_prefs.theme, "dark");
  assert.equal(state.sf_prefs.downloadFolder, "");
  assert.equal(state.sf_prefs.saveAs, true);
});
test("Apply sends only the edited job field and preserves remote changes", () => {
  const previous = { textures: false, devMode: false };
  const draft = { textures: true, devMode: false };
  const incoming = { textures: false, devMode: true };
  assert.deepEqual(jobPrefsPatch(draft, previous), { textures: true });
  const merged = reconcileJobDraft(draft, previous, incoming);
  assert.deepEqual(merged, { textures: true, devMode: true });
  assert.deepEqual(jobPrefsPatch(merged, incoming), { textures: true });
  assert.equal(isJobDirty(merged, incoming), true);
  assert.equal(isJobDirty(reconcileJobDraft(previous, previous, incoming), incoming), false);
  assert.deepEqual(jobPrefsPatch(merged, merged), {});
});

const id = "096d4f915819409f9739326118bd5aa7";
const id2 = "76c43725661d4e609e47a4dec95b72cf";
const link = "https://sketchfab.com/3d-models/cc0-bench-" + id;
test("QA-02: mixed queue retains original line order, invalid row and duplicate row", () => {
  const entries = parseBulkLinks(link + "\r\n\r\nhttps://example.com/model\r\n" + link + "\n" + id2);
  assert.deepEqual(entries.map(({status,lineNumber}) => [status,lineNumber]), [["valid",1],["invalid",3],["duplicate",4],["valid",5]]);
  assert.equal(entries[2].firstLine, 1);
  assert.equal(entries[3].uid, id2);
});
test("URL variants and raw uppercase UID are recognized and deduplicated", () => {
  const entries = parseBulkLinks([id.toUpperCase(), "www.sketchfab.com/models/"+id+"/embed?autostart=1",link+"?a=1#hash", "https://sketchfab.com/3d-models/"+id2+"/"].join("\n"));
  assert.deepEqual(entries.map(e=>e.status),["valid","duplicate","duplicate","valid"]);
  assert.equal(entries[0].uid,id);
});
test("unrelated URLs containing UIDs, malformed urls and credentials are rejected", () => {
  const invalid=["https://example.com/"+id,"https://sketchfab.com.example.com/models/"+id,"https://sketchfab.com@evil.example/models/"+id,"https://someone@sketchfab.com/models/"+id,"ftp://sketchfab.com/models/"+id,"https://sketchfab.com/search?q="+id,"https://sketchfab.com/3d-models/"+id+"/not-a-model","not a URL "+id,"garbage"];
  assert.ok(parseBulkLinks(invalid.join("\n")).every(e=>e.status==="invalid"));
  assert.equal(parseBulkLinks(invalid.join("\n")).length,invalid.length);
});
test("empty lines are ignored, all-invalid input retains each nonempty entry", () => {
  assert.deepEqual(parseBulkLinks(" \r\n\t\n"),[]);
  assert.deepEqual(parseBulkLinks("bad\n\nwrong").map(e=>[e.lineNumber,e.status]),[[1,"invalid"],[3,"invalid"]]);
});
test("invalid, duplicate, skipped and summary messages exist in all supported locales", () => {
  for (const lang of ["en","ru","zh"]) {
    for (const key of ["bulkInvalidLine","bulkDuplicateLine","bulkSkippedLine","bulkLine","bulkInputCounts"]) {
      const msg=t(lang,key,{ line: 42, invalid: 17, duplicates: 23, skipped: 19 });
      assert.notEqual(msg,key);
      assert.ok(msg.length>5);
      assert.ok(!msg.includes("{"));
      if (key==="bulkDuplicateLine"||key==="bulkLine") assert.ok(msg.includes("42"));
      if (key==="bulkInputCounts") for (const n of ["17","23","19"]) assert.ok(msg.includes(n));
    }
  }
});
