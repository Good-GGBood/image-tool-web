// 把功能区、工作台和各个工具面板接起来。
// 一台工作区装下全部工具：换功能区只是换右边那栏参数，图和编辑状态都留在原地。

import { el } from "../ui/dom.js";
import { initTheme, localBadge, themeButton, registerServiceWorker } from "../ui/chrome.js";
import { createWorkspace } from "./workspace.js";
import { keyboardHelp } from "./shell.js";
import { createRibbon, groupTabs } from "./ribbon.js";
import { createSearch } from "./search.js";
import { ICONS, SHORTCUTS, loadIcons } from "./icons/index.js";
import { initials } from "../core/pinyin.js";
import { MAX_PINS, STORAGE_KEY as PIN_KEY, movePin, parsePins, serializePins, togglePin } from "../core/pins.js";
import { STORAGE_KEY as RECENT_KEY, parseRecent, pushRecent, serializeRecent } from "../core/recent.js";

const PANEL_LOADERS = {
  start: () => import("./panels/panel-basic.js").then((m) => m.startPanel),
  compress: () => import("./panels/panel-basic.js").then((m) => m.compressPanel),
  convert: () => import("./panels/panel-basic.js").then((m) => m.convertPanel),
  crop: () => import("./panels/panel-image.js").then((m) => m.cropPanel),
  redact: () => import("./panels/panel-image.js").then((m) => m.redactPanel),
  watermark: () => import("./panels/panel-image.js").then((m) => m.watermarkPanel),
  stegano: () => import("./panels/panel-stegano.js").then((m) => m.steganoPanel),
  typeset: () => import("./panels/panel-typeset.js").then((m) => m.typesetPanel),
  adjust: () => import("./panels/panel-image.js").then((m) => m.adjustPanel),
  split: () => import("./panels/panel-multi.js").then((m) => m.splitPanel),
  stitch: () => import("./panels/panel-multi.js").then((m) => m.stitchPanel),
  sprite: () => import("./panels/panel-sprite.js").then((m) => m.spritePanel),
  longshot: () => import("./panels/panel-longshot.js").then((m) => m.longshotPanel),
  panorama: () => import("./panels/panel-panorama.js").then((m) => m.panoramaPanel),
  topdf: () => import("./panels/panel-multi.js").then((m) => m.topdfPanel),
  batch: () => import("./panels/panel-multi.js").then((m) => m.batchPanel),
  contactsheet: () => import("./panels/panel-contactsheet.js").then((m) => m.contactSheetPanel),
  applyall: () => import("./panels/panel-applyall.js").then((m) => m.applyAllPanel),
  copyedit: () => import("./panels/panel-copyedit.js").then((m) => m.copyEditPanel),
  info: () => import("./panels/panel-info.js").then((m) => m.infoPanel),
  palette: () => import("./panels/panel-palette.js").then((m) => m.palettePanel),
  harmony: () => import("./panels/panel-harmony.js").then((m) => m.harmonyPanel),
  vector: () => import("./panels/panel-vector.js").then((m) => m.vectorPanel),
  icon: () => import("./panels/panel-icon.js").then((m) => m.iconPanel),
  png: () => import("./panels/panel-png.js").then((m) => m.pngPanel),
  jpeg: () => import("./panels/panel-jpeg.js").then((m) => m.jpegPanel),
  fill: () => import("./panels/panel-fill.js").then((m) => m.fillPanel),
  frame: () => import("./panels/panel-frame.js").then((m) => m.framePanel),
  mount: () => import("./panels/panel-mount.js").then((m) => m.mountPanel),
  isometric: () => import("./panels/panel-isometric.js").then((m) => m.isometricPanel),
  dieline: () => import("./panels/panel-dieline.js").then((m) => m.dielinePanel),
  waxseal: () => import("./panels/panel-waxseal.js").then((m) => m.waxsealPanel),
  mockup: () => import("./panels/panel-mockup.js").then((m) => m.mockupPanel),
  textmask: () => import("./panels/panel-textmask.js").then((m) => m.textmaskPanel),
  reflection: () => import("./panels/panel-reflection.js").then((m) => m.reflectionPanel),
  kaleido: () => import("./panels/panel-kaleido.js").then((m) => m.kaleidoPanel),
  outline: () => import("./panels/panel-outline.js").then((m) => m.outlinePanel),
  trim: () => import("./panels/panel-trim.js").then((m) => m.trimPanel),
  smartcrop: () => import("./panels/panel-smartcrop.js").then((m) => m.smartcropPanel),
  tileable: () => import("./panels/panel-tileable.js").then((m) => m.tileablePanel),
  tonemap: () => import("./panels/panel-tonemap.js").then((m) => m.tonemapPanel),
  negative: () => import("./panels/panel-negative.js").then((m) => m.negativePanel),
  chromakey: () => import("./panels/panel-chromakey.js").then((m) => m.chromakeyPanel),
  colortoalpha: () => import("./panels/panel-colortoalpha.js").then((m) => m.colortoalphaPanel),
  freqsep: () => import("./panels/panel-freqsep.js").then((m) => m.freqsepPanel),
  descratch: () => import("./panels/panel-descratch.js").then((m) => m.descratchPanel),
  deskew: () => import("./panels/panel-deskew.js").then((m) => m.deskewPanel),
  perspective: () => import("./panels/panel-perspective.js").then((m) => m.perspectivePanel),
  lens: () => import("./panels/panel-lens.js").then((m) => m.lensPanel),
  anim: () => import("./panels/panel-anim.js").then((m) => m.animPanel),
  apng: () => import("./panels/panel-anim.js").then((m) => m.apngPanel),
  apngsplit: () => import("./panels/panel-apngsplit.js").then((m) => m.apngSplitPanel),
  photomosaic: () => import("./panels/panel-photomosaic.js").then((m) => m.photoMosaicPanel),
  timeline: () => import("./panels/panel-timeline.js").then((m) => m.timelinePanel),
  ela: () => import("./panels/panel-ela.js").then((m) => m.elaPanel),
  jpeginfo: () => import("./panels/panel-jpeginfo.js").then((m) => m.jpegInfoPanel),
  pnginfo: () => import("./panels/panel-pnginfo.js").then((m) => m.pngInfoPanel),
  containerinfo: () => import("./panels/panel-containerinfo.js").then((m) => m.containerInfoPanel),
  consistency: () => import("./panels/panel-consistency.js").then((m) => m.consistencyPanel),
  icc: () => import("./panels/panel-icc.js").then((m) => m.iccPanel),
  colorspace: () => import("./panels/panel-colorspace.js").then((m) => m.colorSpacePanel),
  contrast: () => import("./panels/panel-contrast.js").then((m) => m.contrastPanel),
  gamutmap: () => import("./panels/panel-gamutmap.js").then((m) => m.gamutMapPanel),
  depthmap: () => import("./panels/panel-depthmap.js").then((m) => m.depthmapPanel),
  animinfo: () => import("./panels/panel-animinfo.js").then((m) => m.animInfoPanel),
  gifsplit: () => import("./panels/panel-gifsplit.js").then((m) => m.gifSplitPanel),
  sharpen: () => import("./panels/panel-sharpen.js").then((m) => m.sharpenPanel),
  histogram: () => import("./panels/panel-histogram.js").then((m) => m.histogramPanel),
  quality: () => import("./panels/panel-quality.js").then((m) => m.qualityPanel),
  panini: () => import("./panels/panel-panini.js").then((m) => m.paniniPanel),
  clipping: () => import("./panels/panel-clipping.js").then((m) => m.clippingPanel),
  clahe: () => import("./panels/panel-clahe.js").then((m) => m.clahePanel),
  hue: () => import("./panels/panel-hue.js").then((m) => m.huePanel),
  hsl: () => import("./panels/panel-hsl.js").then((m) => m.hslPanel),
  gradient: () => import("./panels/panel-gradient.js").then((m) => m.gradientPanel),
  mono: () => import("./panels/panel-mono.js").then((m) => m.monoPanel),
  channel: () => import("./panels/panel-channel.js").then((m) => m.channelPanel),
  grain: () => import("./panels/panel-grain.js").then((m) => m.grainPanel),
  deband: () => import("./panels/panel-deband.js").then((m) => m.debandPanel),
  dehaze: () => import("./panels/panel-dehaze.js").then((m) => m.dehazePanel),
  deglare: () => import("./panels/panel-deglare.js").then((m) => m.deglarePanel),
  falsecolor: () => import("./panels/panel-falsecolor.js").then((m) => m.falsecolorPanel),
  halation: () => import("./panels/panel-halation.js").then((m) => m.halationPanel),
  anamorphic: () => import("./panels/panel-anamorphic.js").then((m) => m.anamorphicPanel),
  keystone: () => import("./panels/panel-keystone.js").then((m) => m.keystonePanel),
  glow: () => import("./panels/panel-glow.js").then((m) => m.glowPanel),
  starburst: () => import("./panels/panel-starburst.js").then((m) => m.starburstPanel),
  godray: () => import("./panels/panel-godray.js").then((m) => m.godrayPanel),
  flare: () => import("./panels/panel-flare.js").then((m) => m.flarePanel),
  emboss: () => import("./panels/panel-emboss.js").then((m) => m.embossPanel),
  normalmap: () => import("./panels/panel-normalmap.js").then((m) => m.normalmapPanel),
  lithophane: () => import("./panels/panel-lithophane.js").then((m) => m.lithophanePanel),
  contour: () => import("./panels/panel-contour.js").then((m) => m.contourPanel),
  prepress: () => import("./panels/panel-prepress.js").then((m) => m.prepressPanel),
  halftone: () => import("./panels/panel-halftone.js").then((m) => m.halftonePanel),
  tilt: () => import("./panels/panel-tilt.js").then((m) => m.tiltPanel),
  radial: () => import("./panels/panel-radial.js").then((m) => m.radialPanel),
  motion: () => import("./panels/panel-motion.js").then((m) => m.motionPanel),
  oilpaint: () => import("./panels/panel-oilpaint.js").then((m) => m.oilpaintPanel),
  sketch: () => import("./panels/panel-sketch.js").then((m) => m.sketchPanel),
  lineart: () => import("./panels/panel-lineart.js").then((m) => m.lineartPanel),
  ndgrad: () => import("./panels/panel-ndgrad.js").then((m) => m.ndgradPanel),
  radialfilter: () => import("./panels/panel-radialfilter.js").then((m) => m.radialfilterPanel),
  skyreplace: () => import("./panels/panel-skyreplace.js").then((m) => m.skyreplacePanel),
  lumamask: () => import("./panels/panel-lumamask.js").then((m) => m.lumamaskPanel),
  highrec: () => import("./panels/panel-highrec.js").then((m) => m.highrecPanel),
  loupe: () => import("./panels/panel-loupe.js").then((m) => m.loupePanel),
  aberration: () => import("./panels/panel-aberration.js").then((m) => m.aberrationPanel),
  anaglyph: () => import("./panels/panel-anaglyph.js").then((m) => m.anaglyphPanel),
  defringe: () => import("./panels/panel-defringe.js").then((m) => m.defringePanel),
  descreen: () => import("./panels/panel-descreen.js").then((m) => m.descreenPanel),
  deblock: () => import("./panels/panel-deblock.js").then((m) => m.deblockPanel),
  devignette: () => import("./panels/panel-devignette.js").then((m) => m.devignettePanel),
  dering: () => import("./panels/panel-dering.js").then((m) => m.deringPanel),
  deseal: () => import("./panels/panel-deseal.js").then((m) => m.desealPanel),
  deconvolve: () => import("./panels/panel-deconvolve.js").then((m) => m.deconvolvePanel),
  destripe: () => import("./panels/panel-destripe.js").then((m) => m.destripePanel),
  fftnotch: () => import("./panels/panel-fftnotch.js").then((m) => m.fftnotchPanel),
  dupe: () => import("./panels/panel-dupe.js").then((m) => m.dupePanel),
  ripple: () => import("./panels/panel-ripple.js").then((m) => m.ripplePanel),
  texture: () => import("./panels/panel-texture.js").then((m) => m.texturePanel),
  speedline: () => import("./panels/panel-speedline.js").then((m) => m.speedlinePanel),
  colorbalance: () => import("./panels/panel-colorbalance.js").then((m) => m.colorbalancePanel),
  imgdiff: () => import("./panels/panel-imgdiff.js").then((m) => m.imgdiffPanel),
  selective: () => import("./panels/panel-selective.js").then((m) => m.selectivePanel),
  crossprocess: () => import("./panels/panel-crossprocess.js").then((m) => m.crossprocessPanel),
  primarygrade: () => import("./panels/panel-primarygrade.js").then((m) => m.primarygradePanel),
  pixelate: () => import("./panels/panel-pixelate.js").then((m) => m.pixelatePanel),
  lowpoly: () => import("./panels/panel-lowpoly.js").then((m) => m.lowpolyPanel),
  stainedglass: () => import("./panels/panel-stainedglass.js").then((m) => m.stainedglassPanel),
  fracture: () => import("./panels/panel-fracture.js").then((m) => m.fracturePanel),
  separation: () => import("./panels/panel-separation.js").then((m) => m.separationPanel),
  rust: () => import("./panels/panel-rust.js").then((m) => m.rustPanel),
  woodgrain: () => import("./panels/panel-woodgrain.js").then((m) => m.woodgrainPanel),
  crackle: () => import("./panels/panel-crackle.js").then((m) => m.cracklePanel),
  papercut: () => import("./panels/panel-papercut.js").then((m) => m.papercutPanel),
  twirl: () => import("./panels/panel-twirl.js").then((m) => m.twirlPanel),
  jigsaw: () => import("./panels/panel-jigsaw.js").then((m) => m.jigsawPanel),
  stipple: () => import("./panels/panel-stipple.js").then((m) => m.stipplePanel),
  stereogram: () => import("./panels/panel-stereogram.js").then((m) => m.stereogramPanel),
  camouflage: () => import("./panels/panel-camouflage.js").then((m) => m.camouflagePanel),
  tartan: () => import("./panels/panel-tartan.js").then((m) => m.tartanPanel),
  engrave: () => import("./panels/panel-engrave.js").then((m) => m.engravePanel),
  indexed: () => import("./panels/panel-indexed.js").then((m) => m.indexedPanel),
  leather: () => import("./panels/panel-leather.js").then((m) => m.leatherPanel),
  brushedmetal: () => import("./panels/panel-brushedmetal.js").then((m) => m.brushedMetalPanel),
  frost: () => import("./panels/panel-frost.js").then((m) => m.frostPanel),
  drybrush: () => import("./panels/panel-drybrush.js").then((m) => m.dryBrushPanel),
  duotonecurve: () => import("./panels/panel-duotonecurve.js").then((m) => m.duotoneCurvePanel),
  imposition: () => import("./panels/panel-imposition.js").then((m) => m.impositionPanel),
  orton: () => import("./panels/panel-orton.js").then((m) => m.ortonPanel),
  colorpop: () => import("./panels/panel-colorpop.js").then((m) => m.colorPopPanel),
  lightleak: () => import("./panels/panel-lightleak.js").then((m) => m.lightLeakPanel),
  lensdirt: () => import("./panels/panel-lensdirt.js").then((m) => m.lensDirtPanel),
  glitch: () => import("./panels/panel-glitch.js").then((m) => m.glitchPanel),
  pixelsort: () => import("./panels/panel-pixelsort.js").then((m) => m.pixelsortPanel),
  bokeh: () => import("./panels/panel-bokeh.js").then((m) => m.bokehPanel),
  scanline: () => import("./panels/panel-scanline.js").then((m) => m.scanlinePanel),
  vintage: () => import("./panels/panel-vintage.js").then((m) => m.vintagePanel),
  woodcut: () => import("./panels/panel-woodcut.js").then((m) => m.woodcutPanel),
  cyanotype: () => import("./panels/panel-cyanotype.js").then((m) => m.cyanotypePanel),
  foil: () => import("./panels/panel-foil.js").then((m) => m.foilPanel),
  spotfinish: () => import("./panels/panel-spotfinish.js").then((m) => m.spotFinishPanel),
  watercolor: () => import("./panels/panel-watercolor.js").then((m) => m.watercolorPanel),
  inkwash: () => import("./panels/panel-inkwash.js").then((m) => m.inkwashPanel),
  crayon: () => import("./panels/panel-crayon.js").then((m) => m.crayonPanel),
  marbling: () => import("./panels/panel-marbling.js").then((m) => m.marblingPanel),
  weave: () => import("./panels/panel-weave.js").then((m) => m.weavePanel),
  scraperboard: () => import("./panels/panel-scraperboard.js").then((m) => m.scraperboardPanel),
  rubbing: () => import("./panels/panel-rubbing.js").then((m) => m.rubbingPanel),
  crumple: () => import("./panels/panel-crumple.js").then((m) => m.crumplePanel),
  riso: () => import("./panels/panel-riso.js").then((m) => m.risoPanel),
  weather: () => import("./panels/panel-weather.js").then((m) => m.weatherPanel),
  longshadow: () => import("./panels/panel-longshadow.js").then((m) => m.longshadowPanel),
  wetglass: () => import("./panels/panel-wetglass.js").then((m) => m.wetglassPanel),
  retouch: () => import("./panels/panel-retouch.js").then((m) => m.retouchPanel),
  redeye: () => import("./panels/panel-redeye.js").then((m) => m.redeyePanel),
  colorblind: () => import("./panels/panel-colorblind.js").then((m) => m.colorblindPanel),
  toning: () => import("./panels/panel-toning.js").then((m) => m.toningPanel),
  replace: () => import("./panels/panel-replace.js").then((m) => m.replacePanel),
  whitebalance: () => import("./panels/panel-whitebalance.js").then((m) => m.whiteBalancePanel),
  preset: () => import("./panels/panel-preset.js").then((m) => m.presetPanel),
  lut: () => import("./panels/panel-lut.js").then((m) => m.lutPanel),
  colormatch: () => import("./panels/panel-colormatch.js").then((m) => m.colormatchPanel),
  mask: () => import("./panels/panel-mask.js").then((m) => m.maskPanel),
  liquify: () => import("./panels/panel-liquify.js").then((m) => m.liquifyPanel),
  meshwarp: () => import("./panels/panel-meshwarp.js").then((m) => m.meshwarpPanel),
  inpaint: () => import("./panels/panel-inpaint.js").then((m) => m.inpaintPanel),
  clone: () => import("./panels/panel-clone.js").then((m) => m.clonePanel),
  annotate: () => import("./panels/panel-annotate.js").then((m) => m.annotatePanel),
  curves: () => import("./panels/panel-curves.js").then((m) => m.curvesPanel),
  levels: () => import("./panels/panel-levels.js").then((m) => m.levelsPanel),
  shadowhl: () => import("./panels/panel-shadowhl.js").then((m) => m.shadowhlPanel),
  lighting: () => import("./panels/panel-lighting.js").then((m) => m.lightingPanel),
  cmyk: () => import("./panels/panel-cmyk.js").then((m) => m.cmykPanel),
  idphoto: () => import("./panels/panel-idphoto.js").then((m) => m.idphotoPanel),
  socialsize: () => import("./panels/panel-socialsize.js").then((m) => m.socialSizePanel),
  collage: () => import("./panels/panel-collage.js").then((m) => m.collagePanel),
  qr: () => import("./panels/panel-qr.js").then((m) => m.qrPanel),
  qrscan: () => import("./panels/panel-qrscan.js").then((m) => m.qrscanPanel),
  barcode: () => import("./panels/panel-barcode.js").then((m) => m.barcodePanel),
  barcoderead: () => import("./panels/panel-barcoderead.js").then((m) => m.barcodereadPanel),
  shape: () => import("./panels/panel-shape.js").then((m) => m.shapePanel),
  polar: () => import("./panels/panel-polar.js").then((m) => m.polarPanel),
  datauri: () => import("./panels/panel-datauri.js").then((m) => m.dataUriPanel),
  metawrite: () => import("./panels/panel-metawrite.js").then((m) => m.metawritePanel),
  metastrip: () => import("./panels/panel-metastrip.js").then((m) => m.metaStripPanel),
  asciiart: () => import("./panels/panel-asciiart.js").then((m) => m.asciiArtPanel),
  beadpattern: () => import("./panels/panel-beadpattern.js").then((m) => m.beadPatternPanel),
  paintbynumber: () => import("./panels/panel-paintbynumber.js").then((m) => m.paintByNumberPanel),
  pagecurl: () => import("./panels/panel-pagecurl.js").then((m) => m.pagecurlPanel),
  docscan: () => import("./panels/panel-docscan.js").then((m) => m.docscanPanel),
  double: () => import("./panels/panel-double.js").then((m) => m.doublePanel),
  multiframe: () => import("./panels/panel-multiframe.js").then((m) => m.multiframePanel),
  focusstack: () => import("./panels/panel-focusstack.js").then((m) => m.focusStackPanel),
  align: () => import("./panels/panel-align.js").then((m) => m.alignPanel),
  exposurefusion: () => import("./panels/panel-exposurefusion.js").then((m) => m.exposurefusionPanel),
  timestack: () => import("./panels/panel-timestack.js").then((m) => m.timestackPanel),
  deghost: () => import("./panels/panel-deghost.js").then((m) => m.deghostPanel),
  denoise: () => import("./panels/panel-denoise.js").then((m) => m.denoisePanel),
  chromanoise: () => import("./panels/panel-chromanoise.js").then((m) => m.chromanoisePanel),
  dither: () => import("./panels/panel-dither.js").then((m) => m.ditherPanel),
  cutout: () => import("./panels/panel-cutout.js").then((m) => m.cutoutPanel),
  resize: () => import("./panels/panel-resize.js").then((m) => m.resizePanel),
  seam: () => import("./panels/panel-seam.js").then((m) => m.seamPanel),
  pixelscale: () => import("./panels/panel-pixelscale.js").then((m) => m.pixelScalePanel),
  stamp: () => import("./panels/panel-stamp.js").then((m) => m.stampPanel),
};

const TABS = groupTabs([
  {
    key: "home",
    label: "开始",
    groups: [
      {
        name: "文件",
        commands: [
          { cmd: "open", label: "打开图片", icon: "open" },
          { cmd: "clear", label: "清空列表", icon: "remove" },
        ],
      },
      {
        name: "常用",
        commands: [
          { cmd: "compress", label: "压缩", icon: "compress" },
          { cmd: "png", label: "PNG 瘦身", icon: "shrink" },
          { cmd: "jpeg", label: "JPEG 重编码", icon: "mozjpeg" },
          { cmd: "convert", label: "格式转换", icon: "convert" },
        ],
      },
      {
        name: "整批",
        commands: [
          { cmd: "batch", label: "批量处理", icon: "batch" },
          { cmd: "applyall", label: "套用到全部", icon: "applyall" },
          { cmd: "copyedit", label: "套用参数", icon: "copyedit" },
          { cmd: "dupe", label: "查重", icon: "dupe" },
        ],
      },
      { name: "查看", commands: [{ cmd: "info", label: "图片信息", icon: "info" }] },
    ],
  },
  {
    key: "edit",
    label: "修图",
    groups: [
      {
        name: "剪裁",
        commands: [
          { cmd: "crop", label: "裁剪旋转", icon: "crop" },
          { cmd: "trim", label: "自动裁边", icon: "trim" },
          { cmd: "smartcrop", label: "智能裁剪", icon: "smartcrop" },
          { cmd: "tileable", label: "无缝平铺", icon: "tileable" },
          { cmd: "deskew", label: "拉直", icon: "deskew" },
          { cmd: "perspective", label: "透视校正", icon: "perspective" },
          { cmd: "lens", label: "镜头畸变", icon: "lens" },
          { cmd: "panini", label: "全景投影", icon: "panini" },
          { cmd: "resize", label: "缩放", icon: "scale" },
          { cmd: "seam", label: "内容识别缩放", icon: "seam" },
          { cmd: "pixelscale", label: "像素放大", icon: "pixel" },
        ],
      },
      { name: "遮盖", commands: [{ cmd: "redact", label: "打码", icon: "redact" }] },
      { name: "选区", commands: [{ cmd: "cutout", label: "抠图", icon: "cutout" }] },
      {
        name: "标记",
        commands: [
          { cmd: "watermark", label: "水印", icon: "watermark" },
    { cmd: "typeset", label: "标题卡", icon: "typeset" },
          { cmd: "stegano", label: "盲水印", icon: "stegano" },
          { cmd: "stamp", label: "图片水印", icon: "stamp" },
        ],
      },
      {
        name: "色调",
        commands: [
          { cmd: "denoise", label: "降噪", icon: "denoise" },
          { cmd: "chromanoise", label: "色度降噪", icon: "chromanoise" },
          { cmd: "dither", label: "抖动减色", icon: "dither" },
          { cmd: "adjust", label: "调色", icon: "adjust" },
          { cmd: "whitebalance", label: "白平衡", icon: "wb" },
          { cmd: "sharpen", label: "锐化", icon: "sharpen" },
          { cmd: "levels", label: "色阶", icon: "levels" },
          { cmd: "shadowhl", label: "阴影高光", icon: "shadowhl" },
          { cmd: "tonemap", label: "色调映射", icon: "tonemap" },
          { cmd: "highrec", label: "高光溢出恢复", icon: "highrec" },
          { cmd: "negative", label: "负片转正", icon: "negative" },
          { cmd: "chromakey", label: "色键抠像", icon: "chromakey" },
          { cmd: "colortoalpha", label: "颜色转透明", icon: "colortoalpha" },
          { cmd: "freqsep", label: "频率分离", icon: "freqsep" },
          { cmd: "descratch", label: "划痕修复", icon: "descratch" },
          { cmd: "lighting", label: "打光", icon: "lighting" },
          { cmd: "docscan", label: "扫描件增强", icon: "docscan" },
          { cmd: "cmyk", label: "印刷打样", icon: "cmyk" },
          { cmd: "double", label: "双重曝光", icon: "double" },
          { cmd: "multiframe", label: "多帧合成", icon: "multiframe" },
          { cmd: "focusstack", label: "景深合成", icon: "focusstack" },
          { cmd: "align", label: "对齐堆栈", icon: "align" },
          { cmd: "exposurefusion", label: "曝光合成", icon: "exposurefusion" },
          { cmd: "timestack", label: "时间合成", icon: "timestack" },
          { cmd: "deghost", label: "去鬼影", icon: "deghost" },
          { cmd: "curves", label: "曲线", icon: "curves" },
          { cmd: "clahe", label: "局部对比", icon: "clahe" },
          { cmd: "hue", label: "色相", icon: "hue" },
          { cmd: "hsl", label: "分色调整", icon: "hsl" },
          { cmd: "gradient", label: "渐变映射", icon: "gradient" },
          { cmd: "mono", label: "黑白", icon: "mono" },
          { cmd: "channel", label: "通道混合", icon: "channel" },
          { cmd: "replace", label: "颜色替换", icon: "replace" },
          { cmd: "preset", label: "预设", icon: "preset" },
          { cmd: "lut", label: "查色表", icon: "lut" },
          { cmd: "colormatch", label: "色调匹配", icon: "colormatch" },
          { cmd: "colorblind", label: "色觉模拟", icon: "colorblind" },
          { cmd: "toning", label: "分色调", icon: "toning" },
          { cmd: "tilt", label: "移轴虚化", icon: "tilt" },
          { cmd: "radial", label: "径向模糊", icon: "radial" },
          { cmd: "motion", label: "动感模糊", icon: "motion" },
          { cmd: "oilpaint", label: "油画", icon: "oilpaint" },
          { cmd: "watercolor", label: "水彩", icon: "watercolor" },
          { cmd: "inkwash", label: "水墨", icon: "inkwash" },
          { cmd: "crayon", label: "蜡笔", icon: "crayon" },
          { cmd: "marbling", label: "大理石纹", icon: "marbling" },
          { cmd: "weave", label: "编织", icon: "weave" },
          { cmd: "scraperboard", label: "刮刻", icon: "scraperboard" },
          { cmd: "rubbing", label: "拓片", icon: "rubbing" },
          { cmd: "crumple", label: "揉纸", icon: "crumple" },
          { cmd: "riso", label: "孔版印刷", icon: "riso" },
          { cmd: "weather", label: "天气", icon: "weather" },
          { cmd: "longshadow", label: "长阴影", icon: "longshadow" },
          { cmd: "wetglass", label: "雨窗水渍", icon: "wetglass" },
          { cmd: "retouch", label: "磨皮", icon: "retouch" },
          { cmd: "redeye", label: "红眼修正", icon: "redeye" },
          { cmd: "sketch", label: "转素描", icon: "sketch" },
          { cmd: "lineart", label: "边缘线稿", icon: "lineart" },
          { cmd: "ndgrad", label: "渐变减光", icon: "ndgrad" },
          { cmd: "radialfilter", label: "径向滤镜", icon: "radialfilter" },
          { cmd: "skyreplace", label: "天空替换", icon: "skyreplace" },
          { cmd: "lumamask", label: "明度蒙版", icon: "lumamask" },
          { cmd: "loupe", label: "局部放大", icon: "loupe" },
          { cmd: "aberration", label: "色差", icon: "aberration" },
          { cmd: "defringe", label: "去紫边", icon: "defringe" },
          { cmd: "anaglyph", label: "红蓝立体", icon: "anaglyph" },
          { cmd: "descreen", label: "去网纹", icon: "descreen" },
          { cmd: "deblock", label: "去块效应", icon: "deblock" },
          { cmd: "devignette", label: "去暗角", icon: "devignette" },
          { cmd: "dering", label: "去振铃", icon: "dering" },
          { cmd: "deseal", label: "去红章", icon: "deseal" },
          { cmd: "deconvolve", label: "去模糊", icon: "deconvolve" },
          { cmd: "destripe", label: "去条纹", icon: "destripe" },
          { cmd: "fftnotch", label: "频域陷波", icon: "fftnotch" },
          { cmd: "ripple", label: "水波纹", icon: "ripple" },
          { cmd: "polar", label: "极坐标", icon: "polar" },
          { cmd: "texture", label: "纹理叠加", icon: "texture" },
          { cmd: "speedline", label: "速度线", icon: "speedline" },
          { cmd: "colorbalance", label: "色彩平衡", icon: "colorbalance" },
            { cmd: "selective", label: "可选颜色", icon: "selective" },
          { cmd: "crossprocess", label: "交叉冲洗", icon: "crossprocess" },
          { cmd: "primarygrade", label: "一级调色", icon: "primarygrade" },
          { cmd: "pixelate", label: "像素化", icon: "pixelate" },
          { cmd: "lowpoly", label: "低多边形", icon: "lowpoly" },
          { cmd: "stainedglass", label: "彩绘玻璃", icon: "stainedglass" },
  { cmd: "fracture", label: "碎裂", icon: "fracture" },
  { cmd: "separation", label: "分色预览", icon: "separation" },
          { cmd: "rust", label: "锈蚀", icon: "rust" },
          { cmd: "woodgrain", label: "木纹", icon: "woodgrain" },
      { cmd: "crackle", label: "龟裂", icon: "crackle" },
      { cmd: "papercut", label: "剪纸", icon: "papercut" },
      { cmd: "twirl", label: "径向变形", icon: "twirl" },
      { cmd: "jigsaw", label: "拼图", icon: "jigsaw" },
      { cmd: "stipple", label: "点彩", icon: "stipple" },
      { cmd: "stereogram", label: "立体画", icon: "stereogram" },
      { cmd: "camouflage", label: "迷彩", icon: "camouflage" },
      { cmd: "tartan", label: "格子呢", icon: "tartan" },
      { cmd: "engrave", label: "刻线", icon: "engrave" },
      { cmd: "indexed", label: "索引色", icon: "indexed" },
      { cmd: "leather", label: "皮革", icon: "leather" },
      { cmd: "brushedmetal", label: "拉丝金属", icon: "brushedmetal" },
  { cmd: "frost", label: "冰纹", icon: "frost" },
  { cmd: "drybrush", label: "干刷", icon: "drybrush" },
  { cmd: "duotonecurve", label: "双色调曲线", icon: "duotonecurve" },
  { cmd: "imposition", label: "装订排版", icon: "imposition" },
          { cmd: "orton", label: "奥顿效果", icon: "orton" },
          { cmd: "colorpop", label: "留色", icon: "colorpop" },
          { cmd: "lightleak", label: "漏光", icon: "lightleak" },
          { cmd: "lensdirt", label: "镜头脏污", icon: "lensdirt" },
          { cmd: "glitch", label: "故障艺术", icon: "glitch" },
          { cmd: "pixelsort", label: "像素排序", icon: "pixelsort" },
          { cmd: "bokeh", label: "镜头散景", icon: "bokeh" },
          { cmd: "scanline", label: "扫描线", icon: "scanline" },
          { cmd: "vintage", label: "老照片做旧", icon: "vintage" },
          { cmd: "woodcut", label: "木刻版画", icon: "woodcut" },
          { cmd: "cyanotype", label: "蓝晒印相", icon: "cyanotype" },
          { cmd: "foil", label: "烫金", icon: "foil" },
          { cmd: "spotfinish", label: "专色工艺", icon: "spotfinish" },
          { cmd: "dehaze", label: "去雾", icon: "dehaze" },
          { cmd: "deglare", label: "去反光", icon: "deglare" },
          { cmd: "falsecolor", label: "伪彩色", icon: "falsecolor" },
          { cmd: "halation", label: "胶片光渗", icon: "halation" },
          { cmd: "anamorphic", label: "变形光晕", icon: "anamorphic" },
          { cmd: "keystone", label: "梯形校正", icon: "keystone" },
          { cmd: "glow", label: "光晕", icon: "glow" },
          { cmd: "starburst", label: "星芒", icon: "starburst" },
          { cmd: "godray", label: "丁达尔光束", icon: "godray" },
          { cmd: "flare", label: "镜头光晕", icon: "flare" },
          { cmd: "emboss", label: "浮雕压印", icon: "emboss" },
          { cmd: "normalmap", label: "法线图", icon: "normalmap" },
          { cmd: "lithophane", label: "透光浮雕", icon: "lithophane" },
          { cmd: "contour", label: "地形图", icon: "contour" },
          { cmd: "prepress", label: "出血裁切", icon: "prepress" },
          { cmd: "halftone", label: "半调网点", icon: "halftone" },
          { cmd: "grain", label: "胶片颗粒", icon: "grain" },
          { cmd: "deband", label: "去色带", icon: "deband" },
        ],
      },
      {
        name: "局部",
        commands: [
          { cmd: "mask", label: "局部蒙版", icon: "mask" },
          { cmd: "liquify", label: "液化", icon: "liquify" },
          { cmd: "meshwarp", label: "网格变形", icon: "meshwarp" },
          { cmd: "inpaint", label: "修补", icon: "inpaint" },
          { cmd: "clone", label: "仿制图章", icon: "clone" },
          { cmd: "annotate", label: "标注", icon: "annotate" },
        ],
      },
      {
        name: "诊断",
        commands: [
          { cmd: "histogram", label: "直方图", icon: "hist" },
          { cmd: "quality", label: "画质体检", icon: "quality" },
          { cmd: "clipping", label: "裁切警告", icon: "clipping" },
          { cmd: "imgdiff", label: "图像差异", icon: "imgdiff" },
          { cmd: "ela", label: "误差水平", icon: "ela" },
          { cmd: "jpeginfo", label: "JPEG 体检", icon: "jpeginfo" },
          { cmd: "pnginfo", label: "PNG 体检", icon: "pnginfo" },
          { cmd: "containerinfo", label: "WebP/AVIF", icon: "containerinfo" },
          { cmd: "consistency", label: "色彩一致", icon: "consistency" },
          { cmd: "icc", label: "色彩配置", icon: "icc" },
          { cmd: "colorspace", label: "色彩空间转换", icon: "colorspace" },
          { cmd: "contrast", label: "对比度体检", icon: "contrast" },
          { cmd: "gamutmap", label: "色域分布图", icon: "gamutmap" },
      { cmd: "depthmap", label: "景深线索图", icon: "depthmap" },
        ],
      },
      {
        name: "配色",
        commands: [
          { cmd: "palette", label: "取色", icon: "palette" },
          { cmd: "harmony", label: "配色方案", icon: "harmony" },
        ],
      },
    ],
  },
  {
    key: "layout",
    label: "版式",
    groups: [
      {
        name: "切开",
        commands: [
          { cmd: "split", label: "切图", icon: "split" },
          { cmd: "sprite", label: "雪碧图", icon: "sprite" },
        ],
      },
      { name: "矢量", commands: [{ cmd: "vector", label: "转 SVG", icon: "vector" }] },
      { name: "图标", commands: [{ cmd: "icon", label: "favicon", icon: "favicon" }] },
      {
        name: "画幅",
        commands: [
          { cmd: "fill", label: "留白填充", icon: "fill" },
          { cmd: "frame", label: "圆角卡片", icon: "frame" },
          { cmd: "mount", label: "装裱", icon: "mount" },
          { cmd: "isometric", label: "等距投影", icon: "isometric" },
          { cmd: "dieline", label: "包装盒展开图", icon: "dieline" },
          { cmd: "waxseal", label: "火漆印章", icon: "waxseal" },
          { cmd: "mockup", label: "样机", icon: "mockup" },
          { cmd: "textmask", label: "字中画", icon: "textmask" },
          { cmd: "collage", label: "撕纸拼贴", icon: "collage" },
          { cmd: "qr", label: "二维码", icon: "qr" },
          { cmd: "qrscan", label: "扫码", icon: "qrscan" },
          { cmd: "barcode", label: "条形码", icon: "barcode" },
          { cmd: "barcoderead", label: "条码识别", icon: "barcoderead" },
          { cmd: "shape", label: "形状裁切", icon: "shape" },
          { cmd: "datauri", label: "内嵌数据", icon: "datauri" },
          { cmd: "metawrite", label: "元数据写回", icon: "metawrite" },
          { cmd: "metastrip", label: "隐私体检", icon: "metastrip" },
          { cmd: "asciiart", label: "字符画", icon: "asciiart" },
          { cmd: "beadpattern", label: "拼豆图纸", icon: "beadpattern" },
          { cmd: "paintbynumber", label: "数字填色", icon: "paintbynumber" },
          { cmd: "pagecurl", label: "卷角", icon: "pagecurl" },
          { cmd: "reflection", label: "镜面倒影", icon: "reflect" },
          { cmd: "kaleido", label: "万花筒", icon: "kaleido" },
          { cmd: "outline", label: "贴纸描边", icon: "outline" },
        ],
      },
      {
        name: "合成",
        commands: [
          { cmd: "stitch", label: "拼接", icon: "stitch" },
          { cmd: "longshot", label: "长截图拼接", icon: "longshot" },
          { cmd: "panorama", label: "全景拼接", icon: "panorama" },
          { cmd: "contactsheet", label: "联系表", icon: "contactsheet" },
          { cmd: "topdf", label: "转 PDF", icon: "topdf" },
          { cmd: "anim", label: "动图 GIF", icon: "anim" },
          { cmd: "apng", label: "动图 APNG", icon: "apng" },
          { cmd: "apngsplit", label: "APNG 拆帧", icon: "apngsplit" },
          { cmd: "photomosaic", label: "照片马赛克", icon: "photomosaic" },
          { cmd: "timeline", label: "时间线排序", icon: "timeline" },
          { cmd: "animinfo", label: "动图体检", icon: "animinfo" },
          { cmd: "gifsplit", label: "GIF 拆帧", icon: "unzap" },
          { cmd: "idphoto", label: "证件照排版", icon: "idphoto" },
          { cmd: "socialsize", label: "平台尺寸包", icon: "socialsize" },
        ],
      },
    ],
  },
]);

/** 命令 → 所属分区，点按钮后要把分区切过去 */
const CMD_TAB = {};
for (const t of TABS) for (const g of t.groups) for (const c of g.commands) CMD_TAB[c.cmd] = t.key;

/** 搜索用的条目：每个命令一条，带上它所在的功能区与分组，方便连区域名一起搜。 */
function searchEntries(tabs) {
  const out = [];
  for (const tab of tabs) {
    for (const g of tab.groups) {
      for (const c of g.commands) {
        if (!PANEL_LOADERS[c.cmd]) continue; // 打开/清空是动作，不进搜索
        // pinyin：工具名的拼音首字母，搜索框里打 qt 就能找到「切图」，不必切输入法
        out.push({ cmd: c.cmd, label: c.alias || c.label, alias: c.label, tab: tab.key === "home" ? "常用" : tab.label, group: g.name, pinyin: initials(c.label) });
      }
    }
  }
  return out;
}

// 多图合成和原文件处理有意绕过单图编辑管线。避免把带框的预览当作这些工具的下载结果。
const ORIGINAL_INPUT = new Set([
  "stitch", "split", "batch", "topdf", "anim", "apng", "apngsplit", "gifsplit",
  "contactsheet", "panorama", "longshot", "sprite", "imposition", "info", "metastrip", "metawrite", "datauri",
]);

function boot() {
  initTheme();

  const root = document.querySelector("#app");
  if (!root) return;

  const ribbonHost = el("header#ribbon", { "aria-label": "功能区" });
  const main = el("main.workspace");
  root.replaceChildren(ribbonHost, main);

  const ws = createWorkspace(main);
  let current = null;

  // 按需加载：一次只显示一个面板。
  // 每个面板一个 chunk，切工具时才拉 —— 首屏因此只带 start 那一个。
  let seq = 0;
  // 首屏那次 openPanel("start") 不算"用过"，否则一进来「最近」里就摆着「开始」
  let booting = true;

  async function openPanel(cmd, force = false) {
    // 首屏那次也走这里，但它不算"用过"。面板是异步载入的，得在这一刻就把标记抄下来 ——
    // 不然 await 回来时 booting 已经是 false，「最近」里一进来就摆着「开始」
    const fromBoot = booting;
    // 这两个不是面板，是动作
    if (cmd === "open") { ws.pick(); return; }
    if (cmd === "clear") {
      if (ws.docs.length && confirm("确定清空图片列表和这些图片的编辑记录？")) ws.clearDocs();
      return;
    }

    const load = PANEL_LOADERS[cmd];
    if (!Object.hasOwn(PANEL_LOADERS, cmd)) return;
    if (!force && current?.key === cmd) return; // 重复点同一个不重来，免得丢掉面板里的临时状态

    const my = (seq += 1);
    const scroll = force ? ws.side.scrollTop : 0;
    ws.cancelExport();
    if (!force) ws.comparison.close();
    if (current && !force) ws.commit(true);
    const previous = current;
    current = null;
    try {
      previous?.dispose?.();
      main.classList.toggle("is-home", cmd === "start");
      ws.setPanel("载入中…", "", el("p.hint", { text: "正在载入这个工具…" }));
      const [factory] = await Promise.all([load(), cmd === "start" ? null : ws.prepareEditor()]);
      // 旧工具的加载结果和错误都不能覆盖新面板。
      if (my !== seq) return;
      ws.warnIfOriginal(ORIGINAL_INPUT.has(cmd));
      current = { key: cmd, ...ws.mountPanel(factory) };
    } catch (err) {
      if (my !== seq) return;
      main.classList.remove("is-home");
      ws.hideOverlays();
      ws.warnIfOriginal(false);
      if (ws.drawCustom || ws.previewMode !== "output") {
        ws.drawCustom = null;
        ws.previewMode = "output";
        ws.renderSoon();
      }
      ws.setToolLabel("载入失败");
      ws.setPanel("载入失败", "可以重试或切换工具，当前图片仍在工作台中。",
        el("div.stack", {},
          el("p.hint", { role: "alert", style: { overflowWrap: "anywhere" }, text: err?.message || String(err) }),
          el("button.btn.btn-ghost", { type: "button", text: "重试打开", onclick: () => openPanel(cmd) }),
          cmd !== "start" && el("button.btn.btn-ghost", { type: "button", text: "返回图片概览", onclick: () => openPanel("start") }),
        ),
      );
      ws.side.scrollTop = 0;
      return;
    }

    ws.side.scrollTop = scroll;
    ribbon.setActive(cmd, null);
    if (!fromBoot && !force && cmd !== "start") rememberRecent(cmd);
  }

  const search = createSearch({
    entries: searchEntries(TABS),
    onPick: (cmd) => {
      ribbon.setTab(CMD_TAB[cmd]);
      ribbon.setActive(cmd, CMD_TAB[cmd]);
      openPanel(cmd);
    },
    // 空查询时的前排就是命令带那条「最近」的同一份列表（下面才初始化，打开搜索时早就有了）
    recent: () => recent,
  });

  // 置顶工具：一个人常用的就那么几个，钉在最左边就不用每次先想"它在哪个分区"。
  // 存 localStorage；读的时候拿全部命令 id 过一遍 —— 工具改名或删掉之后，
  // 旧列表里留着的 id 会变成"看得见、按了没反应"的空按钮，宁可丢掉。
  const ALL_CMDS = TABS.flatMap((t) => t.groups.flatMap((g) => g.commands.map((c) => c.cmd)));
  const labelOfCmd = new Map(TABS.flatMap((t) => t.groups.flatMap((g) => g.commands.map((c) => [c.cmd, c.label]))));
  const storedPins = readPinStore();
  let pins = parsePins(storedPins, ALL_CMDS);

  function readPinStore() {
    try {
      return localStorage.getItem(PIN_KEY);
    } catch {
      return null;
    }
  }

  function savePins() {
    try {
      localStorage.setItem(PIN_KEY, serializePins(pins));
    } catch {
      // 隐私模式/配额满：这次不记住而已，不能打断手上的编辑
    }
  }

  // 读进来的那份可能带着已经删掉的工具、重复项、旧格式：清洗过就立刻写回去，
  // 免得它们一直躺在存储里，下次再被读进来一遍
  if (storedPins && storedPins !== serializePins(pins)) savePins();

  // 最近用过：置顶是"我挑的"，最近是"我刚碰的" —— 后者不用用户提前做决定。
  // 两边都存 localStorage，读进来同样拿全部命令 id 过一遍，清洗过就写回去。
  const storedRecent = readRecentStore();
  let recent = parseRecent(storedRecent, ALL_CMDS);

  function readRecentStore() {
    try {
      return localStorage.getItem(RECENT_KEY);
    } catch {
      return null;
    }
  }

  function saveRecent() {
    try {
      localStorage.setItem(RECENT_KEY, serializeRecent(recent));
    } catch {
      // 隐私模式/配额满：这次不记住而已，不能打断手上的编辑
    }
  }

  if (storedRecent && storedRecent !== serializeRecent(recent)) saveRecent();

  /** 打开一个工具就记一笔；顺序真变了才重画命令带 */
  function rememberRecent(cmd) {
    if (!cmd) return;
    const next = pushRecent(recent, cmd);
    if (next.join() === recent.join()) return;
    recent = next;
    saveRecent();
    ribbon.setRecent(recent);
  }

  const ribbon = createRibbon(ribbonHost, {
    tabs: TABS,
    icons: { ...ICONS, ...SHORTCUTS },
    pinned: pins,
    recent,
    onTogglePin: (cmd) => {
      const r = togglePin(pins, cmd, MAX_PINS);
      if (r.full) {
        ws.toast(`置顶最多 ${MAX_PINS} 个，先取消一个再钉`, { type: "error", ttl: 3600 });
        return;
      }
      pins = r.list;
      savePins();
      ribbon.setPinned(pins);
      const name = labelOfCmd.get(cmd) ?? cmd;
      ws.toast(r.pinned ? `已置顶「${name}」` : `已取消「${name}」的置顶`, { type: r.pinned ? "ok" : "info", ttl: 2200 });
    },
    onMovePin: (cmd, delta) => {
      const next = movePin(pins, cmd, delta);
      if (next.join() === pins.join()) return; // 已经在头/尾，一格都没动
      pins = next;
      savePins();
      ribbon.setPinned(pins);
      const at = pins.indexOf(cmd) + 1;
      ws.toast(`「${labelOfCmd.get(cmd) ?? cmd}」挪到第 ${at} 个`, { ttl: 1800 });
    },
    onTab: (key) => ribbon.setTab(key),
    onCommand: openPanel,
    actions: [search.button, localBadge(ws), keyboardHelp(ws.pick), themeButton()],
  });

  // 首页跨分区的几个常用图标已带上。打开置顶与最近时只补齐实际用到的分区。
  const iconReady = new Set(["home"]);
  function ensureIcons(tab) {
    if (iconReady.has(tab)) return;
    iconReady.add(tab);
    loadIcons(tab).then((map) => ribbon.setIcons(map)).catch(() => iconReady.delete(tab));
  }
  const baseSetTab = ribbon.setTab;
  ribbon.setTab = key => {
    if (key === "mine") {
      for (const cmd of [...pins, ...recent]) ensureIcons(CMD_TAB[cmd]);
    } else ensureIcons(key);
    baseSetTab(key);
  };
  ws.on("tool", (key) => openPanel(key));

  openPanel("start");
  booting = false;
  ribbon.setTab("home");

  // 单图面板绑定当前图的参数对象，需要重建。多图面板可自行响应 load / select / docs，
  // 保留正在填写的页码、文件名前缀等设置。撤销与重做仍需读取还原后的状态。
  ws.on("history", change => {
    if (!current || (change.switchedDoc && current.keepOnDocChange)) return;
    // 导出设置不属于修图历史。允许面板只刷新依赖图像的统计，不丢表单。
    if (!change.switchedDoc && current.onHistory) return current.onHistory();
    openPanel(current.key, true);
  });

  // 首屏参数：manifest 的快捷方式与外部链接用 /?tool=compress 直达某个工具
  const wanted = new URLSearchParams(location.search).get("tool");
  if (wanted && Object.hasOwn(PANEL_LOADERS, wanted)) {
    ribbon.setTab(CMD_TAB[wanted] || "home");
    ribbon.setActive(wanted, CMD_TAB[wanted]);
    openPanel(wanted);
  }

  registerServiceWorker();

  // 上次的编辑还留在本机就问一句要不要接着做；没有存档时它什么都不做
  ws.offerRestore?.();
}

boot();
