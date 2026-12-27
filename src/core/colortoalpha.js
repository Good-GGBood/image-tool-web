/**
 * 颜色转透明：把「背景那个颜色」从每个像素里减掉，减掉多少当不透明度。
 *
 * 和「色键抠像」不是一件事。色键判的是**色度方向**（绿幕/蓝幕那个方向走了多远），
 * 中灰、白纸、浅灰墙这些**没有色度**的底色它做不了 —— 白底的 logo、拍在白纸上的印章、
 * 扫描件的纸色，全都落在色度原点附近，色键那套投影一上来就退化了。
 * 这个工具不看方向，只解方程：一个像素是「前景色 X 盖在底色 K 上」的结果
 *   pixel = alpha·X + (1−alpha)·K
 * 三个通道各解一次 alpha，取最大的那个（最偏离底色的那个通道），再把 K 减掉。
 *
 * 数学跟 GIMP 的「颜色转透明」一致（Filters → Color to Alpha），
 * 实现照搬 ImageScript（MIT，Mathis Mensing）的 `Image.colorToAlpha`：
 * 距离按「朝黑的方向除以 K、朝白的方向除以 255−K」归一化 —— 这样黑底和白底同一个尺度，
 * 也不会出现除以 0（K=0 时像素不可能比它更黑，K=255 时不可能更白，两个方向各自关死）。
 *
 * 三处不同于上游：
 *   1. 底色可以留空 = 自动取四角（中位数）。上游默认取左上角第一个像素，那个角上要是有个
 *       watermark 或者一块污点，整幅就按错的底色去解了。
 *   2. 多一个「强度」：反解按真正的 alpha 做（不跟着强度缩），只按强度缩输出的不透明度。
 *      跟着缩反解会在小 alpha 处炸成越界色 —— GIMP 没这个滑杆，也就没这个问题。
 *   3. 不透明阈值也露出来。GIMP 面板上有，上游接口上也有，但默认值给人的印象是「只有一个
 *      透明阈值」；两个都摆出来才能解释「为什么边缘那圈不够实」。
 *
 * 零 DOM：只吃 {data, width, height} 与参数。
 */

import { parseColor } from "./chromakey.js";

export const DEFAULT = {
  /** 0 = 不动。0..100 */
  amount: 0,
  /** 底色，"#rrggbb"；留空 = 自动取四角。 */
  color: "",
  /** 到这个距离以内一律当成纯底色，直接清成透明。0..99 */
  transparent: 0,
  /** 到这个距离以外一律当成纯前景，完全不透明。比 transparent 大，1..100 */
  opaque: 100,
};

const CORNER = 5;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/** 各通道取中位数：四角那几十个样本里，一两个杂点不该定下整幅的底色。 */
function median(values) {
  if (!values.length) return 0;
  const a = values.slice().sort((p, q) => p - q);
  const mid = a.length >> 1;
  return a.length % 2 ? a[mid] : Math.round((a[mid - 1] + a[mid]) / 2);
}

/**
 * 四角的底色：四个 `CORNER × CORNER` 的方块各取若干像素，三个通道分别取中位数。
 * 全透明的像素不参与（它们没有「颜色」可谈）。一个样本都没有就给白色。
 * @returns {[number,number,number]}
 */
export function cornerColor(data, width, height) {
  if (!(width > 0) || !(height > 0) || data.length < width * height * 4) return [255, 255, 255];
  const s = Math.min(CORNER, width, height);
  const xs = [0, width - s];
  const ys = [0, height - s];
  const rs = [];
  const gs = [];
  const bs = [];

  for (const y0 of ys) {
    for (const x0 of xs) {
      for (let y = y0; y < y0 + s; y++) {
        for (let x = x0; x < x0 + s; x++) {
          const i = (y * width + x) * 4;
          if (data[i + 3] === 0) continue;
          rs.push(data[i]);
          gs.push(data[i + 1]);
          bs.push(data[i + 2]);
        }
      }
    }
  }

  if (!rs.length) return [255, 255, 255];
  return [median(rs), median(gs), median(bs)];
}

/**
 * 归一化。两个阈值互相打架时（透明阈值 ≥ 不透明阈值）自动拉开一格 ——
 * 宁可少一层软边，也不能让下面除以 (opaque − transparent) 变成除零。
 */
export function normalize(opts) {
  const o = opts ?? {};
  const transparent = clamp(num(o.transparent, DEFAULT.transparent), 0, 99);
  const opaque = clamp(num(o.opaque, DEFAULT.opaque), transparent + 1, 100);
  return {
    amount: clamp(num(o.amount, DEFAULT.amount), 0, 100),
    color: typeof o.color === "string" ? o.color.trim() : "",
    transparent: transparent / 100,
    opaque: opaque / 100,
  };
}

/** 强度是 0 就等于没开。 */
export function isIdentity(opts) {
  return !(normalize(opts).amount > 0.5);
}

/** 实际用的底色：给了就按给的颜色，留空就取四角。 */
export function keyOf(opts, data, width, height) {
  const custom = parseColor(normalize(opts).color);
  if (custom) return custom;
  return cornerColor(data, width, height);
}

/**
 * 一个像素离底色有多远（0…1）。
 * 朝黑的一侧除以 K，朝白的一侧除以 255−K：黑底上「差 1 级」和黑底上「差 10 级」的相对远近
 * 跟白底上同一个道理，换底色不用重调阈值。
 *
 * 下面 `colorToAlpha` 的循环里内联了同一套算式（每像素调三次函数太亏）。
 * 这个导出是**参照实现**：测试拿它对拍，两边算出同一个数才算没写歪。
 */
export function difference(r, g, b, key) {
  let far = 0;
  for (let k = 0; k < 3; k++) {
    const v = k === 0 ? r : k === 1 ? g : b;
    const d = v - key[k];
    const reach = d > 0 ? 255 - key[k] : key[k];
    const rel = d === 0 ? 0 : Math.abs(d) / (reach > 0 ? reach : 1);
    if (rel > far) far = rel;
  }
  return far > 1 ? 1 : far;
}

/**
 * 做一次。
 * @returns {{touched:boolean, cleared:number, soft:number, key:number[], amount:number}}
 *   cleared —— 清成完全透明的像素数；soft —— 变成半透明的像素数。
 */
export function colorToAlpha(data, width, height, opts) {
  const o = normalize(opts);
  const key = keyOf(o, data, width, height);
  const empty = { touched: false, cleared: 0, soft: 0, key, amount: o.amount };
  if (isIdentity(o) || !(width > 0) || !(height > 0) || data.length < width * height * 4) return empty;

  const amount = o.amount / 100;
  const [kr, kg, kb] = key;
  const space = [255 - kr, 255 - kg, 255 - kb];
  let cleared = 0;
  let soft = 0;

  for (let i = 0; i < data.length; i += 4) {
    const a0 = data[i + 3];
    if (a0 === 0) continue; // 已经全透明的像素没有颜色可解

    // 逐通道算「往这个方向还剩下多少余量」，取最远的那个 —— 内联 difference，别每像素调三次函数。
    let far = 0;
    const dr = data[i] - kr;
    const dg = data[i + 1] - kg;
    const db = data[i + 2] - kb;
    const rr = dr > 0 ? space[0] : kr;
    const rg = dg > 0 ? space[1] : kg;
    const rb = db > 0 ? space[2] : kb;
    if (rr > 0) {
      const rel = (dr < 0 ? -dr : dr) / rr;
      if (rel > far) far = rel;
    }
    if (rg > 0) {
      const rel = (dg < 0 ? -dg : dg) / rg;
      if (rel > far) far = rel;
    }
    if (rb > 0) {
      const rel = (db < 0 ? -db : db) / rb;
      if (rel > far) far = rel;
    }
    if (far > 1) far = 1;

    let a = 0;
    if (far > o.transparent) {
      a = far >= o.opaque ? 1 : (far - o.transparent) / (o.opaque - o.transparent);
    }

    if (a <= 0) {
      data[i + 3] = 0;
      cleared++;
      continue;
    }

    // 反解底色：X = (pixel − K)/a + K。用真正的 a，不跟强度缩 ——
    // 缩了等于按错的 alpha 去解，小 alpha 处会解出越界色。
    // 不套 Math.round：Uint8ClampedArray 赋值本身就会取整并夹到 0..255，
    // 一次浮点除法省掉三次 Math.round，一百万像素差十几毫秒。
    if (a < 1) {
      const inv = 1 / a;
      data[i] = (data[i] - kr) * inv + kr;
      data[i + 1] = (data[i + 1] - kg) * inv + kg;
      data[i + 2] = (data[i + 2] - kb) * inv + kb;
      soft++;
    }

    // 强度只缩输出的不透明度：收一半就是背景只淡掉一半。
    data[i + 3] = a0 * a * amount;
  }

  return { touched: true, cleared, soft, key, amount: o.amount };
}

/** 状态栏一句话。 */
export function describe(opts) {
  const o = normalize(opts);
  if (isIdentity(o)) return "颜色转透明：强度 0，没动";
  const pct = (v) => `${Math.round(v * 100)}%`;
  const keyText = o.color || "自动";
  return `颜色转透明：底色 ${keyText} · 强度 ${Math.round(o.amount)}% · 门限 ${pct(o.transparent)}–${pct(o.opaque)}`;
}
