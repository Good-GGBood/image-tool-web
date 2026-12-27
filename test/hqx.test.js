import test from "node:test";
import assert from "node:assert/strict";

// 与 resize.test.js 同一套桩：真的存像素的画布 + file: 的 wasm 补丁。
function makeData(width, height) {
  return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}

function ctxFor(canvas) {
  return {
    drawImage(src) {
      const s = src.getContext("2d").getImageData(0, 0, src.width, src.height);
      const d = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
      const rows = Math.min(src.height, canvas.height);
      const cols = Math.min(src.width, canvas.width);
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const si = (y * src.width + x) * 4;
          const di = (y * canvas.width + x) * 4;
          for (let c = 0; c < 4; c++) d.data[di + c] = s.data[si + c];
        }
      }
    },
    getImageData: () => canvas.__data,
    createImageData: (w, h) => makeData(w, h),
    putImageData: (img) => { canvas.__data = img; },
  };
}

globalThis.OffscreenCanvas = class {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.__data = makeData(width, height);
  }
  getContext() { return ctxFor(this); }
};

const realFetch = globalThis.fetch;
const { readFile } = await import("node:fs/promises");
globalThis.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input.url ?? String(input);
  if (url.startsWith("file:")) {
    const buf = await readFile(new URL(url));
    return new Response(buf, { headers: { "content-type": "application/wasm" } });
  }
  return realFetch(input, init);
};

const { FACTORS, DEFAULT, MAX_PIXELS, clampFactor, upscalePixel } = await import("../src/core/hqx.js");

/** 8×8 棋盘：偶数格红不透明，奇数格蓝透明 —— 一次覆盖颜色与 alpha */
function checker(size = 8) {
  const c = new OffscreenCanvas(size, size);
  const d = c.getContext("2d").getImageData(0, 0, size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const red = ((x + y) & 1) === 0;
      d.data[i] = red ? 255 : 0;
      d.data[i + 1] = 0;
      d.data[i + 2] = red ? 0 : 255;
      d.data[i + 3] = red ? 255 : 0;
    }
  }
  return c;
}

const px = (canvas, x, y) => {
  const d = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
  const i = (y * canvas.width + x) * 4;
  return [d.data[i], d.data[i + 1], d.data[i + 2], d.data[i + 3]];
};

test("hqx: 三档倍率与默认值", () => {
  assert.deepEqual(FACTORS, [2, 3, 4]);
  assert.equal(DEFAULT.factor, 2);
  assert.equal(MAX_PIXELS, 40e6);
});

test("hqx: factor 夹到合法档位", () => {
  assert.equal(clampFactor(2), 2);
  assert.equal(clampFactor("4"), 4);
  assert.equal(clampFactor(5), 2);
  assert.equal(clampFactor(0), 2);
  assert.equal(clampFactor(NaN), 2);
});

test("hqx: 2 倍放大的尺寸是原图两倍", async () => {
  const res = await upscalePixel(checker(8), 2);
  assert.equal(res.width, 16);
  assert.equal(res.height, 16);
  assert.equal(res.factor, 2);
  assert.equal(res.canvas.width, 16);
});

test("hqx: 3 倍与 4 倍", async () => {
  assert.equal((await upscalePixel(checker(5), 3)).width, 15);
  assert.equal((await upscalePixel(checker(5), 4)).width, 20);
});

test("hqx: 最外圈像素不会被改动", async () => {
  const res = await upscalePixel(checker(8), 2);
  // 图像最外一圈没有外部邻居可插值，必须与源图的角完全一致
  assert.deepEqual(px(res.canvas, 0, 0), [255, 0, 0, 255]); // 源 (0,0) 红
  assert.deepEqual(px(res.canvas, 15, 0), [0, 0, 255, 0]); // 源 (7,0) 透明蓝
  assert.deepEqual(px(res.canvas, 0, 15), [0, 0, 255, 0]);
  assert.deepEqual(px(res.canvas, 15, 15), [255, 0, 0, 255]); // 源 (7,7) 红
});

test("hqx: 斜边会被插值，不是纯方块复制", async () => {
  const res = await upscalePixel(checker(8), 2);
  // hqx 只在两种颜色的交界处产生过渡色；2 倍放大后 64 像素里应有一批中间值
  let mixed = 0;
  const d = res.canvas.getContext("2d").getImageData(0, 0, 16, 16);
  for (let i = 0; i < d.data.length; i += 4) {
    if (d.data[i] > 20 && d.data[i] < 235) mixed++;
  }
  assert.ok(mixed > 0, `期望出现过渡色，实际 ${mixed}`);
});

test("hqx: 全透明与全不透明的像素都还在", async () => {
  const res = await upscalePixel(checker(8), 2);
  // 交界处 alpha 会被插值成中间值，检查的是"两头都还在"，不是某个具体点的值
  const d = res.canvas.getContext("2d").getImageData(0, 0, 16, 16);
  let clear = 0;
  let solid = 0;
  for (let i = 3; i < d.data.length; i += 4) {
    if (d.data[i] === 0) clear++;
    else if (d.data[i] === 255) solid++;
  }
  assert.ok(clear > 0, `期望还有全透明像素，实际 ${clear}`);
  assert.ok(solid > 0, `期望还有全不透明像素，实际 ${solid}`);
});

test("hqx: 超过像素上限时报错", async () => {
  const big = new OffscreenCanvas(4000, 3000); // 12MP，4 倍 = 192MP
  await assert.rejects(() => upscalePixel(big, 4), /超过 40MP/);
});

test("hqx: 空画布报错", async () => {
  await assert.rejects(() => upscalePixel(new OffscreenCanvas(0, 0), 2), /没有像素/);
});
