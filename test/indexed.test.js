// 索引色的判据：减色是「真的只剩 N 种」而不是「看起来差不多」。
//
// 每条都对着算法的具体环节：
//   - 调色板由图像自己决定（不是等距网格）—— 两色图必须精确还原成那两色
//   - 颜色数就是滑杆上的数 —— distinct 精确等于 N，多一色少一色都算错
//   - 减得越多误差越大 —— 2 → 256 一路单调降
//   - 希尔伯特抖动确实在抖 —— 同一张渐变图，抖动版的色块边界不该是直的
//   - 三种模式互不相同，且都落在调色板里
//   - amount 0 一个字节都不动；amount 100 时画面里只剩调色板里的颜色
// 搬自 image-q（MIT）的 Wu 矩量化、希尔伯特曲线与 Riemersma 抖动，改动见 src/core/indexed.js 文件头。

import test from "node:test";
import assert from "node:assert/strict";

import {
  COLOR_STEPS,
  DEFAULT,
  MAX_COLORS,
  MIN_COLORS,
  MODES,
  buildPalette,
  hilbertAt,
  hilbertSize,
  indexedColor,
  isIdentity,
  normalize,
  traversalOrder,
} from "../src/core/indexed.js";

const W = 96;
const H = 72;

/** 双通道渐变 + 一块纯色，够刁钻：既有连续过渡也有硬边 */
function grad(w = W, h = H) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      d[i] = Math.round((x / Math.max(1, w - 1)) * 255);
      d[i + 1] = Math.round((y / Math.max(1, h - 1)) * 255);
      d[i + 2] = 128;
      d[i + 3] = 255;
    }
  }
  return d;
}

/** 只有两种颜色的图 —— 调色板必须精确命中 */
function twoTone(w = W, h = H) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const left = x < w / 2;
      d[i] = left ? 240 : 12;
      d[i + 1] = left ? 30 : 200;
      d[i + 2] = left ? 90 : 40;
      d[i + 3] = 255;
    }
  }
  return d;
}

/** 画面里还剩几种颜色 */
function distinctOf(data) {
  const set = new Set();
  for (let i = 0; i < data.length; i += 4) set.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
  return set.size;
}

test("默认参数下不碰像素", () => {
  assert.equal(DEFAULT.amount, 0);
  assert.ok(isIdentity(DEFAULT));
  assert.ok(isIdentity({}));
  assert.ok(isIdentity(null));
  const src = grad();
  const before = new Uint8ClampedArray(src);
  const r = indexedColor(src, W, H, DEFAULT);
  assert.equal(r.touched, 0);
  for (let i = 0; i < src.length; i += 1) assert.equal(src[i], before[i], `第 ${i} 个字节被改了`);
  // 强度给了但颜色数没给，也要按默认走
  assert.ok(isIdentity({ amount: 0, colors: 7 }));
});

test("参数归一化把越界值夹回来", () => {
  assert.equal(normalize({ colors: 1 }).colors, MIN_COLORS);
  assert.equal(normalize({ colors: 9999 }).colors, MAX_COLORS);
  assert.equal(normalize({ colors: 7.6 }).colors, 8);
  assert.equal(normalize({ amount: -5 }).amount, 0);
  assert.equal(normalize({ amount: 500 }).amount, 100);
  assert.equal(normalize({ mode: "nope" }).mode, DEFAULT.mode);
  // 非数值要退回默认，不能变成 NaN
  assert.equal(normalize({ colors: "abc" }).colors, DEFAULT.colors);
  assert.equal(normalize({ amount: null }).amount, DEFAULT.amount);
});

test("两色图被精确还原成那两色", () => {
  const src = twoTone();
  const r = indexedColor(src, W, H, { amount: 100, colors: 2, mode: "nearest" });
  assert.equal(r.colors, 2);
  // 亮度：77·240+151·30+28·90 = 25,530；77·12+151·200+28·40 = 32,044
  // 所以 [12,200,40] 更亮，排在后面 —— 顺序是亮度序，不是文档序
  assert.deepEqual(r.palette, [
    [240, 30, 90],
    [12, 200, 40],
  ]);
  // 误差应该为 0：两种颜色都在调色板里，量化不会改动任何一个像素
  assert.equal(r.rmse, 0);
  assert.equal(r.distinct, 2);
});

test("颜色数就是滑杆上的数，一色不差", () => {
  for (const n of [2, 3, 4, 5, 8, 17, 64]) {
    const src = grad();
    const r = indexedColor(src, W, H, { amount: 100, colors: n, mode: "nearest" });
    assert.equal(r.colors, n, `${n} 色的调色板只出了 ${r.colors} 色`);
    assert.equal(r.distinct, n, `画面里剩了 ${r.distinct} 种颜色，应该是 ${n}`);
  }
});

test("调色板里的颜色确实来自图像，不是等距网格", () => {
  const src = grad();
  const pal = buildPalette(src, W, H, 8);
  assert.ok(pal.length > 0);
  // 蓝通道恒为 128：调色板里每一项的蓝都该在 128 附近，说明是图像自己的颜色
  for (const [, , b] of pal) assert.ok(Math.abs(b - 128) <= 4, `调色板里出现了蓝色 ${b}，图像里没有`);
  // 等距网格会是 0 / 36 / 73 …；这里红通道应该跟着渐变的分布走
  const reds = pal.map(([r]) => r);
  assert.ok(new Set(reds).size > 1, "红通道全一样，说明没跟着图像走");
});

test("颜色越少误差越大，一路单调", () => {
  let prev = Infinity;
  for (const n of [2, 4, 8, 16, 32, 64, 128, 256]) {
    const src = grad();
    const r = indexedColor(src, W, H, { amount: 100, colors: n, mode: "nearest" });
    assert.ok(r.rmse < prev + 1e-9, `${n} 色的 rmse ${r.rmse} 不小于上一档的 ${prev}`);
    prev = r.rmse;
  }
  // 256 色对这张图基本无损：红绿各 96/72 级，一共 6912 种，压到 256 色仍该 < 12
  assert.ok(prev < 12, `256 色的 rmse ${prev} 太大`);
});

test("强度只混一部分，颜色种数按比例放开", () => {
  const src = grad();
  const src0 = grad();
  const origDistinct = distinctOf(src0);
  const half = indexedColor(src0, W, H, { amount: 50, colors: 4, mode: "nearest" });
  // 混了原图，颜色种数一定多于 4（纯量化就只有 4 色）——
  // 但不能拿「少于原图」当判据：渐变本身 6912 色，四个量化色两两插值也只有几万种，
  // 恰好可能比原图还少，这条判据方向是错的。
  assert.ok(half.distinct > 4, `半强度只剩 ${half.distinct} 色，说明没混原图`);
  assert.ok(half.distinct <= origDistinct, `半强度冒出 ${half.distinct} 色，比原图 ${origDistinct} 还多`);
  assert.ok(half.rmse > 0, "半强度的误差应该大于 0");
  const full = indexedColor(grad(), W, H, { amount: 100, colors: 4, mode: "nearest" });
  assert.ok(half.rmse < full.rmse, "半强度的误差不该比满强度大");
});

test("三种模式结果互不相同，但都落在调色板里", () => {
  const sums = new Map();
  for (const [mode] of MODES) {
    const src = grad();
    const r = indexedColor(src, W, H, { amount: 100, colors: 8, mode });
    assert.equal(r.distinct, 8, `${mode} 剩下 ${r.distinct} 色`);
    const allowed = new Set(r.palette.map(([a, b, c]) => (a << 16) | (b << 8) | c));
    for (let i = 0; i < src.length; i += 4) {
      const key = (src[i] << 16) | (src[i + 1] << 8) | src[i + 2];
      assert.ok(allowed.has(key), `${mode} 输出了调色板外的颜色 ${key.toString(16)}`);
    }
    let sum = 0;
    for (let i = 0; i < src.length; i += 1) sum = (sum + src[i] * ((i % 31) + 1)) % 2147483647;
    sums.set(mode, sum);
  }
  assert.equal(new Set(sums.values()).size, MODES.length, "有两种模式画出来一模一样");
});

test("最近色不抖，抖动版会抖", () => {
  // 一次跳变很宽的渐变：不抖的话色块边界是竖直的直线，抖了才有交错
  const w = 128;
  const h = 64;
  const src = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const v = Math.round((x / (w - 1)) * 255);
      src[i] = v;
      src[i + 1] = v;
      src[i + 2] = v;
      src[i + 3] = 255;
    }
  }
  // 每行的「切换次数」：最近色模式每行都一样（一条竖直边界），抖动模式逐行不同
  const rowSwitches = (data) => {
    const out = [];
    for (let y = 0; y < h; y += 1) {
      let n = 0;
      for (let x = 1; x < w; x += 1) {
        if (data[(y * w + x) * 4] !== data[(y * w + x - 1) * 4]) n += 1;
      }
      out.push(n);
    }
    return out;
  };
  const flat = grad();
  void flat;
  const plain = new Uint8ClampedArray(src);
  indexedColor(plain, w, h, { amount: 100, colors: 2, mode: "nearest" });
  const shaken = new Uint8ClampedArray(src);
  indexedColor(shaken, w, h, { amount: 100, colors: 2, mode: "riemersma" });

  const a = rowSwitches(plain);
  const b = rowSwitches(shaken);
  assert.equal(new Set(a).size, 1, "最近色模式的每一行应该一模一样（一条直边）");
  assert.ok(b.reduce((s, v) => s + v, 0) > a.reduce((s, v) => s + v, 0), "抖动版没有多出任何交错");
  // 抖动版平均亮度还得对：二值化后应该接近一半一半
  let white = 0;
  for (let i = 0; i < shaken.length; i += 4) if (shaken[i] > 128) white += 1;
  const ratio = white / (w * h);
  assert.ok(ratio > 0.35 && ratio < 0.65, `抖动后黑白比例 ${ratio.toFixed(3)} 偏离太多`);
});

test("希尔伯特曲线走过每个像素恰好一次，相邻两格在画面上也相邻", () => {
  for (const [w, h] of [[8, 8], [16, 9], [31, 17], [64, 64], [7, 7], [1, 9]]) {
    const order = traversalOrder(w, h, "riemersma");
    assert.equal(order.length, w * h, `${w}×${h} 走了 ${order.length} 格`);
    assert.equal(new Set(order).size, w * h, `${w}×${h} 有重复格`);
    // 曲线上的相邻两格，在画面上必须是 8 邻接 —— 这正是「误差沿一条连续的路传」的前提
    let breaks = 0;
    for (let i = 1; i < order.length; i += 1) {
      const ax = order[i - 1] % w;
      const ay = Math.floor(order[i - 1] / w);
      const bx = order[i] % w;
      const by = Math.floor(order[i] / w);
      if (Math.max(Math.abs(ax - bx), Math.abs(ay - by)) > 1) breaks += 1;
    }
    // 右/下边缘的行尾会跳到下一段，允许少量断点，但绝不能是「每行都断」
    assert.ok(breaks <= Math.max(2, Math.floor(order.length / 64)), `${w}×${h} 断了 ${breaks} 处`);
  }
});

test("曲线次序与逐点 d2xy 完全一致", () => {
  // 递归剪枝版和逐点版是两条独立实现，次序必须逐元素相同 —— 否则抖动的传递路径就变了
  for (const [w, h] of [[1, 1], [2, 2], [3, 5], [8, 8], [16, 9], [13, 1]]) {
    const n = hilbertSize(w, h);
    const ref = [];
    for (let d = 0; d < n * n; d += 1) {
      const [x, y] = hilbertAt(n, d);
      if (x < w && y < h) ref.push(y * w + x);
    }
    const got = Array.from(traversalOrder(w, h, "riemersma"));
    assert.deepEqual(got, ref, `${w}×${h} 两条实现的次序不同`);
  }
});

test("希尔伯特边长是 ≥ max(w,h) 的 2 的幂", () => {
  assert.equal(hilbertSize(1, 1), 1);
  assert.equal(hilbertSize(2, 2), 2);
  assert.equal(hilbertSize(3, 5), 8);
  assert.equal(hilbertSize(528, 352), 1024);
  assert.equal(hilbertSize(1200, 900), 2048);
  for (const [w, h] of [[5, 300], [300, 5], [4096, 1]]) {
    const n = hilbertSize(w, h);
    assert.ok(n >= Math.max(w, h));
    assert.equal(n & (n - 1), 0, `${n} 不是 2 的幂`);
  }
});

test("蛇形次序逐行反向，不跳行", () => {
  const w = 5;
  const h = 3;
  const order = traversalOrder(w, h, "raster");
  assert.equal(order.length, w * h);
  // 第 0 行正序、第 1 行倒序、第 2 行正序
  assert.deepEqual(Array.from(order.slice(0, w)), [0, 1, 2, 3, 4]);
  assert.deepEqual(Array.from(order.slice(w, w * 2)), [9, 8, 7, 6, 5]);
  assert.deepEqual(Array.from(order.slice(w * 2)), [10, 11, 12, 13, 14]);
  // 相邻两格：行内差 1；跨行时上一行末格与下一行首格在画面上左右相邻，
  // 所以差值是 2·(w−1)+1 或 1（看反向）—— 用坐标算比猜常数可靠
  for (let i = 1; i < order.length; i += 1) {
    const ax = order[i - 1] % w;
    const ay = Math.floor(order[i - 1] / w);
    const bx = order[i] % w;
    const by = Math.floor(order[i] / w);
    assert.equal(Math.max(Math.abs(ax - bx), Math.abs(ay - by)), 1, `第 ${i} 格从 (${ax},${ay}) 跳到 (${bx},${by})`);
  }
});

test("全透明图不动、不报错", () => {
  const src = new Uint8ClampedArray(W * H * 4); // alpha 全 0
  const r = indexedColor(src, W, H, { amount: 100, colors: 8 });
  assert.equal(r.touched, 0);
  assert.equal(r.colors, 0);
  assert.deepEqual(r.palette, []);
  // 尺寸不合法也不能炸
  assert.equal(indexedColor(null, W, H, { amount: 100 }).touched, 0);
  assert.equal(indexedColor(src, 0, 0, { amount: 100 }).touched, 0);
  assert.equal(indexedColor(new Uint8ClampedArray(16), 100, 100, { amount: 100 }).touched, 0);
});

test("透明像素原样留着，不参与配色", () => {
  const src = grad();
  // 把左半边的 alpha 清零
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W / 2; x += 1) src[((y * W + x) << 2) + 3] = 0;
  }
  const keep = new Uint8ClampedArray(src);
  indexedColor(src, W, H, { amount: 100, colors: 8, mode: "nearest" });
  for (let p = 0; p < W * H; p += 1) {
    const i = p << 2;
    if (keep[i + 3] === 0) {
      for (let c = 0; c < 4; c += 1) assert.equal(src[i + c], keep[i + c], `透明像素 ${p} 被改了`);
    }
  }
});

test("档位表覆盖 2–256，且都在合法范围内", () => {
  assert.deepEqual(COLOR_STEPS, [2, 4, 8, 16, 32, 64, 128, 256]);
  for (const n of COLOR_STEPS) {
    assert.ok(n >= MIN_COLORS && n <= MAX_COLORS);
    assert.equal(n & (n - 1), 0, `${n} 不是 2 的幂`);
  }
  assert.equal(COLOR_STEPS[0], MIN_COLORS);
  assert.equal(COLOR_STEPS[COLOR_STEPS.length - 1], MAX_COLORS);
});

test("同样的输入两次跑出同样的结果", () => {
  const a = grad();
  const b = grad();
  const ra = indexedColor(a, W, H, { amount: 100, colors: 12, mode: "riemersma" });
  const rb = indexedColor(b, W, H, { amount: 100, colors: 12, mode: "riemersma" });
  assert.deepEqual(ra.palette, rb.palette);
  assert.equal(ra.rmse, rb.rmse);
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) assert.fail(`第 ${i} 个字节不一致，结果不可复现`);
  }
});

test("性能：1200×900 三模式都在预算内", () => {
  const w = 1200;
  const h = 900;
  const src = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    src[i * 4] = (i * 7) % 256;
    src[i * 4 + 1] = (i * 13) % 256;
    src[i * 4 + 2] = (i * 29) % 256;
    src[i * 4 + 3] = 255;
  }
  for (const [mode, budget] of [["nearest", 1200], ["raster", 1800], ["riemersma", 2400]]) {
    const buf = new Uint8ClampedArray(src);
    const t = Date.now();
    indexedColor(buf, w, h, { amount: 100, colors: 64, mode });
    const ms = Date.now() - t;
    assert.ok(ms < budget, `${mode} 用了 ${ms} ms，超出 ${budget} ms 预算`);
  }
});
