import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  KINDS,
  MAX_CRUST,
  MAX_EDGE,
  MAX_SCALE,
  MIN_CRUST,
  MIN_EDGE,
  MIN_SCALE,
  PRESETS,
  cellOf,
  isIdentity,
  normalize,
  presetOf,
  rust,
} from "../src/core/rust.js";

function makeImage(w, h, fn) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const c = fn(x, y);
      d[i] = c[0];
      d[i + 1] = c[1];
      d[i + 2] = c[2];
      d[i + 3] = c.length > 3 ? c[3] : 255;
    }
  }
  return d;
}

function px(d, w, x, y) {
  const i = (y * w + x) * 4;
  return [d[i], d[i + 1], d[i + 2], d[i + 3]];
}

function meanChannel(d, ch) {
  let sum = 0;
  const n = d.length / 4;
  for (let i = ch; i < d.length; i += 4) sum += d[i];
  return sum / n;
}

/** 暖度：r 减 b，锈了就是正的橙红 */
function warmth(d) {
  return meanChannel(d, 0) - meanChannel(d, 2);
}

function distinctColors(d) {
  const set = new Set();
  for (let i = 0; i < d.length; i += 4) {
    set.add((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]);
  }
  return set.size;
}

function lumaRange(d) {
  let lo = 255;
  let hi = 0;
  for (let i = 0; i < d.length; i += 4) {
    const v = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return { lo, hi };
}

/** 240×180 的钢板：中灰，中间一道竖直划痕（亮线） */
function plate(w = 240, h = 180) {
  return makeImage(w, h, (x) => (Math.abs(x - 120) < 4 ? [218, 220, 224] : [116, 118, 124]));
}

function warmBand(d, w, x0, x1, y0, y1) {
  let sum = 0;
  let n = 0;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const i = (y * w + x) * 4;
      sum += d[i] - d[i + 2];
      n += 1;
    }
  }
  return sum / n;
}

test("三档锈色与预设都是自洽的", () => {
  assert.equal(KINDS.length, 3);
  assert.deepEqual(
    KINDS.map((k) => k[0]),
    ["iron", "copper", "steel"],
  );
  for (const [, label] of KINDS) assert.ok(label.length > 1);
  assert.equal(PRESETS.length, 4);
  for (const p of PRESETS) {
    assert.ok(typeof p.key === "string" && p.key.length > 0);
    assert.ok(p.amount > 0 && p.amount <= 100);
    assert.ok(KINDS.some(([k]) => k === p.kind));
  }
});

test("默认参数就是不动", () => {
  assert.equal(DEFAULT.amount, 0);
  assert.ok(isIdentity(DEFAULT));
  const img = plate();
  const before = new Uint8ClampedArray(img);
  const r = rust(img, 240, 180, {});
  assert.equal(r.touched, 0);
  assert.deepEqual(Array.from(img), Array.from(before));
});

test("只有强度是开关，别的拉满也不动", () => {
  assert.ok(isIdentity({ amount: 0, scale: MAX_SCALE, edge: MAX_EDGE, crust: MAX_CRUST }));
  assert.ok(isIdentity(null));
  assert.ok(isIdentity({ amount: 0.2 }));
  assert.ok(!isIdentity({ amount: 1 }));
  assert.ok(!isIdentity({ amount: 60 }));

  const img = plate();
  const before = new Uint8ClampedArray(img);
  rust(img, 240, 180, { amount: 0, scale: 100, edge: 100, crust: 100, seed: 3 });
  assert.deepEqual(Array.from(img), Array.from(before));
});

test("参数夹到合法范围，空值和坏值回默认", () => {
  const a = normalize({ amount: 999, scale: 1, edge: -5, crust: 999, seed: 5 });
  assert.equal(a.amount, 100);
  assert.equal(a.scale, MIN_SCALE);
  assert.equal(a.edge, MIN_EDGE);
  assert.equal(a.crust, MAX_CRUST);
  assert.deepEqual(normalize({}), { ...DEFAULT });

  const b = normalize({ amount: null, scale: "", edge: undefined, crust: "abc" });
  assert.deepEqual(b, { ...DEFAULT });

  for (const k of ["iron", "copper", "steel"]) {
    assert.equal(normalize({ kind: k }).kind, k);
  }
  assert.equal(normalize({ kind: "nope" }).kind, "iron");
});

test("纹理号绕回不越界", () => {
  assert.equal(normalize({ seed: -7 }).seed, 99993);
  assert.equal(normalize({ seed: 999 }).seed, 999);
  // 先夹到 [-100000, 100000] 再取模，所以 100000 与更大的值都绕回 0
  assert.equal(normalize({ seed: 100000 }).seed, 0);
  assert.equal(normalize({ seed: 100007 }).seed, 0);
  assert.equal(normalize({ seed: 0 }).seed, 0);
});

test("斑块尺度随滑杆变大，并按短边折算", () => {
  const cells = [4, 30, 50, 80, 100].map((s) => cellOf(s, 400, 300));
  for (let i = 1; i < cells.length; i += 1) assert.ok(cells[i] > cells[i - 1]);
  assert.ok(cells[0] >= 3);
  // 同样比例放大一倍，格子也该翻倍
  const r = cellOf(50, 800, 600) / cellOf(50, 400, 300);
  assert.ok(Math.abs(r - 2) < 1e-9, `ratio ${r}`);
});

test("强度 0 时一个字节都不改", () => {
  const img = makeImage(120, 90, (x, y) => [80 + x, 90 + y, 100]);
  const before = new Uint8ClampedArray(img);
  const r = rust(img, 120, 90, { ...DEFAULT, amount: 0, edge: 100, crust: 100 });
  assert.equal(r.touched, 0);
  assert.deepEqual(Array.from(img), Array.from(before));
});

test("同样的参数跑两遍结果一致", () => {
  const a = plate();
  const b = plate();
  rust(a, 240, 180, { ...DEFAULT, amount: 80, edge: 60 });
  rust(b, 240, 180, { ...DEFAULT, amount: 80, edge: 60 });
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("换纹理号锈斑形状就变", () => {
  const a = plate();
  const b = plate();
  rust(a, 240, 180, { ...DEFAULT, amount: 100, seed: 7 });
  rust(b, 240, 180, { ...DEFAULT, amount: 100, seed: 8 });
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) diff += 1;
  assert.ok(diff / a.length > 0.2, `diff share ${diff / a.length}`);
});

test("强度越大锈得越多、越暖", () => {
  const res = [0, 25, 50, 100].map((amount) => {
    const img = makeImage(200, 150, (x, y) => [92 + (x / 200) * 80, 94 + (y / 150) * 60, 100]);
    const r = rust(img, 200, 150, { ...DEFAULT, amount });
    return { touched: r.touched, warm: warmth(img) };
  });
  for (let i = 1; i < res.length; i += 1) {
    assert.ok(res[i].touched >= res[i - 1].touched, `touched ${JSON.stringify(res)}`);
    assert.ok(res[i].warm > res[i - 1].warm, `warm ${JSON.stringify(res)}`);
  }
});

test("半强度的效果明显轻于满强度", () => {
  const base = makeImage(200, 150, (x, y) => [110 + (x / 200) * 60, 112, 118]);
  const half = new Uint8ClampedArray(base);
  const full = new Uint8ClampedArray(base);
  rust(half, 200, 150, { ...DEFAULT, amount: 50 });
  rust(full, 200, 150, { ...DEFAULT, amount: 100 });
  const lh = lumaRange(half);
  const lf = lumaRange(full);
  assert.ok(lf.lo < lh.lo - 3, `half ${lh.lo} full ${lf.lo}`);
});

test("三档锈色各走各的方向", () => {
  const gray = makeImage(200, 150, () => [128, 128, 128]);
  const out = {};
  for (const [key] of KINDS) {
    const img = new Uint8ClampedArray(gray);
    rust(img, 200, 150, { ...DEFAULT, amount: 100, kind: key });
    out[key] = {
      r: meanChannel(img, 0),
      g: meanChannel(img, 1),
      b: meanChannel(img, 2),
    };
  }
  // 铁锈是橙红：红高于蓝（满强度也只盖住约三成像素，均值被灰底稀释）
  assert.ok(out.iron.r - out.iron.b > 6, `iron ${JSON.stringify(out.iron)}`);
  // 铜绿是青绿：绿高于红
  assert.ok(out.copper.g - out.copper.r > 4, `copper ${JSON.stringify(out.copper)}`);
  // 黑锈是冷灰：几乎中性、略微偏冷
  assert.ok(Math.abs(out.steel.r - out.steel.b) < 4, `steel ${JSON.stringify(out.steel)}`);
  assert.ok(out.steel.r <= out.steel.b + 1);
  // 三档互不相同
  assert.ok(out.iron.r > out.copper.r, `iron ${out.iron.r} copper ${out.copper.r}`);
});

test("平坦的地方不会因为没有结构就多锈", () => {
  const flat = makeImage(200, 150, () => [120, 122, 128]);
  const a = new Uint8ClampedArray(flat);
  const b = new Uint8ClampedArray(flat);
  const ra = rust(a, 200, 150, { ...DEFAULT, amount: 100, edge: 0 });
  const rb = rust(b, 200, 150, { ...DEFAULT, amount: 100, edge: 100 });
  assert.equal(ra.touched, rb.touched);
});

test("锈从结构边缘起：划痕两侧比远处锈得重", () => {
  const res = [0, 55, 100].map((edge) => {
    const img = plate();
    rust(img, 240, 180, { ...DEFAULT, amount: 100, edge });
    const near = warmBand(img, 240, 108, 132, 20, 160);
    const far = warmBand(img, 240, 20, 90, 20, 160);
    return near - far;
  });
  // 边缘权重越大，划痕附近相对远处的差距越大
  for (let i = 1; i < res.length; i += 1) {
    assert.ok(res[i] > res[i - 1], `contrast ${JSON.stringify(res)}`);
  }
  assert.ok(res[2] > res[0] + 5, `contrast ${JSON.stringify(res)}`);
});

test("网格线这类规则结构也会顺着线起锈", () => {
  const base = makeImage(240, 180, (x, y) =>
    x % 40 < 3 || y % 40 < 3 ? [206, 208, 212] : [120, 122, 128],
  );
  const a = new Uint8ClampedArray(base);
  const b = new Uint8ClampedArray(base);
  rust(a, 240, 180, { ...DEFAULT, amount: 100, edge: 0 });
  rust(b, 240, 180, { ...DEFAULT, amount: 100, edge: 100 });
  const wa = warmBand(a, 240, 0, 240, 0, 180);
  const wb = warmBand(b, 240, 0, 240, 0, 180);
  assert.ok(wb > wa + 2, `edge0 ${wa} edge100 ${wb}`);
});

test("斑块越大细节越少", () => {
  const gray = makeImage(200, 150, () => [128, 128, 128]);
  const counts = [4, 30, 60, 100].map((scale) => {
    const img = new Uint8ClampedArray(gray);
    rust(img, 200, 150, { ...DEFAULT, amount: 100, scale });
    return distinctColors(img);
  });
  for (let i = 1; i < counts.length; i += 1) {
    assert.ok(counts[i] < counts[i - 1], `distinct ${JSON.stringify(counts)}`);
  }
});

test("锈壳明暗越强，暗处越深", () => {
  const gray = makeImage(200, 150, () => [128, 128, 128]);
  const los = [0, 50, 100].map((crust) => {
    const img = new Uint8ClampedArray(gray);
    rust(img, 200, 150, { ...DEFAULT, amount: 100, crust });
    return lumaRange(img).lo;
  });
  for (let i = 1; i < los.length; i += 1) {
    assert.ok(los[i] < los[i - 1], `lo ${JSON.stringify(los)}`);
  }
  // 关掉锈壳也还有色，只是没有立体感
  assert.ok(los[0] < 128, `lo0 ${los[0]}`);
});

test("锈只往锈色走，不会把中间调整个翻掉", () => {
  const img = makeImage(200, 150, () => [150, 150, 150]);
  rust(img, 200, 150, { ...DEFAULT, amount: 100 });
  // 灰底上锈之后仍然是「有明有暗、平均不至于掉到很黑」
  const { lo, hi } = lumaRange(img);
  assert.ok(hi > 100, `hi ${hi}`);
  assert.ok(lo < 150, `lo ${lo}`);
  const mean = meanChannel(img, 0);
  assert.ok(mean > 40 && mean < 200, `mean r ${mean}`);
});

test("透明像素保持原样", () => {
  const img = makeImage(200, 150, (x) => (x < 40 ? [0, 0, 0, 0] : [140, 140, 140]));
  const before = new Uint8ClampedArray(img);
  rust(img, 200, 150, { ...DEFAULT, amount: 100 });
  let bad = 0;
  for (let x = 0; x < 40; x += 1) {
    for (let y = 0; y < 150; y += 1) {
      const a = px(img, 200, x, y);
      const b = px(before, 200, x, y);
      if (a.join() !== b.join()) bad += 1;
    }
  }
  assert.equal(bad, 0);
  // 不透明那边确实上了锈
  let touched = 0;
  for (let x = 60; x < 200; x += 1) {
    for (let y = 0; y < 150; y += 1) {
      const a = px(img, 200, x, y);
      if (a[0] !== 140 || a[1] !== 140) touched += 1;
    }
  }
  assert.ok(touched > 100, `touched ${touched}`);
});

test("坏输入不炸", () => {
  assert.equal(rust(null, 4, 4, {}).touched, 0);
  assert.equal(rust(new Uint8ClampedArray(4), 4, 4, {}).touched, 0);
  assert.equal(rust(new Uint8ClampedArray(64), 0, 0, {}).touched, 0);
  // 不传参数等于不做
  assert.equal(rust(new Uint8ClampedArray(64), 4, 4).touched, 0);
  assert.equal(rust(new Uint8ClampedArray(64), 4, 4, null).touched, 0);
});

test("极小尺寸也不出 NaN", () => {
  for (const [w, h] of [
    [1, 1],
    [2, 3],
    [17, 1],
    [1, 17],
    [33, 33],
  ]) {
    const img = makeImage(w, h, (x, y) => [100 + x, 100 + y, 120]);
    const r = rust(img, w, h, { ...DEFAULT, amount: 100 });
    assert.ok(r.touched >= 0 && r.touched <= w * h, `${w}×${h} touched ${r.touched}`);
    for (let i = 0; i < img.length; i += 1) {
      assert.ok(Number.isFinite(img[i]), `${w}×${h} NaN at ${i}`);
      assert.ok(img[i] >= 0 && img[i] <= 255);
    }
  }
});

test("返回值带上格子尺寸与锈的种类", () => {
  const img = plate();
  const r = rust(img, 240, 180, { ...DEFAULT, amount: 60, kind: "copper" });
  assert.equal(r.kind, "copper");
  assert.ok(Math.abs(r.cell - cellOf(50, 240, 180)) < 1e-9);
  assert.ok(Object.keys(r).includes("touched"));
});

test("预设给出可用参数，未知 key 回空对象", () => {
  const p = presetOf("verdigris");
  assert.equal(p.kind, "copper");
  assert.equal(p.amount, 85);
  assert.deepEqual(presetOf("nope"), {});
  // 预设不能顺手把强度拉起来（预设里本来就有 amount，这里只验证拿到的不是 0）
  for (const item of PRESETS) {
    const got = presetOf(item.key);
    assert.equal(got.amount, item.amount);
    assert.ok(!("label" in got) && !("key" in got));
  }
});

test("1600×1200 跑得完", () => {
  const w = 1600;
  const h = 1200;
  const img = makeImage(w, h, (x, y) => [90 + (x / w) * 90, 92 + (y / h) * 70, 98]);
  const t0 = Date.now();
  const r = rust(img, w, h, { ...DEFAULT, amount: 100, edge: 70 });
  const ms = Date.now() - t0;
  assert.ok(r.touched > 0);
  assert.ok(ms < 2000, `${ms}ms`);
});
