// 红蓝立体：把一张平面图拆成「左眼」「右眼」两份，一份只留红、一份只留青，水平错开一段
// 再叠回同一张图。戴上红青眼镜，两只眼睛各自只看到一份，脑内就合成立体。
// 零 DOM，纯像素运算。
//
// 三个必须守住的地方：
// ① 位移量必须由「深度」决定，不能整幅一个常数 —— 整幅平移只是彩色重影，跟立体无关。
//    这里用亮度当深度的替身：比焦点亮的地方当作近处、暗处当作远处，先糊一遍再去算，
//    否则照片噪点会让每像素各推一个方向，出来是一片抖动。
// ② 采样必须双线性，不能取整。位移量在空间里连续变化，取整会让每一级深度跳一像素，
//    在渐变背景上留下一条条错位的竖纹。
// ③ 采样要读落笔前的快照。边读边写会让左移的那一份又被右移的那一趟读到，重影会叠加两次。
//
// 位移出界的像素取最近的边界像素，不补黑：补黑会让画面四边出现一圈硬边，
// 戴上眼镜就是一圈贴住画框的亮线。

/** 三种分色方式。红青是最通用的印刷/屏幕配色，绿品红对绿弱的人更友好 */
export const MODES = [
  ["redcyan", "红青"],
  ["redblue", "红蓝"],
  ["greenmagenta", "绿品红"],
];

export const DEFAULT = {
  amount: 0,
  mode: "redcyan",
  depth: 55,
  focus: 50,
  blur: 12,
  flip: 0,
};

export const MIN_AMOUNT = 0;
export const MAX_AMOUNT = 40;
export const MIN_BLUR = 0;
export const MAX_BLUR = 100;

const MODE_KEYS = MODES.map(([k]) => k);

/** 最大位移占短边的比例：40 像素是全像素刻度，大图上要按短边放大一点才看得出来 */

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * 把外部传进来的参数收进合法范围。
 * amount 是「位移像素」，按 1000 短边的画面标定，小图上会等比缩小，所以是真的像素数。
 */
export function normalize(opts) {
  const src = opts ?? {};
  const mode = MODE_KEYS.includes(src.mode) ? src.mode : DEFAULT.mode;
  return {
    amount: Math.round(clamp(num(src.amount, DEFAULT.amount), MIN_AMOUNT, MAX_AMOUNT)),
    mode,
    depth: clamp(num(src.depth, DEFAULT.depth), 0, 100),
    focus: clamp(num(src.focus, DEFAULT.focus), 0, 100),
    blur: clamp(num(src.blur, DEFAULT.blur), MIN_BLUR, MAX_BLUR),
    flip: num(src.flip, 0) ? 1 : 0,
  };
}

/** amount 是 0 就什么都没改：位移为零，两份原样叠回去还是原图 */
export function isIdentity(opts) {
  return !(normalize(opts).amount > 0.5);
}

/** 模糊半径：按短边比例给，0 就是不糊（保留原始亮度起伏当深度） */
export function radiusOf(blur, width, height) {
  const short = Math.min(width, height);
  const r = Math.round((clamp(num(blur, DEFAULT.blur), MIN_BLUR, MAX_BLUR) / 100) * short * 0.02);
  return Math.max(0, Math.min(24, r));
}

/** 焦点所在的亮度：滑杆是百分比，这里换成 0..255 */
export function focusOf(focus) {
  return (clamp(num(focus, DEFAULT.focus), 0, 100) / 100) * 255;
}

// 模块级缓冲：大图反复调用不重新分配
let Y = new Float32Array(0);
let D = new Float32Array(0);
let TMP = new Float32Array(0);

function ensure(n) {
  if (Y.length === n) return;
  Y = new Float32Array(n);
  D = new Float32Array(n);
  TMP = new Float32Array(n);
}

function boxH(src, dst, w, h, r) {
  if (r < 1) {
    dst.set(src);
    return;
  }
  const span = r * 2 + 1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = 0;
    for (let k = -r; k <= r; k++) sum += src[row + clamp(k, 0, w - 1)];
    for (let x = 0; x < w; x++) {
      dst[row + x] = sum / span;
      const add = clamp(x + r + 1, 0, w - 1);
      const del = clamp(x - r, 0, w - 1);
      sum += src[row + add] - src[row + del];
    }
  }
}

function boxV(src, dst, w, h, r) {
  if (r < 1) {
    dst.set(src);
    return;
  }
  const span = r * 2 + 1;
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let k = -r; k <= r; k++) sum += src[clamp(k, 0, h - 1) * w + x];
    for (let y = 0; y < h; y++) {
      dst[y * w + x] = sum / span;
      const add = clamp(y + r + 1, 0, h - 1) * w + x;
      const del = clamp(y - r, 0, h - 1) * w + x;
      sum += src[add] - src[del];
    }
  }
}

/**
 * 红青立体。
 * data 是 RGBA（原地改写），返回实际动过的最大位移（像素）。
 */
export function anaglyph(data, width, height, opts) {
  const o = normalize(opts);
  const short = Math.min(width, height);
  if (!data || width < 3 || short < 3 || data.length < width * height * 4) {
    return { touched: 0, shift: 0 };
  }
  const maxShift = o.amount > 0 ? Math.max(1, Math.round((o.amount / 1000) * short)) : 0;
  if (maxShift < 1) return { touched: 0, shift: 0 };

  const n = width * height;
  ensure(n);

  // 快照：后面所有采样都读这份，边读边写会让重影叠两次
  const src = data.slice();

  // 亮度当深度替身
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    Y[i] = src[p + 3] === 0 ? 0 : 0.299 * src[p] + 0.587 * src[p + 1] + 0.114 * src[p + 2];
  }
  const r = radiusOf(o.blur, width, height);
  if (r > 0) {
    boxH(Y, TMP, width, height, r);
    boxV(TMP, D, width, height, r);
  } else {
    D.set(Y);
  }

  // 深度换成位移像素：以 focus 为零平面，往亮的一侧最多推满 amount
  const f = focusOf(o.focus);
  const k = (o.depth / 100) * maxShift * (o.flip ? -1 : 1);
  const scale = k / 128;
  for (let i = 0; i < n; i++) D[i] = clamp((D[i] - f) * scale, -maxShift, maxShift);

  const greenFromLeft = o.mode === "greenmagenta";
  const blueFromLeft = o.mode === "redblue";

  // 水平线性采样：x 方向夹边，越界取最近一列
  const sample = (base, x, c) => {
    const x0 = Math.floor(x);
    const t = x - x0;
    const a = clamp(x0, 0, width - 1);
    const b = clamp(x0 + 1, 0, width - 1);
    const v0 = src[base + a * 4 + c];
    const v1 = src[base + b * 4 + c];
    return v0 + (v1 - v0) * t;
  };

  let touched = 0;
  for (let y = 0; y < height; y++) {
    const base = y * width * 4;
    for (let x = 0; x < width; x++) {
      const p = base + x * 4;
      if (src[p + 3] === 0) continue;
      const d = D[y * width + x];
      const xl = x + d;
      const xr = x - d;

      let nr;
      let ng;
      let nb;
      if (o.mode === "greenmagenta") {
        // 绿片让左眼只看到绿、品红片让右眼只看到红加蓝：绿走左份，红蓝都走右份
        ng = sample(base, xl, 1);
        nr = sample(base, xr, 0);
        nb = sample(base, xr, 2);
      } else {
        nr = sample(base, xl, 0);
        ng = sample(base, greenFromLeft ? xl : xr, 1);
        nb = sample(base, blueFromLeft ? xl : xr, 2);
      }

      if (nr !== src[p] || ng !== src[p + 1] || nb !== src[p + 2]) {
        data[p] = nr;
        data[p + 1] = ng;
        data[p + 2] = nb;
        touched++;
      }
    }
  }

  return { touched, shift: maxShift };
}
