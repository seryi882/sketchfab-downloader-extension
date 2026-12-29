/**
 * User settings. One blob in chrome.storage.local (sf_prefs).
 * Theme / language / pack / maxEdge / saveAs / downloadFolder persist immediately.
 * textures + devMode persist only via Apply (callers pass them to savePrefs).
 */

import { normalizeDownloadFolder, requireDownloadFolder } from "./download-folder.js";

const KEY = "sf_prefs";
const SUPPORTED_LANGS = new Set(["en", "ru", "zh"]);

export function normalizeLang(lang) {
  return SUPPORTED_LANGS.has(lang) ? lang : "en";
}

export function languageFromLocale(locale) {
  const code = String(locale || "").toLowerCase();
  if (code.startsWith("zh")) return "zh";
  if (code.startsWith("ru")) return "ru";
  return "en";
}

function detectUiLang(api = chrome) {
  try {
    const ui = api.i18n && api.i18n.getUILanguage();
    if (ui) return languageFromLocale(ui);
  } catch (_) {}
  try {
    return languageFromLocale(navigator.language);
  } catch (_) {
    return "en";
  }
}

export const GITHUB_URL =
  "https://github.com/seryi882/sketchfab-downloader-extension";

export const DEFAULT_PREFS = {
  textures: false,
  theme: "light",
  lang: "en",
  devMode: false,
  packMode: "full",
  maxTextureEdge: 0,
  saveAs: false,
  downloadFolder: "",
};

export function normalizePrefs(raw) {
  const p = raw && typeof raw === "object" ? raw : {};
  const edge = Number(p.maxTextureEdge);
  return {
    textures: p.textures === true,
    theme: p.theme === "dark" ? "dark" : "light",
    lang: normalizeLang(p.lang),
    devMode: p.devMode === true,
    saveAs: p.saveAs === true,
    downloadFolder: normalizeDownloadFolder(p.downloadFolder) ?? "",
    packMode: p.packMode === "glb" ? "glb" : "full",
    // 0 = original (never downscale). Only 2048 / 4096 cap quality.
    maxTextureEdge: edge === 2048 || edge === 4096 ? edge : 0,
  };
}

// A failed read must never be treated as defaults by the writer.
async function readPrefs(api) {
  const stored = await api.storage.local.get([
    KEY, "sf_download_textures", "sf_theme", "sf_lang", "sf_dev_mode",
  ]);
  if (stored[KEY] && typeof stored[KEY] === "object") {
    return normalizePrefs(stored[KEY]);
  }
  return normalizePrefs({
    textures: stored.sf_download_textures === true,
    theme: stored.sf_theme,
    lang: stored.sf_lang || detectUiLang(api),
    devMode: stored.sf_dev_mode === true,
  });
}

export async function loadPrefs(api = chrome) {
  try {
    return await readPrefs(api);
  } catch (_) {
    return { ...DEFAULT_PREFS };
  }
}

function normalizePatch(partial) {
  if (!partial || typeof partial !== "object" || Array.isArray(partial)) {
    throw new Error("Invalid settings patch");
  }
  const normalized = normalizePrefs(partial);
  const patch = {};
  for (const key of Object.keys(DEFAULT_PREFS)) {
    if (Object.hasOwn(partial, key)) {
      patch[key] = key === "downloadFolder"
        ? requireDownloadFolder(partial[key])
        : normalized[key];
    }
  }
  return patch;
}

/** One instance in the background context; read + merge + write is serialized
 * across popup, content scripts and bulk tabs. Rejection never blocks the queue.
 * Keep the canonical record and legacy mirrors in a single storage write.
 */
export function createPrefsWriter(api = chrome) {
  let tail = Promise.resolve();
  return async partial => {
    const patch = normalizePatch(partial);
    const task = tail.then(async () => {
      const current = await readPrefs(api);
      if (!Object.keys(patch).length) return current;
      const next = normalizePrefs({ ...current, ...patch });
      await api.storage.local.set({
        [KEY]: next,
        sf_download_textures: next.textures,
        sf_theme: next.theme,
        sf_lang: next.lang,
        sf_dev_mode: next.devMode,
      });
      return next;
    });
    tail = task.catch(() => {});
    return task;
  };
}

export async function savePrefs(partial) {
  const patch = normalizePatch(partial);
  const response = await chrome.runtime.sendMessage({ action: "savePrefs", partial: patch });
  if (!response?.ok || !response.prefs) {
    throw new Error(response?.error || "Could not save settings");
  }
  return normalizePrefs(response.prefs);
}

export async function isDownloadTextures() {
  const p = await loadPrefs();
  return p.textures === true;
}

export async function setDownloadTextures(on) {
  const next = await savePrefs({ textures: on === true });
  return next.textures;
}

export async function getTheme() {
  return (await loadPrefs()).theme;
}

export async function setTheme(theme) {
  const next = await savePrefs({
    theme: theme === "dark" ? "dark" : "light",
  });
  return next.theme;
}

export function applyTheme(el, theme) {
  if (!el) return;
  const v = theme === "dark" ? "dark" : "light";
  el.setAttribute("data-theme", v);
  if (el === document.documentElement || el === document.body) {
    document.documentElement.setAttribute("data-theme", v);
    if (document.body) document.body.setAttribute("data-theme", v);
    document.documentElement.style.colorScheme = v;
  }
}

export function prefsFromUi({ texToggle, devToggle, saveAsToggle, downloadFolder, theme, lang, packMode, maxTextureEdge }) {
  return normalizePrefs({
    textures: !!(texToggle && texToggle.checked),
    devMode: !!(devToggle && devToggle.checked),
    saveAs: !!(saveAsToggle && saveAsToggle.checked),
    downloadFolder,
    theme: theme === "dark" ? "dark" : "light",
    lang: normalizeLang(lang),
    packMode,
    maxTextureEdge,
  });
}

export function jobFlagsFromPrefs(prefs) {
  const p = normalizePrefs(prefs);
  return {
    downloadTextures: p.textures === true,
    devMode: p.devMode === true,
    saveAs: p.saveAs === true,
    downloadFolder: normalizeDownloadFolder(p.downloadFolder) ?? "",
    packMode: p.packMode,
    maxTextureEdge: p.maxTextureEdge,
  };
}
