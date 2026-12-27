import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT,
  MAX_AMOUNT,
  MIN_SIZE,
  MAX_SIZE,
  MIN_SPREAD,
  MAX_SPREAD,
  GRID_SHORT,
  PRESETS,
  normalize,
  isIdentity,
  presetOf,
  dirtGrid,
  upsample,
  highlightRange,
  lensDirt,
} from "../src/core/lensdirt.js";

function image(w, h, fn) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const [r, g, b] = fn(x, y);
      const j = (y * w + x) * 4;
      d[j] = r;
      d[j + 1] = g;
      d[j + 2] = b;
      d[j + 3] = 255;
    }
  }
  return d;
}

const lumaAt = (d, w, x, y) => {
  const j = (y * w + x) * 4;
  return 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2];
};

function meanLuma(d, w, h, x0, y0, x1, y1) {
  let s = 0;
  let n = 0;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      s += lumaAt(d, w, x, y);
      n += 1;
    }
  }
  return s / n;
}

/** 上半极亮、下半极暗 —— 光雾往暗处渗多少，看下半靠近分界的那一带。 */
function split(w = 160, h = 120) {
  return image(w, h, (_x, y) => (y < h * 0.45 ? [250, 248, 244] : [26, 26, 30]));
}

test("常量自洽", () => {
  assert.ok(MAX_AMOUNT > 0);
  assert.ok(MIN_SIZE < MAX_SIZE);
  assert.ok(MIN_SPREAD < MAX_SPREAD);
  assert.ok(GRID_SHORT >= 64);
  assert.equal(DEFAULT.amount, 0, "默认必须是不脏，否则每张图都自带油膜");
});

test("normalize 夹值", () => {
  const o = normalize({ amount: 999, density: -5, size: 1, spread: 999, glow: -3, seed: -8 });
  assert.equal(o.amount, MAX_AMOUNT);
  assert.equal(o.density, 0);
  assert.equal(o.size, MIN_SIZE);
  assert.equal(o.spread, MAX_SPREAD);
  assert.equal(o.glow, 0);
  assert.equal(o.seed, 8);
});

test("normalize 空值回落", () => {
  const o = normalize({ amount: null, density: undefined, size: "", spread: "abc" });
  assert.equal(o.amount, DEFAULT.amount);
  assert.equal(o.density, DEFAULT.density);
  assert.equal(o.size, DEFAULT.size);
  assert.equal(o.spread, DEFAULT.spread);
});

test("normalize 不传参不崩", () => {
  assert.deepEqual(normalize(), normalize(DEFAULT));
  assert.deepEqual(normalize(null), normalize(DEFAULT));
});

test("isIdentity 只看强度", () => {
  assert.equal(isIdentity(), true);
  assert.equal(isIdentity({ amount: 0, density: 100 }), true);
  assert.equal(isIdentity({ amount: 30 }), false);
  assert.equal(isIdentity({ amount: null }), true);
});

test("预设互相自洽", () => {
  const keys = new Set();
  for (const p of PRESETS) {
    assert.ok(!keys.has(p.key), `预设 key 重复：${p.key}`);
    keys.add(p.key);
    assert.deepEqual(normalize(p), normalize({ ...DEFAULT, ...p }));
  }
});

test("presetOf 取预设、取不到给默认", () => {
  assert.equal(presetOf("none").amount, 0);
  assert.ok(presetOf("dirty").amount > 60);
  assert.deepEqual(presetOf("no-such-key"), DEFAULT);
});

test("强度 0 一个字节都不动", () => {
  const d = split();
  const before = d.slice();
  const stat = lensDirt(d, 160, 120, { amount: 0 });
  assert.deepEqual(d, before);
  assert.equal(stat.touched, 0);
  assert.equal(stat.coverage, 0);
});

test("强度越大，亮部被推得越亮", () => {
  const base = split();
  const picks = [20, 50, 90].map((amount) => {
    const d = base.slice();
    lensDirt(d, 160, 120, { amount, density: 50, size: 50, spread: 45, glow: 50 });
    return meanLuma(d, 160, 120, 0, 0, 160, 54);
  });
  assert.ok(picks[0] > meanLuma(base, 160, 120, 0, 0, 160, 54));
  assert.ok(picks[1] > picks[0]);
  assert.ok(picks[2] >= picks[1]);
});

test("暗部几乎不受影响（可见度按亮度加权）", () => {
  const d = image(160, 120, (x) => (x < 80 ? [28, 30, 34] : [246, 244, 240]));
  const before = d.slice();
  lensDirt(d, 160, 120, { amount: 100, density: 60, size: 55, spread: 40, glow: 60 });
  const darkBefore = meanLuma(before, 160, 120, 0, 0, 80, 120);
  const darkAfter = meanLuma(d, 160, 120, 0, 0, 80, 120);
  const litBefore = meanLuma(before, 160, 120, 80, 0, 160, 120);
  const litAfter = meanLuma(d, 160, 120, 80, 0, 160, 120);
  assert.ok(darkAfter - darkBefore < 4, `暗部被推了 ${(darkAfter - darkBefore).toFixed(2)} 级`);
  assert.ok(litAfter - litBefore > darkAfter - darkBefore, "亮部的变化必须明显大于暗部");
});

test("纯黑图不上脏点", () => {
  const d = image(64, 48, () => [0, 0, 0]);
  const stat = lensDirt(d, 64, 48, { amount: 100, density: 100, size: 80, spread: 60, glow: 100 });
  assert.equal(stat.touched, 0);
  for (let i = 0; i < d.length; i += 4) assert.equal(d[i], 0);
});

test("透明像素不动，alpha 不改", () => {
  const d = image(48, 48, () => [220, 218, 214]);
  for (let i = 3; i < d.length; i += 4) d[i] = 0;
  const before = d.slice();
  lensDirt(d, 48, 48, { amount: 90, density: 70, size: 60, spread: 50, glow: 70 });
  for (let i = 0; i < d.length; i += 4) {
    assert.equal(d[i], before[i]);
    assert.equal(d[i + 1], before[i + 1]);
    assert.equal(d[i + 2], before[i + 2]);
    assert.equal(d[i + 3], 0);
  }
});

test("参数相同结果逐字节一致", () => {
  const a = split();
  const b = split();
  const opts = { amount: 65, density: 50, size: 45, spread: 55, glow: 60, seed: 11 };
  lensDirt(a, 160, 120, opts);
  lensDirt(b, 160, 120, opts);
  assert.deepEqual(a, b);
});

test("换种子掩码不同", () => {
  const opts = normalize({ amount: 70, density: 50, size: 50, seed: 3 });
  const a = dirtGrid(160, 120, opts);
  const b = dirtGrid(160, 120, { ...opts, seed: 91 });
  let diff = 0;
  for (let i = 0; i < a.data.length; i += 1) if (Math.abs(a.data[i] - b.data[i]) > 0.05) diff += 1;
  assert.ok(diff / a.data.length > 0.1, "换种子后至少一成格子要变");
});

test("密度越高铺得越满", () => {
  const cov = [10, 40, 70, 100].map((density) => {
    const g = dirtGrid(160, 120, normalize({ density }));
    let c = 0;
    for (const v of g.data) if (v > 0.02) c += 1;
    return c / g.data.length;
  });
  for (let i = 1; i < cov.length; i += 1) assert.ok(cov[i] > cov[i - 1], `密度 ${i} 档没铺得更满`);
  assert.ok(cov[3] > 0.6);
});

test("尺寸越大脏点越整块（总变差变小）", () => {
  const variation = [10, 50, 100].map((size) => {
    const g = dirtGrid(160, 120, normalize({ size }));
    let tv = 0;
    for (let y = 0; y < g.gh - 1; y += 1) {
      for (let x = 0; x < g.gw - 1; x += 1) {
        tv += Math.abs(g.data[y * g.gw + x + 1] - g.data[y * g.gw + x]);
        tv += Math.abs(g.data[(y + 1) * g.gw + x] - g.data[y * g.gw + x]);
      }
    }
    return tv / (g.gw * g.gh);
  });
  assert.ok(variation[1] < variation[0], "中等尺寸应当比最小尺寸整块");
  assert.ok(variation[2] < variation[1], "最大尺寸应当最整块");
});

test("散射范围越大，光雾渗得越远", () => {
  const base = split();
  const near = (spread) => {
    const d = base.slice();
    lensDirt(d, 160, 120, { amount: 80, density: 50, size: 50, spread, glow: 70 });
    return meanLuma(d, 160, 120, 0, 55, 160, 64);
  };
  const a = near(MIN_SPREAD);
  const b = near(50);
  const c = near(MAX_SPREAD);
  assert.ok(b > a, "50% 应当比最小范围渗得远");
  assert.ok(c > b, "100% 应当比 50% 渗得更远");
});

test("光晕强度越大亮部越亮，暗部照旧", () => {
  const base = split();
  const litAt = (glow) => {
    const d = base.slice();
    lensDirt(d, 160, 120, { amount: 60, density: 50, size: 50, spread: 45, glow });
    return meanLuma(d, 160, 120, 0, 0, 160, 40);
  };
  assert.ok(litAt(80) > litAt(0));
  const darkAt = (glow) => {
    const d = base.slice();
    lensDirt(d, 160, 120, { amount: 60, density: 50, size: 50, spread: 45, glow });
    return meanLuma(d, 160, 120, 0, 100, 160, 120);
  };
  assert.ok(Math.abs(darkAt(100) - darkAt(0)) < 1e-9, "暗到看不见油膜的地方，光晕也不该改变它");
});

test("覆盖率落在 0 到 1 之间", () => {
  const d = split();
  const stat = lensDirt(d, 160, 120, { amount: 70 });
  assert.ok(stat.coverage > 0 && stat.coverage < 1);
  assert.ok(stat.threshold >= 0 && stat.threshold <= 255);
  assert.ok(stat.range.lo <= stat.range.hi);
});

test("掩码按短边降采样，小图不放大", () => {
  const g = dirtGrid(1600, 200, normalize({}));
  assert.ok(g.gw >= 2 && g.gh >= 2);
  assert.ok(Math.abs(g.gh - GRID_SHORT) <= 2, "短边 200 应当落到 200 格附近");
  // 小图只降不升：128×96 的图不该被插值到 200 格
  const tiny = dirtGrid(128, 96, normalize({}));
  assert.ok(tiny.gw <= 128 && tiny.gh <= 96);
  assert.equal(tiny.gw, 128);
  assert.equal(tiny.gh, 96);
  const dot = dirtGrid(1, 1, normalize({}));
  assert.equal(dot.gw, 2);
  assert.equal(dot.gh, 2);
});

test("放大后尺寸与原图一致", () => {
  const g = dirtGrid(160, 120, normalize({}));
  const up = upsample(g.data, g.gw, g.gh, 160, 120);
  assert.equal(up.length, 160 * 120);
  for (const v of up) assert.ok(v >= 0 && v <= 1.0001);
});

test("高光区间下界低于上界", () => {
  const luma = new Float32Array(200);
  for (let i = 0; i < 200; i += 1) luma[i] = i % 256;
  const r = highlightRange(luma, 200);
  assert.ok(r.lo < r.hi);
  assert.ok(r.hi >= r.lo + 24);
  assert.deepEqual(highlightRange(luma, 0), { lo: 90, hi: 200 });
});

test("坏输入不崩", () => {
  const none = { touched: 0, coverage: 0, scatter: 0, threshold: 0 };
  for (const bad of [null, undefined, new Uint8ClampedArray(4)]) {
    const r = lensDirt(bad, 100, 100, { amount: 80 });
    assert.equal(r.touched, none.touched);
    assert.equal(r.coverage, none.coverage);
  }
  assert.equal(lensDirt(new Uint8ClampedArray(16), 0, 0, {}).touched, 0);
});
