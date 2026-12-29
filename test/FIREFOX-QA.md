# Firefox support — v1.2 integration

The initial Firefox compatibility change was contributed by [digital-bombyx in
PR #14](https://github.com/seryi882/sketchfab-downloader-extension/pull/14)
(`edb48d83d3b05fc47240eaf461d3950b462b12f6`). It has been integrated into the
previously tested v1.2-fixed build, whose SHA-256 was
`0d834b6ab1b419c5f9f06915690c9a24ea72e0556ca7d81a038bc674fb9be14c`.
The manifest version remains 1.2.

## What changed

- One MV3 manifest for Chromium 121+ (service worker + offscreen) and Firefox
  128+ (DOM background event page); the pipeline is loaded in Firefox only
  when needed.
- Both paths use the existing v1.2 ZIP download manager, including the folder,
  Save As, conflict action, actual filename and diagnostic log.
- Filename verification recognizes Chromium's `name (1).zip` and Firefox's
  `name(1).zip`. Unknown/erased downloads are not reported as complete.
  A stuck accepted save has a ten-minute completion deadline, requests
  cancellation when possible and never starts a replacement download.
  This deadline does not run while the initial Save As dialog is open.
- The Firefox download-settings button displays instructions because Firefox
  128 rejects extension attempts to open its privileged preferences page.
- Removed the hardcoded Chrome User-Agent; preserved the conversion fixes,
  localization, archive modes and update checker in v1.2.

## Verification (Linux)

`npm test`: 267/267 passing (253 existing tests plus 14 new tests). The suite
covers both background paths, filename collisions, custom folders, Save As,
cancel/interruption, missing and erased history, timeout, completion races,
blob lifetime, setting navigation and the existing QA regressions.

Firefox 128.0, installed as a temporary extension in a real headless browser:

- The unmodified integrated build installed and its popup/background loaded.
- The actual background service saved three synthetic ZIPs into
  `Sketchfab/Модели` without forcing Save As, including
  `Test-model-12345678(1).zip` on a repeat download. Each displayed actual
  filename, folder, and completion state matched the browser, and all ZIP CRCs
  and contents passed verification.
- The event-page branch was reached using an invalid URL, with the expected
  validation error; the browser settings button displayed the Firefox-specific
  instructions, and the update-check alarm was registered.
- An isolated QA-only copy, with a temporary entrypoint exposing the existing
  event-page helper and a synthetic pipeline result, saved two additional real
  ZIPs through the same shared manager. The repeated file was reported as
  `Fixture-12345678(1).zip`. The QA entrypoint is not present in the release.

Limitations: the environment denied live Sketchfab access (HTTP 403 / network
error), so no end-to-end live model download was confirmed. The headless
Firefox Save As dialog itself was not tested; its options, rename and
cancellation were tested using API mocks. Chrome for Testing 121.0.6167.85
could not start due to a sandbox socket restriction. The Chromium path is
therefore covered by the automatic regressions, not a fresh native browser
run. Live GitHub release checks were not independently verified in the browser.
The prior v1.2 conversion fixes remain covered by their original unit tests.

To re-run:

```sh
npm test
```

For manual QA, load the unpacked extension in Chrome/Edge or temporarily load
`manifest.json` in Firefox (`about:debugging#/runtime/this-firefox`). Repeat
the cases in the v1.2 QA checklist, including both archive modes, 2K/4K maps,
batch downloads, Save As rename/cancel, nested folders and updates.
