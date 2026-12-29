/**
 * Chromium may ignore DownloadOptions.filename for a blob URL. Register a
 * filename suggestion before starting the download, scoped to that exact URL.
 * Session storage survives MV3 service worker restarts without storing ZIP data.
 */
import { zipDownloadOptions, zipFilename } from "./zip-download-options.js";
import { requireDownloadFolder, matchesDownloadFolder } from "./download-folder.js";

const PREFIX = "sf_zip_pending:";
const pending = new Map();
const MAX_AGE = 24 * 60 * 60 * 1000;
const COMPLETION_TIMEOUT = 10 * 60 * 1000;

async function keyFor(url) {
  if (typeof url !== "string") return null;
  if (url.startsWith("blob:")) return PREFIX + url;
  if (url.startsWith("data:application/zip;base64,")) {
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(url));
    return PREFIX + Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
  }
  return null;
}

async function put(api, key, record) {
  pending.set(key, record);
  try { await api.storage?.session?.set({ [key]: record }); } catch (_) {}
}

async function get(api, key) {
  if (!key) return null;
  let record = pending.get(key);
  if (!record) {
    try { record = (await api.storage?.session?.get(key))?.[key]; } catch (_) {}
  }
  return record && Date.now() - record.createdAt < MAX_AGE ? record : null;
}

async function remove(api, key) {
  pending.delete(key);
  try { await api.storage?.session?.remove(key); } catch (_) {}
}

/** Install synchronously at service worker startup, not inside a download. */
export function installZipFilenameHandler(api = chrome, onSuggested = () => {}) {
  api.downloads.onDeterminingFilename?.addListener((item, suggest) => {
    if (item.byExtensionId && item.byExtensionId !== api.runtime.id) {
      suggest();
      return false;
    }
    const url = item.url || item.finalUrl;
    if (typeof url !== "string" ||
        !(url.startsWith("blob:") || url.startsWith("data:application/zip;base64,"))) {
      suggest();
      return false;
    }
    // Return true for the asynchronous suggestion. All branches call suggest once.
    keyFor(url).then(key => get(api, key)).then(
      record => {
        if (record) {
          suggest({ filename: record.filename, conflictAction: "uniquify" });
          onSuggested({
            downloadId: item.id,
            initialFilename: basename(item.filename),
            suggestedFilename: record.filename,
          });
        } else suggest();
      },
      () => suggest()
    );
    return true;
  });
}

function start(api, options) {
  return new Promise((resolve, reject) => {
    api.downloads.download(options, id => {
      const error = api.runtime.lastError;
      if (error || id == null) {
        reject(new Error(error?.message || "chrome.downloads.download returned no id"));
      } else {
        resolve(id);
      }
    });
  });
}

function basename(path) {
  return typeof path === "string" ? path.split(/[\\/]/).pop() || "" : "";
}

/** A completed download is authoritative, not the filename requested in the API. */
export function filenameMatches(requested, actual) {
  if (!actual) return false;
  if (requested === actual) return true;
  // Chromium uses " (N)", Firefox uses "(N)"; both preserve the model ID.
  const stem = requested.slice(0, -4);
  return actual.startsWith(stem) &&
    /^ ?\(\d+\)\.zip$/i.test(actual.slice(stem.length));
}

async function waitForCompletion(api, id, timeoutMs = COMPLETION_TIMEOUT) {
  const downloads = api.downloads;
  if (!downloads.search || !downloads.onChanged?.addListener) {
    throw new Error("Browser cannot confirm ZIP download completion");
  }
  return new Promise((resolve, reject) => {
    let done = false;
    let completeSeen = false;
    let timer;
    const finish = (fn, value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      downloads.onChanged.removeListener(listener);
      downloads.onErased?.removeListener?.(erased);
      fn(value);
    };
    const inspect = async () => {
      try {
        const [item] = await downloads.search({ id });
        if (done) return;
        if (!item) {
          if (completeSeen) finish(resolve, null);
          else finish(reject, new Error("ZIP download disappeared before completion"));
        }
        else if (item.state === "complete") finish(resolve, item);
        else if (item?.state === "interrupted") {
          finish(reject, new Error(item.error || "Download interrupted"));
        }
      } catch (_) {
        // A failed search is not proof of success. Wait for onChanged or the
        // bounded deadline; never start another download automatically.
        if (completeSeen) finish(resolve, null);
      }
    };
    const listener = delta => {
      if (delta.id !== id) return;
      if (delta.state?.current === "interrupted") {
        finish(reject, new Error(delta.error?.current || "Download interrupted"));
      } else if (delta.state?.current === "complete") {
        completeSeen = true;
        // The state change itself confirms completion, even if search fails.
        Promise.resolve().then(() => downloads.search({ id })).then(
          ([item]) => finish(resolve, item || null),
          () => finish(resolve, null)
        );
      }
    };
    const erased = erasedId => {
      if (erasedId !== id) return;
      if (completeSeen) finish(resolve, null);
      else finish(reject, new Error("ZIP download erased before completion"));
    };
    downloads.onChanged.addListener(listener);
    downloads.onErased?.addListener?.(erased);
    timer = setTimeout(() => {
      if (completeSeen) {
        finish(resolve, null);
        return;
      }
      // Only after the browser accepted the job, not while Save As is open.
      // Cancel a stuck download where supported; never start a replacement.
      finish(reject, new Error("Timed out waiting for ZIP download completion"));
      try { Promise.resolve(downloads.cancel?.(id)).catch(() => {}); } catch (_) {}
    }, timeoutMs);
    // Handles completion/interruption before download() returned its ID.
    inspect();
  });
}

export async function downloadNamedZip(url, filename, saveAs = false, api = chrome, onStarted = () => {}, downloadFolder = "", { timeoutMs = COMPLETION_TIMEOUT } = {}) {
  const folder = requireDownloadFolder(downloadFolder);
  const requestedFilename = zipFilename(filename);
  const options = zipDownloadOptions(url, filename, saveAs, folder);
  const key = await keyFor(url);
  if (!key) throw new Error("Expected ZIP blob or ZIP data URL");
  await put(api, key, { filename: options.filename, createdAt: Date.now() });
  try {
    const downloadId = await start(api, options);
    onStarted({ downloadId, filename: requestedFilename, requestedPath: options.filename, saveAs: options.saveAs });
    const item = await waitForCompletion(api, downloadId, timeoutMs);
    const actualFilename = basename(item?.filename);
    return {
      downloadId,
      requestedFilename,
      requestedFolder: folder,
      requestedPath: options.filename,
      folderMatches: matchesDownloadFolder(item?.filename, folder),
      actualFilename,
      filename: actualFilename || requestedFilename,
      nameVerified: !!actualFilename,
      nameMatches: filenameMatches(requestedFilename, actualFilename),
      saveAs: options.saveAs,
    };
  } finally {
    await remove(api, key);
  }
}
