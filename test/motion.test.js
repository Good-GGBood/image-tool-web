import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  MODES,
  MAX_LENGTH,
  MIN_SAMPLES,
  MAX_SAMPLES,
  normalize,
  isIdentity,
  smearPixels,
  motionBlur,
} from "../src/core/motion.js";

/** 造一张 w×h 的全色图，fn 返回 [r,g,b,a] */
function make(w, h, fn) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const px = fn(x, y);
      data[i] = px[0];
      data[i + 1] = px[1];
      data[i + 2] = px[2];
      data[i + 3] = px.length > 3 ? px[3] : 255;
    }
  }
  return data;
}

function px(data, w, x, y) {
  const i = (y * w + x) * 4;
  return [data[i], data[i + 1], data[i + 2], data[i + 3]];
}

test("默认参数不动像素", () => {
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity(null), true);
  const data = make(8, 8, () => [200, 100, 50]);
  const copy = new Uint8ClampedArray(data);
  const out = motionBlur(data, 8, 8, DEFAULT);
  assert.equal(out.touched, false);
  assert.deepEqual(Array.from(data), Array.from(copy));
});

test("长度夹在 0–100，角度归一化到 0–360", () => {
  assert.equal(normalize({ length: -20 }).length, 0);
  assert.equal(normalize({ length: 999 }).length, MAX_LENGTH);
  assert.equal(normalize({ angle: -90 }).angle, 270);
  assert.equal(normalize({ angle: 450 }).angle, 90);
  assert.equal(normalize({ angle: 360 }).angle, 0);
});

test("采样点数夹在 3–25 并取整", () => {
  assert.equal(normalize({ samples: 1 }).samples, MIN_SAMPLES);
  assert.equal(normalize({ samples: 99 }).samples, MAX_SAMPLES);
  assert.equal(normalize({ samples: 9.4 }).samples, 9);
});

test("坏参数回落到默认值", () => {
  const o = normalize({ angle: null, length: "", mode: "xxx", samples: undefined });
  assert.equal(o.angle, DEFAULT.angle);
  assert.equal(o.length, DEFAULT.length);
  assert.equal(o.mode, DEFAULT.mode);
  assert.equal(o.samples, DEFAULT.samples);
  assert.equal(normalize(null).length, 0);
});

test("拖影模式保留 0–180 的方向差别", () => {
  assert.equal(normalize({ angle: 0, mode: "tail" }).angle, 0);
  assert.equal(normalize({ angle: 180, mode: "tail" }).angle, 180);
});

test("smearPixels 按短边换算", () => {
  const a = smearPixels({ length: 50 }, 400, 100);
  const b = smearPixels({ length: 50 }, 100, 400);
  assert.equal(a, 50);
  assert.equal(b, 50);
  assert.equal(smearPixels({ length: 0 }, 400, 100), 0);
});

test("横向模糊把竖线抹平，竖向不碰", () => {
  // 中间一条竖白线，其余全黑
  const data = make(21, 5, (x) => (x === 10 ? [255, 255, 255] : [0, 0, 0]));
  const out = motionBlur(data, 21, 5, { angle: 0, length: 60, samples: 15 });
  assert.equal(out.touched, true);
  // 原来的纯白线位置变暗（被邻居平均了）
  assert.ok(px(data, 21, 10, 2)[0] < 255);
  // 左右邻居被照亮
  assert.ok(px(data, 21, 8, 2)[0] > 0);
  assert.ok(px(data, 21, 12, 2)[0] > 0);
});

test("横向模糊不改纵向结构", () => {
  // 上半白下半黑，横向拉不该让分界线变模糊
  const data = make(11, 11, (x, y) => (y < 5 ? [255, 255, 255] : [0, 0, 0]));
  motionBlur(data, 11, 11, { angle: 0, length: 80, samples: 11 });
  assert.deepEqual(px(data, 11, 5, 2), [255, 255, 255, 255]);
  assert.deepEqual(px(data, 11, 5, 8), [0, 0, 0, 255]);
});

test("90 度是竖向拉", () => {
  // 短边决定糊多长，图得留够高度，否则 60% 的短边只有几个像素
  const data = make(21, 21, (x, y) => (y === 10 ? [255, 255, 255] : [0, 0, 0]));
  motionBlur(data, 21, 21, { angle: 90, length: 60, samples: 15 });
  assert.ok(px(data, 21, 2, 10)[0] < 255);
  assert.ok(px(data, 21, 2, 5)[0] > 0);
  assert.ok(px(data, 21, 2, 15)[0] > 0);
});

test("两头拉是对称的，拖影只往一边拖", () => {
  const mk = () => make(41, 21, (x) => (x === 20 ? [255, 255, 255] : [0, 0, 0]));
  const both = mk();
  motionBlur(both, 41, 21, { angle: 0, length: 60, mode: "both", samples: 15 });
  const left = px(both, 41, 17, 10)[0];
  const right = px(both, 41, 23, 10)[0];
  assert.ok(Math.abs(left - right) <= 1, `对称性: ${left} vs ${right}`);

  const tail = mk();
  motionBlur(tail, 41, 21, { angle: 0, length: 60, mode: "tail", samples: 15 });
  const tLeft = px(tail, 41, 17, 10)[0];
  const tRight = px(tail, 41, 23, 10)[0];
  // 从 x 往回采样等于"画面内容往正方向走"，所以拖影落在正向那一侧
  assert.equal(tLeft, 0);
  assert.ok(tRight > 0, `拖影方向: 右 ${tRight} 应比左 ${tLeft} 亮`);
});

test("180 度拖影方向与 0 度相反", () => {
  const mk = () => make(41, 21, (x) => (x === 20 ? [255, 255, 255] : [0, 0, 0]));
  const a = mk();
  motionBlur(a, 41, 21, { angle: 0, length: 60, mode: "tail", samples: 15 });
  const b = mk();
  motionBlur(b, 41, 21, { angle: 180, length: 60, mode: "tail", samples: 15 });
  assert.ok(px(a, 41, 23, 10)[0] > px(a, 41, 17, 10)[0]);
  assert.ok(px(b, 41, 17, 10)[0] > px(b, 41, 23, 10)[0]);
});

test("全同色图模糊后不变", () => {
  const data = make(15, 15, () => [77, 88, 99]);
  motionBlur(data, 15, 15, { angle: 37, length: 80, samples: 9 });
  for (let i = 0; i < data.length; i += 4) {
    assert.deepEqual([data[i], data[i + 1], data[i + 2]], [77, 88, 99]);
  }
});

test("透明像素不被涂抹成黑", () => {
  const data = make(21, 5, (x) => (x === 10 ? [255, 0, 0, 255] : [0, 0, 0, 0]));
  motionBlur(data, 21, 5, { angle: 0, length: 60, samples: 15 });
  // 透明处仍是全透明（alpha 0），而不是变成半透明黑
  assert.equal(px(data, 21, 15, 2)[3], 0);
});

test("边缘夹取，不拖出黑边", () => {
  // 全白图：如果按补零采样，左右边缘会被拉暗
  const data = make(21, 5, () => [255, 255, 255]);
  motionBlur(data, 21, 5, { angle: 0, length: 90, samples: 21 });
  assert.deepEqual(px(data, 21, 0, 2), [255, 255, 255, 255]);
  assert.deepEqual(px(data, 21, 20, 2), [255, 255, 255, 255]);
});

test("读写分离：结果不随采样点数单调加速变淡", () => {
  // 原地写会把拖影重复抽样，白线会被拉得比设定长度还长
  const data = make(41, 1, (x) => (x === 20 ? [255, 255, 255] : [0, 0, 0]));
  motionBlur(data, 41, 1, { angle: 0, length: 25, samples: 25 });
  // 长度 25% × 短边 1px ≈ 0.25px，几乎不动 —— 只验证没有被放大成长拖影
  assert.ok(px(data, 41, 20, 0)[0] > 200);
  assert.equal(px(data, 41, 0, 0)[0], 0);
});

test("长度越大抹得越开", () => {
  const mk = () => make(41, 21, (x) => (x === 20 ? [255, 255, 255] : [0, 0, 0]));
  const short = mk();
  motionBlur(short, 41, 21, { angle: 0, length: 20, samples: 9 });
  const long = mk();
  motionBlur(long, 41, 21, { angle: 0, length: 80, samples: 9 });
  assert.ok(px(long, 41, 14, 10)[0] > px(short, 41, 14, 10)[0]);
});

test("斜向模糊同时改变横纵", () => {
  const data = make(21, 21, (x, y) => (x === 10 && y === 10 ? [255, 255, 255] : [0, 0, 0]));
  motionBlur(data, 21, 21, { angle: 45, length: 70, samples: 15 });
  assert.ok(px(data, 21, 7, 7)[0] > 0);
  assert.ok(px(data, 21, 13, 13)[0] > 0);
});

test("返回方向与采样数", () => {
  const data = make(9, 9, () => [10, 20, 30]);
  const out = motionBlur(data, 9, 9, { angle: 0, length: 50, samples: 11 });
  assert.ok(Math.abs(out.dirX - 1) < 1e-9);
  assert.ok(Math.abs(out.dirY) < 1e-9);
  assert.equal(out.taps, 11);
});

test("1×1 与零尺寸不崩", () => {
  const one = make(1, 1, () => [120, 130, 140]);
  assert.equal(motionBlur(one, 1, 1, { length: 50 }).touched, true);
  assert.equal(motionBlur(new Uint8ClampedArray(0), 0, 0, { length: 50 }).touched, false);
});

test("MODES 表可用", () => {
  assert.equal(MODES.length, 2);
  for (const m of MODES) {
    assert.ok(m.key && m.label);
    assert.equal(normalize({ mode: m.key }).mode, m.key);
  }
});
