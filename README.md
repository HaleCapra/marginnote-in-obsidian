# PDF Cards

A small Obsidian plugin that turns PDF++ excerpts into note cards, and sends the cards you pick into Excalidraw mind maps — a MarginNote-ish reading loop where the PDF itself is never modified.

Every excerpt you make with **PDF++** — highlighted text, or a dashed rectangle around a figure — automatically becomes a card note. Each card is one small note: title, tags, group, annotation, colour, and a link back to the exact place in the PDF. A card table (Obsidian **Bases**) manages them. Tick 「送脑图」 on a card, then run the command in an Excalidraw canvas to send it there.

It never reads the clipboard: it takes the text PDF++ hands over when a copy finishes, so it keeps working on iPad, where clipboard writes are often refused.

## Requirements

- [PDF++](https://github.com/RyotaUshio/obsidian-pdf-plus) — excerpts, page highlights and rectangle selection. **Required.**
- Obsidian **Bases** (built in) — the card table. This plugin creates a template `卡片表.base` in the card folder.
- [Excalidraw](https://github.com/zsviczian/obsidian-excalidraw-plugin) — only needed for 「送脑图」 (send to mind map). Optional.
- Optional: [Inkstone PDF](https://github.com/Virkiin/inkstone-pdf) for handwriting on the page. Cards sent to a canvas can carry that handwriting.

The plugin interface (commands, menu labels) is in Chinese; the code and this README are in English.

## What it does

- **Cards from excerpts.** Text highlight → a card with the text. Rectangle → a card with the figure. Duplicates from the same source are ignored.
- **Tap a highlight or a rectangle's edge** in the PDF to get a small menu: four colour swatches, 批注 (open the card), 删除 (trash the card — PDF++'s highlight disappears with it), 完成.
- **Resize / recolour a rectangle excerpt** by dragging its handles; the card's `rect=` and `color=` follow.
- **Send to mind map.** Cards carry a `脑图` property listing the canvases they went to. A card may go to several canvases — PDF and mind map are deliberately **not** bound together.
- **Refresh a canvas** (`刷新当前脑图里的卡片`): updates every card element in place (text, colour, rectangle size, handwriting) without breaking the arrows around it; cards that no longer exist are removed.
- **Delete linkage.** Deleting a card removes its element from canvases it was sent to (undo within 8 s is offered in the menu).
- **Title as file name.** After you type a title, the file is renamed to `p<page> <title>` (can be turned off in settings).

## Settings

| Setting | Default | Meaning |
| --- | --- | --- |
| 卡片文件夹 `folder` | `PDF Cards` | Where card notes and the card table live. |
| 书目根目录 `sourceRoot` | *(empty)* | If the PDF is under this folder, the card folder mirrors the PDF's project path. |
| 自动建卡 `auto` | on | Create a card whenever PDF++ copies an excerpt. |
| 标题当文件名 `renameByTitle` | on | Rename a card to `p<page> <title>` after its title is edited. |

## Install

Not in the community list yet. Install with [BRAT](https://github.com/TfTHacker/obsidian42-brat): add this repository `HaleCapra/obsidian-pdf-cards`, or download `main.js` and `manifest.json` from the latest release and put them in `<vault>/.obsidian/plugins/pdf-cards/`.

## Privacy

No network requests, no telemetry, no clipboard access. Everything happens inside your vault.

## License

MIT. Card notes are plain Markdown; nothing is locked in.

---

# 中文说明

在 Obsidian 里做 MarginNote 式的 PDF 阅读：用 PDF++ 选字或框选，自动变成一张卡片笔记；卡片用数据库（Bases）管理，勾上「送脑图」就能送进 Excalidraw 画布。PDF 原件不改。

- **必须有** PDF++（摘录、页面高亮、框选）。**送脑图**另需 Excalidraw；页上手写另需 Inkstone PDF。
- 卡片文件夹默认 `PDF Cards`，可在设置里改。
- 不读剪贴板、不联网、不上报；数据都在库里。
- 界面（命令名、菜单）是中文的。

完整更新记录见 `CHANGELOG.md`。