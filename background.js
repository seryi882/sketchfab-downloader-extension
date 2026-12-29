/**
 * Chromium service worker / Firefox event page:
 * - Chromium relays panel ↔ offscreen (heavy decrypt / descramble / ZIP)
 * - Firefox runs the same pipeline in its DOM-capable background page
 * - Keeps itself alive while a job runs
 * 4K texture packs OOM the SW; the offscreen page has a real heap.
 */
import {
  clearSessionLog,
  devLog,
  formatSessionLog,
  isDevMode,
  persistLastRunLog,
  readLastRunLog,
  setDevModeCache,
} from "./lib/devlog.js";
import { downloadNamedZip, installZipFilenameHandler } from "./lib/zip-download-manager.js";
import { createPrefsWriter, loadPrefs } from "./lib/settings.js";
import { installUpdateChecks } from "./lib/updates.js";

const updateChecker = installUpdateChecks(chrome);
const writePrefs = createPrefsWriter(chrome);

installZipFilenameHandler(chrome, data => devLog("info", "Filename suggested", data));

function post(port, msg) {
  try {
    port.postMessage(msg);
  } catch (e) {
    console.warn("[sf-dl] port.postMessage failed", e);
  }
}

let panelPort = null;
let keepTimer = null;
let activeJobs = 0;

function startKeepAlive() {
  activeJobs++;
  if (keepTimer !== null) return;
  keepTimer = setInterval(() => {
    try {
      chrome.runtime.getPlatformInfo(() => {});
    } catch (_) {}
  }, 15000);
}

function stopKeepAlive() {
  activeJobs = Math.max(0, activeJobs - 1);
  if (!activeJobs && keepTimer !== null) {
    clearInterval(keepTimer);
    keepTimer = null;
  }
}

function useOffscreenDocument() {
  return typeof chrome.offscreen?.createDocument === "function";
}

function isFirefox() {
  return chrome.runtime.getURL?.("").startsWith("moz-extension:") === true;
}

// Both browser paths use the same DownloadOptions, completion verification,
// filename handling and diagnostics (including the selected Save As/folder).
async function saveZipUrl(url, filename, saveAs, folder) {
  try {
    const result = await downloadNamedZip(url, filename, saveAs, chrome, data => {
      devLog("info", "Save started", data);
    }, folder);
    const level = result.nameVerified && (!result.nameMatches || result.folderMatches === false) && !result.saveAs ? "warn" : "info";
    devLog(level, result.nameVerified ? "Save completed" : "Save completed; filename not verified", result);
    return result;
  } catch (error) {
    devLog("error", "Save failed", { message: error?.message || String(error), filename, saveAs });
    throw error;
  }
}

async function ensureOffscreen() {
  if (chrome.runtime.getContexts) {
    const existing = await chrome.runtime.getContexts({
      contextTypes: ["OFFSCREEN_DOCUMENT"],
    });
    if (existing && existing.length) return;
  }
  try {
    await chrome.offscreen.createDocument({
      url: "offscreen/offscreen.html",
      reasons: ["BLOBS"],
      justification:
        "Decrypt model binaries and descramble textures (too large for the service worker)",
    });
  } catch (e) {
    const m = e && e.message ? e.message : String(e);
    if (/already exists|duplicate/i.test(m)) return;
    throw e;
  }
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "sf-pipeline") return;

  let running = false;
  panelPort = port;
  port.onDisconnect.addListener(() => {
    if (panelPort === port) panelPort = null;
  });

  port.onMessage.addListener(async (msg) => {
    if (!msg || msg.action !== "download") return;
    if (running) {
      post(port, { type: "error", error: "Already downloading in background" });
      return;
    }
    running = true;
    startKeepAlive();
    const url = msg.url;
    const captures = Array.isArray(msg.capturedTextures)
      ? msg.capturedTextures
      : [];
    const wantDev =
      msg.devMode === true || msg.devMode === false
        ? !!msg.devMode
        : await isDevMode();
    setDevModeCache(wantDev);
    clearSessionLog();

    const emitProgress = (text) => {
      post(port, { type: "progress", text: String(text || "") });
      if (wantDev) {
        devLog("info", String(text || ""));
        post(port, {
          type: "log",
          entry: { level: "info", msg: String(text || ""), t: Date.now() },
        });
      }
    };

    try {
      devLog("info", "Pipeline start", {
        url,
        devMode: wantDev,
        captures: captures.length,
      });
      emitProgress("Background: starting…");
      const useOffscreen = useOffscreenDocument();
      if (useOffscreen) {
        emitProgress("Opening offscreen worker (needed for 2K/4K texture packs)…");
        await ensureOffscreen();
      } else {
        if (typeof document === "undefined") {
          throw new Error("Browser requires a DOM-capable background page or an offscreen document");
        }
        emitProgress("Processing model in the background page…");
      }

      const prefs = await loadPrefs();
      const payload = {
        target: "offscreen",
        action: "download",
        url,
        capturedTextures: captures,
        devMode: wantDev,
        saveAs: typeof msg.saveAs === "boolean" ? msg.saveAs : prefs.saveAs,
        downloadFolder: typeof msg.downloadFolder === "string" ? msg.downloadFolder : prefs.downloadFolder,
      };
      if (msg.downloadTextures === true || msg.downloadTextures === false) {
        payload.downloadTextures = msg.downloadTextures === true;
      }
      if (msg.packMode === "glb" || msg.packMode === "full") {
        payload.packMode = msg.packMode;
      }
      if (
        msg.maxTextureEdge === 0 ||
        msg.maxTextureEdge === 2048 ||
        msg.maxTextureEdge === 4096
      ) {
        payload.maxTextureEdge = msg.maxTextureEdge;
      }
      // Import only in Firefox's DOM event page. Chromium's service worker
      // doesn't load the heavy conversion pipeline or use dynamic imports.
      let result;
      if (!useOffscreen) {
        const { runInEventPage } = await import("./lib/event-page-download.js");
        result = await runInEventPage(payload, emitProgress, saveZipUrl);
      }
      for (let attempt = 0; useOffscreen && attempt < 8; attempt++) {
        result = await new Promise((resolve) => {
          chrome.runtime.sendMessage(payload, (res) => {
            const err = chrome.runtime.lastError;
            if (err) {
              resolve({ ok: false, retry: true, error: err.message });
              return;
            }
            resolve(res || { ok: false, error: "Offscreen download failed" });
          });
        });
        if (result && result.ok) break;
        if (!result || !result.retry || attempt === 7) {
          const error = new Error((result && result.error) || "Offscreen download failed");
          error.code = result?.code;
          throw error;
        }
        await new Promise((r) => setTimeout(r, 200));
      }

      await persistLastRunLog();
      post(port, {
        type: "done",
        saved: true,
        downloadId: result.downloadId,
        zipBytes: result.zipBytes || 0,
        zipName: result.zipName,
        name: result.name,
        author: result.author,
        hasGlb: !!result.hasGlb,
        fileCount: result.fileCount || 0,
        logText: wantDev ? formatSessionLog() : "",
      });
    } catch (e) {
      const message = e && e.message ? e.message : String(e);
      const stack = e && e.stack ? e.stack : "";
      devLog("error", "Pipeline failed", { message, stack });
      await persistLastRunLog();
      post(port, {
        type: "error",
        error: message,
        code: e?.code,
        stack: wantDev ? stack : undefined,
        logText: wantDev ? formatSessionLog() : "",
      });
    } finally {
      running = false;
      stopKeepAlive();
    }
  });
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || !msg.action) {
    if (msg && msg.source === "sf-offscreen" && panelPort) {
      if (msg.type === "progress") {
        post(panelPort, { type: "progress", text: msg.text || "" });
        devLog("info", String(msg.text || ""));
        post(panelPort, {
          type: "log",
          entry: { level: "info", msg: String(msg.text || ""), t: Date.now() },
        });
      }
    }
    return false;
  }

  if (msg.action === "savePrefs" || msg.action === "setDevMode") {
    const patch = msg.action === "setDevMode" ? { devMode: msg.on === true } : msg.partial;
    // Keep the worker alive until the queued write has completed.
    startKeepAlive();
    writePrefs(patch).then(prefs => {
      if (activeJobs === 1) setDevModeCache(prefs.devMode);
      sendResponse({ ok: true, prefs, devMode: prefs.devMode });
    }, error => {
      sendResponse({ ok: false, error: error?.message || String(error) });
    }).finally(stopKeepAlive);
    return true;
  }

  if (msg.action === "checkUpdates") {
    if (!updateChecker) {
      sendResponse({ ok: false, error: "Update checker unavailable" });
      return false;
    }
    updateChecker.check({ force: msg.force === true }).then(
      update => sendResponse({ ok: true, update }),
      () => sendResponse({ ok: false, error: "Update check failed" })
    );
    return true;
  }

  if (msg.action === "openDownloadsSettings") {
    // Firefox rejects tabs.create() for its privileged about:preferences
    // page. Give localized manual instructions rather than a broken button.
    if (isFirefox()) {
      sendResponse({ ok: true, manual: true });
      return false;
    }
    chrome.tabs.create({ url: "chrome://settings/downloads" }).then(
      () => sendResponse({ ok: true }),
      () => sendResponse({ ok: false, error: "Cannot open browser download settings" })
    );
    return true;
  }

  if (msg.action === "openBulkPage") {
    const url = chrome.runtime.getURL("bulk/bulk.html");
    chrome.tabs.create({ url }).then(
      (tab) => sendResponse({ ok: true, tabId: tab.id }),
      (err) => sendResponse({ ok: false, error: String(err) })
    );
    return true;
  }

  // The offscreen document builds the ZIP blob but has no chrome.downloads,
  // so it hands the blob URL here for the actual save.
  if (msg.action === "saveZip") {
    startKeepAlive();
    (async () => {
      const folder = typeof msg.downloadFolder === "string" ? msg.downloadFolder : (await loadPrefs()).downloadFolder;
      return saveZipUrl(msg.url, msg.filename, msg.saveAs === true, folder);
    })().then(result => {
      sendResponse({ ok: true, ...result });
    }, error => {
      const message = error?.message || String(error);
      sendResponse({ ok: false, error: message, code: "ZIP_SAVE_FAILED" });
    }).finally(stopKeepAlive);
    return true;
  }

  if (msg.action === "getDevMode") {
    loadPrefs().then(prefs => sendResponse({ ok: true, devMode: prefs.devMode }));
    return true;
  }

  if (msg.action === "getLastLog") {
    readLastRunLog().then(last => sendResponse({ ok: true, ...last }));
    return true;
  }

  return false;
});
