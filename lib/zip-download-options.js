/**
 * Keep the pipeline's model/UID filename and always supply a usable ZIP name.
 * This is a basename, not a path: the Downloads API rejects unsafe paths.
 */
export function zipFilename(filename) {
  const stem = typeof filename === "string"
    ? filename.trim()
        .replace(/\.zip$/i, "")
        .replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, "_")
        .replace(/^[.\s]+|[.\s]+$/g, "")
    : "";
  return `${stem || "sketchfab-model"}.zip`;
}

/** All Chrome Downloads API save paths use the same non-interactive options. */
export function zipDownloadOptions(url, filename) {
  return {
    url,
    filename: zipFilename(filename),
    // Do not force a Save As dialog for each model in a bulk job.
    saveAs: false,
    conflictAction: "uniquify",
  };
}
