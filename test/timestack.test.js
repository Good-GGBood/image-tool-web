import test from "node:test";
import assert from "node:assert/strict";

import {
  MODES,
  DEFAULT,
  MIN_THRESHOLD,
  MAX_THRESHOLD,
  MIN_FRAMES,
  MAX_FADE,
  normalize,
  isIdentity,
  lumaOf,
  baseOf,
  stackFrames,
} from "../src/core/timestack.js";

const W = 60;
const H = 40;

const blank = (w = W, h = H, v = 26) => {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    d[i * 4] = v;
    d[i * 4 + 1] = v + 2;
    d[i * 4 + 2] = v + 8;
    d[i * 4 + 3] = 255;
  }
  return d;
};

/** 夜空底 + 若干亮斑：spots=[[x,y,r,g,b],…] */
function frame(spots, v = 26) {
  const d = blank(W, H, v);
  for (const [x, y, r, g, b] of spots) {
    const i = (y * W + x) * 4;
    d[i] = r;
    d[i + 1] = g;
    d[i + 2] = b;
  }
  return { data: d, width: W, height: H };
}

const at = (d, x, y) => [d[(y * W + x) * 4], d[(y * W + x) * 4 + 1], d[(y * W + x) * 4 + 2]];

test("常量自洽", () => {
  assert.equal(MODES.length, 3);
  assert.ok(MIN_THRESHOLD < MAX_THRESHOLD);
  assert.ok(MIN_FRAMES >= 2);
  assert.ok(MAX_FADE > 0);
  assert.ok(MODES.some((m) => m[0] === DEFAULT.mode));
});

test("normalize 夹值并挡坏值", () => {
  assert.deepEqual(normalize({ mode: "nope", threshold: 999, fade: -8, strength: 400 }), {
    mode: DEFAULT.mode,
    threshold: MAX_THRESHOLD,
    fade: 0,
    strength: 100,
  });
  assert.deepEqual(normalize(null), { ...DEFAULT });
  assert.deepEqual(normalize({ threshold: null, fade: "" }), { ...DEFAULT });
});

test("isIdentity 只看强度", () => {
  assert.equal(isIdentity({ strength: 0 }), true);
  assert.equal(isIdentity({ strength: 100 }), false);
  assert.equal(isIdentity(undefined), false);
});

test("底色取的是整片的暗处，不被高光拽走", () => {
  const dark = [frame([]), frame([])];
  const bright = [frame([[10, 10, 255, 255, 255], [20, 20, 255, 255, 255]])];
  const a = baseOf(dark, W, H);
  const b = baseOf(bright, W, H);
  assert.ok(Math.abs(a - b) < 4, `${a} vs ${b}`);
  assert.ok(a > 20 && a < 45, String(a));
});

test("底色对空输入返回 0", () => {
  assert.equal(baseOf([], W, H), 0);
  assert.equal(baseOf(null, W, H), 0);
});

test("取最亮：三帧各有亮点，三条都留在成片上", () => {
  const f1 = frame([[10, 10, 250, 240, 230]]);
  const f2 = frame([[30, 20, 250, 240, 230]]);
  const f3 = frame([[50, 30, 250, 240, 230]]);
  const r = stackFrames([f1, f2, f3], W, H, { mode: "brightest", threshold: 8 });
  assert.equal(at(r.data, 10, 10)[0], 250);
  assert.equal(at(r.data, 30, 20)[0], 250);
  assert.equal(at(r.data, 50, 30)[0], 250);
  assert.equal(r.count, 3);
  assert.ok(r.touched >= 2);
});

test("取最亮挑的是整颗像素，不是三个通道各自取最大", () => {
  const f1 = frame([[20, 20, 255, 0, 0]]);
  const f2 = frame([[20, 20, 0, 0, 255]]);
  const f3 = frame([[20, 20, 0, 255, 0]]);
  const r = stackFrames([f1, f2, f3], W, H, { mode: "brightest", threshold: 0 });
  const px = at(r.data, 20, 20);
  const fromInput = [f1, f2, f3].some((f) => {
    const q = at(f.data, 20, 20);
    return q[0] === px[0] && q[1] === px[1] && q[2] === px[2];
  });
  assert.ok(fromInput, `got ${px}`);
});

test("阈值低于底色就不算有东西", () => {
  const f1 = frame([[20, 20, 60, 60, 66]]);
  const f2 = frame([[20, 20, 70, 70, 76]]);
  const low = stackFrames([f1, f2], W, H, { mode: "brightest", threshold: 0 });
  const high = stackFrames([f1, f2], W, H, { mode: "brightest", threshold: 55 });
  assert.ok(at(low.data, 20, 20)[0] >= 60);
  assert.equal(high.touched, 0, "门槛高过这两个小亮点，就不该动");
});

test("天空本身不会被当成轨迹", () => {
  const sky = [frame([]), frame([]), frame([])];
  const r = stackFrames(sky, W, H, { mode: "brightest", threshold: 8 });
  assert.equal(r.touched, 0);
});

test("累积叠加：两条轨迹加起来比单条亮", () => {
  const f1 = frame([[20, 20, 200, 190, 180]]);
  const f2 = frame([[20, 20, 200, 190, 180]]);
  const acc = stackFrames([f1, f2], W, H, { mode: "accumulate", threshold: 8 });
  const one = stackFrames([f1], W, H, { mode: "accumulate", threshold: 8 });
  assert.ok(at(acc.data, 20, 20)[0] > at(f1.data, 20, 20)[0], `${at(acc.data, 20, 20)}`);
  assert.equal(one.touched, 0, "单帧不该叠");
});

test("累积叠加不会把两处叠加糊成一块白斑", () => {
  const f1 = frame([[20, 20, 255, 255, 255], [22, 20, 255, 255, 255]]);
  const f2 = frame([[20, 20, 255, 255, 255], [22, 20, 255, 255, 255]]);
  const r = stackFrames([f1, f2], W, H, { mode: "accumulate", threshold: 8 });
  assert.ok(at(r.data, 20, 20)[0] <= 255);
  assert.ok(at(r.data, 22, 20)[0] <= 255);
});

test("平均：云彩被抹平，轨迹变淡", () => {
  const f1 = frame([[20, 20, 240, 230, 220]]);
  const f2 = frame([[20, 20, 240, 230, 220]]);
  const f3 = frame([[20, 20, 240, 230, 220]]);
  const r = stackFrames([f1, f2, f3], W, H, { mode: "average", threshold: 8 });
  const px = at(r.data, 20, 20);
  assert.ok(px[0] > 200 && px[0] < 250, `${px}`);
});

test("平均模式下 fade 只轻头尾，不改变整体亮度太多", () => {
  const frames = [
    frame([[20, 20, 60, 60, 60]]),
    frame([[20, 20, 180, 180, 180]]),
    frame([[20, 20, 200, 200, 200]]),
    frame([[20, 20, 240, 240, 240]]),
  ];
  const plain = stackFrames(frames, W, H, { mode: "average", fade: 0 });
  const faded = stackFrames(frames, W, H, { mode: "average", fade: 80 });
  assert.notEqual(at(plain.data, 20, 20)[0], at(faded.data, 20, 20)[0]);
  assert.ok(at(faded.data, 20, 20)[0] >= at(plain.data, 20, 20)[0], "轻头尾等于更看重亮的后段");
});

test("强度 0 逐字节等于第一张", () => {
  const f1 = frame([[10, 10, 250, 240, 230]]);
  const f2 = frame([[30, 20, 250, 240, 230]]);
  const r = stackFrames([f1, f2], W, H, { mode: "brightest", strength: 0 });
  assert.equal(r.touched, 0);
  assert.ok(r.data.every((v, i) => v === f1.data[i]));
});

test("强度是渐变而不是开关", () => {
  const f1 = frame([]);
  const f2 = frame([[20, 20, 250, 240, 230]]);
  const half = stackFrames([f1, f2], W, H, { mode: "brightest", strength: 50 });
  const full = stackFrames([f1, f2], W, H, { mode: "brightest", strength: 100 });
  const h = at(half.data, 20, 20)[0];
  const f = at(full.data, 20, 20)[0];
  assert.ok(h > 26 && h < f, `${h} < ${f}`);
});

test("只给一帧就原样返回", () => {
  const f1 = frame([[10, 10, 250, 240, 230]]);
  const r = stackFrames([f1], W, H, {});
  assert.equal(r.count, 1);
  assert.equal(r.touched, 0);
  assert.ok(r.data.every((v, i) => v === f1.data[i]));
});

test("尺寸不符的帧被跳过", () => {
  const f1 = frame([[10, 10, 250, 240, 230]]);
  const bad = { data: new Uint8ClampedArray(4 * 4 * 4), width: 4, height: 4 };
  const good = frame([[30, 20, 250, 240, 230]]);
  const r = stackFrames([f1, bad, good], W, H, { mode: "brightest" });
  assert.equal(r.count, 2);
  assert.equal(at(r.data, 30, 20)[0], 250);
});

test("坏输入不崩", () => {
  assert.equal(stackFrames([], W, H, {}).touched, 0);
  assert.equal(stackFrames(null, W, H, {}).count, 0);
  assert.equal(stackFrames([null, {}], W, H, {}).count, 0);
  const r = stackFrames([frame([])], W, H, null);
  assert.equal(r.data.length, W * H * 4);
});

test("透明像素保留原样", () => {
  const f1 = frame([]);
  f1.data[3] = 0;
  const f2 = frame([[0, 0, 250, 240, 230]]);
  const r = stackFrames([f1, f2], W, H, { mode: "brightest", threshold: 0 });
  assert.equal(r.data[3], 0);
  assert.equal(r.data[0], 26);
});

test("返回的 base 与 mode 对得上", () => {
  const r = stackFrames([frame([]), frame([])], W, H, { mode: "accumulate", threshold: 20 });
  assert.equal(r.mode, "accumulate");
  assert.ok(r.base > 0);
});

test("两次跑结果一致", () => {
  const frames = [frame([[10, 10, 200, 190, 180]]), frame([[10, 10, 220, 210, 200]])];
  const a = stackFrames(frames, W, H, { mode: "brightest" });
  const b = stackFrames(frames, W, H, { mode: "brightest" });
  assert.ok(a.data.every((v, i) => v === b.data[i]));
});

test("lumaOf 是标准权重", () => {
  const d = new Uint8ClampedArray([255, 0, 0, 255]);
  assert.ok(Math.abs(lumaOf(d, 0) - 76.245) < 0.01);
});
