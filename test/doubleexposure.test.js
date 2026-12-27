import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT,
  MODES,
  normalize,
  isIdentity,
  modeOf,
  blendChannel,
  layout,
  doubleExposure,
} from "../src/core/doubleexposure.js";

const px = (arr) => arr.map((v) => Math.round(v * 255));

test("默认不动：不透明度满但没第二张图也恒等", () => {
  assert.equal(isIdentity({ opacity: 0 }), true);
  assert.equal(isIdentity({ opacity: 0.4 }), true);
  assert.equal(isIdentity({ opacity: 1 }), false);
  assert.equal(isIdentity(null), true);
});

test("参数夹回与坏值回落", () => {
  const o = normalize({ mode: "nope", opacity: 400, scale: 5, offsetX: -999, offsetY: 999 });
  assert.equal(o.mode, DEFAULT.mode);
  assert.equal(o.opacity, 100);
  assert.equal(o.scale, 10);
  assert.equal(o.offsetX, -50);
  assert.equal(o.offsetY, 50);
  const bad = normalize({ mode: null, opacity: "", scale: undefined, offsetX: "x" });
  assert.equal(bad.mode, DEFAULT.mode);
  assert.equal(bad.opacity, DEFAULT.opacity);
  assert.equal(bad.scale, DEFAULT.scale);
  assert.equal(bad.offsetX, DEFAULT.offsetX);
});

test("八种模式都在表里，modeOf 能查、未知返回 null", () => {
  assert.equal(MODES.length, 8);
  assert.equal(modeOf("screen").label, "滤色");
  assert.equal(modeOf("nope"), null);
  for (const [key] of MODES) assert.ok(normalize({ mode: key }).mode === key);
});

test("每种模式的数学性质：滤色只变亮、正片叠底只变暗、正常就是替换", () => {
  assert.ok(blendChannel(0.3, 0.3, "screen") > 0.3, "滤色该更亮");
  assert.ok(blendChannel(0.3, 0.3, "multiply") < 0.3, "正片叠底该更暗");
  assert.equal(blendChannel(0.3, 0.7, "normal"), 0.7);
  assert.equal(blendChannel(0.3, 0.7, "lighten"), 0.7);
  assert.equal(blendChannel(0.3, 0.7, "darken"), 0.3);
  assert.ok(Math.abs(blendChannel(0.3, 0.7, "difference") - 0.4) < 1e-9);
});

test("端点锁死：滤色遇 0 不改变、遇白变白；正片叠底遇白不变、遇黑变黑", () => {
  assert.equal(blendChannel(0.42, 0, "screen"), 0.42);
  assert.equal(blendChannel(0.42, 1, "screen"), 1);
  assert.equal(blendChannel(0.42, 1, "multiply"), 0.42);
  assert.equal(blendChannel(0.42, 0, "multiply"), 0);
  assert.equal(blendChannel(0, 0.5, "overlay"), 0);
  assert.equal(blendChannel(1, 0.5, "overlay"), 1);
});

test("叠加模式在底图中灰处退化成线性", () => {
  // a = 0.5 时 2·a·b = b
  assert.ok(Math.abs(blendChannel(0.5, 0.3, "overlay") - 0.3) < 1e-9);
});

test("柔光的两个分支都连续：0.5 附近不跳变", () => {
  const lo = blendChannel(0.6, 0.5 - 1e-6, "softlight");
  const hi = blendChannel(0.6, 0.5 + 1e-6, "softlight");
  assert.ok(Math.abs(lo - hi) < 0.01, `柔光在 b=0.5 处该连续，得到 ${lo} / ${hi}`);
  // b=0.5 时结果应等于底图本身
  assert.ok(Math.abs(blendChannel(0.37, 0.5, "softlight") - 0.37) < 1e-6);
});

test("layout 用 cover 铺满，不拉变形", () => {
  // 400×200 的画，第二张是 100×100 的正方形 → 边长得铺到 400，即 k=4
  const box = layout(100, 100, 400, 200, { scale: 100, offsetX: 0, offsetY: 0 });
  assert.equal(box.dw, 400);
  assert.equal(box.dh, 400);
  assert.equal(box.dx, 0);
  assert.equal(box.dy, -100, "垂直方向居中，上下各裁 100");
});

test("layout 的缩放与位移按百分比算", () => {
  const base = layout(100, 100, 400, 200, { scale: 100 });
  const half = layout(100, 100, 400, 200, { scale: 50 });
  assert.equal(half.dw, base.dw / 2);
  const shifted = layout(100, 100, 400, 200, { offsetX: 10, offsetY: 25 });
  assert.equal(shifted.dx - base.dx, 40, "宽度 400 的 10%");
  assert.equal(shifted.dy - base.dy, 50, "高度 200 的 25%");
});

test("layout 零尺寸返回 null", () => {
  assert.equal(layout(0, 10, 100, 100, DEFAULT), null);
  assert.equal(layout(10, 10, 0, 100, DEFAULT), null);
});

test("实际合成：滤色让整幅变亮，正片叠底让整幅变暗", () => {
  const make = (r, g, b) => new Uint8ClampedArray([r, g, b, 255]);
  const top = new Uint8ClampedArray([128, 128, 128, 255]);
  const a = make(80, 80, 80);
  doubleExposure(a, top, 1, 1, { mode: "screen", opacity: 100 });
  assert.ok(a[0] > 80, `滤色该变亮，得到 ${a[0]}`);
  const b = make(80, 80, 80);
  doubleExposure(b, top, 1, 1, { mode: "multiply", opacity: 100 });
  assert.ok(b[0] < 80, `正片叠底该变暗，得到 ${b[0]}`);
});

test("不透明度是线性混合：50% 落在原值与满值之间", () => {
  const top = new Uint8ClampedArray([0, 0, 0, 255]);
  const full = new Uint8ClampedArray([200, 200, 200, 255]);
  doubleExposure(full, top, 1, 1, { mode: "normal", opacity: 100 });
  const half = new Uint8ClampedArray([200, 200, 200, 255]);
  doubleExposure(half, top, 1, 1, { mode: "normal", opacity: 50 });
  assert.equal(full[0], 0);
  assert.ok(Math.abs(half[0] - 100) <= 1, `该是 100 附近，得到 ${half[0]}`);
});

test("第二张的透明处等于没叠", () => {
  const top = new Uint8ClampedArray([255, 0, 0, 0]);
  const base = new Uint8ClampedArray([40, 60, 80, 255]);
  doubleExposure(base, top, 1, 1, { mode: "normal", opacity: 100 });
  assert.deepEqual(Array.from(base), [40, 60, 80, 255]);
});

test("alpha 不变、透明底图不参与", () => {
  const top = new Uint8ClampedArray([255, 255, 255, 255, 255, 255, 255, 255]);
  const base = new Uint8ClampedArray([40, 60, 80, 0, 100, 100, 100, 128]);
  doubleExposure(base, top, 2, 1, { mode: "normal", opacity: 100 });
  assert.deepEqual(Array.from(base), [40, 60, 80, 0, 255, 255, 255, 128]);
});

test("差值模式可以变暗也可以变亮", () => {
  const top = new Uint8ClampedArray([200, 200, 200, 255, 200, 200, 200, 255]);
  const base = new Uint8ClampedArray([50, 50, 50, 255, 250, 250, 250, 255]);
  doubleExposure(base, top, 2, 1, { mode: "difference", opacity: 100 });
  assert.equal(base[0], 150);
  assert.equal(base[4], 50);
});

test("结果不越界：白叠白仍是 255、黑叠黑仍是 0", () => {
  const top = new Uint8ClampedArray([255, 255, 255, 255]);
  const base = new Uint8ClampedArray([255, 255, 255, 255]);
  doubleExposure(base, top, 1, 1, { mode: "screen", opacity: 100 });
  assert.deepEqual(Array.from(base), [255, 255, 255, 255]);
  const t2 = new Uint8ClampedArray([0, 0, 0, 255]);
  const b2 = new Uint8ClampedArray([0, 0, 0, 255]);
  doubleExposure(b2, t2, 1, 1, { mode: "multiply", opacity: 100 });
  assert.deepEqual(Array.from(b2), [0, 0, 0, 255]);
});

test("两次跑逐字节一致", () => {
  const gen = () => new Uint8ClampedArray([90, 130, 170, 255, 30, 60, 90, 255]);
  const top = new Uint8ClampedArray([200, 180, 60, 255, 10, 240, 120, 200]);
  const a = gen();
  const b = gen();
  const opts = { mode: "softlight", opacity: 70 };
  doubleExposure(a, top, 2, 1, opts);
  doubleExposure(b, top, 2, 1, opts);
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("空数据、零尺寸不崩", () => {
  assert.equal(doubleExposure(new Uint8ClampedArray(0), new Uint8ClampedArray(4), 1, 1, DEFAULT).touched, false);
  assert.equal(doubleExposure(new Uint8ClampedArray(4), new Uint8ClampedArray(4), 0, 0, DEFAULT).touched, false);
  const one = new Uint8ClampedArray([10, 20, 30, 255]);
  assert.equal(doubleExposure(one, new Uint8ClampedArray([200, 200, 200, 255]), 1, 1, { mode: "screen", opacity: 100 }).touched, true);
});

test("px 辅助没被误用：混合结果在 0–255 内", () => {
  for (const [key] of MODES) {
    for (const v of [0, 64, 128, 192, 255]) {
      const base = new Uint8ClampedArray([v, v, v, 255]);
      const top = new Uint8ClampedArray([255 - v, 255 - v, 255 - v, 255]);
      doubleExposure(base, top, 1, 1, { mode: key, opacity: 100 });
      for (let c = 0; c < 3; c++) assert.ok(base[c] >= 0 && base[c] <= 255, `${key} 越界：${base[c]}`);
    }
  }
  assert.deepEqual(px([0.5, 0.25]), [128, 64]);
});
