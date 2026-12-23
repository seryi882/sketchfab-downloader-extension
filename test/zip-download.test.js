import { test } from "node:test";
import assert from "node:assert/strict";
import { zipFilename, zipDownloadOptions } from "../lib/zip-download-options.js";
import { saveZip } from "../lib/save.js";
import { saveZipInServiceWorker } from "../lib/save-sw.js";

const bytes = new Uint8Array([0x50, 0x4b, 3, 4]);
const names = ["Crate-12345678.zip", "Robot-87654321-textures.zip"];
const fallback = "sketchfab-model.zip";

function checkOptions(options, name) {
  assert.equal(options.filename, name);
  assert.equal(options.saveAs, false);
  assert.equal(options.conflictAction, "uniquify");
}

function mockChrome(t, options, extraRuntime = {}) {
  const original = globalThis.chrome;
  globalThis.chrome = {
    runtime: { ...extraRuntime },
    downloads: {
      download(request, callback) {
        options.push(request);
        callback(options.length);
      },
    },
  };
  t.after(() => {
    if (original === undefined) delete globalThis.chrome;
    else globalThis.chrome = original;
  });
}

test("ZIP names retain the model UID and textures suffix; empty names fall back", () => {
  for (const name of names) assert.equal(zipFilename(name), name);
  for (const name of [undefined, null, "", "  ", ".zip", " .ZIP "]) {
    assert.equal(zipFilename(name), fallback);
  }
  assert.equal(zipFilename("Crate"), "Crate.zip");
  assert.equal(zipFilename("folder/Crate.zip"), "folder_Crate.zip");
  checkOptions(zipDownloadOptions("blob:file", names[0]), names[0]);
});

test("offscreen save request uses the actual background message handler for single and bulk saves", async (t) => {
  const calls = [];
  let listener;
  mockChrome(t, calls, {
    onConnect: { addListener() {} },
    onMessage: { addListener(fn) { listener = fn; } },
  });
  await import("../background.js");
  assert.equal(typeof listener, "function");
  for (const filename of [names[0], names[1], names[0], ".zip", undefined]) {
    let keepChannel;
    const res = await new Promise((resolve) => {
      keepChannel = listener({ action: "saveZip", url: "blob:extension/zip", filename }, {}, resolve);
    });
    assert.equal(keepChannel, true);
    assert.equal(res.ok, true);
    assert.equal(res.downloadId, calls.length);
  }
  for (const [i, name] of [names[0], names[1], names[0], fallback, fallback].entries()) {
    checkOptions(calls[i], name);
    assert.equal(calls[i].url, "blob:extension/zip");
  }
});

test("popup and bulk fallback use named non-interactive downloads", async (t) => {
  const calls = [];
  mockChrome(t, calls);
  t.mock.method(globalThis, "setTimeout", () => 0);
  t.after(() => calls.forEach((options) => URL.revokeObjectURL(options.url)));
  await saveZip(bytes, names[0]);
  await saveZip(bytes, names[1]);
  await saveZip(bytes, ".zip");
  for (const [i, name] of [...names, fallback].entries()) {
    checkOptions(calls[i], name);
    assert.match(calls[i].url, /^blob:/);
  }
});

test("service worker data URL fallback also retains ZIP names without Save As", async (t) => {
  const calls = [];
  mockChrome(t, calls);
  assert.equal(await saveZipInServiceWorker(bytes, names[0]), 1);
  assert.equal(await saveZipInServiceWorker(bytes, names[1]), 2);
  assert.equal(await saveZipInServiceWorker(bytes, ""), 3);
  for (const [i, name] of [...names, fallback].entries()) {
    checkOptions(calls[i], name);
    assert.match(calls[i].url, /^data:application\/zip;base64,/);
  }
});

test("content script without chrome.downloads still names the anchor download", async (t) => {
  const oldChrome = globalThis.chrome;
  const oldDocument = globalThis.document;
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
    if (oldChrome === undefined) delete globalThis.chrome;
    else globalThis.chrome = oldChrome;
    if (oldDocument === undefined) delete globalThis.document;
    else globalThis.document = oldDocument;
    clicks.forEach(({ url }) => URL.revokeObjectURL(url));
  });
  await saveZip(bytes, names[0]);
  await saveZip(bytes, ".zip");
  assert.deepEqual(clicks.map(({filename}) => filename), [names[0], fallback]);
});
