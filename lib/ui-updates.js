import { t } from "./i18n.js";
import { UPDATE_STORAGE_KEY, updateView, normalizeUpdateState } from "./updates.js";

/** Shared release banner / manual check on popup, panel, and bulk page. */
export function mountUpdateUI(root, getLang, api = chrome) {
  const banner = root.querySelector("[data-sf-update-banner]");
  const controls = root.querySelector("[data-sf-update-controls]");
  const current = controls?.querySelector("[data-sf-current-version]");
  const status = controls?.querySelector("[data-sf-update-status]");
  const button = controls?.querySelector("[data-sf-check-update]");
  const releaseLink = banner?.querySelector("a");
  const releaseText = banner?.querySelector("[data-sf-release-text]");
  const version = api.runtime.getManifest().version;
  let state = normalizeUpdateState(null);
  let checking = false;

  function render() {
    const lang = getLang();
    const view = updateView(state, version);
    if (banner && releaseLink && releaseText) {
      banner.hidden = !view.available;
      releaseText.textContent = view.available ? t(lang, "updateAvailable", { version: view.release.version }) : "";
      releaseLink.href = view.url;
      releaseLink.textContent = t(lang, "updateOpenRelease");
    }
    if (current) current.textContent = t(lang, "updateCurrent", { version });
    if (status) {
      let key = "updateUnknown";
      if (checking) key = "updateChecking";
      else if (view.error === "rate") key = "updateRate";
      else if (view.error === "notFound") key = "updateNotFound";
      else if (view.error) key = "updateError";
      else if (view.available) key = "updateAvailable";
      else if (view.checkedAt && view.release) key = "updateUpToDate";
      status.textContent = t(lang, key, { version: view.release?.version || "" });
      if (view.checkedAt) {
        try {
          status.title = t(lang, "updateLastCheck", {
            date: new Date(view.checkedAt).toLocaleString(lang === "zh" ? "zh-CN" : lang),
          });
        } catch (_) {}
      }
    }
    if (button) {
      button.textContent = t(lang, "updateCheck");
      button.disabled = checking;
    }
  }

  async function refresh(force = false) {
    if (checking) return;
    checking = true;
    render();
    try {
      const res = await api.runtime.sendMessage({ action: "checkUpdates", force });
      if (!res?.ok) throw new Error("Update checker unavailable");
      state = normalizeUpdateState(res.update);
    } catch (_) {
      state = normalizeUpdateState({ ...state, error: "network" });
    } finally {
      checking = false;
      render();
    }
  }
  const onStorage = (changes, area) => {
    if (area === "local" && changes[UPDATE_STORAGE_KEY]) {
      state = normalizeUpdateState(changes[UPDATE_STORAGE_KEY].newValue);
      render();
    }
  };
  api.storage.onChanged.addListener(onStorage);
  button?.addEventListener("click", () => { void refresh(true); });
  render();
  // Display cached results immediately, even while a background request is running.
  api.storage.local.get(UPDATE_STORAGE_KEY).then(stored => {
    const cached = normalizeUpdateState(stored[UPDATE_STORAGE_KEY]);
    if (cached.attemptedAt > state.attemptedAt) state = cached;
    render();
  }).catch(() => {});
  void refresh();
  return { render, refresh, destroy: () => api.storage.onChanged.removeListener(onStorage) };
}
