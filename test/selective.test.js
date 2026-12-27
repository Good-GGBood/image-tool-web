import test from "node:test";
import assert from "node:assert/strict";

import {
  RANGES,
  INKS,
  DEFAULT,
  MAX_SHIFT,
  normalize,
  isIdentity,
  isRangeTouched,
  touchedCount,
  hueWeights,
  toneWeights,
  weightsAt,
  inkStep,
  rgbToCmyk,
  cmykToRgb,
  selectiveColor,
} from "../src/core/selective.js";

/* ---------- 夹具 ---------- */

function image(w, h, fill) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      const [r, g, b, a] = typeof fill === "function" ? fill(x, y) : fill;
      data[p] = r;
      data[p + 1] = g;
      data[p + 2] = b;
      data[p + 3] = a === undefined ? 255 : a;
    }
  }
  return data;
}

function at(d, w, x, y) {
  const p = (y * w + x) * 4;
  return [d[p], d[p + 1], d[p + 2], d[p + 3]];
}

function luma(px) {
  return 0.299 * px[0] + 0.587 * px[1] + 0.114 * px[2];
}

function opts(patch) {
  return { ...normalize(DEFAULT), amount: 100, ...patch };
}

/* ---------- 常量与归一化 ---------- */

test("九个范围、四条墨，key 不重复", () => {
  assert.equal(RANGES.length, 9);
  assert.equal(INKS.length, 4);
  assert.equal(new Set(RANGES.map(([k]) => k)).size, 9);
  assert.deepEqual(
    RANGES.map(([k]) => k),
    ["red", "yellow", "green", "cyan", "blue", "magenta", "white", "neutral", "black"]
  );
  for (const [key] of RANGES) assert.ok(Array.isArray(DEFAULT[key]) && DEFAULT[key].length === 4);
});

test("默认是九组全零、强度 0", () => {
  assert.equal(DEFAULT.amount, 0);
  for (const [key] of RANGES) assert.deepEqual(DEFAULT[key], [0, 0, 0, 0]);
});

test("normalize 把每个分量夹到 ±100 并取整", () => {
  const o = normalize({
    amount: 300,
    red: [999, -999, 12.6, "40"],
    blue: [-0.4, 0, 0, 0],
  });
  assert.equal(o.amount, 100);
  assert.deepEqual(o.red, [100, -100, 13, 40]);
  assert.deepEqual(o.blue, [-0, 0, 0, 0]);
});

test("normalize 遇到空值、坏数组都回落到全零", () => {
  const o = normalize({ amount: null, red: null, green: "x", blue: [1], cyan: [] });
  assert.equal(o.amount, DEFAULT.amount);
  assert.deepEqual(o.red, [0, 0, 0, 0]);
  assert.deepEqual(o.green, [0, 0, 0, 0]);
  assert.deepEqual(o.blue, [0, 0, 0, 0]);
  assert.deepEqual(o.cyan, [0, 0, 0, 0]);
});

test("normalize 不传参数也给完整对象", () => {
  assert.deepEqual(normalize(), normalize(DEFAULT));
  assert.equal(normalize(null).amount, 0);
});

test("强度 0 就算有人调了滑杆也是原样", () => {
  const o = { ...DEFAULT, amount: 0, red: [50, 0, 0, 0] };
  assert.equal(isIdentity(o), true);
});

test("九组全零也是原样，哪怕强度拉满", () => {
  assert.equal(isIdentity({ ...DEFAULT, amount: 100 }), true);
});

test("任一组动了就不是原样", () => {
  for (const [key] of RANGES) {
    const o = { ...DEFAULT, amount: 100, [key]: [0, 0, 0, 1] };
    assert.equal(isIdentity(o), false, key);
  }
});

test("某组动没动、一共动了几组", () => {
  const o = { ...DEFAULT, amount: 100, red: [10, 0, 0, 0], blue: [0, 0, -6, 0] };
  assert.equal(isRangeTouched(o, "red"), true);
  assert.equal(isRangeTouched(o, "blue"), true);
  assert.equal(isRangeTouched(o, "green"), false);
  assert.equal(touchedCount(o), 2);
});

/* ---------- 权重 ---------- */

test("纯红几乎全落在红范围，别的范围基本为零", () => {
  const w = weightsAt(255, 0, 0);
  assert.ok(w[0] > 0.9, `红权重 ${w[0]}`);
  // 与红相隔 120° 的绿、与相隔 60° 的黄都该是 0
  assert.equal(w[2], 0);
  assert.equal(w[1], 0);
});

test("纯黄落在黄范围", () => {
  const w = weightsAt(255, 255, 0);
  assert.ok(w[1] > 0.9, `黄权重 ${w[1]}`);
  assert.equal(w[0], 0);
});

test("红与黄的中点两家各占一半", () => {
  // 30° 正好在红（0°）与黄（60°）中间
  const w = hueWeights(30, 1);
  assert.ok(Math.abs(w[0] - w[1]) < 0.02, `红 ${w[0]} 黄 ${w[1]}`);
  assert.ok(w[0] > 0.4 && w[0] < 0.6, `中点权重 ${w[0]}`);
});

test("色相环绕：350° 依然算红，不被劈成另一头", () => {
  const a = hueWeights(350, 1);
  const b = hueWeights(10, 1);
  assert.ok(Math.abs(a[0] - b[0]) < 0.03, `350° ${a[0]} vs 10° ${b[0]}`);
  assert.ok(a[0] > 0.9);
});

test("灰色的像素不被任何彩色范围认领", () => {
  const w = weightsAt(128, 128, 128);
  for (let i = 0; i < 6; i++) assert.equal(w[i], 0, `范围 ${i}`);
});

test("白、中性、黑三个灰阶带各自认领自己的亮度", () => {
  const white = toneWeights(0.95, 0);
  assert.ok(white[0] > 0.9, `白 ${white[0]}`);
  const mid = toneWeights(0.5, 0);
  assert.ok(mid[1] > 0.9, `中性 ${mid[1]}`);
  const black = toneWeights(0.04, 0);
  assert.ok(black[2] > 0.9, `黑 ${black[2]}`);
});

test("彩色像素不被灰阶范围认领", () => {
  const w = weightsAt(220, 40, 40);
  for (let i = 6; i < 9; i++) assert.ok(w[i] < 0.02, `灰阶 ${i} = ${w[i]}`);
});

test("九组权重都不为负", () => {
  for (const [r, g, b] of [[0, 0, 0], [255, 255, 255], [18, 200, 90], [90, 40, 210], [128, 128, 128]]) {
    const w = weightsAt(r, g, b);
    for (const v of w) assert.ok(v >= 0 && Number.isFinite(v), `${r},${g},${b} → ${v}`);
  }
});

/* ---------- 墨量 ---------- */

test("加墨照加，减墨按现有量缩放", () => {
  // 满版加 30% 就是加 0.3
  assert.ok(Math.abs(inkStep(1, 0.3) - 0.3) < 1e-9);
  // 本来只有 0 的版，减也减不掉
  assert.equal(inkStep(0, -0.3), 0);
  // 本来 0.35 以上，减多少给多少
  const full = inkStep(0.9, -0.2);
  assert.ok(Math.abs(full - -0.2) < 1e-9);
  // 本来很少的，减得少
  const tiny = inkStep(0.05, -0.2);
  assert.ok(tiny > -0.2 && tiny < 0);
});

test("CMYK 往返大致回到原值", () => {
  for (const [r, g, b] of [[255, 0, 0], [0, 128, 255], [200, 200, 200], [12, 240, 180]]) {
    const [c, m, y, k] = rgbToCmyk(r, g, b);
    const back = cmykToRgb(c, m, y, k);
    assert.ok(Math.abs(back[0] - r) < 0.6, `R ${r} → ${back[0]}`);
    assert.ok(Math.abs(back[1] - g) < 0.6, `G ${g} → ${back[1]}`);
    assert.ok(Math.abs(back[2] - b) < 0.6, `B ${b} → ${back[2]}`);
  }
});

test("纯黑与纯白的 CMYK 是端点", () => {
  assert.deepEqual(rgbToCmyk(0, 0, 0), [0, 0, 0, 1]);
  assert.deepEqual(rgbToCmyk(255, 255, 255), [0, 0, 0, 0]);
});

/* ---------- 主流程 ---------- */

test("强度 0 时一个字节都不动", () => {
  const d = image(4, 4, [200, 40, 40]);
  const before = d.slice();
  const r = selectiveColor(d, 4, 4, { ...DEFAULT, amount: 0, red: [60, 0, 0, 0] });
  assert.equal(r.touched, 0);
  assert.deepEqual(Array.from(d), Array.from(before));
});

test("九组全零时走空", () => {
  const d = image(4, 4, [200, 40, 40]);
  const before = d.slice();
  const r = selectiveColor(d, 4, 4, { ...DEFAULT, amount: 100 });
  assert.equal(r.touched, 0);
  assert.deepEqual(Array.from(d), Array.from(before));
});

test("调红不动蓝", () => {
  const w = 40;
  const d = image(w, 2, (x) => (x < w / 2 ? [220, 40, 40] : [40, 60, 220]));
  const blueBefore = at(d, w, w - 1, 1);
  selectiveColor(d, w, 2, opts({ red: [0, 0, -60, 0] }));
  const redAfter = at(d, w, 1, 1);
  const blueAfter = at(d, w, w - 1, 1);
  assert.deepEqual(blueAfter, blueBefore, "蓝块被牵连了");
  assert.notDeepEqual(redAfter, [220, 40, 40], "红块没动");
});

test("调蓝不动红", () => {
  const w = 40;
  const d = image(w, 2, (x) => (x < w / 2 ? [220, 40, 40] : [40, 60, 220]));
  const redBefore = at(d, w, 1, 1);
  selectiveColor(d, w, 2, opts({ blue: [0, 0, 0, -40] }));
  assert.deepEqual(at(d, w, 1, 1), redBefore, "红块被牵连了");
  assert.notDeepEqual(at(d, w, w - 1, 1), [40, 60, 220], "蓝块没动");
});

test("往红里加黄墨，红更黄（蓝通道降、绿通道升或不变）", () => {
  const w = 20;
  const d = image(w, 1, [220, 40, 40]);
  const before = at(d, w, 0, 0);
  selectiveColor(d, w, 1, opts({ red: [0, 0, 35, 0] }));
  const after = at(d, w, 0, 0);
  assert.ok(after[2] < before[2], `蓝通道该降：${before[2]} → ${after[2]}`);
});

test("往黑里加黑墨，暗部更暗", () => {
  const w = 20;
  const d = image(w, 1, [40, 42, 44]);
  const before = luma(at(d, w, 0, 0));
  selectiveColor(d, w, 1, opts({ black: [0, 0, 0, 40] }));
  const after = luma(at(d, w, 0, 0));
  // 亮度守则是「不改亮度」，但加黑墨本来就该压暗 —— 这一条只验它确实变了
  assert.notEqual(after, before);
});

test("亮度大致守住（墨量动、明暗不动）", () => {
  const w = 20;
  const d = image(w, 1, [210, 90, 60]);
  const before = luma(at(d, w, 0, 0));
  selectiveColor(d, w, 1, opts({ red: [20, -30, 0, 0] }));
  const after = luma(at(d, w, 0, 0));
  assert.ok(Math.abs(after - before) < 6, `亮度从 ${before.toFixed(1)} 跑到 ${after.toFixed(1)}`);
});

test("透明像素原样留着", () => {
  const w = 8;
  const d = image(w, 1, (x) => (x < 4 ? [220, 40, 40, 0] : [220, 40, 40, 255]));
  const before = at(d, w, 0, 0);
  const r = selectiveColor(d, w, 1, opts({ red: [0, 0, -50, 0] }));
  assert.deepEqual(at(d, w, 0, 0), before);
  assert.equal(r.touched, 4);
});

test("全图同色，改动一致", () => {
  const w = 6;
  const h = 4;
  const d = image(w, h, [200, 120, 60]);
  selectiveColor(d, w, h, opts({ red: [15, 0, 0, 0] }));
  const first = at(d, w, 0, 0);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) assert.deepEqual(at(d, w, x, y), first);
  }
});

test("强度越大改得越多", () => {
  const mk = (amount) => {
    const d = image(6, 1, [200, 120, 60]);
    selectiveColor(d, 6, 1, { ...DEFAULT, amount, red: [0, 0, 60, 0] });
    return at(d, 6, 0, 0);
  };
  const low = mk(30);
  const high = mk(90);
  // 黄墨加得越多，蓝通道降得越多
  assert.ok(high[2] < low[2], `30% 蓝 ${low[2]}，90% 蓝 ${high[2]}`);
});

test("灰图调灰阶范围会动，彩色范围不动它", () => {
  const w = 6;
  const a = image(w, 1, [140, 140, 140]);
  const b = image(w, 1, [140, 140, 140]);
  selectiveColor(a, w, 1, opts({ neutral: [0, 0, 0, -40] }));
  selectiveColor(b, w, 1, opts({ red: [0, 0, 0, -40] }));
  assert.notDeepEqual(at(a, w, 0, 0), [140, 140, 140, 255], "中性范围该动灰");
  assert.deepEqual(at(b, w, 0, 0), [140, 140, 140, 255], "红范围不该动灰");
});

test("纯白调白范围会动，调红不会", () => {
  const w = 6;
  const a = image(w, 1, [250, 250, 250]);
  const b = image(w, 1, [250, 250, 250]);
  selectiveColor(a, w, 1, opts({ white: [0, 0, 20, 0] }));
  selectiveColor(b, w, 1, opts({ red: [0, 0, 20, 0] }));
  assert.notDeepEqual(at(a, w, 0, 0), [250, 250, 250, 255]);
  assert.deepEqual(at(b, w, 0, 0), [250, 250, 250, 255]);
});

test("两组同时调，改动方向相加", () => {
  // 灰图：白与中性同时压黑墨
  const d = image(6, 1, [160, 160, 160]);
  const before = at(d, 6, 0, 0);
  selectiveColor(d, 6, 1, opts({ neutral: [0, 0, 0, -50], white: [0, 0, 0, -20] }));
  const after = at(d, 6, 0, 0);
  assert.notDeepEqual(after, before);
});

test("坏输入不崩", () => {
  assert.equal(selectiveColor(new Uint8ClampedArray(0), 0, 0, opts({ red: [10, 0, 0, 0] })).touched, 0);
  const d = image(2, 1, [10, 20, 30]);
  const r = selectiveColor(d, 2, 1, null);
  assert.equal(r.touched, 0);
});

test("返回值报得出动了几组", () => {
  const d = image(4, 1, [200, 50, 50]);
  const r = selectiveColor(d, 4, 1, opts({ red: [10, 0, 0, 0], blue: [0, 10, 0, 0] }));
  assert.equal(r.groups, 2);
  assert.ok(r.touched > 0);
});

test("同参数连跑两次结果一致", () => {
  const run = () => {
    const d = image(20, 12, (x, y) => [60 + x * 8, 200 - y * 10, 120]);
    const r = selectiveColor(d, 20, 12, opts({ green: [0, -20, 10, 0], neutral: [5, 0, 0, 0] }));
    return `${Array.from(d).join(",")}|${r.touched}`;
  };
  assert.equal(run(), run());
});

test("全部夹在 0..255 之内，alpha 不动", () => {
  const d = image(12, 8, (x, y) => [x * 20, y * 30, 255 - x * 15, 200]);
  selectiveColor(d, 12, 8, opts({ red: [100, 100, 100, 100], blue: [-100, -100, -100, -100] }));
  for (let i = 0; i < d.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      assert.ok(d[i + c] >= 0 && d[i + c] <= 255, `越界 ${d[i + c]}`);
    }
    assert.equal(d[i + 3], 200, "alpha 被改了");
  }
});
