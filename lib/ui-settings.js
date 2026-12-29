/**
 * Shared settings widgets for popup + page panel.
 * Job dirty = textures / devMode only (theme & lang apply immediately).
 */

import { normalizeDownloadFolder } from "./download-folder.js";

// Save only intentionally changed job fields; do not overwrite a concurrent edit.
export function jobPrefsPatch(pending, applied) {
  const patch = {};
  for (const key of ["textures", "devMode"]) {
    if (!!pending[key] !== !!applied[key]) patch[key] = !!pending[key];
  }
  return patch;
}

export function reconcileJobDraft(pending, previous, next) {
  return {
    textures: !!next.textures,
    devMode: !!next.devMode,
    ...jobPrefsPatch(pending, previous),
  };
}

export function isJobDirty(pending, applied) {
  return Object.keys(jobPrefsPatch(pending, applied)).length > 0;
}

export function paintSettingsFlash(el, { dirty, appliedOk, t, lang }) {
  if (!el) return;
  const keep = el.classList.contains("settings-flash") ? "settings-flash " : "";
  if (dirty) {
    el.hidden = false;
    el.className = keep + "show dirty";
    el.textContent = t(lang, "settingsDirty");
    return;
  }
  if (appliedOk) {
    el.hidden = false;
    el.className = keep + "show ok";
    el.textContent = t(lang, "settingsSaved");
    return;
  }
  el.hidden = true;
  el.className = keep.trim();
  el.textContent = "";
}

export function formatJobStatus(prefs, t, lang) {
  const p = prefs || {};
  const pack = p.packMode === "glb" ? t(lang, "packGlb") : t(lang, "packFull");
  const size =
    p.maxTextureEdge === 2048
      ? t(lang, "texSize2k")
      : p.maxTextureEdge === 4096
        ? t(lang, "texSize4k")
        : t(lang, "texSizeOrig");
  const status = t(lang, "jobStatus", {
    tex: p.textures ? t(lang, "jobOn") : t(lang, "jobOff"),
    dev: p.devMode ? t(lang, "jobOn") : t(lang, "jobOff"),
    pack,
    size,
    saveAs: p.saveAs ? t(lang, "jobOn") : t(lang, "jobOff"),
  });
  const folder = normalizeDownloadFolder(p.downloadFolder);
  return folder ? status + " · " + t(lang, "jobFolder", { folder }) : status;
}

/**
 * Pill group (theme / pack / resolution).
 * @param {HTMLElement} host
 * @param {{ items: {code:string,label:string}[], get: () => string, onPick: (code:string) => void }} opts
 */
export function bindPillSwitch(host, { items, get, onPick }) {
  if (!host) return () => {};
  const paint = () => {
    const cur = get();
    host.innerHTML = "";
    host.className = "sf-lang";
    host.setAttribute("role", "group");
    for (const it of items) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "sf-lang-btn" + (cur === it.code ? " active" : "");
      btn.dataset.value = it.code;
      btn.textContent = it.label;
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (get() === it.code) return;
        onPick(it.code);
      });
      host.appendChild(btn);
    }
  };
  paint();
  return paint;
}

export function bindThemeSwitch(host, { getTheme, onPick, t, lang }) {
  return bindPillSwitch(host, {
    items: [
      { code: "light", label: t(lang, "themeLight") },
      { code: "dark", label: t(lang, "themeDark") },
    ],
    get: getTheme,
    onPick,
  });
}

/** Shared default download folder control. A draft is not saved until its own button/Enter. */
export function mountDownloadFolder(root, { t, getLang, getFolder, onSave, api = chrome }) {
  const host = root.querySelector("[data-sf-download-folder]");
  if (!host) return null;
  const label = host.querySelector("[data-folder-label]");
  const input = host.querySelector("[data-folder-input]");
  const hint = host.querySelector("[data-folder-hint]");
  const save = host.querySelector("[data-folder-save]");
  const settings = host.querySelector("[data-folder-browser]");
  const feedback = host.querySelector("[data-folder-feedback]");
  let known = normalizeDownloadFolder(getFolder()) ?? "";
  let message = "";
  let saving = false;
  input.value = known;

  function render() {
    const lang = getLang();
    const latest = normalizeDownloadFolder(getFolder()) ?? "";
    if (latest !== known) {
      if (input.value === known) input.value = latest;
      known = latest;
    }
    label.textContent = t(lang, "optDownloadFolder");
    hint.textContent = t(lang, "optDownloadFolderHint");
    input.placeholder = t(lang, "downloadFolderPlaceholder");
    input.setAttribute("aria-invalid", message === "downloadFolderInvalid" ? "true" : "false");
    save.textContent = t(lang, "downloadFolderSave");
    settings.textContent = t(lang, "downloadFolderBrowser");
    feedback.textContent = message ? t(lang, message) : "";
    input.disabled = saving;
    save.disabled = saving;
  }

  async function commit() {
    if (saving) return;
    const folder = normalizeDownloadFolder(input.value);
    if (folder === null) {
      message = "downloadFolderInvalid";
      render();
      input.focus();
      return;
    }
    saving = true;
    message = "";
    render();
    try {
      const result = await onSave(folder);
      if (!result || result.downloadFolder !== folder) throw new Error("Folder was not saved");
      known = folder;
      input.value = folder;
      message = "downloadFolderSaved";
    } catch (_) {
      message = "downloadFolderSaveError";
    } finally {
      saving = false;
      render();
    }
  }

  input.addEventListener("input", () => { message = ""; render(); });
  input.addEventListener("keydown", event => {
    if (event.key === "Enter") {
      event.preventDefault();
      event.stopPropagation();
      void commit();
    }
  });
  save.addEventListener("click", () => { void commit(); });
  settings.addEventListener("click", async () => {
    try {
      const result = await api.runtime.sendMessage({ action: "openDownloadsSettings" });
      if (!result?.ok) throw new Error("Unable to open settings");
      message = result.manual ? "downloadFolderBrowserManual" : "";
      render();
    } catch (_) {
      message = "downloadFolderBrowserError";
      render();
    }
  });
  render();
  return { render };
}
