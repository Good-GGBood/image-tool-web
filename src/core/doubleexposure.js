// 双重曝光：把第二张画叠在第一张上，按混合模式与不透明度合成。
//
// 跟已有的不是一回事：
//   水印/图片水印是「盖一个标志」，只在角落或平铺，主体不动；
//   镜面倒影是「自己翻过来叠自己」，只做上下对称；
//   这里是把两张不同的照片按摄影上那套混合方式叠起来 —— 亮部互叠、正片叠底、
//   柔光、差值……是「叠片」不是「贴标」。
//
// 三条必须成立：
// 1. 第二张按「cover」铺满画面，不拉伸变形。双重曝光的第二张是另一张画，比例多半不同；
//    拉成第一张的宽高比会把树拍成电线杆。cover 裁掉的是边缘，不是画面中心。
// 2. 混合在 sRGB 直通值上做，不先转线性。摄影上的柔光/正片叠底公式本来就是按显示值定义的，
//    换成线性空间算出来的效果和相机里那一档对不上，用户会觉得"淡了"。
// 3. 结果不超出 [0,255]，也不动 alpha。混出来的值必然落在两个输入之间（差值模式除外），
//    所以夹一次就够；alpha 沿用底图的，第二张的透明处按 0 参与混合。

export const DEFAULT = {
  mode: "screen", // 混合模式
  opacity: 100, // 0–100
  scale: 100, // 第二张铺多大（100 = cover 铺满）
  offsetX: 0, // -50 到 50，按画宽百分比
  offsetY: 0, // -50 到 50，按画高百分比
  flipH: false,
};

export const MODES = [
  ["screen", "滤色"],
  ["multiply", "正片叠底"],
  ["overlay", "叠加"],
  ["softlight", "柔光"],
  ["difference", "差值"],
  ["lighten", "变亮"],
  ["darken", "变暗"],
  ["normal", "正常"],
];

const MODE_KEYS = MODES.map(([k]) => k);

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const num = (v, fallback) => {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

/** 参数归一化：模式退回 screen、不透明度 0–100、缩放 10–300、位移 ±50 */
export function normalize(opts = {}) {
  const o = opts ?? {};
  const mode = MODE_KEYS.includes(o.mode) ? o.mode : DEFAULT.mode;
  return {
    mode,
    opacity: clamp(num(o.opacity, DEFAULT.opacity), 0, 100),
    scale: clamp(num(o.scale, DEFAULT.scale), 10, 300),
    offsetX: clamp(num(o.offsetX, DEFAULT.offsetX), -50, 50),
    offsetY: clamp(num(o.offsetY, DEFAULT.offsetY), -50, 50),
    flipH: Boolean(o.flipH),
  };
}

/** 不透明度为 0 或没有第二张图时什么也不做 */
export function isIdentity(opts) {
  if (!opts) return true;
  return !(num(opts.opacity, DEFAULT.opacity) > 0.5);
}

/** key → 模式对象 {key,label}，未知 key 返回 null，与项目其它模块同一个约定 */
export function modeOf(key) {
  const hit = MODES.find(([k]) => k === key);
  return hit ? { key: hit[0], label: hit[1] } : null;
}

/**
 * 某个像素按模式混合。
 * a 是底图、b 是叠上去的（都是 0–1）。第三参数 mode 用归一化后的键。
 */
export function blendChannel(a, b, mode) {
  switch (mode) {
    case "multiply":
      return a * b;
    case "screen":
      return a + b - a * b;
    case "overlay":
      // 底图暗的地方按正片叠底、亮的地方按滤色 —— 反差被放大
      return a <= 0.5 ? 2 * a * b : 1 - 2 * (1 - a) * (1 - b);
    case "softlight":
      // W3C 的柔光：底图亮暗决定第二张被压还是被提，曲线比叠加缓得多
      return b <= 0.5 ? a - (1 - 2 * b) * a * (1 - a) : a + (2 * b - 1) * ((a <= 0.25 ? ((16 * a - 12) * a + 4) * a : Math.sqrt(a)) - a);
    case "difference":
      return Math.abs(a - b);
    case "lighten":
      return Math.max(a, b);
    case "darken":
      return Math.min(a, b);
    default:
      return b;
  }
}

/**
 * 第二张该怎么铺：cover + 缩放 + 位移 + 可选水平翻转。
 * 返回 {sx, sy, sw, sh, dx, dy, dw, dh}，dx/dy 是画布坐标。
 */
export function layout(spriteW, spriteH, width, height, opts) {
  const o = normalize(opts);
  if (spriteW < 1 || spriteH < 1 || width < 1 || height < 1) return null;
  const k = Math.max(width / spriteW, height / spriteH) * (o.scale / 100);
  const dw = spriteW * k;
  const dh = spriteH * k;
  const dx = (width - dw) / 2 + (o.offsetX / 100) * width;
  const dy = (height - dh) / 2 + (o.offsetY / 100) * height;
  return { sx: 0, sy: 0, sw: spriteW, sh: spriteH, dx, dy, dw, dh };
}

/**
 * 就地合成。
 * @param {Uint8ClampedArray} base 底图像素（RGBA），会被改
 * @param {Uint8ClampedArray} top 叠上去的像素（RGBA，已经是 width×height 大小）
 * @returns {{touched:boolean}}
 */
export function doubleExposure(base, top, width, height, opts = {}) {
  if (!base?.length || !top?.length || width < 1 || height < 1) return { touched: false };
  if (isIdentity(opts)) return { touched: false };
  const o = normalize(opts);
  const k = o.opacity / 100;
  const mode = o.mode;
  const n = width * height;

  for (let i = 0, p = 0; i < n; i++, p += 4) {
    if (base[p + 3] === 0) continue;
    // 第二张的 alpha 一起参与：透明处等于「这一块没叠」
    const cover = (top[p + 3] / 255) * k;
    if (cover <= 0) continue;
    const r = (base[p] + (blendChannel(base[p] / 255, top[p] / 255, mode) * 255 - base[p]) * cover) | 0;
    const g = (base[p + 1] + (blendChannel(base[p + 1] / 255, top[p + 1] / 255, mode) * 255 - base[p + 1]) * cover) | 0;
    const b = (base[p + 2] + (blendChannel(base[p + 2] / 255, top[p + 2] / 255, mode) * 255 - base[p + 2]) * cover) | 0;
    base[p] = clamp(r, 0, 255);
    base[p + 1] = clamp(g, 0, 255);
    base[p + 2] = clamp(b, 0, 255);
  }
  return { touched: true };
}

/**
 * 把第二张按 layout 画到一张与底图同尺寸的临时画布上（返回 ImageData 形状的 data）。
 * 抽出来是因为「算布局」和「真的采像素」是两件事，测试可以分开验。
 */
export function coverCanvas(makeCanvas, ctx2d, sprite, width, height, opts) {
  const box = layout(sprite.width, sprite.height, width, height, opts);
  if (!box) return null;
  const canvas = makeCanvas(width, height);
  const ctx = ctx2d(canvas);
  const o = normalize(opts);
  ctx.save();
  ctx.translate(box.dx + box.dw / 2, box.dy + box.dh / 2);
  if (o.flipH) ctx.scale(-1, 1);
  ctx.drawImage(sprite, box.sx, box.sy, box.sw, box.sh, -box.dw / 2, -box.dh / 2, box.dw, box.dh);
  ctx.restore();
  return ctx.getImageData(0, 0, width, height);
}
