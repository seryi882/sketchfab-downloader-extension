/**
 * Firefox has a DOM-capable MV3 event page, but no chrome.offscreen.
 * The converter is identical to Chromium's offscreen pipeline.
 */
import { downloadModel } from "./pipeline.js";

export async function runInEventPage(payload, onProgress, saveZipUrl, pipeline = downloadModel) {
  const { url, target, action, saveAs, downloadFolder, ...options } = payload;
  const result = await pipeline(url, onProgress, options);
  const zip = result.zip instanceof Uint8Array
    ? result.zip
    : new Uint8Array(result.zip || []);
  if (!zip.length) throw new Error("Pipeline returned empty ZIP");
  onProgress(`Saving ${result.zipName} (${zip.length} bytes)…`);
  const blobUrl = URL.createObjectURL(new Blob([zip], { type: "application/zip" }));
  try {
    // The blob must remain readable until the browser confirms completion.
    const saved = await saveZipUrl(blobUrl, result.zipName, saveAs === true, downloadFolder);
    return {
      ok: true,
      saved: true,
      zipName: saved.filename || result.zipName,
      zipBytes: zip.length,
      downloadId: saved.downloadId,
      name: result.name,
      author: result.author,
      hasGlb: !!result.hasGlb,
      fileCount: result.fileCount || 0,
    };
  } catch (error) {
    const failure = error instanceof Error ? error : new Error(String(error));
    failure.code = "ZIP_SAVE_FAILED";
    throw failure;
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}
