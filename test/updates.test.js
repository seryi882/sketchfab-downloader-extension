import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  CHECK_INTERVAL_MS, UPDATE_ALARM, UPDATE_STORAGE_KEY, RELEASE_API, RELEASES_URL,
  compareVersions, parseRelease, updateView, createUpdateChecker, installUpdateChecks,
} from "../lib/updates.js";
import { mountUpdateUI } from "../lib/ui-updates.js";

const release = (tag, extra = {}) => ({ tag_name: tag, draft: false, prerelease: false, ...extra });
const response = (tag, extra) => ({ ok: true, json: async () => release(tag, extra) });
function event() {
  const listeners = new Set();
  return {
    addListener: fn => listeners.add(fn),
    removeListener: fn => listeners.delete(fn),
    fire: (...args) => { for (const fn of [...listeners]) fn(...args); },
  };
}
function mockApi(version = "1.1.2", initial = {}) {
  const saved = { ...initial }, badges = [], alarmCalls = [];
  const onChanged = event(), onAlarm = event(), onStartup = event(), onInstalled = event();
  let alarm;
  return {
    saved, badges, alarmCalls, onAlarm, onStartup, onInstalled,
    runtime: { getManifest: () => ({ version }), onStartup, onInstalled },
    storage: {
      onChanged,
      local: {
        get: async key => ({ [key]: saved[key] }),
        set: async values => {
          for (const [key, newValue] of Object.entries(values)) {
            const oldValue = saved[key];
            saved[key] = newValue;
            onChanged.fire({ [key]: { oldValue, newValue } }, "local");
          }
        },
      },
    },
    action: {
      setBadgeText: async ({ text }) => badges.push(text),
      setBadgeBackgroundColor: async () => {},
    },
    alarms: {
      onAlarm,
      get: async () => alarm,
      create: async (name, options) => { alarm = { name, ...options }; alarmCalls.push(alarm); },
    },
  };
}

test("numeric version comparison handles v-prefix, short tags, patches and multi-digit versions", () => {
  assert.equal(compareVersions("v1.1", "1.1.0"), 0);
  assert.equal(compareVersions("1.10.0", "1.9.9"), 1);
  assert.equal(compareVersions("1.1.1", "1.1.2"), -1);
  assert.equal(compareVersions("2.0.0.1", "2.0.0"), 1);
  assert.equal(compareVersions("v1.2.0-beta", "1.1.2"), null);
  assert.equal(compareVersions("foo", "1.1.2"), null);
});

test("only numeric published stable tags are used; external URLs and release content ignored", () => {
  assert.deepEqual(parseRelease(release("v1.2.0", { html_url: "https://evil.invalid", body: "<script>" })),
    { tag: "v1.2.0", version: "1.2.0" });
  assert.equal(parseRelease(release("v2.0.0", { prerelease: true })), null);
  assert.equal(parseRelease(release("v2.0.0", { draft: true })), null);
  assert.equal(parseRelease(release("https://evil.invalid")), null);
  assert.equal(parseRelease(release("v2.0.0-rc.1")), null);
  assert.equal(parseRelease({ tag_name: "v2.0.0" }), null);
  assert.equal(updateView({ release: { tag: "v1.2.0", url: "https://evil.invalid" } }, "1.1.2").url,
    RELEASES_URL + "/tag/v1.2.0");
});

test("fetch fixed public release endpoint without credentials or remotely supplied code", async () => {
  const api = mockApi();
  const checker = createUpdateChecker(api, { fetcher: async (url, options) => {
    assert.equal(url, RELEASE_API);
    assert.equal(options.credentials, "omit");
    assert.equal(options.redirect, "error");
    assert.equal(options.headers.Authorization, undefined);
    return response("v1.10.0");
  } });
  const view = await checker.check();
  assert.equal(view.available, true);
  assert.equal(view.currentVersion, "1.1.2");
  assert.equal(view.release.version, "1.10.0");
  assert.equal(view.url, RELEASES_URL + "/tag/v1.10.0");
  assert.equal(api.badges.at(-1), "NEW");
  assert.ok(api.saved[UPDATE_STORAGE_KEY].checkedAt);
});

test("equal/older releases never display update badge or announce a downgrade", async () => {
  for (const tag of ["v1.1.2", "v1.1", "v1.0.9"]) {
    const api = mockApi();
    const checker = createUpdateChecker(api, { fetcher: async () => response(tag) });
    const view = await checker.check();
    assert.equal(view.available, false);
    assert.equal(api.badges.at(-1), "");
    assert.equal(view.error, "");
  }
});

test("once a newer version is installed, restore cached metadata but clear its badge", async () => {
  const api = mockApi("1.2.0", { [UPDATE_STORAGE_KEY]: {
    release: { tag: "v1.2.0" }, attemptedAt: Date.now(), checkedAt: Date.now(),
  } });
  const checker = createUpdateChecker(api, { fetcher: async () => assert.fail("Fresh cache should avoid request") });
  assert.equal((await checker.check()).available, false);
  assert.equal(api.badges.at(-1), "");
});

test("concurrent popup and panel requests coalesce; cache and manual check have separate limits", async () => {
  const api = mockApi();
  let time = Date.now(), calls = 0;
  const checker = createUpdateChecker(api, { now: () => time, fetcher: async () => {
    calls++;
    return response("v1.2.0");
  } });
  await Promise.all([checker.check(), checker.check(), checker.check({ force: true })]);
  assert.equal(calls, 1);
  time += 1000;
  await checker.check({ force: true });
  assert.equal(calls, 1);
  time += 31000;
  await checker.check();
  assert.equal(calls, 1);
  await checker.check({ force: true });
  assert.equal(calls, 2);
  time += CHECK_INTERVAL_MS + 1;
  await checker.check();
  assert.equal(calls, 3);
});

test("network error retains last confirmed release and badge instead of claiming latest", async () => {
  const api = mockApi();
  let time = Date.now(), fail = false;
  const checker = createUpdateChecker(api, { now: () => time, fetcher: async () => {
    if (fail) throw new Error("offline");
    return response("v1.2.0");
  } });
  assert.equal((await checker.check()).available, true);
  const checkedAt = api.saved[UPDATE_STORAGE_KEY].checkedAt;
  fail = true; time += 31000;
  const view = await checker.check({ force: true });
  assert.equal(view.available, true);
  assert.equal(view.error, "network");
  assert.equal(view.checkedAt, checkedAt);
  assert.equal(api.badges.at(-1), "NEW");
});

test("invalid release, prerelease, missing release and network errors do not report current version as confirmed", async () => {
  const fixtures = [
    [async () => response("v2.0.0", { prerelease: true }), "invalid"],
    [async () => ({ ok: false, status: 404 }), "notFound"],
    [async () => { throw Error("offline"); }, "network"],
  ];
  for (const [fetcher, kind] of fixtures) {
    const api = mockApi();
    const view = await createUpdateChecker(api, { fetcher }).check();
    assert.equal(view.available, false);
    assert.equal(view.checkedAt, 0);
    assert.equal(view.error, kind);
  }
});

test("GitHub rate limit prevents automatic and manual repeated requests until retry time", async () => {
  const api = mockApi();
  let calls = 0, time = Date.now();
  const checker = createUpdateChecker(api, { now: () => time, fetcher: async () => {
    calls++;
    return { ok: false, status: 429, headers: new Headers({ "Retry-After": "3600" }) };
  } });
  const view = await checker.check();
  assert.equal(view.error, "rate");
  assert.ok(view.retryAt > time);
  time += 31000;
  await checker.check({ force: true });
  assert.equal(calls, 1);
  time = view.retryAt + 1;
  await checker.check({ force: true });
  assert.equal(calls, 2);
});

test("alarm registered at startup and restored after browser restart; periodic checks and unrelated alarms", async () => {
  const api = mockApi();
  let time = Date.now(), calls = 0;
  const checker = installUpdateChecks(api, { now: () => time, fetcher: async () => {
    calls++;
    return response("v1.2.0");
  } });
  await new Promise(resolve => setImmediate(resolve));
  await checker.check();
  assert.equal(api.alarmCalls[0].name, UPDATE_ALARM);
  assert.equal(api.alarmCalls[0].periodInMinutes, 360);
  assert.equal(calls, 1);
  time += CHECK_INTERVAL_MS + 100;
  api.onAlarm.fire({ name: "unrelated" });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 1);
  api.onAlarm.fire({ name: UPDATE_ALARM });
  await checker.check();
  assert.equal(calls, 2);
  api.onStartup.fire();
  api.onInstalled.fire();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(api.alarmCalls.length, 1);
  assert.equal(calls, 2);
});

test("UI displays cached update, translated version and GitHub link; manual button sends forced check", async () => {
  const api = mockApi();
  const releaseState = { release: { tag: "v1.2.0" }, checkedAt: Date.now(), attemptedAt: Date.now() };
  const sent = [];
  api.runtime.sendMessage = async msg => { sent.push(msg); return { ok: true, update: releaseState }; };
  let click;
  const link = {}, label = {}, status = {}, current = {};
  const button = { addEventListener: (_, fn) => { click = fn; } };
  const banner = { hidden: true, querySelector: sel => sel === "a" ? link : label };
  const controls = { querySelector: sel => ({
    "[data-sf-current-version]": current, "[data-sf-update-status]": status,
    "[data-sf-check-update]": button,
  })[sel] };
  const root = { querySelector: sel => sel === "[data-sf-update-banner]" ? banner : controls };
  let lang = "ru";
  const widget = mountUpdateUI(root, () => lang, api);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(banner.hidden, false);
  assert.equal(label.textContent, "Доступна версия 1.2.0");
  assert.equal(current.textContent, "Установленная версия: 1.1.2");
  assert.equal(button.textContent, "Проверить обновления");
  assert.equal(link.href, RELEASES_URL + "/tag/v1.2.0");
  assert.equal(sent[0].force, false);
  click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(sent[1].force, true);
  lang = "en"; widget.render();
  assert.equal(label.textContent, "Version 1.2.0 is available");
  await api.storage.local.set({ [UPDATE_STORAGE_KEY]: { release: { tag: "v1.1.2" }, checkedAt: Date.now() } });
  assert.equal(banner.hidden, true);
  assert.equal(status.textContent, "You have the latest version.");
  widget.destroy();
});

test("manifest declares update permissions, and all three UI surfaces have release banners", async () => {
  const manifest = JSON.parse(await readFile(new URL("../manifest.json", import.meta.url), "utf8"));
  assert.equal(manifest.version, "1.2");
  assert.ok(manifest.permissions.includes("alarms"));
  assert.ok(manifest.host_permissions.includes("https://api.github.com/*"));
  for (const file of ["popup/popup.html", "content/panel.js", "bulk/bulk.html"]) {
    const source = await readFile(new URL("../" + file, import.meta.url), "utf8");
    assert.match(source, /data-sf-update-banner/);
  }
});
