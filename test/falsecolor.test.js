import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT,
  IRE_BANDS,
  MAX_GAMMA,
  MIN_GAMMA,
  MODES,
  bandOf,
  colorOf,
  falsecolor,
  isIdentity,
  lumaOf,
  normalize,
  rampAt,
} from "../src/core/falsecolor.js";

function makeImage(w, h, fn) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const [r, g, b, a = 255] = fn(x, y);
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = a;
    }
  }
  return data;
}

const px = (d, i) => [d[i * 4], d[i * 4 + 1], d[i * 4 + 2], d[i * 4 + 3]];
const meanDelta = (a, b) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) if (i % 4 !== 3) s += Math.abs(a[i] - b[i]);
  return s / (a.length * 0.75);
};

test("DEFAULT 的强度是 0 —— 不给参数就不该改任何东西", () => {
  assert.equal(DEFAULT.strength, 0);
  assert.equal(isIdentity(null), true);
  assert.equal(isIdentity({}), true);
  assert.equal(isIdentity(undefined), true);
});

test("normalize 夹值、坏输入回落到默认", () => {
  const o = normalize({ mode: "iron", strength: 400, gamma: -20 });
  assert.equal(o.mode, "iron");
  assert.equal(o.strength, 100);
  assert.equal(o.gamma, MIN_GAMMA);
  assert.equal(normalize({ strength: -5 }).strength, 0);
  assert.equal(normalize({ gamma: 9999 }).gamma, MAX_GAMMA);
  assert.equal(normalize({}).mode, DEFAULT.mode);
  assert.equal(normalize({ mode: "nope" }).mode, DEFAULT.mode);
  assert.equal(normalize({ strength: "abc" }).strength, 0);
  assert.equal(normalize({ strength: "" }).strength, 0);
  assert.equal(normalize(undefined).gamma, 100);
});

test("强度非零就不是恒等，模式变了强度还是 0 也算恒等", () => {
  assert.equal(isIdentity({ strength: 1 }), false);
  assert.equal(isIdentity({ mode: "iron", strength: 0 }), true);
  assert.equal(isIdentity({ mode: "iron", strength: 60 }), false);
});

test("亮度按 Rec.709 权重：纯绿比纯红亮，纯蓝最暗", () => {
  assert.equal(Math.round(lumaOf(255, 255, 255) * 255), 255);
  assert.equal(lumaOf(0, 0, 0), 0);
  assert.ok(lumaOf(0, 255, 0) > lumaOf(255, 0, 0));
  assert.ok(lumaOf(255, 0, 0) > lumaOf(0, 0, 255));
  assert.ok(Math.abs(lumaOf(128, 128, 128) - 128 / 255) < 1e-9);
});

test("曝光分区是八档硬台阶，亮度落在同一档里颜色完全相同", () => {
  assert.equal(IRE_BANDS.length, 8);
  // 第 0 档横跨 0–32，取 4 与 30 两处，颜色必须一模一样
  const a = colorOf(4 / 255, "ire");
  const b = colorOf(30 / 255, "ire");
  assert.deepEqual(a, b);
  // 跨档就换色
  const c = colorOf(40 / 255, "ire");
  assert.notDeepEqual(a, c);
});

test("bandOf 单调不减，覆盖 0 与 1 两端", () => {
  assert.equal(bandOf(0), 0);
  assert.equal(bandOf(1), 7);
  let prev = -1;
  for (let i = 0; i <= 255; i++) {
    const band = bandOf(i / 255);
    assert.ok(band >= prev);
    prev = band;
  }
});

test("gamma 往大调会整体提亮（同一亮度进更高的档）", () => {
  const l = 90 / 255;
  assert.ok(bandOf(l, 180) >= bandOf(l, 100));
  assert.ok(bandOf(l, 60) <= bandOf(l, 100));
});

test("热成像是平滑渐变，相邻亮度不跳色", () => {
  let worst = 0;
  for (let i = 1; i <= 255; i++) {
    const a = colorOf((i - 1) / 255, "iron");
    const b = colorOf(i / 255, "iron");
    for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(a[c] - b[c]));
  }
  assert.ok(worst < 12, `最大跳变 ${worst}`);
});

test("rampAt 两端与端点色一致，中间单调插值", () => {
  const stops = [
    [0, [0, 0, 0]],
    [1, [100, 200, 300]],
  ];
  assert.deepEqual(rampAt(stops, 0), [0, 0, 0]);
  assert.deepEqual(rampAt(stops, 1), [100, 200, 300]);
  const mid = rampAt(stops, 0.5);
  assert.ok(Math.abs(mid[0] - 50) < 1e-6 && Math.abs(mid[1] - 100) < 1e-6);
  // 越界夹取
  assert.deepEqual(rampAt(stops, -3), [0, 0, 0]);
  assert.deepEqual(rampAt(stops, 9), [100, 200, 300]);
});

test("四种模式都能出颜色，且各模式颜色互不相同", () => {
  const got = MODES.map(([m]) => colorOf(128 / 255, m).map((v) => Math.round(v)));
  assert.equal(got.length, 4);
  for (const c of got) assert.equal(c.length, 3);
  const keys = new Set(got.map((c) => c.join(",")));
  assert.equal(keys.size, 4);
});

test("夜视偏绿：绿通道最大，且暗部接近黑", () => {
  const dark = colorOf(2 / 255, "night");
  const bright = colorOf(250 / 255, "night");
  assert.ok(bright[1] > bright[0] && bright[1] > bright[2]);
  assert.ok(bright[1] > 200);
  assert.ok(dark[1] < 40);
});

test("彩虹模式：暗处偏紫蓝，亮处偏暖（红分量上升）", () => {
  const dark = colorOf(5 / 255, "rainbow");
  const bright = colorOf(250 / 255, "rainbow");
  assert.ok(bright[0] > dark[0]);
  assert.ok(dark[2] > dark[0]);
});

test("强度 0 一个字节都不动", () => {
  const src = makeImage(16, 16, (x, y) => [x * 15, y * 15, 128]);
  const copy = src.slice();
  const res = falsecolor(copy, 16, 16, { mode: "iron", strength: 0 });
  assert.equal(res.touched, 0);
  assert.deepEqual(copy, src);
});

test("强度 100 换成纯伪彩色：同亮度同颜色，与原色无关", () => {
  // 彩色 [200,100,40] 的亮度 ≈117，与中灰 [117,117,117] 一样亮：伪彩后必须几乎相同
  const src = makeImage(2, 1, (x) => (x === 0 ? [200, 100, 40] : [117, 117, 117]));
  falsecolor(src, 2, 1, { mode: "iron", strength: 100 });
  const a = px(src, 0);
  const b = px(src, 1);
  for (let c = 0; c < 3; c++) assert.ok(Math.abs(a[c] - b[c]) < 12, `${c}: ${a[c]} vs ${b[c]}`);
  // 但亮度差得远的一定不同
  const src2 = makeImage(2, 1, (x) => (x === 0 ? [10, 10, 10] : [240, 240, 240]));
  falsecolor(src2, 2, 1, { mode: "iron", strength: 100 });
  assert.ok(Math.abs(px(src2, 0)[1] - px(src2, 1)[1]) > 60);
});

test("强度是混合：50% 的结果落在原色与纯伪彩之间", () => {
  const make = () => makeImage(1, 1, () => [180, 90, 50]);
  const full = make();
  const half = make();
  const orig = make();
  falsecolor(full, 1, 1, { mode: "rainbow", strength: 100 });
  falsecolor(half, 1, 1, { mode: "rainbow", strength: 50 });
  for (let c = 0; c < 3; c++) {
    const lo = Math.min(orig[c], full[c]);
    const hi = Math.max(orig[c], full[c]);
    assert.ok(half[c] >= lo - 1 && half[c] <= hi + 1, `通道 ${c}: ${orig[c]} / ${half[c]} / ${full[c]}`);
  }
});

test("透明像素不动，alpha 全程不改", () => {
  const src = makeImage(4, 4, (x, y) => (x === 0 ? [100, 100, 100, 0] : [100, y * 40, 60, 200]));
  const before = src.slice();
  falsecolor(src, 4, 4, { mode: "iron", strength: 100 });
  for (let i = 0; i < 16; i++) {
    assert.equal(src[i * 4 + 3], before[i * 4 + 3]);
    if (i % 4 === 0) assert.deepEqual(px(src, i), px(before, i));
  }
});

test("曝光分区能一眼分出死黑与死白", () => {
  const src = makeImage(3, 1, (x) => [x * 120, x * 120, x * 120]);
  falsecolor(src, 3, 1, { mode: "ire", strength: 100 });
  const black = px(src, 0);
  const mid = px(src, 1);
  const white = px(src, 2);
  // 档 0 是紫，档 7 是近白
  assert.ok(black[1] < 60 && white[1] > 240);
  assert.ok(black[0] < white[0]);
  assert.ok(meanDelta(black, mid) > 20);
});

test("同参数两次结果完全一致", () => {
  const a = makeImage(8, 8, (x, y) => [x * 30, y * 30, 90]);
  const b = a.slice();
  falsecolor(a, 8, 8, { mode: "rainbow", strength: 70, gamma: 130 });
  falsecolor(b, 8, 8, { mode: "rainbow", strength: 70, gamma: 130 });
  assert.deepEqual(a, b);
});

test("坏数据与空图不崩", () => {
  assert.equal(falsecolor(new Uint8ClampedArray(0), 0, 0, { strength: 50 }).touched, 0);
  assert.equal(falsecolor(new Uint8ClampedArray(4), 2, 2, { strength: 50 }).touched, 0);
  // 1×1 不透明像素：黑进紫出，算改过一个
  const one = new Uint8ClampedArray([0, 0, 0, 255]);
  assert.equal(falsecolor(one, 1, 1, { strength: 50 }).touched, 1);
});

test("常量约定：gamma 区间落在 40–220", () => {
  assert.equal(MIN_GAMMA, 40);
  assert.equal(MAX_GAMMA, 220);
  assert.equal(IRE_BANDS.length, 8);
  assert.equal(MODES.length, 4);
});
