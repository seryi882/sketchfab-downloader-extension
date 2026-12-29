# Sketchfab Public Downloader

**v1.2**

**Language / Язык / 语言：** [English](README.md) | [Русский](README.ru.md) | **简体中文**

这是一个适用于 Chrome / Chromium / Edge 和 Firefox 的 Manifest V3 扩展，可将 Sketchfab **公共 3D 模型**下载为包含 **glTF (`.glb`)** 的 ZIP 文件。无需 Sketchfab 账号、登录或 API 令牌。

即使模型没有官方的 Download 按钮也能使用。

界面支持**英文、俄文和简体中文**，并提供浅色与深色主题。

项目地址：https://github.com/seryi882/sketchfab-downloader-extension

GitLab 镜像：https://gitlab.com/seryi882/sketchfab-downloader-extension

---

## v1.2 功能

| 功能 | 说明 |
|---|---|
| 公共模型 | 从公共查看器获取网格和可选纹理 |
| glTF 输出 | 生成带 PBR 材质的 `.glb`（Blender：文件 → 导入 → glTF 2.0） |
| 纹理 | 可选，默认关闭。使用查看器中的 `pk` 密钥还原受保护的贴图 |
| 设置 | 主题、语言、归档类型、纹理尺寸和“另存为”立即生效；纹理和开发者模式需点击**应用设置** |
| 两套一致的界面 | 扩展弹窗和模型页面上的浮动 **⬇** 面板 |
| 批量下载 | 在专用页面中粘贴多个公共模型链接 |
| 大型模型 | 在 Chromium 离屏文档或 Firefox 后台页面中执行解密、纹理还原和 ZIP 打包（支持 2K–8K 纹理包） |
| 开发者模式 | 在界面中显示详细日志，并将 `download-log.txt` 加入 ZIP |

---

## 更新

扩展在启动时（若没有近期检查结果）及浏览器运行期间约每六小时检查 GitHub 的最新稳定版本。有新版本时，工具栏图标显示 NEW，弹窗、模型面板和批量下载页面显示版本链接。设置中的**检查更新**按钮可手动检查。更新需要手动安装，不会下载远程可执行代码。

## 安装（开发者模式）

发布包：Chrome/Chromium/Edge/Helium 使用 `sketchfab-downloader-extension-v1.2-chromium.zip`，Firefox 使用 `sketchfab-downloader-extension-v1.2-firefox.zip`。安装前请解压。源代码保留通用 manifest。

1. 从 [Releases](https://github.com/seryi882/sketchfab-downloader-extension/releases) 下载 **v1.2** 源代码，或克隆仓库：

   ```bash
   git clone https://github.com/seryi882/sketchfab-downloader-extension.git
   cd sketchfab-downloader-extension
   ```

2. **Chrome / Chromium / Edge（121+）**：打开扩展管理页（Chrome：`chrome://extensions`；Edge：`edge://extensions`），开启**开发者模式**，点击**加载已解压的扩展程序**并选择此文件夹。
3. **Firefox（128+）**：打开 `about:debugging#/runtime/this-firefox`，点击**临时载入附加组件…**，选择解压目录中的 `manifest.json`。关闭 Firefox 后临时扩展会被移除；常规 Firefox 的永久安装需要 Mozilla 签名。Firefox 可能会提示不认识仅用于 Chromium 的 `offscreen` 权限。
4. 每次重新加载扩展后，请刷新 Sketchfab 模型页面（`Ctrl+F5`）。

---

## 下载模型

1. 打开一个 Sketchfab **公共模型**页面。
2. 在扩展弹窗或浮动 ⬇ 面板中打开**设置**。
3. 如需贴图，请开启**下载纹理**并点击**应用设置**；关闭纹理可更快地获得仅含网格的 ZIP。
4. 主题、语言、归档类型、纹理尺寸和“另存为”会在修改后立即生效。
5. 从**下载**标签页或浮动 ⬇ 面板开始下载。

| 入口 | 操作 |
|---|---|
| 浮动 **⬇** 按钮 | 打开页面面板，然后点击**下载 glTF ZIP** |
| 扩展弹窗 | 点击**下载此模型** |
| 批量下载页 | 在弹窗中点击**打开批量下载页面…**，粘贴链接后点击**全部下载** |

尚未应用的**下载纹理**或**开发者模式**选项不会影响下载；下载任务使用最近一次已应用的设置。

在 Blender 中选择**文件 → 导入 → glTF 2.0**并打开 `.glb`。按 **Z → 材质预览**查看纹理，实体模式不会显示纹理。

---

## 设置

| 设置 | 默认值 | 生效时间 |
|---|---|---|
| 下载纹理 | 关闭 | 点击**应用设置**后；ZIP 文件名会以 `-textures` 结尾 |
| 开发者模式 | 关闭 | 点击**应用设置**后；显示详细日志并打包 `download-log.txt` |
| 显示“另存为”对话框 | 关闭 | 立即生效；包括批量下载，为每个 ZIP 选择保存位置和文件名。 |
| 默认保存文件夹 | 浏览器默认下载目录 | 保存文件夹；指定相对子目录，例如 Sketchfab/Models |
| 主题 | 浅色 | 立即生效 |
| 语言 | 浏览器语言（EN / RU / ZH） | 立即生效 |
| 归档 | 完整归档 | 立即生效；**仅 GLB**只保留 `.glb`、`README.txt` 和 `info.json` |
| 纹理尺寸 | 原始尺寸 | 立即生效；原始尺寸选择最大贴图，也可限制为 **≤ 2K / ≤ 4K** |

在**默认保存文件夹**输入相对子目录（例如 `Sketchfab/Models`）并点击**保存文件夹**。留空使用浏览器默认下载目录。如需其他磁盘或绝对路径，请打开**浏览器下载设置**。单个和批量下载均适用；启用“另存为”时可选择其他位置。

---

## ZIP 内容

**完整归档：**

```text
ModelName-abcd1234.zip              # 或 ModelName-abcd1234-textures.zip
├── ModelName.glb                   # 在 Blender 中打开此文件
├── model.gltf + model.bin          # 外部 glTF
├── textures/                       # 仅在启用纹理时存在
├── file.osgjs
├── model_file.bin
├── model_file_wireframe.bin        # 如果模型包含此文件
├── README.txt                      # 项目链接
├── info.json
└── download-log.txt                # 仅在开发者模式下存在
```

**仅 GLB**模式保留 `ModelName.glb`、`README.txt`、`info.json`，开启开发者模式时还会保留 `download-log.txt`。如果 deflate 能减小文件大小，ZIP 条目会使用 deflate 压缩。

扩展会还原受保护的 Sketchfab 贴图（PNG/JPEG，包括 4K/8K）。如果某张贴图无法解码，将保留公共 CDN 文件，并在 `MISSING_BLIT.txt` 中记录（仅完整归档模式）。

---

## 工作原理

1. 读取公共嵌入页/查看器数据，包括 UID、材质、网格 URL 和 `diter.b`。
2. 从 Sketchfab 当前使用的 JavaScript 中提取静态解密密钥。
3. 下载 `.binz` 文件并通过 WASM 解密。
4. 如果启用纹理，则以最多 3 个并发任务下载公共贴图，按设置选择原始尺寸、≤2K 或 ≤4K，并使用 `pk` 还原受保护贴图。
5. 将 osgjs 转换为 glTF，并转换为 Y 轴向上，使模型在 Blender 中保持直立。
6. 在 Chromium 离屏文档或 Firefox 后台页面中创建压缩 ZIP，避免 Service Worker 处理大型 4K/8K RGBA 纹理包时内存不足。两个浏览器使用同一下载管理器，等待保存完成并返回实际文件名。

---

## 系统要求

- Chrome / Chromium / Edge 121+ 或 Firefox 128+（Manifest V3）
- 能够访问 sketchfab.com、media.sketchfab.com 和 static.sketchfab.com

---

## 权限说明

| 权限 | 用途 |
|---|---|
| `downloads` | 保存 ZIP 文件 |
| `storage` | 保存纹理、主题、语言、开发者模式、归档类型、纹理尺寸和“另存为”设置 |
| `alarms` | 定期检查新版本 |
| `api.github.com` | 读取公共版本信息（无需登录或令牌） |
| `tabs` / `activeTab` | 与当前模型页面通信 |
| `offscreen` | 仅 Chromium：解密、还原纹理并打包大型纹理文件 |
| Sketchfab 主机访问权限 | 获取公共查看器数据和 CDN 贴图 |

---

## 隐私

- 不包含分析或遥测功能
- 不需要 Sketchfab 登录信息或 API 令牌
- 仅使用公共查看器和 CDN 数据

---

## 法律声明

本项目仅用于个人访问公共查看器数据。请遵守 [Sketchfab 服务条款](https://sketchfab.com/terms)及每个模型作者指定的许可证。

---

## 许可证

[GNU General Public License v3.0](LICENSE)，详情请参阅 [LICENSE](LICENSE)。

Copyright (C) 2026 seryi882

本程序是自由软件：你可以根据自由软件基金会发布的 GNU 通用公共许可证第 3 版（或你选择的任何更高版本）重新发布和/或修改本程序。
