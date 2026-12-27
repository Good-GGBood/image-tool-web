// 只测纯几何逻辑：transform.js 不碰 DOM，可以直接在 Node 里跑。
// 运行：npm test

import test from "node:test";
import assert from "node:assert/strict";
import {
  createState,
  outputSize,
  rotatedSize,
  rectToSource,
  sourceRectToOutput,
  outputToSource,
} from "../src/core/transform.js";

const ROTATIONS = [0, 90, 180, 270];

test("createState 把整图作为裁剪区", () => {
  const s = createState(3000, 2000);
  assert.deepEqual(s.crop, { x: 0, y: 0, w: 3000, h: 2000 });
  assert.equal(s.rotate, 0);
  assert.equal(s.flipH, false);
  assert.equal(s.resize, null);
});

test("rotatedSize 在 90/270 交换宽高", () => {
  assert.deepEqual(rotatedSize(3000, 2000, 0), [3000, 2000]);
  assert.deepEqual(rotatedSize(3000, 2000, 90), [2000, 3000]);
  assert.deepEqual(rotatedSize(3000, 2000, 180), [3000, 2000]);
  assert.deepEqual(rotatedSize(3000, 2000, 270), [2000, 3000]);
});

test("outputSize 跟随裁剪区旋转", () => {
  const s = createState(3000, 2000);
  s.crop = { x: 500, y: 400, w: 800, h: 1200 };
  assert.deepEqual(outputSize(s), { width: 800, height: 1200 });
  s.rotate = 90;
  assert.deepEqual(outputSize(s), { width: 1200, height: 800 });
});

test("resize 覆盖输出尺寸但不动裁剪区", () => {
  const s = createState(3000, 2000);
  s.resize = { w: 1280, h: 853 };
  assert.deepEqual(outputSize(s), { width: 1280, height: 853 });
  assert.equal(s.crop.w, 3000);
});

// 关键：裁剪浮层在"旋转翻转后的视图"里操作，写回的是"源图像素"。
// 两个方向必须严格互逆，否则拖一次框图就偏一点。
for (const rotate of ROTATIONS) {
  for (const flipH of [false, true]) {
    for (const flipV of [false, true]) {
      test(`rectToSource / sourceRectToOutput 互逆 rotate=${rotate} flipH=${flipH} flipV=${flipV}`, () => {
        const s = createState(3000, 2000);
        s.rotate = rotate;
        s.flipH = flipH;
        s.flipV = flipV;
        s.crop = { x: 0, y: 0, w: 3000, h: 2000 };

        // 视图里画布永远显示"旋转翻转后的整图"，即 crop 是整图
        const view = outputSize(s);
        const cases = [
          { x: 100, y: 200, w: 500, h: 400 },
          { x: 0, y: 0, w: view.width, h: view.height },
          { x: view.width - 300, y: view.height - 250, w: 300, h: 250 },
        ];

        for (const rect of cases) {
          const src = rectToSource(rect, s, view);
          const back = sourceRectToOutput(src, s, view);
          for (const k of ["x", "y", "w", "h"]) {
            assert.ok(Math.abs(back[k] - rect[k]) < 1e-6, `${k}: ${back[k]} != ${rect[k]}`);
          }
        }
      });
    }
  }
}

test("画布中心映射到源图中心", () => {
  const s = createState(3000, 2000);
  s.rotate = 90;
  s.flipH = true;
  s.crop = { x: 0, y: 0, w: 3000, h: 2000 };
  const view = outputSize(s);
  const p = outputToSource(view.width / 2, view.height / 2, s, view);
  assert.ok(Math.abs(p.x - 1500) < 1e-6);
  assert.ok(Math.abs(p.y - 1000) < 1e-6);
});

test("翻转后左上角来自源图右上角", () => {
  const s = createState(1000, 1000);
  s.flipH = true;
  s.crop = { x: 0, y: 0, w: 1000, h: 1000 };
  const view = outputSize(s);
  const p = outputToSource(0, 0, s, view);
  assert.ok(Math.abs(p.x - 1000) < 1e-6);
  assert.ok(Math.abs(p.y - 0) < 1e-6);
});
