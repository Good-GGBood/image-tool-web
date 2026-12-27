import { test } from "node:test";
import assert from "node:assert/strict";
import { createState, fitPreview, outputSize } from "../src/core/transform.js";
import { sourceRegions, canvasRegions, smearRegion } from "../src/core/redact.js";

const box = { x: 712, y: 400, w: 224, h: 280, mode: "solid", strength: 1 };

for (const rotate of [0, 90, 180, 270]) {
  for (const flipH of [false, true]) {
    test("预览打码→源图快照→导出，旋转 " + rotate + "，镜像 " + flipH, () => {
      const state = { ...createState(4000, 2500), crop: { x: 200, y: 70, w: 3600, h: 1800 }, rotate, flipH, flipV: true };
      const out = outputSize(state);
      const pv = fitPreview(out.width, out.height, 1600);
      const view = canvasRegions([box], state, pv, false);
      const src = sourceRegions(view, state, pv);
      for (const k of ["x", "y", "w", "h"]) assert.ok(Math.abs(src[0][k] - box[k]) < 1e-6);
      assert.deepEqual(canvasRegions(src, createState(4000, 2500), { width: 4000, height: 2500 }), [box]);
      assert.deepEqual(canvasRegions(src, state, out), canvasRegions([box], state, out));
    });
  }
}

test("打码只画裁剪交集，不把画面外的部分挪进来", () => {
  const state = { ...createState(2000, 1400), crop: { x: 800, y: 500, w: 1000, h: 500 } };
  assert.deepEqual(canvasRegions([box, { ...box, x: 20 }], state, outputSize(state)),
    [{ ...box, x: 0, y: 0, w: 136, h: 180 }]);
  assert.equal(box.x, 712);
});

test("小数边界向外取整，缩小后不能漏一列", () => {
  const state = createState(2000, 1000);
  const out = canvasRegions([{ ...box, x: 101, w: 100 }], state, { width: 500, height: 250 });
  assert.deepEqual(out, [{ ...box, x: 25, y: 100, w: 26, h: 70 }]);
});

test("纯黑遮挡直接覆盖选区，不采样原内容", () => {
  const calls = [];
  const ctx = {
    canvas: { width: 4000, height: 2500 },
    save() {}, restore() {},
    fillRect(...args) { calls.push([this.fillStyle, ...args]); },
  };
  smearRegion(ctx, box, "solid");
  assert.deepEqual(calls, [["#000", 712, 400, 224, 280]]);
});

test("压缩最大边随竖图、旋转和裁剪变化，不放大选区", () => {
  const s = { ...createState(1200, 2400), resize: { maxEdge: 800 } };
  assert.deepEqual(outputSize(s), { width: 400, height: 800 });
  s.rotate = 90;
  assert.deepEqual(outputSize(s), { width: 800, height: 400 });
  s.crop = { x: 20, y: 50, w: 320, h: 240 };
  assert.deepEqual(outputSize(s), { width: 240, height: 320 });
});
