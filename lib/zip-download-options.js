/**
 * Keep the pipeline's model/UID filename and always supply a usable ZIP name.
 * This is a basename, not a path: the Downloads API rejects unsafe paths.
 */
import { requireDownloadFolder } from "./download-folder.js";

export function zipFilename(filename) {
  const stem = typeof filename === "string"
    ? filename.trim()
        .replace(/\.zip$/i, "")
        .replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, "_")
        .replace(/^[.\s]+|[.\s]+$/g, "")
    : "";
  return `${stem || "sketchfab-model"}.zip`;
}

/** All Chrome Downloads API save paths use the same options. */
export function zipDownloadOptions(url, filename, saveAs = false, downloadFolder = "") {
  const folder = requireDownloadFolder(downloadFolder);
  const basename = zipFilename(filename);
  return {
    url,
    filename: folder ? folder + "/" + basename : basename,
    // Do not force a Save As dialog for each model in a bulk job.
    saveAs: saveAs === true,
    conflictAction: "uniquify",
  };
}
