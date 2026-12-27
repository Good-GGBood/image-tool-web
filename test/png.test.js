// PNG 重压：核心只依赖 canvas.getContext 的两个方法，用桩就能在 Node 里测。

import { test } from "node:test";
import assert from "node:assert/strict";
import { encodePngOptimized, squeezePng, LEVELS } from "../src/core/png.js";
import { inspectPng } from "../src/core/pnginfo.js";

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** 造一个够 encodePngOptimized 用的假画布 */
function fakeCanvas(width, height, paint) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = paint(x, y);
      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = a ?? 255;
    }
  }
  const imageData = { data, width, height };
  return {
    width,
    height,
    getContext: () => ({ getImageData: () => imageData }),
  };
}

const bytes = async (blob) => new Uint8Array(await blob.arrayBuffer());

test("极小图和半透明噪声图逐档生成完整 PNG，每块 CRC 正确", async () => {
  const { default: decoder } = await import("upng-js");
  let seed = 42137;
  const byte = () => (seed = Math.imul(1664525, seed) + 1013904223 | 0) >>> 24;
  for (const n of [1, 2, 4, 8, 16, 64]) {
    const canvas = fakeCanvas(n, n, () => [byte(), byte(), byte(), byte()]);
    const expected = canvas.getContext().getImageData().data.slice();
    for (const { colors } of LEVELS) {
      const file = await bytes((await encodePngOptimized(canvas, { colors })).blob);
      const info = inspectPng(file);
      assert.equal(info.truncated, false, n + "px / " + colors);
      assert.deepEqual(info.badCrc, []);
      assert.equal(info.chunks.at(-1).type, "IEND");
      const decoded = new Uint8ClampedArray(decoder.toRGBA8(decoder.decode(file.buffer))[0]);
      if (!colors) assert.deepEqual(decoded, expected);
      assert.deepEqual(canvas.getContext().getImageData().data, expected);
    }
  }
});

test("无损档输出合法 PNG", async () => {
  const canvas = fakeCanvas(32, 24, (x, y) => [x * 8, y * 10, 128]);
  const { blob, colors } = await encodePngOptimized(canvas, { colors: 0 });
  assert.equal(colors, 0);
  assert.equal(blob.type, "image/png");
  const head = [...(await bytes(blob)).slice(0, 8)];
  assert.deepEqual(head, PNG_SIG);
});

test("无损档不改像素", async () => {
  const paint = (x, y) => [(x * 37) % 256, (y * 53) % 256, (x * y) % 256];
  const canvas = fakeCanvas(48, 48, paint);
  const { blob } = await encodePngOptimized(canvas, { colors: 0 });

  const mod = await import("upng-js");
  const lib = mod.default ?? mod;
  const decoded = lib.decode(await bytes(blob));
  const back = new Uint8Array(lib.toRGBA8(decoded)[0]);

  for (let y = 0; y < 48; y++) {
    for (let x = 0; x < 48; x++) {
      const i = (y * 48 + x) * 4;
      assert.deepEqual([back[i], back[i + 1], back[i + 2], back[i + 3]], [...paint(x, y), 255]);
    }
  }
});

test("噪声图量化确实变小", async () => {
  // 随机噪声没有可压缩的规律，调色板量化才会真正省体积
  let seed = 12345;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed & 0xff;
  };
  const canvas = fakeCanvas(96, 96, () => [rnd(), rnd(), rnd()]);
  const lossless = await encodePngOptimized(canvas, { colors: 0 });
  const quant = await encodePngOptimized(canvas, { colors: 64 });
  assert.ok(quant.blob.size < lossless.blob.size, `${quant.blob.size} 应小于 ${lossless.blob.size}`);
});

test("纯色图上量化不会变大太多", async () => {
  // 只有一种颜色时调色板是退化的，量化器不该把体积撑起来
  const canvas = fakeCanvas(64, 64, () => [31, 111, 235]);
  const lossless = await encodePngOptimized(canvas, { colors: 0 });
  const quant = await encodePngOptimized(canvas, { colors: 256 });
  assert.ok(quant.blob.size <= lossless.blob.size + 8);
});

test("LEVELS 四档，无损在前，其余都是量化", async () => {
  assert.equal(LEVELS.length, 4);
  assert.equal(LEVELS[0].key, "lossless");
  assert.equal(LEVELS[0].colors, 0);
  for (const lv of LEVELS.slice(1)) assert.ok(lv.colors > 0);
});

test("oxipng 重压：产物合法且像素不变", async () => {
  // oxipng 的 wasm 加载走 fetch(new URL(..., import.meta.url))，浏览器里是 http，
  // Node 里是 file: —— undici 对 file: 直接抛 not implemented。补一层文件读取。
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

  const paint = (x, y) => [(x * 31) % 256, (y * 17) % 256, (x + y) % 256];
  const canvas = fakeCanvas(40, 40, paint);
  const { blob } = await encodePngOptimized(canvas, { colors: 0 });

  // level 1 只在滤波策略上做最小搜索，小图上几乎瞬时，够验证链路
  let squeezed;
  try {
    squeezed = await squeezePng(blob, { level: 1 });
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.equal(squeezed.type, "image/png");
  assert.deepEqual([...(await bytes(squeezed)).slice(0, 8)], PNG_SIG);

  const mod = await import("upng-js");
  const lib = mod.default ?? mod;
  const back = new Uint8Array(lib.toRGBA8(lib.decode(await bytes(squeezed)))[0]);
  for (let y = 0; y < 40; y++) {
    for (let x = 0; x < 40; x++) {
      const i = (y * 40 + x) * 4;
      assert.deepEqual([back[i], back[i + 1], back[i + 2], back[i + 3]], [...paint(x, y), 255]);
    }
  }
});
