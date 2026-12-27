import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT, MIN_CELL, MAX_CELL, MIN_LEAD, MAX_LEAD, MIN_JITTER, MAX_JITTER,
  MIN_DEPTH, MAX_DEPTH, MIN_LIGHT, MAX_LIGHT, LEAD_COLOR, PRESETS,
  normalize, isIdentity, presetOf, cellOf, leadPxOf, glassGrid, stainedGlass,
} from "../src/core/stainedglass.js";

function makeImage(w, h, fn) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const px = fn(x, y);
      d[i] = px[0];
      d[i + 1] = px[1];
      d[i + 2] = px[2];
      d[i + 3] = px.length > 3 ? px[3] : 255;
    }
  }
  return d;
}

const gradient = (w, h) =>
  makeImage(w, h, (x, y) => [
    Math.round(40 + (x / w) * 200),
    Math.round(60 + (y / h) * 170),
    Math.round(200 - (x / w) * 150),
  ]);

function luma(d, i) {
  return d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
}

function meanLuma(d) {
  let sum = 0;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) {
    sum += luma(d, i);
    n += 1;
  }
  return sum / n;
}

/** 暗像素占比：铅条越宽越多 */
function darkShare(d, cut = 60) {
  let hit = 0;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) {
    n += 1;
    if (luma(d, i) < cut) hit += 1;
  }
  return hit / n;
}

function sameBytes(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

test("常量自洽", () => {
  assert.ok(MIN_CELL < MAX_CELL);
  assert.ok(MIN_JITTER < MAX_JITTER);
  assert.ok(MIN_LEAD < MAX_LEAD);
  assert.ok(MIN_DEPTH < MAX_DEPTH);
  assert.ok(MIN_LIGHT < MAX_LIGHT);
  assert.equal(LEAD_COLOR.length, 3);
  // 铅条是深灰不是纯黑：真实铅条会反一点天光
  assert.ok(LEAD_COLOR[0] > 0 && LEAD_COLOR[0] < 60);
  assert.equal(PRESETS.length, 5);
  assert.equal(PRESETS[0].key, "none");
});

test("默认就是不动", () => {
  assert.equal(DEFAULT.amount, 0);
  assert.equal(isIdentity({}), true);
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity(null), true);
  assert.equal(isIdentity({ amount: 100 }), false);
});

test("只有强度是开关，别的拉满也不算做", () => {
  assert.equal(isIdentity({ amount: 0, cell: 100, jitter: 90, lead: 100, depth: 100, light: 100 }), true);
});

test("normalize 夹值", () => {
  const o = normalize({ amount: 999, cell: 1, jitter: -5, lead: 999, depth: -3, light: 999 });
  assert.equal(o.amount, 100);
  assert.equal(o.cell, MIN_CELL);
  assert.equal(o.jitter, 0);
  assert.equal(o.lead, MAX_LEAD);
  assert.equal(o.depth, 0);
  assert.equal(o.light, 100);
});

test("空值与坏值回落默认", () => {
  const o = normalize({ amount: null, cell: "", jitter: undefined, lead: "x", depth: NaN, light: null });
  assert.equal(o.amount, DEFAULT.amount);
  assert.equal(o.cell, DEFAULT.cell);
  assert.equal(o.jitter, DEFAULT.jitter);
  assert.equal(o.lead, DEFAULT.lead);
  assert.equal(o.depth, DEFAULT.depth);
  assert.equal(o.light, DEFAULT.light);
  const blank = normalize();
  assert.equal(blank.cell, DEFAULT.cell);
});

test("种子回绕成正数", () => {
  assert.equal(normalize({ seed: -7 }).seed, 99993);
  assert.equal(normalize({ seed: 100007 }).seed, 7);
  assert.equal(normalize({ seed: 11 }).seed, 11);
});

test("预设查得到，查不到回落第一个", () => {
  assert.equal(presetOf("none").amount, 0);
  assert.equal(presetOf("window").cell, 34);
  assert.equal(presetOf("small").cell, 16);
  assert.equal(presetOf("nope").key, "none");
  assert.equal(presetOf().key, "none");
});

test("格子按像素算，不按短边折算", () => {
  assert.equal(cellOf(3), MIN_CELL);
  assert.equal(cellOf(26), 26);
  assert.equal(cellOf(999), MAX_CELL);
  // 同一组参数在 4:3 与 16:9 上格子一样大
  assert.equal(glassGrid(400, 300, { cell: 26 }).cell, glassGrid(1600, 900, { cell: 26 }).cell);
});

test("铅条按短边折算且至少一像素", () => {
  assert.equal(leadPxOf(0, 200, 150), 1);
  assert.ok(leadPxOf(38, 200, 150) > 1);
  assert.ok(leadPxOf(100, 400, 300) > leadPxOf(38, 400, 300));
  assert.ok(leadPxOf(38, 1600, 1200) > leadPxOf(38, 400, 300));
  // 大图小图看着一样粗：像素数正比于短边
  const a = leadPxOf(60, 800, 600);
  const b = leadPxOf(60, 1600, 1200);
  assert.ok(Math.abs(b / a - 2) < 0.05);
});

test("格点铺满并留出负半格", () => {
  const g = glassGrid(200, 150, { cell: 26, jitter: 55, seed: 11 });
  assert.equal(g.gw, Math.ceil(200 / 26) + 2);
  assert.equal(g.gh, Math.ceil(150 / 26) + 2);
  // 最左上那个格点落在负半格上，画布角上的像素才找得到自己的格点
  assert.ok(g.px[0] < 0);
  assert.ok(g.py[0] < 0);
  // 抖动不超过半格
  assert.ok(Math.abs(g.px[0] - -26) <= 26 * 0.45 + 0.01);
});

test("抖动 0 时格点是标准方格", () => {
  const g = glassGrid(200, 150, { cell: 20, jitter: 0, seed: 11 });
  assert.equal(Math.round(g.px[1] - g.px[0]), 20);
  assert.equal(Math.round(g.py[g.gw] - g.py[0]), 20);
});

test("强度 0 一字节不动", () => {
  const d = gradient(200, 150);
  const before = d.slice();
  const res = stainedGlass(d, 200, 150, { ...DEFAULT, amount: 0 });
  assert.equal(res.touched, 0);
  assert.equal(res.pieces, 0);
  assert.ok(sameBytes(d, before));
});

test("两跑一致", () => {
  const a = gradient(160, 120);
  const b = gradient(160, 120);
  stainedGlass(a, 160, 120, { ...DEFAULT, amount: 100, seed: 5 });
  stainedGlass(b, 160, 120, { ...DEFAULT, amount: 100, seed: 5 });
  assert.ok(sameBytes(a, b));
});

test("换种子片形要变", () => {
  const a = gradient(160, 120);
  const b = gradient(160, 120);
  stainedGlass(a, 160, 120, { ...DEFAULT, amount: 100, seed: 5 });
  stainedGlass(b, 160, 120, { ...DEFAULT, amount: 100, seed: 6 });
  assert.equal(sameBytes(a, b), false);
});

test("格子越大片越少", () => {
  const rows = [8, 16, 26, 62, 120].map((cell) => {
    const d = gradient(200, 150);
    return stainedGlass(d, 200, 150, { ...DEFAULT, amount: 100, cell }).pieces;
  });
  for (let i = 1; i < rows.length; i += 1) {
    assert.ok(rows[i] < rows[i - 1], `片数应递减：${rows.join(" > ")}`);
  }
  // 最粗的一档也得有不止一片，否则等于没切
  assert.ok(rows[rows.length - 1] >= 4);
});

test("铅条越宽暗处越多", () => {
  // 小画布上铅条会被夹到 1 像素，必须用 600×450 才分得开
  const rows = [MIN_LEAD, 40, 70, 100].map((lead) => {
    const d = gradient(600, 450);
    stainedGlass(d, 600, 450, { ...DEFAULT, amount: 100, lead, cell: 40 });
    return darkShare(d);
  });
  for (let i = 1; i < rows.length; i += 1) {
    assert.ok(rows[i] > rows[i - 1], `铅条越宽越暗：${rows.map((v) => v.toFixed(3)).join(" < ")}`);
  }
});

test("片心比片边亮（厚薄）", () => {
  const flat = (depth) => {
    const d = makeImage(240, 180, () => [150, 140, 130]);
    stainedGlass(d, 240, 180, { ...DEFAULT, amount: 100, cell: 40, depth, light: 0, lead: MIN_LEAD });
    return d;
  };
  const a = flat(0);
  const b = flat(100);
  // 厚薄拉满：一张纯色图也被拉开明暗
  let spread = 0;
  for (let i = 0; i < b.length; i += 4) spread = Math.max(spread, Math.abs(luma(b, i) - 130));
  assert.ok(spread > 8, `厚薄应拉开明暗，实测最大偏离 ${spread.toFixed(1)}`);
  assert.ok(meanLuma(b) < meanLuma(a));
});

test("透光越拉越亮", () => {
  const rows = [0, 50, 100].map((light) => {
    const d = gradient(200, 150);
    stainedGlass(d, 200, 150, { ...DEFAULT, amount: 100, light });
    return meanLuma(d);
  });
  assert.ok(rows[2] > rows[1]);
  assert.ok(rows[1] > rows[0]);
});

test("每片取平均色：纯色图切完还是那个色", () => {
  const d = makeImage(240, 180, () => [140, 130, 120]);
  stainedGlass(d, 240, 180, { ...DEFAULT, amount: 100, cell: 40, depth: 0, light: 0, lead: MIN_LEAD });
  // 片内是原色（luma(140,130,120)≈132），只有铅条附近偏暗
  let bright = 0;
  let dark = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (Math.abs(luma(d, i) - 132) < 2) bright += 1;
    else dark += 1;
  }
  assert.ok(bright > d.length / 4 / 2, `片内应保持原色，实测 ${bright}`);
  assert.ok(dark > 0, "铅条应当存在");
});

test("玻璃片是有宽度的多边形，不是方格", () => {
  const d = gradient(240, 180);
  stainedGlass(d, 240, 180, { ...DEFAULT, amount: 100, cell: 40, jitter: 80, seed: 3 });
  // 沿一行扫描：颜色段的长度应当彼此不等（方格会是等长的）
  const runs = [];
  let run = 1;
  for (let x = 1; x < 240; x += 1) {
    const i = (90 * 240 + x) * 4;
    const p = (90 * 240 + x - 1) * 4;
    const dr = Math.abs(d[i] - d[p]) + Math.abs(d[i + 1] - d[p + 1]) + Math.abs(d[i + 2] - d[p + 2]);
    if (dr > 6) {
      runs.push(run);
      run = 1;
    } else {
      run += 1;
    }
  }
  assert.ok(runs.length > 2, `一行上应有多段，实测 ${runs.length}`);
  const uniq = new Set(runs);
  assert.ok(uniq.size > 1, `段长应不等：${runs.join(",")}`);
});

test("透明像素原样保留", () => {
  const img = makeImage(120, 80, (x) => (x < 40 ? [200, 100, 50, 0] : [180, 140, 90, 255]));
  stainedGlass(img, 120, 80, { ...DEFAULT, amount: 100, cell: 20 });
  for (let y = 0; y < 80; y += 1) {
    for (let x = 0; x < 40; x += 1) {
      const i = (y * 120 + x) * 4;
      assert.equal(img[i + 3], 0);
      assert.equal(img[i], 200);
    }
  }
});

test("坏输入不炸", () => {
  assert.equal(stainedGlass(new Uint8ClampedArray(0), 0, 0, {}).touched, 0);
  assert.equal(stainedGlass(new Uint8ClampedArray(4), 5, 5, {}).touched, 0);
  assert.equal(stainedGlass(null, 1, 1, {}).touched, 0);
  // 参数整个没传等于「不做」，不该切
  assert.equal(stainedGlass(gradient(40, 30), 40, 30, null).pieces, 0);
  assert.ok(stainedGlass(gradient(40, 30), 40, 30, { amount: 100 }).pieces > 0);
});

test("极端尺寸不崩", () => {
  for (const [w, h] of [[1, 1], [2, 3], [17, 1], [1, 17], [33, 33]]) {
    const d = makeImage(w, h, () => [120, 130, 140]);
    const res = stainedGlass(d, w, h, { ...DEFAULT, amount: 100, cell: MIN_CELL });
    assert.equal(res.touched, w * h, `${w}×${h} 应逐像素处理`);
    for (let i = 0; i < d.length; i += 1) assert.ok(Number.isFinite(d[i]));
  }
});

test("返回值带片数与铅条宽度", () => {
  const d = gradient(200, 150);
  const res = stainedGlass(d, 200, 150, { ...DEFAULT, amount: 100, cell: 26 });
  assert.equal(res.cell, 26);
  assert.ok(res.pieces > 1);
  assert.ok(res.leadPx >= 1);
  assert.equal(res.touched, 200 * 150);
});

test("强度一半比满强度轻", () => {
  const base = gradient(200, 150);
  const half = base.slice();
  const full = base.slice();
  stainedGlass(half, 200, 150, { ...DEFAULT, amount: 50 });
  stainedGlass(full, 200, 150, { ...DEFAULT, amount: 100 });
  let dh = 0;
  let df = 0;
  for (let i = 0; i < base.length; i += 4) {
    dh += Math.abs(half[i] - base[i]);
    df += Math.abs(full[i] - base[i]);
  }
  assert.ok(df > dh * 1.6);
});

test("1600×1200 跑得动", () => {
  const d = makeImage(1600, 1200, (x, y) => [(x * 3) % 256, (y * 5) % 256, (x + y) % 256]);
  const t0 = Date.now();
  stainedGlass(d, 1600, 1200, { ...DEFAULT, amount: 100 });
  const ms = Date.now() - t0;
  assert.ok(ms < 2000, `1600×1200 用了 ${ms}ms`);
});
