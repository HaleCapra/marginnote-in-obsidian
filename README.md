# MarginNote Studio (in Obsidian)

A small Obsidian plugin for a MarginNote-style study workflow where the PDF itself is never modified: **PDF++ excerpts become note cards**, you can **handwrite on the page**, and the cards you pick go into **Excalidraw mind maps**.

Every excerpt you make with **PDF++** — highlighted text, or a dashed rectangle around a figure — automatically becomes a card note. Each card is one small note: title, tags, group, annotation, colour, and a link back to the exact place in the PDF. A card table (Obsidian **Bases**) manages them. Tick 「送脑图」 on a card, then run the command in an Excalidraw canvas to send it there.

The automatic excerpt path never reads the clipboard: it takes the text PDF++ hands over when a copy finishes, so it keeps working on iPad, where clipboard writes are often refused. Only the manual command 「从剪贴板建卡」 reads the clipboard, as a fallback.

> The plugin id is `pdf-cards` and the community directory does not allow the word "Obsidian" in plugin names, so the display name there is **MarginNote Studio**; this GitHub repository is `HaleCapra/marginnote-in-obsidian` ("MarginNote Studio (in Obsidian)"). It is an independent project, not affiliated with MarginNote.

## Requirements

- [PDF++](https://github.com/RyotaUshio/obsidian-pdf-plus) — excerpts, page highlights and rectangle selection. **Required.**
- Obsidian **Bases** (built in) — the card table. The plugin creates the template `卡片表.base` in the card folder (the setup wizard can do it for you).
- [Excalidraw](https://github.com/zsviczian/obsidian-excalidraw-plugin) — only needed for 「送脑图」 (send to mind map). Optional.
- **Handwriting is built in.** The plugin bundles Inkstone PDF 0.1.5 (MIT, by Virkiin; see `THIRD-PARTY-NOTICES.md`) so one plugin is enough. **Do not keep the standalone "Inkstone PDF" plugin enabled at the same time** — two engines on the same PDF collide (two toolbars, both writing the same ink files). While the standalone plugin is still enabled, the built-in handwriting stays off on purpose; the setup wizard offers a one-click "停用 Inkstone PDF" button, after which the built-in engine takes over. Your existing ink files stay where they are and are read as before.

A first-run **setup wizard** checks PDF++ / Excalidraw / handwriting / card folder / card table and gives one-click fixes. Open it again with the command 「打开设置向导」 or the button in the plugin settings.

The plugin interface (commands, menu labels) is in Chinese; the code and this README are in English.

## What it does

- **Cards from excerpts.** Text highlight → a card with the text. Rectangle → a card with the figure. Duplicates from the same source are ignored.
- **Tap a highlight or a rectangle's edge** in the PDF to get a small menu: colour swatches (one per colour in PDF++'s palette), 送脑图, 批注 (open the card), 删除 (trash the card — PDF++'s highlight disappears with it), 完成.
- **Resize / recolour a rectangle excerpt** by dragging its handles; the card's `rect=` and `color=` follow.
- **Handwrite on PDF pages** with the embedded Inkstone engine (pen, highlighter, eraser, shapes, layers; pressure on iPad; on iPad a finger scrolls while the pen writes). Strokes are stored as `<folder>/<PDF path>.json` — the same format and folder Inkstone PDF uses.
- **Send to mind map.** Cards carry a `脑图` property listing the canvases they went to. A card may go to several canvases — PDF and mind map are deliberately **not** bound together. Rect cards sent to a canvas carry the handwriting inside the rectangle.
- **Refresh a canvas** (`刷新当前脑图里的卡片`): updates every card element in place (text, colour, rectangle size, handwriting) without breaking the arrows around it; cards that no longer exist are removed.
- **Delete linkage.** Deleting a card removes its element from canvases it was sent to (undo within 8 s is offered in the menu).
- **Title as file name.** After you type a title, the file is renamed to `p<page> <title>` (can be turned off in settings).

## Settings

| Setting | Default | Meaning |
| --- | --- | --- |
| 卡片文件夹 `folder` | `MarginNote Studio` | Where card notes and the card table live. |
| 书目根目录 `sourceRoot` | *(empty)* | If the PDF is under this folder, the card folder mirrors the PDF's project path. Config file only (no settings-tab field). |
| 自动建卡 `auto` | on | Create a card whenever PDF++ copies an excerpt. |
| 标题当文件名 `renameByTitle` | on | Rename a card to `p<page> <title>` after its title is edited. |
| 手写笔迹文件夹 | `附件/Ink 标注` | Owned by the embedded Inkstone engine (its own settings tab 「MarginNote Studio · 手写」); stored in `<plugin dir>/inkstone-data.json`. |

## Install

Not in the community list yet. Install with [BRAT](https://github.com/TfTHacker/obsidian42-brat): add this repository `HaleCapra/marginnote-in-obsidian`, or download `main.js`, `manifest.json` and `styles.css` from the latest release and put them in `<vault>/.obsidian/plugins/pdf-cards/`.

## Privacy

No network requests, no telemetry. The automatic excerpt path does not touch the clipboard (only the manual 「从剪贴板建卡」 command reads it when you run it). Everything happens inside your vault.

## License

MIT. Card notes are plain Markdown; nothing is locked in. The bundled Inkstone PDF is MIT (see `THIRD-PARTY-NOTICES.md`).

---

# 中文说明

在 Obsidian 里做 MarginNote 式的 PDF 学习工作流，PDF 原件不改：用 PDF++ 选字或框选，自动变成一张卡片笔记；可以直接在 PDF 页上手写；卡片用数据库（Bases）管理，勾上「送脑图」就能送进 Excalidraw 画布。

- **必须有** PDF++（摘录、页面高亮、框选）。**送脑图**另需 Excalidraw（可选）。
- **手写已内置**（内嵌 Inkstone PDF 0.1.5，MIT）。只装这一个插件就够；**不要再同时启用独立的 Inkstone PDF 插件**：它还开着时，内置手写会先不启动（两个引擎挂同一个 PDF 会打架）。以前装过的话，设置向导里有「停用 Inkstone PDF」按钮；旧笔迹文件原地保留，照常能读。
- 第一次启用会自动弹出**设置向导**，逐项检查 PDF++、Excalidraw、手写、卡片文件夹、卡片表，缺的给按钮一键处理。以后在命令「打开设置向导」或插件设置页里再打开。
- 卡片文件夹默认 `MarginNote Studio`，可在设置里改。
- 不联网、不上报；自动摘录不读剪贴板（只有手动运行「从剪贴板建卡」时才读）。数据都在库里。
- 界面（命令名、菜单）是中文的。
- 插件 id 仍是 `pdf-cards`；社区插件目录不允许插件名里带 “Obsidian”，所以目录里的显示名是 MarginNote Studio；GitHub 仓库叫 `HaleCapra/marginnote-in-obsidian`。

完整更新记录见 `CHANGELOG.md`。