/**
 * Chrome Downloads API accepts only a relative path beneath the browser's
 * Downloads directory. Use portable components so the same settings work on
 * Linux, Windows and macOS. Empty string means the browser's default folder.
 */
export function normalizeDownloadFolder(value) {
  if (typeof value !== "string") return null;
  const raw = value.trim();
  if (!raw) return "";
  if (/^[\\/~]/.test(raw) || /[<>:"|?*\u0000-\u001f\u007f]/.test(raw)) return null;
  const path = raw.replace(/\\/g, "/").replace(/\/+$/, "");
  const components = path.split("/");
  if (path.length > 512 || components.some(part =>
    !part || part === "." || part === ".." ||
    part !== part.trim() || /[. ]$/.test(part) ||
    /^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(part) ||
    new TextEncoder().encode(part).length > 255
  )) return null;
  return components.join("/");
}

export function requireDownloadFolder(value = "") {
  const folder = normalizeDownloadFolder(value);
  if (folder === null) throw new Error("Invalid download folder: use a relative subfolder of Downloads");
  return folder;
}

/** Check the final path suffix without revealing the user's absolute path. */
export function matchesDownloadFolder(path, requestedFolder) {
  if (!requestedFolder || typeof path !== "string" || !path) return null;
  const windows = /^(?:[a-z]:[\\/]|[\\/]{2})/i.test(path) || path.includes("\\");
  const components = path.replace(/\\/g, "/").split("/");
  components.pop(); // basename (possibly uniquified by Chromium)
  const requested = requestedFolder.split("/");
  const actual = components.slice(-requested.length);
  return actual.length === requested.length && actual.every((part, i) =>
    windows ? part.toLowerCase() === requested[i].toLowerCase() : part === requested[i]
  );
}
