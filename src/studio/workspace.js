// 工作台外壳：一个页面装下所有工具。
// 结构（对标 pdf-studio 的工作区形态）：
//   #app
//     header#ribbon   分区标签 + 命令按钮
//     main            aside.panel.left（图片列表） | section#stage（画布） | aside.side（当前工具的参数）
//     footer.statusbar
// 所有工具共用一个画布：切换工具只是换右侧参数面板，图和编辑状态都留在原地。

import { el } from "../ui/dom.js";
import { toast, statusBar } from "../ui/toast.js";
import { isImageFile, releaseSource } from "../core/decode.js";
import { createImportQueue } from "../core/image-import.js";
import { makeCanvas, ctx2d } from "../core/encode.js";
import { createState, outputSize, fitPreview, paint, rectToSource, sourceRectToOutput } from "../core/transform.js";
import { emptyStage, icon, iconButton } from "./shell.js";
import { applyRegions, canvasRegions, sourceRegions } from "../core/redact.js";
import { createHistory } from "../core/history.js";
import { remapSnapshot } from "../core/copyedit.js";
import { formatBytes, baseName, stripExt } from "../core/format.js";
import { bindFileTransfer } from "../ui/file-transfer.js";
import { canCopyPng, copyPng } from "../ui/image-clipboard.js";
import { createComparison } from "../ui/comparison.js";
import { createCropOverlay } from "../ui/crop-overlay.js";
import { createRedactOverlay } from "../ui/redact-overlay.js";
import { createSplitOverlay } from "../ui/split-overlay.js";
import { createHistoryList } from "../ui/history-list.js";
import { bindDocStrip, openDocOrder } from "../ui/doc-order.js";
import { createRestoreBar, agoText } from "../ui/restore-bar.js";
import { idbStore } from "../ui/idb.js";
import { createAutosave } from "../core/autosave.js";
import { toRecipe, parseRecipe, describeRecipe } from "../core/recipe.js";

const PREVIEW_MAX = 1600;
/** 源图比预览大多少倍才值得缓存（0.7 = 大 1.43 倍以上）；再小的比值缩放本身就快，不值得多占一块画布 */
const CACHE_MAX_RATIO = 0.7;
/** 缓存画布自己的像素上限，防止"只缩一点点"时缓存比源图还占地方（4.5 MP ≈ 18 MB） */
const CACHE_MAX_PIXELS = 4.5e6;
export function createWorkspace(host) {
  host.replaceChildren();

  const canvas = el("canvas");
  const inner = el("div.stage-inner", {}, canvas);
  const drop = emptyStage(file => ws.load(file));
  const copySupported = canCopyPng();
  const copyBtn = el("button.sb-btn.sb-copy", {
    type: "button", hidden: true, "aria-label": "复制单图成品为 PNG",
    title: "复制当前单图成品（PNG），不含工具的临时选项",
    html: icon("copy") + "复制",
  });
  const compareBtn = el("button.compare-btn", {
    type: "button",
    title: "看改之前的样子（拖分界线）",
    html: icon("split") + "对比",
    hidden: true,
  });
  const stage = el("section#stage", {}, inner, drop);

  const docCount = el("span.count", { text: "0" });
  const docList = el("div.doc-list");
  const add = iconButton("plus", "添加图片", () => ws.pick());
  const sort = iconButton("order", "排列图片", () => openDocOrder(ws));
  sort.classList.add("sort-list");
  sort.setAttribute("aria-haspopup", "dialog");
  const clear = el("button.clear-list", { type: "button", text: "清空", onclick: () => emit("tool", "clear") });
  const left = el("aside.panel.left", { "aria-label": "图片列表" },
    el("div.left-head", {}, el("span", { text: "图片" }), docCount, clear), docList, sort, add,
  );

  const side = el("aside.side", { "aria-labelledby": "tool-heading" });
  const panel = el("div.side-body");
  const sideTitle = el("h2.side-title#tool-heading", { text: "开始" });
  const sideDescription = el("p.side-desc", { text: "选一张图片开始。" });
  const close = iconButton("close", "关闭工具，回到工作台", () => emit("tool", "start"));
  const originalWarning = "列表中有打码图片。此工具会读取原图，请先从打码面板下载并用成品替换原图。";
  const maskNote = el("p.mask-note", { role: "note", hidden: true, text: originalWarning });
  const expand = iconButton("expand", "展开设置区", () => {
    const expanded = host.classList.toggle("wide-settings");
    expand.title = expanded ? "恢复设置区大小" : "展开设置区";
    expand.setAttribute("aria-label", expand.title);
    expand.innerHTML = icon(expanded ? "restore" : "expand");
  });
  expand.classList.add("settings-size");
  side.append(el("div.side-heading", {}, sideTitle, expand, close), maskNote, sideDescription, panel);
  // 浏览器认为被吸顶标题或底部下载按钮盖住的控件仍然可见。键盘导航时只滚动设置区。
  function revealSetting(target) {
    if (!panel.contains(target) || !target.matches(":focus-visible") || target.closest(".side-save")) return;
    const top = sideTitle.parentElement.getBoundingClientRect().bottom + 6;
    const bottom = (panel.querySelector(".side-save")?.getBoundingClientRect().top ?? side.getBoundingClientRect().bottom) - 6;
    const box = target.getBoundingClientRect();
    if (box.top < top) side.scrollTop += box.top - top;
    else if (box.bottom > bottom) side.scrollTop += box.bottom - bottom;
  }
  side.addEventListener("focusin", e => revealSetting(e.target));
  // 横竖屏切换和软键盘改变可用高度时，焦点不变，不会再次触发 focusin。
  new ResizeObserver(() => revealSetting(document.activeElement)).observe(side);
  let readsOriginal = false;
  function syncMaskNote() {
    maskNote.hidden = !readsOriginal || !ws.docs.some(d => (d === ws.doc ? ws.regions : d.snap?.regions)?.length);
  }

  const sbSize = el("b", { text: "—" });
  const sbPixels = el("b", { text: "—" });
  const sbWeight = el("b", { text: "—" });
  const undoBtn = el("button.sb-btn", { type: "button", html: icon("undo"), "aria-label": "撤销", title: "撤销上一步（Ctrl / ⌘ + Z）", disabled: true });
  const redoBtn = el("button.sb-btn", { type: "button", html: icon("redo"), "aria-label": "重做", title: "重做（Ctrl / ⌘ + Shift + Z）", disabled: true });
  // 历史列表：点了弹出「这一步一步都做了什么」，可以直接跳回任意一步
  const histBtn = el("button.sb-btn.sb-hist", { type: "button", text: "历史 0", title: "历史记录：点一步就能跳回去（Alt + Z 上一步）", disabled: true });
  const sbTool = el("span.sb-tool", { text: "" });
  const statusbar = el("footer.status-line", {},
    el("span.sb-item", {}, el("span", { text: "尺寸" }), sbSize),
    el("span.sb-item", {}, el("span", { text: "像素" }), sbPixels),
    el("span.sb-item", {}, el("span", { text: "体积" }), sbWeight),
    el("span.sb-grow"), copyBtn, compareBtn,
    el("span.sb-history", {}, undoBtn, redoBtn, histBtn),
    sbTool,
  );

  const statusHost = el("div.stage-status", { role: "status", "aria-live": "polite" });
  const status = statusBar(statusHost);

  stage.append(statusHost);
  host.append(stage, statusbar, left, side);

  const input = el("input", { type: "file", accept: "image/*,.avif,.apng,.webp,.heic,.heif", multiple: true, hidden: true });
  host.append(input);

  // ---------- 状态 ----------
  const listeners = {};
  let building = null;
  const emit = (name, payload) => { for (const fn of listeners[name] ?? []) fn(payload); };

  // 面板里的主操作按钮：没图就按下去，别让人点了才弹 toast
  let guarded = [];
  const syncGuarded = () => { for (const b of guarded) b.disabled = !ws.doc; };

  const ws = {
    stage, inner, canvas, side, panel, left, docList, host,
    docs: [],
    active: -1,
    get doc() { return this.docs[this.active] ?? null; },
    // 几何变换（裁剪/旋转/翻转/缩放）挂在当前图片上
    state: null,
    // "output"：画变换后的结果；"full"：画整图（裁剪框要落在整图上）
    previewMode: "output",
    preview: { width: 0, height: 0, out: { width: 0, height: 0 }, scale: 1 },
    regions: [],
    editor: null,
    comparison: createComparison(inner, compareBtn, (ctx, s, pv) => paintSource(ctx, ws.doc, s, pv)),
    status,
    toast,
    // 自定义绘制（拼接页用它画合成结果，替掉单图画布）
    drawCustom: null,
    /** 订阅；返回取消订阅的函数 —— 面板切换时要退订，否则监听越攒越多 */
    on(name, fn) {
      (listeners[name] ??= []).push(fn);
      let removed = false;
      const off = () => {
        if (removed) return;
        removed = true;
        const arr = listeners[name] ?? [];
        const i = arr.indexOf(fn);
        if (i >= 0) arr.splice(i, 1);
      };
      building?.push(off);
      return off;
    },
    emit,
    /** 面板构造是同步的。构造中断时也回收已经注册的工作区事件，防止重试后回调叠加。 */
    mountPanel(factory) {
      const subscriptions = [];
      building = subscriptions;
      let built;
      const dispose = () => {
        for (const off of subscriptions) off();
        subscriptions.length = 0;
        built?.dispose?.();
      };
      try {
        const def = factory(ws);
        built = def.build();
        ws.setPanel(def.title, def.desc, ...built.nodes);
        ws.setToolLabel(def.title);
        ws.setStepLabel(def.title);
        return { dispose, keepOnDocChange: built.keepOnDocChange, onHistory: built.onHistory };
      } catch (error) {
        dispose();
        throw error;
      } finally {
        building = null;
      }
    },
    warnIfOriginal(on, message = originalWarning) {
      readsOriginal = on;
      maskNote.textContent = message;
      syncMaskNote();
    },
    setPanel(title, desc, ...nodes) {
      sideTitle.textContent = title;
      sideDescription.textContent = desc || "";
      sideDescription.hidden = !desc;
      panel.replaceChildren(...nodes);
      // 单一下载操作固定在参数区底部，分组内的计算和预览按钮保持原位。
      const primary = panel.querySelectorAll(".btn-primary");
      const action = primary[0];
      if (primary.length === 1 && action.matches(".side-body > .pgroup:last-child > button:last-child, .side-body > .export-progress + button:last-child") &&
          action.textContent.includes("下载")) {
        action.insertAdjacentHTML("afterbegin", icon("download"));
        const summary = panel.querySelector(".export-summary");
        const progress = summary && panel.querySelector(".export-progress");
        panel.append(el("div.side-save", {}, summary, progress, action));
      }
      // 主按钮统一按「有没有图」管起来；自己会算 disabled 的（info 的剥离按钮）标了 data-own-state 就不碰
      guarded = [...panel.querySelectorAll(".btn-primary")].filter((b) => !b.dataset.ownState);
      syncGuarded();
    },
  };

  // ---------- 预览 ----------
  /**
   * 预览源缓存：源图先按「当前预览要用的比例」缩一次，之后每帧从缩好的小图上画。
   *
   * 每帧都把 4000×3000 重新缩到 1600×1200 是纯浪费 —— paint() 里 imageSmoothingQuality = "high"，
   * 这种高质量降采样在 4K 图上一次几十上百毫秒，而源图根本没变。4000×3000 的素材实测：
   * 一次预览 400 ms，其中"缩源图"占一半左右。
   *
   * 缓存是"只升不降"的：裁剪框往里收（需要更多源像素撑满预览）时按需重缩一次，
   * 之后一直复用；换图（doc 变了）直接重来。比例 >= 1 就不缓存，直接画源图。
   */
  let srcCache = { doc: null, canvas: null, scale: 0 };

  function paintSource(ctx, doc, s, pv) {
    const c = s.crop ?? { x: 0, y: 0, w: doc.width, h: doc.height };
    const need = Math.max(pv.width, pv.height) / Math.max(1, Math.max(c.w, c.h));
    const cachePixels = doc.width * doc.height * need * need;
    if (need >= CACHE_MAX_RATIO || cachePixels > CACHE_MAX_PIXELS) {
      paint(ctx, doc.source, s, pv);
      return;
    }
    if (srcCache.doc !== doc || srcCache.scale < need - 2e-3) {
      const w = Math.max(1, Math.round(doc.width * need));
      const h = Math.max(1, Math.round(doc.height * need));
      const canvas = makeCanvas(w, h);
      const g = ctx2d(canvas);
      g.imageSmoothingEnabled = true;
      g.imageSmoothingQuality = "high";
      g.drawImage(doc.source, 0, 0, doc.width, doc.height, 0, 0, w, h);
      srcCache = { doc, canvas, scale: need };
    }
    const sx = srcCache.canvas.width / doc.width;
    const sy = srcCache.canvas.height / doc.height;
    paint(ctx, srcCache.canvas, { ...s, crop: { x: c.x * sx, y: c.y * sy, w: c.w * sx, h: c.h * sy } }, pv);
  }

  function renderPreview() {
    const doc = ws.doc;
    if (!doc) {
      for (const o of Object.values(overlays)) o.layer.hidden = true;
      canvas.width = 0;
      canvas.height = 0;
      canvas.style.width = "";
      canvas.style.height = "";
      ws.preview = { width: 0, height: 0, out: { width: 0, height: 0 }, scale: 1 };
      copyBtn.hidden = compareBtn.hidden = true;
      emit("preview", { preview: ws.preview });
      return;
    }

    // 自绘面板（留白填充、圆角卡片、镜面倒影、万花筒、贴纸描边、拉直、透视校正、镜头畸变、拼接）画的是加工后的成片，没有"原样"可对照
    const original = ws.previewMode === "original";
    compareBtn.hidden = Boolean(ws.drawCustom) || original;
    copyBtn.hidden = !copySupported || compareBtn.hidden;
    canvas.classList.toggle("preview-grid", !ws.drawCustom);
    if (ws.drawCustom) {
      ws.comparison.close();
      ws.drawCustom();
      paintOverlays();
      emit("preview", { preview: ws.preview });
      // 自绘面板也走同一条提交路径：写回 ws 的参数（万花筒瓣数、倒影高度这些）改完就能撤销。
      // 只存在面板局部变量里的（拉直角度、透视四角）依旧不进栈。
      ws.commit?.();
      return;
    }

    if (original) ws.comparison.close();
    const s = original ? createState(doc.width, doc.height) : ws.previewMode === "full" ? cropView() : ws.state;
    const out = outputSize(s);
    const pv = fitPreview(out.width, out.height, PREVIEW_MAX);
    const boxW = Math.max(80, stage.clientWidth - 40);
    const boxH = Math.max(80, stage.clientHeight - 40);
    const k = Math.min(1, boxW / pv.width, boxH / pv.height);

    canvas.width = pv.width;
    canvas.height = pv.height;
    canvas.style.width = `${Math.max(1, Math.round(pv.width * k))}px`;
    canvas.style.height = `${Math.max(1, Math.round(pv.height * k))}px`;
    // preview 描述"画布此刻画的是哪块像素"，浮层与导出都按 out.width / preview.width 换算
    ws.preview = { width: pv.width, height: pv.height, out, scale: (pv.width * k) / out.width };

    const ctx = canvas.getContext("2d");
    paintSource(ctx, doc, s, pv);
    if (!original) {
      if (ws.regions.length) applyRegions(ctx, canvasRegions(ws.regions, s, pv));
      ws.editor.paintEffects(ws, ctx, pv, out);
    }
    ws.comparison.refresh(s, pv);

    paintOverlays();
    emit("preview", { preview: ws.preview, state: s, out });
    // 任何面板改完参数都会走到这里重新渲染，所以提交点放这一处就够，
    // 不用给三十多个面板挨个加 ws.commit()。攒 260ms 再压，拖一次滑杆只留一步。
    ws.commit?.();
  }

  let queued = false;
  ws.setPreviewMode = (mode) => {
    if (ws.previewMode === mode) return;
    ws.previewMode = mode;
    renderPreview();
  };

  // 拖动期间把渲染并到一帧一次。
  // 滑杆一拖，浏览器一秒能发 100 多个 input 事件；每个都跑一遍完整像素链（预览尺寸下 20–60ms），
  // 事件排队越拖越慢，手停了画面还在追。拖动时只排一帧一次，抬手再补一次全质量的。
  // 不在拖动里就还是同步渲染 —— 面板改完参数马上读 ws.preview.out 的地方不少，不能让它们读到上一帧。
  let pointerHeld = false;
  let paintFrame = 0;
  const queueDragFrame = () => {
    if (paintFrame) return;
    paintFrame = requestAnimationFrame(() => {
      paintFrame = 0;
      renderPreview();
    });
  };
  // 只有"能一路拖的东西"才算拖动：滑杆、色带上的抓手。
  // 不把整页都算成拖动 —— 点一下按钮时 pointerup 会先补一帧、click 里再渲染一次，一次点击白画两遍。
  document.addEventListener("pointerdown", (e) => {
    const t = e.target;
    pointerHeld = !!t && typeof t.matches === "function" &&
      (t.matches('input[type="range"]') || !!t.closest(".strip-pic"));
  }, true);
  const finishPointer = () => {
    if (!pointerHeld) return;
    pointerHeld = false;
    // 抬手补一帧：拖动中最后一帧可能被合并掉，画面得停在松手时的参数上
    if (paintFrame) { cancelAnimationFrame(paintFrame); paintFrame = 0; }
    renderPreview();
  };
  document.addEventListener("pointerup", finishPointer, true);
  document.addEventListener("pointercancel", finishPointer, true);

  ws.render = () => (pointerHeld ? queueDragFrame() : renderPreview());
  ws.renderSoon = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; renderPreview(); });
  };
  new ResizeObserver(() => ws.renderSoon()).observe(stage);

  // ---------- 撤销栈 ----------
  // 只收"能序列化的编辑参数"：几何变换、打码框、调色、曲线、锐化、局部对比、水印、logo 参数。
  // logo 的 ImageBitmap 不进快照 —— 它换不掉也撤不回，撤销只还原它的缩放位置这些数。
  // 每张图各有一份撤销栈与参数（见下面的 parkDoc / adoptDoc），所以这个绑定要能换
  let history = createHistory();
  // 每一步叫什么：面板打开时记一次，之后提交就用这个名字
  let stepLabel = "打开图片";
  const historyList = createHistoryList({
    onJump: (index) => {
      clearTimeout(commitTimer);
      commitTimer = 0;
      const hit = history.goto(index);
      if (!hit) return;
      applySnapshot(hit.value);
      syncHistory();
    },
    onUndo: () => ws.undo?.(),
    onRedo: () => ws.redo?.(),
  });
  let commitTimer = 0;
  let applying = false; // 正在还原快照：这时的 render 不能再压栈，否则会把刚撤掉的"重做"分支砍了

  function snapshot() {
    return {
      state: ws.state ? { ...ws.state, crop: { ...ws.state.crop }, resize: ws.state.resize ? { ...ws.state.resize } : null } : null,
      regionSpace: "source",
      regions: ws.regions.map(({ x, y, w, h, mode, strength }) => ({ x, y, w, h, mode, strength })),
      watermark: { ...ws.watermark },
      stamp: { src: null, scale: ws.stamp.scale, opacity: ws.stamp.opacity, rotate: ws.stamp.rotate, u: ws.stamp.u, v: ws.stamp.v, gap: ws.stamp.gap, tile: ws.stamp.tile },
      double: { src: null, mode: ws.double.mode, opacity: ws.double.opacity, scale: ws.double.scale, offsetX: ws.double.offsetX, offsetY: ws.double.offsetY, flipH: ws.double.flipH },
      liquify: { strokes: ws.liquify.strokes.map((k) => ({ ...k })) },
      inpaint: { ...ws.inpaint, strokes: ws.inpaint.strokes.map((k) => ({ ...k })) },
      adjust: { ...ws.adjust },
      wb: { ...ws.wb },
      hue: { rotate: ws.hue.rotate, band: ws.hue.band ? { ...ws.hue.band } : null },
      hsl: structuredClone(ws.hsl),
    lowpoly: { ...ws.lowpoly },
    lighting: { ...ws.lighting },
    cmyk: { ...ws.cmyk },
    docscan: { ...ws.docscan },
    pixelsort: { ...ws.pixelsort },
    shape: { ...ws.shape },
    polar: { ...ws.polar },
    pagecurl: { ...ws.pagecurl },
      gradient: { preset: ws.gradient.preset, blend: ws.gradient.blend, stops: ws.gradient.stops ? ws.gradient.stops.map(([p, c]) => [p, [...c]]) : null },
      mono: { preset: ws.mono.preset, amount: ws.mono.amount, channels: ws.mono.channels ? { ...ws.mono.channels } : null },
      colorpop: { ...ws.colorpop },
      lightleak: { ...ws.lightleak },
      glitch: { ...ws.glitch },
      scanline: { ...ws.scanline },
      bokeh: { ...ws.bokeh },
      weather: { ...ws.weather },
      longshadow: { ...ws.longshadow },
      tonemap: { ...ws.tonemap },
      negative: { ...ws.negative },
      chromakey: { ...ws.chromakey },
      colortoalpha: { ...ws.colortoalpha },
      freqsep: { ...ws.freqsep },
      deglare: { ...ws.deglare },
      falsecolor: { ...ws.falsecolor },
      halation: { ...ws.halation },
    anamorphic: { ...ws.anamorphic },
  keystone: { ...ws.keystone },
  panini: { ...ws.panini },
      defringe: { ...ws.defringe },
      descreen: { ...ws.descreen },
      fftnotch: { ...ws.fftnotch },
      deblock: { ...ws.deblock },
      devignette: { ...ws.devignette },
      dering: { ...ws.dering },
      deseal: { ...ws.deseal },
      deconvolve: { ...ws.deconvolve },
      destripe: { ...ws.destripe },
      chromanoise: { ...ws.chromanoise },
      normalmap: { ...ws.normalmap },
      radialfilter: { ...ws.radialfilter },
      loupe: { ...ws.loupe },
      clone: { opacity: ws.clone.opacity, strokes: ws.clone.strokes.map((s) => ({ ...s })) },
      crossprocess: { ...ws.crossprocess },
      primarygrade: { ...ws.primarygrade },
      lumamask: { ...ws.lumamask },
      highrec: { ...ws.highrec },
      contour: { ...ws.contour },
      anaglyph: { ...ws.anaglyph },
      prepress: { ...ws.prepress },
      stegano: { ...ws.stegano },
      typeset: { ...ws.typeset },
      descratch: { ...ws.descratch },
      wetglass: { ...ws.wetglass },
      tileable: { ...ws.tileable },
      deband: { ...ws.deband },
      vintage: { ...ws.vintage },
      woodcut: { ...ws.woodcut },
      cyanotype: { ...ws.cyanotype },
      skyreplace: { ...ws.skyreplace },
      lensdirt: { ...ws.lensdirt },
      meshwarp: structuredClone(ws.meshwarp),
      crayon: { ...ws.crayon },
      foil: { ...ws.foil },
      marbling: { ...ws.marbling },
      weave: { ...ws.weave },
      scraperboard: { ...ws.scraperboard },
      waxseal: { ...ws.waxseal },
      selective: structuredClone(ws.selective),
      rubbing: { ...ws.rubbing },
      crumple: { ...ws.crumple },
      riso: { ...ws.riso },
      stainedglass: { ...ws.stainedglass },
    fracture: { ...ws.fracture },
    separation: { ...ws.separation },
      rust: { ...ws.rust },
      woodgrain: { ...ws.woodgrain },
    crackle: { ...ws.crackle },
    papercut: { ...ws.papercut },
    twirl: { ...ws.twirl },
    jigsaw: { ...ws.jigsaw },
    stipple: { ...ws.stipple },
    stereogram: { ...ws.stereogram },
    camouflage: { ...ws.camouflage },
    tartan: { ...ws.tartan },
    engrave: { ...ws.engrave },
    leather: { ...ws.leather },
    brushedmetal: { ...ws.brushedmetal },
  frost: { ...ws.frost },
  drybrush: { ...ws.drybrush },
  duotonecurve: { ...ws.duotonecurve },
    indexed: { ...ws.indexed },
      watercolor: { ...ws.watercolor },
      inkwash: { ...ws.inkwash },
      channel: { preset: ws.channel.preset, amount: ws.channel.amount, matrix: ws.channel.matrix ? ws.channel.matrix.map((row) => [...row]) : null },
      dehaze: { ...ws.dehaze },
      glow: { ...ws.glow },
      starburst: { ...ws.starburst },
      halftone: { ...ws.halftone },
      retouch: { ...ws.retouch },
      godray: { ...ws.godray },
      emboss: { ...ws.emboss },
      redeye: { ...ws.redeye },
      flare: { ...ws.flare },
      levels: structuredClone(ws.levels),
      shadowhl: { ...ws.shadowhl },
      motion: { ...ws.motion },
      oilpaint: { ...ws.oilpaint },
      sketch: { ...ws.sketch },
      lineart: { ...ws.lineart },
      ndgrad: { ...ws.ndgrad },
      aberration: { ...ws.aberration },
      ripple: { ...ws.ripple },
      texture: { ...ws.texture },
      speedline: { ...ws.speedline },
      colorbalance: { ...ws.colorbalance, shadows: [...ws.colorbalance.shadows], midtones: [...ws.colorbalance.midtones], highlights: [...ws.colorbalance.highlights] },
      pixelate: { ...ws.pixelate },
      orton: { ...ws.orton },
      grain: { ...ws.grain },
      tilt: { ...ws.tilt },
      radial: { ...ws.radial },
      kaleido: { ...ws.kaleido },
      outline: { ...ws.outline },
      lens: { ...ws.lens },
      lut: { ...ws.lut },
      colormatch: { ...ws.colormatch, ref: ws.colormatch.ref },
      colorblind: { ...ws.colorblind },
      mask: { strokes: ws.mask.strokes.map((s) => ({ ...s })), invert: ws.mask.invert },
      annotate: { items: ws.annotate.items.map((it) => ({ ...it })) },
      toning: { preset: ws.toning.preset, balance: ws.toning.balance, shadow: { ...ws.toning.shadow }, highlight: { ...ws.toning.highlight } },
      replace: { ...ws.replace, from: ws.replace.from ? [...ws.replace.from] : null, to: [...ws.replace.to] },
      sharpen: { ...ws.sharpen },
      clahe: { ...ws.clahe },
      curves: { points: ws.curves.points.map((p) => ({ ...p })) },
    };
  }

  function syncHistory() {
    undoBtn.disabled = !history.canUndo();
    redoBtn.disabled = !history.canRedo();
    const size = history.size();
    histBtn.disabled = size === 0;
    histBtn.textContent = `历史 ${size}`;
    histBtn.classList.toggle("has-future", history.canRedo());
    if (historyList.isOpen()) historyList.update(history.entries());
  }

  // 空工作台只需导入区、菜单和本机存档。第一次编辑或选图才加载像素效果。
  // 选图和打开工具可能同时发生，只能初始化一次，防止迟到的初始化重置参数。
  let preparing = null;
  let pristine;
  ws.prepareEditor = () => {
    preparing ??= import("./editor.js").then(editor => {
      Object.assign(ws, editor.effectDefaults());
      pristine = structuredClone(snapshot());
      ws.editor = editor;
    }).catch(error => {
      preparing = null;
      throw error;
    });
    return preparing;
  };

  function applySnapshot(snap, adopting = false) {
    if (!snap || (!ws.doc && !adopting)) return;
    applying = true;
    if (!snap.state) ws.state = null;
    else ws.state = { ...snap.state, crop: { ...snap.state.crop }, resize: snap.state.resize ? { ...snap.state.resize } : null };
    ws.editor.restoreEffects(ws, snap);

    // 兼容旧存档（旧坐标是最长边 1600 的预览像素）。
    ws.regions = snap.regions.map((r) => ({ ...r }));
    if (snap.regionSpace !== "source" && ws.regions.length && ws.state) {
      const out = outputSize(ws.state);
      ws.regions = sourceRegions(ws.regions, ws.state, fitPreview(out.width, out.height, PREVIEW_MAX));
    }
    if (adopting) {
      applying = false;
      return;
    }
    if (overlays.crop && !overlays.crop.layer.hidden && ws.state) {
      syncCrop();
    }
    // 面板的统计行挂在 crop / regions 事件上，还原后必须补发一次，否则数字停在撤销前
    emit("crop", { crop: ws.state?.crop ?? null });
    emit("regions", { regions: ws.regions });
    ws.render();
    if (overlays.redact && !overlays.redact.layer.hidden) syncRedact();
    applying = false;
    emit("history", { snapshot: snapshot(), canUndo: history.canUndo(), canRedo: history.canRedo() });
    autosaveNow();
  }

  // ---------- 自动存档 ----------
  // 只存"最新一份"：这是「接着上次编辑」，不是版本库。
  // 存的是图片文件本身（File 能被结构化克隆）+ 参数快照，刷新后按原样拼回去。
  const autosave = createAutosave({
    ...idbStore,
    delay: 900,
    onError: (_, op) => {
      const messages = {
        get: "无法读取本机存档，仍可打开图片编辑。",
        put: "无法写入本机存档，请在离开前导出图片。",
        delete: "删除失败，本机可能仍保留着存档，请重试。",
      };
      toast(messages[op], { type: "error", ttl: 5000 });
    },
  });

  ws.setAutosave = enabled => enabled ? autosave.resume() : autosave.pause();
  let restoreVersion = 0;
  ws.deleteAutosave = async () => {
    // 先收进撤销栈，避免延迟提交在删除后又写回同一份数据。
    if (commitTimer || queued || paintFrame) ws.commit(true);
    restoreVersion++;
    const resume = !autosave.isStopped();
    const result = autosave.discard();
    if (resume) autosave.resume();
    if (!await result) return false;
    stage.querySelector(".restore-bar")?.remove();
    return true;
  };

  function autosaveNow(value) {
    const doc = ws.doc;
    if (!doc || applying || autosave.isStopped()) return;
    autosave.touch({
      recipe: toRecipe(value ?? snapshot(), {
        name: doc.file?.name || "image",
        type: doc.file?.type || "image/png",
        width: doc.width,
        height: doc.height,
        size: doc.file?.size || 0,
      }),
      file: doc.file,
    });
  }

  // 切到后台时浏览器可能暂停定时器，尽早提交两层防抖中的改动。
  function flushEdits() {
    if (commitTimer || queued || paintFrame) ws.commit(true);
    void autosave.flush();
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushEdits();
  });
  window.addEventListener("pagehide", flushEdits);

  /**
   * 开机时问问要不要接着上次编辑。没有存档、存档坏了、图对不上，都直接不打扰。
   * @returns {Promise<boolean>} 真的弹了提示条就返回 true
   */
  ws.offerRestore = async () => {
    if (ws.doc) return false; // 已经自己打开了图，别插嘴
    const version = restoreVersion;
    const saved = await autosave.restore();
    const got = parseRecipe(saved?.recipe);
    if (version !== restoreVersion || ws.doc || !got.ok || !(saved?.file instanceof Blob)) return false;

    let bar = null;
    const close = () => { bar?.remove(); bar = null; };

    bar = createRestoreBar({
      text: describeRecipe(got.recipe),
      when: agoText(got.recipe.at),
      onRestore: async () => {
        close();
        const doc = got.recipe.doc;
        const file = saved.file instanceof File ? saved.file : new File([saved.file], doc.name, { type: doc.type });
        const [restored] = await ws.loadFiles([file]);
        if (!restored || ws.doc !== restored) return;
        const fresh = history.current();
        try {
          const snap = got.recipe.state;
          if (doc.width !== restored.width || doc.height !== restored.height ||
              doc.size !== file.size || !snap.state?.crop || !Array.isArray(snap.regions)) {
            throw new Error("存档与原图不匹配");
          }
          applySnapshot(snap);
        } catch {
          // 中途抛错可能已经换掉部分参数。先恢复干净状态，再移除没有完整恢复的原图。
          applySnapshot(fresh, true);
          ws.removeDoc(ws.active);
          toast("存档不完整或与原图不符，未能恢复。请重新导入图片。", { type: "error", ttl: 5000 });
          return;
        }
        history.reset(snapshot(), "恢复上次编辑", stepThumb());
        restored.edited = true;
        renderList();
        syncHistory();
        emit("select", { doc: ws.doc, index: ws.active });
        toast("已接着上次的编辑", { ttl: 2600 });
      },
      onDiscard: async () => {
        if (await ws.deleteAutosave()) toast("那份存档已经删掉了", { ttl: 2200 });
      },
    });
    stage.append(bar);
    return true;
  };

  /** 把当前状态压进栈。拖滑杆一秒几十次，所以攒到停手再压。 */
  // 历史列表里那格小图：把当前预览缩到 40 × 24 以内，存成 data URL（约 0.3–1 KB）。
  // 两种更"干净"的做法都更差：
  //   ① 存 canvas 对象 —— 40 步就是 40 张画布，堆和显存都白占；
  //   ② 打开列表时按快照重跑像素管线 —— 40 个状态各跑一遍，几百毫秒起步，点开历史就卡住。
  // 缩略图是标注，不是状态：生成失败（跨域画布、不支持 webp）就返回 null，提交照常。
  const thumbCanvas = document.createElement("canvas");
  function stepThumb() {
    try {
      if (!canvas.width || !canvas.height) return null;
      const scale = Math.min(40 / canvas.width, 24 / canvas.height, 1);
      const w = Math.max(1, Math.round(canvas.width * scale));
      const h = Math.max(1, Math.round(canvas.height * scale));
      thumbCanvas.width = w;
      thumbCanvas.height = h;
      const g = thumbCanvas.getContext("2d");
      g.clearRect(0, 0, w, h);
      g.drawImage(canvas, 0, 0, w, h);
      return thumbCanvas.toDataURL("image/webp", 0.72);
    } catch {
      return null;
    }
  }

  ws.commit = (immediate = false) => {
    if (!ws.doc || applying) return;
    if (immediate) {
      clearTimeout(commitTimer);
      commitTimer = 0;
      // 只有真的多了一步才算"这张改过"：push 会把和上一步相同的状态吃掉，
      // 那时候只是打开了面板看了一眼，不该在列表里点亮
      const value = snapshot();
      if (history.push(value, stepLabel, stepThumb)) {
        ws.doc.edited = true;
        docList.children[ws.active]?.classList.add("is-edited");
        autosaveNow(value);
      }
      syncHistory();
      return;
    }
    clearTimeout(commitTimer);
    commitTimer = setTimeout(() => { commitTimer = 0; ws.commit(true); }, 260);
  };

  ws.undo = () => {
    if (commitTimer) ws.commit(true);
    const hit = history.undo();
    if (!hit) return false;
    applySnapshot(hit.value);
    syncHistory();
    return true;
  };

  ws.redo = () => {
    if (commitTimer) ws.commit(true);
    const hit = history.redo();
    if (!hit) return false;
    applySnapshot(hit.value);
    syncHistory();
    return true;
  };

  /** 换图/清空时重置：撤销不能跨图，否则会把上一张的裁剪框套到新图上 */
  function resetHistory() {
    clearTimeout(commitTimer);
    commitTimer = 0;
    if (ws.doc) history.reset(snapshot(), "打开图片", stepThumb());
    else history.reset();
    syncHistory();
  }
  ws.resetHistory = resetHistory;
  ws.historyInfo = () => ({ size: history.size(), index: history.index(), canUndo: history.canUndo(), canRedo: history.canRedo() });

  // ---------- 每张图各带一套参数 ----------
  // 以前切图只重置裁剪、旋转（它们住在 state 里），而调色、效果这些住在 workspace 的
  // 一大堆对象上，切过去照样沿用上一张 —— 一半一半最难受：看不出"这张到底改过没有"。
  // 现在切换前把整份快照 + 撤销栈挂到 doc 上，切回来原样装回去。
  // 想让多张图用同一套参数，走「套用参数」那条显式路径（ws.copyToDocs），不再靠切图继承。

  /** 把当前这张的整份参数与撤销栈挂到 doc 上 */
  function parkDoc() {
    const d = ws.doc;
    if (!d) return;
    if (commitTimer) ws.commit(true);
    d.logo = ws.stamp.src;
    d.topImage = ws.double.src;
    d.snap = snapshot();
    d.hist = history;
    d.edited = Boolean(d.edited);
  }

  /** 切到新的当前图之后，把它自己那份装回来（没有就起一份干净的） */
  function adoptDoc() {
    ws.cancelExport();
    const d = ws.doc;
    clearTimeout(commitTimer);
    commitTimer = 0;
    history = d?.hist ?? createHistory();
    const fresh = !d?.snap;
    const snap = fresh ? structuredClone(pristine) : d.snap;
    if (fresh && d) snap.state = createState(d.width, d.height);
    ws.stamp.src = d?.logo ?? null;
    ws.double.src = d?.topImage ?? null;
    applySnapshot(snap, true);
    ws.comparison.close();
    if (!d) historyList.close();
    if (!d) srcCache = { doc: null, canvas: null, scale: 0 };
    // 先用单图生成新文档的首步缩略图，不要用上个面板缓存的多图排版。
    const custom = ws.drawCustom;
    ws.drawCustom = null;
    applying = true;
    try {
      renderPreview();
      if (overlays.redact) syncRedact();
      if (d && overlays.crop && !overlays.crop.layer.hidden) {
        syncCrop();
      }
    } finally {
      ws.drawCustom = custom;
      applying = false;
    }
    if (fresh) resetHistory();
    else syncHistory();
    // 切换当前图时只有绑定单图参数的面板需要重建。
    emit("history", { switchedDoc: true, snapshot: snapshot(), canUndo: history.canUndo(), canRedo: history.canRedo() });
  }

  /** 当前这张的整份参数（「套用参数」面板要用） */
  ws.snapshotNow = () => (ws.doc ? snapshot() : null);

  /**
   * 把当前这张的参数写进列表里别的图：不导出像素，只写各自的编辑状态。
   * 位置类（裁剪框、打码框）按比例缩放；图章笔触这类绑死像素的会丢掉并回报。
   * @param {number[]} indices 目标下标（当前这张不会被动）
   * @param {{geometry?:boolean, keepRegions?:boolean, transferPreset?:(target:object)=>object|null}} [opts]
   * @returns {{ok:boolean, count:number, dropped:string[]}}
   */
  /** 上一次「套用参数」动过哪几张、各自之前是什么样 —— 「撤掉上次套的」靠它 */
  let lastCopy = [];
  ws.canRevertCopy = () => lastCopy.length > 0;

  ws.copyToDocs = (indices = [], { geometry = true, keepRegions = true, transferPreset } = {}) => {
    const src = ws.doc;
    if (!src) return { ok: false, count: 0, dropped: [] };
    const snap = transferPreset ? null : snapshot();
    const from = { width: src.width, height: src.height };
    let count = 0;
    const dropped = new Set();
    const undo = [];
    for (const i of new Set(indices)) {
      const d = ws.docs[i];
      if (!d || i === ws.active) continue;
      let next;
      if (transferPreset) {
        const base = d.snap ?? { ...structuredClone(pristine), state: createState(d.width, d.height) };
        next = transferPreset(base);
        if (!next) continue;
      } else {
        const r = remapSnapshot(snap, from, { width: d.width, height: d.height }, { geometry, keepRegions, target: d.snap });
        r.dropped.forEach((x) => dropped.add(x));
        next = r.snap;
      }
      // 套之前的样子记一份：面板上「撤掉上次套的」用它整批还原（含各自原来的撤销栈）
      undo.push({ d, applied: next, prev: { snap: d.snap, hist: d.hist, edited: Boolean(d.edited) } });
      d.snap = next;
      // 这张自己的撤销栈从"套用参数"这一步起步，之后接着改照常记步
      const h = createHistory();
      h.reset(next, transferPreset ? "套用调色预设" : "套用参数", null);
      d.hist = h;
      d.edited = true;
      count += 1;
    }
    if (count) lastCopy = undo;
    renderList();
    emit("docs", { docs: ws.docs, index: ws.active });
    return { ok: true, count, dropped: [...dropped] };
  };

  // 即便已经撤回到套用时那一步，也要保护后续可重做的操作。
  // 还要检查首步本身，历史达到上限后原来的第一步可能已被移出。
  const hasLaterEdits = ({ d, applied }) => d.hist?.size() !== 1 || d.hist.current() !== applied;
  ws.reviewCopy = () => {
    if (lastCopy.some(item => item.d === ws.doc) && (commitTimer || queued || paintFrame)) ws.commit(true);
    return { total: lastCopy.length, changed: lastCopy.filter(hasLaterEdits).map(item => item.d.file.name) };
  };

  /** 还原旧快照和各自的撤销栈。只有显式确认后才允许放弃后续修改。 */
  ws.revertCopy = ({ discardLater = false } = {}) => {
    ws.reviewCopy();
    let n = 0;
    const kept = [];
    let reload = false;
    for (const item of lastCopy) {
      const { d, prev } = item;
      if (!ws.docs.includes(d)) continue;
      if (!discardLater && hasLaterEdits(item)) {
        kept.push(item);
        continue;
      }
      d.snap = prev.snap;
      d.hist = prev.hist;
      d.edited = prev.edited;
      if (d === ws.doc) reload = true;
      n += 1;
    }
    lastCopy = kept;
    if (reload) {
      adoptDoc();
      autosaveNow();
    }
    renderList();
    emit("docs", { docs: ws.docs, index: ws.active });
    return n;
  };

  /** 列表里每一张的摘要（面板要列它们，不想直接摸 docs 里的 File/ImageBitmap） */
  ws.docMeta = (i) => {
    const d = ws.docs[i];
    if (!d) return null;
    return { index: i, name: d.file.name, width: d.width, height: d.height, active: i === ws.active, edited: Boolean(d.edited) };
  };

  undoBtn.addEventListener("click", () => ws.undo());
  redoBtn.addEventListener("click", () => ws.redo());
  document.addEventListener("keydown", (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (!mod || e.altKey || e.isComposing || document.querySelector("dialog[open]")) return;
    const key = e.key.toLowerCase();
    if (key !== "z" && key !== "y") return;
    // 输入框里让浏览器自己处理：名字框、目标体积框都是要靠撤销改错字的
    const tag = e.target?.tagName;
    if ((tag === "INPUT" && e.target.type !== "range") || tag === "TEXTAREA" || e.target?.isContentEditable) return;
    const redo = key === "y" || e.shiftKey;
    if (redo ? ws.redo() : ws.undo()) e.preventDefault();
    else if (history.canUndo() || history.canRedo()) e.preventDefault();
  });

  // ---------- 前后对比 ----------
  compareBtn.addEventListener("click", () => {
    if (ws.comparison.active) ws.comparison.close();
    else if (ws.doc && !ws.drawCustom && ws.previewMode !== "original") {
      ws.comparison.open(ws.previewMode === "full" ? cropView() : ws.state, ws.preview);
    }
  });

  // ---------- 浮层（裁剪框 / 打码框 / 切分线）----------
  const overlays = {};
  // 浮层在旋转、翻转后的全图上拖动；实际裁剪参数始终以未旋转的原图为准。
  function cropView() {
    return { ...ws.state, crop: { x: 0, y: 0, w: ws.doc.width, h: ws.doc.height }, resize: null };
  }
  function syncCrop() {
    const state = cropView();
    const size = outputSize(state);
    overlays.crop.sync(size, sourceRectToOutput(ws.state.crop, state, size));
  }
  function overlay(name) {
    if (overlays[name]) return overlays[name];
    const o = name === "crop" ? createCropOverlay(inner, canvas, (rect) => {
      if (!rect || !ws.state) return;
      const view = cropView();
      rect = rectToSource(rect, view, outputSize(view));
      ws.state.crop = {
        x: Math.round(rect.x), y: Math.round(rect.y),
        w: Math.max(1, Math.round(rect.w)), h: Math.max(1, Math.round(rect.h)),
      };
      emit("crop", { crop: ws.state.crop });
      ws.renderSoon();
    })
      : name === "redact" ? createRedactOverlay(inner, canvas, (list, _selected, finished) => {
        // redact 浮层自己维护框，这里只把快照接过来：预览与导出都读 ws.regions
        ws.regions = list.length && ws.state ? sourceRegions(list, ws.state, canvas) : [];
        emit("regions", { regions: ws.regions });
        // 拖动中只更新预览；落框、移框结束、删除或清空必须各自可撤销。
        if (finished) {
          ws.render();
          ws.commit(true);
        } else {
          ws.renderSoon();
        }
      })
        : createSplitOverlay(inner);
    o.layer.hidden = true;
    overlays[name] = o;
    return o;
  }
  ws.overlay = overlay;

  function hideOverlays(except = null) {
    for (const [name, o] of Object.entries(overlays)) {
      if (name !== except) o.layer.hidden = true;
    }
  }
  ws.hideOverlays = hideOverlays;
  ws.showOverlay = showOverlay;

  // 重绘不动几何：sync() 会按新尺寸重建框，用户拖过的框会被重置，
  // 所以每次重新渲染只 repaint（只更新像素位置），几何只在换图 / 进工具时 sync。
  function paintOverlays() {
    if (overlays.crop && !overlays.crop.layer.hidden) overlays.crop.repaint();
    if (overlays.redact && !overlays.redact.layer.hidden) overlays.redact.paint();
  }

  function syncRedact() {
    const view = ws.state && canvas.width ? canvasRegions(ws.regions, ws.state, canvas, false) : [];
    overlays.redact.setRegions(view);
  }
  function showOverlay(name) {
    hideOverlays(name ?? null);
    if (!name) return null;
    const o = overlay(name);
    o.layer.hidden = false;
    if (name === "crop" && ws.doc) syncCrop();
    if (name === "redact") syncRedact();
    return o;
  }

  // ---------- 状态栏 ----------
  ws.syncStatus = () => {
    const doc = ws.doc;
    host.classList.toggle("has-doc", Boolean(doc));
    sbSize.textContent = doc ? `${doc.width} × ${doc.height}` : "—";
    sbPixels.textContent = doc ? `${((doc.width * doc.height) / 1e6).toFixed(1)} MP` : "—";
    sbWeight.textContent = doc ? formatBytes(doc.file.size) : "—";
    syncGuarded();
  };
  ws.setToolLabel = (text) => { sbTool.textContent = text; };
  /** 面板每次打开都换名字：撤销栈里那一步就叫这个 */
  ws.setStepLabel = (text) => { if (text) stepLabel = text; };

  historyList.node.hidden = true;
  stage.append(historyList.node);
  histBtn.addEventListener("click", () => {
    historyList.toggle();
    if (historyList.isOpen()) historyList.update(history.entries());
    // 贴着状态栏向上弹出。
    const box = histBtn.getBoundingClientRect();
    const host = stage.getBoundingClientRect();
    historyList.node.style.left = `${Math.max(8, Math.min(box.left - host.left, host.width - 268))}px`;
    historyList.node.style.bottom = `${Math.max(8, host.bottom - box.top + 8)}px`;
  });

  // ---------- 图片列表 ----------
  // 缩略图、按钮及监听器跟随文档。排序后按文档查下标，不能捕获创建时的位置。
  const docRows = new WeakMap();
  function rowFor(doc) {
    const cached = docRows.get(doc);
    if (cached) return cached;
    const del = el("button.doc-del", {
      type: "button",
      title: "移除这张",
      "aria-label": `移除 ${doc.file.name}`,
      html: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>`,
    });
    const thumb = el("canvas.doc-thumb", { width: 88, height: 88, "aria-hidden": "true" });
    const k = Math.max(88 / doc.width, 88 / doc.height);
    const w = doc.width * k, h = doc.height * k;
    thumb.getContext("2d").drawImage(doc.source, (88 - w) / 2, (88 - h) / 2, w, h);
    doc.thumb = thumb;
    const open = el("button.doc-open", {
      type: "button", "aria-keyshortcuts": "ArrowLeft ArrowRight Alt+ArrowLeft Alt+ArrowRight Home End",
    }, thumb,
      el("span.doc-name", { text: doc.file.name }),
      el("span.doc-meta", { text: `${doc.width} × ${doc.height} · ${formatBytes(doc.file.size)}` }),
    );
    const row = el("div.doc-row", { title: doc.file.name }, open, del);
    row.addEventListener("click", () => {
      ws.select(ws.docs.indexOf(doc));
      open.focus({ preventScroll: true });
    });
    del.addEventListener("click", (e) => {
      e.stopPropagation();
      const i = ws.docs.indexOf(doc);
      if (i < 0) return;
      ws.removeDoc(i);
      // 键盘删除后落在相邻图片上，避免焦点丢到页面开头或连续误删。
      const next = ws.docs[Math.min(i, ws.docs.length - 1)];
      if (next) rowFor(next).open.focus();
      else drop.querySelector(".dropzone").focus();
    });
    const item = { row, open };
    docRows.set(doc, item);
    return item;
  }

  function syncRow(doc) {
    const { row, open } = rowFor(doc);
    const selected = doc === ws.doc;
    row.classList.toggle("is-active", selected);
    row.classList.toggle("is-edited", Boolean(doc.edited));
    open.setAttribute("aria-pressed", String(selected));
    open.draggable = ws.docs.length > 1;
    return row;
  }

  function renderList() {
    syncMaskNote();
    sort.hidden = ws.docs.length < 2;
    docCount.textContent = String(ws.docs.length);
    if (!ws.docs.length) {
      docList.replaceChildren(el("div.doc-empty", { text: "还没有图片" }));
      return;
    }
    // 编号和导出范围共用列表位置；只在列表变动时同步，不在切图时重建缩略图。
    const rows = ws.docs.map((doc, index) => {
      const row = syncRow(doc);
      const number = String(index + 1);
      if (row.dataset.position !== number) row.dataset.position = number;
      return row;
    });
    if (docList.childElementCount !== rows.length || rows.some((row, i) => docList.children[i] !== row)) {
      const lastScroll = docList.scrollLeft;
      docList.replaceChildren(...rows);
      docList.scrollLeft = lastScroll;
    }
    rows[ws.active]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  ws.renderList = renderList;
  bindDocStrip(ws);

  // ---------- 载入 ----------
  const imports = createImportQueue();
  let importIndex = 0;
  const importText = el("span", { role: "status" });
  const importBar = el("div.import-progress", { hidden: true }, importText,
    el("button.btn.btn-ghost", { type: "button", text: "取消导入", onclick: cancelImports }));
  stage.append(importBar);

  function cancelImports() {
    imports.cancel();
    importBar.hidden = true;
  }

  ws.loadFiles = async (files) => {
    const list = Array.from(files ?? []).filter(Boolean);
    if (!list.length) return [];
    const good = list.filter(isImageFile);
    if (!good.length) { toast("这不是图片文件", { type: "error" }); return []; }
    const skipped = list.length - good.length;
    if (skipped) toast(skipped + " 个文件不是图片，已跳过", { type: "error" });

    const errors = [];
    const added = await imports.add(good, {
      // 文件选择器产生的 File 可能仍依赖磁盘路径。逐张读取到浏览器
      // 自己管理的 Blob，让解码、编辑及草稿共用同一份稳定的输入。
      async prepareFile(file) {
        if (!(file instanceof File)) return file;
        const content = await new Response(file.stream()).blob();
        if (content.size !== file.size) throw new Error("原文件读取不完整，请重新选择");
        return new File([content], file.name, { type: file.type, lastModified: file.lastModified });
      },
      prepare: () => {
        if (!ws.editor) {
          importText.textContent = "正在载入编辑工具…";
          importBar.hidden = false;
        }
        return ws.prepareEditor();
      },
      progress(index, total) {
        importText.textContent = "正在解码 " + index + " / " + total;
        importBar.hidden = false;
      },
      failed(file, error) { errors.push(file.name + "：" + (error.message || error)); },
    });
    if (!added) return []; // 已取消，后续批次可能已经开始。
    importBar.hidden = true;
    if (errors.length) {
      const more = errors.length > 1 ? "，另有 " + (errors.length - 1) + " 张读取失败" : "";
      toast(errors[0] + more, { type: "error", ttl: 5000 });
    }
    return ws.appendImages(added);
  };

  // 普通导入和拆帧共用一次性入列逻辑。调用后由工作区持有这些已解码的位图。
  ws.appendImages = (added) => {
    if (!added.length) return [];
    const first = ws.docs.length;
    parkDoc(); // 新图会把当前这张挤下去，先把它的参数存好（以前这一步直接丢掉了）
    for (const doc of added) doc.importIndex = importIndex++;
    ws.docs.push(...added);
    ws.active = first;
    stage.querySelector(".restore-bar")?.remove();
    drop.hidden = true;
    adoptDoc();
    renderList();
    ws.syncStatus();
    emit("load", { added, doc: ws.doc });
    return added;
  };
  ws.load = (file) => ws.loadFiles([file]);

  ws.select = (i) => {
    if (i === ws.active || !ws.docs[i]) return;
    const previous = ws.doc;
    parkDoc();
    ws.active = i;
    adoptDoc();
    // 普通切图只更新前后两项，不重排整条列表，也不打断当前焦点。
    if (previous) syncRow(previous);
    syncRow(ws.doc).scrollIntoView({ block: "nearest", inline: "nearest" });
    syncMaskNote();
    ws.syncStatus();
    emit("select", { doc: ws.doc, index: i });
  };

  function releaseDoc(doc) {
    for (const source of new Set([doc.source, doc.logo, doc.topImage])) {
      if (source) releaseSource(source);
    }
    if (srcCache.doc === doc) srcCache = { doc: null, canvas: null, scale: 0 };
  }

  // 查重批量移出时只切换一次画布、刷新一次列表，避免逐张移除导致反复解码和重绘。
  ws.removeDocs = (docs) => {
    const requested = new Set(docs);
    const removed = new Set(ws.docs.filter(doc => requested.has(doc)));
    if (!removed.size) return 0;
    const current = ws.doc;
    if (removed.has(current)) parkDoc();
    const before = ws.docs.slice(0, ws.active).filter(doc => !removed.has(doc)).length;
    ws.docs = ws.docs.filter(doc => !removed.has(doc));
    lastCopy = lastCopy.filter(item => !removed.has(item.d));
    for (const doc of removed) releaseDoc(doc);
    ws.active = Math.min(before, ws.docs.length - 1);
    drop.hidden = Boolean(ws.doc);
    if (current !== ws.doc) adoptDoc();
    renderList();
    ws.syncStatus();
    if (current !== ws.doc && ws.doc) emit("select", { doc: ws.doc, index: ws.active });
    emit("docs", { docs: ws.docs, index: ws.active });
    return removed.size;
  };
  ws.removeDoc = (i) => ws.removeDocs([ws.docs[i]]);

  /**
   * 按给定下标顺序重排列表（时间线排序用）。只动顺序：不碰像素、不进撤销栈，
   * 当前选中的那张跟着走。下标表非法就原样不动，返回 false。
   */
  ws.reorderDocs = (order) => {
    const n = ws.docs.length;
    if (!Array.isArray(order) || order.length !== n) return false;
    if (new Set(order).size !== n) return false;
    if (order.some((i) => !Number.isInteger(i) || i < 0 || i >= n)) return false;
    const cur = ws.doc;
    const next = order.map((i) => ws.docs[i]);
    if (next.every((d, k) => d === ws.docs[k])) return false;
    ws.docs = next;
    ws.active = Math.max(0, next.indexOf(cur));
    renderList();
    ws.syncStatus();
    emit("docs", { docs: ws.docs, index: ws.active });
    return true;
  };

  ws.clearDocs = () => {
    cancelImports();
    if (!ws.docs.length) return;
    parkDoc();
    for (const d of ws.docs) releaseDoc(d);
    lastCopy = [];
    ws.docs = [];
    ws.active = -1;
    drop.hidden = false;
    adoptDoc();
    renderList();
    ws.syncStatus();
    emit("docs", { docs: ws.docs, index: -1 });
  };

  // ---------- 导出单张 ----------
  let exporting = null;
  ws.cancelExport = () => {
    if (!exporting) return;
    const previous = exporting;
    exporting = null;
    copyBtn.disabled = false;
    status.endExport();
    previous.abort();
  };
  ws.export = (opts, prepared) => singleOutput(opts, prepared);
  copyBtn.addEventListener("click", () => {
    if (!copyBtn.hidden) singleOutput({ format: "png" }, null, true);
  });
  async function singleOutput(opts = {}, prepared = null, copying = false) {
    const doc = ws.doc;
    if (!doc) { toast("先选一张图片", { type: "error" }); return null; }
    const state = opts.state || ws.state;
    const format = opts.format || "jpeg";
    if (exporting) return null;
    const controller = exporting = new AbortController();
    const { signal } = controller;
    copyBtn.disabled = true;
    if (copying) status.beginExport("正在复制 PNG…", ws.cancelExport, "取消复制");
    else status.beginExport("正在编码…", ws.cancelExport);
    try {
      const encode = () => prepared ? prepared(signal)
        : ws.editor.exportImage(doc.source, state, { ...effectOptsOf(ws, opts), signal });
      const res = copying ? await copyPng(encode, signal) : await encode();
      signal.throwIfAborted();
      if (copying) {
        toast(`已复制 PNG（${res.width} × ${res.height}）`, { type: "ok" });
        return res;
      }
      const base = stripExt(baseName(doc.file?.name || "image")) || "image";
      const name = opts.filename || `${base}${opts.suffix ? `-${opts.suffix}` : ""}.${res.ext}`;
      download(res.blob, name);
      emit("export", { ...res, name, format });
      return { ...res, name };
    } catch (err) {
      if (!signal.aborted && err.name !== "AbortError") {
        if (copying) {
          controller.abort();
          toast(err.name === "NotAllowedError" ? "浏览器未允许复制图片，可改用下载。" : "复制失败，" + (err.message || err), { type: "error" });
        } else toast("导出失败，" + (err.message || err), { type: "error" });
      }
      return null;
    } finally {
      // 取消后可立即导出另一张，旧编码结束不能撤掉新任务的进度条。
      if (exporting?.signal === signal) {
        exporting = null;
        copyBtn.disabled = false;
        status.endExport();
      }
    }
  }

  // ---------- 输入 ----------
  const pick = () => input.click();
  ws.pick = pick;
  drop.querySelector(".dropzone").addEventListener("click", pick);
  input.addEventListener("change", () => { ws.loadFiles(input.files); input.value = ""; });

  bindFileTransfer(stage, ws.loadFiles);

  renderList();
  ws.syncStatus();
  return ws;
}

/**
 * 「工作区状态 → exportImage 参数」这张表只写一遍。
 * ws.export 和「套用到全部」共用它 —— 复制一份的话，以后加功能必然漏掉一边。
 * @param {object} ws 工作区
 * @param {object} opts 本次导出的覆盖项（format / quality / targetBytes / regions …）
 * @param {object} over 强制覆盖的键（批量时按图改 regions、关掉坐标相关的项）
 */
export function effectOptsOf(ws, opts, over = {}) {
  const pick = (k, v) => (over[k] !== undefined ? over[k] : v);
  return {
    format: pick("format", opts.format || "jpeg"),
    quality: pick("quality", opts.quality ?? 0.85),
    targetBytes: pick("targetBytes", opts.targetBytes ?? null),
    regions: pick("regions", opts.regions ?? (ws.regions?.length
      ? canvasRegions(ws.regions, opts.state || ws.state, outputSize(opts.state || ws.state)) : null)),
    watermark: pick("watermark", opts.watermark ?? (ws.watermark.text ? ws.watermark : null)),
    stamp: pick("stamp", opts.stamp ?? (ws.stamp.src ? ws.stamp : null)),
    double: pick("double", opts.double ?? (ws.double.src ? ws.double : null)),
    liquify: pick("liquify", ws.liquify),
    inpaint: pick("inpaint", ws.inpaint),
    denoise: pick("denoise", opts.denoise ?? null), // 降噪跟分辨率绑死，只由面板在导出时显式传，不进工作区状态
    dither: pick("dither", opts.dither ?? null), // 抖动是量化，必须排在最后一步，也只由面板在导出时传
    adjust: pick("adjust", ws.adjust),
    wb: pick("wb", ws.wb),
    hue: pick("hue", ws.hue),
    hsl: pick("hsl", ws.hsl),
    lowpoly: pick("lowpoly", ws.lowpoly),
    lighting: pick("lighting", ws.lighting),
    cmyk: pick("cmyk", ws.cmyk),
    docscan: pick("docscan", ws.docscan),
    pixelsort: pick("pixelsort", ws.pixelsort),
    shape: pick("shape", opts.shape ?? (ws.shape.shape === "none" ? null : ws.shape)),
    polar: pick("polar", ws.polar),
    pagecurl: pick("pagecurl", ws.pagecurl),
    gradient: pick("gradient", ws.gradient),
    toning: pick("toning", ws.toning),
    lut: pick("lut", ws.lut),
    colormatch: pick("colormatch", ws.colormatch),
    colorblind: pick("colorblind", ws.colorblind),
    mask: pick("mask", ws.mask),
    annotate: pick("annotate", ws.annotate?.items ?? null),
    replace: pick("replace", ws.replace),
    channel: pick("channel", ws.channel),
    dehaze: pick("dehaze", ws.dehaze),
    glow: pick("glow", ws.glow),
    starburst: pick("starburst", ws.starburst),
    halftone: pick("halftone", ws.halftone),
    retouch: pick("retouch", ws.retouch),
    godray: pick("godray", ws.godray),
    emboss: pick("emboss", ws.emboss),
    redeye: pick("redeye", ws.redeye),
    flare: pick("flare", ws.flare),
    levels: pick("levels", ws.levels),
    shadowhl: pick("shadowhl", ws.shadowhl),
    motion: pick("motion", ws.motion),
    oilpaint: pick("oilpaint", ws.oilpaint),
    sketch: pick("sketch", ws.sketch),
    lineart: pick("lineart", ws.lineart),
    ndgrad: pick("ndgrad", ws.ndgrad),
    aberration: pick("aberration", ws.aberration),
    ripple: pick("ripple", ws.ripple),
    texture: pick("texture", ws.texture),
    speedline: pick("speedline", ws.speedline),
    colorbalance: pick("colorbalance", ws.colorbalance),
    pixelate: pick("pixelate", ws.pixelate),
    orton: pick("orton", ws.orton),
    grain: pick("grain", ws.grain),
    tilt: pick("tilt", ws.tilt),
    radial: pick("radial", ws.radial),
    mono: pick("mono", ws.mono),
    colorpop: pick("colorpop", ws.colorpop),
    lightleak: pick("lightleak", ws.lightleak),
    glitch: pick("glitch", ws.glitch),
    scanline: pick("scanline", ws.scanline),
    bokeh: pick("bokeh", ws.bokeh),
    tonemap: pick("tonemap", ws.tonemap),
    negative: pick("negative", ws.negative),
    chromakey: pick("chromakey", ws.chromakey),
    colortoalpha: pick("colortoalpha", ws.colortoalpha),
    freqsep: pick("freqsep", ws.freqsep),
    deglare: pick("deglare", ws.deglare),
    falsecolor: pick("falsecolor", ws.falsecolor),
    halation: pick("halation", ws.halation),
    anamorphic: pick("anamorphic", ws.anamorphic),
    keystone: pick("keystone", ws.keystone),
    panini: pick("panini", ws.panini),
    defringe: pick("defringe", ws.defringe),
    descreen: pick("descreen", ws.descreen),
    fftnotch: pick("fftnotch", ws.fftnotch),
    deblock: pick("deblock", ws.deblock),
    devignette: pick("devignette", ws.devignette),
    dering: pick("dering", ws.dering),
    deseal: pick("deseal", ws.deseal),
    deconvolve: pick("deconvolve", ws.deconvolve),
    destripe: pick("destripe", ws.destripe),
    chromanoise: pick("chromanoise", ws.chromanoise),
    normalmap: pick("normalmap", ws.normalmap),
    radialfilter: pick("radialfilter", ws.radialfilter),
    loupe: pick("loupe", ws.loupe),
    clone: pick("clone", ws.clone),
    crossprocess: pick("crossprocess", ws.crossprocess),
    primarygrade: pick("primarygrade", ws.primarygrade),
    lumamask: pick("lumamask", ws.lumamask),
    highrec: pick("highrec", ws.highrec),
    contour: pick("contour", ws.contour),
    anaglyph: pick("anaglyph", ws.anaglyph),
    stegano: pick("stegano", ws.stegano),
    typeset: pick("typeset", ws.typeset),
    descratch: pick("descratch", ws.descratch),
    weather: pick("weather", ws.weather),
    longshadow: pick("longshadow", ws.longshadow),
    wetglass: pick("wetglass", ws.wetglass),
    tileable: pick("tileable", ws.tileable),
    deband: pick("deband", ws.deband),
    vintage: pick("vintage", ws.vintage),
    woodcut: pick("woodcut", ws.woodcut),
    cyanotype: pick("cyanotype", ws.cyanotype),
    skyreplace: pick("skyreplace", ws.skyreplace),
    lensdirt: pick("lensdirt", ws.lensdirt),
    meshwarp: pick("meshwarp", ws.meshwarp),
    crayon: pick("crayon", ws.crayon),
    foil: pick("foil", ws.foil),
    marbling: pick("marbling", ws.marbling),
    weave: pick("weave", ws.weave),
    scraperboard: pick("scraperboard", ws.scraperboard),
    waxseal: pick("waxseal", ws.waxseal),
    selective: pick("selective", ws.selective),
    rubbing: pick("rubbing", ws.rubbing),
    crumple: pick("crumple", ws.crumple),
    riso: pick("riso", ws.riso),
    stainedglass: pick("stainedglass", ws.stainedglass),
    fracture: pick("fracture", ws.fracture),
    separation: pick("separation", ws.separation),
    rust: pick("rust", ws.rust),
    woodgrain: pick("woodgrain", ws.woodgrain),
    crackle: pick("crackle", ws.crackle),
    papercut: pick("papercut", ws.papercut),
    twirl: pick("twirl", ws.twirl),
    jigsaw: pick("jigsaw", ws.jigsaw),
    stipple: pick("stipple", ws.stipple),
    stereogram: pick("stereogram", ws.stereogram),
    camouflage: pick("camouflage", ws.camouflage),
    tartan: pick("tartan", ws.tartan),
    engrave: pick("engrave", ws.engrave),
    leather: pick("leather", ws.leather),
    brushedmetal: pick("brushedmetal", ws.brushedmetal),
    frost: pick("frost", ws.frost),
    drybrush: pick("drybrush", ws.drybrush),
    duotonecurve: pick("duotonecurve", ws.duotonecurve),
    indexed: pick("indexed", ws.indexed),
    watercolor: pick("watercolor", ws.watercolor),
    inkwash: pick("inkwash", ws.inkwash),
    curves: pick("curves", ws.curves),
    sharpen: pick("sharpen", ws.sharpen),
    clahe: pick("clahe", ws.clahe),
  };
}

/** 渲染当前图片，所有已导入图片都已初始化编辑模块。 */
export function currentCanvas(ws, maxEdge = 0) {
  return ws.editor.currentCanvas(ws, maxEdge);
}

export function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = el("a", { href: url, download: name, hidden: true });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
