# Sketchfab Public Downloader

**v1.2**

**Language / Язык / 语言：** **English** | [Русский](README.ru.md) | [简体中文](README.zh-CN.md)

Chrome / Chromium / Edge and Firefox (Manifest V3) extension that downloads **public** Sketchfab 3D models as a **glTF (`.glb`) ZIP**. No Sketchfab account, login, or API token.

Works on models that have no official Download button.

UI: **English**, **Russian**, and **Simplified Chinese**. Light and dark themes.

Repository: https://github.com/seryi882/sketchfab-downloader-extension

GitLab mirror: https://gitlab.com/seryi882/sketchfab-downloader-extension

---

## What v1.2 does

| Feature | Details |
|---|---|
| Public models | Mesh + optional textures from the public viewer |
| glTF output | `.glb` with PBR materials (Blender: File → Import → glTF 2.0) |
| Textures | Optional. Off by default. Protected maps are descrambled with the viewer `pk` key |
| Settings | Theme, language, archive type, texture size and Save As apply immediately. Textures and developer mode need **Apply settings** |
| Two identical UIs | Extension popup and the floating **⬇** panel on the model page |
| Bulk download | Paste many public links on a dedicated page |
| Heavy models | Decrypt / descramble / zip run in an offscreen document on Chromium or in Firefox's background page (2K–8K packs) |
| Dev mode | Extra log in the UI; `download-log.txt` is added to the ZIP |

---

## Updates

The extension checks the latest stable GitHub release at startup (unless checked recently) and about every six hours while the browser is running. A newer version displays a NEW toolbar badge and a release link in the popup, model panel and bulk page. Use **Check for updates** in Settings to check manually. Updates are installed manually; no executable code is fetched.

## Install (developer mode)

Release assets: use `sketchfab-downloader-extension-v1.2-chromium.zip` for Chrome/Chromium/Edge/Helium and `sketchfab-downloader-extension-v1.2-firefox.zip` for Firefox. Extract before installation. The source checkout also retains the unified manifest.

1. Download the **v1.2** source from [Releases](https://github.com/seryi882/sketchfab-downloader-extension/releases) or clone:
   ```bash
   git clone https://github.com/seryi882/sketchfab-downloader-extension.git
   cd sketchfab-downloader-extension
   ```
2. **Chrome / Chromium / Edge (121+)**: open the extensions page (Chrome: `chrome://extensions`; Edge: `edge://extensions`), enable **Developer mode**, then **Load unpacked** and select this folder.
3. **Firefox (128+)**: open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on…**, and select `manifest.json` in the extracted folder. The temporary add-on is removed when Firefox closes. Permanent installation in regular Firefox requires Mozilla signing. Firefox may warn about the Chromium-only `offscreen` permission.
4. After every extension reload, **refresh the Sketchfab model page** (`Ctrl+F5`)

---

## How to download

1. Open a **public** Sketchfab model page.
2. Open **Settings** (popup or ⬇ panel).
3. Turn on **Download textures** if you need maps (leave off for a fast mesh-only ZIP), then click **Apply settings**.
4. Theme, language, archive type, texture size and Save As apply as soon as you change them.
5. Download from the **Download** tab or the ⬇ panel.

| Where | Action |
|---|---|
| Floating **⬇** | Opens the page panel → **Download glTF ZIP** |
| Extension popup | **Download this model** |
| Bulk page | Popup → **Bulk download page…** → paste links → **Download all** |

Unapplied **Download textures** / **Developer mode** toggles do nothing. Download uses the last **applied** job flags.

In Blender: **File → Import → glTF 2.0** → open the `.glb`. Press **Z → Material Preview** (Solid mode hides textures).

---

## Settings

| Setting | Default | When it applies |
|---|---|---|
| Download textures | Off | After **Apply settings**. ZIP name then ends with `-textures` |
| Developer mode | Off | After **Apply settings**. Extra log; packs `download-log.txt` |
| Show Save As dialog | Off | Immediately. If on, choose the location and name for every ZIP, including bulk downloads. |
| Default download folder | Browser default | Save folder; a named relative subfolder of the browser’s Downloads directory, e.g. Sketchfab/Models |
| Theme | Light | Immediately |
| Language | Browser (EN / RU / ZH) | Immediately |
| Archive | Full | Immediately. **GLB only** keeps `.glb`, `README.txt`, `info.json` |
| Texture size | Original | Immediately. Original = largest map. **≤ 2K / ≤ 4K** only if you pick them |

Set **Default download folder** to a relative subfolder (for example, `Sketchfab/Models`) and click **Save folder**. Leave it blank to use the browser default. For a different drive or absolute folder, use **Browser download settings**. The setting applies to single and bulk downloads; when Save As is enabled the browser lets you choose a different destination.

---

## ZIP contents

**Full** archive:

```text
ModelName-abcd1234.zip              # or ModelName-abcd1234-textures.zip
├── ModelName.glb                   # open this in Blender
├── model.gltf + model.bin          # external glTF
├── textures/                       # only if textures are enabled
├── file.osgjs
├── model_file.bin
├── model_file_wireframe.bin        # if present
├── README.txt                      # project link
├── info.json
└── download-log.txt                # only if developer mode is on
```

**GLB only** keeps `ModelName.glb`, `README.txt`, `info.json`, and `download-log.txt` when developer mode is on. ZIP entries are deflated when that shrinks them.

Protected Sketchfab maps are descrambled (PNG/JPEG, including 4K/8K). If a map cannot be decoded, the public CDN file is kept and listed in `MISSING_BLIT.txt` (Full archive only).

---

## How it works

1. Reads the public embed/viewer page (UID, materials, mesh URLs, `diter.b`).
2. Extracts the current static decrypt key from live Sketchfab JS.
3. Downloads `.binz` and decrypts them with WASM.
4. If textures are on: fetches public maps in parallel (3 at a time), picks Original / ≤2K / ≤4K as set, descrambles maps that have `pk`.
5. Converts osgjs → glTF (Y-up so the model stands in Blender).
6. Packs a deflated ZIP in a Chromium offscreen document (the service worker cannot hold 4K/8K RGBA) or the Firefox background page. The shared download manager waits for completion and reports the actual filename.

---

## Requirements

- Chrome / Chromium / Edge 121+ or Firefox 128+ (Manifest V3)
- Network access to sketchfab.com, media.sketchfab.com, static.sketchfab.com

---

## Permissions

| Permission | Why |
|---|---|
| `downloads` | Save the ZIP |
| `storage` | Settings (textures, theme, language, developer mode, archive, texture size, Save As) |
| `alarms` | Periodic check for new releases |
| `api.github.com` | Read public release metadata (no login or token) |
| `tabs` / `activeTab` | Talk to the model page |
| `offscreen` | Chromium only: decrypt, descramble, zip large texture packs |
| Sketchfab host access | Public viewer data and CDN maps |

---

## Privacy

- No analytics or telemetry
- No Sketchfab login or API token
- Only public viewer / CDN data is used

---

## Legal

For personal use of **public** viewer data. Follow [Sketchfab Terms](https://sketchfab.com/terms) and each author’s license.

---

## License

[GNU General Public License v3.0](https://www.gnu.org/licenses/gpl-3.0.html) — see [LICENSE](LICENSE).

Copyright (C) 2026 seryi882

This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version.
