/*
PDF Cards — a small Obsidian plugin.
Rule: every excerpt you make with PDF++ (selected text or a dashed rectangle) automatically becomes a card note.
A card is one small note (title, tags, group, annotation, a link back to the PDF) and the card table (Obsidian Bases) manages them.
Tick "送脑图" in the table, then run "把勾选的卡片送进脑图" in an Excalidraw canvas to send them into a mind map.
It never reads the clipboard: it takes the text PDF++ hands over when copying finishes, so it also works on iPad.
Written by Claude in 2026-12 for HaleCapra; see README and CHANGELOG.
*/

const obsidian = require("obsidian");

const DEFAULT_SETTINGS = {
  folder: "PDF Cards",
  sourceRoot: "",   // 书在这下面时，卡片文件夹照着书的位置分（项目/书名）；留空 = 只用书所在的文件夹名
  auto: true,
  renameByTitle: true,   // 填了标题后，卡片文件名跟着改成「p页码 标题」
};

// ---------- 纯函数（不依赖 Obsidian，可单独测试） ----------

/** 从 PDF++ 复制出来的文字里找出 PDF 链接。返回 { linkpath, subpath, display, embed } 或 null。 */
function parsePdfLink(text) {
  if (!text) return null;
  let m = text.match(/(!?)\[\[([^\]|#]+?\.pdf)#([^\]|]+)(?:\|([^\]]*))?\]\]/i);
  if (m) return { embed: m[1] === "!", linkpath: m[2].trim(), subpath: m[3].trim(), display: (m[4] || "").trim() };
  m = text.match(/(!?)\[([^\]]*)\]\(<?([^)#>]+?\.pdf)#([^)>]+)>?\)/i);
  if (m) {
    let p = m[3], s = m[4];
    try { p = decodeURIComponent(p); } catch (e) {}
    try { s = decodeURIComponent(s); } catch (e) {}
    return { embed: m[1] === "!", linkpath: p.trim(), subpath: s.trim(), display: (m[2] || "").trim() };
  }
  return null;
}

/** 解析 #page=5&selection=…&color=red 这样的子路径。 */
function parseSubpath(subpath) {
  const out = { page: null, kind: null, color: "", rect: null };
  const params = new URLSearchParams(subpath || "");
  const page = parseInt(params.get("page"));
  if (Number.isFinite(page) && page > 0) out.page = page;
  out.color = (params.get("color") || "").trim();
  if (params.has("rect")) {
    const r = params.get("rect").split(",").map(Number);
    if (r.length === 4 && r.every(Number.isFinite)) { out.rect = r; out.kind = "框选"; }
  }
  if (!out.kind && (params.has("selection") || params.has("annotation"))) out.kind = "文字";
  return out;
}

/** 从「> (链接)\n> 文字」这类复制格式里把引用的文字拿出来（接不到 PDF++ 的原始文字时的后备）。 */
function quoteTextFromCopied(text) {
  const lines = String(text || "").split(/\r?\n/).map((l) => l.replace(/^(>\s?)+/, "").trim());
  return lines.filter((l) => l && !/\[\[[^\]]+\.pdf#/i.test(l) && !/\]\([^)]+\.pdf#/i.test(l) && !/^\[!/.test(l)).join(" ").trim();
}

function sanitizeName(s) {
  return String(s || "").replace(/[\\/:*?"<>|#^\[\]\r\n\t]+/g, " ").replace(/\s+/g, " ").replace(/^[.\s]+|[.\s]+$/g, "").trim();
}

function cardBaseName(page, kind, text) {
  const snippet = sanitizeName(text).slice(0, 18);
  const p = "p" + String(page).padStart(4, "0");
  return snippet ? `${p} ${snippet}` : `${p} ${kind}`;
}

/** 卡片放哪个子文件夹：书在 sourceRoot 下面就照搬它的项目路径，否则用它所在文件夹的名字；最后一级是书名。 */
function bookSubfolder(pdfPath, sourceRoot) {
  const parts = String(pdfPath).split("/");
  const book = sanitizeName(parts.pop().replace(/\.pdf$/i, "")) || "未命名";
  const root = String(sourceRoot || "").replace(/^\/+|\/+$/g, "");
  let dirs = [];
  const dir = parts.join("/");
  if (root && (dir === root || dir.startsWith(root + "/"))) dirs = dir.slice(root.length).split("/").filter(Boolean);
  else if (parts.length) dirs = [parts[parts.length - 1]];
  return [...dirs.map((d) => sanitizeName(d) || "未命名"), book].join("/");
}

const COLOR_ALIASES = { "黄": "yellow", "黄色": "yellow", "红": "red", "红色": "red", "蓝": "note", "蓝色": "note", "紫": "important", "紫色": "important", "无": "", "无色": "", "透明": "" };

/** 把子路径里的颜色换掉（color 为空就去掉颜色）。 */
function setSubpathColor(subpath, color) {
  const kept = String(subpath || "").split("&").filter((kv) => kv && !/^color=/i.test(kv));
  if (color) kept.push("color=" + color);
  return kept.join("&");
}

const RECT_CSS = `
.pdf-toolbar.pdf-cards-rect-edit { all: initial; position: absolute; z-index: 70; box-sizing: border-box; display: block;
  border: 2px solid var(--interactive-accent); pointer-events: none; touch-action: none; }
.pdf-cards-rect-edit .pdf-cards-rect-handle { position: absolute; width: 32px; height: 32px; margin: -16px 0 0 -16px;
  display: flex; align-items: center; justify-content: center; pointer-events: auto; touch-action: none; cursor: pointer; }
.pdf-cards-rect-edit .pdf-cards-rect-handle::after { content: ""; width: 12px; height: 12px; border-radius: 50%;
  background: #fff; border: 2px solid var(--interactive-accent); box-shadow: 0 1px 3px rgba(0,0,0,.3); }
.pdf-cards-rect-edit .pdf-cards-rect-bar { position: absolute; left: 0; top: 100%; margin-top: 18px; display: flex; align-items: center; gap: 10px;
  padding: 6px 10px; background: var(--background-primary); border: 1px solid var(--background-modifier-border); border-radius: 8px;
  box-shadow: 0 2px 8px rgba(0,0,0,.2); pointer-events: auto; touch-action: none; white-space: nowrap;
  font: 13px var(--font-interface); color: var(--text-normal); }
.pdf-cards-rect-edit .pdf-cards-rect-color { width: 24px; height: 24px; border-radius: 50%; cursor: pointer; }
.pdf-cards-rect-edit .pdf-cards-rect-btn { padding: 2px 8px; border-radius: 6px; cursor: pointer; background: var(--background-modifier-hover); }
.pdf-cards-rect-edit .pdf-cards-rect-del { color: var(--text-error); }
.pdf-cards-rect-edit .pdf-cards-rect-done { background: var(--interactive-accent); color: var(--text-on-accent); }
.pdf-toolbar.pdf-cards-rect-edit.pdf-cards-text-menu { border: none; }
.pdf-cards-text-menu .pdf-cards-rect-bar { margin-top: 6px; }
`;

/** 卡片编号：一张卡一辈子不变，改名、挪位置后画布还能靠它认出这张卡。 */
function newCardId() { return "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

const yamlStr = (s) => JSON.stringify(String(s ?? ""));

function buildCardContent(c) {
  const src = `[[${c.pdfPath}#${c.subpath}]]`;
  const shown = `[[${c.pdfPath}#${c.subpath}|${c.bookName}, p.${c.page}]]`;
  const fm = [
    "---",
    "卡片: true",
    `卡片编号: ${c.id || newCardId()}`,
    `标题: ""`,
    `书: ${yamlStr(`[[${c.pdfPath}|${c.bookName}]]`)}`,
    `页: ${c.page}`,
    `类型: ${c.kind}`,
    `颜色: ${yamlStr(c.color || "")}`,
    "tags: []",
    `分组: ""`,
    "送脑图: false",
    "已进脑图: false",
    `来源: ${yamlStr(src)}`,
    `建卡时间: ${c.created}`,
    "---",
    "",
  ];
  const body = [];
  if (c.kind === "框选") {
    body.push(`!${src}`, "");
  } else {
    const q = String(c.text || "").split(/\r?\n/).map((l) => "> " + l).join("\n");
    body.push(q || "> ", "");
  }
  body.push(shown, "", "## 批注", "", "");
  return fm.join("\n") + body.join("\n");
}

function localIso(d) {
  const z = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}:${z(d.getSeconds())}`;
}

// ---------- 插件 ----------

class PdfCardsPlugin extends obsidian.Plugin {
  async onload() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
    this.lastArgs = null;      // PDF++ 最近一次生成复制文字时的原始信息
    this.lastMade = { key: "", at: 0 };
    this.undoHold = new Map();     // 刚用「删除」按钮删掉、还能撤销的卡片：路径 → 到几点为止
    this.renameTimers = new Map();
    this.unpatch = [];

    this.addSettingTab(new PdfCardsSettingTab(this.app, this));

    this.addCommand({
      id: "card-from-clipboard",
      name: "从剪贴板建卡（先在 PDF 里用 PDF++ 复制链接）",
      callback: async () => {
        let clip = "";
        try { clip = await navigator.clipboard.readText(); } catch (e) {}
        const f = await this.createCardFromCopied(clip, null);
        if (!f) new obsidian.Notice("PDF 卡片：剪贴板里没有 PDF++ 的选字或框选链接。", 6000);
      },
    });
    this.addCommand({
      id: "toggle-auto",
      name: "开关：PDF++ 摘录后自动建卡",
      callback: async () => {
        this.settings.auto = !this.settings.auto;
        await this.saveData(this.settings);
        new obsidian.Notice("PDF 卡片：自动建卡已" + (this.settings.auto ? "打开" : "关闭"), 4000);
      },
    });
    this.addCommand({
      id: "send-to-excalidraw",
      name: "把勾选的卡片送进脑图（先切到 Excalidraw 画布）",
      callback: () => this.sendToExcalidraw().catch((e) => { console.error("[pdf-cards]", e); new obsidian.Notice("PDF 卡片：送脑图出错：" + (e?.message || e), 8000); }),
    });
    this.addCommand({
      id: "refresh-canvas",
      name: "刷新当前脑图里的卡片（先切到 Excalidraw 画布）",
      callback: () => this.refreshCanvas().catch((e) => { console.error("[pdf-cards]", e); new obsidian.Notice("PDF 卡片：刷新出错：" + (e?.message || e), 8000); }),
    });
    this.registerEvent(this.app.metadataCache.on("deleted", (file, prev) => { this.onCardDeleted(file, prev).catch((e) => console.error("[pdf-cards]", e)); }));
    this.registerEvent(this.app.workspace.on("active-leaf-change", () => { window.setTimeout(() => { this.flushRemovals().then(() => this.flushSends()).catch((e) => console.error("[pdf-cards]", e)); }, 1500); }));
    this.addRibbonIcon("send", "PDF 卡片：把勾选的卡片送进当前脑图", () => this.sendToExcalidraw().catch((e) => { console.error("[pdf-cards]", e); new obsidian.Notice("PDF 卡片：送脑图出错：" + (e?.message || e), 8000); }));
    this.addCommand({
      id: "open-table",
      name: "打开卡片表",
      callback: async () => {
        const f = this.app.vault.getAbstractFileByPath(obsidian.normalizePath(this.settings.folder + "/卡片表.base"));
        if (f) await this.app.workspace.getLeaf(true).openFile(f);
        else new obsidian.Notice("PDF 卡片：没找到卡片表。", 5000);
      },
    });

    // 在卡片表里改「颜色」，卡片里的链接跟着改，PDF 上的高亮/框也就换了颜色
    this.colorBusy = new Set();
    this.registerEvent(this.app.metadataCache.on("changed", (file, _data, cache) => {
      this.syncCardColor(file, cache).catch((e) => console.error("[pdf-cards]", e));
      this.scheduleRename(file);
    }));
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
      let hit = false;
      for (const key of ["pendingSends", "pendingRemovals"]) for (const p of this.settings[key] || []) {
        if (p.card === oldPath) { p.card = file.path; hit = true; }
        if (p.canvas === oldPath) { p.canvas = file.path; hit = true; }
      }
      if (this.settings.lastCanvas === oldPath) { this.settings.lastCanvas = file.path; hit = true; }
      if (hit) this.saveData(this.settings);
    }));

    this.app.workspace.onLayoutReady(() => this.hookPdfPlus(0));
    if (obsidian.Platform.isMobile) this.keepSelectionForPalette();
    this.setupRectEdit();
  }

  // ---------- 改框：点一下框的边线，拖圆点改大小，点色块改颜色 ----------

  setupRectEdit() {
    this.rectEdit = null;
    const st = document.head.createEl("style", { text: RECT_CSS });
    this.register(() => { st.remove(); this.closeRectEdit(); });
    let down = null;
    this.registerDomEvent(document, "pointerdown", (e) => { down = { x: e.clientX, y: e.clientY, at: Date.now() }; }, true);
    this.registerDomEvent(document, "pointerup", (e) => {
      const d = down; down = null;
      if (!d || Date.now() - d.at > 600 || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 8) return;   // 拖动、长按都不算「点一下」
      const t = e.target;
      if (t && t.closest && t.closest(".pdf-cards-rect-edit")) return;
      if (!t || !t.closest || !t.closest(".pdf-container")) { return; }
      const el = this.rectAtPoint(e.clientX, e.clientY, e.pointerType === "mouse" ? 6 : 16);
      if (el) { this.openRectEdit(el).catch((err) => console.error("[pdf-cards]", err)); return; }
      const hl = t.closest(".pdf-plus-backlink-selection") ||
        document.elementsFromPoint(e.clientX, e.clientY).find((n) => n.classList && n.classList.contains("pdf-plus-backlink-selection"));
      if (hl) this.openTextMenu(hl);
      else this.closeRectEdit();
    }, true);
    this.registerDomEvent(document, "keydown", (e) => { if (e.key === "Escape") this.closeRectEdit(); });
  }

  /** 这个点是不是落在某个框的边线附近（tol 像素以内）。 */
  rectAtPoint(x, y, tol) {
    let best = null, bestArea = Infinity;
    for (const el of document.querySelectorAll(".pdf-plus-backlink-highlight-layer .pdf-plus-backlink-fit-r")) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (x < r.left - tol || x > r.right + tol || y < r.top - tol || y > r.bottom + tol) continue;
      const inner = x > r.left + tol && x < r.right - tol && y > r.top + tol && y < r.bottom - tol;
      if (inner) continue;
      const area = r.width * r.height;
      if (area < bestArea) { best = el; bestArea = area; }
    }
    return best;
  }

  /** 找出某本 PDF 某页上、位置是 rect 的那张框选卡片。 */
  findRectCard(pdf, pageNo, rect) {
    const root = obsidian.normalizePath(this.settings.folder) + "/";
    for (const f of this.app.vault.getMarkdownFiles()) {
      if (!f.path.startsWith(root)) continue;
      const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
      if (!fm || fm["卡片"] !== true) continue;
      const m = String(fm["来源"] || "").match(/\[\[([^\]|#]+?\.pdf)#([^\]|]+)\]\]/i);
      if (!m) continue;
      const sp = parseSubpath(m[2]);
      if (sp.page !== pageNo || !sp.rect) continue;
      if (this.app.metadataCache.getFirstLinkpathDest(m[1], f.path)?.path !== pdf.path) continue;
      if (sp.rect.every((v, i) => Math.abs(v - rect[i]) <= 1.5)) return { file: f, rectStr: new URLSearchParams(m[2]).get("rect"), color: sp.color };
    }
    return null;
  }

  /** 找出某本 PDF 某页上、选区是 sel（"起始块,偏移,结束块,偏移"）的那张文字卡片。 */
  findSelCard(pdf, pageNo, sel) {
    const root = obsidian.normalizePath(this.settings.folder) + "/";
    for (const f of this.app.vault.getMarkdownFiles()) {
      if (!f.path.startsWith(root)) continue;
      const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
      if (!fm || fm["卡片"] !== true) continue;
      const m = String(fm["来源"] || "").match(/\[\[([^\]|#]+?\.pdf)#([^\]|]+)\]\]/i);
      if (!m) continue;
      const params = new URLSearchParams(m[2]);
      if (parseInt(params.get("page")) !== pageNo || params.get("selection") !== sel) continue;
      if (this.app.metadataCache.getFirstLinkpathDest(m[1], f.path)?.path !== pdf.path) continue;
      return { file: f, color: (params.get("color") || "").trim() };
    }
    return null;
  }

  /** 点一下文字高亮：在它下面出一排按钮（改色、批注、删除）。 */
  openTextMenu(el) {
    this.closeRectEdit();
    const pageEl = el.closest(".page[data-page-number]");
    const child = this.app.plugins?.plugins?.["pdf-plus"]?.lib?.getPDFViewerChildAssociatedWithNode?.(el);
    const pdf = child?.file, sel = el.dataset.backlinkId;
    if (!pageEl || !pdf || !sel) return;
    const card = this.findSelCard(pdf, +pageEl.dataset.pageNumber, sel);
    if (!card) return;                       // 不是卡片的高亮（别的笔记里的链接），不管
    const pr = pageEl.getBoundingClientRect(), r = el.getBoundingClientRect();
    const box = pageEl.createDiv({ cls: "pdf-toolbar pdf-cards-rect-edit pdf-cards-text-menu" });
    const leftPct = ((r.left - pr.left) / pr.width) * 100;
    box.setCssStyles({ left: leftPct + "%", top: ((r.bottom - pr.top) / pr.height) * 100 + "%", width: "0", height: "0" });
    box.addEventListener("touchstart", (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
    const ed = (this.rectEdit = { box, card });
    const bar = this.buildBar(box, ed, null);
    if (leftPct > 50) bar.setCssStyles({ left: "auto", right: "0" });
  }

  /** 框和文字高亮共用的一排按钮：色块、批注、删除、完成。 */
  buildBar(box, ed, paint) {
    const bar = box.createDiv({ cls: "pdf-cards-rect-bar" });
    const colors = this.app.plugins?.plugins?.["pdf-plus"]?.settings?.colors || {};
    for (const name of Object.keys(colors)) {
      const dot = bar.createDiv({ cls: "pdf-cards-rect-color" });
      dot.style.backgroundColor = colors[name];
      dot.addEventListener("pointerup", async (e) => {
        e.stopPropagation();
        if (paint) paint(name);
        ed.card.color = name.toLowerCase();
        await this.app.fileManager.processFrontMatter(ed.card.file, (fm) => { fm["颜色"] = name.toLowerCase(); });   // 链接由 syncCardColor 跟着改
        if (!paint) this.closeRectEdit();    // 文字高亮会被 PDF++ 重画，菜单收起
      });
    }
    const btn = (text, cls, fn) => {
      const b = bar.createDiv({ cls: "pdf-cards-rect-btn " + cls, text });
      b.addEventListener("pointerup", (e) => { e.stopPropagation(); Promise.resolve(fn()).catch((err) => { console.error("[pdf-cards]", err); new obsidian.Notice("PDF 卡片：出错：" + (err?.message || err), 6000); }); });
    };
    btn("送脑图", "", () => { const f = ed.card.file; this.closeRectEdit(); this.pickCanvasAndSend(f); });
    btn("批注", "", async () => { const f = ed.card.file; this.closeRectEdit(); await this.app.workspace.getLeaf("tab").openFile(f); });
    btn("删除", "pdf-cards-rect-del", async () => { const f = ed.card.file; this.closeRectEdit(); await this.deleteCardWithUndo(f); });
    btn("完成", "pdf-cards-rect-done", () => this.closeRectEdit());
    return bar;
  }

  closeRectEdit() {
    const ed = this.rectEdit;
    if (!ed) return;
    this.rectEdit = null;
    ed.box.remove();
  }

  async openRectEdit(el) {
    this.closeRectEdit();
    const pageEl = el.closest(".page[data-page-number]");
    const pp = this.app.plugins?.plugins?.["pdf-plus"];
    const child = pp?.lib?.getPDFViewerChildAssociatedWithNode?.(el);
    const pdf = child?.file;
    if (!pageEl || !pdf) return;
    const pageNo = +pageEl.dataset.pageNumber;
    const pv = child.getPage(pageNo);
    const view = pv?.pdfPage?.view;
    if (!view) return;
    if ((pv.viewport?.rotation || 0) % 360 !== 0) { new obsidian.Notice("PDF 卡片：旋转过的页面暂时不能改框。", 5000); return; }
    const [vx0, vy0, vx1, vy1] = view, W = vx1 - vx0, H = vy1 - vy0;
    const pct = (k) => parseFloat(el.style[k]) / 100;
    // 框在页面里的位置，用 0~1 的比例记（左、上、右、下）
    const fr = { l: pct("left"), t: pct("top"), r: pct("left") + pct("width"), b: pct("top") + pct("height") };
    const toPdf = (f) => [vx0 + f.l * W, vy1 - f.b * H, vx0 + f.r * W, vy1 - f.t * H];
    const card = this.findRectCard(pdf, pageNo, toPdf(fr));
    if (!card) { new obsidian.Notice("PDF 卡片：没找到这个框对应的卡片。", 4000); return; }

    const box = pageEl.createDiv({ cls: "pdf-toolbar pdf-cards-rect-edit" });
    const ed = (this.rectEdit = { box, card, fr });
    const place = () => box.setCssStyles({ left: fr.l * 100 + "%", top: fr.t * 100 + "%", width: (fr.r - fr.l) * 100 + "%", height: (fr.b - fr.t) * 100 + "%" });
    const paint = (name) => { const c = this.pdfPlusColor(name); box.style.borderColor = c || "var(--interactive-accent)"; };
    place(); paint(card.color);
    box.addEventListener("touchstart", (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });   // iPad：拖圆点时页面别跟着滚

    const MIN = 0.01;
    const HANDLES = { nw: [0, 0], n: [50, 0], ne: [100, 0], e: [100, 50], se: [100, 100], s: [50, 100], sw: [0, 100], w: [0, 50] };
    for (const [name, [hx, hy]] of Object.entries(HANDLES)) {
      const h = box.createDiv({ cls: "pdf-cards-rect-handle" });
      h.setCssStyles({ left: hx + "%", top: hy + "%" });
      h.addEventListener("pointerdown", (e) => {
        e.preventDefault(); e.stopPropagation();
        try { h.setPointerCapture(e.pointerId); } catch (err) {}
        const pr = pageEl.getBoundingClientRect();
        const move = (ev) => {
          const fx = Math.min(1, Math.max(0, (ev.clientX - pr.left) / pr.width));
          const fy = Math.min(1, Math.max(0, (ev.clientY - pr.top) / pr.height));
          if (name.includes("w")) fr.l = Math.min(fx, fr.r - MIN);
          if (name.includes("e")) fr.r = Math.max(fx, fr.l + MIN);
          if (name.includes("n")) fr.t = Math.min(fy, fr.b - MIN);
          if (name.includes("s")) fr.b = Math.max(fy, fr.t + MIN);
          place();
        };
        const up = () => {
          h.removeEventListener("pointermove", move); h.removeEventListener("pointerup", up); h.removeEventListener("pointercancel", up);
          this.commitRect(ed, toPdf(fr)).catch((err) => { console.error("[pdf-cards]", err); new obsidian.Notice("PDF 卡片：改框出错：" + (err?.message || err), 6000); });
        };
        h.addEventListener("pointermove", move); h.addEventListener("pointerup", up); h.addEventListener("pointercancel", up);
      });
    }

    const bar = this.buildBar(box, ed, paint);
    if (fr.l > 0.5) bar.setCssStyles({ left: "auto", right: "0" });
  }

  /** 把新位置写回卡片：卡片里所有 rect=旧 都换成 rect=新，PDF 上的框跟着变。 */
  async commitRect(ed, rect) {
    const next = rect.map((v) => Math.round(v)).join(",");
    const prev = ed.card.rectStr;
    if (!prev || next === prev) return;
    await this.app.vault.process(ed.card.file, (text) => text.split("rect=" + prev).join("rect=" + next));
    ed.card.rectStr = next;
  }

  /** 只在 iPad/手机上：手指或笔点调色板的颜色时，系统可能先把选中的文字取消掉，PDF++ 就拿不到文字。
      这里记住 PDF 里最近一次选中的范围，点颜色的那一刻如果选区空了（10 秒内），就先恢复它。 */
  keepSelectionForPalette() {
    this.lastRange = null;
    this.registerDomEvent(document, "selectionchange", () => {
      const sel = document.getSelection();
      if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return;
      const r = sel.getRangeAt(0);
      const el = r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement;
      if (el && el.closest(".pdf-container .textLayer")) this.lastRange = { range: r.cloneRange(), at: Date.now() };
    });
    const restore = (evt) => {
      const t = evt.target;
      if (!t || !t.closest || !t.closest(".pdf-plus-color-palette-item")) return;
      const saved = this.lastRange;
      if (!saved || Date.now() - saved.at > 10000) return;
      const sel = document.getSelection();
      if (!sel || (sel.rangeCount > 0 && !sel.isCollapsed)) return;
      if (!saved.range.startContainer.isConnected || !saved.range.endContainer.isConnected) return;
      try { sel.removeAllRanges(); sel.addRange(saved.range); } catch (e) {}
    };
    this.registerDomEvent(document, "pointerdown", restore, true);
    this.registerDomEvent(document, "pointerup", restore, true);
  }

  onunload() {
    for (const undo of this.unpatch.splice(0)) { try { undo(); } catch (e) {} }
  }

  /** 接住 PDF++ 的复制动作。PDF++ 可能比我们晚加载，所以找不到就过一会儿再试。 */
  hookPdfPlus(attempt) {
    const copyLink = this.app.plugins?.plugins?.["pdf-plus"]?.lib?.copyLink;
    if (!copyLink || typeof copyLink.onCopyFinish !== "function") {
      if (attempt < 20) this.hookTimer = window.setTimeout(() => this.hookPdfPlus(attempt + 1), 1500);
      else console.warn("[pdf-cards] 没找到 PDF++，自动建卡不可用。");
      return;
    }
    if (copyLink.__pdfCardsHooked) return;
    const self = this;
    const origGet = copyLink.getTextToCopy;
    const origFinish = copyLink.onCopyFinish;
    const undo = [];
    // PDF++ 是「先写剪贴板，写成功了才调用 onCopyFinish」。剪贴板写不进去时（iPad 上不在点按的那一瞬间就会被系统拒绝，
    // 例如「写进 PDF 文件」那条路要等 300 毫秒），onCopyFinish 永远不来，卡片也就没建。
    // 所以对「真的在复制摘录」的三个入口做个保险：复制文字一生成就记下来，过一会儿 onCopyFinish 还没来，就自己建卡。
    for (const name of ["copyLinkToSelection", "copyLinkToAnnotation", "copyLinkToAnnotationWithGivenTextAndFile"]) {
      const orig = copyLink[name];
      if (typeof orig !== "function") continue;
      copyLink[name] = function (...a) {
        self.copyArmedUntil = Date.now() + 4000;
        return orig.apply(this, a);
      };
      undo.push(() => { copyLink[name] = orig; });
    }
    if (typeof origGet === "function") {
      copyLink.getTextToCopy = function (child, copyFormat, displayTextFormat, file, page, subpath, text, color, ...rest) {
        let args = null;
        try { args = self.lastArgs = { path: file?.path, page, subpath, text: text || "", color: color || "", at: Date.now() }; } catch (e) {}
        const out = origGet.call(this, child, copyFormat, displayTextFormat, file, page, subpath, text, color, ...rest);
        try {
          if (self.settings.auto && args && Date.now() < (self.copyArmedUntil || 0) && typeof out === "string") {
            self.copyArmedUntil = 0;
            const token = (self.fallbackToken = { text: out, done: false });
            window.setTimeout(() => {
              if (token.done || !self.settings.auto) return;
              token.done = true;
              self.createCardFromCopied(out, args).catch((e) => console.error("[pdf-cards]", e));
            }, 900);
          }
        } catch (e) {}
        return out;
      };
    }
    copyLink.onCopyFinish = function (text, ...rest) {
      const r = origFinish.call(this, text, ...rest);
      if (self.fallbackToken && self.fallbackToken.text === text) self.fallbackToken.done = true;
      if (self.settings.auto) {
        const args = self.lastArgs; self.lastArgs = null;
        window.setTimeout(() => self.createCardFromCopied(text, args).catch((e) => console.error("[pdf-cards]", e)), 0);
      }
      return r;
    };
    copyLink.__pdfCardsHooked = true;
    this.unpatch.push(() => {
      for (const u of undo) u();
      if (typeof origGet === "function") copyLink.getTextToCopy = origGet;
      copyLink.onCopyFinish = origFinish;
      delete copyLink.__pdfCardsHooked;
      if (this.hookTimer) window.clearTimeout(this.hookTimer);
    });
  }

  /** 标题改了：停手 3 秒后把文件名改成「p页码 标题」。标题空着就不动。 */
  scheduleRename(file) {
    if (!this.settings.renameByTitle || !file || file.extension !== "md") return;
    if (!file.path.startsWith(obsidian.normalizePath(this.settings.folder) + "/")) return;
    const old = this.renameTimers.get(file.path);
    if (old) window.clearTimeout(old);
    this.renameTimers.set(file.path, window.setTimeout(() => {
      this.renameTimers.delete(file.path);
      this.renameByTitle(file).catch((e) => console.error("[pdf-cards]", e));
    }, 3000));
  }

  async renameByTitle(file) {
    if (!this.app.vault.getAbstractFileByPath(file.path)) return;
    const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
    if (!fm || fm["卡片"] !== true) return;
    const title = sanitizeName(fm["标题"]).slice(0, 40);
    const page = parseInt(fm["页"]);
    if (!title || !Number.isFinite(page)) return;
    const base = `p${String(page).padStart(4, "0")} ${title}`;
    if (file.basename === base || new RegExp("^" + base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + " \\d+$").test(file.basename)) return;
    const dir = file.parent.path;
    let path = `${dir}/${base}.md`, n = 2;
    while (this.app.vault.getAbstractFileByPath(path)) path = `${dir}/${base} ${n++}.md`;
    await this.app.fileManager.renameFile(file, path);
  }

  /** 用户填的颜色 → PDF++ 认的颜色名（小写）。认不出来返回 null。 */
  normalizeColor(v) {
    const raw = String(v ?? "").trim();
    if (!raw) return "";
    if (raw in COLOR_ALIASES) return COLOR_ALIASES[raw];
    const names = Object.keys(this.app.plugins?.plugins?.["pdf-plus"]?.settings?.colors || {}).map((c) => c.toLowerCase());
    return names.includes(raw.toLowerCase()) ? raw.toLowerCase() : null;
  }

  async syncCardColor(file, cache) {
    if (!file || file.extension !== "md" || this.colorBusy.has(file.path)) return;
    if (!file.path.startsWith(obsidian.normalizePath(this.settings.folder) + "/")) return;
    const fm = cache?.frontmatter;
    if (!fm || fm["卡片"] !== true) return;
    const m = String(fm["来源"] || "").match(/\[\[([^\]|#]+?\.pdf)#([^\]|]+)\]\]/i);
    if (!m) return;
    const want = this.normalizeColor(fm["颜色"]);
    if (want === null) return;                       // 不认识的颜色名：不动
    const cur = (new URLSearchParams(m[2]).get("color") || "").toLowerCase();
    const typed = String(fm["颜色"] ?? "").trim();
    if (want === cur && typed === want) return;
    this.colorBusy.add(file.path);
    try {
      if (want !== cur) {
        const oldRef = `${m[1]}#${m[2]}`, newRef = `${m[1]}#${setSubpathColor(m[2], want)}`;
        await this.app.vault.process(file, (text) => text.split(oldRef).join(newRef));
      }
      if (typed !== want) await this.app.fileManager.processFrontMatter(file, (f) => { f["颜色"] = want; });
      if (want !== cur) new obsidian.Notice(`PDF 卡片：颜色改成了${want || "无色"}`, 2500);
    } finally {
      window.setTimeout(() => this.colorBusy.delete(file.path), 800);
    }
  }

  async ensureFolder(path) {
    const parts = obsidian.normalizePath(path).split("/");
    let cur = "";
    for (const p of parts) {
      cur = cur ? cur + "/" + p : p;
      if (!this.app.vault.getAbstractFileByPath(cur)) {
        try { await this.app.vault.createFolder(cur); } catch (e) { /* 已存在 */ }
      }
    }
  }

  /** copied = PDF++ 复制出来的文字；args = PDF++ 生成它时的原始信息（可能没有）。 */
  async createCardFromCopied(copied, args) {
    const link = parsePdfLink(copied);
    if (!link) return null;
    const sp = parseSubpath(link.subpath);
    if (!sp.page || !sp.kind) return null;            // 只是页码链接，不算摘录
    const pdf = this.app.metadataCache.getFirstLinkpathDest(link.linkpath, "");
    if (!pdf) { new obsidian.Notice("PDF 卡片：找不到 PDF：" + link.linkpath, 6000); return null; }

    const key = pdf.path + "#" + link.subpath;
    const now = Date.now();
    if (this.lastMade.key === key && now - this.lastMade.at < 3000) return null;   // 防止同一次复制建两张
    this.lastMade = { key, at: now };

    let text = "";
    if (sp.kind === "文字") {
      if (args && args.path === pdf.path && now - args.at < 5000 && args.text) text = args.text;
      else text = quoteTextFromCopied(copied);
    }

    const root = obsidian.normalizePath(this.settings.folder);
    const folder = obsidian.normalizePath(`${root}/${bookSubfolder(pdf.path, this.settings.sourceRoot)}`);
    await this.ensureFolder(folder);

    // 同一处摘录已经有卡片了，就不再建
    const src = `[[${pdf.path}#${link.subpath}]]`;
    for (const f of this.app.vault.getMarkdownFiles()) {
      if (!f.path.startsWith(root + "/")) continue;
      if (this.app.metadataCache.getFileCache(f)?.frontmatter?.["来源"] === src) {
        new obsidian.Notice("PDF 卡片：这一处已经有卡片了：" + f.basename, 4000);
        return f;
      }
    }

    const base = cardBaseName(sp.page, sp.kind, text);
    let path = `${folder}/${base}.md`, n = 2;
    while (this.app.vault.getAbstractFileByPath(path)) path = `${folder}/${base} ${n++}.md`;

    const content = buildCardContent({
      pdfPath: pdf.path, bookName: pdf.basename, subpath: link.subpath,
      page: sp.page, kind: sp.kind, color: sp.color, text, created: localIso(new Date()),
    });
    const file = await this.app.vault.create(path, content);
    new obsidian.Notice(`已建卡：${file.basename}`, 3500);
    return file;
  }

  // ---------- 送进 Excalidraw ----------

  pendingCards() {
    const root = obsidian.normalizePath(this.settings.folder) + "/";
    const out = [];
    for (const f of this.app.vault.getMarkdownFiles()) {
      if (!f.path.startsWith(root)) continue;
      const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
      if (fm && fm["卡片"] === true && fm["送脑图"] === true) out.push({ file: f, fm });
    }
    out.sort((a, b) => String(a.fm["书"]).localeCompare(String(b.fm["书"])) || (a.fm["页"] || 0) - (b.fm["页"] || 0) || a.file.basename.localeCompare(b.file.basename));
    return out;
  }

  pdfPlusColor(name) {
    const colors = this.app.plugins?.plugins?.["pdf-plus"]?.settings?.colors || {};
    const k = Object.keys(colors).find((c) => c.toLowerCase() === String(name || "").toLowerCase());
    return k ? colors[k] : null;
  }

  async sendToExcalidraw() {
    const say = (m) => new obsidian.Notice("PDF 卡片：" + m, 7000);
    const ea = window.ExcalidrawAutomate;
    if (!ea) { say("没找到 Excalidraw 插件。"); return; }
    ea.reset();
    ea.setView("active");
    if (!ea.targetView) { say("请先切到一张 Excalidraw 画布，再运行这个命令。"); return; }
    const cards = this.pendingCards();
    if (!cards.length) { say("没有勾了「送脑图」的卡片。先在卡片表里勾选。"); return; }
    const r = await this.sendCardsToView(ea, cards, this.dropPos(ea.targetView));
    if (!r.done) { say("没有卡片能放进去。"); return; }
    say(`送进去 ${r.done} 张卡片` + (r.ink ? `，带 ${r.ink} 笔手写。` : "。"));
  }

  /** 这次该放在画布的哪里：用户最后点过的位置；连着送几张而没再点别处时，接在上一张下面。 */
  dropPos(view) {
    const p = view.currentPosition || { x: 0, y: 0 };
    const last = this.lastDrop;
    if (last && last.canvas === view.file?.path && last.x === p.x && last.y === p.y) return { x: p.x, y: last.nextY, base: p };
    return { x: p.x, y: p.y, base: p };
  }

  /** 把 cards（[{file, fm}]）放进 ea 当前对着的画布，从 start 开始往下排。 */
  async sendCardsToView(ea, cards, start) {
    const COL_W = 420, GAP = 36, PER_COL = 6;
    let x = start.x, y = start.y, inCol = 0, done = 0, inkTotal = 0;
    const sent = [];

    for (const { file, fm } of cards) {
      const m = String(fm["来源"] || "").match(/\[\[([^\]|#]+?\.pdf)#([^\]|]+)/i);
      if (!m) continue;
      const pdf = this.app.metadataCache.getFirstLinkpathDest(m[1], file.path);
      if (!pdf) continue;
      const sp = parseSubpath(m[2]);
      const linkBody = `${pdf.path}#${m[2]}`;
      let h = 120;
      const had = new Set(Object.keys(ea.elementsDict));
      try {
        if (sp.kind === "框选" && sp.rect) {
          const r = await this.addRectCard(ea, pdf, sp, linkBody, x, y);
          h = r.height; inkTotal += r.ink;
        } else {
          h = await this.addTextCard(ea, file, fm, sp, linkBody, x, y, COL_W - 60);
        }
      } catch (e) {
        console.error("[pdf-cards] 卡片没放进去", file.path, e);
        continue;
      }
      const cardId = String(fm["卡片编号"] || "") || newCardId();   // 老卡片没有编号的，这时补一个
      this.markCard(ea, had, file, sp, cardId);
      sent.push({ file, cardId }); done++;
      y += h + GAP; inCol++;
      if (inCol >= PER_COL) { inCol = 0; y = start.y; x += COL_W; }
    }

    if (!done) return { done: 0, ink: 0 };
    await ea.addElementsToView(false, true, true);
    if (start.base) this.lastDrop = { canvas: ea.targetView.file?.path, x: start.base.x, y: start.base.y, nextY: y };
    const canvas = ea.targetView.file;
    for (const { file: f, cardId } of sent) {
      await this.app.fileManager.processFrontMatter(f, (fm) => {
        fm["送脑图"] = false; fm["已进脑图"] = true;
        if (!fm["卡片编号"]) fm["卡片编号"] = cardId;
        if (canvas) {                                   // 记下进了哪张画布，删卡片时好去那里一起删
          const link = `[[${canvas.path}]]`;
          const list = Array.isArray(fm["脑图"]) ? fm["脑图"] : (fm["脑图"] ? [fm["脑图"]] : []);
          if (!list.includes(link)) list.push(link);
          fm["脑图"] = list;
        }
      });
    }
    return { done, ink: inkTotal };
  }

  // ---------- 一张卡片想送到哪张画布就送到哪张：点「送脑图」→ 挑画布 ----------

  isCanvasFile(f) {
    const ex = this.app.plugins?.plugins?.["obsidian-excalidraw-plugin"];
    try { if (ex && typeof ex.isExcalidrawFile === "function") return !!ex.isExcalidrawFile(f); } catch (e) {}
    return f.extension === "excalidraw" || /\.excalidraw\.md$/i.test(f.name);
  }

  /** 可以送去的画布：开着的排最前，然后是上次送过的，再按最近修改排。 */
  canvasChoices() {
    const open = new Set(this.excalidrawViews().map((v) => v.file.path));
    const lastUsed = this.settings.lastCanvas;
    const rank = (f) => (open.has(f.path) ? 0 : f.path === lastUsed ? 1 : 2);
    return this.app.vault.getFiles().filter((f) => this.isCanvasFile(f))
      .sort((a, b) => rank(a) - rank(b) || b.stat.mtime - a.stat.mtime)
      .map((f) => ({ file: f, open: open.has(f.path) }));
  }

  pickCanvasAndSend(cardFile) {
    const items = this.canvasChoices();
    if (!items.length) { new obsidian.Notice("PDF 卡片：库里还没有 Excalidraw 画布，先建一张。", 6000); return; }
    new CanvasPicker(this.app, items, (it) => {
      this.sendCardTo(cardFile, it.file).catch((e) => { console.error("[pdf-cards]", e); new obsidian.Notice("PDF 卡片：送脑图出错：" + (e?.message || e), 8000); });
    }).open();
  }

  /** 画布开着就马上放进去；没开着就排队，等那张画布打开时自动放。 */
  async sendCardTo(cardFile, canvasFile) {
    this.settings.lastCanvas = canvasFile.path;
    const view = this.excalidrawViews().find((v) => v.file.path === canvasFile.path);
    const ea = window.ExcalidrawAutomate;
    if (view && ea) {
      ea.reset(); ea.setView(view);
      const fm = this.app.metadataCache.getFileCache(cardFile)?.frontmatter;
      if (ea.targetView && fm) {
        const r = await this.sendCardsToView(ea, [{ file: cardFile, fm }], this.dropPos(view));
        await this.saveData(this.settings);
        new obsidian.Notice(r.done ? `已送进「${canvasFile.basename}」` + (r.ink ? `，带 ${r.ink} 笔手写` : "") : "PDF 卡片：这张卡片没能放进去。", 4000);
        return;
      }
    }
    const q = (this.settings.pendingSends = this.settings.pendingSends || []);
    if (!q.some((p) => p.canvas === canvasFile.path && p.card === cardFile.path)) q.push({ canvas: canvasFile.path, card: cardFile.path });
    await this.saveData(this.settings);
    new obsidian.Notice(`「${canvasFile.basename}」没开着，已排队：下次打开它时自动放进去。`, 5000);
  }

  async flushSends() {
    const q = this.settings.pendingSends || [];
    if (!q.length || this.flushingSends) return;
    const ea = window.ExcalidrawAutomate;
    if (!ea) return;
    this.flushingSends = true;
    try {
      for (const view of this.excalidrawViews()) {
        const mine = q.filter((p) => p.canvas === view.file.path);
        if (!mine.length) continue;
        ea.reset(); ea.setView(view);
        if (!ea.targetView) continue;
        const cards = [];
        for (const p of mine) {
          const f = this.app.vault.getAbstractFileByPath(p.card);
          const fm = f && this.app.metadataCache.getFileCache(f)?.frontmatter;
          if (f && fm) cards.push({ file: f, fm });
        }
        this.settings.pendingSends = (this.settings.pendingSends || []).filter((p) => p.canvas !== view.file.path);
        await this.saveData(this.settings);
        if (!cards.length) continue;
        const r = await this.sendCardsToView(ea, cards, this.dropPos(view));
        if (r.done) new obsidian.Notice(`PDF 卡片：排队的 ${r.done} 张卡片已放进「${view.file.basename}」。`, 5000);
      }
    } finally { this.flushingSends = false; }
  }

  /** 给这一张卡新加的元素都做上记号（卡片路径；框选的还记下当时的范围），刷新和删除靠它找。 */
  markCard(ea, had, file, sp, cardId) {
    for (const id of Object.keys(ea.elementsDict)) {
      if (had.has(id)) continue;
      const el = ea.elementsDict[id];
      el.customData = Object.assign({}, el.customData, { pdfCard: file.path }, cardId ? { pdfCardId: cardId } : {}, sp && sp.rect ? { pdfRect: sp.rect.join(",") } : {});
    }
  }

  /** 编号 → 卡片文件。 */
  cardIndex() {
    const root = obsidian.normalizePath(this.settings.folder) + "/";
    const byId = new Map();
    for (const f of this.app.vault.getMarkdownFiles()) {
      if (!f.path.startsWith(root)) continue;
      const id = this.app.metadataCache.getFileCache(f)?.frontmatter?.["卡片编号"];
      if (id) byId.set(String(id), f);
    }
    return byId;
  }

  /** 文字卡片在画布上显示的字：标题 + 摘录。 */
  async cardText(file, fm) {
    let excerpt = "";
    const raw = await this.app.vault.cachedRead(file);
    const body = raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "");
    const q = [];
    for (const line of body.split(/\r?\n/)) {
      if (/^>/.test(line)) q.push(line.replace(/^>\s?/, ""));
      else if (q.length) break;
    }
    excerpt = q.join("\n").trim();
    const title = String(fm["标题"] || "").trim();
    return [title, excerpt].filter(Boolean).join("\n\n") || file.basename;
  }

  async addTextCard(ea, file, fm, sp, linkBody, x, y, width) {
    const text = await this.cardText(file, fm);
    const color = this.pdfPlusColor(sp.color) || "#1e1e1e";
    ea.style.strokeColor = "#1e1e1e";
    ea.style.backgroundColor = "transparent";
    ea.style.fillStyle = "solid";
    ea.style.strokeStyle = "solid";
    ea.style.roughness = 0;
    ea.style.strokeWidth = 2;
    ea.style.opacity = 100;
    ea.style.roundness = { type: 3 };
    ea.style.fontSize = 18;
    const PAD = 14;
    const id = ea.addText(x + PAD, y + PAD, text, {
      width, box: "rectangle", boxPadding: PAD, boxStrokeColor: color,
      textAlign: "left", textVerticalAlign: "top", autoResize: false,
    });
    const el = ea.getElement(id);
    if (el) el.link = `[[${linkBody}]]`;
    return Math.max(60, el?.height || 120);
  }

  /** 原文图片 + 框里的 Inkstone 手写（转成可继续改的线条），编成一组。和「PDF 手写卡片」脚本同一套算法。 */
  /** Inkstone 的笔迹文件夹。Inkstone 在这台设备上没启用时，直接读它的设置文件。 */
  async inkFolder() {
    let f = this.app.plugins.plugins["inkstone-pdf"]?.settings?.folder;
    if (!f) {
      try { f = JSON.parse(await this.app.vault.adapter.read(`${this.app.vault.configDir}/plugins/inkstone-pdf/data.json`)).folder; } catch (e) {}
    }
    return String(f || "附件/Ink 标注").replace(/^\/+|\/+$/g, "");
  }

  /** 把框里的 Inkstone 手写画成线条，叠在图片 img 上。返回新线条的 id。 */
  async drawInk(ea, file, pageNo, rect, info, img) {
    const [L, B, R, T] = rect;
    const { vx0, vy0, vx1, vy1, W, H, rotate } = info;
    const ids = [];
    const folder = await this.inkFolder();
    const inkPath = `${folder}/${file.path}.json`;
    if (rotate === 0 && await this.app.vault.adapter.exists(inkPath)) {
      const ink = JSON.parse(await this.app.vault.adapter.read(inkPath));
      const sx = img.width / (R - L), sy = img.height / (T - B);
      const toCard = (nx, ny) => [img.x + (vx0 + nx * W - L) * sx, img.y + (vy1 - ny * H - T) * -sy];
      const inside = (nx, ny) => { const X = vx0 + nx * W, Y = vy1 - ny * H; return X >= L && X <= R && Y >= B && Y <= T; };
      const draw = (pts, st, layerOpacity, fill, smooth) => {
        if (pts.length < 2) return;
        ea.style.strokeColor = st.color || "#1e1e1e";
        ea.style.backgroundColor = fill ? ea.style.strokeColor : "transparent";
        ea.style.fillStyle = "solid";
        ea.style.strokeStyle = "solid";
        ea.style.roughness = 0;
        ea.style.roundness = smooth && pts.length > 2 ? { type: 2 } : null;
        ea.style.strokeWidth = fill ? 0.5 : Math.max(0.5, (st.width || 0.003) * W * sx);
        ea.style.opacity = Math.max(5, Math.round((st.opacity ?? 1) * layerOpacity * 100));
        ids.push(ea.addLine(pts));
        
      };
      for (const layer of ink.layers || []) {
        if (layer.visible === false) continue;
        const lo = layer.opacity ?? 1;
        for (const st of layer.strokes || []) {
          if ((st.page || 1) !== pageNo) continue;
          const kind = st.kind || st.tool || "pen";
          if (String(kind).startsWith("eraser")) continue;
          if (st.rings && st.rings.length) {
            for (const ring of st.rings) {
              const pts = [];
              let any = false;
              for (let i = 0; i + 1 < ring.length; i += 2) {
                pts.push(toCard(ring[i], ring[i + 1]));
                if (inside(ring[i], ring[i + 1])) any = true;
              }
              if (any && pts.length > 2) { pts.push(pts[0]); draw(pts, st, lo, true); }
            }
            continue;
          }
          const p = st.points || [];
          const n = Math.floor(p.length / 3);
          let raw = [];
          for (let i = 0; i < n; i++) raw.push([p[i * 3], p[i * 3 + 1]]);
          if (kind === "rect" && n >= 2) {
            const [a, b] = raw; raw = [a, [b[0], a[1]], b, [a[0], b[1]], a];
          } else if (kind === "ellipse" && n >= 2) {
            const [a, b] = raw, cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2, rx = Math.abs(b[0] - a[0]) / 2, ry = Math.abs(b[1] - a[1]) / 2;
            raw = []; for (let k = 0; k <= 48; k++) raw.push([cx + Math.cos(k / 48 * 2 * Math.PI) * rx, cy + Math.sin(k / 48 * 2 * Math.PI) * ry]);
          } else if (kind === "polygon" && n >= 3) raw.push(raw[0]);
          const smooth = kind === "pen" || kind === "highlighter";
          let seg = [];
          for (const q of raw) {
            if (inside(q[0], q[1])) seg.push(toCard(q[0], q[1]));
            else { draw(seg, st, lo, false, smooth); seg = []; }
          }
          draw(seg, st, lo, false, smooth || kind === "ellipse");
        }
      }
    }
    return ids;
  }

  async addRectCard(ea, file, sp, linkBody, x, y) {
    const pageNo = sp.page, rect = sp.rect;
    const [L, B, R, T] = [Math.min(rect[0], rect[2]), Math.min(rect[1], rect[3]), Math.max(rect[0], rect[2]), Math.max(rect[1], rect[3])];
    const pdfjs = await obsidian.loadPdfJs();
    const task = pdfjs.getDocument(this.app.vault.getResourcePath(file));
    const doc = await task.promise;
    const page = await doc.getPage(pageNo);
    const [vx0, vy0, vx1, vy1] = page.view;
    const rotate = page.rotate || 0;
    const W = vx1 - vx0, H = vy1 - vy0;
    try { await task.destroy(); } catch (e) {}

    const imgBody = `${file.path}#page=${pageNo}&rect=${L},${B},${R},${T}`;
    const imgId = await ea.addImage(x, y, imgBody);
    const img = ea.getElement(imgId);
    if (!img) throw new Error("图片没放进去");
    img.link = `[[${linkBody}]]`;
    const ids = [imgId];
    const inkIds = await this.drawInk(ea, file, pageNo, [L, B, R, T], { vx0, vy0, vx1, vy1, W, H, rotate }, img);
    ids.push(...inkIds);
    const inkCount = inkIds.length;

    if (ids.length > 1) ea.addToGroup(ids);
    return { height: img.height || 120, ink: inkCount };
  }

  // ---------- 卡片和脑图保持一致：删卡片时画布上那张一起删；刷新画布里的卡片 ----------

  excalidrawViews() {
    return this.app.workspace.getLeavesOfType("excalidraw").map((l) => l.view).filter((v) => v && v.file);
  }

  /** 删卡片（进回收站），8 秒内可以点「撤销」：卡片原样放回去，画布上那张在这 8 秒里先不动。 */
  async deleteCardWithUndo(f) {
    const HOLD = 8000;
    const path = f.path, name = f.basename, content = await this.app.vault.read(f);
    this.undoHold.set(path, Date.now() + HOLD);
    await this.app.fileManager.trashFile(f);
    const frag = createFragment();
    frag.createSpan({ text: `已删除卡片「${name}」 ` });
    const undo = frag.createEl("a", { text: "撤销", attr: { style: "font-weight:600; margin-left:8px; cursor:pointer;" } });
    const notice = new obsidian.Notice(frag, HOLD);
    let undone = false;
    undo.addEventListener("click", async (e) => {
      e.preventDefault(); e.stopPropagation();
      if (undone) return; undone = true;
      notice.hide();
      this.settings.pendingRemovals = (this.settings.pendingRemovals || []).filter((p) => p.card !== path);
      await this.saveData(this.settings);
      if (!this.app.vault.getAbstractFileByPath(path)) await this.app.vault.create(path, content);
      new obsidian.Notice("已撤销，卡片放回去了。", 3000);
    });
    window.setTimeout(() => { this.undoHold.delete(path); if (!undone) this.flushRemovals().catch((e) => console.error("[pdf-cards]", e)); }, HOLD + 300);
  }

  /** 卡片被删了：它进过的画布，开着的马上删，没开着的记下来，等下次打开那张画布时删。 */
  async onCardDeleted(file, prevCache) {
    const fm = prevCache?.frontmatter;
    if (!fm || fm["卡片"] !== true) return;
    if (!file.path.startsWith(obsidian.normalizePath(this.settings.folder) + "/")) return;
    const list = Array.isArray(fm["脑图"]) ? fm["脑图"] : (fm["脑图"] ? [fm["脑图"]] : []);
    const pend = (this.settings.pendingRemovals = this.settings.pendingRemovals || []);
    for (const item of list) {
      const m = String(item).match(/\[\[([^\]|#]+)/);
      const canvas = m && this.app.metadataCache.getFirstLinkpathDest(m[1], "");
      if (canvas) pend.push({ canvas: canvas.path, card: file.path, id: fm["卡片编号"] ? String(fm["卡片编号"]) : "", after: this.undoHold.get(file.path) || 0 });
    }
    if (!pend.length) return;
    await this.saveData(this.settings);
    await this.flushRemovals();
  }

  async flushRemovals() {
    const pend = this.settings.pendingRemovals || [];
    if (!pend.length || this.flushing) return;
    const ea = window.ExcalidrawAutomate;
    if (!ea) return;
    this.flushing = true;
    try {
      let removed = 0;
      for (const view of this.excalidrawViews()) {
        const now = Date.now();
        const mine = pend.filter((p) => p.canvas === view.file.path && !(p.after > now));   // 还在「可撤销」时间里的先不动
        if (!mine.length) continue;
        ea.reset(); ea.setView(view);
        if (!ea.targetView) continue;
        const gonePaths = new Set(mine.map((p) => p.card)), goneIds = new Set(mine.map((p) => p.id).filter(Boolean));
        const els = ea.getViewElements().filter((el) => {
          const cd = el.customData;
          if (!cd || !cd.pdfCard) return false;
          return cd.pdfCardId ? goneIds.has(cd.pdfCardId) : gonePaths.has(cd.pdfCard);
        });
        if (els.length) { ea.deleteViewElements(els); removed += mine.length; }
        this.settings.pendingRemovals = (this.settings.pendingRemovals || []).filter((p) => !mine.includes(p));
      }
      await this.saveData(this.settings);
      if (removed) new obsidian.Notice("PDF 卡片：已把删掉的卡片从脑图里一起拿掉。", 4000);
    } finally { this.flushing = false; }
  }

  /** 命令：把当前画布里的卡片更新成卡片笔记现在的样子（标题、摘录、颜色、框的范围、手写）。卡片已经不在的，从画布删掉。 */
  async refreshCanvas() {
    const say = (m) => new obsidian.Notice("PDF 卡片：" + m, 7000);
    const ea = window.ExcalidrawAutomate;
    if (!ea) { say("没找到 Excalidraw 插件。"); return; }
    ea.reset(); ea.setView("active");
    if (!ea.targetView) { say("请先切到一张 Excalidraw 画布，再运行这个命令。"); return; }
    const groups = new Map();
    const byId = this.cardIndex();
    for (const el of ea.getViewElements()) {
      const cd = el.customData;
      if (!cd || !cd.pdfCard) continue;
      const p = cd.pdfCardId ? "id:" + cd.pdfCardId : cd.pdfCard;
      if (!groups.has(p)) groups.set(p, []);
      groups.get(p).push(el);
    }
    if (!groups.size) { say("这张画布里没有能刷新的卡片（v0.4.0 之前送进来的卡片没有记号，要重新送一次）。"); return; }
    let updated = 0, removed = 0;
    const toDelete = [];
    for (const [key, els] of groups) {
      const path = els[0].customData.pdfCard, cardId = els[0].customData.pdfCardId || "";
      const file = (cardId && byId.get(cardId)) || this.app.vault.getAbstractFileByPath(path);   // 先按编号找，改过名也找得到
      const fm = file && this.app.metadataCache.getFileCache(file)?.frontmatter;
      if (!file || !fm) { toDelete.push(...els); removed++; continue; }
      const m = String(fm["来源"] || "").match(/\[\[([^\]|#]+?\.pdf)#([^\]|]+)/i);
      const pdf = m && this.app.metadataCache.getFirstLinkpathDest(m[1], file.path);
      if (!pdf) continue;
      const sp = parseSubpath(m[2]);
      const link = `[[${pdf.path}#${m[2]}]]`;
      try {
        const img = els.find((e) => e.type === "image");
        if (img && sp.rect) {
          const lines = els.filter((e) => e !== img);
          const had = new Set(Object.keys(ea.elementsDict));
          ea.copyViewElementsToEAforEditing([img]);
          const o = ea.getElement(img.id);
          const old = String(img.customData?.pdfRect || "").split(",").map(Number);
          const [L, B, R, T] = [Math.min(sp.rect[0], sp.rect[2]), Math.min(sp.rect[1], sp.rect[3]), Math.max(sp.rect[0], sp.rect[2]), Math.max(sp.rect[1], sp.rect[3])];
          const pdfjs = await obsidian.loadPdfJs();
          const task = pdfjs.getDocument(this.app.vault.getResourcePath(pdf));
          const page = await (await task.promise).getPage(sp.page);
          const [vx0, vy0, vx1, vy1] = page.view, rotate = page.rotate || 0;
          try { await task.destroy(); } catch (e) {}
          const tmpId = await ea.addImage(o.x, o.y, `${pdf.path}#page=${sp.page}&rect=${L},${B},${R},${T}`);
          const tmp = ea.getElement(tmpId);
          if (!tmp) throw new Error("图片没生成");
          // 每个 PDF 单位在画布上占多少：沿用旧图的比例，这样没动的那部分内容留在原地
          let k = o.width / (R - L);
          if (old.length === 4 && old.every(Number.isFinite) && old[2] - old[0] > 0) {
            k = o.width / (old[2] - old[0]);
            o.x += (L - old[0]) * k; o.y += (old[3] - T) * k;
          }
          o.width = (R - L) * k; o.height = (T - B) * k;
          o.fileId = tmp.fileId; o.link = link;
          delete ea.elementsDict[tmpId];
          toDelete.push(...lines);
          const inkIds = await this.drawInk(ea, pdf, sp.page, [L, B, R, T], { vx0, vy0, vx1, vy1, W: vx1 - vx0, H: vy1 - vy0, rotate }, o);
          for (const id of inkIds) ea.getElement(id).groupIds = [...(o.groupIds || [])];
          this.markCard(ea, had, file, sp, cardId);
          o.customData = Object.assign({}, o.customData, { pdfCard: file.path, pdfRect: sp.rect.join(",") });
        } else {
          const txt = els.find((e) => e.type === "text"), box = els.find((e) => e.type === "rectangle");
          if (!txt) continue;
          ea.copyViewElementsToEAforEditing(box ? [txt, box] : [txt]);
          const t = ea.getElement(txt.id);
          const text = await this.cardText(file, fm);
          t.text = t.originalText = t.rawText = text;
          try { ea.refreshTextElementSize(t.id); } catch (e) {}
          if (box) {
            const b = ea.getElement(box.id);
            b.strokeColor = this.pdfPlusColor(sp.color) || "#1e1e1e";
            b.height = Math.max(60, t.height + 28);
            if (b.link) b.link = link;
          }
          if (t.link || !box) t.link = link;
          for (const id of [txt.id, box && box.id]) { if (!id) continue; const e2 = ea.getElement(id); e2.customData = Object.assign({}, e2.customData, { pdfCard: file.path }); }
        }
        updated++;
      } catch (e) { console.error("[pdf-cards] 刷新失败", path, e); }
    }
    if (toDelete.length) ea.deleteViewElements(toDelete);
    if (updated) await ea.addElementsToView(false, true, true);
    say(`刷新了 ${updated} 张卡片` + (removed ? `，拿掉 ${removed} 张已删除的。` : "。"));
  }
}

class CanvasPicker extends obsidian.FuzzySuggestModal {
  constructor(app, items, onPick) { super(app); this.items = items; this.onPick = onPick; this.setPlaceholder("送到哪张画布？（开着的排在前面）"); }
  getItems() { return this.items; }
  getItemText(it) { return (it.open ? "● " : "") + it.file.basename.replace(/\.excalidraw$/i, "") + "  —  " + (it.file.parent?.path || ""); }
  onChooseItem(it) { this.onPick(it); }
}

class PdfCardsSettingTab extends obsidian.PluginSettingTab {
  constructor(app, plugin) { super(app, plugin); this.plugin = plugin; }
  display() {
    const { containerEl } = this;
    containerEl.empty();
    new obsidian.Setting(containerEl)
      .setName("卡片文件夹")
      .setDesc("所有卡片笔记都放在这里，每本书一个子文件夹。")
      .addText((t) => t.setValue(this.plugin.settings.folder).onChange(async (v) => {
        this.plugin.settings.folder = v.trim().replace(/^\/+|\/+$/g, "") || DEFAULT_SETTINGS.folder;
        await this.plugin.saveData(this.plugin.settings);
      }));
    new obsidian.Setting(containerEl)
      .setName("标题当文件名")
      .setDesc("打开：给卡片填了标题后，文件名自动改成「p页码 标题」。画布靠卡片编号认卡片，改名不影响。")
      .addToggle((t) => t.setValue(this.plugin.settings.renameByTitle).onChange(async (v) => {
        this.plugin.settings.renameByTitle = v;
        await this.plugin.saveData(this.plugin.settings);
      }));
    new obsidian.Setting(containerEl)
      .setName("PDF++ 摘录后自动建卡")
      .setDesc("打开：用 PDF++ 选字高亮或虚线框选后，自动生成一张卡片笔记。关闭：要自己运行「从剪贴板建卡」。")
      .addToggle((t) => t.setValue(this.plugin.settings.auto).onChange(async (v) => {
        this.plugin.settings.auto = v;
        await this.plugin.saveData(this.plugin.settings);
      }));
  }
}

module.exports = PdfCardsPlugin;
module.exports.__test = { setSubpathColor, bookSubfolder, parsePdfLink, parseSubpath, quoteTextFromCopied, sanitizeName, cardBaseName, buildCardContent, localIso };
