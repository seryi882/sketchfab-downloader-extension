import { test } from "node:test";
import assert from "node:assert/strict";
import { downloadModelInBackground } from "../lib/run-download.js";

test("pipeline port forwards both explicitly enabled and disabled Save As flags; cancellation remains a save failure", async t => {
  const original = globalThis.chrome;
  const calls = [];
  globalThis.chrome = {
    runtime: {
      id: "extension",
      connect() {
        let onMessage;
        return {
          onMessage: { addListener(fn) { onMessage = fn; } },
          onDisconnect: { addListener() {} },
          disconnect() {},
          postMessage(msg) {
            calls.push(msg);
            queueMicrotask(() => onMessage(msg.saveAs
              ? { type: "error", code: "ZIP_SAVE_FAILED", error: "USER_CANCELED" }
              : { type: "done", saved: true, zipName: "model.zip" }));
          },
        };
      },
    },
  };
  t.after(() => { if (original === undefined) delete globalThis.chrome; else globalThis.chrome = original; });
  const model = "https://sketchfab.com/models/example";
  assert.equal((await downloadModelInBackground(model, undefined, { saveAs: false, downloadFolder: "Sketchfab/Models" })).zipName, "model.zip");
  await assert.rejects(downloadModelInBackground(model, undefined, { saveAs: true, downloadFolder: "" }), { code: "ZIP_SAVE_FAILED" });
  assert.deepEqual(calls.map(msg => msg.saveAs), [false, true]);
  assert.deepEqual(calls.map(msg => msg.downloadFolder), ["Sketchfab/Models", ""]);
});
