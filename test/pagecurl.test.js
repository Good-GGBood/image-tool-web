import test from "node:test";
import assert from "node:assert/strict";

import { DEFAULT, CORNERS, MAX_SIZE, normalize, isIdentity, foldOf, pageCurl } from "../src/core/pagecurl.js";

const W = 200;
const H = 200;

function solid(w, h, rgb) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    d[i * 4] = rgb[0];
    d[i * 4 + 1] = rgb[1];
    d[i * 4 + 2] = rgb[2];
    d[i * 4 + 3] = 255;
  }
  return d;
}

function at(d, w, x, y) {
  const i = (y * w + x) * 4;
  return [d[i], d[i + 1], d[i + 2], d[i + 3]];
}

function put(d, w, x, y, rgb) {
  const i = (y * w + x) * 4;
  d[i] = rgb[0];
  d[i + 1] = rgb[1];
  d[i + 2] = rgb[2];
  d[i + 3] = 255;
}

test("默认参数是一份完整配置", () => {
  assert.equal(DEFAULT.corner, "tr");
  for (const key of ["size", "lift", "shade"]) assert.equal(typeof DEFAULT[key], "number");
  assert.match(DEFAULT.back, /^#[0-9a-f]{6}$/i);
  assert.equal(CORNERS.length, 4);
});

test("normalize 夹住越界值、坏值回落", () => {
  const o = normalize({ size: 999, lift: -5, shade: "abc", back: "  ", corner: "xx" });
  assert.equal(o.size, MAX_SIZE);
  assert.equal(o.lift, 0);
  assert.equal(o.shade, DEFAULT.shade);
  assert.equal(o.back, DEFAULT.back);
  assert.equal(o.corner, "tr");
});

test("normalize 把空串当没给，不当 0", () => {
  const o = normalize({ size: "", lift: "", shade: "" });
  assert.equal(o.size, DEFAULT.size);
  assert.equal(o.lift, DEFAULT.lift);
  assert.equal(o.shade, DEFAULT.shade);
});

test("size 为 0 就不干活", () => {
  assert.equal(isIdentity({ size: 0 }), true);
  assert.equal(isIdentity({ size: 1 }), true);
  assert.equal(isIdentity({ size: 2 }), false);
  assert.equal(isIdentity(null), true, "没给参数时按默认值走，默认是不折");
  assert.equal(DEFAULT.size, 0, "默认尺寸必须是 0：折角是要主动做的动作");
});

test("默认状态折不动任何像素", () => {
  const W = 40;
  const H = 30;
  const d = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    d[i * 4] = 40;
    d[i * 4 + 1] = 90;
    d[i * 4 + 2] = 160;
    d[i * 4 + 3] = 255;
  }
  const before = d.slice();
  const r = pageCurl(d, W, H, { ...DEFAULT });
  assert.equal(r.touched, false, "用默认配置调一次不该改任何像素");
  assert.deepEqual(Array.from(d), Array.from(before));
});

test("foldOf 按短边算折角边长，抬起越多折片盖得越少", () => {
  const flat = foldOf(400, 200, { size: 18, lift: 0 });
  assert.equal(flat.L, 36, "短边 200 的 18%");
  assert.ok(Math.abs(flat.apex - 36 * Math.SQRT1_2) < 1e-9);
  const lifted = foldOf(400, 200, { size: 18, lift: 100 });
  assert.ok(lifted.cover < flat.cover * 0.3);
  assert.deepEqual(foldOf(400, 200, { size: 18 }).corner, "tr");
});

test("折角让出来的那块变成纸背色，且不透明", () => {
  const d = solid(W, H, [30, 60, 90]);
  pageCurl(d, W, H, { size: 18, lift: 45, shade: 0, back: "#ffffff", corner: "tr" });
  assert.deepEqual(at(d, W, W - 1, 0), [255, 255, 255, 255]);
  assert.deepEqual(at(d, W, W - 2, 1), [255, 255, 255, 255]);
});

test("折片取的是折线另一侧的镜像像素", () => {
  const d = solid(W, H, [30, 60, 90]);
  // 折角边长 36：规范坐标里折角在右上。折片上的 (170,29) 应该翻到 (193,6) 取样。
  put(d, W, 193, 6, [0, 255, 0]);
  pageCurl(d, W, H, { size: 18, lift: 45, shade: 0, back: "#ffffff", corner: "tr" });
  const got = at(d, W, 170, 29);
  assert.ok(got[1] > 200 && got[0] < 60, `折片应取到绿色源像素，实际 ${got}`);
});

test("阴影强度 0 时折片不压暗", () => {
  const d = solid(W, H, [200, 200, 200]);
  pageCurl(d, W, H, { size: 18, lift: 0, shade: 0, corner: "tr" });
  const got = at(d, W, 170, 29);
  assert.ok(Math.abs(got[0] - 200) <= 1, `应为原亮度，实际 ${got[0]}`);
});

test("阴影强度越大越暗", () => {
  const base = solid(W, H, [200, 200, 200]);
  const soft = new Uint8ClampedArray(base);
  pageCurl(soft, W, H, { size: 18, lift: 0, shade: 20, corner: "tr" });
  const hard = new Uint8ClampedArray(base);
  pageCurl(hard, W, H, { size: 18, lift: 0, shade: 100, corner: "tr" });
  assert.ok(at(hard, W, 175, 32)[0] < at(soft, W, 175, 32)[0]);
});

test("四角各自折在自己的角上，对角一点不动", () => {
  const cases = [
    ["tr", [W - 1, 0], [0, H - 1]],
    ["tl", [0, 0], [W - 1, H - 1]],
    ["br", [W - 1, H - 1], [0, 0]],
    ["bl", [0, H - 1], [W - 1, 0]],
  ];
  for (const [corner, folded, intact] of cases) {
    const d = solid(W, H, [30, 60, 90]);
    const r = pageCurl(d, W, H, { size: 18, lift: 45, shade: 0, back: "#ffffff", corner });
    assert.equal(r.touched, true, corner);
    assert.deepEqual(at(d, W, folded[0], folded[1]), [255, 255, 255, 255], `${corner} 该角应折起`);
    assert.deepEqual(at(d, W, intact[0], intact[1]), [30, 60, 90, 255], `${corner} 对角不该动`);
  }
});

test("抬起 100 时折片只剩一小截，远处保持原样", () => {
  const d = solid(W, H, [30, 60, 90]);
  pageCurl(d, W, H, { size: 18, lift: 100, shade: 0, corner: "tr" });
  // 规范坐标 (170,36)：d ≈ 21，远超过 cover + 阴影带（≈ 12），应该一点没动。
  assert.deepEqual(at(d, W, 170, 36), [30, 60, 90, 255]);
});

test("小图与空数据不崩", () => {
  assert.equal(pageCurl(new Uint8ClampedArray(0), 0, 0, { size: 18 }).touched, false);
  assert.equal(pageCurl(new Uint8ClampedArray(4), 1, 1, { size: 18 }).touched, false);
  assert.equal(pageCurl(new Uint8ClampedArray(4), 2, 2, { size: 18 }).touched, false, "数据不够也当没图");
});

test("短边很小时折角边长不会超过画面", () => {
  const small = foldOf(10, 10, { size: 60 });
  assert.ok(small.L <= 9, `L = ${small.L}`);
  const d = solid(10, 10, [30, 60, 90]);
  assert.equal(pageCurl(d, 10, 10, { size: 60, corner: "br" }).touched, true);
});

test("三段尺寸都能用（三位十六进制也认）", () => {
  const d = solid(W, H, [30, 60, 90]);
  pageCurl(d, W, H, { size: 18, shade: 0, back: "#0f0", corner: "tl" });
  assert.deepEqual(at(d, W, 0, 0), [0, 255, 0, 255]);
});
