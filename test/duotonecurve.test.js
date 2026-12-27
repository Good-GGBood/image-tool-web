import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT,
  PRESETS,
  duotoneCurve,
  formatHex,
  isIdentity,
  normalize,
  parseHex,
  presetOf,
  shapeLuminance,
} from "../src/core/duotonecurve.js";

// 均匀 sRGB 灰阶斜坡：x 从 0 走到 255。中间调落点直接看这张图。
function ramp(w, h) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const v = Math.round((255 * x) / (w - 1));
      d[i] = v;
      d[i + 1] = v;
      d[i + 2] = v;
      d[i + 3] = 255;
    }
  }
  return d;
}

// 彩色渐变，带两块纯色，测色相相关的东西。
function photo(w, h) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const u = x / w;
      const v = y / h;
      d[i] = Math.round(255 * u);
      d[i + 1] = Math.round(255 * v);
      d[i + 2] = Math.round(255 * (1 - u * v));
      d[i + 3] = 255;
    }
  }
  return d;
}

const signature = (data) => {
  let h = 2166136261;
  for (let i = 0; i < data.length; i += 5) {
    h ^= data[i];
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
};

test("默认不动：amount = 0 时一个字节都不改", () => {
  assert.equal(DEFAULT.amount, 0);
  assert.equal(isIdentity(DEFAULT), true);
  const d = photo(80, 60);
  const before = signature(d);
  const r = duotoneCurve(d, 80, 60, DEFAULT);
  assert.equal(signature(d), before, "默认参数下像素必须原样");
  assert.equal(r.touched, 0);
});

test("parseHex / formatHex 来回一致，非法值返回 null", () => {
  assert.deepEqual(parseHex("#1b1033"), [27, 16, 51]);
  assert.deepEqual(parseHex("1b1033"), [27, 16, 51]);
  assert.deepEqual(parseHex("#f80"), [255, 136, 0], "三位简写要展开");
  assert.equal(parseHex("#12345"), null, "五位数不合法");
  assert.equal(parseHex("not-a-color"), null);
  assert.equal(parseHex(null), null);
  assert.equal(formatHex([27, 16, 51]), "#1b1033");
  assert.equal(formatHex([300, -5, 128]), "#ff0080", "越界要夹住");
  // 往返
  for (const hex of ["#000000", "#ffffff", "#1b1033", "#f4c95d", "#ff9c4a"]) {
    assert.equal(formatHex(parseHex(hex)), hex, hex);
  }
});

test("normalize 夹住越界值，非法锚色退回预置色", () => {
  const n = normalize({ amount: 500, mid: 200, contrast: -999, keep: 400, shadow: "nope" });
  assert.equal(n.amount, 100);
  assert.equal(n.mid, 98, "mid 上限 98");
  assert.equal(n.contrast, -100);
  assert.equal(n.keep, 100);
  assert.equal(n.shadow, presetOf(n.preset).shadow, "非法锚色退回预置");
  assert.equal(normalize({ mid: -50 }).mid, 2, "mid 下限 2");
  assert.equal(normalize(null).amount, DEFAULT.amount);
  assert.equal(normalize({ amount: "x" }).amount, DEFAULT.amount, "非数字退回默认");
});

test("六组预置都完整，且铺开宽度各不相同", () => {
  assert.equal(PRESETS.length, 6);
  for (const [key, label, shadow, highlight, mid, contrast] of PRESETS) {
    assert.ok(key && label, "每组都要有 key 和中文名");
    assert.ok(parseHex(shadow), `${key} 的暗锚色要合法`);
    assert.ok(parseHex(highlight), `${key} 的亮锚色要合法`);
    assert.ok(mid >= 2 && mid <= 98);
    assert.ok(contrast >= -100 && contrast <= 100);
    assert.deepEqual(presetOf(key), { shadow, highlight, mid, contrast });
  }
  assert.equal(presetOf("不存在"), null);
  // 每组跑出来的 spread 应该有两样以上 —— 否则「六组预置」就是六个同款
  const spreads = PRESETS.map(([k]) => {
    const d = photo(160, 120);
    return duotoneCurve(d, 160, 120, { ...DEFAULT, amount: 100, ...presetOf(k), preset: k }).spread;
  });
  assert.ok(new Set(spreads.map((v) => v.toFixed(2))).size >= 3, `预置的铺开宽度太像：${spreads.map((v) => v.toFixed(2)).join(", ")}`);
});

test("亮度重分配的端点固定：纯黑走暗锚色，纯白走亮锚色", () => {
  // 这是 shapeLuminance 的硬契约：两条形状都过 (0,0) 和 (1,1)
  for (const mid of [0.05, 0.2, 0.5, 0.8, 0.95]) {
    for (const contrast of [-1, -0.5, 0, 0.5, 1]) {
      assert.ok(Math.abs(shapeLuminance(0, mid, contrast)) < 1e-9, `L(0) 必须是 0：mid=${mid} c=${contrast}`);
      assert.ok(Math.abs(shapeLuminance(1, mid, contrast) - 1) < 1e-9, `L(1) 必须是 1：mid=${mid} c=${contrast}`);
    }
  }
  // 单独验证：纯黑图 + 纯白图，输出必须是锚色的极值
  const black = new Uint8ClampedArray(20 * 20 * 4);
  for (let i = 0; i < 400; i++) black[i * 4 + 3] = 255;
  duotoneCurve(black, 20, 20, { ...DEFAULT, amount: 100 });
  const lo = parseHex(DEFAULT.shadow);
  assert.ok(Math.abs(black[0] - lo[0]) < 2 && Math.abs(black[1] - lo[1]) < 2, `纯黑该是暗锚色：${black[0]},${black[1]},${black[2]}`);

  const white = new Uint8ClampedArray(20 * 20 * 4).fill(255);
  duotoneCurve(white, 20, 20, { ...DEFAULT, amount: 100 });
  const hi = parseHex(DEFAULT.highlight);
  assert.ok(Math.abs(white[0] - hi[0]) < 2 && Math.abs(white[1] - hi[1]) < 2, `纯白该是亮锚色：${white[0]},${white[1]},${white[2]}`);
});

test("mid 小 = 中间调变暗，mid 大 = 中间调变亮（严格单调）", () => {
  const lums = [20, 35, 50, 65, 80].map((mid) => {
    const d = ramp(200, 40);
    return duotoneCurve(d, 200, 40, { ...DEFAULT, amount: 100, mid }).midLum;
  });
  for (let i = 1; i < lums.length; i += 1) {
    assert.ok(lums[i] > lums[i - 1], `mid 变大中间调该变亮：${lums[i - 1].toFixed(3)} → ${lums[i].toFixed(3)}`);
  }
  // 首尾要拉开
  assert.ok(lums[4] > lums[0] * 3, `mid 的两端该拉开差距：${lums[0].toFixed(3)} vs ${lums[4].toFixed(3)}`);
});

test("contrast 正 = 更硬（色阶铺更开），负 = 更平（铺更窄），严格单调", () => {
  const spreads = [-80, -40, 0, 40, 80].map((contrast) => {
    const d = ramp(200, 40);
    return duotoneCurve(d, 200, 40, { ...DEFAULT, amount: 100, contrast }).spread;
  });
  for (let i = 1; i < spreads.length; i += 1) {
    assert.ok(spreads[i] > spreads[i - 1], `对比变大色阶该铺更开：${spreads[i - 1].toFixed(3)} → ${spreads[i].toFixed(3)}`);
  }
  assert.ok(spreads[0] < spreads[4], "两端必须拉开");
});

test("压成双色：颜色数大幅减少，且都落在两个锚色之间的色带上", () => {
  const W = 160;
  const H = 120;
  const d = photo(W, H);
  const colors = new Set();
  for (let i = 0; i < W * H; i++) colors.add((d[i * 4] << 16) | (d[i * 4 + 1] << 8) | d[i * 4 + 2]);
  const before = colors.size;

  const d2 = photo(W, H);
  duotoneCurve(d2, W, H, { ...DEFAULT, amount: 100 });
  const after = new Set();
  for (let i = 0; i < W * H; i++) after.add((d2[i * 4] << 16) | (d2[i * 4 + 1] << 8) | d2[i * 4 + 2]);

  assert.ok(after.size < before, `双色调该减少颜色数：${before} → ${after.size}`);
  // 应该压到一条色带上 —— 色带上的点近似共线，色数远少于原来的三维分布
  assert.ok(after.size < before * 0.5, `该压成一条色带：${before} → ${after.size}`);
  // 每个通道都在两个锚色之间（含少量取整误差）
  const lo = parseHex(DEFAULT.shadow);
  const hi = parseHex(DEFAULT.highlight);
  for (let i = 0; i < W * H; i++) {
    for (let c = 0; c < 3; c++) {
      const v = d2[i * 4 + c];
      const a = Math.min(lo[c], hi[c]) - 3;
      const b = Math.max(lo[c], hi[c]) + 3;
      assert.ok(v >= a && v <= b, `通道 ${c} 的值 ${v} 跑到 [${a},${b}] 之外了`);
    }
  }
});

test("keep 越大越接近原图", () => {
  const base = photo(140, 110);
  const dist = (a, b) => {
    let s = 0;
    for (let i = 0; i < a.length; i += 4) {
      s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
    }
    return s;
  };
  const dists = [0, 50, 100].map((keep) => {
    const d = photo(140, 110);
    duotoneCurve(d, 140, 110, { ...DEFAULT, amount: 100, keep });
    return dist(d, base);
  });
  for (let i = 1; i < dists.length; i += 1) {
    assert.ok(dists[i] < dists[i - 1], `keep 变大该更接近原图：${dists[i - 1]} → ${dists[i]}`);
  }
  // keep=100 时不该跟原图差太多（只压了明暗）
  assert.ok(dists[2] < dists[0] * 0.5, "keep=100 该明显更接近原图");
});

test("invert 把明暗反过来", () => {
  const W = 160;
  const H = 120;
  const normal = ramp(W, H);
  const flipped = ramp(W, H);
  const rn = duotoneCurve(normal, W, H, { ...DEFAULT, amount: 100 });
  const rf = duotoneCurve(flipped, W, H, { ...DEFAULT, amount: 100, invert: 100 });
  assert.ok(rf.midLum > rn.midLum, `反转后中间调该往另一边走：${rn.midLum.toFixed(3)} vs ${rf.midLum.toFixed(3)}`);
  // 反转后，原来最暗的位置应该更亮
  const darkIdx = 0;
  const midIdx = ((H >> 1) * W + 0) * 4;
  assert.ok(flipped[midIdx] > normal[midIdx], "反转后左端该比原来亮");
  void darkIdx;
});

test("强度按比例跟原图混", () => {
  const base = photo(140, 110);
  const dist = (a, b) => {
    let s = 0;
    for (let i = 0; i < a.length; i += 4) s += Math.abs(a[i] - b[i]);
    return s;
  };
  const half = photo(140, 110);
  const full = photo(140, 110);
  duotoneCurve(half, 140, 110, { ...DEFAULT, amount: 50 });
  duotoneCurve(full, 140, 110, { ...DEFAULT, amount: 100 });
  assert.ok(dist(half, base) < dist(full, base), "强度一半该更接近原图");
});

test("透明像素原样保留", () => {
  const W = 60;
  const H = 50;
  const d = photo(W, H);
  for (let i = 0; i < W * H; i++) {
    if (i % 3 === 0) d[i * 4 + 3] = 0;
  }
  const before = new Uint8ClampedArray(d);
  duotoneCurve(d, W, H, { ...DEFAULT, amount: 100 });
  for (let i = 0; i < W * H; i++) {
    if (i % 3 === 0) {
      assert.equal(d[i * 4], before[i * 4], "alpha=0 的像素不该被碰");
      assert.equal(d[i * 4 + 3], 0);
    }
  }
});

test("确定：同一组参数跑两遍逐字节相同", () => {
  const run = () => {
    const d = photo(120, 90);
    duotoneCurve(d, 120, 90, { ...DEFAULT, amount: 100, mid: 42, contrast: 30 });
    return signature(d);
  };
  assert.equal(run(), run());
});

test("换锚色换出不同的图", () => {
  const sums = [
    ["#1b1033", "#f4c95d"],
    ["#0d1520", "#e8c97a"],
    ["#2a0b08", "#ff9c4a"],
  ].map(([shadow, highlight]) => {
    const d = photo(120, 90);
    duotoneCurve(d, 120, 90, { ...DEFAULT, amount: 100, shadow, highlight });
    let s = 0;
    for (let i = 0; i < d.length; i += 4) s += d[i] * 3 + d[i + 1] * 5 + d[i + 2] * 7;
    return s;
  });
  assert.equal(new Set(sums).size, 3, "三组锚色必须给出三张不同的图");
});

test("退化输入不炸", () => {
  assert.doesNotThrow(() => duotoneCurve(null, 10, 10, { ...DEFAULT, amount: 100 }));
  assert.doesNotThrow(() => duotoneCurve(new Uint8ClampedArray(4), 10, 10, { ...DEFAULT, amount: 100 }));
  const r = duotoneCurve(new Uint8ClampedArray(4), 10, 10, { ...DEFAULT, amount: 100 });
  assert.equal(r.touched, 0, "数组不够长时一个像素都不碰");
  assert.doesNotThrow(() => duotoneCurve(new Uint8ClampedArray(4), 1, 1, { ...DEFAULT, amount: 100 }));
});

test("性能：1200×900 在 3000ms 以内", () => {
  const W = 1200;
  const H = 900;
  const d = photo(W, H);
  const t0 = Date.now();
  duotoneCurve(d, W, H, { ...DEFAULT, amount: 100 });
  const ms = Date.now() - t0;
  assert.ok(ms < 3000, `双色调曲线 1200×900 花了 ${ms}ms，超过 3000ms`);
});
