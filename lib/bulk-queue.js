/**
 * Classify each non-empty source line. Only real Sketchfab model URLs or bare
 * 32-hex UIDs are accepted; a UID in an unrelated URL is not a model link.
 * Preserve original line numbers, including intervening blank lines.
 */
export function parseBulkLinks(text) {
  const seen = new Map();
  const entries = [];
  for (const [index, raw] of String(text || "").split(/\r\n|\n|\r/).entries()) {
    const input = raw.trim();
    if (!input) continue;
    const lineNumber = index + 1;
    let uid = /^[a-f0-9]{32}$/i.test(input) ? input.toLowerCase() : null;
    let url = uid ? "https://sketchfab.com/3d-models/" + uid : null;
    if (!uid) {
      try {
        const candidate = /^(?:www\.)?sketchfab\.com\//i.test(input) ? "https://" + input : input;
        const parsed = new URL(candidate);
        if (["http:", "https:"].includes(parsed.protocol) &&
            ["sketchfab.com", "www.sketchfab.com"].includes(parsed.hostname.toLowerCase()) &&
            !parsed.username && !parsed.password && !parsed.port) {
          const match = parsed.pathname.match(/^\/3d-models\/(?:[^/]+-)?([a-f0-9]{32})\/?$/i)
            || parsed.pathname.match(/^\/models\/([a-f0-9]{32})(?:\/embed)?\/?$/i);
          if (match) {
            uid = match[1].toLowerCase();
            url = parsed.href;
          }
        }
      } catch (_) {}
    }
    const base = { input, lineNumber };
    if (!uid) {
      entries.push({ ...base, status: "invalid" });
    } else if (seen.has(uid)) {
      entries.push({ ...base, uid, status: "duplicate", firstLine: seen.get(uid) });
    } else {
      seen.set(uid, lineNumber);
      entries.push({ ...base, uid, url, status: "valid" });
    }
  }
  return entries;
}
