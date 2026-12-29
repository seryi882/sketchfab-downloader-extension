/** Release metadata only. No downloading or running remote code. */
export const RELEASES_URL = "https://github.com/seryi882/sketchfab-downloader-extension/releases";
export const RELEASE_API = "https://api.github.com/repos/seryi882/sketchfab-downloader-extension/releases/latest";
export const UPDATE_STORAGE_KEY = "sf_update_state";
export const UPDATE_ALARM = "sf-check-release";
export const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const MANUAL_INTERVAL_MS = 30 * 1000;
const REQUEST_TIMEOUT_MS = 10 * 1000;

export function versionParts(version) {
  if (typeof version !== "string" || !/^v?\d{1,5}(?:\.\d{1,5}){0,3}$/i.test(version)) return null;
  const parts = version.replace(/^v/i, "").split(".").map(Number);
  if (parts.some(part => part > 65535)) return null;
  while (parts.length < 4) parts.push(0);
  return parts;
}

export function compareVersions(a, b) {
  const av = versionParts(a), bv = versionParts(b);
  if (!av || !bv) return null;
  for (let i = 0; i < 4; i++) if (av[i] !== bv[i]) return av[i] > bv[i] ? 1 : -1;
  return 0;
}

export function parseRelease(raw) {
  const tag = raw?.tag_name;
  if (raw?.draft !== false || raw?.prerelease !== false || !versionParts(tag)) return null;
  return { tag, version: tag.replace(/^v/i, "") };
}

function timestamp(value) {
  return Number.isFinite(value) && value >= 0 ? value : 0;
}

export function normalizeUpdateState(raw) {
  const tag = raw?.release?.tag;
  const release = versionParts(tag) ? { tag, version: tag.replace(/^v/i, "") } : null;
  return {
    release,
    checkedAt: timestamp(raw?.checkedAt),
    attemptedAt: timestamp(raw?.attemptedAt),
    retryAt: timestamp(raw?.retryAt),
    error: ["network", "rate", "invalid", "notFound"].includes(raw?.error) ? raw.error : "",
  };
}

export function updateView(raw, currentVersion) {
  const state = normalizeUpdateState(raw);
  const available = !!state.release && compareVersions(state.release.version, currentVersion) === 1;
  return {
    ...state,
    currentVersion,
    available,
    url: available ? RELEASES_URL + "/tag/" + encodeURIComponent(state.release.tag) : RELEASES_URL,
  };
}

function responseError(response) {
  const error = new Error("GitHub release request failed: " + response.status);
  error.kind = response.status === 403 || response.status === 429 ? "rate" :
    response.status === 404 ? "notFound" : "network";
  if (error.kind === "rate") {
    const now = Date.now();
    const retry = response.headers?.get("retry-after");
    const seconds = retry != null && retry.trim() !== "" ? Number(retry) : NaN;
    const retryHeader = Number.isFinite(seconds) ? now + seconds * 1000 : Date.parse(retry || "");
    const reset = Number(response.headers?.get("x-ratelimit-reset")) * 1000;
    error.retryAt = Math.min(now + 24 * 60 * 60 * 1000,
      Math.max(now + MANUAL_INTERVAL_MS, Number.isFinite(retryHeader) ? retryHeader : 0, reset || 0));
    if (!Number.isFinite(retryHeader) && !(reset > now)) error.retryAt = now + 60 * 60 * 1000;
  }
  return error;
}

async function fetchLatest(fetcher) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetcher(RELEASE_API, {
      method: "GET",
      headers: { Accept: "application/vnd.github+json" },
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
      signal: controller.signal,
    });
    if (!response.ok) throw responseError(response);
    let release;
    try { release = parseRelease(await response.json()); } catch (_) {}
    if (!release) {
      const error = new Error("Invalid release metadata");
      error.kind = "invalid";
      throw error;
    }
    return release;
  } finally {
    clearTimeout(timer);
  }
}

/** Worker-scoped checker; one in-flight request regardless of open tabs. */
export function createUpdateChecker(api, { fetcher = globalThis.fetch, now = Date.now } = {}) {
  const currentVersion = api.runtime.getManifest().version;
  let state = normalizeUpdateState(null);
  let loaded = false;
  let inFlight = null;

  async function read() {
    if (!loaded) {
      try {
        const stored = await api.storage.local.get(UPDATE_STORAGE_KEY);
        state = normalizeUpdateState(stored[UPDATE_STORAGE_KEY]);
      } catch (_) {}
      loaded = true;
    }
    return state;
  }

  async function paintBadge() {
    const view = updateView(await read(), currentVersion);
    // A badge is nonintrusive and remains until the newer version is installed.
    try {
      if (view.available) await api.action?.setBadgeBackgroundColor({ color: "#2563eb" });
      await api.action?.setBadgeText({ text: view.available ? "NEW" : "" });
    } catch (_) {}
    return view;
  }

  function check({ force = false } = {}) {
    if (inFlight) return inFlight;
    inFlight = (async () => {
      await read();
      const time = now();
      // Future timestamps from clock changes should not block checks forever.
      const elapsed = time - state.attemptedAt;
      const delay = force ? MANUAL_INTERVAL_MS : CHECK_INTERVAL_MS;
      if ((state.retryAt > time && state.retryAt - time <= 24 * 60 * 60 * 1000) ||
          (state.attemptedAt > 0 && elapsed >= 0 && elapsed < delay)) {
        return paintBadge();
      }
      const attemptedAt = time;
      try {
        const release = await fetchLatest(fetcher);
        state = normalizeUpdateState({ release, checkedAt: now(), attemptedAt });
      } catch (error) {
        // Keep any last confirmed release. Never claim "up to date" on failure.
        state = normalizeUpdateState({
          ...state, attemptedAt, error: error.kind || "network", retryAt: error.retryAt || 0,
        });
      }
      try { await api.storage.local.set({ [UPDATE_STORAGE_KEY]: state }); } catch (_) {}
      return paintBadge();
    })().finally(() => { inFlight = null; });
    return inFlight;
  }
  return { check };
}

/** Register MV3 listeners synchronously; recreate the alarm if Chrome lost it. */
export function installUpdateChecks(api = chrome, options = {}) {
  if (!api.runtime?.getManifest || !api.alarms?.onAlarm) return null;
  const checker = createUpdateChecker(api, options);
  async function ensureAlarm() {
    try {
      if (!await api.alarms.get(UPDATE_ALARM)) {
        await api.alarms.create(UPDATE_ALARM, { periodInMinutes: CHECK_INTERVAL_MS / 60000 });
      }
    } catch (_) {}
  }
  const run = () => { void checker.check().catch(() => {}); };
  const startup = () => { void ensureAlarm().then(run); };
  api.alarms.onAlarm.addListener(alarm => { if (alarm.name === UPDATE_ALARM) run(); });
  api.runtime.onStartup.addListener(startup);
  api.runtime.onInstalled.addListener(startup);
  startup();
  return checker;
}
