import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT,
  growMask,
  mergeMask,
  softenMask,
  maskAlpha,
  applyMaskAlpha,
  maskRatio,
} from "../src/core/cutout.js";

/** 造一张 w×h 的图：底色 bg，中间一块 fg。 */
function canvasData(width, height, bg, fg = null) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      const inside = fg && x >= fg.x && y >= fg.y && x < fg.x + fg.w && y < fg.y + fg.h;
      const c = inside ? fg.color : bg;
      data[at] = c[0];
      data[at + 1] = c[1];
      data[at + 2] = c[2];
      data[at + 3] = 255;
    }
  }
  return data;
}

const WHITE = [255, 255, 255];
const RED = [220, 30, 30];

test("点一下白底，白底被选中，红块没被选中", async () => {
  const w = 20;
  const h = 20;
  const data = canvasData(w, h, WHITE, { x: 5, y: 5, w: 10, h: 10, color: RED });
  const res = await growMask(data, w, h, [{ x: 0, y: 0 }], { tolerance: 16 });
  assert.equal(res.added, w * h - 100);
  let red = 0;
  for (let y = 5; y < 15; y++) for (let x = 5; x < 15; x++) red += res.mask[y * w + x];
  assert.equal(red, 0, "红块一个像素都不该进选区");
});

test("容差 0 时只选中完全相同的颜色", async () => {
  const w = 10;
  const h = 10;
  const data = canvasData(w, h, WHITE);
  // 右下角放一个只差 3 的灰点
  const at = (9 * w + 9) * 4;
  data[at] = 252;
  data[at + 1] = 252;
  data[at + 2] = 252;

  const strict = await growMask(data, w, h, [{ x: 0, y: 0 }], { tolerance: 0 });
  assert.equal(strict.mask[9 * w + 9], 0, "容差 0 不该吃掉差 3 的像素");

  const loose = await growMask(data, w, h, [{ x: 0, y: 0 }], { tolerance: 8 });
  assert.equal(loose.mask[9 * w + 9], 1, "容差 8 该把它吃进来");
});

test("第二次点别处的背景，两块并起来", async () => {
  const w = 30;
  const h = 10;
  // 中间一堵红墙把白底分成左右两块
  const data = canvasData(w, h, WHITE, { x: 13, y: 0, w: 4, h: 10, color: RED });
  const first = await growMask(data, w, h, [{ x: 0, y: 0 }], { tolerance: 16 });
  assert.equal(first.mask[20], 0, "右边那块还没被选中");

  const second = await growMask(data, w, h, [{ x: 29, y: 9 }], { tolerance: 16, mask: first.mask });
  assert.equal(second.mask[20], 1, "第二次点完右边也该进来");
  assert.equal(second.mask[0], 1, "第一次的结果不能丢");
  assert.equal(second.added, 13 * 10, "这次只加右边那 13 列");
});

test("点在同一块里再点一次，不会重复计数", async () => {
  const w = 10;
  const h = 10;
  const data = canvasData(w, h, WHITE);
  const first = await growMask(data, w, h, [{ x: 0, y: 0 }], { tolerance: 16 });
  const again = await growMask(data, w, h, [{ x: 5, y: 5 }], { tolerance: 16, mask: first.mask });
  assert.equal(again.added, 0);
  assert.deepEqual(Array.from(again.mask), Array.from(first.mask));
});

test("起点超出画布也不崩，夹回边界", async () => {
  const w = 8;
  const h = 8;
  const data = canvasData(w, h, WHITE);
  const res = await growMask(data, w, h, [{ x: -5, y: 999 }], { tolerance: 16 });
  assert.equal(res.added, w * h);
});

test("选区为空时不产生任何效果", async () => {
  const res = await growMask(new Uint8ClampedArray(4 * 4 * 4), 4, 4, [], { tolerance: 16 });
  assert.equal(res.mask, null);
  assert.equal(res.added, 0);
});

test("mergeMask 取并集", () => {
  const a = Uint8Array.from([1, 0, 0, 1]);
  const b = Uint8Array.from([0, 1, 0, 1]);
  assert.deepEqual(Array.from(mergeMask(a, b)), [1, 1, 0, 1]);
  assert.equal(mergeMask(null, b), b, "没有底就直接用新的");
});

test("羽化把硬边抹成渐变，没羽化就是 0 或 255", () => {
  const w = 21;
  const h = 1;
  const mask = new Uint8Array(w);
  for (let x = 0; x < 11; x++) mask[x] = 1;

  const hard = maskAlpha(mask, w, h, { feather: 0 });
  assert.deepEqual(Array.from(hard.slice(9, 13)), [0, 0, 255, 255]);

  const soft = maskAlpha(mask, w, h, { feather: 3 });
  const edge = soft[10];
  assert.ok(edge > 20 && edge < 235, `边缘该是中间值，实际 ${edge}`);
  assert.equal(soft[0], 0, "深处仍然是全抠");
  assert.equal(soft[20], 255, "远处仍然全留");
});

test("羽化半径 0 与不传等价", () => {
  const mask = Uint8Array.from([1, 0, 1, 0]);
  // softenMask 输出的是"选中有多实"（选区里 255），保留系数由 maskAlpha 取反
  assert.deepEqual(Array.from(softenMask(mask, 2, 2, 0)), [255, 0, 255, 0]);
  assert.deepEqual(Array.from(softenMask(mask, 2, 2)), [255, 0, 255, 0]);
  assert.deepEqual(Array.from(maskAlpha(mask, 2, 2, { feather: 0 })), [0, 255, 0, 255]);
});

test("applyMaskAlpha 只改 alpha，且按系数缩放", () => {
  const data = new Uint8ClampedArray([255, 0, 0, 200, 0, 255, 0, 255]);
  const alpha = Uint8Array.from([0, 128]);
  const cleared = applyMaskAlpha(data, alpha);
  assert.equal(data[0], 255, "颜色不许动");
  assert.equal(data[3], 0, "系数 0 就彻底透明");
  assert.equal(data[7], 128, "系数 128 是一半");
  assert.equal(cleared, 1);
});

test("maskRatio 报选区占比", () => {
  assert.equal(maskRatio(Uint8Array.from([1, 1, 0, 0])), 0.5);
  assert.equal(maskRatio(new Uint8Array(0)), 0);
});

test("默认容差是 32，羽化默认不羽化", () => {
  assert.equal(DEFAULT.tolerance, 32);
  assert.equal(DEFAULT.feather, 0);
});
