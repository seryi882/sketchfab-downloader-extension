import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { downloadNamedZip, filenameMatches, installZipFilenameHandler } from "../lib/zip-download-manager.js";
import { runInEventPage } from "../lib/event-page-download.js";
import { fetchBytes } from "../lib/sf-api.js";

const name = "Model-12345678.zip";

function event() {
  const listeners = new Set();
  return {
    addListener: fn => listeners.add(fn),
    removeListener: fn => listeners.delete(fn),
    fire: (...args) => [...listeners].map(fn => fn(...args)),
    count: () => listeners.size,
  };
}

function gecko({ actual, state = "complete", missing = false, cancel = false,
  erase = false, searchFails = false, initiallyComplete = false } = {}) {
  const calls = [], cancelled = [], storage = new Map(), changed = event(), erased = event();
  const api = {
    runtime: { id: "extension" },
    storage: { session: {
      set: async values => Object.entries(values).forEach(([k, v]) => storage.set(k, v)),
      remove: async k => storage.delete(k),
    } },
    downloads: {
      // Firefox has no onDeterminingFilename. Native filename is authoritative.
      onChanged: changed, onErased: erased,
      search: async () => {
        if (searchFails) throw new Error("Cannot read history");
        return missing ? [] : [item];
      },
      cancel: async id => { cancelled.push(id); },
      download(options, callback) {
        calls.push(options);
        if (cancel) {
          api.runtime.lastError = { message: "User canceled" };
          callback(undefined);
          delete api.runtime.lastError;
          return;
        }
        item = {
          id: 1, filename: "/downloads/" + (actual || options.filename),
          state: initiallyComplete ? "complete" : "in_progress",
        };
        callback(1);
        if (!missing && !initiallyComplete && (erase || state !== "in_progress")) {
          setImmediate(() => {
            if (erase) return erased.fire(1);
            item.state = state;
            if (state === "interrupted") item.error = "USER_CANCELED";
            changed.fire({ id: 1, state: { current: state }, error: { current: item.error } });
          });
        }
      },
    },
  };
  let item;
  return { api, calls, cancelled, storage, changed, erased };
}

test("manifest uses both background types, preserves v1.2 and registers Firefox 128+", async () => {
  const manifest = JSON.parse(await readFile(new URL("../manifest.json", import.meta.url), "utf8"));
  assert.equal(manifest.version, "1.2");
  assert.equal(manifest.minimum_chrome_version, "121");
  assert.deepEqual(manifest.background, {
    service_worker: "background.js", scripts: ["background.js"], type: "module",
  });
  assert.equal(manifest.browser_specific_settings.gecko.strict_min_version, "128.0");
  assert.equal(manifest.browser_specific_settings.gecko.id, "sketchfab-downloader@seryi882");
  assert.ok(manifest.permissions.includes("alarms"));
  assert.ok(manifest.host_permissions.includes("https://api.github.com/*"));
});

test("Firefox native ZIP save, nested folder, no filename listener and Save As preference", async () => {
  for (const saveAs of [false, true]) {
    const { api, calls, storage, changed } = gecko();
    assert.doesNotThrow(() => installZipFilenameHandler(api));
    const result = await downloadNamedZip("blob:gecko/normal", name, saveAs, api, undefined, "3D/Модели");
    assert.deepEqual(calls[0], {
      url: "blob:gecko/normal", filename: "3D/Модели/" + name, saveAs, conflictAction: "uniquify",
    });
    assert.equal(result.filename, name);
    assert.equal(result.nameVerified, true);
    assert.equal(result.nameMatches, true);
    assert.equal(result.folderMatches, true);
    assert.equal(storage.size, 0);
    assert.equal(changed.count(), 0);
  }
});

test("Firefox collision suffix without a space passes filename verification", async () => {
  const { api } = gecko({ actual: "Sketchfab/Model-12345678(1).zip" });
  const result = await downloadNamedZip("blob:gecko/collision", name, false, api, undefined, "Sketchfab");
  assert.equal(result.filename, "Model-12345678(1).zip");
  assert.equal(result.nameMatches, true);
  assert.equal(result.folderMatches, true);
  for (const suffix of [" (1).zip", "(2).zip", "(12).ZIP"]) {
    assert.equal(filenameMatches(name, "Model-12345678" + suffix), true);
  }
  for (const suffix of ["-1.zip", "(x).zip", "(2).zip.exe", "  (3).zip"]) {
    assert.equal(filenameMatches(name, "Model-12345678" + suffix), false);
  }
});

test("Firefox custom filename and folder selected in Save As are returned", async () => {
  const { api } = gecko({ actual: "Other/Renamed.zip" });
  const result = await downloadNamedZip("blob:gecko/rename", name, true, api, undefined, "Models");
  assert.equal(result.filename, "Renamed.zip");
  assert.equal(result.nameVerified, true);
  assert.equal(result.nameMatches, false);
  assert.equal(result.folderMatches, false);
  assert.equal(result.saveAs, true);
});

test("missing or erased download history never reports unconfirmed success", async () => {
  for (const options of [{ missing: true }, { erase: true }]) {
    const { api, calls, storage, changed, erased } = gecko(options);
    await assert.rejects(downloadNamedZip("blob:gecko/missing", name, false, api),
      /before completion/);
    assert.equal(calls.length, 1);
    assert.equal(storage.size, 0);
    assert.equal(changed.count(), 0);
    assert.equal(erased.count(), 0);
  }
});

test("interrupted or cancelled Firefox save never starts a replacement", async () => {
  for (const options of [{ cancel: true }, { state: "interrupted" }]) {
    const { api, calls, storage, changed } = gecko(options);
    await assert.rejects(downloadNamedZip("blob:gecko/cancel", name, true, api), /canceled/i);
    assert.equal(calls.length, 1);
    assert.equal(storage.size, 0);
    assert.equal(changed.count(), 0);
  }
});

test("stuck Firefox download times out, requests cancellation and cleans listeners", async () => {
  const { api, calls, cancelled, storage, changed, erased } = gecko({ state: "in_progress" });
  await assert.rejects(downloadNamedZip("blob:gecko/timeout", name, false, api, undefined, "", { timeoutMs: 20 }),
    /Timed out/);
  assert.deepEqual(cancelled, [1]);
  assert.equal(calls.length, 1);
  assert.equal(storage.size, 0);
  assert.equal(changed.count(), 0);
  assert.equal(erased.count(), 0);
});

test("a completion event is sufficient even when history lookup fails", async () => {
  const { api, calls } = gecko({ searchFails: true });
  const result = await downloadNamedZip("blob:gecko/history-error", name, false, api, undefined, "", { timeoutMs: 500 });
  assert.equal(result.nameVerified, false);
  assert.equal(result.downloadId, 1);
  assert.equal(calls.length, 1);
});

test("Firefox completion before callback is still recognized", async () => {
  const { api } = gecko({ initiallyComplete: true });
  const result = await downloadNamedZip("blob:gecko/early", name, false, api);
  assert.equal(result.nameVerified, true);
  assert.equal(result.filename, name);
});

test("event-page pipeline forwards job flags, keeps blob readable during save, returns actual filename", async () => {
  const bytes = new Uint8Array([80, 75, 3, 4]);
  const payload = {
    url: "https://sketchfab.com/models/example", target: "offscreen", action: "download",
    capturedTextures: [{ uid: "texture" }], devMode: true, downloadTextures: true,
    packMode: "full", maxTextureEdge: 4096, saveAs: true, downloadFolder: "Sketchfab/Models",
  };
  let blobUrl, seen;
  const progress = [];
  const result = await runInEventPage(payload, text => progress.push(text),
    async (url, filename, saveAs, folder) => {
      blobUrl = url;
      assert.deepEqual([filename, saveAs, folder], [name, true, "Sketchfab/Models"]);
      assert.deepEqual(new Uint8Array(await (await fetch(url)).arrayBuffer()), bytes);
      return { filename: "Renamed.zip", downloadId: 7 };
    },
    async (url, onProgress, opts) => {
      seen = { url, opts };
      onProgress("Converting");
      return { zip: bytes, zipName: name, name: "Model", author: "Author", hasGlb: true, fileCount: 4 };
    });
  assert.deepEqual(seen, {
    url: payload.url, opts: {
      capturedTextures: payload.capturedTextures, devMode: true, downloadTextures: true,
      packMode: "full", maxTextureEdge: 4096,
    },
  });
  assert.deepEqual(result, {
    ok: true, saved: true, zipName: "Renamed.zip", zipBytes: 4, downloadId: 7,
    name: "Model", author: "Author", hasGlb: true, fileCount: 4,
  });
  assert.match(progress.at(-1), /Saving Model-12345678.zip/);
  await assert.rejects(fetch(blobUrl));
});

test("event-page pipeline rejects empty ZIP and revoked blob on Save As cancellation", async () => {
  let saved = 0, blobUrl;
  await assert.rejects(runInEventPage({ url: "x" }, () => {}, () => { saved++; },
    async () => ({ zip: new Uint8Array(0) })), /empty ZIP/);
  assert.equal(saved, 0);
  await assert.rejects(runInEventPage({ url: "x", saveAs: true }, () => {}, async (url) => {
    blobUrl = url; saved++; throw new Error("Cancelled");
  }, async () => ({ zip: new Uint8Array([1]), zipName: name })), { code: "ZIP_SAVE_FAILED" });
  assert.equal(saved, 1);
  await assert.rejects(fetch(blobUrl));
});

test("Chromium opens download settings; Firefox returns manual instructions", async t => {
  const old = globalThis.chrome;
  t.after(() => { if (old === undefined) delete globalThis.chrome; else globalThis.chrome = old; });
  for (const [scheme, expected] of [["moz-extension:", []], ["chrome-extension:", ["chrome://settings/downloads"]]]) {
    const onMessage = event(), tabs = [];
    globalThis.chrome = {
      runtime: { onMessage, onConnect: event(), getURL: path => scheme + "//id/" + path },
      downloads: {},
      tabs: { create: async opts => { tabs.push(opts.url); return { id: 1 }; } },
    };
    await import("../background.js?" + scheme);
    const response = await new Promise(resolve => onMessage.fire({ action: "openDownloadsSettings" }, {}, resolve));
    assert.equal(response.ok, true);
    assert.equal(response.manual === true, scheme === "moz-extension:");
    assert.deepEqual(tabs, expected);
  }
});

test("Chromium still uses the offscreen document and forwards all 1.2 job options", async t => {
  const old = globalThis.chrome;
  const onConnect = event(), onMessage = event(), created = [], sent = [], posted = [];
  globalThis.chrome = {
    runtime: {
      onConnect, onMessage, getContexts: async () => [],
      getPlatformInfo: cb => cb({}),
      sendMessage(payload, cb) {
        sent.push(payload);
        cb({ ok: true, downloadId: 12, zipName: "Actual.zip", zipBytes: 10, hasGlb: true });
      },
    },
    offscreen: { createDocument: async opts => { created.push(opts); } },
    downloads: {},
    storage: { local: { get: async () => ({ sf_prefs: { saveAs: true, downloadFolder: "Models" } }), set: async () => {} } },
  };
  t.after(() => { if (old === undefined) delete globalThis.chrome; else globalThis.chrome = old; });
  await import("../background.js?chromium-pipeline");
  const port = { name: "sf-pipeline", onMessage: event(), onDisconnect: event(), postMessage: msg => posted.push(msg) };
  onConnect.fire(port);
  await Promise.all(port.onMessage.fire({
    action: "download", url: "model", capturedTextures: [], devMode: false,
    packMode: "full", downloadTextures: true, maxTextureEdge: 2048,
  }));
  assert.equal(created[0].url, "offscreen/offscreen.html");
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0], {
    target: "offscreen", action: "download", url: "model", capturedTextures: [], devMode: false,
    packMode: "full", downloadTextures: true, maxTextureEdge: 2048, saveAs: true, downloadFolder: "Models",
  });
  assert.equal(posted.at(-1).type, "done");
  assert.equal(posted.at(-1).zipName, "Actual.zip");
});

test("API requests no longer force a Chrome user-agent in Firefox", async t => {
  const old = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, options) => {
    seen.push(new Headers(options.headers));
    return new Response(new Uint8Array([1, 2, 3]));
  };
  t.after(() => { globalThis.fetch = old; });
  assert.deepEqual(await fetchBytes("https://media.sketchfab.com/example"), new Uint8Array([1, 2, 3]));
  assert.equal(seen[0].has("User-Agent"), false);
  assert.equal(seen[0].get("Referer"), "https://sketchfab.com/");
});
