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
import { createState, outputSize, fitPreview, paint, paintCheckerboard, rectToSource, sourceRectToOutput } from "../core/transform.js";
import { exportImage, renderToCanvas, applyPixelEffects } from "../core/pipeline.js";
import { emptyStage, icon, iconButton } from "./shell.js";
import { applyRegions, canvasRegions, sourceRegions } from "../core/redact.js";
import { drawWatermark } from "../core/watermark.js";
import { drawTypeset } from "../core/typeset.js";
import { DEFAULT as ADJUST_DEFAULT } from "../core/adjust.js";
import { DEFAULT as SHARPEN_DEFAULT } from "../core/sharpen.js";
import { DEFAULT as HUE_DEFAULT } from "../core/hue.js";
import { DEFAULT as HSL_DEFAULT } from "../core/hsl.js";
import { DEFAULT as LOWPOLY_DEFAULT } from "../core/lowpoly.js";
import { DEFAULT as LIGHTING_DEFAULT } from "../core/lighting.js";
import { DEFAULT as CMYK_DEFAULT } from "../core/cmyk.js";
import { DEFAULT as DOCSCAN_DEFAULT } from "../core/docscan.js";
import { DEFAULT as PIXELSORT_DEFAULT } from "../core/pixelsort.js";
import { DEFAULT as SHAPE_DEFAULT, applyShape } from "../core/shape.js";
import { DEFAULT as POLAR_DEFAULT, isIdentity as isPolarIdentity } from "../core/polar.js";
import { DEFAULT as PAGECURL_DEFAULT, isIdentity as isPageCurlIdentity } from "../core/pagecurl.js";
import { DEFAULT as GRADIENT_DEFAULT } from "../core/gradient.js";
import { DEFAULT as MONO_DEFAULT, isIdentity as isMonoIdentity } from "../core/mono.js";
import { DEFAULT as CHANNEL_DEFAULT, isIdentity as isChannelIdentity } from "../core/channel.js";
import { DEFAULT as GRAIN_DEFAULT, isIdentity as isGrainIdentity } from "../core/grain.js";
import { DEFAULT as DEHAZE_DEFAULT, isIdentity as isDehazeIdentity } from "../core/dehaze.js";
import { DEFAULT as GLOW_DEFAULT, isIdentity as isGlowIdentity } from "../core/glow.js";
import { DEFAULT as STARBURST_DEFAULT, isIdentity as isStarburstIdentity } from "../core/starburst.js";
import { DEFAULT as HALFTONE_DEFAULT, isIdentity as isHalftoneIdentity } from "../core/halftone.js";
import { DEFAULT as RETOUCH_DEFAULT, isIdentity as isRetouchIdentity } from "../core/retouch.js";
import { DEFAULT as GODRAY_DEFAULT, isIdentity as isGodrayIdentity } from "../core/godray.js";
import { DEFAULT as EMBOSS_DEFAULT, isIdentity as isEmbossIdentity } from "../core/emboss.js";
import { DEFAULT as REDEYE_DEFAULT } from "../core/redeye.js";
import { DEFAULT as FLARE_DEFAULT } from "../core/flare.js";
import { DEFAULT as LEVELS_DEFAULT } from "../core/levels.js";
import { DEFAULT as SHADOWHL_DEFAULT } from "../core/shadowhighlight.js";
import { DEFAULT as MOTION_DEFAULT, isIdentity as isMotionIdentity } from "../core/motion.js";
import { DEFAULT as OILPAINT_DEFAULT } from "../core/oilpaint.js";
import { DEFAULT as SKETCH_DEFAULT } from "../core/sketch.js";
import { DEFAULT as LINEART_DEFAULT, isIdentity as isLineArtIdentity } from "../core/lineart.js";
import { DEFAULT as NDGRAD_DEFAULT } from "../core/ndgrad.js";
import { DEFAULT as RIPPLE_DEFAULT } from "../core/ripple.js";
import { DEFAULT as TEXTURE_DEFAULT } from "../core/texture.js";
import { DEFAULT as SPEEDLINE_DEFAULT } from "../core/speedline.js";
import { DEFAULT as COLORBALANCE_DEFAULT } from "../core/colorbalance.js";
import { DEFAULT as PIXELATE_DEFAULT } from "../core/pixelate.js";
import { DEFAULT as ORTON_DEFAULT } from "../core/orton.js";
import { DEFAULT as COLORPOP_DEFAULT, isIdentity as isColorPopIdentity } from "../core/colorpop.js";
import { DEFAULT as LIGHTLEAK_DEFAULT, isIdentity as isLightLeakIdentity } from "../core/lightleak.js";
import { DEFAULT as GLITCH_DEFAULT, isIdentity as isGlitchIdentity } from "../core/glitch.js";
import { isIdentity as isScanlineIdentity } from "../core/scanline.js";
import { isIdentity as isBokehIdentity } from "../core/bokeh.js";
import { DEFAULT as WEATHER_DEFAULT, isIdentity as isWeatherIdentity } from "../core/weather.js";
import { DEFAULT as LONGSHADOW_DEFAULT, isIdentity as isLongShadowIdentity } from "../core/longshadow.js";
import { DEFAULT as WETGLASS_DEFAULT, isIdentity as isWetglassIdentity } from "../core/wetglass.js";
import { DEFAULT as TILEABLE_DEFAULT, isIdentity as isTileableIdentity } from "../core/tileable.js";
import { DEFAULT as TONEMAP_DEFAULT, isIdentity as isTonemapIdentity } from "../core/tonemap.js";
import { DEFAULT as NEGATIVE_DEFAULT, isIdentity as isNegativeIdentity } from "../core/negative.js";
import { DEFAULT as CHROMAKEY_DEFAULT, isIdentity as isChromakeyIdentity } from "../core/chromakey.js";
import { DEFAULT as COLORTOALPHA_DEFAULT, isIdentity as isColorToAlphaIdentity } from "../core/colortoalpha.js";
import { DEFAULT as FREQSEP_DEFAULT, isIdentity as isFreqsepIdentity } from "../core/freqsep.js";
import { DEFAULT as DEGLARE_DEFAULT, isIdentity as isDeglareIdentity } from "../core/deglare.js";
import { DEFAULT as FALSECOLOR_DEFAULT, isIdentity as isFalsecolorIdentity } from "../core/falsecolor.js";
import { DEFAULT as HALATION_DEFAULT, isIdentity as isHalationIdentity } from "../core/halation.js";
import { DEFAULT as ANAMORPHIC_DEFAULT, isIdentity as isAnamorphicIdentity } from "../core/anamorphic.js";
import { DEFAULT as KEYSTONE_DEFAULT, isIdentity as isKeystoneIdentity } from "../core/keystone.js";
import { DEFAULT as PANINI_DEFAULT, isIdentity as isPaniniIdentity } from "../core/panini.js";
import { DEFAULT as DEFRINGE_DEFAULT, isIdentity as isDefringeIdentity } from "../core/defringe.js";
import { DEFAULT as DESCREEN_DEFAULT, isIdentity as isDescreenIdentity } from "../core/descreen.js";
import { DEFAULT as FFTNOTCH_DEFAULT, isIdentity as isFftNotchIdentity } from "../core/fftnotch.js";
import { DEFAULT as DEBLOCK_DEFAULT, isIdentity as isDeblockIdentity } from "../core/deblock.js";
import { DEFAULT as DEVIGNETTE_DEFAULT, isIdentity as isDevignetteIdentity } from "../core/devignette.js";
import { DEFAULT as DERING_DEFAULT, isIdentity as isDeringIdentity } from "../core/dering.js";
import { DEFAULT as DESEAL_DEFAULT, isIdentity as isDesealIdentity } from "../core/deseal.js";
import { DEFAULT as DECONVOLVE_DEFAULT, isIdentity as isDeconvolveIdentity } from "../core/deconvolve.js";
import { DEFAULT as DESTRIPE_DEFAULT, isIdentity as isDestripeIdentity } from "../core/destripe.js";
import { DEFAULT as CHROMANOISE_DEFAULT, isIdentity as isChromaNoiseIdentity } from "../core/chromanoise.js";
import { DEFAULT as NORMALMAP_DEFAULT, isIdentity as isNormalMapIdentity } from "../core/normalmap.js";
import { DEFAULT as RADIALFILTER_DEFAULT, isIdentity as isRadialFilterIdentity } from "../core/radialfilter.js";
import { DEFAULT as LOUPE_DEFAULT, isIdentity as isLoupeIdentity } from "../core/loupe.js";
import { DEFAULT as CLONE_DEFAULT, isIdentity as isCloneIdentity } from "../core/clone.js";
import { DEFAULT as CROSSPROCESS_DEFAULT, isIdentity as isCrossProcessIdentity } from "../core/crossprocess.js";
import { DEFAULT as PRIMARYGRADE_DEFAULT, isIdentity as isPrimaryGradeIdentity } from "../core/primarygrade.js";
import { DEFAULT as LUMAMASK_DEFAULT, isIdentity as isLumaMaskIdentity } from "../core/lumamask.js";
import { DEFAULT as HIGHREC_DEFAULT, isIdentity as isHighRecIdentity } from "../core/highrec.js";
import { DEFAULT as CONTOUR_DEFAULT, isIdentity as isContourIdentity } from "../core/contour.js";
import { DEFAULT as ANAGLYPH_DEFAULT, isIdentity as isAnaglyphIdentity } from "../core/anaglyph.js";
import { DEFAULT as PREPRESS_DEFAULT } from "../core/prepress.js";
import { DEFAULT as STEGANO_DEFAULT, isIdentity as isSteganoIdentity } from "../core/stegano.js";
import { DEFAULT as TYPESET_DEFAULT, isIdentity as isTypesetIdentity } from "../core/typeset.js";
import { DEFAULT as DESCRATCH_DEFAULT, isIdentity as isDescratchIdentity } from "../core/descratch.js";
import { DEFAULT as DEBAND_DEFAULT, isIdentity as isDebandIdentity } from "../core/deband.js";
import { isIdentity as isVintageIdentity } from "../core/vintage.js";
import { isIdentity as isWoodcutIdentity } from "../core/woodcut.js";
import { DEFAULT as CYANOTYPE_DEFAULT, isIdentity as isCyanotypeIdentity } from "../core/cyanotype.js";
import { DEFAULT as SKYREPLACE_DEFAULT, isIdentity as isSkyReplaceIdentity } from "../core/skyreplace.js";
import { DEFAULT as LENSDIRT_DEFAULT, isIdentity as isLensDirtIdentity } from "../core/lensdirt.js";
import { DEFAULT as MESHWARP_DEFAULT, isIdentity as isMeshWarpIdentity } from "../core/meshwarp.js";
import { DEFAULT as CRAYON_DEFAULT, isIdentity as isCrayonIdentity } from "../core/crayon.js";
import { DEFAULT as FOIL_DEFAULT, isIdentity as isFoilIdentity } from "../core/foil.js";
import { DEFAULT as MARBLING_DEFAULT, isIdentity as isMarblingIdentity } from "../core/marbling.js";
import { DEFAULT as WEAVE_DEFAULT, isIdentity as isWeaveIdentity } from "../core/weave.js";
import { DEFAULT as SCRAPERBOARD_DEFAULT, isIdentity as isScraperboardIdentity } from "../core/scraperboard.js";
import { DEFAULT as WAXSEAL_DEFAULT, isIdentity as isWaxSealIdentity } from "../core/waxseal.js";
import { DEFAULT as SELECTIVE_DEFAULT, isIdentity as isSelectiveIdentity } from "../core/selective.js";
import { DEFAULT as RUBBING_DEFAULT, isIdentity as isRubbingIdentity } from "../core/rubbing.js";
import { DEFAULT as CRUMPLE_DEFAULT, isIdentity as isCrumpleIdentity } from "../core/crumple.js";
import { DEFAULT as RISO_DEFAULT, isIdentity as isRisoIdentity } from "../core/riso.js";
import { DEFAULT as STAINEDGLASS_DEFAULT, isIdentity as isStainedGlassIdentity } from "../core/stainedglass.js";
import { DEFAULT as FRACTURE_DEFAULT, isIdentity as isFractureIdentity } from "../core/fracture.js";
import { DEFAULT as SEPARATION_DEFAULT, isIdentity as isSeparationIdentity } from "../core/separation.js";
import { DEFAULT as RUST_DEFAULT, isIdentity as isRustIdentity } from "../core/rust.js";
import { DEFAULT as WOODGRAIN_DEFAULT, isIdentity as isWoodgrainIdentity } from "../core/woodgrain.js";
import { DEFAULT as CRACKLE_DEFAULT, isIdentity as isCrackleIdentity } from "../core/crackle.js";
import { DEFAULT as PAPERCUT_DEFAULT, isIdentity as isPapercutIdentity } from "../core/papercut.js";
import { DEFAULT as TWIRL_DEFAULT, isIdentity as isTwirlIdentity } from "../core/twirl.js";
import { DEFAULT as JIGSAW_DEFAULT, isIdentity as isJigsawIdentity } from "../core/jigsaw.js";
import { DEFAULT as STIPPLE_DEFAULT, isIdentity as isStippleIdentity } from "../core/stipple.js";
import { DEFAULT as STEREOGRAM_DEFAULT, isIdentity as isStereogramIdentity } from "../core/stereogram.js";
import { DEFAULT as CAMOUFLAGE_DEFAULT, isIdentity as isCamouflageIdentity } from "../core/camouflage.js";
import { DEFAULT as TARTAN_DEFAULT, isIdentity as isTartanIdentity } from "../core/tartan.js";
import { DEFAULT as ENGRAVE_DEFAULT, isIdentity as isEngraveIdentity } from "../core/engrave.js";
import { DEFAULT as LEATHER_DEFAULT, isIdentity as isLeatherIdentity } from "../core/leather.js";
import { DEFAULT as BRUSHEDMETAL_DEFAULT, isIdentity as isBrushedMetalIdentity } from "../core/brushedmetal.js";
import { DEFAULT as FROST_DEFAULT, isIdentity as isFrostIdentity } from "../core/frost.js";
import { DEFAULT as DRYBRUSH_DEFAULT, isIdentity as isDryBrushIdentity } from "../core/drybrush.js";
import { DEFAULT as DUOTONECURVE_DEFAULT, isIdentity as isDuotoneCurveIdentity } from "../core/duotonecurve.js";
import { DEFAULT as INDEXED_DEFAULT, isIdentity as isIndexedIdentity } from "../core/indexed.js";
import { isIdentity as isWatercolorIdentity } from "../core/watercolor.js";
import { DEFAULT as INKWASH_DEFAULT, isIdentity as isInkWashIdentity } from "../core/inkwash.js";
import { DEFAULT as TILT_DEFAULT, isIdentity as isTiltIdentity } from "../core/tilt.js";
import { DEFAULT as RADIAL_DEFAULT, isIdentity as isRadialIdentity } from "../core/radial.js";
import { DEFAULT as KALEIDO_DEFAULT } from "../core/kaleidoscope.js";
import { DEFAULT as OUTLINE_DEFAULT } from "../core/outline.js";
import { DEFAULT as TONING_DEFAULT } from "../core/toning.js";
import { DEFAULT as REPLACE_DEFAULT } from "../core/replace.js";
import { DEFAULT as WB_DEFAULT } from "../core/whitebalance.js";
import { DEFAULT as LENS_DEFAULT } from "../core/lens.js";
import { DEFAULT as LUT_DEFAULT } from "../core/lut.js";
import { DEFAULT as COLORMATCH_DEFAULT } from "../core/colormatch.js";
import { DEFAULT as COLORBLIND_DEFAULT } from "../core/colorblind.js";
import { DEFAULT as MASK_DEFAULT } from "../core/mask.js";
import { DEFAULT as ANN_DEFAULT } from "../core/annotate.js";
import { DEFAULT as CLAHE_DEFAULT } from "../core/clahe.js";
import { isIdentity as isCurveIdentity, DEFAULT as CURVES_DEFAULT } from "../core/curves.js";
import { DEFAULT as WATERMARK_DEFAULT } from "../core/watermark.js";
import { drawStamp, DEFAULT as STAMP_DEFAULT } from "../core/stamp.js";
import { DEFAULT as DOUBLE_DEFAULT, doubleExposure, coverCanvas, isIdentity as isDoubleIdentity } from "../core/doubleexposure.js";
import { DEFAULT as LIQUIFY_DEFAULT } from "../core/liquify.js";
import { DEFAULT as INPAINT_DEFAULT } from "../core/inpaint.js";
import { createHistory } from "../core/history.js";
import { remapSnapshot } from "../core/copyedit.js";
import { formatBytes, baseName, stripExt } from "../core/format.js";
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

  const side = el("aside.side");
  const panel = el("div.side-body");
  const sideTitle = el("h2.side-title", { text: "开始" });
  const sideDescription = el("p.side-desc", { text: "选一张图片开始。" });
  const close = iconButton("close", "关闭工具，回到工作台", () => emit("tool", "start"));
  const maskNote = el("p.mask-note", { role: "note", hidden: true,
    text: "列表中有打码图片。此工具会读取原图，请先从打码面板下载并用成品替换原图。" });
  side.append(el("div.side-heading", {}, sideTitle, close), maskNote, sideDescription, panel);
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
    el("span.sb-grow"), compareBtn,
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
    watermark: { ...WATERMARK_DEFAULT },
    stamp: { ...STAMP_DEFAULT, src: null }, // src 是已解码的 logo，选图后才有
    // 双重曝光：src 是第二张（已解码），跟 stamp.src 一样不进快照
    double: { ...DOUBLE_DEFAULT, src: null },
    // 液化：存笔画不存位移场，预览与导出各按自己的分辨率现算
    liquify: { ...LIQUIFY_DEFAULT },
    inpaint: { ...INPAINT_DEFAULT },
    adjust: { ...ADJUST_DEFAULT },
    // 白平衡：三通道增益，1/1/1 表示不动
    wb: { ...WB_DEFAULT },
    // 色相：整图旋转 + 可选的一段颜色区间，默认都不动
    hue: { ...HUE_DEFAULT, band: null },
    // 分色调整：八段各自 { h, s, l }，嵌套两层所以深拷
    hsl: structuredClone(HSL_DEFAULT),
    // 低多边形：cell 小于下限（4）表示不做
    lowpoly: { ...LOWPOLY_DEFAULT },
    // 打光：amount 为 0 表示不打光
    lighting: { ...LIGHTING_DEFAULT },
    cmyk: { ...CMYK_DEFAULT },
    docscan: { ...DOCSCAN_DEFAULT },
    pixelsort: { ...PIXELSORT_DEFAULT },
    shape: { ...SHAPE_DEFAULT },
    polar: { ...POLAR_DEFAULT },
    pagecurl: { ...PAGECURL_DEFAULT },
    // 渐变映射：按亮度重新上色，stops 为 null 表示不动
    gradient: { ...GRADIENT_DEFAULT, stops: null },
    // 黑白：六个色区的亮度滑块，channels 为 null 表示不动
    mono: { ...MONO_DEFAULT, channels: null, preset: "none" },
    // 通道混合：九宫格矩阵，matrix 为 null 表示不动
    channel: { ...CHANNEL_DEFAULT, matrix: null, preset: "none" },
    // 胶片颗粒：amount 为 0 表示不加
    dehaze: { ...DEHAZE_DEFAULT },
    // 光晕：strength 为 0 表示不加
    glow: { ...GLOW_DEFAULT },
    // 星芒：amount 为 0 表示不甩芒
    starburst: { ...STARBURST_DEFAULT },
    // 半调网点：cell 为 0 表示不套网点
    halftone: { ...HALFTONE_DEFAULT },
    // 磨皮：strength 为 0 表示不磨
    retouch: { ...RETOUCH_DEFAULT },
    // 浮雕压印：depth 为 0 表示不压
    emboss: { ...EMBOSS_DEFAULT },
    redeye: { ...REDEYE_DEFAULT },
    // 镜头光晕：amount 为 0 表示不叠
    flare: { ...FLARE_DEFAULT },
    // 色阶：四个通道各一套黑白场与灰场，主通道满意就不再动分通道
    levels: structuredClone(LEVELS_DEFAULT),
    // 阴影高光：两个强度都为 0 表示不动
    shadowhl: { ...SHADOWHL_DEFAULT },
    // 丁达尔光束：strength 为 0 表示不出光
    godray: { ...GODRAY_DEFAULT },
    // 动感模糊：length 为 0 表示不拖
    motion: { ...MOTION_DEFAULT },
    oilpaint: { ...OILPAINT_DEFAULT },
    sketch: { ...SKETCH_DEFAULT },
    lineart: { ...LINEART_DEFAULT },
    ndgrad: { ...NDGRAD_DEFAULT },
    ripple: { ...RIPPLE_DEFAULT },
    texture: { ...TEXTURE_DEFAULT },
    speedline: { ...SPEEDLINE_DEFAULT },
    colorbalance: { ...COLORBALANCE_DEFAULT, shadows: [...COLORBALANCE_DEFAULT.shadows], midtones: [...COLORBALANCE_DEFAULT.midtones], highlights: [...COLORBALANCE_DEFAULT.highlights] },
    pixelate: { ...PIXELATE_DEFAULT },
    orton: { ...ORTON_DEFAULT },
    colorpop: { ...COLORPOP_DEFAULT },
    lightleak: { ...LIGHTLEAK_DEFAULT },
    glitch: { ...GLITCH_DEFAULT },
    scanline: { period: 3, strength: 0, mask: "none", maskStrength: 0 },
    bokeh: { radius: 0, blades: 0, boost: 45, threshold: 70 },
    weather: { ...WEATHER_DEFAULT },
    longshadow: { ...LONGSHADOW_DEFAULT },
    wetglass: { ...WETGLASS_DEFAULT },
    tileable: { ...TILEABLE_DEFAULT },
    tonemap: { ...TONEMAP_DEFAULT },
    negative: { ...NEGATIVE_DEFAULT },
    chromakey: { ...CHROMAKEY_DEFAULT },
    colortoalpha: { ...COLORTOALPHA_DEFAULT },
    freqsep: { ...FREQSEP_DEFAULT },
    deglare: { ...DEGLARE_DEFAULT },
    falsecolor: { ...FALSECOLOR_DEFAULT },
    halation: { ...HALATION_DEFAULT },
    anamorphic: { ...ANAMORPHIC_DEFAULT },
  keystone: { ...KEYSTONE_DEFAULT },
  panini: { ...PANINI_DEFAULT },
    defringe: { ...DEFRINGE_DEFAULT },
    descreen: { ...DESCREEN_DEFAULT },
    fftnotch: { ...FFTNOTCH_DEFAULT },
    deblock: { ...DEBLOCK_DEFAULT },
    devignette: { ...DEVIGNETTE_DEFAULT },
    dering: { ...DERING_DEFAULT },
    deseal: { ...DESEAL_DEFAULT },
    deconvolve: { ...DECONVOLVE_DEFAULT },
    destripe: { ...DESTRIPE_DEFAULT },
    chromanoise: { ...CHROMANOISE_DEFAULT },
    normalmap: { ...NORMALMAP_DEFAULT },
    radialfilter: { ...RADIALFILTER_DEFAULT },
    loupe: { ...LOUPE_DEFAULT },
    clone: { ...CLONE_DEFAULT },
    crossprocess: { ...CROSSPROCESS_DEFAULT },
    primarygrade: { ...PRIMARYGRADE_DEFAULT },
    lumamask: { ...LUMAMASK_DEFAULT },
    highrec: { ...HIGHREC_DEFAULT },
    contour: { ...CONTOUR_DEFAULT },
    anaglyph: { ...ANAGLYPH_DEFAULT },
    prepress: { ...PREPRESS_DEFAULT },
    stegano: { ...STEGANO_DEFAULT },
    typeset: { ...TYPESET_DEFAULT },
    descratch: { ...DESCRATCH_DEFAULT },
    deband: { ...DEBAND_DEFAULT },
    vintage: { fade: 0, warm: 0, scratch: 0, dust: 0, edge: 0, seed: 12 },
    woodcut: { ink: 0, hatch: 55, grain: 45, bleed: 30, seed: 12 },
    cyanotype: { ...CYANOTYPE_DEFAULT },
    skyreplace: { ...SKYREPLACE_DEFAULT },
    lensdirt: { ...LENSDIRT_DEFAULT },
    meshwarp: { ...MESHWARP_DEFAULT },
    crayon: { ...CRAYON_DEFAULT },
    foil: { ...FOIL_DEFAULT },
    marbling: { ...MARBLING_DEFAULT },
    weave: { ...WEAVE_DEFAULT },
    scraperboard: { ...SCRAPERBOARD_DEFAULT },
    waxseal: { ...WAXSEAL_DEFAULT },
    selective: { ...SELECTIVE_DEFAULT },
    rubbing: { ...RUBBING_DEFAULT },
    crumple: { ...CRUMPLE_DEFAULT },
    riso: { ...RISO_DEFAULT },
    stainedglass: { ...STAINEDGLASS_DEFAULT },
  fracture: { ...FRACTURE_DEFAULT },
  separation: { ...SEPARATION_DEFAULT },
    rust: { ...RUST_DEFAULT },
    woodgrain: { ...WOODGRAIN_DEFAULT },
    crackle: { ...CRACKLE_DEFAULT },
  papercut: { ...PAPERCUT_DEFAULT },
  twirl: { ...TWIRL_DEFAULT },
  jigsaw: { ...JIGSAW_DEFAULT },
  stipple: { ...STIPPLE_DEFAULT },
  stereogram: { ...STEREOGRAM_DEFAULT },
  camouflage: { ...CAMOUFLAGE_DEFAULT },
  tartan: { ...TARTAN_DEFAULT },
  engrave: { ...ENGRAVE_DEFAULT },
    leather: { ...LEATHER_DEFAULT },
    brushedmetal: { ...BRUSHEDMETAL_DEFAULT },
  frost: { ...FROST_DEFAULT },
  drybrush: { ...DRYBRUSH_DEFAULT },
  duotonecurve: { ...DUOTONECURVE_DEFAULT },
  indexed: { ...INDEXED_DEFAULT },
    watercolor: { spread: 0, edge: 55, grain: 40, seed: 12 },
    // 水墨：墨量、洇、骨力、纸四件事，全在这一个对象里
    inkwash: { ...INKWASH_DEFAULT },
    grain: { ...GRAIN_DEFAULT },
    tilt: { ...TILT_DEFAULT },
    radial: { ...RADIAL_DEFAULT },
    kaleido: { ...KALEIDO_DEFAULT },
    outline: { ...OUTLINE_DEFAULT },
    // 镜头畸变：k1 整体弧度，k2 边角，zoom 放大（裁掉校正留下的空白角）
    lens: { ...LENS_DEFAULT },
    // 查色表：data 是 Float32Array，快照里只存引用（表加载完就不再改）
    lut: { ...LUT_DEFAULT },
    // 色调匹配：ref 是参考图的统计（三张 256 箱直方图 + 均值方差），不是参考图本身
    colormatch: { ...COLORMATCH_DEFAULT },
    colorblind: { ...COLORBLIND_DEFAULT },
    // 局部蒙版：只存笔画，导出时按当时的分辨率重新算遮罩
    mask: { ...MASK_DEFAULT },
    // 标注：只存归一化坐标，预览与导出各按当时的分辨率画
    annotate: { ...ANN_DEFAULT },
    // 分色调：暗部/亮部各染一种颜色，sat 为 0 表示不染
    toning: { ...TONING_DEFAULT, preset: "none" },
    replace: { ...REPLACE_DEFAULT },
    // 锐化：amount 正锐化负柔化，0 表示不动
    sharpen: { ...SHARPEN_DEFAULT },
    // 局部对比：strength 0 表示不动
    clahe: { ...CLAHE_DEFAULT },
    // 曲线：默认是一条不改像素的直线
    curves: { ...CURVES_DEFAULT },
    // 前后对比的分界位置 0~1，null 表示不比对
    compare: null,
    status,
    toast,
    // 自定义绘制（拼接页用它画合成结果，替掉单图画布）
    drawCustom: null,
    /** 订阅；返回取消订阅的函数 —— 面板切换时要退订，否则监听越攒越多 */
    on(name, fn) {
      (listeners[name] ??= []).push(fn);
      return () => {
        const arr = listeners[name] ?? [];
        const i = arr.indexOf(fn);
        if (i >= 0) arr.splice(i, 1);
      };
    },
    emit,
    warnIfOriginal(on) {
      readsOriginal = on;
      syncMaskNote();
    },
    setPanel(title, desc, ...nodes) {
      sideTitle.textContent = title;
      sideDescription.textContent = desc || "";
      sideDescription.hidden = !desc;
      panel.replaceChildren(...nodes);
      // 单一下载操作固定在参数区底部，分组内的计算和预览按钮保持原位。
      const primary = panel.querySelectorAll(".btn-primary");
      if (primary.length === 1 && primary[0].matches(".side-body > .pgroup:last-child > button:last-child") &&
          primary[0].textContent.includes("下载")) {
        primary[0].insertAdjacentHTML("afterbegin", icon("download"));
        panel.append(el("div.side-save", {}, primary[0]));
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

  /** 前后对比：左边重画一遍原样，右边留着当前结果，中间一条分界线 */
  function paintComparison(ctx, doc, s, pv) {
    const cut = Math.round(pv.width * ws.compare);
    if (cut > 0) {
      // 裁剪与旋转两边保持一致，否则分界线两侧对不上同一块像素
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, cut, pv.height);
      ctx.clip();
      paintSource(ctx, doc, s, pv);
      ctx.restore();
    }
    const x = Math.min(pv.width - 1, Math.max(0, cut)) + 0.5;
    const cy = pv.height / 2;
    const r = Math.max(9, Math.round(Math.min(pv.width, pv.height) * 0.022));
    ctx.save();
    ctx.strokeStyle = "rgba(255,255,255,.92)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, pv.height);
    ctx.stroke();
    ctx.fillStyle = "rgba(18,22,31,.82)";
    ctx.strokeStyle = "rgba(255,255,255,.92)";
    ctx.beginPath();
    ctx.arc(x, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x - r * 0.42, cy);
    ctx.lineTo(x - r * 0.14, cy);
    ctx.moveTo(x + r * 0.14, cy);
    ctx.lineTo(x + r * 0.42, cy);
    ctx.stroke();
    ctx.restore();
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
      compareBtn.hidden = true;
      emit("preview", { preview: ws.preview });
      return;
    }

    // 自绘面板（留白填充、圆角卡片、镜面倒影、万花筒、贴纸描边、拉直、透视校正、镜头畸变、拼接）画的是加工后的成片，没有"原样"可对照
    compareBtn.hidden = Boolean(ws.drawCustom);
    if (ws.drawCustom) {
      ws.drawCustom();
      paintOverlays();
      emit("preview", { preview: ws.preview });
      // 自绘面板也走同一条提交路径：写回 ws 的参数（万花筒瓣数、倒影高度这些）改完就能撤销。
      // 只存在面板局部变量里的（拉直角度、透视四角）依旧不进栈。
      ws.commit?.();
      return;
    }

    const s = ws.previewMode === "full" ? cropView() : ws.state;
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
    paintCheckerboard(ctx, pv.width, pv.height, 10);
    paintSource(ctx, doc, s, pv);
    if (ws.regions.length) applyRegions(ctx, canvasRegions(ws.regions, s, pv));
    // 双重曝光在预览里也要真的叠一次：不叠的话画布上看到的是单独一张，
    // 调不透明度、换混合模式时画面纹丝不动，只能靠导出才知道效果。
    // 它跟 pipeline.js 里是同一段逻辑，两边都得有 —— 预览不走 renderToCanvas。
    if (ws.double.src && !isDoubleIdentity(ws.double)) {
      const top = coverCanvas(makeCanvas, ctx2d, ws.double.src, pv.width, pv.height, ws.double);
      if (top) {
        const base = ctx.getImageData(0, 0, pv.width, pv.height);
        doubleExposure(base.data, top.data, pv.width, pv.height, ws.double);
        ctx.putImageData(base, 0, 0);
      }
    }
    // 调色 / 曲线 / 局部对比 / 锐化串成一串，只取一次 ImageData。参数与画布大小无关，
    // 预览缩了不用改；只有锐化半径是输出像素单位，得跟着预览比例缩。
    const sharpen = ws.sharpen.amount
      ? { ...ws.sharpen, radius: Math.max(1, (ws.sharpen.radius * pv.width) / Math.max(1, out.width)) }
      : null;
    applyPixelEffects(ctx, pv.width, pv.height, {
      liquify: ws.liquify,
      inpaint: ws.inpaint,
      adjust: ws.adjust,
      wb: ws.wb,
      hue: ws.hue,
      hsl: ws.hsl,
      lowpoly: ws.lowpoly,
      lighting: ws.lighting,
      cmyk: ws.cmyk,
      docscan: ws.docscan,
      pixelsort: ws.pixelsort,
      channel: ws.channel && !isChannelIdentity(ws.channel) ? ws.channel : null,
      dehaze: ws.dehaze && !isDehazeIdentity(ws.dehaze) ? ws.dehaze : null,
      glow: ws.glow && !isGlowIdentity(ws.glow) ? ws.glow : null,
      starburst: ws.starburst && !isStarburstIdentity(ws.starburst) ? ws.starburst : null,
      halftone: ws.halftone && !isHalftoneIdentity(ws.halftone) ? ws.halftone : null,
      retouch: ws.retouch && !isRetouchIdentity(ws.retouch) ? ws.retouch : null,
      godray: ws.godray && !isGodrayIdentity(ws.godray) ? ws.godray : null,
      emboss: ws.emboss && !isEmbossIdentity(ws.emboss) ? ws.emboss : null,
      redeye: ws.redeye,
      flare: ws.flare,
      levels: ws.levels,
      shadowhl: ws.shadowhl,
      motion: ws.motion && !isMotionIdentity(ws.motion) ? ws.motion : null,
      oilpaint: ws.oilpaint,
      sketch: ws.sketch,
      lineart: ws.lineart && !isLineArtIdentity(ws.lineart) ? ws.lineart : null,
      ndgrad: ws.ndgrad,
      ripple: ws.ripple,
      texture: ws.texture,
      speedline: ws.speedline,
      colorbalance: ws.colorbalance,
      pixelate: ws.pixelate,
      orton: ws.orton,
      grain: ws.grain && !isGrainIdentity(ws.grain) ? ws.grain : null,
      tilt: ws.tilt && !isTiltIdentity(ws.tilt) ? ws.tilt : null,
      radial: ws.radial && !isRadialIdentity(ws.radial) ? ws.radial : null,
      mono: ws.mono && !isMonoIdentity(ws.mono) ? ws.mono : null,
      colorpop: ws.colorpop && !isColorPopIdentity(ws.colorpop) ? ws.colorpop : null,
      lightleak: ws.lightleak && !isLightLeakIdentity(ws.lightleak) ? ws.lightleak : null,
      glitch: ws.glitch && !isGlitchIdentity(ws.glitch) ? ws.glitch : null,
      scanline: ws.scanline && !isScanlineIdentity(ws.scanline) ? ws.scanline : null,
      bokeh: ws.bokeh && !isBokehIdentity(ws.bokeh) ? ws.bokeh : null,
      weather: ws.weather && !isWeatherIdentity(ws.weather) ? ws.weather : null,
      longshadow: ws.longshadow && !isLongShadowIdentity(ws.longshadow) ? ws.longshadow : null,
      wetglass: ws.wetglass && !isWetglassIdentity(ws.wetglass) ? ws.wetglass : null,
      tonemap: ws.tonemap && !isTonemapIdentity(ws.tonemap) ? ws.tonemap : null,
      negative: ws.negative && !isNegativeIdentity(ws.negative) ? ws.negative : null,
      chromakey: ws.chromakey && !isChromakeyIdentity(ws.chromakey) ? ws.chromakey : null,
      colortoalpha: ws.colortoalpha && !isColorToAlphaIdentity(ws.colortoalpha) ? ws.colortoalpha : null,
      freqsep: ws.freqsep && !isFreqsepIdentity(ws.freqsep) ? ws.freqsep : null,
      deglare: ws.deglare && !isDeglareIdentity(ws.deglare) ? ws.deglare : null,
      falsecolor: ws.falsecolor && !isFalsecolorIdentity(ws.falsecolor) ? ws.falsecolor : null,
      halation: ws.halation && !isHalationIdentity(ws.halation) ? ws.halation : null,
      anamorphic: ws.anamorphic && !isAnamorphicIdentity(ws.anamorphic) ? ws.anamorphic : null,
    keystone: ws.keystone && !isKeystoneIdentity(ws.keystone) ? ws.keystone : null,
    panini: ws.panini && !isPaniniIdentity(ws.panini) ? ws.panini : null,
      defringe: ws.defringe && !isDefringeIdentity(ws.defringe) ? ws.defringe : null,
      descreen: ws.descreen && !isDescreenIdentity(ws.descreen) ? ws.descreen : null,
      fftnotch: ws.fftnotch && !isFftNotchIdentity(ws.fftnotch) ? ws.fftnotch : null,
      deblock: ws.deblock && !isDeblockIdentity(ws.deblock) ? ws.deblock : null,
      devignette: ws.devignette && !isDevignetteIdentity(ws.devignette) ? ws.devignette : null,
      dering: ws.dering && !isDeringIdentity(ws.dering) ? ws.dering : null,
      deseal: ws.deseal && !isDesealIdentity(ws.deseal) ? ws.deseal : null,
      deconvolve: ws.deconvolve && !isDeconvolveIdentity(ws.deconvolve) ? ws.deconvolve : null,
      destripe: ws.destripe && !isDestripeIdentity(ws.destripe) ? ws.destripe : null,
      chromanoise: ws.chromanoise && !isChromaNoiseIdentity(ws.chromanoise) ? ws.chromanoise : null,
      normalmap: ws.normalmap && !isNormalMapIdentity(ws.normalmap) ? ws.normalmap : null,
      radialfilter: ws.radialfilter && !isRadialFilterIdentity(ws.radialfilter) ? ws.radialfilter : null,
      loupe: ws.loupe && !isLoupeIdentity(ws.loupe) ? ws.loupe : null,
      clone: ws.clone && !isCloneIdentity(ws.clone) ? ws.clone : null,
      crossprocess: ws.crossprocess && !isCrossProcessIdentity(ws.crossprocess) ? ws.crossprocess : null,
      primarygrade: ws.primarygrade && !isPrimaryGradeIdentity(ws.primarygrade) ? ws.primarygrade : null,
      lumamask: ws.lumamask && !isLumaMaskIdentity(ws.lumamask) ? ws.lumamask : null,
      highrec: ws.highrec && !isHighRecIdentity(ws.highrec) ? ws.highrec : null,
      contour: ws.contour && !isContourIdentity(ws.contour) ? ws.contour : null,
      anaglyph: ws.anaglyph && !isAnaglyphIdentity(ws.anaglyph) ? ws.anaglyph : null,
      stegano: ws.stegano && !isSteganoIdentity(ws.stegano) ? ws.stegano : null,
      typeset: ws.typeset && !isTypesetIdentity(ws.typeset) ? ws.typeset : null,
      descratch: ws.descratch && !isDescratchIdentity(ws.descratch) ? ws.descratch : null,
      tileable: ws.tileable && !isTileableIdentity(ws.tileable) ? ws.tileable : null,
      deband: ws.deband && !isDebandIdentity(ws.deband) ? ws.deband : null,
      vintage: ws.vintage && !isVintageIdentity(ws.vintage) ? ws.vintage : null,
      woodcut: ws.woodcut && !isWoodcutIdentity(ws.woodcut) ? ws.woodcut : null,
      cyanotype: ws.cyanotype && !isCyanotypeIdentity(ws.cyanotype) ? ws.cyanotype : null,
      skyreplace: ws.skyreplace && !isSkyReplaceIdentity(ws.skyreplace) ? ws.skyreplace : null,
      lensdirt: ws.lensdirt && !isLensDirtIdentity(ws.lensdirt) ? ws.lensdirt : null,
      meshwarp: ws.meshwarp && !isMeshWarpIdentity(ws.meshwarp) ? ws.meshwarp : null,
      crayon: ws.crayon && !isCrayonIdentity(ws.crayon) ? ws.crayon : null,
      foil: ws.foil && !isFoilIdentity(ws.foil) ? ws.foil : null,
      marbling: ws.marbling && !isMarblingIdentity(ws.marbling) ? ws.marbling : null,
      weave: ws.weave && !isWeaveIdentity(ws.weave) ? ws.weave : null,
      scraperboard: ws.scraperboard && !isScraperboardIdentity(ws.scraperboard) ? ws.scraperboard : null,
      waxseal: ws.waxseal && !isWaxSealIdentity(ws.waxseal) ? ws.waxseal : null,
      selective: ws.selective && !isSelectiveIdentity(ws.selective) ? ws.selective : null,
      rubbing: ws.rubbing && !isRubbingIdentity(ws.rubbing) ? ws.rubbing : null,
      crumple: ws.crumple && !isCrumpleIdentity(ws.crumple) ? ws.crumple : null,
      riso: ws.riso && !isRisoIdentity(ws.riso) ? ws.riso : null,
      stainedglass: ws.stainedglass && !isStainedGlassIdentity(ws.stainedglass) ? ws.stainedglass : null,
      fracture: ws.fracture && !isFractureIdentity(ws.fracture) ? ws.fracture : null,
      separation: ws.separation && !isSeparationIdentity(ws.separation) ? ws.separation : null,
      rust: ws.rust && !isRustIdentity(ws.rust) ? ws.rust : null,
      woodgrain: ws.woodgrain && !isWoodgrainIdentity(ws.woodgrain) ? ws.woodgrain : null,
      crackle: ws.crackle && !isCrackleIdentity(ws.crackle) ? ws.crackle : null,
      papercut: ws.papercut && !isPapercutIdentity(ws.papercut) ? ws.papercut : null,
      twirl: ws.twirl && !isTwirlIdentity(ws.twirl) ? ws.twirl : null,
      jigsaw: ws.jigsaw && !isJigsawIdentity(ws.jigsaw) ? ws.jigsaw : null,
      stipple: ws.stipple && !isStippleIdentity(ws.stipple) ? ws.stipple : null,
      stereogram: ws.stereogram && !isStereogramIdentity(ws.stereogram) ? ws.stereogram : null,
      camouflage: ws.camouflage && !isCamouflageIdentity(ws.camouflage) ? ws.camouflage : null,
      tartan: ws.tartan && !isTartanIdentity(ws.tartan) ? ws.tartan : null,
      engrave: ws.engrave && !isEngraveIdentity(ws.engrave) ? ws.engrave : null,
    leather: ws.leather && !isLeatherIdentity(ws.leather) ? ws.leather : null,
    brushedmetal: ws.brushedmetal && !isBrushedMetalIdentity(ws.brushedmetal) ? ws.brushedmetal : null,
    frost: ws.frost && !isFrostIdentity(ws.frost) ? ws.frost : null,
drybrush: ws.drybrush && !isDryBrushIdentity(ws.drybrush) ? ws.drybrush : null,
duotonecurve: ws.duotonecurve && !isDuotoneCurveIdentity(ws.duotonecurve) ? ws.duotonecurve : null,
      indexed: ws.indexed && !isIndexedIdentity(ws.indexed) ? ws.indexed : null,
      watercolor: ws.watercolor && !isWatercolorIdentity(ws.watercolor) ? ws.watercolor : null,
      inkwash: ws.inkwash && !isInkWashIdentity(ws.inkwash) ? ws.inkwash : null,
      curves: ws.curves && !isCurveIdentity(ws.curves.points) ? ws.curves : null,
      gradient: ws.gradient,
      toning: ws.toning,
      lut: ws.lut,
      colormatch: ws.colormatch,
      colorblind: ws.colorblind,
      polar: ws.polar && !isPolarIdentity(ws.polar) ? ws.polar : null,
      pagecurl: ws.pagecurl && !isPageCurlIdentity(ws.pagecurl) ? ws.pagecurl : null,
      mask: ws.mask,
      annotate: ws.annotate.items,
      replace: ws.replace,
      clahe: ws.clahe,
      sharpen,
    });
    if (ws.stamp.src) drawStamp(ctx, ws.stamp.src, pv.width, pv.height, ws.stamp);
    if (ws.watermark.text) drawWatermark(ctx, ws.watermark, pv.width, pv.height);
    // 预览这条路不走 renderToCanvas，标题卡得在这里单独补一遍 —— 否则画布上
    // 只有水印，改字号换颜色点半天画面纹丝不动（导出却是对的）。
    if (!isTypesetIdentity(ws.typeset)) drawTypeset(ctx, ws.typeset, pv.width, pv.height);
    // 形状裁切在预览里也得真剪一次 —— 预览不走 renderToCanvas，这里补一遍。
    // 剪完把棋盘底垫回去（destination-over 只填透明处），不然留透明的看着像丢了画面。
    if (ws.shape.shape !== "none") {
      applyShape(ctx, pv.width, pv.height, ws.shape);
      ctx.save();
      ctx.globalCompositeOperation = "destination-over";
      paintCheckerboard(ctx, pv.width, pv.height, 10);
      ctx.restore();
    }
    // 极坐标卷成小行星之后圆外是空的，同样垫一层棋盘，不然看着像画面缺了一块。
    if (ws.polar.mode !== "none" && !ws.polar.bg) {
      ctx.save();
      ctx.globalCompositeOperation = "destination-over";
      paintCheckerboard(ctx, pv.width, pv.height, 10);
      ctx.restore();
    }
    if (ws.compare !== null) paintComparison(ctx, doc, s, pv);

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
      meshwarp: { ...ws.meshwarp },
      crayon: { ...ws.crayon },
      foil: { ...ws.foil },
      marbling: { ...ws.marbling },
      weave: { ...ws.weave },
      scraperboard: { ...ws.scraperboard },
      waxseal: { ...ws.waxseal },
      selective: { ...ws.selective },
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

  // 只取一次初始值。新图绝不能用上一张的效果做初始快照。
  const pristine = structuredClone(snapshot());

  function applySnapshot(snap, adopting = false) {
    if (!snap || (!ws.doc && !adopting)) return;
    applying = true;
    if (!snap.state) ws.state = null;
    else ws.state = { ...snap.state, crop: { ...snap.state.crop }, resize: snap.state.resize ? { ...snap.state.resize } : null };
    Object.assign(ws.watermark, snap.watermark);
    // 快照里 stamp.src 是 null：不能 Object.assign 过来，否则刚选的 logo 被抹掉
    const { src: _keepLogo, ...stampParams } = snap.stamp;
    Object.assign(ws.stamp, stampParams);
    // 同理：第二张图也不进快照，撤销时只还原混合参数，不动已经选好的那张
    const { src: _keepTop, ...doubleParams } = snap.double;
    Object.assign(ws.double, doubleParams);
    ws.liquify = { strokes: (snap.liquify?.strokes ?? []).map((k) => ({ ...k })) };
    ws.inpaint = { ...INPAINT_DEFAULT, ...(snap.inpaint ?? {}), strokes: (snap.inpaint?.strokes ?? []).map((k) => ({ ...k })) };
    Object.assign(ws.adjust, snap.adjust);
    ws.wb = { ...snap.wb };
    ws.hue = { rotate: snap.hue.rotate, band: snap.hue.band ? { ...snap.hue.band } : null };
    ws.hsl = structuredClone(snap.hsl ?? HSL_DEFAULT);
  ws.lowpoly = { ...LOWPOLY_DEFAULT, ...(snap.lowpoly ?? {}) };
  ws.lighting = { ...LIGHTING_DEFAULT, ...(snap.lighting ?? {}) };
  ws.cmyk = { ...CMYK_DEFAULT, ...(snap.cmyk ?? {}) };
  ws.docscan = { ...DOCSCAN_DEFAULT, ...(snap.docscan ?? {}) };
  ws.pixelsort = { ...PIXELSORT_DEFAULT, ...(snap.pixelsort ?? {}) };
  ws.shape = { ...SHAPE_DEFAULT, ...(snap.shape ?? {}) };
  ws.polar = { ...POLAR_DEFAULT, ...(snap.polar ?? {}) };
  ws.pagecurl = { ...PAGECURL_DEFAULT, ...(snap.pagecurl ?? {}) };
    ws.gradient = { preset: snap.gradient.preset, blend: snap.gradient.blend, stops: snap.gradient.stops };
    ws.mono = { preset: snap.mono.preset, amount: snap.mono.amount, channels: snap.mono.channels ? { ...snap.mono.channels } : null };
    ws.channel = { preset: snap.channel.preset, amount: snap.channel.amount, matrix: snap.channel.matrix ? snap.channel.matrix.map((row) => [...row]) : null };
    ws.dehaze = { ...snap.dehaze };
    ws.glow = { ...snap.glow };
    ws.starburst = { ...snap.starburst };
    ws.halftone = { ...snap.halftone };
    ws.retouch = { ...snap.retouch };
    ws.godray = { ...snap.godray };
    ws.emboss = { ...snap.emboss };
    ws.redeye = { ...snap.redeye };
    ws.flare = { ...snap.flare };
    ws.levels = structuredClone(snap.levels);
    ws.shadowhl = { ...snap.shadowhl };
    ws.motion = { ...snap.motion };
    ws.oilpaint = { ...snap.oilpaint };
    ws.sketch = { ...snap.sketch };
    ws.lineart = { ...snap.lineart };
    ws.ndgrad = { ...snap.ndgrad };
    ws.ripple = { ...snap.ripple };
    ws.texture = { ...snap.texture };
    ws.speedline = { ...snap.speedline };
    ws.colorbalance = { ...snap.colorbalance, shadows: [...snap.colorbalance.shadows], midtones: [...snap.colorbalance.midtones], highlights: [...snap.colorbalance.highlights] };
    ws.pixelate = { ...snap.pixelate };
    ws.orton = { ...snap.orton };
    ws.colorpop = { ...snap.colorpop };
    ws.lightleak = { ...snap.lightleak };
    ws.glitch = { ...snap.glitch };
    ws.scanline = { ...snap.scanline };
    ws.bokeh = { ...snap.bokeh };
    ws.weather = { ...(snap.weather ?? WEATHER_DEFAULT) };
    ws.tonemap = { ...(snap.tonemap ?? TONEMAP_DEFAULT) };
    ws.negative = { ...(snap.negative ?? NEGATIVE_DEFAULT) };
    ws.chromakey = { ...(snap.chromakey ?? CHROMAKEY_DEFAULT) };
    ws.colortoalpha = { ...(snap.colortoalpha ?? COLORTOALPHA_DEFAULT) };
    ws.freqsep = { ...(snap.freqsep ?? FREQSEP_DEFAULT) };
    ws.deglare = { ...(snap.deglare ?? DEGLARE_DEFAULT) };
    ws.falsecolor = { ...(snap.falsecolor ?? FALSECOLOR_DEFAULT) };
    ws.halation = { ...(snap.halation ?? HALATION_DEFAULT) };
    ws.anamorphic = { ...(snap.anamorphic ?? ANAMORPHIC_DEFAULT) };
  ws.keystone = { ...(snap.keystone ?? KEYSTONE_DEFAULT) };
  ws.panini = { ...(snap.panini ?? PANINI_DEFAULT) };
    ws.defringe = { ...(snap.defringe ?? DEFRINGE_DEFAULT) };
    ws.descreen = { ...(snap.descreen ?? DESCREEN_DEFAULT) };
    ws.fftnotch = { ...(snap.fftnotch ?? FFTNOTCH_DEFAULT) };
    ws.deblock = { ...(snap.deblock ?? DEBLOCK_DEFAULT) };
    ws.devignette = { ...(snap.devignette ?? DEVIGNETTE_DEFAULT) };
    ws.dering = { ...(snap.dering ?? DERING_DEFAULT) };
    ws.deseal = { ...(snap.deseal ?? DESEAL_DEFAULT) };
    ws.deconvolve = { ...(snap.deconvolve ?? DECONVOLVE_DEFAULT) };
    ws.destripe = { ...(snap.destripe ?? DESTRIPE_DEFAULT) };
    ws.chromanoise = { ...(snap.chromanoise ?? CHROMANOISE_DEFAULT) };
    ws.normalmap = { ...(snap.normalmap ?? NORMALMAP_DEFAULT) };
    ws.radialfilter = { ...(snap.radialfilter ?? RADIALFILTER_DEFAULT) };
    ws.loupe = { ...(snap.loupe ?? LOUPE_DEFAULT) };
    ws.clone = {
      opacity: snap.clone?.opacity ?? CLONE_DEFAULT.opacity,
      strokes: (snap.clone?.strokes ?? []).map((s) => ({ ...s })),
    };
    ws.crossprocess = { ...(snap.crossprocess ?? CROSSPROCESS_DEFAULT) };
    ws.primarygrade = { ...(snap.primarygrade ?? PRIMARYGRADE_DEFAULT) };
    ws.lumamask = { ...(snap.lumamask ?? LUMAMASK_DEFAULT) };
    ws.highrec = { ...(snap.highrec ?? HIGHREC_DEFAULT) };
    ws.contour = { ...(snap.contour ?? CONTOUR_DEFAULT) };
    ws.anaglyph = { ...(snap.anaglyph ?? ANAGLYPH_DEFAULT) };
    ws.prepress = { ...(snap.prepress ?? PREPRESS_DEFAULT) };
    ws.stegano = { ...(snap.stegano ?? STEGANO_DEFAULT) };
    ws.typeset = { ...(snap.typeset ?? TYPESET_DEFAULT) };
    ws.descratch = { ...(snap.descratch ?? DESCRATCH_DEFAULT) };
    ws.longshadow = { ...(snap.longshadow ?? LONGSHADOW_DEFAULT) };
    ws.wetglass = { ...(snap.wetglass ?? WETGLASS_DEFAULT) };
    ws.tileable = { ...(snap.tileable ?? TILEABLE_DEFAULT) };
    ws.deband = { ...(snap.deband ?? DEBAND_DEFAULT) };
    ws.vintage = { ...snap.vintage };
    ws.woodcut = { ...snap.woodcut };
    ws.cyanotype = { ...(snap.cyanotype ?? CYANOTYPE_DEFAULT) };
    ws.skyreplace = { ...(snap.skyreplace ?? SKYREPLACE_DEFAULT) };
    ws.lensdirt = { ...(snap.lensdirt ?? LENSDIRT_DEFAULT) };
    ws.meshwarp = { ...(snap.meshwarp ?? MESHWARP_DEFAULT) };
    ws.crayon = { ...(snap.crayon ?? CRAYON_DEFAULT) };
    ws.foil = { ...(snap.foil ?? FOIL_DEFAULT) };
    ws.marbling = { ...(snap.marbling ?? MARBLING_DEFAULT) };
    ws.weave = { ...(snap.weave ?? WEAVE_DEFAULT) };
    ws.scraperboard = { ...(snap.scraperboard ?? SCRAPERBOARD_DEFAULT) };
    ws.waxseal = { ...(snap.waxseal ?? WAXSEAL_DEFAULT) };
    ws.selective = { ...(snap.selective ?? SELECTIVE_DEFAULT) };
    ws.rubbing = { ...(snap.rubbing ?? RUBBING_DEFAULT) };
    ws.crumple = { ...(snap.crumple ?? CRUMPLE_DEFAULT) };
    ws.riso = { ...(snap.riso ?? RISO_DEFAULT) };
    ws.stainedglass = { ...(snap.stainedglass ?? STAINEDGLASS_DEFAULT) };
  ws.fracture = { ...(snap.fracture ?? FRACTURE_DEFAULT) };
  ws.separation = { ...(snap.separation ?? SEPARATION_DEFAULT) };
    ws.rust = { ...(snap.rust ?? RUST_DEFAULT) };
    ws.woodgrain = { ...(snap.woodgrain ?? WOODGRAIN_DEFAULT) };
    ws.crackle = { ...(snap.crackle ?? CRACKLE_DEFAULT) };
    ws.papercut = { ...(snap.papercut ?? PAPERCUT_DEFAULT) };
    ws.twirl = { ...(snap.twirl ?? TWIRL_DEFAULT) };
    ws.jigsaw = { ...(snap.jigsaw ?? JIGSAW_DEFAULT) };
    ws.stipple = { ...(snap.stipple ?? STIPPLE_DEFAULT) };
    ws.stereogram = { ...(snap.stereogram ?? STEREOGRAM_DEFAULT) };
    ws.camouflage = { ...(snap.camouflage ?? CAMOUFLAGE_DEFAULT) };
    ws.tartan = { ...(snap.tartan ?? TARTAN_DEFAULT) };
    ws.engrave = { ...(snap.engrave ?? ENGRAVE_DEFAULT) };
    ws.leather = { ...(snap.leather ?? LEATHER_DEFAULT) };
    ws.brushedmetal = { ...(snap.brushedmetal ?? BRUSHEDMETAL_DEFAULT) };
    ws.frost = { ...(snap.frost ?? FROST_DEFAULT) };
  ws.drybrush = { ...(snap.drybrush ?? DRYBRUSH_DEFAULT) };
  ws.duotonecurve = { ...(snap.duotonecurve ?? DUOTONECURVE_DEFAULT) };
    ws.indexed = { ...(snap.indexed ?? INDEXED_DEFAULT) };
    ws.watercolor = { ...snap.watercolor };
    ws.inkwash = { ...(snap.inkwash ?? INKWASH_DEFAULT) };
    ws.grain = { ...snap.grain };
    ws.tilt = { ...snap.tilt };
    ws.radial = { ...snap.radial };
    ws.kaleido = { ...snap.kaleido };
    ws.outline = { ...snap.outline };
    ws.lens = { ...snap.lens };
    ws.lut = { ...snap.lut };
    ws.colormatch = { ...snap.colormatch };
    ws.colorblind = { ...snap.colorblind };
    ws.mask = { strokes: snap.mask.strokes.map((s) => ({ ...s })), invert: snap.mask.invert };
    ws.annotate = { items: snap.annotate.items.map((it) => ({ ...it })) };
    ws.toning = { preset: snap.toning.preset, balance: snap.toning.balance, shadow: { ...snap.toning.shadow }, highlight: { ...snap.toning.highlight } };
    ws.replace = { ...snap.replace, from: snap.replace.from ? [...snap.replace.from] : null, to: [...snap.replace.to] };
    Object.assign(ws.sharpen, snap.sharpen);
    Object.assign(ws.clahe, snap.clahe);
    ws.curves = { points: snap.curves.points.map((p) => ({ ...p })) };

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
    ws.compare = null;
    compareBtn.setAttribute("aria-pressed", "false");
    compareBtn.classList.remove("is-on");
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
    // 新旧图都要重新绑定面板，否则滑杆仍写在上一张的参数对象上。
    emit("history", { snapshot: snapshot(), canUndo: history.canUndo(), canRedo: history.canRedo() });
  }

  /** 当前这张的整份参数（「套用参数」面板要用） */
  ws.snapshotNow = () => (ws.doc ? snapshot() : null);

  /**
   * 把当前这张的参数写进列表里别的图：不导出像素，只写各自的编辑状态。
   * 位置类（裁剪框、打码框）按比例缩放；图章笔触这类绑死像素的会丢掉并回报。
   * @param {number[]} indices 目标下标（当前这张不会被动）
   * @param {{geometry?:boolean}} [opts]
   * @returns {{ok:boolean, count:number, dropped:string[]}}
   */
  /** 上一次「套用参数」动过哪几张、各自之前是什么样 —— 「撤掉上次套的」靠它 */
  let lastCopy = [];
  ws.canRevertCopy = () => lastCopy.length > 0;

  ws.copyToDocs = (indices = [], { geometry = true } = {}) => {
    const src = ws.doc;
    if (!src) return { ok: false, count: 0, dropped: [] };
    const snap = snapshot();
    const from = { width: src.width, height: src.height };
    let count = 0;
    const dropped = new Set();
    const undo = [];
    for (const i of new Set(indices)) {
      const d = ws.docs[i];
      if (!d || i === ws.active) continue;
      const r = remapSnapshot(snap, from, { width: d.width, height: d.height }, { geometry });
      r.dropped.forEach((x) => dropped.add(x));
      // 套之前的样子记一份：面板上「撤掉上次套的」用它整批还原（含各自原来的撤销栈）
      undo.push({ d, prev: { snap: d.snap, hist: d.hist, edited: Boolean(d.edited) } });
      d.snap = r.snap;
      // 这张自己的撤销栈从"套用参数"这一步起步，之后接着改照常记步
      const h = createHistory();
      h.reset(r.snap, "套用参数", null);
      d.hist = h;
      d.edited = true;
      count += 1;
    }
    if (count) lastCopy = undo;
    renderList();
    emit("docs", { docs: ws.docs, index: ws.active });
    return { ok: true, count, dropped: [...dropped] };
  };

  /**
   * 整批撤掉上一次「套用参数」：每张回到套之前的样子（原来的参数、原来的撤销栈）。
   * @returns {number} 撤了几张
   */
  ws.revertCopy = () => {
    let n = 0;
    for (const { d, prev } of lastCopy) {
      if (!ws.docs.includes(d)) continue;
      d.snap = prev.snap;
      d.hist = prev.hist;
      d.edited = prev.edited;
      // 套完可能已经点开其中一张在看了：它就是当前这张，光改存档看不见，得当场装回来
      if (d === ws.doc) adoptDoc();
      n += 1;
    }
    lastCopy = [];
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
    if (tag === "INPUT" || tag === "TEXTAREA" || e.target?.isContentEditable) return;
    const redo = key === "y" || e.shiftKey;
    if (redo ? ws.redo() : ws.undo()) e.preventDefault();
    else if (history.canUndo() || history.canRedo()) e.preventDefault();
  });

  // ---------- 前后对比 ----------
  let suspendedOverlay = null;
  ws.setCompare = (v) => {
    if (v !== null && ws.compare === null) {
      suspendedOverlay = Object.keys(overlays).find((key) => !overlays[key].layer.hidden);
    }
    ws.compare = v === null ? null : Math.min(1, Math.max(0, v));
    compareBtn.setAttribute("aria-pressed", String(ws.compare !== null));
    compareBtn.classList.toggle("is-on", ws.compare !== null);
    if (ws.compare !== null) hideOverlays(null); // 分界线与裁剪框抢同一块画布，只能显示一个
    if (ws.compare === null && suspendedOverlay) {
      const name = suspendedOverlay;
      suspendedOverlay = null;
      showOverlay(name);
    }
    ws.render();
  };
  ws.toggleCompare = () => ws.setCompare(ws.compare === null ? 0.5 : null);
  compareBtn.addEventListener("click", () => ws.toggleCompare());

  let dragging = null;
  const cutFromEvent = (e) => {
    const r = canvas.getBoundingClientRect();
    return r.width ? (e.clientX - r.left) / r.width : 0.5;
  };
  canvas.addEventListener("pointerdown", (e) => {
    if (ws.compare === null) return;
    dragging = e.pointerId;
    // 合成事件（测试与自动化）没有真实指针，捕获会抛 NotFoundError；捕获失败不影响拖动
    try { canvas.setPointerCapture(e.pointerId); } catch { /* 没真指针就当没捕获 */ }
    ws.setCompare(cutFromEvent(e));
  });
  canvas.addEventListener("pointermove", (e) => {
    if (dragging !== e.pointerId) return;
    ws.setCompare(cutFromEvent(e));
  });
  const endDrag = (e) => {
    if (dragging !== e.pointerId) return;
    dragging = null;
    if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
  };
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);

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
      : name === "redact" ? createRedactOverlay(inner, canvas, (list) => {
        // redact 浮层自己维护框，这里只把快照接过来：预览与导出都读 ws.regions
        ws.regions = list.length && ws.state ? sourceRegions(list, ws.state, canvas) : [];
        emit("regions", { regions: ws.regions });
        ws.renderSoon();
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
  function renderList() {
    syncMaskNote();
    sort.hidden = ws.docs.length < 2;
    docCount.textContent = String(ws.docs.length);
    const lastScroll = docList.scrollLeft;
    docList.replaceChildren();
    if (!ws.docs.length) {
      docList.append(el("div.doc-empty", { text: "还没有图片" }));
      return;
    }
    ws.docs.forEach((doc, i) => {
      const del = el("button.doc-del", {
        type: "button",
        title: "移除这张",
        "aria-label": `移除 ${doc.file.name}`,
        html: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>`,
      });
      if (!doc.thumb) {
        const thumb = el("canvas", { width: 88, height: 88, class: "doc-thumb", "aria-hidden": "true" });
        const k = Math.max(88 / doc.width, 88 / doc.height);
        const w = doc.width * k, h = doc.height * k;
        thumb.getContext("2d").drawImage(doc.source, (88 - w) / 2, (88 - h) / 2, w, h);
        doc.thumb = thumb;
      }
      const row = el("div.doc-row" + (i === ws.active ? ".is-active" : "") + (doc.edited ? ".is-edited" : ""), { title: doc.file.name },
        el("button.doc-open", {
          type: "button", "aria-pressed": String(i === ws.active), draggable: String(ws.docs.length > 1),
          "aria-keyshortcuts": "ArrowLeft ArrowRight Alt+ArrowLeft Alt+ArrowRight Home End",
        }, doc.thumb,
          el("span.doc-name", { text: doc.file.name }),
          el("span.doc-meta", { text: `${doc.width} × ${doc.height} · ${formatBytes(doc.file.size)}` }),
        ), del,
      );
      row.addEventListener("click", () => {
        ws.select(i);
        docList.children[i]?.querySelector(".doc-open")?.focus({ preventScroll: true });
      });
      del.addEventListener("click", (e) => { e.stopPropagation(); ws.removeDoc(i); });
      docList.append(row);
    });
    docList.scrollLeft = lastScroll;
    docList.children[ws.active]?.scrollIntoView({ block: "nearest", inline: "nearest" });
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
    parkDoc();
    ws.active = i;
    adoptDoc();
    renderList();
    ws.syncStatus();
    emit("select", { doc: ws.doc, index: i });
  };

  function releaseDoc(doc) {
    for (const source of new Set([doc.source, doc.logo, doc.topImage])) {
      if (source) releaseSource(source);
    }
    if (srcCache.doc === doc) srcCache = { doc: null, canvas: null, scale: 0 };
  }

  ws.removeDoc = (i) => {
    if (!ws.docs[i]) return;
    const current = ws.doc;
    if (i === ws.active) parkDoc();
    const [doc] = ws.docs.splice(i, 1);
    lastCopy = lastCopy.filter((item) => item.d !== doc);
    releaseDoc(doc);
    if (i < ws.active) ws.active -= 1;
    ws.active = Math.min(ws.active, ws.docs.length - 1);
    drop.hidden = Boolean(ws.doc);
    if (current !== ws.doc) adoptDoc();
    renderList();
    ws.syncStatus();
    if (current !== ws.doc && ws.doc) emit("select", { doc: ws.doc, index: ws.active });
    emit("docs", { docs: ws.docs, index: ws.active });
  };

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
  ws.export = async (opts = {}) => {
    const doc = ws.doc;
    if (!doc) { toast("先选一张图片", { type: "error" }); return null; }
    const state = opts.state || ws.state;
    const format = opts.format || "jpeg";
    status.show("正在编码…");
    try {
      const res = await exportImage(doc.source, state, effectOptsOf(ws, opts));
      const base = stripExt(baseName(doc.file?.name || "image")) || "image";
      const name = opts.filename || `${base}${opts.suffix ? `-${opts.suffix}` : ""}.${res.ext}`;
      download(res.blob, name);
      status.done(`已导出 ${formatBytes(res.blob.size)}`);
      emit("export", { ...res, name, format });
      return { ...res, name };
    } catch (err) {
      status.error(String(err.message || err));
      return null;
    }
  };

  // ---------- 输入 ----------
  const pick = () => input.click();
  ws.pick = pick;
  drop.querySelector(".dropzone").addEventListener("click", pick);
  input.addEventListener("change", () => { ws.loadFiles(input.files); input.value = ""; });

  let dragDepth = 0;
  stage.addEventListener("dragenter", (e) => { e.preventDefault(); dragDepth++; stage.classList.add("is-drag"); });
  stage.addEventListener("dragover", (e) => e.preventDefault());
  stage.addEventListener("dragleave", () => { if (--dragDepth <= 0) { dragDepth = 0; stage.classList.remove("is-drag"); } });
  stage.addEventListener("drop", (e) => {
    e.preventDefault();
    dragDepth = 0;
    stage.classList.remove("is-drag");
    ws.loadFiles(e.dataTransfer?.files);
  });

  document.addEventListener("paste", (e) => {
    if (document.querySelector("dialog[open]") || document.body.classList.contains("is-searching")) return;
    const items = [...(e.clipboardData?.items ?? [])].filter((i) => i.type.startsWith("image/"));
    if (!items.length) return;
    e.preventDefault();
    ws.loadFiles(items.map((i) => i.getAsFile()).filter(Boolean));
  });

  renderList();
  ws.syncStatus();
  return ws;
}

/**
 * 当前这张图渲染到输出分辨率后的画布（含裁剪旋转、打码、调色、水印）。
 * 面板里凡是要"按导出那样看整张图"的地方都走这里 —— 顺序只写一遍，
 * 改动管线时不会漏掉某个面板。
 *
 * maxEdge 给一个上限可以只要缩略图：120MP 的图直接渲染整张会吃掉近 500MB，
 * 取色、预览这类"只要看个大概"的场景按比例缩到这个边长再算。
 */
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

/**
 * 每个效果键的默认参数。给「套用到全部」判断「到底调过什么」用。
 *
 * 为什么不能只看 `amount > 0`：`channel` 的默认 amount 是 1（恒等值是 1 不是 0），
 * `stainedglass` 的默认 amount 是 100。按 amount>0 判断的话，什么都没调的图
 * 会被认成「调了两个效果」。
 *
 * 这张表从状态初始化那一块抄下来，键名一致 —— 加新效果时两边一起加，
 * `test/applyall.test.js` 会核对表格与状态键是否对得上。
 */
export function effectDefaults() {
  return {
    watermark: WATERMARK_DEFAULT,
    liquify: LIQUIFY_DEFAULT,
    inpaint: INPAINT_DEFAULT,
    adjust: ADJUST_DEFAULT,
    wb: WB_DEFAULT,
    lowpoly: LOWPOLY_DEFAULT,
    lighting: LIGHTING_DEFAULT,
    cmyk: CMYK_DEFAULT,
    docscan: DOCSCAN_DEFAULT,
    pixelsort: PIXELSORT_DEFAULT,
    shape: SHAPE_DEFAULT,
    polar: POLAR_DEFAULT,
    pagecurl: PAGECURL_DEFAULT,
    dehaze: DEHAZE_DEFAULT,
    glow: GLOW_DEFAULT,
    starburst: STARBURST_DEFAULT,
    halftone: HALFTONE_DEFAULT,
    retouch: RETOUCH_DEFAULT,
    emboss: EMBOSS_DEFAULT,
    redeye: REDEYE_DEFAULT,
    flare: FLARE_DEFAULT,
    shadowhl: SHADOWHL_DEFAULT,
    godray: GODRAY_DEFAULT,
    motion: MOTION_DEFAULT,
    oilpaint: OILPAINT_DEFAULT,
    sketch: SKETCH_DEFAULT,
    lineart: LINEART_DEFAULT,
    ndgrad: NDGRAD_DEFAULT,
    ripple: RIPPLE_DEFAULT,
    texture: TEXTURE_DEFAULT,
    speedline: SPEEDLINE_DEFAULT,
    pixelate: PIXELATE_DEFAULT,
    orton: ORTON_DEFAULT,
    colorpop: COLORPOP_DEFAULT,
    lightleak: LIGHTLEAK_DEFAULT,
    glitch: GLITCH_DEFAULT,
    weather: WEATHER_DEFAULT,
    longshadow: LONGSHADOW_DEFAULT,
    wetglass: WETGLASS_DEFAULT,
    tileable: TILEABLE_DEFAULT,
    tonemap: TONEMAP_DEFAULT,
    negative: NEGATIVE_DEFAULT,
    chromakey: CHROMAKEY_DEFAULT,
    colortoalpha: COLORTOALPHA_DEFAULT,
    freqsep: FREQSEP_DEFAULT,
    deglare: DEGLARE_DEFAULT,
    falsecolor: FALSECOLOR_DEFAULT,
    halation: HALATION_DEFAULT,
    anamorphic: ANAMORPHIC_DEFAULT,
  keystone: KEYSTONE_DEFAULT,
  panini: PANINI_DEFAULT,
    defringe: DEFRINGE_DEFAULT,
    descreen: DESCREEN_DEFAULT,
    fftnotch: FFTNOTCH_DEFAULT,
    deblock: DEBLOCK_DEFAULT,
    devignette: DEVIGNETTE_DEFAULT,
    dering: DERING_DEFAULT,
    deseal: DESEAL_DEFAULT,
    deconvolve: DECONVOLVE_DEFAULT,
    destripe: DESTRIPE_DEFAULT,
    chromanoise: CHROMANOISE_DEFAULT,
    normalmap: NORMALMAP_DEFAULT,
    radialfilter: RADIALFILTER_DEFAULT,
    loupe: LOUPE_DEFAULT,
    clone: CLONE_DEFAULT,
    crossprocess: CROSSPROCESS_DEFAULT,
    primarygrade: PRIMARYGRADE_DEFAULT,
    lumamask: LUMAMASK_DEFAULT,
    highrec: HIGHREC_DEFAULT,
    contour: CONTOUR_DEFAULT,
    anaglyph: ANAGLYPH_DEFAULT,
    prepress: PREPRESS_DEFAULT,
    stegano: STEGANO_DEFAULT,
    typeset: TYPESET_DEFAULT,
    descratch: DESCRATCH_DEFAULT,
    deband: DEBAND_DEFAULT,
    cyanotype: CYANOTYPE_DEFAULT,
    skyreplace: SKYREPLACE_DEFAULT,
    lensdirt: LENSDIRT_DEFAULT,
    meshwarp: MESHWARP_DEFAULT,
    crayon: CRAYON_DEFAULT,
    foil: FOIL_DEFAULT,
    marbling: MARBLING_DEFAULT,
    weave: WEAVE_DEFAULT,
    scraperboard: SCRAPERBOARD_DEFAULT,
    waxseal: WAXSEAL_DEFAULT,
    selective: SELECTIVE_DEFAULT,
    rubbing: RUBBING_DEFAULT,
    crumple: CRUMPLE_DEFAULT,
    riso: RISO_DEFAULT,
    stainedglass: STAINEDGLASS_DEFAULT,
    fracture: FRACTURE_DEFAULT,
    separation: SEPARATION_DEFAULT,
    rust: RUST_DEFAULT,
    woodgrain: WOODGRAIN_DEFAULT,
    crackle: CRACKLE_DEFAULT,
    papercut: PAPERCUT_DEFAULT,
    twirl: TWIRL_DEFAULT,
    jigsaw: JIGSAW_DEFAULT,
    stipple: STIPPLE_DEFAULT,
    stereogram: STEREOGRAM_DEFAULT,
    camouflage: CAMOUFLAGE_DEFAULT,
    tartan: TARTAN_DEFAULT,
    engrave: ENGRAVE_DEFAULT,
    leather: LEATHER_DEFAULT,
    brushedmetal: BRUSHEDMETAL_DEFAULT,
    frost: FROST_DEFAULT,
    drybrush: DRYBRUSH_DEFAULT,
    duotonecurve: DUOTONECURVE_DEFAULT,
    indexed: INDEXED_DEFAULT,
    inkwash: INKWASH_DEFAULT,
    grain: GRAIN_DEFAULT,
    tilt: TILT_DEFAULT,
    radial: RADIAL_DEFAULT,
    kaleido: KALEIDO_DEFAULT,
    outline: OUTLINE_DEFAULT,
    lens: LENS_DEFAULT,
    lut: LUT_DEFAULT,
    colormatch: COLORMATCH_DEFAULT,
    colorblind: COLORBLIND_DEFAULT,
    mask: MASK_DEFAULT,
    annotate: ANN_DEFAULT,
    replace: REPLACE_DEFAULT,
    sharpen: SHARPEN_DEFAULT,
    clahe: CLAHE_DEFAULT,
    curves: CURVES_DEFAULT,
  };
}

export function currentCanvas(ws, maxEdge = 0) {
  const out = outputSize(ws.state);
  const fit = maxEdge > 0 && fitPreview(out.width, out.height, maxEdge);
  const state = fit && fit.scale < 1 ? { ...ws.state, resize: { w: fit.width, h: fit.height } } : ws.state;

  const regions = canvasRegions(ws.regions, state, outputSize(state));

  return renderToCanvas(ws.doc.source, state, {
    regions,
    watermark: ws.watermark.text ? ws.watermark : null,
    stamp: ws.stamp.src ? ws.stamp : null,
    double: ws.double.src ? ws.double : null,
    liquify: ws.liquify,
    inpaint: ws.inpaint,
    adjust: ws.adjust,
    wb: ws.wb,
    hue: ws.hue,
    hsl: ws.hsl,
    lowpoly: ws.lowpoly,
    lighting: ws.lighting,
    cmyk: ws.cmyk,
    docscan: ws.docscan,
    pixelsort: ws.pixelsort,
    shape: ws.shape.shape === "none" ? null : ws.shape,
    polar: ws.polar,
    pagecurl: ws.pagecurl,
    gradient: ws.gradient,
    toning: ws.toning,
    lut: ws.lut,
    colormatch: ws.colormatch,
    colorblind: ws.colorblind,
    mask: ws.mask,
    annotate: ws.annotate.items,
    replace: ws.replace,
    channel: ws.channel,
    dehaze: ws.dehaze,
    glow: ws.glow,
    starburst: ws.starburst,
    halftone: ws.halftone,
    retouch: ws.retouch,
    godray: ws.godray,
    emboss: ws.emboss,
    redeye: ws.redeye,
    flare: ws.flare,
    levels: ws.levels,
    shadowhl: ws.shadowhl,
    motion: ws.motion,
    oilpaint: ws.oilpaint,
    sketch: ws.sketch,
    lineart: ws.lineart,
    ndgrad: ws.ndgrad,
    ripple: ws.ripple,
    texture: ws.texture,
    speedline: ws.speedline,
    colorbalance: ws.colorbalance,
    pixelate: ws.pixelate,
    orton: ws.orton,
    grain: ws.grain,
    tilt: ws.tilt,
    radial: ws.radial,
    mono: ws.mono,
    colorpop: ws.colorpop,
    lightleak: ws.lightleak,
    glitch: ws.glitch && !isGlitchIdentity(ws.glitch) ? ws.glitch : null,
      tonemap: ws.tonemap && !isTonemapIdentity(ws.tonemap) ? ws.tonemap : null,
      negative: ws.negative && !isNegativeIdentity(ws.negative) ? ws.negative : null,
      chromakey: ws.chromakey && !isChromakeyIdentity(ws.chromakey) ? ws.chromakey : null,
      colortoalpha: ws.colortoalpha && !isColorToAlphaIdentity(ws.colortoalpha) ? ws.colortoalpha : null,
      freqsep: ws.freqsep && !isFreqsepIdentity(ws.freqsep) ? ws.freqsep : null,
      deglare: ws.deglare && !isDeglareIdentity(ws.deglare) ? ws.deglare : null,
      falsecolor: ws.falsecolor && !isFalsecolorIdentity(ws.falsecolor) ? ws.falsecolor : null,
      halation: ws.halation && !isHalationIdentity(ws.halation) ? ws.halation : null,
      anamorphic: ws.anamorphic && !isAnamorphicIdentity(ws.anamorphic) ? ws.anamorphic : null,
    keystone: ws.keystone && !isKeystoneIdentity(ws.keystone) ? ws.keystone : null,
    panini: ws.panini && !isPaniniIdentity(ws.panini) ? ws.panini : null,
      defringe: ws.defringe && !isDefringeIdentity(ws.defringe) ? ws.defringe : null,
      descreen: ws.descreen && !isDescreenIdentity(ws.descreen) ? ws.descreen : null,
      fftnotch: ws.fftnotch && !isFftNotchIdentity(ws.fftnotch) ? ws.fftnotch : null,
      deblock: ws.deblock && !isDeblockIdentity(ws.deblock) ? ws.deblock : null,
      devignette: ws.devignette && !isDevignetteIdentity(ws.devignette) ? ws.devignette : null,
      dering: ws.dering && !isDeringIdentity(ws.dering) ? ws.dering : null,
      deseal: ws.deseal && !isDesealIdentity(ws.deseal) ? ws.deseal : null,
      deconvolve: ws.deconvolve && !isDeconvolveIdentity(ws.deconvolve) ? ws.deconvolve : null,
      destripe: ws.destripe && !isDestripeIdentity(ws.destripe) ? ws.destripe : null,
      chromanoise: ws.chromanoise && !isChromaNoiseIdentity(ws.chromanoise) ? ws.chromanoise : null,
      normalmap: ws.normalmap && !isNormalMapIdentity(ws.normalmap) ? ws.normalmap : null,
      radialfilter: ws.radialfilter && !isRadialFilterIdentity(ws.radialfilter) ? ws.radialfilter : null,
      loupe: ws.loupe && !isLoupeIdentity(ws.loupe) ? ws.loupe : null,
      clone: ws.clone && !isCloneIdentity(ws.clone) ? ws.clone : null,
      crossprocess: ws.crossprocess && !isCrossProcessIdentity(ws.crossprocess) ? ws.crossprocess : null,
      primarygrade: ws.primarygrade && !isPrimaryGradeIdentity(ws.primarygrade) ? ws.primarygrade : null,
      lumamask: ws.lumamask && !isLumaMaskIdentity(ws.lumamask) ? ws.lumamask : null,
      highrec: ws.highrec && !isHighRecIdentity(ws.highrec) ? ws.highrec : null,
      contour: ws.contour && !isContourIdentity(ws.contour) ? ws.contour : null,
      anaglyph: ws.anaglyph && !isAnaglyphIdentity(ws.anaglyph) ? ws.anaglyph : null,
      stegano: ws.stegano && !isSteganoIdentity(ws.stegano) ? ws.stegano : null,
      typeset: ws.typeset && !isTypesetIdentity(ws.typeset) ? ws.typeset : null,
      descratch: ws.descratch && !isDescratchIdentity(ws.descratch) ? ws.descratch : null,
    scanline: ws.scanline && !isScanlineIdentity(ws.scanline) ? ws.scanline : null,
    bokeh: ws.bokeh && !isBokehIdentity(ws.bokeh) ? ws.bokeh : null,
    weather: ws.weather && !isWeatherIdentity(ws.weather) ? ws.weather : null,
    longshadow: ws.longshadow && !isLongShadowIdentity(ws.longshadow) ? ws.longshadow : null,
    wetglass: ws.wetglass && !isWetglassIdentity(ws.wetglass) ? ws.wetglass : null,
    tileable: ws.tileable && !isTileableIdentity(ws.tileable) ? ws.tileable : null,
    deband: ws.deband && !isDebandIdentity(ws.deband) ? ws.deband : null,
    vintage: ws.vintage && !isVintageIdentity(ws.vintage) ? ws.vintage : null,
    woodcut: ws.woodcut && !isWoodcutIdentity(ws.woodcut) ? ws.woodcut : null,
    cyanotype: ws.cyanotype && !isCyanotypeIdentity(ws.cyanotype) ? ws.cyanotype : null,
    skyreplace: ws.skyreplace && !isSkyReplaceIdentity(ws.skyreplace) ? ws.skyreplace : null,
    lensdirt: ws.lensdirt && !isLensDirtIdentity(ws.lensdirt) ? ws.lensdirt : null,
    meshwarp: ws.meshwarp && !isMeshWarpIdentity(ws.meshwarp) ? ws.meshwarp : null,
    crayon: ws.crayon && !isCrayonIdentity(ws.crayon) ? ws.crayon : null,
    foil: ws.foil && !isFoilIdentity(ws.foil) ? ws.foil : null,
    marbling: ws.marbling && !isMarblingIdentity(ws.marbling) ? ws.marbling : null,
    weave: ws.weave && !isWeaveIdentity(ws.weave) ? ws.weave : null,
    scraperboard: ws.scraperboard && !isScraperboardIdentity(ws.scraperboard) ? ws.scraperboard : null,
    waxseal: ws.waxseal && !isWaxSealIdentity(ws.waxseal) ? ws.waxseal : null,
    selective: ws.selective && !isSelectiveIdentity(ws.selective) ? ws.selective : null,
    rubbing: ws.rubbing && !isRubbingIdentity(ws.rubbing) ? ws.rubbing : null,
    crumple: ws.crumple && !isCrumpleIdentity(ws.crumple) ? ws.crumple : null,
    riso: ws.riso && !isRisoIdentity(ws.riso) ? ws.riso : null,
    stainedglass: ws.stainedglass && !isStainedGlassIdentity(ws.stainedglass) ? ws.stainedglass : null,
    fracture: ws.fracture && !isFractureIdentity(ws.fracture) ? ws.fracture : null,
    separation: ws.separation && !isSeparationIdentity(ws.separation) ? ws.separation : null,
    rust: ws.rust && !isRustIdentity(ws.rust) ? ws.rust : null,
    woodgrain: ws.woodgrain && !isWoodgrainIdentity(ws.woodgrain) ? ws.woodgrain : null,
    crackle: ws.crackle && !isCrackleIdentity(ws.crackle) ? ws.crackle : null,
    papercut: ws.papercut && !isPapercutIdentity(ws.papercut) ? ws.papercut : null,
    twirl: ws.twirl && !isTwirlIdentity(ws.twirl) ? ws.twirl : null,
    jigsaw: ws.jigsaw && !isJigsawIdentity(ws.jigsaw) ? ws.jigsaw : null,
    stipple: ws.stipple && !isStippleIdentity(ws.stipple) ? ws.stipple : null,
    stereogram: ws.stereogram && !isStereogramIdentity(ws.stereogram) ? ws.stereogram : null,
    camouflage: ws.camouflage && !isCamouflageIdentity(ws.camouflage) ? ws.camouflage : null,
    tartan: ws.tartan && !isTartanIdentity(ws.tartan) ? ws.tartan : null,
    engrave: ws.engrave && !isEngraveIdentity(ws.engrave) ? ws.engrave : null,
    leather: ws.leather && !isLeatherIdentity(ws.leather) ? ws.leather : null,
    brushedmetal: ws.brushedmetal && !isBrushedMetalIdentity(ws.brushedmetal) ? ws.brushedmetal : null,
    frost: ws.frost && !isFrostIdentity(ws.frost) ? ws.frost : null,
drybrush: ws.drybrush && !isDryBrushIdentity(ws.drybrush) ? ws.drybrush : null,
duotonecurve: ws.duotonecurve && !isDuotoneCurveIdentity(ws.duotonecurve) ? ws.duotonecurve : null,
    indexed: ws.indexed && !isIndexedIdentity(ws.indexed) ? ws.indexed : null,
    watercolor: ws.watercolor && !isWatercolorIdentity(ws.watercolor) ? ws.watercolor : null,
    inkwash: ws.inkwash && !isInkWashIdentity(ws.inkwash) ? ws.inkwash : null,
    curves: ws.curves,
    sharpen: ws.sharpen,
    clahe: ws.clahe,
  }).canvas;
}

export function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = el("a", { href: url, download: name, hidden: true });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
