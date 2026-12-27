/**
 * 卷角：把画面的一角折起来，露出纸背，并在折线两侧压出阴影。
 *
 * 这是唯一一个「按几何算、但要往回取源像素」的效果：折过去的那块其实是原图另一块的镜像，
 * 所以对折角里的每个输出像素，先把它沿折线翻回源位置再取样 —— 正着折过去会留一堆空洞。
 *
 * 折角只有在四个角上才有语义，所以参数是「哪一角」而不是坐标。四角共用一套公式：先把坐标
 * 翻到「折角在右上」这套规范坐标里算，最后再翻回去取样。这样不会出现某个角方向反了这种错。
 */

export const CORNERS = [["tr", "右上"], ["tl", "左上"], ["br", "右下"], ["bl", "左下"]];

// size 默认 0：什么都不填的时候这张图不该被折。折角是个「我要折一下」的动作，
// 不是每张图都自带的效果 —— 默认给 18 会让每个导出的文件右上角都缺一块。
export const DEFAULT = { size: 0, lift: 45, shade: 45, back: "#f7f4ec", corner: "tr" };

export const MIN_SIZE = 2;
export const MAX_SIZE = 60;

/** 折线两侧那条「纸厚」暗线的宽度，按折角边长比例算。 */
const SLIVER_RATIO = 0.012;

/** 折片抬起后投在画面上的阴影带宽度，按折角边长比例算。 */
const SHADOW_RATIO = 0.16;

const SIN45 = Math.SQRT1_2;

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const x = Number(v);
  return Number.isFinite(x) ? x : fallback;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function hexToRgb(hex) {
  const s = typeof hex === "string" ? hex.trim().replace(/^#/, "") : "";
  if (!/^[0-9a-f]{3}$/i.test(s) && !/^[0-9a-f]{6}$/i.test(s)) return [247, 244, 236];
  const full = s.length === 3 ? s.replace(/./g, "$&$&") : s;
  return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)];
}

export function normalize(opts) {
  const o = opts ?? {};
  return {
    size: clamp(num(o.size, DEFAULT.size), 0, MAX_SIZE),
    lift: clamp(num(o.lift, DEFAULT.lift), 0, 100),
    shade: clamp(num(o.shade, DEFAULT.shade), 0, 100),
    back: typeof o.back === "string" && o.back.trim() ? o.back.trim() : DEFAULT.back,
    corner: CORNERS.some(([key]) => key === o.corner) ? o.corner : DEFAULT.corner,
  };
}

export function isIdentity(opts) {
  const o = opts ?? {};
  return !(num(o.size, DEFAULT.size) >= MIN_SIZE);
}

/** 折角的几何量（单位像素）。预览与导出尺寸不同，所以每次都得按当前尺寸重算。 */
export function foldOf(width, height, opts) {
  const o = normalize(opts);
  const short = Math.min(width, height);
  const L = clamp((o.size / 100) * short, MIN_SIZE, short * 0.9);
  const apex = L * SIN45; // 折线到「被折过去的那个角」的垂直距离，也就是翻回去最多能走多远
  const cover = apex * (1 - 0.75 * (o.lift / 100)); // 折片还有多长盖在外面：抬起越多盖得越少
  return { corner: o.corner, L, apex, cover, short };
}

function sampleAt(src, w, h, x, y, out) {
  const cx = clamp(x, 0, w - 1);
  const cy = clamp(y, 0, h - 1);
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(w - 1, x0 + 1);
  const y1 = Math.min(h - 1, y0 + 1);
  const fx = cx - x0;
  const fy = cy - y0;
  const i00 = (y0 * w + x0) * 4;
  const i10 = (y0 * w + x1) * 4;
  const i01 = (y1 * w + x0) * 4;
  const i11 = (y1 * w + x1) * 4;
  for (let c = 0; c < 4; c += 1) {
    const top = src[i00 + c] * (1 - fx) + src[i10 + c] * fx;
    const bottom = src[i01 + c] * (1 - fx) + src[i11 + c] * fx;
    out[c] = top * (1 - fy) + bottom * fy;
  }
}

export function pageCurl(data, width, height, opts) {
  const w = Math.floor(width);
  const h = Math.floor(height);
  if (!(w >= 2) || !(h >= 2) || data.length < w * h * 4) return { touched: false, fold: null };
  if (isIdentity(opts)) return { touched: false, fold: null };
  const o = normalize(opts);
  const fold = foldOf(w, h, o);
  const { L, apex, cover } = fold;
  if (!(apex > 0.5)) return { touched: false, fold: null };

  const src = new Uint8ClampedArray(data);
  const back = hexToRgb(o.back);
  const sh = o.shade / 100;
  const sliver = Math.max(1, L * SLIVER_RATIO);
  const shadowW = Math.max(1, L * SHADOW_RATIO);
  const left = o.corner === "tl" || o.corner === "bl";
  const down = o.corner === "br" || o.corner === "bl";
  const px = new Float64Array(4);

  // 规范坐标：折角在右上，折线从 (w-L, 0) 到 (w-1, L)，法向 n = (-SIN45, +SIN45) 指进画面内部。
  const xStart = Math.max(0, Math.floor(w - L) - 1);
  const yEnd = Math.min(h - 1, Math.ceil(L) + 1);
  let touched = false;

  for (let y = 0; y <= yEnd; y += 1) {
    const ay = down ? h - 1 - y : y;
    for (let x = xStart; x < w; x += 1) {
      const d = ((y - 0) - (x - (w - L))) * SIN45; // 带符号距离：>0 在折线内侧
      const i = (ay * w + (left ? w - 1 - x : x)) * 4;
      const rigid = y <= L && x >= w - L;

      if (rigid && d <= 0) {
        // 让出来的那块只剩纸背；离折线越近越暗，因为折起的那片正压在上面。
        const mul = 1 - 0.2 * sh * (1 - clamp(-d / apex, 0, 1));
        data[i] = back[0] * mul;
        data[i + 1] = back[1] * mul;
        data[i + 2] = back[2] * mul;
        data[i + 3] = 255;
        touched = true;
        continue;
      }
      if (!rigid || d <= 0 || d > cover + shadowW) continue;

      if (d <= cover && d <= sliver) {
        // 纸的侧边：一条窄到几乎一像素的暗线。没有它，折角看起来像贴上去的贴纸。
        const mul = 0.72 + 0.28 * (1 - 0.25 * sh) * (d / sliver);
        data[i] = back[0] * mul;
        data[i + 1] = back[1] * mul;
        data[i + 2] = back[2] * mul;
        data[i + 3] = 255;
        touched = true;
        continue;
      }

      if (d <= cover) {
        // 折片：沿折线翻回去取源像素；越远离折线越立起来、越背光。
        const rx = x + 2 * d * SIN45;
        const ry = y - 2 * d * SIN45;
        sampleAt(src, w, h, left ? w - 1 - rx : rx, down ? h - 1 - ry : ry, px);
        const mul = 1 - 0.3 * sh * clamp(d / apex, 0, 1);
        data[i] = px[0] * mul;
        data[i + 1] = px[1] * mul;
        data[i + 2] = px[2] * mul;
        data[i + 3] = px[3];
        touched = true;
        continue;
      }

      // 折片抬起来露出底下的原画面：只在折片边缘外压一层阴影。
      const mul = 1 - 0.25 * sh * (1 - (d - cover) / shadowW);
      data[i] = data[i] * mul;
      data[i + 1] = data[i + 1] * mul;
      data[i + 2] = data[i + 2] * mul;
      touched = true;
    }
  }

  return { touched, fold };
}
