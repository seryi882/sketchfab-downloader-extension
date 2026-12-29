import { test } from "node:test";
import assert from "node:assert/strict";
import { zipFilename, zipDownloadOptions } from "../lib/zip-download-options.js";
import { downloadNamedZip, installZipFilenameHandler, filenameMatches } from "../lib/zip-download-manager.js";
import { saveZip } from "../lib/save.js";
import { saveZipInServiceWorker } from "../lib/save-sw.js";

const bytes = new Uint8Array([0x50, 0x4b, 3, 4]);
const names = ["Crate-12345678.zip", "Robot-87654321-textures.zip"];
const fallback = "sketchfab-model.zip";

function checkOptions(options, name, saveAs = false) {
  assert.equal(options.filename, name);
  assert.equal(options.saveAs, saveAs);
  assert.equal(options.conflictAction, "uniquify");
}

function event() {
  const listeners = new Set();
  return {
    addListener: fn => listeners.add(fn),
    removeListener: fn => listeners.delete(fn),
    fire: (...args) => [...listeners].map(fn => fn(...args)),
    count: () => listeners.size,
  };
}

// Simulate the bug: download() ignores options.filename. Only the
// onDeterminingFilename suggestion will correct the target filename.
function mockChrome(t, { actual, terminal = "complete", beforeCallback = false, cancel = false } = {}) {
  const original = globalThis.chrome;
  const calls = [], items = new Map(), storage = new Map();
  const determining = event(), changed = event(), erased = event();
  const api = {
    runtime: { id: "extension", onConnect: event(), onMessage: event() },
    storage: {
      local: { get: async () => ({}), set: async () => {} },
      session: {
        get: async key => ({ [key]: storage.get(key) }),
        set: async values => { for (const [key, value] of Object.entries(values)) storage.set(key, value); },
        remove: async key => { storage.delete(key); },
      },
    },
    downloads: {
      onDeterminingFilename: determining,
      onChanged: changed,
      onErased: erased,
      search: async ({ id }) => items.has(id) ? [{ ...items.get(id) }] : [],
      download(options, callback) {
        calls.push(options);
        const id = calls.length;
        if (cancel) {
          api.runtime.lastError = { message: "User canceled" };
          callback(undefined);
          delete api.runtime.lastError;
          return;
        }
        const item = { id, url: options.url, byExtensionId: "extension", filename: "/tmp/.zip", state: "in_progress" };
        items.set(id, item);
        const suggest = suggestion => {
          item.filename = "/tmp/" + (actual || suggestion?.filename || ".zip");
          const finish = () => {
            item.state = terminal;
            if (terminal === "interrupted") item.error = "USER_CANCELED";
            changed.fire({ id, state: { current: terminal }, error: { current: item.error } });
          };
          if (beforeCallback) {
            finish();
            callback(id);
          } else {
            callback(id);
            queueMicrotask(finish);
          }
        };
        assert.deepEqual(determining.fire(item, suggest), [true]);
      },
    },
  };
  globalThis.chrome = api;
  t.after(() => {
    if (original === undefined) delete globalThis.chrome;
    else globalThis.chrome = original;
  });
  return { api, calls, items, storage, determining, changed, erased };
}

test("ZIP names retain the model UID and textures suffix; empty names fall back", () => {
  for (const name of names) assert.equal(zipFilename(name), name);
  for (const name of [undefined, null, "", "  ", ".zip", " .ZIP "]) assert.equal(zipFilename(name), fallback);
  assert.equal(zipFilename("Crate"), "Crate.zip");
  assert.equal(zipFilename("folder/Crate.zip"), "folder_Crate.zip");
  checkOptions(zipDownloadOptions("blob:file", names[0]), names[0]);
  checkOptions(zipDownloadOptions("blob:file", names[0], true), names[0], true);
  checkOptions(zipDownloadOptions("blob:file", names[0], "true"), names[0]);
});

test("offscreen request uses real background handler to repair ignored filenames, single and bulk", async t => {
  const { api, calls, storage, changed } = mockChrome(t);
  let listener;
  api.runtime.onMessage.addListener = fn => { listener = fn; };
  await import("../background.js");
  assert.equal(typeof listener, "function");
  for (const [i, filename] of [names[0], names[1], names[0], ".zip", undefined].entries()) {
    let keepChannel;
    const saveAs = i === 1;
    const res = await new Promise(resolve => {
      keepChannel = listener({ action: "saveZip", url: "blob:extension/" + i, filename, saveAs }, {}, resolve);
    });
    assert.equal(keepChannel, true);
    assert.equal(res.ok, true);
    assert.equal(res.downloadId, i + 1);
    const expected = zipFilename(filename);
    assert.equal(res.actualFilename, expected);
    assert.equal(res.nameMatches, true);
    checkOptions(calls[i], expected, saveAs);
  }
  // The complete relative path must survive both the Downloads API options
  // and the filename suggestion, while the reported ZIP name stays a basename.
  const folder = "Sketchfab/Models";
  for (const [i, name] of names.entries()) {
    const res = await new Promise(resolve => listener({
      action: "saveZip", url: "blob:folder/" + i, filename: name,
      saveAs: !!i, downloadFolder: folder,
    }, {}, resolve));
    assert.equal(res.ok, true);
    assert.equal(res.requestedPath, folder + "/" + name);
    assert.equal(res.actualFilename, name);
    assert.equal(res.nameMatches, true);
    assert.equal(res.folderMatches, true);
    checkOptions(calls.at(-1), folder + "/" + name, !!i);
  }
  const before = calls.length;
  const rejected = await new Promise(resolve => listener({
    action: "saveZip", url: "blob:unsafe", filename: names[0], downloadFolder: "../escape",
  }, {}, resolve));
  assert.equal(rejected.ok, false);
  assert.equal(rejected.code, "ZIP_SAVE_FAILED");
  assert.equal(calls.length, before);
  assert.equal(storage.size, 0);
  assert.equal(changed.count(), 0);
});

test("filename handler uses persistent session metadata after worker restart; ignores unrelated downloads", async t => {
  const { api, storage, determining } = mockChrome(t);
  installZipFilenameHandler(api);
  const url = "blob:chrome-extension://extension/pending";
  storage.set("sf_zip_pending:" + url, { filename: names[0], createdAt: Date.now() });
  const suggestFor = item => new Promise(resolve => determining.fire(item, resolve));
  assert.deepEqual(await suggestFor({ url, byExtensionId: "extension" }), {
    filename: names[0], conflictAction: "uniquify",
  });
  assert.equal(await suggestFor({ url, byExtensionId: "another-extension" }), undefined);
  assert.equal(await suggestFor({ url: "blob:unrelated", byExtensionId: "extension" }), undefined);
  assert.equal(await suggestFor({ url: "https://example.com/file.zip" }), undefined);
  storage.set("sf_zip_pending:" + url, { filename: names[0], createdAt: 0 });
  assert.equal(await suggestFor({ url }), undefined);
});

test("concurrent ZIPs are matched by unique blob URL, never by a global next-name queue", async t => {
  const { api, calls } = mockChrome(t);
  installZipFilenameHandler(api);
  const results = await Promise.all(names.map((name, i) => downloadNamedZip("blob:extension/" + i, name, !!i, api)));
  assert.deepEqual(results.map(r => r.actualFilename), names);
  calls.forEach((call, i) => checkOptions(call, names[i], !!i));
});

test("completion before the download ID callback is still verified", async t => {
  const { api } = mockChrome(t, { beforeCallback: true });
  installZipFilenameHandler(api);
  const res = await downloadNamedZip("blob:early", names[0], false, api);
  assert.equal(res.actualFilename, names[0]);
  assert.equal(res.nameVerified, true);
});

test("actual filename is reported if browser ignores both options and filename suggestion", async t => {
  const { api } = mockChrome(t, { actual: ".zip" });
  installZipFilenameHandler(api);
  const res = await downloadNamedZip("blob:ignored", names[0], false, api);
  assert.equal(res.requestedFilename, names[0]);
  assert.equal(res.filename, ".zip");
  assert.equal(res.nameVerified, true);
  assert.equal(res.nameMatches, false);
});

test("collision suffix is valid; a manually chosen Save As name is retained", async t => {
  assert.equal(filenameMatches(names[0], "Crate-12345678 (1).zip"), true);
  assert.equal(filenameMatches(names[0], "Crate-12345678-other.zip"), false);
  const { api } = mockChrome(t, { actual: "My custom name.zip" });
  installZipFilenameHandler(api);
  const res = await downloadNamedZip("blob:custom", names[0], true, api);
  assert.equal(res.filename, "My custom name.zip");
  assert.equal(res.saveAs, true);
});

test("cancelled Save As rejects and removes pending metadata without a second download", async t => {
  const { api, calls, storage } = mockChrome(t, { cancel: true });
  installZipFilenameHandler(api);
  await assert.rejects(downloadNamedZip("blob:cancel", names[0], true, api), /canceled/i);
  assert.equal(calls.length, 1);
  assert.equal(storage.size, 0);
});

test("interrupted download rejects and removes listeners and metadata", async t => {
  const { api, storage, changed, erased } = mockChrome(t, { terminal: "interrupted" });
  installZipFilenameHandler(api);
  await assert.rejects(downloadNamedZip("blob:interrupted", names[0], true, api), /USER_CANCELED/);
  assert.equal(storage.size, 0);
  assert.equal(changed.count(), 0);
  assert.equal(erased.count(), 0);
});

test("popup and bulk fallback route to same background service with Save As preference", async t => {
  const calls = [];
  const original = globalThis.chrome;
  globalThis.chrome = { runtime: { sendMessage: async msg => {
    calls.push(msg);
    return { ok: true, filename: msg.filename, nameVerified: true };
  } } };
  t.after(() => { if (original === undefined) delete globalThis.chrome; else globalThis.chrome = original; });
  for (const [i, name] of [...names, ".zip"].entries()) {
    const res = await saveZip(bytes, name, i === 1);
    assert.equal(res.filename, zipFilename(name));
    assert.equal(calls[i].action, "saveZip");
    checkOptions(calls[i], zipFilename(name), i === 1);
  }
  await saveZip(bytes, names[0], false, "Sketchfab/Models");
  assert.equal(calls.at(-1).filename, names[0]);
  assert.equal(calls.at(-1).downloadFolder, "Sketchfab/Models");
  globalThis.chrome.runtime.sendMessage = async msg => {
    calls.push(msg);
    return { ok: false, error: "User canceled" };
  };
  await assert.rejects(saveZip(bytes, names[0], true), { code: "ZIP_SAVE_FAILED" });
  assert.equal(calls.length, 5);
});

test("service worker data URL fallback also retains ZIP names and dialog preference", async t => {
  const { api, calls } = mockChrome(t);
  installZipFilenameHandler(api);
  assert.equal(await saveZipInServiceWorker(bytes, names[0]), 1);
  assert.equal(await saveZipInServiceWorker(bytes, names[1], true), 2);
  assert.equal(await saveZipInServiceWorker(bytes, ""), 3);
  assert.equal(await saveZipInServiceWorker(bytes, names[0], false, "Sketchfab/Models"), 4);
  checkOptions(calls[3], "Sketchfab/Models/" + names[0]);
  for (const [i, name] of [...names, fallback].entries()) {
    checkOptions(calls[i], name, i === 1);
    assert.match(calls[i].url, /^data:application\/zip;base64,/);
  }
});

test("standalone DOM fallback names the anchor and refuses an unsupported Save As request", async t => {
  const oldChrome = globalThis.chrome, oldDocument = globalThis.document;
  const clicks = [];
  globalThis.chrome = {};
  globalThis.document = {
    createElement: () => ({
      click() { clicks.push({ url: this.href, filename: this.download }); },
      remove() {},
    }),
    documentElement: { appendChild() {} },
  };
  t.mock.method(globalThis, "setTimeout", () => 0);
  t.after(() => {
    if (oldChrome === undefined) delete globalThis.chrome; else globalThis.chrome = oldChrome;
    if (oldDocument === undefined) delete globalThis.document; else globalThis.document = oldDocument;
    clicks.forEach(({ url }) => URL.revokeObjectURL(url));
  });
  await saveZip(bytes, names[0]);
  await saveZip(bytes, ".zip");
  await assert.rejects(saveZip(bytes, names[0], true), { code: "ZIP_SAVE_FAILED" });
  await assert.rejects(saveZip(bytes, names[0], false, "Sketchfab"), { code: "ZIP_SAVE_FAILED" });
  assert.deepEqual(clicks.map(({ filename }) => filename), [names[0], fallback]);
});
