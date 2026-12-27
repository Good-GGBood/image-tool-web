// 遮蔽核心：坐标换算、缩放路径、强度上限。
// Node 里没有 canvas —— 给 encode.js 的 makeCanvas 塞一个记录 drawImage 的 OffscreenCanvas 桩。

import { test } from "node:test";
import assert from "node:assert/strict";

const made = [];
globalThis.OffscreenCanvas = class {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.calls = [];
    made.push(this);
  }
  getContext() {
    const self = this;
    return {
      canvas: self,
      save() {},
      restore() {},
      set imageSmoothingEnabled(v) {
        self._smooth = v;
      },
      get imageSmoothingEnabled() {
        return self._smooth;
      },
      drawImage(src, sx, sy, sw, sh, dx, dy, dw, dh) {
        self.calls.push({ srcW: src.width, srcH: src.height, sx, sy, sw, sh, dx, dy, dw, dh, smooth: self._smooth });
      },
    };
  }
};

const { clampRect, smearRegion, applyRegions } = await import("../src/core/redact.js");

/** smearRegion 第一次 drawImage 是缩到临时画布，第二次是放大回去 */
const back = (canvas) => canvas.calls[canvas.calls.length - 1];

test("纯黑框先遮住采样来源，再覆盖叠加的模糊和马赛克", () => {
  const canvas = new OffscreenCanvas(100, 100);
  const ctx = canvas.getContext("2d");
  const ops = [];
  ctx.fillRect = () => ops.push("black");
  ctx.drawImage = () => ops.push("sample");
  const rect = { x: 12, y: 16, w: 45, h: 32 };
  applyRegions(ctx, ["mosaic", "solid", "blur"].map(mode => ({ ...rect, mode })));
  assert.deepEqual(ops, ["black", "sample", "sample", "black"]);
});

test("clampRect 把区域夹进画布", () => {
  assert.deepEqual(clampRect({ x: -10, y: -10, w: 50, h: 50 }, 100, 100), { x: 0, y: 0, w: 50, h: 50 });
  assert.deepEqual(clampRect({ x: 90, y: 90, w: 50, h: 50 }, 100, 100), { x: 90, y: 90, w: 10, h: 10 });
  assert.deepEqual(clampRect({ x: 200, y: 5, w: 10, h: 10 }, 100, 100), { x: 99, y: 5, w: 1, h: 10 });
});

test("applyRegions 按 scale 把预览坐标换算到输出尺寸", () => {
  const canvas = new OffscreenCanvas(20, 20);
  applyRegions(canvas.getContext(), [{ x: 2, y: 2, w: 4, h: 4, mode: "mosaic" }], 2);
  const r = back(canvas);
  assert.equal(r.dx, 4);
  assert.equal(r.dy, 4);
  assert.equal(r.dw, 8);
  assert.equal(r.dh, 8);
});

test("马赛克关插值、模糊开插值", () => {
  const a = new OffscreenCanvas(100, 100);
  smearRegion(a.getContext(), { x: 0, y: 0, w: 100, h: 100 }, "mosaic");
  const b = new OffscreenCanvas(100, 100);
  smearRegion(b.getContext(), { x: 0, y: 0, w: 100, h: 100 }, "blur");
  assert.equal(back(a).smooth, false);
  assert.equal(back(b).smooth, true);
});

test("强度越大临时画布越小（格子越粗），且不会缩到 0", () => {
  made.length = 0;
  smearRegion(new OffscreenCanvas(100, 100).getContext(), { x: 0, y: 0, w: 100, h: 100 }, "mosaic", 1);
  const weak = made[1]; // made[0] 是目标画布，made[1] 是临时小画布
  made.length = 0;
  smearRegion(new OffscreenCanvas(100, 100).getContext(), { x: 0, y: 0, w: 100, h: 100 }, "mosaic", 3);
  const strong = made[1];
  assert.ok(weak.width > strong.width, `${weak.width} 应大于 ${strong.width}`);
  assert.ok(strong.width >= 1);
  assert.ok(strong.height >= 1);
});

test("极端强度不抛错", () => {
  const a = new OffscreenCanvas(10, 10);
  assert.doesNotThrow(() => applyRegions(a.getContext(), [{ x: 0, y: 0, w: 10, h: 10, mode: "blur", strength: 999 }], 1));
  const b = new OffscreenCanvas(10, 10);
  assert.doesNotThrow(() => applyRegions(b.getContext(), [{ x: 0, y: 0, w: 10, h: 10, mode: "mosaic", strength: 0 }], 1));
});
