import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeDownloadFolder, requireDownloadFolder, matchesDownloadFolder } from "../lib/download-folder.js";
import { zipDownloadOptions } from "../lib/zip-download-options.js";
import { createPrefsWriter, normalizePrefs, loadPrefs, savePrefs, jobFlagsFromPrefs } from "../lib/settings.js";
import { mountDownloadFolder, formatJobStatus } from "../lib/ui-settings.js";
import { t as translate } from "../lib/i18n.js";
import { readFile } from "node:fs/promises";

test("default is browser folder; supports named and nested relative folders on both path styles", () => {
  for (const [raw, expected] of [
    ["", ""], ["  ", ""], ["Sketchfab", "Sketchfab"],
    ["Sketchfab/Models/", "Sketchfab/Models"], ["Sketchfab\\Models", "Sketchfab/Models"],
    ["3D Models/Работы", "3D Models/Работы"], ["Objects/模型", "Objects/模型"],
    ["folder.with.dots", "folder.with.dots"],
  ]) assert.equal(normalizeDownloadFolder(raw), expected);
  assert.equal(requireDownloadFolder(), "");
});

test("rejects absolute drives, home paths, escaping paths, invalid names, empty segments", () => {
  for (const value of [null, 42, "/home/me", "C:\\Models", "D:/Models", "\\\\server\\share",
    "~/Models", "../Models", "Sketchfab/../other", ".", "Sketchfab/./Models",
    "foo//bar", "a:b", "a|b", "a?b", "a\u0000b", "foo./bar", "foo /bar",
    "CON", "LPT1.txt", "AUX/models", "a".repeat(256)]) {
    assert.equal(normalizeDownloadFolder(value), null, JSON.stringify(value));
    assert.throws(() => requireDownloadFolder(value), /Invalid download folder/);
  }
});

test("download options safely compose a relative path and preserve the model ZIP basename", () => {
  const plain = zipDownloadOptions("blob:x", "model-12345678.zip");
  assert.equal(plain.filename, "model-12345678.zip");
  const nested = zipDownloadOptions("blob:x", "folder/model-12345678.zip", true, "Sketchfab\\Models");
  assert.equal(nested.filename, "Sketchfab/Models/folder_model-12345678.zip");
  assert.equal(nested.saveAs, true);
  assert.equal(nested.conflictAction, "uniquify");
  assert.throws(() => zipDownloadOptions("blob:x", "model.zip", false, "../bad"), /Invalid download folder/);
});

test("folder verification works for Linux, Windows and changed Save As destination", () => {
  assert.equal(matchesDownloadFolder("/home/me/Downloads/Sketchfab/Models/model (1).zip", "Sketchfab/Models"), true);
  assert.equal(matchesDownloadFolder("C:\\Downloads\\SKETCHFAB\\Models\\model.zip", "Sketchfab/Models"), true);
  assert.equal(matchesDownloadFolder("/home/me/Downloads/other/model.zip", "Sketchfab/Models"), false);
  assert.equal(matchesDownloadFolder("/home/me/Downloads/NotSketchfab/Models/model.zip", "Sketchfab/Models"), false);
  assert.equal(matchesDownloadFolder("/home/me/Downloads/model.zip", ""), null);
  assert.equal(matchesDownloadFolder(undefined, "Sketchfab"), null);
});

test("old preferences migrate to the browser default; invalid stored folders never escape Downloads", () => {
  assert.equal(normalizePrefs({ saveAs: true }).downloadFolder, "");
  assert.equal(normalizePrefs({ downloadFolder: "/tmp" }).downloadFolder, "");
  assert.equal(jobFlagsFromPrefs({ downloadFolder: "Sketchfab\\Models" }).downloadFolder, "Sketchfab/Models");
});

test("folder preference persists, clearing restores default, invalid edits do not replace previous settings", async t => {
  const old = globalThis.chrome;
  const state = { sf_prefs: { saveAs: true, textures: true } };
  globalThis.chrome = { storage: { local: {
    get: async () => ({ ...state }), set: async values => Object.assign(state, values),
  } } };
  t.after(() => { if (old === undefined) delete globalThis.chrome; else globalThis.chrome = old; });
  const writer = createPrefsWriter(chrome);
  chrome.runtime = { sendMessage: async msg => ({ ok: true, prefs: await writer(msg.partial) }) };
  assert.equal((await loadPrefs()).downloadFolder, "");
  await savePrefs({ downloadFolder: "Sketchfab\\Models" });
  assert.equal((await loadPrefs()).downloadFolder, "Sketchfab/Models");
  await savePrefs({ theme: "dark" });
  assert.equal((await loadPrefs()).downloadFolder, "Sketchfab/Models");
  await assert.rejects(savePrefs({ downloadFolder: "../escape" }), /Invalid download folder/);
  assert.equal((await loadPrefs()).downloadFolder, "Sketchfab/Models");
  assert.equal((await loadPrefs()).saveAs, true);
  await savePrefs({ downloadFolder: "" });
  assert.equal((await loadPrefs()).downloadFolder, "");
  assert.equal((await loadPrefs()).textures, true);
});

test("settings status reflects only a configured folder and leaves default uncluttered", () => {
  assert.match(formatJobStatus({ downloadFolder: "Sketchfab/Models" }, translate, "ru"), /Папка: Sketchfab\/Models/);
  assert.doesNotMatch(formatJobStatus({}, translate, "ru"), /Папка:/);
});

test("folder control validates before save, syncs external changes, clears folder, and opens browser settings", async () => {
  const nodes = new Map();
  function node(selector) {
    const events = {};
    return { selector, disabled: true, value: "", attrs: {}, events,
      setAttribute(k,v) { this.attrs[k] = v; }, focus() { this.focused = true; },
      addEventListener(name,fn) { events[name] = fn; },
    };
  }
  const host = { querySelector(sel) {
    if (!nodes.has(sel)) nodes.set(sel,node(sel));
    return nodes.get(sel);
  } };
  const root = { querySelector() { return host; } };
  let folder = "Old", lang = "ru", writes = [];
  const sent = [];
  let manual = false;
  const widget = mountDownloadFolder(root,{
    t: translate, getLang: () => lang, getFolder: () => folder,
    onSave: async value => { writes.push(value); folder = value; return { downloadFolder: value }; },
    api: { runtime: { sendMessage: async msg => { sent.push(msg); return { ok: true, manual }; } } },
  });
  const input = nodes.get("[data-folder-input]"), save = nodes.get("[data-folder-save]");
  const feedback = nodes.get("[data-folder-feedback]");
  assert.equal(input.value, "Old");
  assert.equal(input.disabled, false);
  input.value = "../escape"; save.events.click();
  assert.equal(input.attrs["aria-invalid"], "true");
  assert.equal(writes.length, 0);
  input.value = "Sketchfab\\Models"; input.events.input();
  save.events.click(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(input.value, "Sketchfab/Models");
  assert.equal(feedback.textContent, "Папка сохранения задана.");
  folder = "Other"; widget.render();
  assert.equal(input.value, "Other");
  input.value = ""; save.events.click();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(writes, ["Sketchfab/Models", ""]);
  lang = "en"; widget.render();
  assert.equal(save.textContent, "Save folder");
  await nodes.get("[data-folder-browser]").events.click();
  assert.deepEqual(sent, [{ action: "openDownloadsSettings" }]);
  manual = true;
  await nodes.get("[data-folder-browser]").events.click();
  assert.match(feedback.textContent, /Firefox: open about:preferences#general/);
});

test("both settings UIs expose folder control and previous update-check controls; manifest stays at 1.2", async () => {
  const manifest = JSON.parse(await readFile(new URL("../manifest.json", import.meta.url), "utf8"));
  assert.equal(manifest.version, "1.2");
  for (const file of ["popup/popup.html", "content/panel.js"]) {
    const markup = await readFile(new URL("../" + file, import.meta.url), "utf8");
    assert.match(markup, /data-sf-download-folder/);
    assert.match(markup, /data-folder-input/);
    assert.match(markup, /data-sf-update-controls/);
  }
});
