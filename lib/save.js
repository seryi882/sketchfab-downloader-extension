/**
 * Legacy ZIP payload fallback for extension pages/content scripts.
 * Prefer the same background save path used by offscreen downloads, so the
 * filename listener and Save As preference also apply to fallback saves.
 */
import { zipDownloadOptions, zipFilename } from "./zip-download-options.js";
import { requireDownloadFolder } from "./download-folder.js";

export async function saveZip(zipBytes, filename, saveAs = false, downloadFolder = "") {
  const folder = requireDownloadFolder(downloadFolder);
  const bytes =
    zipBytes instanceof Uint8Array
      ? zipBytes
      : zipBytes instanceof ArrayBuffer
        ? new Uint8Array(zipBytes)
        : new Uint8Array(zipBytes || []);
  const blob = new Blob([bytes], { type: "application/zip" });
  const url = URL.createObjectURL(blob);
  const options = zipDownloadOptions(url, filename, saveAs);

  if (typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
    try {
      const result = await chrome.runtime.sendMessage({ action: "saveZip", ...options, filename: zipFilename(filename), downloadFolder: folder });
      if (!result?.ok) throw new Error(result?.error || "Could not save ZIP");
      if (result.nameVerified) URL.revokeObjectURL(url);
      else setTimeout(() => URL.revokeObjectURL(url), 120_000);
      return result;
    } catch (error) {
      // A rejected or cancelled Save As must never silently start another save.
      URL.revokeObjectURL(url);
      error.code = "ZIP_SAVE_FAILED";
      throw error;
    }
  }

  // Only a standalone DOM caller with no extension API can use an anchor.
  if (options.saveAs || folder) {
    URL.revokeObjectURL(url);
    const error = new Error("Save As or a custom download folder requires the extension download service");
    error.code = "ZIP_SAVE_FAILED";
    throw error;
  }
  const a = document.createElement("a");
  a.href = url;
  a.download = options.filename;
  a.rel = "noopener";
  document.documentElement.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 120_000);
  return { filename: options.filename, nameVerified: false };
}
