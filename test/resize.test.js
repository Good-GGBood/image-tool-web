import test from "node:test";
import assert from "node:assert/strict";

// 桩画布：真的存像素，drawImage 直接拷贝，够 resizeCanvas 走一遍。
// 必须在下面的 await import 之前装好 —— encode.js 的 makeCanvas 会在模块顶层就查它。
function makeData(width, height) {
  return { width, height, data: new Uint8ClampedArray(width * height * 4) };
}

function ctxFor(canvas) {
  return {
    drawImage(src, dx = 0, dy = 0) {
      const s = src.getContext("2d").getImageData(0, 0, src.width, src.height);
      const d = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
      for (let y = 0; y < src.height; y++) {
        for (let x = 0; x < src.width; x++) {
          const si = (y * src.width + x) * 4;
          const di = ((y + dy) * canvas.width + (x + dx)) * 4;
          d.data[di] = s.data[si];
          d.data[di + 1] = s.data[si + 1];
          d.data[di + 2] = s.data[si + 2];
          d.data[di + 3] = s.data[si + 3];
        }
      }
    },
    getImageData: () => canvas.__data,
    createImageData: (w, h) => makeData(w, h),
    putImageData: (img) => {
      canvas.__data = img;
    },
  };
}

globalThis.OffscreenCanvas = class {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.__data = makeData(width, height);
  }
  getContext() {
    return ctxFor(this);
  }
};

const { METHODS, DEFAULT, resizeCanvas, targetSize } = await import("../src/core/resize.js");

/** 造一张渐变画布 */
function gradient(width, height) {
  const c = new OffscreenCanvas(width, height);
  const d = c.getContext("2d").getImageData(0, 0, width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      d.data[i] = Math.round((x / Math.max(1, width - 1)) * 255);
      d.data[i + 1] = Math.round((y / Math.max(1, height - 1)) * 255);
      d.data[i + 2] = 128;
      d.data[i + 3] = 255;
    }
  }
  return c;
}

// Node 里 it wasm 走 fetch(new URL(..., import.meta.url)) —— undici 不支持 file:。
// 与 png.test.js 同一套补丁。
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

test("targetSize：长边优先，宽高都按长边等比", () => {
  assert.deepEqual(targetSize(800, 600, { edge: 400 }), { width: 400, height: 300 });
  assert.deepEqual(targetSize(600, 800, { edge: 400 }), { width: 300, height: 400 });
  assert.deepEqual(targetSize(800, 600, { w: 200 }), { width: 200, height: 150 });
  assert.deepEqual(targetSize(800, 600, { h: 300 }), { width: 400, height: 300 });
});

test("targetSize：什么都没给就是原尺寸", () => {
  assert.deepEqual(targetSize(33, 77, {}), { width: 33, height: 77 });
});

test("targetSize：w 比 h 优先", () => {
  assert.deepEqual(targetSize(100, 100, { w: 50, h: 10 }), { width: 50, height: 50 });
});

test("targetSize：极小目标也至少 1px", () => {
  assert.deepEqual(targetSize(1000, 10, { edge: 1 }), { width: 1, height: 1 });
});

test("METHODS 与 DEFAULT：四种方法、默认 Lanczos", () => {
  assert.deepEqual(METHODS.map((m) => m.key), ["lanczos3", "catrom", "mitchell", "triangle"]);
  assert.deepEqual(METHODS.map((m) => m.index), [3, 1, 2, 0]);
  assert.equal(DEFAULT.method, "lanczos3");
});

test("缩小：尺寸正确，四角颜色仍对得上", async () => {
  const src = gradient(64, 64);
  const { canvas, width, height } = await resizeCanvas(src, 16, 16);
  try {
    assert.equal(width, 16);
    assert.equal(height, 16);
    assert.equal(canvas.width, 16);
    const d = canvas.getContext("2d").getImageData(0, 0, 16, 16).data;
    // 左上角接近 (0,0,128)，右下角接近 (255,255,128)
    assert.ok(d[0] < 24, `左上 R=${d[0]}`);
    assert.ok(d[1] < 24, `左上 G=${d[1]}`);
    // 蓝通道是常数 128，但 Lanczos 在 sRGB 与线性光之间来回会让它差 1
    assert.ok(Math.abs(d[2] - 128) <= 2, `左上 B=${d[2]}`);
    const last = (15 * 16 + 15) * 4;
    assert.ok(d[last] > 230, `右下 R=${d[last]}`);
    assert.ok(d[last + 1] > 230, `右下 G=${d[last + 1]}`);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("放大：尺寸正确且不越界", async () => {
  const src = gradient(8, 6);
  const { canvas, width, height } = await resizeCanvas(src, 32, 24);
  assert.equal(width, 32);
  assert.equal(height, 24);
  const d = canvas.getContext("2d").getImageData(0, 0, 32, 24).data;
  for (let i = 0; i < d.length; i += 4) {
    assert.ok(d[i] >= 0 && d[i] <= 255);
    assert.equal(d[i + 3], 255);
  }
});

test("尺寸相同：直接返回副本，不改原画布", async () => {
  const src = gradient(10, 10);
  const { canvas, width, height } = await resizeCanvas(src, 10, 10);
  assert.equal(width, 10);
  assert.equal(height, 10);
  assert.notEqual(canvas, src);
});

test("瘦长图：长边给 1，短边也压到 1", async () => {
  const src = gradient(100, 4);
  const t = targetSize(100, 4, { edge: 1 });
  assert.deepEqual(t, { width: 1, height: 1 });
});
