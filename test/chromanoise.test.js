import { test } from "node:test";
import assert from "node:assert/strict";

import {
  chromaDenoise,
  DEFAULT,
  MAX_RADIUS_PX,
  RADIUS_RATIO,
  LUMA_MAX_RADIUS,
  EPS_SPAN,
  normalize,
  isIdentity,
  radiusPx,
  epsFor,
} from "../src/core/chromanoise.js";

const KR = 0.299;
const KG = 0.587;
const KB = 0.114;

function image(width, height, paint) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const v = paint(x, y);
      const [r, g, b, a = 255] = Array.isArray(v) ? v : [v, v, v, 255];
      const p = (y * width + x) * 4;
      data[p] = r;
      data[p + 1] = g;
      data[p + 2] = b;
      data[p + 3] = a;
    }
  }
  return data;
}

const luma = (d, p) => KR * d[p] + KG * d[p + 1] + KB * d[p + 2];

function lumaAt(d, w, x, y) {
  return luma(d, (y * w + x) * 4);
}

function rgbAt(d, w, x, y) {
  const p = (y * w + x) * 4;
  return [d[p], d[p + 1], d[p + 2]];
}

// 只抖色不抖亮度的色噪：三个通道的亮度加权和必须保持 0
function chromaNoise(width, height, amp, seed = 5, spread = 8, base = 150) {
  let s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const cx = [];
  const cy = [];
  for (let i = 0; i < 120; i++) {
    cx.push(rnd() * width);
    cy.push(rnd() * height);
  }
  return image(width, height, (x, y) => {
    let a = 0;
    for (let i = 0; i < cx.length; i++) {
      const dx = x - cx[i];
      const dy = y - cy[i];
      const q = 1 - Math.sqrt(dx * dx + dy * dy) / spread;
      if (q > 0) a += (i % 2 ? -amp : amp) * q;
    }
    return [base + a, base - (a * (KR + KB)) / KG, base + a];
  });
}

function stats(d, width, height) {
  let n = 0;
  let sc = 0;
  let sc2 = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      const y0 = luma(d, p);
      const c = d[p] - y0 + (d[p + 2] - y0) * 0.5;
      sc += c;
      sc2 += c * c;
      n += 1;
    }
  }
  const m = sc / n;
  return { chroma: Math.sqrt(Math.max(0, sc2 / n - m * m)) };
}

test("normalize 把四项夹进 0–100", () => {
  assert.deepEqual(normalize({ amount: 200, radius: -5, edge: 300, luma: 60 }), {
    amount: 100,
    radius: 0,
    edge: 100,
    luma: 60,
  });
});

test("normalize 对空串与 null 回落到默认值", () => {
  assert.deepEqual(normalize({ amount: "", radius: null, edge: undefined, luma: "" }), DEFAULT);
});

test("不传参数等于默认值", () => {
  assert.deepEqual(normalize(), DEFAULT);
  assert.deepEqual(normalize(null), DEFAULT);
});

test("isIdentity 只看强度与亮度两项", () => {
  assert.equal(isIdentity(null), true);
  assert.equal(isIdentity({}), true);
  assert.equal(isIdentity({ amount: 0.4, luma: 0.4 }), true);
  assert.equal(isIdentity({ amount: 1 }), false);
  assert.equal(isIdentity({ luma: 30 }), false);
});

test("radiusPx 按短边换算并封顶", () => {
  assert.equal(radiusPx(0, 2000, 2000), 1);
  assert.equal(radiusPx(100, 2000, 2000), MAX_RADIUS_PX);
  assert.equal(radiusPx(100, 100, 100), Math.round(100 * 0.05 * RADIUS_RATIO * 20));
  // 400×300 短边 300：100% → 300 * 0.05 = 15
  assert.equal(radiusPx(100, 400, 300), 15);
  assert.equal(radiusPx(null, 400, 300), radiusPx(DEFAULT.radius, 400, 300));
});

test("epsFor：滑杆越大越保边，eps 越小", () => {
  assert.ok(epsFor(0) > epsFor(50));
  assert.ok(epsFor(50) > epsFor(100));
  assert.ok(Math.abs(epsFor(0) - EPS_SPAN[1]) < 1e-6);
  assert.ok(Math.abs(epsFor(100) - EPS_SPAN[0]) < 1e-6);
});

test("强度 0 时一个字节都不动", () => {
  const src = chromaNoise(60, 40, 20);
  const out = src.slice();
  const res = chromaDenoise(out, 60, 40, { amount: 0 });
  assert.equal(res.touched, 0);
  assert.deepEqual(Array.from(out), Array.from(src));
});

test("色噪被压掉大半，亮度几乎不动", () => {
  const w = 200;
  const h = 150;
  const src = chromaNoise(w, h, 22);
  const before = stats(src, w, h).chroma;
  const out = src.slice();
  chromaDenoise(out, w, h, { amount: 100, radius: 100, edge: 40 });
  const after = stats(out, w, h).chroma;
  assert.ok(after < before * 0.5, `chroma ${before} -> ${after}`);
});

test("平坦的灰图 untouched", () => {
  const src = image(40, 30, () => 128);
  const out = src.slice();
  const res = chromaDenoise(out, 40, 30, { amount: 100, radius: 100 });
  assert.equal(res.touched, 0);
  assert.deepEqual(Array.from(out), Array.from(src));
});

test("红块贴白块时不渗色", () => {
  const w = 120;
  const h = 60;
  const src = image(w, h, (x) => (x < 60 ? [200, 40, 40] : [246, 246, 246]));
  const out = src.slice();
  chromaDenoise(out, w, h, { amount: 100, radius: 100, edge: 60 });
  // 白块那一侧的色度必须还是 0
  for (let y = 0; y < h; y++) {
    for (let x = 62; x < w; x++) {
      const [r, , b] = rgbAt(out, w, x, y);
      assert.ok(Math.abs(r - b) <= 2, `白块被染色 ${r}/${b}`);
    }
  }
});

test("文字线不被糊掉（亮度结构保留）", () => {
  const w = 160;
  const h = 80;
  // 文字线 + 叠色噪：色度滑杆拉满后线内亮度必须还在 40 附近，线外还在 160 附近
  const src = image(w, h, (x, y) => {
    const base = y % 12 < 3 && x % 40 < 26 ? 40 : 160;
    const n = (((x * 7919 + y * 104729) % 97) / 97) * 2 - 1;
    const a = n * 20;
    return [base + a, base - (a * (KR + KB)) / KG, base + a];
  });
  const out = src.slice();
  const res = chromaDenoise(out, w, h, { amount: 100, radius: 100, edge: 100 });
  assert.ok(res.touched > 0);
  for (let x = 4; x < 24; x++) {
    assert.ok(lumaAt(out, w, x, 1) < 60, `线内亮度被提上去了 ${lumaAt(out, w, x, 1)}`);
    assert.ok(lumaAt(out, w, x, 8) > 140, `线外亮度被压下去了 ${lumaAt(out, w, x, 8)}`);
  }
});

test("亮度滑杆单独生效（色度滑杆为 0）", () => {
  const w = 120;
  const h = 90;
  const src = image(w, h, (x, y) => {
    const n = ((x * 37 + y * 91) % 41) - 20;
    return [128 + n, 128 + n, 128 + n];
  });
  const std = (buf) => {
    let s = 0;
    let s2 = 0;
    let n = 0;
    for (let i = 0; i < w * h; i++) {
      const v = luma(buf, i * 4);
      s += v;
      s2 += v * v;
      n += 1;
    }
    const m = s / n;
    return Math.sqrt(Math.max(0, s2 / n - m * m));
  };
  const before = std(src);
  const out = src.slice();
  chromaDenoise(out, w, h, { amount: 0, luma: 100, radius: 100, edge: 40 });
  assert.ok(std(out) < before * 0.5, `luma ${before} -> ${std(out)}`);
});

test("亮度滑杆不会带出颜色", () => {
  const w = 100;
  const h = 80;
  const src = image(w, h, (x, y) => {
    const n = ((x * 13 + y * 29) % 31) - 15;
    return [140 + n, 140 + n, 140 + n];
  });
  const out = src.slice();
  chromaDenoise(out, w, h, { amount: 0, luma: 100, radius: 100, edge: 40 });
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b] = rgbAt(out, w, x, y);
      assert.ok(Math.abs(r - g) <= 1 && Math.abs(g - b) <= 1, `灰度起了色 ${r}/${g}/${b}`);
    }
  }
});

test("保边滑杆越大，留下的色噪越多", () => {
  const w = 200;
  const h = 150;
  const src = chromaNoise(w, h, 22);
  const amounts = [0, 50, 100].map((edge) => {
    const out = src.slice();
    chromaDenoise(out, w, h, { amount: 100, radius: 100, edge });
    return stats(out, w, h).chroma;
  });
  assert.ok(amounts[2] >= amounts[0], `edge 越大应留得越多 ${amounts}`);
});

test("强度是比例，不是开关", () => {
  const w = 160;
  const h = 120;
  const src = chromaNoise(w, h, 22);
  const half = src.slice();
  const full = src.slice();
  chromaDenoise(half, w, h, { amount: 50, radius: 100, edge: 40 });
  chromaDenoise(full, w, h, { amount: 100, radius: 100, edge: 40 });
  assert.ok(stats(full, w, h).chroma < stats(half, w, h).chroma);
});

test("半径越大糊得越平", () => {
  const w = 200;
  const h = 160;
  const src = chromaNoise(w, h, 22, 9, 14);
  const small = src.slice();
  const big = src.slice();
  chromaDenoise(small, w, h, { amount: 100, radius: 20, edge: 40 });
  chromaDenoise(big, w, h, { amount: 100, radius: 100, edge: 40 });
  assert.ok(stats(big, w, h).chroma <= stats(small, w, h).chroma);
});

test("透明像素原样保留，alpha 不改", () => {
  const src = image(40, 30, (x, y) => (x < 20 ? [200, 60, 60, 0] : [120, 160, 200]));
  const out = src.slice();
  chromaDenoise(out, 40, 30, { amount: 100, radius: 100 });
  for (let y = 0; y < 30; y++) {
    for (let x = 0; x < 20; x++) {
      const p = (y * 40 + x) * 4;
      assert.equal(out[p + 3], 0);
      assert.deepEqual([out[p], out[p + 1], out[p + 2]], [200, 60, 60]);
    }
  }
});

test("同参数两次跑结果一致", () => {
  const src = chromaNoise(90, 70, 20);
  const a = src.slice();
  const b = src.slice();
  chromaDenoise(a, 90, 70, { amount: 80, radius: 60, edge: 30 });
  chromaDenoise(b, 90, 70, { amount: 80, radius: 60, edge: 30 });
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("1×1 与空输入不崩", () => {
  const one = image(1, 1, () => [120, 140, 160]);
  assert.doesNotThrow(() => chromaDenoise(one, 1, 1, { amount: 100 }));
  const empty = new Uint8ClampedArray(0);
  assert.doesNotThrow(() => chromaDenoise(empty, 0, 0, { amount: 100 }));
  assert.doesNotThrow(() => chromaDenoise(one, 1, 1, null));
});

test("返回值带 radius 与 touched", () => {
  const src = chromaNoise(120, 90, 20);
  const res = chromaDenoise(src, 120, 90, { amount: 100, radius: 100 });
  assert.equal(typeof res.touched, "number");
  assert.equal(res.radius, radiusPx(100, 120, 90));
});

test("纯色大块整幅不动（没有色度起伏可压）", () => {
  const src = image(80, 60, () => [30, 90, 200]);
  const out = src.slice();
  const res = chromaDenoise(out, 80, 60, { amount: 100, radius: 100, edge: 40 });
  assert.equal(res.touched, 0);
  assert.deepEqual(Array.from(out), Array.from(src));
});
