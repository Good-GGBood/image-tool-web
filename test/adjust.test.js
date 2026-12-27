import test from "node:test";
import assert from "node:assert/strict";

import { buildLut, applyAdjust, isIdentity, DEFAULT, PRESETS, adjustedCopy } from "../src/core/adjust.js";

function solid(w, h, [r, g, b, a = 255]) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = a;
  }
  return { data, width: w, height: h };
}

test("默认参数是恒等，什么都不动", () => {
  assert.equal(isIdentity(DEFAULT), true);
  const img = solid(4, 4, [80, 120, 200]);
  const before = [...img.data];
  assert.equal(applyAdjust(img.data, 4, 4, DEFAULT), false);
  assert.deepEqual([...img.data], before);
});

test("查表：亮度 2 倍与对比度 1 的映射值", () => {
  const lut = buildLut(2, 1);
  // 亮度 2、对比 1 时等于逐通道乘 2：(i*2-128)+128 = i*2
  assert.equal(lut[0], 0);
  assert.equal(lut[64], 128);
  assert.equal(lut[128], 255); // 256 被夹到 255
  assert.equal(lut[200], 255);
});

test("亮度调高，像素变亮；调低，变暗", () => {
  const up = solid(2, 2, [100, 100, 100]);
  applyAdjust(up.data, 2, 2, { brightness: 1.4 });
  assert.ok(up.data[0] > 100);

  const down = solid(2, 2, [100, 100, 100]);
  applyAdjust(down.data, 2, 2, { brightness: 0.6 });
  assert.ok(down.data[0] < 100);
});

test("饱和度归零变成灰度：三通道相等且接近亮度", () => {
  const img = solid(2, 2, [200, 60, 30]);
  applyAdjust(img.data, 2, 2, { saturation: 0 });
  const [r, g, b] = [img.data[0], img.data[1], img.data[2]];
  assert.equal(r, g);
  assert.equal(g, b);
  // 0.2126*200 + 0.7152*60 + 0.0722*30 ≈ 87.6
  assert.ok(Math.abs(r - 88) <= 1, `expected ~88, got ${r}`);
});

test("色温：正值加红减蓝，负值反过来", () => {
  const warm = solid(1, 1, [128, 128, 128]);
  applyAdjust(warm.data, 1, 1, { warmth: 1 });
  assert.ok(warm.data[0] > 128, "红应增加");
  assert.ok(warm.data[2] < 128, "蓝应减少");

  const cool = solid(1, 1, [128, 128, 128]);
  applyAdjust(cool.data, 1, 1, { warmth: -1 });
  assert.ok(cool.data[0] < 128);
  assert.ok(cool.data[2] > 128);
});

test("暗角只压暗边缘，中心几乎不动", () => {
  const img = solid(11, 11, [200, 200, 200]);
  applyAdjust(img.data, 11, 11, { vignette: 0.8 });
  const center = (5 * 11 + 5) * 4;
  const corner = 0;
  assert.equal(img.data[center], 200, "中心不动");
  assert.ok(img.data[corner] < 120, `角落应明显变暗，实际 ${img.data[corner]}`);
});

test("透明度不动", () => {
  const img = solid(2, 2, [10, 20, 30, 128]);
  applyAdjust(img.data, 2, 2, { brightness: 1.5 });
  assert.equal(img.data[3], 128);
});

test("极端参数不会越界或产生 NaN", () => {
  const img = solid(3, 3, [0, 0, 0]);
  applyAdjust(img.data, 3, 3, { brightness: 99, contrast: 99, saturation: 99, warmth: 9, vignette: 9 });
  for (const v of img.data) {
    assert.ok(Number.isFinite(v) && v >= 0 && v <= 255, `越界值 ${v}`);
  }
});

test("预设都带齐五个字段，且原图预设是恒等", () => {
  for (const p of PRESETS) {
    for (const k of ["brightness", "contrast", "saturation", "warmth", "vignette"]) {
      assert.equal(typeof p[k], "number", `${p.key} 缺 ${k}`);
    }
    assert.ok(p.label);
  }
  const none = PRESETS.find((p) => p.key === "none");
  assert.equal(isIdentity(none), true);
});

test("adjustedCopy 不改原画布（用桩 Canvas 验证走的是副本）", () => {
  const made = [];
  globalThis.OffscreenCanvas = class {
    constructor(w, h) {
      this.width = w;
      this.height = h;
      this.drawn = [];
      made.push(this);
    }
    getContext() {
      return {
        drawImage: (src) => this.drawn.push(src),
        getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(100), width: w, height: h }),
        putImageData: () => {
          this.put = true;
        },
      };
    }
  };
  const src = { width: 4, height: 3, marker: "original" };
  const copy = adjustedCopy(src, { brightness: 1.5 });
  assert.notEqual(copy, src);
  assert.equal(copy.width, 4);
  assert.equal(copy.height, 3);
  assert.equal(copy.drawn[0], src);
  assert.equal(copy.put, true);
  assert.equal(src.put, undefined, "原画布不该被 putImageData");
  delete globalThis.OffscreenCanvas;
});
