// 首次打开工具或导入图片时加载。工作台空状态无需解析像素处理管线。
import { makeCanvas, ctx2d } from "../core/encode.js";
import { fitPreview, outputSize, paintCheckerboard } from "../core/transform.js";
import { canvasRegions } from "../core/redact.js";
import { exportImage, renderToCanvas, applyPixelEffects } from "../core/pipeline.js";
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

export { exportImage };

export function initialEffects() {
  return {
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
  };
}

export function restoreEffects(ws, snap) {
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
}

export function paintEffects(ws, ctx, pv, out) {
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

/**
 * 当前这张图渲染到输出分辨率后的画布（含裁剪旋转、打码、调色、水印）。
 * 面板里凡是要"按导出那样看整张图"的地方都走这里 —— 顺序只写一遍，
 * 改动管线时不会漏掉某个面板。
 *
 * maxEdge 给一个上限可以只要缩略图：120MP 的图直接渲染整张会吃掉近 500MB，
 * 取色、预览这类"只要看个大概"的场景按比例缩到这个边长再算。
 */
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
