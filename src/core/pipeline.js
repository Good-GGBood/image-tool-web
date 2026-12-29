// 渲染管线：state + source -> Blob。主线程与 Worker 共用（只依赖 Canvas2D 接口）。

import { makeCanvas, ctx2d, encodeOutput, supportsFormat, EXT } from "./encode.js";
import { paint, outputSize } from "./transform.js";
import { applyRegions } from "./redact.js";
import { drawWatermark } from "./watermark.js";
import { drawStamp } from "./stamp.js";
import { drawAnnotations } from "./annotate.js";
import { drawTypeset, isIdentity as isTypesetIdentity } from "./typeset.js";
import { applyShape } from "./shape.js";
import { polarize, isIdentity as isPolarIdentity } from "./polar.js";
import { applyAdjust, isIdentity } from "./adjust.js";
import { unsharp, DEFAULT as SHARPEN_DEFAULT } from "./sharpen.js";
import { applyClahe } from "./clahe.js";
import { applyCurves } from "./curves.js";
import { medianDenoise } from "./denoise.js";
import { chromaDenoise, isIdentity as isChromaNoiseIdentity } from "./chromanoise.js";
import { normalMap as applyNormalMap, isIdentity as isNormalMapIdentity } from "./normalmap.js";
import { radialFilter as applyRadialFilter, isIdentity as isRadialFilterIdentity } from "./radialfilter.js";
import { loupe as applyLoupe, isIdentity as isLoupeIdentity } from "./loupe.js";
import { cloneStamp as applyClone, isIdentity as isCloneIdentity } from "./clone.js";
import { embed as applyStegano, isIdentity as isSteganoIdentity } from "./stegano.js";
import { descreen as applyDescreen, isIdentity as isDescreenIdentity } from "./descreen.js";
import { deblock as applyDeblock, isIdentity as isDeblockIdentity } from "./deblock.js";
import { devignette as applyDevignette, isIdentity as isDevignetteIdentity } from "./devignette.js";
import { dering as applyDering, isIdentity as isDeringIdentity } from "./dering.js";
import { deseal as applyDeseal, isIdentity as isDesealIdentity } from "./deseal.js";
import { deconvolve as applyDeconvolve, isIdentity as isDeconvolveIdentity } from "./deconvolve.js";
import { destripe as applyDestripe, isIdentity as isDestripeIdentity } from "./destripe.js";
import { applyDither } from "./dither.js";
import { halftone as applyHalftone, isIdentity as isHalftoneIdentity } from "./halftone.js";
import { applyGrain, isIdentity as isGrainIdentity } from "./grain.js";
import { weather as applyWeather, isIdentity as isWeatherIdentity } from "./weather.js";
import { longShadow as applyLongShadow, isIdentity as isLongShadowIdentity } from "./longshadow.js";
import { deband as applyDeband, isIdentity as isDebandIdentity } from "./deband.js";
import { wetglass as applyWetglass, isIdentity as isWetglassIdentity } from "./wetglass.js";
import { tileable as applyTileable, isIdentity as isTileableIdentity } from "./tileable.js";
import { applyHue } from "./hue.js";
import { hslAdjust, isIdentity as isHslIdentity } from "./hsl.js";
import { lowpoly as applyLowpoly, isIdentity as isLowpolyIdentity } from "./lowpoly.js";
import { stainedGlass as applyStainedGlass, isIdentity as isStainedGlassIdentity } from "./stainedglass.js";
import { fracture as applyFracture, isIdentity as isFractureIdentity } from "./fracture.js";
import { rust as applyRust, isIdentity as isRustIdentity } from "./rust.js";
import { woodgrain as applyWoodgrain, isIdentity as isWoodgrainIdentity } from "./woodgrain.js";
import { crackle as applyCrackle, isIdentity as isCrackleIdentity } from "./crackle.js";
import { papercut as applyPapercut, isIdentity as isPapercutIdentity } from "./papercut.js";
import { jigsaw as applyJigsaw, isIdentity as isJigsawIdentity } from "./jigsaw.js";
import { stipple as applyStipple, isIdentity as isStippleIdentity } from "./stipple.js";
import { stereogram as applyStereogram, isIdentity as isStereogramIdentity } from "./stereogram.js";
import { camouflage as applyCamouflage, isIdentity as isCamouflageIdentity } from "./camouflage.js";
import { tartan as applyTartan, isIdentity as isTartanIdentity } from "./tartan.js";
import { engraveLines as applyEngraveLines, isIdentity as isEngraveIdentity } from "./engrave.js";
import { leather as applyLeather, isIdentity as isLeatherIdentity } from "./leather.js";
import { frost as applyFrost, isIdentity as isFrostIdentity } from "./frost.js";
import { brushedMetal as applyBrushedMetal, isIdentity as isBrushedMetalIdentity } from "./brushedmetal.js";
import { dryBrush as applyDryBrush, isIdentity as isDryBrushIdentity } from "./drybrush.js";
import { duotoneCurve as applyDuotoneCurve, isIdentity as isDuotoneCurveIdentity } from "./duotonecurve.js";
import { indexedColor as applyIndexedColor, isIdentity as isIndexedIdentity } from "./indexed.js";
import { mapGradient } from "./gradient.js";
import { toMono, isIdentity as isMonoIdentity } from "./mono.js";
import { colorPop, isIdentity as isColorPopIdentity } from "./colorpop.js";
import { mixChannels, isIdentity as isChannelIdentity } from "./channel.js";
import { applyTilt, isIdentity as isTiltIdentity } from "./tilt.js";
import { applyRadial, isIdentity as isRadialIdentity } from "./radial.js";
import { motionBlur as applyMotion, isIdentity as isMotionIdentity } from "./motion.js";
import { applyToning, isIdentity as isToningIdentity } from "./toning.js";
import { replaceColor, isIdentity as isReplaceIdentity } from "./replace.js";
import { applyWhiteBalance, isIdentity as isWhiteBalanceIdentity } from "./whitebalance.js";
import { applyLut, isIdentity as isLutIdentity } from "./lut.js";
import { matchColors, isIdentity as isColorMatchIdentity } from "./colormatch.js";
import { rasterizeMask, blendMask, isIdentity as isMaskIdentity } from "./mask.js";
import { dehaze as applyDehaze, isIdentity as isDehazeIdentity } from "./dehaze.js";
import { deglare as applyDeglare, isIdentity as isDeglareIdentity } from "./deglare.js";
import { falsecolor as applyFalsecolor, isIdentity as isFalsecolorIdentity } from "./falsecolor.js";
import { halation as applyHalation, isIdentity as isHalationIdentity } from "./halation.js";
import { anamorphic as applyAnamorphic, isIdentity as isAnamorphicIdentity } from "./anamorphic.js";
import { keystone as applyKeystone, isIdentity as isKeystoneIdentity } from "./keystone.js";
import { panini as applyPanini, isIdentity as isPaniniIdentity } from "./panini.js";
import { fftnotch as applyFftNotch, isIdentity as isFftNotchIdentity } from "./fftnotch.js";
import { retouch as applyRetouch, isIdentity as isRetouchIdentity } from "./retouch.js";
import { freqsep as applyFreqsep, isIdentity as isFreqsepIdentity } from "./freqsep.js";
import { descratch as applyDescratch, isIdentity as isDescratchIdentity } from "./descratch.js";
import { glow as applyGlow, isIdentity as isGlowIdentity } from "./glow.js";
import { starburst as applyStarburst, isIdentity as isStarburstIdentity } from "./starburst.js";
import { godray as applyGodray, isIdentity as isGodrayIdentity } from "./godray.js";
import { flare as applyFlare, isIdentity as isFlareIdentity } from "./flare.js";
import { levels as applyLevels, isIdentity as isLevelsIdentity } from "./levels.js";
import { shadowHighlight, isIdentity as isShadowHlIdentity } from "./shadowhighlight.js";
import { tonemap as applyTonemap, isIdentity as isTonemapIdentity } from "./tonemap.js";
import { negative as applyNegative, isIdentity as isNegativeIdentity } from "./negative.js";
import { chromakey as applyChromakey, isIdentity as isChromakeyIdentity } from "./chromakey.js";
import { colorToAlpha as applyColorToAlpha, isIdentity as isColorToAlphaIdentity } from "./colortoalpha.js";
import { doubleExposure, coverCanvas, isIdentity as isDoubleIdentity } from "./doubleexposure.js";
import { emboss as applyEmboss, isIdentity as isEmbossIdentity } from "./emboss.js";
import { orton as applyOrton, isIdentity as isOrtonIdentity } from "./orton.js";
import { kuwahara as applyOilpaint, isIdentity as isOilpaintIdentity } from "./oilpaint.js";
import { sketch as applySketch, isIdentity as isSketchIdentity } from "./sketch.js";
import { graduatedNd as applyNdGrad, isIdentity as isNdGradIdentity } from "./ndgrad.js";
import { chromaticAberration as applyAberration, isIdentity as isAberrationIdentity } from "./aberration.js";
import { defringe as applyDefringe, isIdentity as isDefringeIdentity } from "./defringe.js";
import { ripple as applyRipple, isIdentity as isRippleIdentity } from "./ripple.js";
import { twirl as applyTwirl, isIdentity as isTwirlIdentity } from "./twirl.js";
import { applyTexture, isIdentity as isTextureIdentity } from "./texture.js";
import { speedlines, isIdentity as isSpeedlineIdentity } from "./speedline.js";
import { colorBalance as applyColorBalance, isIdentity as isColorBalanceIdentity } from "./colorbalance.js";
import { selectiveColor as applySelective, isIdentity as isSelectiveIdentity } from "./selective.js";
import { crossProcess as applyCrossProcess, isIdentity as isCrossProcessIdentity } from "./crossprocess.js";
import { primaryGrade as applyPrimaryGrade, isIdentity as isPrimaryGradeIdentity } from "./primarygrade.js";
import { luminosityMask as applyLumaMask, isIdentity as isLumaMaskIdentity } from "./lumamask.js";
import { highlightRecovery as applyHighRec, isIdentity as isHighRecIdentity } from "./highrec.js";
import { contourMap as applyContourMap, isIdentity as isContourIdentity } from "./contour.js";
import { anaglyph as applyAnaglyph, isIdentity as isAnaglyphIdentity } from "./anaglyph.js";
import { pixelate as applyPixelate, isIdentity as isPixelateIdentity } from "./pixelate.js";
import { lightLeak as applyLightLeak, isIdentity as isLightLeakIdentity } from "./lightleak.js";
import { glitch as applyGlitch, isIdentity as isGlitchIdentity } from "./glitch.js";
import { pixelsort as applyPixelSort, isIdentity as isPixelSortIdentity } from "./pixelsort.js";
import { scanLines as applyScanline, isIdentity as isScanlineIdentity } from "./scanline.js";
import { bokeh as applyBokeh, isIdentity as isBokehIdentity } from "./bokeh.js";
import { vintage as applyVintage, isIdentity as isVintageIdentity } from "./vintage.js";
import { woodcut as applyWoodcut, isIdentity as isWoodcutIdentity } from "./woodcut.js";
import { scraperboard as applyBrd, isIdentity as isBrdId } from "./scraperboard.js";
import { waxSeal as applyWaxSeal, isIdentity as isWaxSealIdentity } from "./waxseal.js";
import { rubbing as applyRubbing, isIdentity as isRubbingIdentity } from "./rubbing.js";
import { crumple as applyCrumple, isIdentity as isCrumpleIdentity } from "./crumple.js";
import { riso as applyRiso, isIdentity as isRisoIdentity } from "./riso.js";
import { cyanotype as applyCyanotype, isIdentity as isCyanotypeIdentity } from "./cyanotype.js";
import { watercolor as applyWatercolor, isIdentity as isWatercolorIdentity } from "./watercolor.js";
import { crayon as applyCrayon, isIdentity as isCrayonIdentity } from "./crayon.js";
import { foil as applyFoil, isIdentity as isFoilIdentity } from "./foil.js";
import { inkWash as applyInkWash, isIdentity as isInkWashIdentity } from "./inkwash.js";
import { marbling as applyMarbling, isIdentity as isMarblingIdentity } from "./marbling.js";
import { weave as applyWeave, isIdentity as isWeaveIdentity } from "./weave.js";
import { colorblind as applyColorblind, isIdentity as isColorblindIdentity } from "./colorblind.js";
import { redeye as applyRedeye, isIdentity as isRedeyeIdentity } from "./redeye.js";
import { liquify as applyLiquify, isIdentity as isLiquifyIdentity } from "./liquify.js";
import { inpaint as applyInpaint, isIdentity as isInpaintIdentity } from "./inpaint.js";
import { lighting as applyLighting, isIdentity as isLightingIdentity } from "./lighting.js";
import { replaceSky as applySkyReplace, isIdentity as isSkyReplaceIdentity } from "./skyreplace.js";
import { lensDirt as applyLensDirt, isIdentity as isLensDirtIdentity } from "./lensdirt.js";
import { meshWarp as applyMeshWarp, isIdentity as isMeshWarpIdentity } from "./meshwarp.js";
import { softProof as applyCmyk, isIdentity as isCmykIdentity } from "./cmyk.js";
import { applySeparation as applySep, isIdentity as isSeparationIdentity } from "./separation.js";
import { docscan as applyDocscan, isIdentity as isDocscanIdentity } from "./docscan.js";
import { lineArt as applyLineArt, isIdentity as isLineArtIdentity } from "./lineart.js";
import { pageCurl as applyPageCurl, isIdentity as isPageCurlIdentity } from "./pagecurl.js";

/**
 * 把降噪 / 调色 / 曲线 / 局部对比 / 锐化串成一串，只取一次 ImageData、只放回一次。
 * 分开做等于每步往返一次显存（1600×1200 一次 get+put 约 7ms，几步白扔几十 ms）。
 * 顺序不能换：降噪最先（先把灰去掉）→ 调色定调 → 曲线改局部斜率
 * → 局部对比拉暗部层次 → 锐化再谈细节 → 移轴虚化 → 颗粒 → 抖动收尾（量化必须是最后一步，
 * 早一步就会被后面的浮点运算抹平）。
 * @param {CanvasRenderingContext2D} ctx
 * @param {{denoise?:object|null, wb?:object|null, adjust?:object|null, replace?:object|null, hue?:object|null, channel?:object|null, mono?:object|null, curves?:object|null, gradient?:object|null, toning?:object|null, lut?:object|null, colormatch?:object|null, colorblind?:object|null, clahe?:object|null, sharpen?:object|null, tilt?:object|null, radial?:object|null, grain?:object|null, dither?:object|null, halftone?:object|null, mask?:object|null, annotate?:object[]|null, dehaze?:object|null, glow?:object|null, motion?:object|null, oilpaint?:object|null, sketch?:object|null, lineart?:object|null, ndgrad?:object|null, aberration?:object|null, ripple?:object|null, texture?:object|null, speedline?:object|null, colorbalance?:object|null, pixelate?:object|null, orton?:object|null, colorpop?:object|null, lightleak?:object|null, glitch?:object|null, scanline?:object|null, bokeh?:object|null, vintage?:object|null, woodcut?:object|null, watercolor?:object|null, inkwash?:object|null, starburst?:object|null, retouch?:object|null, godray?:object|null, emboss?:object|null, redeye?:object|null, flare?:object|null, levels?:object|null, shadowhl?:object|null, double?:object|null, liquify?:object|null, inpaint?:object|null, hsl?:object|null, lowpoly?:object|null, lighting?:object|null, cmyk?:object|null, docscan?:object|null, pixelsort?:object|null, shape?:object|null, polar?:object|null, pagecurl?:object|null, weather?:object|null, longshadow?:object|null, deband?:object|null, wetglass?:object|null, tonemap?:object|null, negative?:object|null, chromakey?:object|null, colortoalpha?:object|null, freqsep?:object|null, descratch?:object|null, deglare?:object|null, falsecolor?:object|null, halation?:object|null, defringe?:object|null, descreen?:object|null, deblock?:object|null, devignette?:object|null, dering?:object|null, deseal?:object|null, deconvolve?:object|null, destripe?:object|null, chromanoise?:object|null, normalmap?:object|null, radialfilter?:object|null, stegano?:object|null, loupe?:object|null, clone?:object|null, crossprocess?:object|null, primarygrade?:object|null, lumamask?:object|null, highrec?:object|null, contour?:object|null, anaglyph?:object|null, cyanotype?:object|null, skyreplace?:object|null, lensdirt?:object|null, meshwarp?:object|null, crayon?:object|null, foil?:object|null, marbling?:object|null, weave?:object|null, scraperboard?:object|null, waxseal?:object|null, selective?:object|null, rubbing?:object|null, crumple?:object|null, riso?:object|null, stainedglass?:object|null, rust?:object|null, woodgrain?:object|null, crackle?:object|null, papercut?:object|null, twirl?:object|null, jigsaw?:object|null, stipple?:object|null, stereogram?:object|null, camouflage?:object|null, tartan?:object|null, engrave?:object|null, indexed?:object|null, leather?:object|null, frost?:object|null, brushedmetal?:object|null, drybrush?:object|null, duotonecurve?:object|null, fracture?:object|null, separation?:object|null}} fx
 */
export function applyPixelEffects(ctx, width, height, fx = {}) {
  const { denoise = null, wb = null, adjust = null, replace = null, hue = null, channel = null, mono = null, curves = null, gradient = null, toning = null, lut = null, colormatch = null, colorblind = null, clahe = null, sharpen = null, tilt = null, radial = null, grain = null, dither = null, halftone = null, mask = null, dehaze = null, glow = null, motion = null, oilpaint = null, sketch = null, lineart = null, ndgrad = null, aberration = null, ripple = null, texture = null, speedline = null, colorbalance = null, pixelate = null, orton = null, colorpop = null, lightleak = null, glitch = null, scanline = null, bokeh = null, vintage = null, woodcut = null, watercolor = null, inkwash = null, starburst = null, retouch = null, godray = null, emboss = null, redeye = null, flare = null, levels = null, shadowhl = null, double = null, liquify = null, inpaint = null, hsl = null, lowpoly = null, lighting = null, cmyk = null, docscan = null, pixelsort = null, polar = null, pagecurl = null, tileable = null, weather = null, longshadow = null, deband = null, wetglass = null, tonemap = null, negative = null, chromakey = null, colortoalpha = null, freqsep = null, descratch = null, deglare = null, falsecolor = null, halation = null, anamorphic = null, keystone = null, panini = null, defringe = null, descreen = null, fftnotch = null, deblock = null, devignette = null, dering = null, deseal = null, deconvolve = null, destripe = null, chromanoise = null, normalmap = null, radialfilter = null, stegano = null, loupe = null, clone = null, crossprocess = null, primarygrade = null, lumamask = null, highrec = null, contour = null, anaglyph = null, cyanotype = null, skyreplace = null, lensdirt = null, meshwarp = null, crayon = null, foil = null, marbling = null, weave = null, scraperboard = null, waxseal = null, selective = null, rubbing = null, crumple = null, riso = null, stainedglass = null, rust = null, woodgrain = null, crackle = null, papercut = null, twirl = null, jigsaw = null, stipple = null, stereogram = null, camouflage = null, tartan = null, engrave = null, indexed = null, leather = null, frost = null, brushedmetal = null, drybrush = null, duotonecurve = null, fracture = null, separation = null } = fx;
  const px = [];
  // 频域陷波排在**所有几何之前**，跟下面「几何最前」这条并不矛盾：
  // 它拟合的是一条覆盖整幅的正弦，靠的是「干扰在全图相位一致」。任何一次几何变形
  // （网格、液化、透视、全景重投影）都会把周期栅格揉歪，之后再拟合就只能拟出残影 ——
  // 而减掉一条相位不对的正弦，等于往画面上**加**一层新的条纹。
  // 它也必须早于降噪和锐化：那些会把条纹抹成更宽的带、把幅度放大，越晚越难估准。
  if (fftnotch && !isFftNotchIdentity(fftnotch)) {
    px.push((d, w, h) => {
      const out = applyFftNotch(d, w, h, fftnotch);
      let moved = false;
      for (let i = 0; i < d.length; i++) {
        if (d[i] !== out[i]) {
          moved = true;
          break;
        }
      }
      if (moved) d.set(out);
      return moved;
    });
  }
  // 液化排在最前面，因为它是**几何**而不是调子：它把像素挪位、重采样，之后每一步
  // 看到的都该是挪好之后的画面。反过来把它排在锐化、局部对比、抖动之后，重采样会
  // 把这些逐像素的功夫一顿平均 —— 锐过的边又被柔回去，抖出来的网点被插值抹成灰。
  // 磨皮、红眼检测也同理：它们判的是「这块皮肤/这个瞳孔长什么样」，得看变形后的样子。
  // 网格变形排在几何里最前：它改的是「每个像素从哪儿来」，跟液化、修补一样是几何。
  // 但它比液化更「整体」 —— 液化是笔刷局部推，网格是整幅重采样，所以排在液化之前：
  // 先按整幅的网把画面摆正，再谈局部推挤。排在几何之后的每一步（降噪、白平衡、锐化…）
  // 看见的都该是变形后的像素，而不是变形前的 —— 否则统计全按歪的位置算。
  if (meshwarp && !isMeshWarpIdentity(meshwarp)) px.push((d, w, h) => applyMeshWarp(d, w, h, meshwarp).touched > 0);
  if (liquify && !isLiquifyIdentity(liquify)) px.push((d, w, h) => applyLiquify(d, w, h, liquify).moved > 0);
  // 修补紧跟液化：它是「把这块东西从这里拿走」，走的是几何之后、一切调子之前。
  // 排在后面不行 —— 降噪会把周围抹平、磨皮会把周围糊开、调色会把周围拉开，
  // 补进去的颜色就成了「按别的处理结果算出来的邻居色」，跟画面本身对不上。
  // 它也不排在液化之前：笔画存的是归一化坐标，得按最终几何去取周围像素。
  if (inpaint && !isInpaintIdentity(inpaint)) px.push((d, w, h) => applyInpaint(d, w, h, inpaint).touched > 0);
  // 仿制图章和修补是同一件事的两种做法：都是「把这块东西换掉」，区别只在于
  // 谁来指定「从哪拿」—— 修补让算法猜周围长什么样，图章由人明确指定取样点。
  // 所以它紧跟修补，理由也一样：必须排在降噪、磨皮、调色之前，否则抄进来的
  // 那块颜色是按「别人的处理结果」算出来的，跟旁边对不上，缝一眼就看得见。
  if (clone && !isCloneIdentity(clone)) px.push((d, w, h) => applyClone(d, w, h, clone).touched > 0);
  // 负片转正排在调色链的最前：它换的是「这张图到底是什么颜色」，后面每一步 ——
  // 降噪判的是噪点、白平衡估的是中性色、色阶量的是范围 —— 在负片上都量反了。
  // 翻正之后那些判断才有意义。它排在几何之后（液化、修补不动颜色），在降噪之前。
  if (negative && !isNegativeIdentity(negative)) px.push((d, w, h) => applyNegative(d, w, h, negative).touched);
  // 色键排在负片之后、降噪之前：它决定的是「这张图留下哪些像素」，
  // 后面的每一步都该只在留下的像素上做。但必须先翻正 —— 幕布的方向是正像里的绿色 / 蓝色，
  // 在负片上那是品红与橙色，按绿幕去判只会把整张图抠空。
  if (chromakey && !isChromakeyIdentity(chromakey)) px.push((d, w, h) => applyChromakey(d, w, h, chromakey).touched);
  // 去暗角排在所有「按亮度做主意的」效果之前 —— 白平衡要估中性色、自动色阶要量范围、
  // 去雾要估纱有多厚、磨皮要按周围取参考：它们全都假设「同一片区域该有同一个亮度」，
  // 而暗角恰好让四角天生就比中心暗两三成，不先补回来，那些统计全按歪的基准算，
  // 补出来的颜色和明暗也是歪的。它排在几何之后（液化/修补不动亮度分布），
  // 在负片翻正与抠像之后（那时候才知道该拿哪些像素来量暗角）。
  // 也不能排在自己的对立面后面：adjust 里的「暗角」是往画面里加暗角的效果，
  // 加完再去，等于白加。
  if (devignette && !isDevignetteIdentity(devignette)) {
    px.push((d, w, h) => applyDevignette(d, w, h, devignette).touched > 0);
  }
  // 颜色转透明排在去暗角之后：它的底色默认是从四角取样来的，
  // 四角本来就被暗角压暗两三成的话，取到的底色是一片灰，整幅就按错的底色去解。
  // 它和色键一样是「决定留下哪些像素」的一步，所以排在降噪、去网、锐化之前 ——
  // 后面那些步骤只需要处理软边那一圈的颜色，不影响抠得准不准。
  // 也不能排在负片之前：纸色在负片上是什么颜色，用户根本无从判断。
  if (colortoalpha && !isColorToAlphaIdentity(colortoalpha)) {
    px.push((d, w, h) => applyColorToAlpha(d, w, h, colortoalpha).touched);
  }
  // 去网纹排在降噪之前：网点是周期性花纹，中值滤波会把网点糊乱、把点距和相位打散，
  // 后面的平移自相关就再也对不上，等于把可修的毛病改成修不了的毛病。
  // 它也必须排在锐化与模拟网点 / 扫描线之前 —— 锐化会把这圈龟纹一起提亮加宽。
  if (descreen && !isDescreenIdentity(descreen)) {
    px.push((d, w, h) => applyDescreen(d, w, h, descreen).touched);
  }
  // 去块效应排在去网纹之后、降噪之前：它修的也是「编码/采样带进来的格子」，
  // 而不是画面内容。必须排在降噪之前 —— 中值滤波会把 8 像素一格的台阶糊成斜坡，
  // 网格线在哪里就再也认不出来；也必须排在锐化之前，锐化会把每道格子边提亮成方格。
  if (deblock && !isDeblockIdentity(deblock)) {
    px.push((d, w, h) => applyDeblock(d, w, h, deblock).touched);
  }
  // 去振铃紧跟去块效应、排在降噪之前：两者修的都是编码带进来的伪影 ——
  // 去块效应处理每 8 像素一道的网格台阶，去振铃处理紧贴真实边缘的那圈振荡。
  // 必须排在降噪之前：中值会把细窄的振铃抹成中间值，看不出起伏也就无从判断；
  // 更必须排在锐化之前 —— 振铃本来就是过冲，锐化会把它一起放大成白边黑边。
  if (dering && !isDeringIdentity(dering)) {
    px.push((d, w, h) => applyDering(d, w, h, dering).touched);
  }
  if (denoise && denoise.radius) px.push((d, w, h) => medianDenoise(d, w, h, denoise));
  // 色度降噪排在中值降噪之后：中值扔的是孤立坏点，色度降噪压的是成团的彩斑 ——
  // 先把坏点清掉，引导滤波的「向导」才不会被一颗坏点带偏。它只动色差、亮度一个数不改，
  // 所以后面的白平衡、色阶、曲线都还是在同一副亮度骨架上工作。
  if (chromanoise && !isChromaNoiseIdentity(chromanoise)) {
    px.push((d, w, h) => chromaDenoise(d, w, h, chromanoise).touched);
  }
  // 去划痕紧跟降噪、排在除色带之前：划痕与灰尘都是扫描/翻拍带进来的脏点，
  // 属于采集缺陷，不是画面内容。它必须排在对画面做统计判断的那些效果之前 ——
  // 白平衡、自动色阶、磨皮、去雾都是按周围像素做主意的，一条贯穿半幅的亮划痕
  // 会被当成「这一带本来就亮」，补完的颜色就按错的参考算。它也得在降噪之后：
  // 中值先清掉孤立噪点，留下来的细长亮线才认得出是划痕而不是噪点连成的串。
  if (descratch && !isDescratchIdentity(descratch)) {
    px.push((d, w, h) => applyDescratch(d, w, h, descratch).touched);
  }
  // 去模糊紧跟在采集缺陷这一串之后、所有「按像素统计做主意的」效果之前：它反推的是
  // 镜头/手抖在成像那一刻抹掉的高频，属于还原，不是调子。必须排在降噪之后 ——
  // 反卷积每轮都在放大对比，也等量放大噪点，先清一遍噪再推，颗粒不会被一起拉起来；
  // 也必须排在白平衡/色阶/调色之前：它会在两端削顶（推过头就是纯黑纯白），
  // 那些效果量的是画面本来的范围与中性色，先推过头再去量，量出来的基准就是错的。
  if (deconvolve && !isDeconvolveIdentity(deconvolve)) {
    px.push((d, w, h) => applyDeconvolve(d, w, h, deconvolve).touched);
  }
  // 去条纹排在去模糊之后、降噪之后：它量的是「整行整列的代表亮度」，
  // 读的是每一行里所有像素的中位数，孤立的坏点参与不进来，所以降噪在它前面没关系；
  // 但它必须排在去模糊之前那一步之后 —— 反卷积会把行噪声一起放大成更粗的横带。
  // 也必须排在对比/色阶之前：那些效果是整幅统一映射，修条纹却是逐行给不同增益，
  // 顺序反过来就成了「先逐行改再统一改」，条纹的幅度会被后续的非线性映射放大。
  if (destripe && !isDestripeIdentity(destripe)) {
    px.push((d, w, h) => applyDestripe(d, w, h, destripe).touched);
  }
  if (deband && !isDebandIdentity(deband)) {
    px.push((d, w, h) => applyDeband(d, w, h, deband).touched);
  }
  // 极坐标排在最前：它换的不是颜色而是「哪块像素算哪个位置」，属于取景/构图。
  // 排在它后面的每一步 —— 估照明场、找斑块、判红眼、算中性色 —— 都该看到换过之后的
  // 画面，否则那些局部判断是在一张已经不存在的构图上做的。代价是圆外那块空白会被
  // 后面按整幅统计的效果看到（自动色阶、白平衡），所以实际用法是先卷再调色。
  if (polar && !isPolarIdentity(polar)) px.push((d, w, h) => polarize(d, w, h, polar).touched);
  // 扫描件增强排在最前：它修的是「拍的时候光不匀」，也就是一次采集缺陷。
  // 后面的白平衡、色阶、调色都假设底子是平的 —— 一张左亮右暗的书页先调色，等于把
  // 不均匀的照明一起当画面内容调进颜色里去了，再也拉不平。它也不排在降噪之前：
  // 除照明场会把暗角处的像素往上乘，噪声跟着一起放大，先降噪再除才不炸颗粒。
  // 去红章排在扫描件增强之前、白平衡之前：一颗章会让整块区域的绿蓝被压掉一半，
  // 扫描件增强要按「纸该有多亮」估照明场、白平衡要估中性色、色阶要量范围 ——
  // 它们全都按整幅统计，章占几个百分点就足以把这几项统计拉偏，补完的纸不是过曝就是发灰。
  // 它也在磨皮与锐化之前：章是压在上面的膜，不是画面里的纹理，先抹平再锐化
  // 只会把章的边缘提亮成一圈更显眼的白线。
  if (deseal && !isDesealIdentity(deseal)) {
    px.push((d, w, h) => applyDeseal(d, w, h, deseal).touched);
  }
  if (docscan && !isDocscanIdentity(docscan)) px.push((d, w, h) => applyDocscan(d, w, h, docscan).touched);
  // 磨皮紧跟降噪：两个都是「先去掉不该有的细节，再谈调色」。中值处理的是孤立噪点，
  // 磨皮处理的是成片的斑块（毛孔、痘印），前者先清场，后者才不用把噪点也一起当斑块摊。
  // 它必须排在调色之前 —— 调色会把反差拉开，斑块先被拉开再去抹，抹完边缘的过渡带
  // 已经被调色定死了、抹不平；而且磨皮取的是局部均值，在定调后的画面上取均值
  // 等于把刚推上去的色调又拉回中间。它也在锐化之前，这是磨皮的本分。
  if (retouch && !isRetouchIdentity(retouch)) px.push((d, w, h) => applyRetouch(d, w, h, retouch).touched);
  // 红眼紧跟在磨皮之后、去雾之前：它判的是「这块红是不是瞳孔里的反光」，靠的是红通道
  // 比绿蓝高出多少。调色、白平衡、去雾、查色表都会改这个差值 —— 白平衡把偏黄的光拉回来时
  // 红会跟着涨，嘴唇可能一下就越过容差；反过来把红压低了，真红眼也会被漏掉。
  // 所以它必须吃「相机刚出来的原色」，这也是为什么它只压红通道、绿蓝一个像素都不动。
  if (redeye && !isRedeyeIdentity(redeye)) px.push((d, w, h) => applyRedeye(d, w, h, redeye).touched);
  // 频率分离排在红眼之后、去雾之前：它拆的是「这一带的平均色」与「细节偏离了多少」，
  // 平滑层可以单独抹平，细节层可以单独加减 —— 磨皮、加质感、做加深减淡都靠这一拆。
  // 它必须在红眼之后：红眼判的是红通道高出多少，先把成片的明暗抹平，会把瞳孔那点红
  // 摊到周围的虹膜上，差值一摊就没法判了。它也在调色之前 —— 拆层的前提是画面还没被
  // 拉开反差，定调之后再拆，细节层里混的是已经被拉开过的斑块，抹完的过渡带对不上。
  if (freqsep && !isFreqsepIdentity(freqsep)) px.push((d, w, h) => applyFreqsep(d, w, h, freqsep).touched);
  // 去雾紧跟降噪：它剥掉的是整幅盖着的那层灰白薄纱，得在"定调"之前剥。
  // 排在白平衡之前也是因为这个 —— 雾会把整幅拉向同一个灰值，白平衡拿这种图去
  // 估中性色必然偏，先把薄纱剥掉，它估的"该是白的地方"才是真的白。
  if (dehaze && !isDehazeIdentity(dehaze)) px.push((d, w, h) => applyDehaze(d, w, h, dehaze).touched);
  // 去反光紧跟在去雾后面：反光是一层「反射过来的亮度」，跟雾一样属于观测里的杂质，
  // 后面的调子与锐化都只该作用在剥掉这层之后的画面上。
  // 但它必须排在去雾之后 —— 雾靠暗通道估计，反光会把暗通道整体抬高，先除雾再剥反光才不会互相抵消。
  if (deglare && !isDeglareIdentity(deglare)) px.push((d, w, h) => applyDeglare(d, w, h, deglare).touched);
  // 换天必须排在所有调色之前：换上去的是「一片新的天空」，后面的白平衡、色阶、曲线
  // 会把它一起染一遍 —— 那就不是「换了一片黄昏」，而是「把整张图调成黄昏」。
  // 它也要排在降噪、去雾、锐化之前：那几步是按「原图这片天有多脏」算的，
  // 换上的新天空本身是干净的，套上去只会被当成噪点抹平、被当成雾剥掉。
  if (skyreplace && !isSkyReplaceIdentity(skyreplace)) {
    // replaceSky 不就地改缓冲（「没找到天」时它要把原图原样交回来），而像素链上
    // 其他每一步都是就地改的 —— 所以这里得把结果拷回去，否则后面那些步骤看到的
    // 还是原图，预览和导出都会「纹丝不动」。
    px.push((d, w, h) => {
      const res = applySkyReplace(d, w, h, skyreplace);
      if (res.touched <= 0) return false;
      d.set(res.data);
      return true;
    });
  }
  // 镜头脏污挂在「光」这一组里，要排在调色之前：油膜散射的是原图的光，
  // 拖过曲线之后同一个亮度会被映射成另一个数，脏点的显形位置就跟着改。
  // 它也在去雾、锐化之前 —— 脏污本身就是一层雾，先锐化等于先把雾的边缘勾出来。
  if (lensdirt && !isLensDirtIdentity(lensdirt)) px.push((d, w, h) => applyLensDirt(d, w, h, lensdirt).touched > 0);

  // 白平衡排在调色之前：它修的是"光源本身偏了"，调色是在修正后的底色上定调。
  // 反过来先调色再白平衡，等于把调色推的色温又按通道乘一遍，两边互相打架。
  if (wb && !isWhiteBalanceIdentity(wb)) px.push((d, w, h) => applyWhiteBalance(d, w, h, wb));
  // 色阶紧跟白平衡、排在调色之前：白平衡修的是「光源偏了」，色阶修的是「动态范围没用满」，
  // 两件都是校准，校准完才谈定调。放在调色之后不行 —— 调色的对比是绕 128 拉伸，
  // 会把黑场白场一起推出去，色阶再去切就会切掉已经被推上来的高光。
  // 它也在颜色替换与色相之前：那两步是「按颜色挑块」，得在三个通道对齐之后再挑。
  if (levels && !isLevelsIdentity(levels)) px.push((d, w, h) => applyLevels(d, w, h, levels).touched);
  if (adjust && !isIdentity(adjust)) px.push((d, w, h) => applyAdjust(d, w, h, adjust));
  // 阴影高光紧跟调色：它救的是「被对比度压进暗部、推到亮部」的那些层次。
  // 排在调色之前不行 —— 那时暗部还没被压黑，没有东西可救；排太后面也不行，
  // 曲线、渐变映射、分色调会按亮度重新定调，救出来的层次会被它们再抹平一次。
  // 它读的掩膜是糊过的亮度，不是像素自己的亮度：逐像素判会让每颗噪点拿满档增益，
  // 暗部从「有颗粒」变成「有麻点」，硬边两侧还会各算各的、交界处出现一圈光晕。
  if (shadowhl && !isShadowHlIdentity(shadowhl)) px.push((d, w, h) => shadowHighlight(d, w, h, shadowhl).touched);
  // 色调映射紧跟阴影高光：两者都是「把亮度重新分配一遍」，但管的事不一样 ——
  // 阴影高光是分别去救两头缺失的层次，色调映射是把高光那一整段按光量收进可用范围。
  // 它排在打光、颜色替换、色相之前：那些是「按颜色挑块」，得先让画面的光量分配定下来，
  // 否则挑出来的块在压完高光之后就换了地方。它也在曲线、渐变映射之前 ——
  // 那两步是在已经定好的分布上做调色，先调色再重新分配，等于把调好的斜率又抹一次。
  if (tonemap && !isTonemapIdentity(tonemap)) px.push((d, w, h) => applyTonemap(d, w, h, tonemap).touched);
  // 颜色替换紧跟调色：面板里是从预览上吸色，预览已经过调色，所以这里必须也排在调色之后，
  // 否则"吸到的色"和"要找的色"差一轮亮度，容差再大也选不准。它排在色相/通道之前 ——
  // 那两步是整幅重新配色，先换再配才符合"先把这块颜色换掉，再统一调"的直觉。
  // 打光排在阴影高光之后、颜色替换之前：它加的不是「调子」而是「光」，得等白平衡、
  // 色阶、调色、阴影高光把画面的基准亮度与底色都定下来，再去算哪一块受光、哪一块背光。
  // 排在调色之前不行 —— 那时画面还发灰，算出来的受光面会把灰也一起提亮成雾；
  // 排在曲线、渐变映射之后也不行 —— 那两步按亮度重新定调，会把打出来的明暗差抹平一半，
  // 等于灯白打了。它在颜色替换、色相之前，因为那两步是「按颜色挑块」，得看加了光之后的颜色。
  if (lighting && !isLightingIdentity(lighting)) px.push((d, w, h) => applyLighting(d, w, h, lighting).touched > 0);
  if (replace && !isReplaceIdentity(replace)) px.push((d, w, h) => replaceColor(d, w, h, replace));
  // 色相排在调色之后：调色会改饱和度，而"只挪某一种颜色"是按饱和度判别的，
  // 反过来做会让被判别的阈值跟用户看到的不一样。
  if (hue) px.push((d, w, h) => applyHue(d, w, h, hue));
  // 分色调整紧跟色相：色相那一步是整幅转或挪一段，分色是「红归红、蓝归蓝各自调」，
  // 得先让色相把颜色挪到该在的位置，再按红橙黄绿青蓝紫去分段。
  // 它也在通道混合之前 —— 通道混合是重新配色，配完再分色就把刚配好的又打散了。
  if (hsl && !isHslIdentity(hsl)) px.push((d, w, h) => hslAdjust(d, w, h, hsl).touched);
  // 通道混合排在色相之后：色相决定"哪个像素算什么颜色"，通道混合决定"这些颜色怎么配成 RGB"，
  // 顺序反过来的话色相会在已经配好的矩阵结果上再按色环转，等于把配色意图又改了一遍。
  if (channel && !isChannelIdentity(channel)) px.push((d, w, h) => mixChannels(d, w, h, channel));
  // 黑白排在色相之后：色相先把"红"挪到想去的位置，黑白再按色区分亮度，两件事才叠得上。
  if (mono && !isMonoIdentity(mono)) px.push((d, w, h) => toMono(d, w, h, mono));
  // 留色紧跟着黑白：两者都是「把彩色压成灰」的决定，区别只在于留不留某一段色相。
  // 它必须排在曲线、渐变映射、分色调之前 —— 那些是按亮度重塑画面的步骤，
  // 得先定下画面最终有几块颜色，再谈每一块的调子；反过来先调色再抽色，
  // 精心调过的偏色会被这一刀整片砍掉，用户会以为调色没生效。
  if (colorpop && !isColorPopIdentity(colorpop)) px.push((d, w, h) => colorPop(d, w, h, colorpop));
  if (curves) px.push((d, w, h) => applyCurves(d, w, h, curves.points));
  // 渐变映射排在曲线之后：它按亮度重新上色，得让曲线先把亮度调到位。
  // 放在锐化之前也不行 —— 锐化拿的是亮度反差，先上色会让反差落在错误的通道上。
  if (gradient) px.push((d, w, h) => mapGradient(d, w, h, gradient));
  // 分色调排在渐变映射之后：渐变映射是把亮度整条换成配色表（颜色数塌成表里的几档），
  // 分色调是在此之上叠偏色。反过来先叠偏色再上配色表，偏色会被整条抹掉。
  if (toning && !isToningIdentity(toning)) px.push((d, w, h) => applyToning(d, w, h, toning));
  // 色彩平衡排在分色调之后：两者都按亮度分段，但分色调定的是「这一段往哪个色相染」，
  // 色彩平衡定的是「这一段三根通道轴各偏多少」。先定色相再微调通道，改起来才有方向感；
  // 反过来先偏通道，色相已经被拧歪，分色调再按色相染等于在歪掉的底色上叠色。
  // 它也在查色表之前：表是调色师的最终决定，得看到已经平衡过的画面。
  if (colorbalance && !isColorBalanceIdentity(colorbalance)) px.push((d, w, h) => applyColorBalance(d, w, h, colorbalance));
  // 可选颜色排在色彩平衡之后、查色表之前：它按「红黄绿青蓝洋红/白中性黑」九个范围
  // 分别增减 CMYK 四色墨量，是印刷厂校色的那一步。要排在这些全局调色之后，
  // 否则前面一动白平衡，「红」这个范围里的像素就换了一批，刚调好的红又不红了；
  // 它也必须排在查色表、风格化之前，那些会把墨量关系彻底打散。
  if (selective && !isSelectiveIdentity(selective)) px.push((d, w, h) => applySelective(d, w, h, selective));
  // 交叉冲洗也按通道分段改，但它改的是「曲线的形状」而不是「每一段的偏移量」：
  // 红蓝两条曲线在中间调交叉，暗部偏青、亮部偏黄。排在色彩平衡之后 —— 平衡管的是
  // 三段各自的中性，交叉冲洗是在中性之上再故意掰歪；排在查色表之前 —— 表是最终决定。
  if (crossprocess && !isCrossProcessIdentity(crossprocess)) px.push((d, w, h) => applyCrossProcess(d, w, h, crossprocess).touched > 0);
  // 一级调色（三色轮）排在交叉冲洗之后：交叉冲洗掰的是三个通道曲线的相对形状，
  // 一级调色定的是「底有多黑、中间有多弯、顶有多亮」这三件事，属于镜头校正之后的第一道手调。
  // 它的三条表是逐通道的 lift→gamma→gain 复合，放在查色表之前 —— 表是最终决定。
  if (primarygrade && !isPrimaryGradeIdentity(primarygrade)) px.push((d, w, h) => applyPrimaryGrade(d, w, h, primarygrade).touched > 0);
  // 查色表排在所有"按规则算"的调色之后：表里存的是调色师对最终观感的决定，
  // 它看到的是已经校正、已经定调的画面。排在前面的话，后面的调色会把表的结果再改一遍，
  // 表就不准了。它又在局部对比与锐化之前 —— 那两步按亮度反差算，得拿到最终颜色再谈细节。
  if (lut && !isLutIdentity(lut)) px.push((d, w, h) => applyLut(d, w, h, lut));
  // 色调匹配跟在查色表后面：它改的是整张图的分布，不是某一个像素的色相。
  // 排在表之后，是因为表是调色师定下的观感，参考图的分布只该在此基础上再靠拢；
  // 排在色觉模拟之前、局部对比与锐化之前，后者按亮度反差算，得先有最终分布。
  if (colormatch && !isColorMatchIdentity(colormatch)) {
    const cm = colormatch;
    px.push((d, w, h) => matchColors(d, w, h, cm.ref, cm).touched);
  }
  // 色觉模拟紧跟查色表：它其实不是效果，是换成另一双眼睛看这张图 ——
  // 前面所有调色都是这个片子的最终样子，模拟必须作用在最终样子上。
  // 排在局部对比与锐化之前：那两步按亮度反差算，得先有「色盲眼里的亮度」再谈细节。
  if (colorblind && !isColorblindIdentity(colorblind)) px.push((d, w, h) => applyColorblind(d, w, h, colorblind).touched);
  if (clahe && clahe.strength) px.push((d, w, h) => applyClahe(d, w, h, clahe));
  // 油画排在锐化之前：Kuwahara 的活儿就是"把块内抹平、把边界留下"，
  // 它一刷就把细节抹掉了。锐化在后面才说得上话 —— 笔触的边刚被抹平，
  // 锐化正好把这条边重新描清；反过来先锐化再刷，锐化刚提上来的细节
  // 会被整块平均掉，滑杆推到头也看不出变化。
  // 它排在抖动/网点这些量化之前：刷完再量化，笔触层次才不会被压成色块。
  if (oilpaint && !isOilpaintIdentity(oilpaint)) px.push((d, w, h) => applyOilpaint(d, w, h, oilpaint).touched);
  // 水彩排在油画之后、素描之前：这一档都是「把照片画成一幅画」。油画是厚涂 ——
  // 块内抹平、边界留硬；水彩是薄涂 —— 颜色顺着水走，在色块分界处停下并积一圈深色。
  // 它在素描之前，因为素描会把颜色整个扔掉，水彩就没东西可洗了。
  if (watercolor && !isWatercolorIdentity(watercolor)) px.push((d, w, h) => applyWatercolor(d, w, h, watercolor).touched);
  // 水墨紧跟水彩：两者都是重画一遍的画风，但水墨只有墨与水，读的是明暗不是颜色，
  // 所以它放在所有调色之后、素描线稿之前。
  if (inkwash && !isInkWashIdentity(inkwash)) px.push((d, w, h) => applyInkWash(d, w, h, inkwash).touched);
  // 蜡笔跟水彩是同一条线上的「重画一遍」：水彩是颜色顺水走、边上积一圈深色，
  // 蜡笔是蜡只挂在纸的凸起上、大片纸孔露出来，而且颜色被收进盒子里那几支。
  // 它排在水墨与素描之后不行 —— 那两个会把颜色整个扔掉，蜡笔就没色可收；
  // 所以它紧跟水墨、在素描之前。它也在锐化与颗粒之前：蜡笔是「画」出来的，
  // 锐化会把纸孔的边勾硬，颗粒会盖掉纸齿本身的那层起伏。
  if (crayon && !isCrayonIdentity(crayon)) px.push((d, w, h) => applyCrayon(d, w, h, crayon).touched > 0);
  // 大理石纹排在蜡笔之后、其余风格之前：它跟蜡笔一样是「重画一遍」，但两件事不一样 ——
  // 蜡笔是把颜色收进几支色里、按纸齿留下纸孔，画面还是原来那个画面；大理石是把像素
  // 从别处挪过来，变成一层层流纹。所以它必须吃到蜡笔之后那张有层次的画面，自己再去搅。
  // 它也在锐化与颗粒之前：锐化会把石脉的边勾硬成描边，颗粒会盖掉档位之间的那道缝。
  if (marbling && !isMarblingIdentity(marbling)) px.push((d, w, h) => applyMarbling(d, w, h, marbling).touched > 0);
  // 编织是一层压一层：每个像素先看它落在横条上还是竖条上，横条压住竖条的地方
  // 竖条要整根往旁边让开，缝里露出底下的纸。所以它是「几何位移 + 遮挡」，跟液化的
  // 笔刷推挤不一样 —— 液化是局部推、编是整个画面重排成一张席子。
  // 它排在所有风格化之后（大理石纹 / 蜡笔 / 烫金 这些「重画一遍」的都在它前面）：
  // 编的是那张已经画好的画，先把画揉成纹路再编，纹路会被条子切断成一节一节的。
  // 它也在锐化与颗粒之前：锐化会把缝的边勾成描边，颗粒会落进缝里让缝看起来是毛的。
  if (weave && !isWeaveIdentity(weave)) px.push((d, w, h) => applyWeave(d, w, h, weave).touched > 0);
  // 素描排在油画之后、锐化之前：它读的是亮度，所以一切都该已经定调（调色/曲线/查色表都跑过了）；
  // 它又必须在锐化之前 —— 素描本身就是「只留高频、平坦区推白」，锐化在后面正好把铅笔线
  // 描得更实；反过来先锐化再画，锐化提上来的细节会被判断成线，纸上全是碎点。
  // 它也在抖动/网点这些量化之前：量化会把线条压成硬二值，灰线全丢。
  if (sketch && !isSketchIdentity(sketch)) px.push((d, w, h) => applySketch(d, w, h, sketch).touched);
  // 线稿排在素描之后：素描把明暗压成一张灰面，线稿只留梯度最大的那一圈，
  // 两者都是「画风」，但线稿读的是画面结构，所以要等调色与艺术化处理都定下来之后再看。
  if (lineart && !isLineArtIdentity(lineart)) px.push((d, w, h) => applyLineArt(d, w, h, lineart).marks > 0);
  // 渐变减光是插在镜头前面的实体灰片，所以它排在所有「算图」的效果之后、
  // 所有「模拟镜头与感光」的效果（光晕/移轴/径向/动感/颗粒/抖动/网点）之前 ——
  // 前者看的是取景器里的亮度，后者该看到穿过镜片之后的光。
  if (ndgrad && !isNdGradIdentity(ndgrad)) px.push((d, w, h) => applyNdGrad(d, w, h, ndgrad).touched);
  // 径向滤镜和渐变减光是同一类东西：都按「位置」而不是按像素自己的亮度改画面。
  // 排在渐变减光之后、模拟镜头之前 —— 这时白平衡、色阶、曲线已经定好整体调子，
  // 局部再补明暗才不会跟前面那些全局映射打架（先局部后全局的话，提亮会被色阶吃回去）。
  if (radialfilter && !isRadialFilterIdentity(radialfilter)) px.push((d, w, h) => applyRadialFilter(d, w, h, radialfilter).touched);
  // 明度蒙版是径向滤镜的孪生兄弟，一个按「画在哪」选，一个按「有多亮」选。
  // 它必须排在所有全局调色之后：曲线的输出亮度才是「这一块到底多亮」的最终答案，
  // 排在前面的话，曲线会把刚提亮的暗部又推回暗部，选区跟着漂走。
  // 它也在锐化与模拟镜头之前 —— 那些按亮度反差算，得先让选区里那块亮度定下来。
  if (lumamask && !isLumaMaskIdentity(lumamask)) px.push((d, w, h) => applyLumaMask(d, w, h, lumamask).touched);
  // 溢出恢复要看到「最终定稿的亮度」才准：色阶、曲线、明度蒙版都可能把一块区域推到
  // 255 上，也可能把它拉回来。它跟色调映射是两件事 —— 色调映射按光量压整幅的动态
  // 范围，撞顶的照样撞顶；这里不压亮度，只把「周围还活着的颜色」按比例涂回撞顶的
  // 那一片，让纯白变成暖白。所以它必须排在这些之后、锐化之前。
  if (highrec && !isHighRecIdentity(highrec)) px.push((d, w, h) => applyHighRec(d, w, h, highrec).touched);
  // 等高线地形图排在溢出恢复之后、锐化之前：它把亮度读成「海拔」，所以必须看到所有调色定完稿的亮度
  // —— 曲线一动，海拔就整体升降，等高线会全部挪位置；锐化会把线边拉毛，所以得在线画好之前收手。
  if (contour && !isContourIdentity(contour)) px.push((d, w, h) => applyContourMap(d, w, h, contour).touched);
  // 红蓝立体不是画面内容也不是印刷工艺，而是一种「怎么被看」的安排：前面所有调色、材质、
  // 印前处理都得先定稿，最后才按深度把红分量与青（绿蓝）分量左右推开。放最后还有一个
  // 原因 —— 一旦推开，后面的任何一步都会把那两只差几像素的画面当「两张不同的图」，
  // 锐化去对齐重影、降噪把重影当噪点抹掉，全都白做。
  if (anaglyph && !isAnaglyphIdentity(anaglyph)) px.push((d, w, h) => applyAnaglyph(d, w, h, anaglyph).touched);
  // 去紫边是镜头校正，排在模拟色差之前：它修的是这张照片已经有的彩边，
  // 而色差是往画面里「加」彩边 —— 先加再去，等于白加。它也在锐化之前：
  // 锐化会把这圈彩边一起提亮加宽，到最后就压不掉了。
  if (defringe && !isDefringeIdentity(defringe)) px.push((d, w, h) => applyDefringe(d, w, h, defringe).touched);
  // 色差是光在镜片里折射时三个波长分开落点，属于「还没到传感器」的光路问题，
  // 所以紧跟灰片之后、锐化之前 —— 锐化是对着已经拍下来的图做后期，
  // 它该看到带彩边的原始光斑，而不是在彩边上再加一圈硬边。
  if (aberration && !isAberrationIdentity(aberration)) px.push((d, w, h) => applyAberration(d, w, h, aberration).touched);
  // 水波纹是画面内容的位移（像隔着水面看），不是颜色的变化，所以排在所有调色之后。
  // 它在锐化之前：位移要双线性重采样，边缘会被插值糊软；锐化在后面正好把这层软补回来。
  // 反过来先锐化再挪，锐化提上来的硬边被插值一摊，白费。
  // 它也在光晕/移轴/径向/动感这些「镜头效果」之前 —— 那些该作用在已经扭过的画面上。
  if (ripple && !isRippleIdentity(ripple)) px.push((d, w, h) => applyRipple(d, w, h, ripple).touched);
// 径向变形跟水波纹是同一类：只挪坐标、不改颜色，都要双线性重采样，都排在锐化之前。
// 它在水波纹之后：水波是整幅的等距波纹，径向变形是「圆里那一下」，先铺满再点一下。
if (twirl && !isTwirlIdentity(twirl)) px.push((d, w, h) => applyTwirl(d, w, h, twirl).touched);
  if (sharpen && sharpen.amount) px.push((d, w, h) => unsharp(d, w, h, sharpen));
  // 光晕排在锐化之后：锐化先把细节反差定下来，光晕才有准确的"哪里算亮"可挑。
  // 反过来先发光再锐化，锐化会把光晕的软边描出一圈硬轮廓，像贴上去的。
  // 它又在移轴/径向之前：那两个是景深与运动模糊，光晕是镜头散光，散光先成，
  // 再让整块被景深糊掉，才是一次成像的顺序。
  if (glow && !isGlowIdentity(glow)) px.push((d, w, h) => applyGlow(d, w, h, glow).touched);
  // 星芒跟着光晕：两个都是“镜头里光不老实”的一部分。光晕是散，星芒是衍射；
  // 它必须在移轴、散景之前 —— 那两个是景深，先有成像才谈景深；
  // 芒被景深糊掉才对，反过来先糊再甩芒，芒会从一团模糊里生出锋利的线，像贴上去的。
  if (starburst && !isStarburstIdentity(starburst)) px.push((d, w, h) => applyStarburst(d, w, h, starburst).touched);
  // 丁达尔光束跟着星芒：三个都是「光在镜头与空气里不老实」的后果 —— 光晕是散、
  // 星芒是衍射、光束是空气里的散射。它必须在移轴/散景之前（那些是景深，得先有光才谈得上糊），
  // 也在颗粒与网点之前 —— 颗粒是胶片的事，光束是拍摄现场的事。
  if (godray && !isGodrayIdentity(godray)) px.push((d, w, h) => applyGodray(d, w, h, godray).touched);
  // 镜头光晕是镜片组内部多次反射的结果，跟着星芒、丁达尔排在同一段里，但必须在它们之后：
  // 星芒是滤镜玻璃上的衍射、光束是空气里的散射，都属于「光进来时发生的事」；
  // 光晕是这些光到了传感器前又在镜片间弹了几次，是最后一道。
  // 它也在移轴/散景之前 —— 那些是景深，鬼影得先落到画面上，才谈得上被糊掉。
  if (flare && !isFlareIdentity(flare)) px.push((d, w, h) => applyFlare(d, w, h, flare).touched);
  // 奥顿效果要和光晕放在一起：两者都是「提亮」，但奥顿是先把整幅糊一遍再叠回去，
  // 糊的那一步会把细节抹掉，所以必须排在锐化之后，否则锐化刚描清的边又被摊平；
  // 它又要在移轴、径向、动感这些「按位置取样」的步骤之前 —— 那些步骤会挪动像素，
  // 挪完再糊，光晕圈的形状就跟原始亮部对不上了。
  if (orton && !isOrtonIdentity(orton)) px.push((d, w, h) => applyOrton(d, w, h, orton).touched);
  // 移轴虚化排在锐化之后：它是镜头景深效果，锐化是修细节，先虚化再锐化等于把
  // 已经糊掉的边缘又描一遍，虚化区会出光晕。它也必须排在颗粒之前 —— 颗粒是
  // "胶片本身的噪点"，不该跟着景深一起糊。
  if (tilt && !isTiltIdentity(tilt)) px.push((d, w, h) => applyTilt(d, w, h, tilt));
  // 散景跟着移轴：两者都是「镜头成像时就已经糊掉」的部分，发生在按快门之前。
  // 它排在径向/动感之前 —— 那两个是快门期间的位移，得先有成像（哪怕已经散了），
  // 再谈这段时间里画面挪了多少。它也在颗粒之前：颗粒长在感光层上，不该被镜头再散一次。
  if (bokeh && !isBokehIdentity(bokeh)) px.push((d, w, h) => applyBokeh(d, w, h, bokeh).touched);
  // 做旧排在散景之后、所有印刷类效果之前：褪色与划痕是相纸这几十年里自己变的样子，
  // 得先有成像（哪怕已经散了）再谈时间对它的作用。它又必须在颗粒/纹理/网点之前 ——
  // 那些是「显影时多粗」和「印在什么纸上」，做旧是纸在被看之前就已经老化，顺序不能反。
  if (vintage && !isVintageIdentity(vintage)) px.push((d, w, h) => applyVintage(d, w, h, vintage).touched);
  // 径向模糊和移轴一样是镜头效果，排在颗粒之前：颗粒是"胶片本身的噪点"，
  // 跟着径向一起转起来就成了脏点绕圈。它自己跑在移轴之后 —— 两个都是模糊，
  // 先糊整块再叠第二层方向性模糊，比反过来更接近一次成像。
  if (radial && !isRadialIdentity(radial)) px.push((d, w, h) => applyRadial(d, w, h, radial));
  // 动感模糊和径向模糊是同族（快门期间画面动过），排在它之后：径向会先决定画面往哪散，
  // 同向平移再叠上去像「边冲边晃」。它也必须在颗粒之前 —— 颗粒是胶片本身的噪点，
  // 跟着一起拖成线就成了脏痕。
  if (motion && !isMotionIdentity(motion)) px.push((d, w, h) => applyMotion(d, w, h, motion).touched);
  // 颗粒排在锐化之后：锐化会放大原有的细节反差，颗粒是新加的东西，
  // 先加颗粒再锐化等于把颗粒也锐化一遍，会出硬点。它排在抖动之前 —— 量化必须最后。
  // 像素化排在颗粒之前：它一整块取平均，后面加的任何细高频都会被抹平，所以必须在
  // 锐化、光晕、颗粒这些「加细节」的步骤之后；而颗粒、纹理、抖动、网点、速度线是
  // 印在纸上的墨与线，不该被当成图片内容去平均，所以它排在颗粒前面。
  if (pixelate && !isPixelateIdentity(pixelate)) px.push((d, w, h) => applyPixelate(d, w, h, pixelate).touched);
  // 低多边形紧跟在像素化之后：两者都是「把一块区域折成一个色块」，区别只是形状 ——
  // 像素化给方格子，低多边形给抖过的三角形。它们都吃平均，所以都得在「加细节」的
  // 锐化、光晕、颗粒之前；漏光、颗粒、纹理、抖动、网点是长在乳剂上或印上去的，
  // 面已经被折平了，那些照旧铺在面上。
  if (lowpoly && !isLowpolyIdentity(lowpoly)) px.push((d, w, h) => applyLowpoly(d, w, h, lowpoly).touched);
  // 彩绘玻璃跟低多边形是同一类：换掉的不是颜色而是「面的形状」。低多边形切三角形、
  // 每片取平均色再沿边压一道暗线；彩绘玻璃切 Voronoi 片、每片取平均色、片与片之间
  // 留一条真有宽度的铅条（宽度来自「到次近格点距离减到最近格点距离」，两侧天然对称）。
  // 它必须排在所有调色之后：铅条是玻璃成品的一部分，白平衡、曲线、色阶不该再去染它。
  if (stainedglass && !isStainedGlassIdentity(stainedglass))
    px.push((d, w, h) => applyStainedGlass(d, w, h, stainedglass).touched);
  if (fracture && !isFractureIdentity(fracture)) px.push((d, w, h) => applyFracture(d, w, h, fracture).touched);
  if (separation && !isSeparationIdentity(separation)) px.push((d, w, h) => applySep(d, w, h, separation).touched);
  // 锈蚀跟在彩绘玻璃后面：彩绘玻璃拿走的是「面的形状」，锈蚀拿走的是「表面材质」，
  // 锈属于这块材料的表面，所以在面定下来之后才长上去。它也在锐化之前 ——
  // 锐化会把锈壳的颗粒边缘拉出一圈硬边，看着像塑料壳而不是锈。
  if (rust && !isRustIdentity(rust)) px.push((d, w, h) => applyRust(d, w, h, rust).touched);
  // 木纹和锈蚀同一格：两者都是「这块材料是什么表面」。锈是往上长出来的，木纹是这块料
  // 本来就有的 —— 先长锈再换木料等于把锈洗掉了，所以木纹紧贴锈蚀之后。它同样在锐化之前：
  // 锐化会把棕眼那道细沟描成硬边，看着像贴了一层木纹膜。
  if (woodgrain && !isWoodgrainIdentity(woodgrain)) px.push((d, w, h) => applyWoodgrain(d, w, h, woodgrain).touched);
  // 龟裂排在木纹之后：先有这块料，料老了才裂。反过来先裂再换料，等于把裂纹洗掉了。
  // 同样在锐化之前：锐化会把发丝缝描成硬边，看着像拿铅笔描的。
  if (crackle && !isCrackleIdentity(crackle)) px.push((d, w, h) => applyCrackle(d, w, h, crackle).touched);
  // 漏光是曝光时从机身缝里溜进来、直接照在乳剂上的光，拍下来那一刻就已经在画面里了，
  // 所以排在颗粒之前 —— 颗粒是这层乳剂自己的颗粒度，长在漏光之上；
  // 也排在纹理、抖动、网点之前，那些是印出来的时候才有的东西。
  if (lightleak && !isLightLeakIdentity(lightleak)) px.push((d, w, h) => applyLightLeak(d, w, h, lightleak).touched);
  if (grain && !isGrainIdentity(grain)) px.push((d, w, h) => applyGrain(d, w, h, grain));
  // 故障排在颗粒之后、纹理之前：它错位的是「录下来的那份信号」，颗粒长在信号里、
  // 纸纹是后来印上去的，所以它夹在中间。整行错位会把颗粒一起拖走 —— 磁带丢帧就是这样，
  // 丢的是整场，颗粒当然跟着跑。
  if (glitch && !isGlitchIdentity(glitch)) px.push((d, w, h) => applyGlitch(d, w, h, glitch).touched);
  // 像素排序按最终的明暗把每一行重新排一遍，所以必须排在调色、锐化、各路艺术处理之后；
  // 它又在木刻与纸纹之前 —— 排的是画面本来的明暗层次，刻成一版两色之后就没层次可排了。
  // 在本项目里它算「信号层」的破坏，跟故障艺术同类，所以紧贴故障之后。
  if (pixelsort && !isPixelSortIdentity(pixelsort)) px.push((d, w, h) => applyPixelSort(d, w, h, pixelsort).touched);
  // 木刻是「把这张画刻成一版印出来」，在故障之后、纹理之前：它前面的都是成像、感光、信号
  // 层面的事，刻版是拿到一张成片之后才动手的工序；它后面的纹理、抖动、网点、速度线、扫描线
  // 都是「印在什么纸上、怎么印、印完又怎么了」，得先有这一版墨，才谈得上这些。
  // 刮刻排在木刻之前：两者是同一格子的两面（黑底刮白 / 白纸留墨），
  // 但刮刻要吃掉整幅的灰阶，排在木刻之后木刻就只剩一片黑。
  // 拓片排在刮刻之前：两者都是「二值 + 纹理」的活儿，但拓片吃的是整幅的连续灰阶
  // （靠点密度把灰阶还回来），必须站在所有调色、曲线之后；再往前木刻/刮刻已经
  // 把灰阶压成两三档，这时候再算点密度就只剩一片死黑。它也必须在锐化之前 ——
  // 锐化会把这些点一个个描粗，拓片该有的纸齿颗粒全变成噪点。
  if (rubbing && !isRubbingIdentity(rubbing)) px.push((d, w, h) => applyRubbing(d, w, h, rubbing).touched);
  if (scraperboard && !isBrdId(scraperboard)) px.push((d, w, h) => applyBrd(d, w, h, scraperboard).touched);
  if (woodcut && !isWoodcutIdentity(woodcut)) px.push((d, w, h) => applyWoodcut(d, w, h, woodcut).touched);
  // 蓝晒不是「染成蓝的」而是一整道印相：铁盐涂层感光后生成普鲁士蓝，
  // 密度取决于晒了多久、反差取决于原底的密度差、纸的纤维和手涂的边也一起进去。
  // 它必须排在所有调色之后 —— 前面每一步都在决定「底片多厚」，这里只负责把厚度翻成颜色。
  if (cyanotype && !isCyanotypeIdentity(cyanotype)) px.push((d, w, h) => applyCyanotype(d, w, h, cyanotype).touched);
  // 烫金是一道印后工序：把成片压上一层金属箔，凸起处亮、凹陷处沉成青铜，
  // 再按光的方向打一道反光带。它排在蓝晒之后 —— 前面的每一步都在决定「这块地方多亮」，
  // 而金属色只由那个亮度查表得来；它又在纸纹与压印之前：纸先有、箔压上去才有光泽，
  // 反过来先压箔再铺纸纹，拉丝会被纸纹的纤维打碎成噪点。
  if (foil && !isFoilIdentity(foil)) px.push((d, w, h) => applyFoil(d, w, h, foil).touched > 0);
  // 纹理是承印物本身，排在胶片颗粒后面：颗粒是感光层里的银盐，纹理是纸。
  // 它又在抖动与网点之前 —— 那两步是"怎么印"，纸的凹凸得先定下来，网点才谈得上顺着纹理走。
  if (texture && !isTextureIdentity(texture)) px.push((d, w, h) => applyTexture(d, w, h, texture).touched);
  // 压印排在纸纹之后、抖动与网点之前：浮雕读的是最终的明暗，所以它必须在调色、锐化、
  // 各路艺术化处理之后；而它本身是「把这张纸压出凹凸」，纸的纤维先有、压下去才改变走向，
  // 所以纸纹在它前面。抖动与网点是「怎么把墨印上去」，压过的纸才会那样吃墨 —— 排在它后面。
  if (emboss && !isEmbossIdentity(emboss)) px.push((d, w, h) => applyEmboss(d, w, h, emboss).touched);
  // 揉纸排在压印之后：两者都是「把这张纸压出凹凸」，但压印是模具压出的浅浮雕、读的是
  // 画面自己的明暗，揉纸是整张纸被揉过再摊平、读的是一层跟画面无关的高度场 —— 先压后揉，
  // 模具那点浅浮雕才会留在褶皱之间；反过来揉痕会被压平，只剩一层灰。
  // 它又在天气与减色之前：雨雪是落在纸上的、抖动是墨怎么印，都得先有这张揉过的纸。
  if (crumple && !isCrumpleIdentity(crumple)) px.push((d, w, h) => applyCrumple(d, w, h, crumple).touched);
  // 天气排在胶片颗粒之后、抖动减色之前：雨雪雾是「落在画面上的东西」，
  // 它盖在已经调完色、加过颗粒的成片上；而抖动与减色决定最后能用多少种颜色，
  // 天气带来的那些亮斑得先有，才谈得上怎么减。
  if (weather && !isWeatherIdentity(weather)) px.push((d, w, h) => applyWeather(d, w, h, weather).touched);
  // 长阴影排在天气之后、减色之前：它是「从主体背后拖出去的一块影子」，属于画面内容，
  // 得等所有调色与材质都定下来才画；而减色/网点是「墨怎么印」，影子也是要被印下去的一部分。
  if (longshadow && !isLongShadowIdentity(longshadow)) px.push((d, w, h) => applyLongShadow(d, w, h, longshadow).touched);
  // 水渍是挡在镜头前的一层玻璃：画面内容全都到位了才轮到它，
  // 而抖动减色、网点、扫描线是「墨怎么印到纸上」，透过玻璃的像还要再被印一遍，排在它后面。
  if (wetglass && !isWetglassIdentity(wetglass)) {
    px.push((d, w, h) => applyWetglass(d, w, h, wetglass).touched);
  }
  // 无缝平铺排在最后一道「让画面变成贴图」的位置：它改的是四条边上的像素，
  // 前面所有效果都得先定下来 —— 否则调完色再平铺，边上那圈跟中间不是一个调子。
  // 减色与网点算「墨怎么印」，能拼得上了才谈得上怎么印，所以它在它们前面。
  if (tileable && !isTileableIdentity(tileable)) {
    px.push((d, w, h) => applyTileable(d, w, h, tileable).touched);
  }
  // 伪彩色排在抖动与网点之前：它是「换一种方式显示这张图」，不是画面内容也不是印刷工艺。
  // 前面的定调、材质、天气全都到位之后才换成颜色；而抖动减色、半调网点、扫描线是「墨怎么印」，
  // 伪彩那套台阶先被减成八级灰或被啃成网点，就看不出哪一档是死白了。
  if (falsecolor && !isFalsecolorIdentity(falsecolor)) px.push((d, w, h) => applyFalsecolor(d, w, h, falsecolor).touched);
  // 胶片光渗排在伪彩色之前：它取的是「真实的高光」，伪彩色把亮度换成颜色之后
  // 就没有高光可言了；同时它也要排在抖动网点之前 —— 那两步是印在纸上的墨。
  if (halation && !isHalationIdentity(halation)) px.push((d, w, h) => applyHalation(d, w, h, halation).touched);
  // 变形光晕在光渗之后：光渗是各向同性的红晕，拉丝是横向的蓝线，
  // 两者叠在一起才是「胶片 + 变形镜头」。顺序反了拉丝会被红晕盖住。
  // px 里的回调必须**原地**改 d，返回值只当「有没有动过」用（见下面的 for 循环）。
  // 第一版写成 applyAnamorphic(...).data 直接返回新数组 —— 数组本身是真值，
  // 所以 touched 变成 true、流程照走，但 d 一个字节都没改，画面上什么都不变。
  if (anamorphic && !isAnamorphicIdentity(anamorphic))
    px.push((d, w, h) => {
      const out = applyAnamorphic(d, w, h, anamorphic).data;
      d.set(out);
      return true;
    });

  // 梯形校正是几何变换，但输出尺寸跟输入一致（见 keystone.js 的 outputSize），
  // 所以能塞进 px 链原地写回。
  if (keystone && !isKeystoneIdentity(keystone))
    px.push((d, w, h) => {
      const out = applyKeystone(d, w, h, keystone);
      d.set(out);
      return true;
    });
  // 全景投影也保持输入尺寸（它只换投影方式，不换画幅），能塞进 px 链原地写回。
  // 它排在梯形校正之后：panini 把画面当成球面全景来重投影，
  // 前提是这张图已经被拉正过 —— 否则「球面」这个假设从一开始就是歪的。
  if (panini && !isPaniniIdentity(panini))
    px.push((d, w, h) => {
      const out = applyPanini(d, w, h, panini);
      d.set(out);
      return true;
    });
  if (dither) px.push((d, w, h) => applyDither(d, w, h, dither));
  // 半调网点排在抖动之后：抖动决定「这一格该几级灰」，网点决定「这级灰印成多大一团墨」。
  // 反过来的话网点已经把画面压成纯黑白，再抖动就没有中间层次可以分了。
  if (halftone && !isHalftoneIdentity(halftone)) px.push((d, w, h) => applyHalftone(d, w, h, halftone).touched);
  // 孔版印刷跟在网点之后，因为它是同一件事的另一档：网点决定「这级灰印成多大一团墨点」，
  // 孔版再决定「这团墨点落在哪种纸上、用的是哪两罐墨、第二块版被纸带偏了多少」。
  // 它必须在速度线之前 —— 速度线是画在这张印品上的笔触，画完了不该再被网点啃一遍。
  if (riso && !isRisoIdentity(riso)) px.push((d, w, h) => applyRiso(d, w, h, riso).touched);
  // 速度线是画在成片上的漫画线，排在最后：它不像镜头、不像胶片、也不像印刷，
  // 是印完之后用手画上去的。放在网点前面的话，网点会把线的边缘啃成锯齿麻点。
  if (speedline && !isSpeedlineIdentity(speedline)) px.push((d, w, h) => speedlines(d, w, h, speedline).touched);
  // 扫描线是「这台显示器怎么把画打出来」，跟画面内容无关，排在整条链的最末：
  // 它之前的所有效果（包括手画上去的速度线）都是画面的一部分，屏幕再把整幅一起分解成扫描行。
  if (scanline && !isScanlineIdentity(scanline)) px.push((d, w, h) => applyScanline(d, w, h, scanline).touched);
  // 印刷打样排在最后一步：它回答的不是「这张图长什么样」，而是「这份文件印出来长什么样」，
  // 所以必须看到所有效果走完之后的最终像素 —— 网点扩大、纸张吸墨、总墨量超限，
  // 这三样都是油墨落在纸上的事，任何一步在它后面的处理都不属于「印刷」这件事了。
  if (cmyk && !isCmykIdentity(cmyk)) px.push((d, w, h) => applyCmyk(d, w, h, cmyk).touched);
  // 局部放大排在印刷打样之后、卷角之前：它是「把印好的这张纸凑近看」——
  // 纸上印的是网点，凑近看到的就该是更大的网点，所以它必须在抖动、网点、打样后面；
  // 而卷角是印完之后把这张纸折起来，折痕连放大镜一起盖住，所以又排到它后面。
  if (loupe && !isLoupeIdentity(loupe)) px.push((d, w, h) => applyLoupe(d, w, h, loupe).touched > 0);
// 点彩排在孔版印刷之后、速度线之前：半调网点和点彩是同一件事的两种排法 ——
// 网点是规则的格子，点彩是蓝噪声撒的点；两者都在「上墨」这一段，排在速度线之前。
if (stipple && !isStippleIdentity(stipple)) px.push((d, w, h) => applyStipple(d, w, h, stipple).touched);
// 拼图排在剪纸之后：剪纸是把画剪成几层纸，拼图是把画切成一块块 —— 都是「切」，先分层再切块。
// 它也在卷角之前：卷起来的是整张纸，不是一盒散块。
if (jigsaw && !isJigsawIdentity(jigsaw)) px.push((d, w, h) => applyJigsaw(d, w, h, jigsaw).touched);
// 剪纸排在卷角之前、放大镜之后：它剪的是印好的成品 —— 前面每一步（网点、颗粒、打样、
// 放大镜里那圈更大的网点）都是这张纸上印着的东西，剪完就只剩几层平色的纸。
// 卷角是印完之后把这张纸折起来，折痕要连剪开的缝一起折，所以卷角必须排在它后面。
if (papercut && !isPapercutIdentity(papercut)) px.push((d, w, h) => applyPapercut(d, w, h, papercut).touched);
  // 卷角排在整条链的最末：前面所有效果都是「印在纸上的内容」，折角是印完之后把这张纸折起来 ——
  // 折出来的纸背与阴影不属于画面，它盖在画面之上，所以必须在最后。
  if (pagecurl && !isPageCurlIdentity(pagecurl)) px.push((d, w, h) => applyPageCurl(d, w, h, pagecurl).touched);
  // 火漆印章和卷角是同一类：它盖在画面之上，阴影落在相邻像素上，属于「印完之后」的动作。
  // 必须排在锐化和所有调色之后 —— 排在前头，蜡面会被锐化当成一层噪点提亮，
  // 也会被色阶、曲线重新染一遍，红蜡就不再是那块红蜡了。
  if (waxseal && !isWaxSealIdentity(waxseal)) px.push((d, w, h) => applyWaxSeal(d, w, h, waxseal).touched);
  // 刻线排在整条链的尾巴上、格子呢之前：它读的是最终的明暗，
  // 所以必须看到全部调色结果；而它自己也是把照片换成一张黑白版画，
  // 跟格子呢、迷彩那些「把画面重填成几块平色」是同一层的。
  if (engrave && !isEngraveIdentity(engrave)) px.push((d, w, h) => applyEngraveLines(d, w, h, engrave).touched);
  if (leather && !isLeatherIdentity(leather)) px.push((d, w, h) => applyLeather(d, w, h, leather).touched);
  if (frost && !isFrostIdentity(frost)) px.push((d, w, h) => applyFrost(d, w, h, frost).touched);
  if (drybrush && !isDryBrushIdentity(drybrush)) px.push((d, w, h) => applyDryBrush(d, w, h, drybrush).touched);
  if (duotonecurve && !isDuotoneCurveIdentity(duotonecurve)) px.push((d, w, h) => applyDuotoneCurve(d, w, h, duotonecurve).touched);
  if (brushedmetal && !isBrushedMetalIdentity(brushedmetal)) px.push((d, w, h) => applyBrushedMetal(d, w, h, brushedmetal).touched);
  if (indexed && !isIndexedIdentity(indexed)) px.push((d, w, h) => applyIndexedColor(d, w, h, indexed).touched);
  // 格子呢跟迷彩是一层的：都是把画面重新填成几块平色的布，
  // 所以也必须排在所有调色之后。两者先后不影响结果（后面那个会把前面的盖掉）。
  if (tartan && !isTartanIdentity(tartan)) px.push((d, w, h) => applyTartan(d, w, h, tartan).touched);
  // 迷彩排在所有调色之后、立体画之前：它把整幅画重新填成几块纯色，
  // 排在调色前面的话，后面的色阶、曲线会把这几块纯色又拉开，就不是迷彩了。
  if (camouflage && !isCamouflageIdentity(camouflage)) px.push((d, w, h) => applyCamouflage(d, w, h, camouflage).touched);
  // 立体画排在火漆之后、法线图之前：它把整幅画换成一片干涉花纹，
  // 排在它后面的任何像素效果都会把这层干涉打散，眼睛就合不上了。
  // 法线图和隐写交出去的是「数据」不是「画」，所以仍排在它后面。
  if (stereogram && !isStereogramIdentity(stereogram)) px.push((d, w, h) => applyStereogram(d, w, h, stereogram).touched);
  // 法线图排在整条链的最后：它交出去的不是「一张图」，而是给三维渲染器算光照用的三个分量 ——
  // 前面每一步都在决定这张画长什么样，法线图只关心最终的明暗起伏，所以必须看到全部结果。
  if (normalmap && !isNormalMapIdentity(normalmap)) px.push((d, w, h) => applyNormalMap(d, w, h, normalmap).touched);
  // 盲水印排在法线图之后、整条链的最末：它改的是「文件里能读出什么」，不是「画面长什么样」——
  // 只动最低位，任何一步排在它后面都不再碰这几位。反过来若排在前头，后面一次色阶映射就抹平了。
  if (stegano && !isSteganoIdentity(stegano)) px.push((d, w, h) => applyStegano(d, w, h, stegano).pixels > 0);
  if (!px.length) return false;

  const img = ctx.getImageData(0, 0, width, height);
  // 局部蒙版是唯一需要"两份像素"的效果：别的效果都是整幅换掉，
  // 蒙版要拿改完的和原样的按遮罩混，所以进链之前先留一份原样。
  const scoped = mask && !isMaskIdentity(mask);
  const plain = scoped ? new Uint8ClampedArray(img.data) : null;
  let touched = false;
  for (const op of px) touched = op(img.data, width, height) || touched;
  if (touched && scoped) blendMask(img.data, plain, rasterizeMask(mask, width, height));
  if (touched) ctx.putImageData(img, 0, 0);
  return touched;
}

/**
 * 在给定画布上渲染 state。
 * @param {CanvasImageSource} source
 * @param {object} state
 * @param {{regions?: object[]|null, watermark?: object|null, stamp?: object|null, denoise?: object|null, wb?: object|null, adjust?: object|null, replace?: object|null, hue?: object|null, channel?: object|null, mono?: object|null, curves?: object|null, gradient?: object|null, toning?: object|null, lut?: object|null, colormatch?: object|null, colorblind?: object|null, clahe?: object|null, sharpen?: object|null, tilt?: object|null, radial?: object|null, grain?: object|null, dither?: object|null, halftone?: object|null, mask?: object|null, annotate?: object[]|null, dehaze?: object|null, glow?: object|null, motion?: object|null, oilpaint?: object|null, sketch?: object|null, lineart?: object|null, ndgrad?: object|null, aberration?: object|null, ripple?: object|null, texture?: object|null, speedline?: object|null, colorbalance?: object|null, pixelate?: object|null, orton?: object|null, colorpop?: object|null, lightleak?: object|null, glitch?: object|null, scanline?: object|null, bokeh?: object|null, vintage?: object|null, woodcut?: object|null, watercolor?: object|null, inkwash?: object|null, starburst?: object|null, retouch?: object|null, godray?: object|null, emboss?: object|null, redeye?: object|null, flare?: object|null, levels?: object|null, shadowhl?: object|null, double?: object|null, liquify?: object|null, inpaint?: object|null, hsl?: object|null, lowpoly?: object|null, lighting?: object|null, cmyk?: object|null, docscan?: object|null, pixelsort?: object|null, shape?: object|null, polar?: object|null, pagecurl?: object|null, weather?: object|null, longshadow?: object|null, deband?: object|null, wetglass?: object|null, tonemap?: object|null, negative?: object|null, chromakey?: object|null, freqsep?: object|null, descratch?: object|null, deglare?: object|null, falsecolor?: object|null, halation?: object|null, defringe?: object|null, descreen?: object|null, deblock?: object|null, devignette?: object|null, dering?: object|null, deseal?: object|null, deconvolve?: object|null, destripe?: object|null, chromanoise?: object|null, normalmap?: object|null, radialfilter?: object|null, stegano?: object|null, typeset?: object|null, loupe?: object|null, clone?: object|null, crossprocess?: object|null, primarygrade?: object|null, lumamask?: object|null, highrec?: object|null, contour?: object|null, anaglyph?: object|null, cyanotype?: object|null, skyreplace?: object|null, lensdirt?: object|null, meshwarp?: object|null, crayon?: object|null, foil?: object|null, marbling?: object|null, weave?: object|null, scraperboard?: object|null, waxseal?: object|null, selective?: object|null, rubbing?: object|null, crumple?: object|null, riso?: object|null, stainedglass?: object|null, rust?: object|null, woodgrain?: object|null, crackle?: object|null, papercut?: object|null, twirl?: object|null, jigsaw?: object|null, stipple?: object|null, stereogram?: object|null, camouflage?: object|null, tartan?: object|null, engrave?: object|null, indexed?: object|null, leather?: object|null, frost?: object|null, brushedmetal?: object|null, drybrush?: object|null, duotonecurve?: object|null, fracture?: object|null, separation?: object|null}} opts
 * @returns {{canvas: any, width:number, height:number}}
 */
export function renderToCanvas(source, state, { regions = null, watermark = null, stamp = null, denoise = null, wb = null, adjust = null, replace = null, hue = null, channel = null, mono = null, curves = null, gradient = null, toning = null, lut = null, colormatch = null, colorblind = null, sharpen = null, clahe = null, tilt = null, radial = null, grain = null, dither = null, halftone = null, mask = null, annotate = null, dehaze = null, glow = null, motion = null, oilpaint = null, sketch = null, lineart = null, ndgrad = null, aberration = null, ripple = null, texture = null, speedline = null, colorbalance = null, pixelate = null, orton = null, colorpop = null, lightleak = null, glitch = null, scanline = null, bokeh = null, vintage = null, woodcut = null, watercolor = null, inkwash = null, starburst = null, retouch = null, godray = null, emboss = null, redeye = null, flare = null, levels = null, shadowhl = null, double = null, liquify = null, inpaint = null, hsl = null, lowpoly = null, lighting = null, cmyk = null, docscan = null, pixelsort = null, shape = null, polar = null, pagecurl = null, tileable = null, weather = null, longshadow = null, deband = null, wetglass = null, tonemap = null, negative = null, chromakey = null, colortoalpha = null, freqsep = null, descratch = null, deglare = null, falsecolor = null, halation = null, anamorphic = null, keystone = null, panini = null, defringe = null, descreen = null, fftnotch = null, deblock = null, devignette = null, dering = null, deseal = null, deconvolve = null, destripe = null, chromanoise = null, normalmap = null, radialfilter = null, stegano = null, typeset = null, loupe = null, clone = null, crossprocess = null, primarygrade = null, lumamask = null, highrec = null, contour = null, anaglyph = null, cyanotype = null, skyreplace = null, lensdirt = null, meshwarp = null, crayon = null, foil = null, marbling = null, weave = null, scraperboard = null, waxseal = null, selective = null, rubbing = null, crumple = null, riso = null, stainedglass = null, rust = null, woodgrain = null, crackle = null, papercut = null, twirl = null, jigsaw = null, stipple = null, stereogram = null, camouflage = null, tartan = null, engrave = null, indexed = null, leather = null, frost = null, brushedmetal = null, drybrush = null, duotonecurve = null, fracture = null, separation = null }, contextOptions) {
  const { width, height } = outputSize(state);
  const canvas = makeCanvas(width, height);
  const ctx = ctx2d(canvas, contextOptions);
  paint(ctx, source, state, { width, height });
  // regions 存的是输出画布坐标，与 state 无关，直接按当前尺寸铺
  if (regions?.length) applyRegions(ctx, regions, 1);
  // 双重曝光在打码之后、所有调整之前：两张照片是叠在同一张底片上的，一起冲洗。
  // 所以调色、曲线、色阶、局部对比都是对「已经叠好的那张」做一次，两张各自调再过一遍不行 ——
  // 那样第二张的灰会被自己的曲线拉一遍、叠上去再被合并后的曲线拉第二遍。
  // 它需要一次额外的取放：第二张要先按 cover 铺到同尺寸画布上，才能逐像素混。
  // 只有真的选了第二张才走这条路，没选就一点开销都没有。
  if (double?.src && !isDoubleIdentity(double)) {
    const top = coverCanvas(makeCanvas, ctx2d, double.src, width, height, double);
    if (top) {
      const base = ctx.getImageData(0, 0, width, height);
      doubleExposure(base.data, top.data, width, height, double);
      ctx.putImageData(base, 0, 0);
    }
  }
  // 像素操作排成一串，只取一次 ImageData、只放回一次。
  // 分开做等于每步往返一次显存（1600×1200 一次 get+put 约 7ms，四步就白扔 20ms）。
  // 调色放在打码之后、水印之前：打码块跟着一起调，水印不该被调色影响。
  // 降噪最前（先把灰去掉），曲线紧跟调色（任意映射能做固定公式做不到的局部斜率），
  // 局部对比再次（先拉暗部层次），锐化最后（先定调子再谈细节，否则放大噪声）。
  applyPixelEffects(ctx, width, height, { liquify, denoise, retouch, wb, adjust, replace, hue, channel, mono, curves, gradient, toning, lut, colormatch, colorblind, clahe, sharpen, tilt, radial, grain, dither, halftone, mask, dehaze, glow, starburst, godray, motion, oilpaint, sketch, lineart, ndgrad, aberration, ripple, texture, speedline, colorbalance, pixelate, orton, colorpop, lightleak, glitch, scanline, bokeh, vintage, woodcut, watercolor, inkwash, emboss, redeye, flare, levels, shadowhl, double, inpaint, hsl, lowpoly, lighting, cmyk, docscan, pixelsort, polar, pagecurl, weather, longshadow, deband, wetglass, tileable, tonemap, negative, chromakey, colortoalpha, freqsep, descratch, deglare, falsecolor, halation, anamorphic, keystone, panini, defringe, descreen, fftnotch, deblock, devignette, dering, deseal, deconvolve, destripe, chromanoise, normalmap, radialfilter, loupe, clone, crossprocess, primarygrade, lumamask, highrec, contour, anaglyph, cyanotype, skyreplace, lensdirt, meshwarp, crayon, foil, marbling, weave, scraperboard, waxseal, selective, rubbing, crumple, riso, stainedglass, rust, woodgrain, crackle, papercut, twirl, jigsaw, stipple, stereogram, camouflage, tartan, engrave, indexed, leather, frost, brushedmetal, drybrush, duotonecurve, fracture, separation });
  // 水印压在最上面（含打码区域，避免先盖水印再被糊掉）。图片水印在文字水印下面
  if (stamp?.src) drawStamp(ctx, stamp.src, width, height, stamp);
  if (watermark?.text) drawWatermark(ctx, watermark, width, height);
  // 标题卡跟在文字水印之后、标注之前：水印是「不抢戏的标记」，标题卡是「被读的那块字」，
  // 标注又要压在两者之上（箭头指向标题也没问题）。顺序是先标记、再字、最后指示。
  if (typeset && !isTypesetIdentity(typeset)) drawTypeset(ctx, typeset, width, height);
  // 标注压在最上面：它是"指着这处说这里"的说明，任何东西都不该盖住它
  if (annotate?.length) drawAnnotations(ctx, annotate, width, height);
  // 形状裁切压在最上面：水印、标注、贴纸都该被剪进轮廓里，剪掉的地方按底色补
  // （不填底色就留透明）。它是收尾的一步，不在滤镜链里 —— 轮廓之外的像素本来就
  // 不该存在，所以必须等所有绘制做完才清掉。
  if (shape) applyShape(ctx, width, height, shape);
  // 预览可随滤镜链渲染，但成品必须等蒙版、文字和轮廓全部合成以后再写入。
  if (stegano && !isSteganoIdentity(stegano)) {
    const img = ctx.getImageData(0, 0, width, height);
    const result = applyStegano(img.data, width, height, stegano);
    if (!result.ok) throw new Error(`盲水印需要 ${result.used} 字节，成品的不透明区域只能写入 ${result.capacity} 字节。请缩短文字或增加位平面。`);
    ctx.putImageData(img, 0, 0);
  }
  return { canvas, width, height };
}

/**
 * 导出。
 * @param {CanvasImageSource} source
 * @param {object} state
 * @param {{format:string, quality:number, targetBytes?:number|null, regions?:object[]|null, watermark?:object|null, stamp?:object|null, denoise?:object|null, wb?:object|null, adjust?:object|null, replace?:object|null, hue?:object|null, channel?:object|null, mono?:object|null, curves?:object|null, gradient?:object|null, toning?:object|null, lut?:object|null, colormatch?:object|null, colorblind?:object|null, sharpen?:object|null, clahe?:object|null, tilt?:object|null, radial?:object|null, grain?:object|null, dither?:object|null, halftone?:object|null, mask?:object|null, annotate?:object[]|null, dehaze?:object|null, glow?:object|null, motion?:object|null, oilpaint?:object|null, sketch?:object|null, lineart?:object|null, ndgrad?:object|null, aberration?:object|null, ripple?:object|null, texture?:object|null, speedline?:object|null, colorbalance?:object|null, pixelate?:object|null, orton?:object|null, colorpop?:object|null, lightleak?:object|null, glitch?:object|null, scanline?:object|null, bokeh?:object|null, vintage?:object|null, woodcut?:object|null, watercolor?:object|null, inkwash?:object|null, starburst?:object|null, retouch?:object|null, godray?:object|null, emboss?:object|null, redeye?:object|null, flare?:object|null, levels?:object|null, shadowhl?:object|null, double?:object|null, liquify?:object|null, inpaint?:object|null, hsl?:object|null, lowpoly?:object|null, lighting?:object|null, cmyk?:object|null, docscan?:object|null, pixelsort?:object|null, shape?:object|null, polar?:object|null, pagecurl?:object|null, weather?:object|null, longshadow?:object|null, deband?:object|null, wetglass?:object|null, tonemap?:object|null, negative?:object|null, chromakey?:object|null, colortoalpha?:object|null, freqsep?:object|null, descratch?:object|null, deglare?:object|null, falsecolor?:object|null, halation?:object|null, defringe?:object|null, descreen?:object|null, deblock?:object|null, devignette?:object|null, dering?:object|null, deseal?:object|null, deconvolve?:object|null, destripe?:object|null, chromanoise?:object|null, normalmap?:object|null, radialfilter?:object|null, stegano?:object|null, typeset?:object|null, loupe?:object|null, clone?:object|null, crossprocess?:object|null, primarygrade?:object|null, lumamask?:object|null, highrec?:object|null, contour?:object|null, anaglyph?:object|null, cyanotype?:object|null, skyreplace?:object|null, lensdirt?:object|null, meshwarp?:object|null, crayon?:object|null, foil?:object|null, marbling?:object|null, weave?:object|null, scraperboard?:object|null, waxseal?:object|null, selective?:object|null, rubbing?:object|null, crumple?:object|null, riso?:object|null, stainedglass?:object|null, rust?:object|null, woodgrain?:object|null, crackle?:object|null, papercut?:object|null, twirl?:object|null, jigsaw?:object|null, stipple?:object|null, stereogram?:object|null, camouflage?:object|null, tartan?:object|null}} opts
 */
export async function exportImage(source, state, opts) {
  const { format = "jpeg", quality = 0.85, targetBytes = null, regions = null, watermark = null, stamp = null, denoise = null, wb = null, adjust = null, replace = null, hue = null, channel = null, mono = null, curves = null, gradient = null, toning = null, lut = null, colormatch = null, colorblind = null, sharpen = null, clahe = null, tilt = null, radial = null, grain = null, dither = null, halftone = null, mask = null, annotate = null, dehaze = null, glow = null, motion = null, oilpaint = null, sketch = null, lineart = null, ndgrad = null, aberration = null, ripple = null, texture = null, speedline = null, colorbalance = null, pixelate = null, orton = null, colorpop = null, lightleak = null, glitch = null, scanline = null, bokeh = null, vintage = null, woodcut = null, watercolor = null, inkwash = null, starburst = null, retouch = null, godray = null, emboss = null, redeye = null, flare = null, levels = null, shadowhl = null, double = null, liquify = null, inpaint = null, hsl = null, lowpoly = null, lighting = null, cmyk = null, docscan = null, pixelsort = null, shape = null, polar = null, pagecurl = null, tileable = null, weather = null, longshadow = null, deband = null, wetglass = null, tonemap = null, negative = null, chromakey = null, colortoalpha = null, freqsep = null, descratch = null, deglare = null, falsecolor = null, halation = null, anamorphic = null, keystone = null, panini = null, defringe = null, descreen = null, fftnotch = null, deblock = null, devignette = null, dering = null, deseal = null, deconvolve = null, destripe = null, chromanoise = null, normalmap = null, radialfilter = null, stegano = null, typeset = null, loupe = null, clone = null, crossprocess = null, primarygrade = null, lumamask = null, highrec = null, contour = null, anaglyph = null, cyanotype = null, skyreplace = null, lensdirt = null, meshwarp = null, crayon = null, foil = null, marbling = null, weave = null, scraperboard = null, waxseal = null, selective = null, rubbing = null, crumple = null, riso = null, stainedglass = null, rust = null, woodgrain = null, crackle = null, papercut = null, twirl = null, jigsaw = null, stipple = null, stereogram = null, camouflage = null, tartan = null, engrave = null, indexed = null, leather = null, frost = null, brushedmetal = null, drybrush = null, duotonecurve = null, fracture = null, separation = null } = opts ?? {};

  if (!(await supportsFormat(format))) {
    throw new Error(`当前浏览器不支持导出 ${format.toUpperCase()}，请换一种格式`);
  }
  opts?.signal?.throwIfAborted();

  const { canvas } = renderToCanvas(source, state, { regions, watermark, stamp, liquify, denoise, retouch, wb, adjust, replace, hue, channel, mono, curves, gradient, toning, lut, colormatch, colorblind, sharpen, clahe, tilt, radial, grain, dither, halftone, mask, annotate, dehaze, glow, starburst, godray, motion, oilpaint, sketch, lineart, ndgrad, aberration, ripple, texture, speedline, colorbalance, pixelate, orton, colorpop, lightleak, glitch, scanline, bokeh, vintage, woodcut, watercolor, inkwash, emboss, redeye, flare, levels, shadowhl, double, inpaint, hsl, lowpoly, lighting, cmyk, docscan, pixelsort, shape, polar, pagecurl, weather, longshadow, deband, wetglass, tileable, tonemap, negative, chromakey, colortoalpha, freqsep, descratch, deglare, falsecolor, halation, anamorphic, keystone, panini, defringe, descreen, fftnotch, deblock, devignette, dering, deseal, deconvolve, destripe, chromanoise, normalmap, radialfilter, stegano, typeset, loupe, clone, crossprocess, primarygrade, lumamask, highrec, contour, anaglyph, cyanotype, skyreplace, lensdirt, meshwarp, crayon, foil, marbling, weave, scraperboard, waxseal, selective, rubbing, crumple, riso, stainedglass, rust, woodgrain, crackle, papercut, twirl, jigsaw, stipple, stereogram, camouflage, tartan, engrave, indexed, leather, frost, brushedmetal, drybrush, duotonecurve, fracture, separation });

  try {
    const { blob, reached } = await encodeOutput(canvas, { format, quality, targetBytes, signal: opts?.signal });
    return { blob, reached, width: canvas.width, height: canvas.height, ext: EXT[format] };
  } finally {
    // 仅释放本次 renderToCanvas 创建的输出画布，源图和工作台预览仍归调用方所有。
    canvas.width = canvas.height = 0;
  }
}
