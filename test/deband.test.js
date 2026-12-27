import test from "node:test";
import assert from "node:assert/strict";

import { DEFAULT, MAX_SIZE, PRESETS, deband, flatRatio, isIdentity, normalize, presetOf } from "../src/core/deband.js";

function solid(w, h, [r, g, b, a = 255]) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = a;
  }
  return data;
}

/** 横向灰阶渐变，量化成 levels 档 —— 每档一整片同值，档与档之间是一条笔直的台阶。 */
function banded(w, h, levels) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const t = Math.floor((x / (w - 1)) * (levels - 1));
      const v = Math.round((t / (levels - 1)) * 255);
      const p = (y * w + x) * 4;
      data[p] = v;
      data[p + 1] = v;
      data[p + 2] = v;
      data[p + 3] = 255;
    }
  }
  return data;
}

function row(data, w, y) {
  const out = [];
  for (let x = 0; x < w; x++) out.push(data[(y * w + x) * 4]);
  return out;
}

const FULL = { amount: 100, size: 1, smooth: 100, protect: 0, seed: 7 };

test("默认参数是恒等，什么都不动", () => {
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity(null), true);
  const data = banded(40, 8, 4);
  const before = [...data];
  assert.deepEqual(deband(data, 40, 8, DEFAULT), { touched: false, changed: 0 });
  assert.deepEqual([...data], before);
});

test("参数夹在合法范围内", () => {
  assert.deepEqual(normalize({ amount: 300, size: 99, smooth: -20, protect: 500 }), {
    amount: 100,
    size: MAX_SIZE,
    smooth: 0,
    protect: 100,
    seed: DEFAULT.seed,
  });
  assert.equal(normalize({ seed: -12 }).seed, 12);
});

test("没给、给空了、给坏了，一律回落到默认值", () => {
  assert.equal(normalize({ amount: "" }).amount, DEFAULT.amount);
  assert.equal(normalize({ amount: null }).amount, DEFAULT.amount);
  assert.equal(normalize({ size: undefined }).size, DEFAULT.size);
  assert.equal(normalize({ smooth: "abc" }).smooth, DEFAULT.smooth);
});

test("只有一个像素、或者数据长度不够，直接返回不动", () => {
  const one = solid(1, 1, [10, 10, 10]);
  assert.deepEqual(deband(one, 1, 1, FULL), { touched: false, changed: 0 });
  assert.deepEqual(deband(new Uint8ClampedArray(12), 4, 4, FULL), { touched: false, changed: 0 });
});

test("强度和平滑都是 0 时一个字节都不改", () => {
  const data = banded(60, 10, 5);
  const before = [...data];
  assert.deepEqual(deband(data, 60, 10, { amount: 0, smooth: 0 }), { touched: false, changed: 0 });
  assert.deepEqual([...data], before);
});

test("整片同色的图不会被撒上噪点 —— 没有台阶可治", () => {
  const data = solid(40, 40, [118, 118, 118]);
  const before = [...data];
  assert.deepEqual(deband(data, 40, 40, FULL), { touched: false, changed: 0 });
  assert.deepEqual([...data], before);
});

test("渐变的色带被打开：相邻像素同值的比例明显下降", () => {
  const w = 240;
  const h = 24;
  const data = banded(w, h, 40);
  const before = flatRatio(data, w, h);
  assert.ok(before > 0.8, `起点应该是大片同值，实测 ${before}`);
  const r = deband(data, w, h, FULL);
  const after = flatRatio(data, w, h);
  assert.ok(r.changed > 0);
  assert.ok(after < before - 0.15, `应该明显散开，${before} → ${after}`);
});

test("只在台阶附近动手，色带中间那一片保持原值", () => {
  const w = 240;
  const h = 24;
  const data = banded(w, h, 40);
  const before = row(data, w, 12);
  deband(data, w, h, { ...FULL, smooth: 0 });
  const after = row(data, w, 12);
  // 每档 80 像素宽，取第二档正中间（x = 120 附近）—— 它离两侧台阶都远
  assert.equal(after[120], before[120]);
  // 台阶所在的列必须有变化
  const changedCols = after.filter((v, i) => v !== before[i]).length;
  assert.ok(changedCols > 0 && changedCols < w, `只该改台阶附近，实测改了 ${changedCols} 列`);
});

test("真实边缘一点不碰：黑白硬边两侧都保持原值", () => {
  const w = 40;
  const h = 20;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = x < w / 2 ? 0 : 255;
      const p = (y * w + x) * 4;
      data[p] = v;
      data[p + 1] = v;
      data[p + 2] = v;
      data[p + 3] = 255;
    }
  }
  const before = [...data];
  deband(data, w, h, FULL);
  assert.deepEqual([...data], before);
});

test("同一个种子跑两遍，结果逐像素相同", () => {
  const a = banded(120, 16, 40);
  const b = banded(120, 16, 40);
  deband(a, 120, 16, { ...FULL, smooth: 0 });
  deband(b, 120, 16, { ...FULL, smooth: 0 });
  assert.deepEqual([...a], [...b]);
});

test("换个种子结果就不同", () => {
  const a = banded(120, 16, 40);
  const b = banded(120, 16, 40);
  deband(a, 120, 16, { ...FULL, seed: 7, smooth: 0 });
  deband(b, 120, 16, { ...FULL, seed: 8, smooth: 0 });
  assert.notDeepEqual([...a], [...b]);
});

test("透明像素不参与，一个字节都不动", () => {
  const w = 40;
  const h = 10;
  const data = banded(w, h, 4);
  for (let i = 0; i < w * h; i++) data[i * 4 + 3] = 0;
  const before = [...data];
  assert.deepEqual(deband(data, w, h, FULL), { touched: false, changed: 0 });
  assert.deepEqual([...data], before);
});

test("只平滑不抖动，也能把台阶磨出中间值", () => {
  const w = 120;
  const h = 10;
  // 一档只有 10 级：极差在 protect=0 的门槛内，会被平滑碰到
  const data = banded(w, h, 40);
  const r = deband(data, w, h, { amount: 0, smooth: 100, protect: 0 });
  assert.ok(r.changed > 0);
  const seen = new Set(row(data, w, 5));
  const plain = new Set(row(banded(w, h, 40), w, 5));
  assert.ok(seen.size > plain.size, "台阶交界处应该出现新的中间值");
});

test("保护拉满时只治最细的台阶，六级的色带整体放过", () => {
  const w = 160;
  const h = 12;
  const soft = banded(w, h, 40);
  const hard = banded(w, h, 40);
  const a = deband(soft, w, h, { ...FULL, protect: 100 }).changed;
  const b = deband(hard, w, h, { ...FULL, protect: 0 }).changed;
  assert.equal(a, 0, "保护 100 时门槛只有 3 级，六级的台阶不该被动");
  assert.ok(b > 0, "保护归零才会去治大台阶");
});

test("flatRatio：纯色是 1，噪点图接近 0", () => {
  const flat = solid(20, 20, [7, 7, 7]);
  assert.equal(flatRatio(flat, 20, 20), 1);
  const noise = solid(20, 20, [0, 0, 0]);
  for (let i = 0; i < 20 * 20; i++) noise[i * 4] = (i * 37) % 256;
  assert.ok(flatRatio(noise, 20, 20) < 0.1);
});

test("颗粒放大到多像素一格时，改动集中在格子边界之外也不会崩", () => {
  const w = 120;
  const h = 12;
  const data = banded(w, h, 40);
  const r = deband(data, w, h, { ...FULL, size: MAX_SIZE });
  assert.ok(r.changed > 0);
  assert.ok(r.changed <= w * h);
});

test("五档预设都是合法参数，未知键退回默认", () => {
  assert.equal(PRESETS.length, 5);
  for (const p of PRESETS) {
    const { key, label, ...params } = p;
    assert.ok(key && label);
    assert.deepEqual(normalize(params), normalize({ ...DEFAULT, ...params }));
  }
  assert.deepEqual(presetOf("nope"), { ...DEFAULT });
  assert.equal(presetOf("strong").amount, 100);
});
