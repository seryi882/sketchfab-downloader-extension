import { parseBulkLinks } from "../lib/bulk-queue.js";
import { downloadModelInBackground } from "../lib/run-download.js";
import { saveZip } from "../lib/save.js";
import {
  getLang,
  t,
  createLangSwitch,
  updateLangSwitch,
} from "../lib/i18n.js";
import { getTheme, applyTheme, loadPrefs, savePrefs } from "../lib/settings.js";
import { mountUpdateUI } from "../lib/ui-updates.js";

const linksEl = document.getElementById("links");
const btnStart = document.getElementById("btn-start");
const btnStop = document.getElementById("btn-stop");
const summaryEl = document.getElementById("summary");
const logEl = document.getElementById("log");
const titleEl = document.getElementById("title");
const subEl = document.getElementById("sub");
const labelEl = document.getElementById("label-links");
const queueTitle = document.getElementById("queue-title");
const ghLink = document.getElementById("gh-link");
const langHost = document.getElementById("lang-switch");

let stopRequested = false;
let running = false;
let lang = "en";
let updateUI = null;

function applyI18n() {
  updateUI?.render();
  document.documentElement.lang = lang;
  document.title = t(lang, "bulkTitle");
  titleEl.textContent = t(lang, "bulkTitle");
  subEl.textContent = t(lang, "bulkSub");
  labelEl.textContent = t(lang, "bulkLabel");
  linksEl.placeholder = t(lang, "bulkPlaceholder");
  btnStart.textContent = t(lang, "bulkStart");
  btnStop.textContent = t(lang, "bulkStop");
  queueTitle.textContent = t(lang, "bulkQueue");
  ghLink.textContent = t(lang, "github");
  updateLangSwitch(langHost, lang);
}

function addItem(entry) {
  const div = document.createElement("div");
  div.className = "item";
  div.innerHTML = `<div class="title"></div><div class="msg"></div>`;
  div.querySelector(".title").textContent = t(lang, "bulkLine", { line: entry.lineNumber }) + ": " + entry.input;
  div.querySelector(".msg").textContent = t(lang, "bulkQueued");
  logEl.appendChild(div);
  return {
    el: div,
    set(msg, state) {
      div.querySelector(".msg").textContent = msg;
      div.classList.remove("ok", "err", "run", "skip");
      if (state) div.classList.add(state);
    },
  };
}

btnStop.addEventListener("click", () => {
  stopRequested = true;
  btnStop.disabled = true;
  summaryEl.textContent = t(lang, "bulkStopping");
});

btnStart.addEventListener("click", async () => {
  if (running) return;
  const entries = parseBulkLinks(linksEl.value);
  const items = [];
  let invalid = 0, duplicates = 0, skipped = 0, ok = 0, fail = 0;
  logEl.innerHTML = "";
  for (const entry of entries) {
    const row = addItem(entry);
    if (entry.status === "invalid") {
      invalid++;
      row.set(t(lang, "bulkInvalidLine"), "err");
    } else if (entry.status === "duplicate") {
      duplicates++;
      row.set(t(lang, "bulkDuplicateLine", { line: entry.firstLine }), "skip");
    } else {
      items.push({ ...entry, row });
    }
  }

  function counts() {
    return t(lang, "bulkInputCounts", { invalid, duplicates, skipped });
  }

  if (!items.length) {
    summaryEl.textContent = t(lang, "bulkNoLinks") + (entries.length ? " " + counts() : "");
    return;
  }

  running = true;
  stopRequested = false;
  btnStart.disabled = true;
  btnStop.disabled = false;
  let i = 0;
  try {
    for (; i < items.length; i++) {
      if (stopRequested) break;
      const { url, row } = items[i];
      row.set(`[${i + 1}/${items.length}] ${t(lang, "bulkStarting")}`, "run");
      summaryEl.textContent = `${t(lang, "bulkDownloading")} ${i + 1} / ${items.length}… ${counts()}`;
      try {
        const prefs = await loadPrefs();
        const result = await downloadModelInBackground(
          url,
          msg => row.set(`[${i + 1}/${items.length}] ${msg}`, "run"),
          {
            devMode: prefs.devMode === true,
            saveAs: prefs.saveAs === true,
            downloadFolder: prefs.downloadFolder,
            downloadTextures: prefs.textures === true,
            packMode: prefs.packMode === "glb" ? "glb" : "full",
            maxTextureEdge: prefs.maxTextureEdge === 2048 || prefs.maxTextureEdge === 4096
              ? prefs.maxTextureEdge : 0,
          }
        );
        if (!result.savedByBackground && result.zip) {
          const saved = await saveZip(result.zip, result.zipName, prefs.saveAs, prefs.downloadFolder);
          result.zipName = saved.filename || result.zipName;
        }
        row.set(
          `✅ ${result.name} — ${result.zipName}${result.hasGlb ? " (glb)" : ""}${result.zipBytes ? ` · ${result.zipBytes} B` : ""}`,
          "ok"
        );
        ok++;
      } catch (e) {
        row.set(`❌ ${e.message || e}`, "err");
        fail++;
      }
    }
  } finally {
    for (; i < items.length; i++) {
      items[i].row.set(t(lang, "bulkSkippedLine"), "skip");
      skipped++;
    }
    running = false;
    btnStart.disabled = false;
    btnStop.disabled = true;
    summaryEl.textContent = (stopRequested
      ? t(lang, "bulkStopped", { ok, fail })
      : t(lang, "bulkFinished", { ok, fail })) + " " + counts();
  }
});

async function init() {
  lang = await getLang();
  const theme = await getTheme();
  applyTheme(document.documentElement, theme);
  applyTheme(document.body, theme);
  langHost.appendChild(
    createLangSwitch(lang, async (code) => {
      const next = await savePrefs({ lang: code });
      lang = next.lang;
      applyI18n();
    })
  );
  applyI18n();
  updateUI = mountUpdateUI(document, () => lang);
}

init();
