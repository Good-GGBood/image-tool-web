import assert from "node:assert/strict";
import test from "node:test";

import * as upngNs from "upng-js";
import { encodeAnimatedPng, readChunks } from "../src/core/apng.js";
import { framePngs, crc32, makeChunk, MAX_FRAMES } from "../src/core/apngsplit.js";

const UPNG = upngNs.default ?? upngNs;

function solid(width, height, rgb) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = rgb[0];
    data[i + 1] = rgb[1];
    data[i + 2] = rgb[2];
    data[i + 3] = 255;
  }
  return { data, width, height };
}

async function apng(frames, opts) {
  const blob = await encodeAnimatedPng(frames, opts);
  return new Uint8Array(await blob.arrayBuffer());
}

/** 用 upng 解一张静态 PNG，返回 { width, height, rgba } */
function decodePng(png) {
  const img = UPNG.decode(png);
  const [rgba] = UPNG.toRGBA8(img);
  return { width: img.width, height: img.height, rgba: new Uint8Array(rgba) };
}

const px = (rgba, w, x, y) => {
  const i = (y * w + x) * 4;
  return [...rgba.slice(i, i + 4)];
};

test("crc32 跟标准多项式对得上（空串/单字节/已知串）", () => {
  assert.equal(crc32(new Uint8Array(0)), 0);
  assert.equal(crc32(new Uint8Array([0x61])), 0xe8b7be43); // "a"
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926); // 教科书向量
  assert.equal(crc32(new TextEncoder().encode("IHDR")), 0xa8a1ae0a);
});

test("crc32 拿到真文件上核对：IHDR 的块尾 CRC 与算出来的一致", async () => {
  const bytes = await apng([solid(12, 8, [10, 20, 30])]);
  // 从第 8 字节起是 IHDR：4 长度 + 4 类型 + 13 数据 + 4 CRC
  const typed = bytes.subarray(12, 12 + 4 + 13);
  const stored = (bytes[12 + 17] << 24) | (bytes[12 + 18] << 16) | (bytes[12 + 19] << 8) | bytes[12 + 20];
  assert.equal(crc32(typed) >>> 0, stored >>> 0);
});

test("makeChunk 拼出来的块能被 readChunks 原样读回", () => {
  const chunk = makeChunk("tEXt", new Uint8Array([1, 2, 3, 4, 5]));
  assert.equal(chunk.length, 12 + 5);
  const png = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...makeChunk("IHDR", new Uint8Array(13)),
    ...chunk,
    ...makeChunk("IEND", new Uint8Array(0)),
  ]);
  const chunks = readChunks(png);
  const found = chunks.find((c) => c.type === "tEXt");
  assert.ok(found);
  assert.deepEqual([...found.body], [1, 2, 3, 4, 5]);
});

test("无损两帧：切出两张 24×18 的合法 PNG，像素与源逐字节一致", async () => {
  const a = solid(24, 18, [255, 0, 0]);
  const b = solid(24, 18, [0, 0, 255]);
  const bytes = await apng([a, b], { delay: 100 });
  const out = framePngs(bytes);

  assert.equal(out.width, 24);
  assert.equal(out.height, 18);
  assert.equal(out.total, 2);
  assert.equal(out.frames.length, 2);
  assert.equal(out.truncated, false);
  assert.equal(out.plays, 0, "upng 写出来的 acTL 就是无限循环");

  for (const [i, src] of [a, b].entries()) {
    const f = out.frames[i];
    assert.deepEqual([f.x, f.y, f.w, f.h], [0, 0, 24, 18]);
    const got = decodePng(f.png);
    assert.equal(got.width, 24);
    assert.equal(got.height, 18);
    assert.deepEqual([...got.rgba], [...src.data], `第 ${i + 1} 帧像素必须一模一样`);
  }
});

test("切出来的 PNG 本身结构完整：签名、IHDR、IDAT、IEND，每块 CRC 都对", async () => {
  const bytes = await apng([solid(16, 10, [1, 2, 3]), solid(16, 10, [4, 5, 6])], { delay: 100 });
  const { frames } = framePngs(bytes);
  for (const f of frames) {
    assert.deepEqual([...f.png.slice(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const types = readChunks(f.png).map((c) => c.type);
    assert.equal(types[0], "IHDR");
    assert.equal(types[types.length - 1], "IEND");
    assert.ok(types.includes("IDAT"));

    // 逐块核 CRC：长度 + 类型 + 数据 → 与块尾 4 字节比
    let at = 8;
    while (at + 8 <= f.png.length) {
      const len = (f.png[at] << 24) | (f.png[at + 1] << 16) | (f.png[at + 2] << 8) | f.png[at + 3];
      const typed = f.png.subarray(at + 4, at + 8 + len);
      const stored =
        (f.png[at + 8 + len] << 24) | (f.png[at + 9 + len] << 16) | (f.png[at + 10 + len] << 8) | f.png[at + 11 + len];
      assert.equal((crc32(typed) >>> 0), (stored >>> 0), `块 ${String.fromCharCode(...typed.slice(0, 4))} 的 CRC`);
      at += 12 + len;
    }
  }
});

test("量化档：差分帧的 PNG 就是那块矩形的尺寸，不是整幅", async () => {
  const base = solid(48, 48, [30, 60, 90]);
  const changed = solid(48, 48, [30, 60, 90]);
  for (let y = 8; y < 16; y += 1) {
    for (let x = 8; x < 16; x += 1) {
      const i = (y * 48 + x) * 4;
      changed.data[i] = 250;
      changed.data[i + 1] = 20;
      changed.data[i + 2] = 20;
    }
  }
  const bytes = await apng([base, changed], { delay: 100, colors: 64 });
  const out = framePngs(bytes);
  const diff = out.frames[1];
  assert.ok(diff.w < 48 && diff.h < 48, `差分帧应为小块，实际 ${diff.w}×${diff.h}`);
  const got = decodePng(diff.png);
  assert.equal(got.width, diff.w);
  assert.equal(got.height, diff.h);
  // 第一帧仍是整幅
  assert.deepEqual([out.frames[0].w, out.frames[0].h], [48, 48]);
});

test("静态 PNG：不拆，原样返回一份，且能解回原像素", async () => {
  const only = solid(20, 14, [7, 8, 9]);
  const bytes = await apng([only]);
  const out = framePngs(bytes);
  assert.equal(out.total, 1);
  assert.equal(out.frames.length, 1);
  assert.equal(out.frames[0].isDefault, true);
  assert.equal(out.plays, null);
  const got = decodePng(out.frames[0].png);
  assert.equal(got.width, 20);
  assert.equal(got.height, 14);
  assert.deepEqual([...got.rgba], [...only.data]);
});

test("截断的文件直接报错", async () => {
  const bytes = await apng([solid(16, 16, [1, 1, 1]), solid(16, 16, [2, 2, 2])], { delay: 100 });
  assert.throws(() => framePngs(bytes.slice(0, bytes.length - 20)), /越界|截断/);
});

test("不是 PNG 的字节报错，不返回空结果", () => {
  assert.throws(() => framePngs(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9])), /不是 PNG/);
});

test("maxFrames 限制生效：只切前 N 帧并标 truncated", async () => {
  const frames = Array.from({ length: 5 }, (_, i) => solid(12, 12, [i * 20, 0, 0]));
  const bytes = await apng(frames, { delay: 100 });
  const out = framePngs(bytes, { maxFrames: 2 });
  assert.equal(out.total, 5);
  assert.equal(out.frames.length, 2);
  assert.equal(out.truncated, true);
  assert.deepEqual([...decodePng(out.frames[1].png).rgba], [...frames[1].data]);
});

test("maxFrames 传 0 或负数时至少给一帧，不会返回空数组", async () => {
  const bytes = await apng([solid(8, 8, [1, 1, 1]), solid(8, 8, [2, 2, 2])], { delay: 100 });
  assert.equal(framePngs(bytes, { maxFrames: 0 }).frames.length, 1);
  assert.equal(framePngs(bytes, { maxFrames: -3 }).frames.length, 1);
});

test("拆帧前校验画幅、帧控制方式和声明数量", async () => {
  const bytes = await apng([solid(8, 8, [255, 0, 0]), solid(8, 8, [0, 0, 255])]);
  for (const [type, offset, value, error] of [
    ["fcTL", 7, 0, /矩形/],
    ["fcTL", 15, 1, /矩形/],
    ["fcTL", 24, 3, /帧处理/],
    ["fcTL", 25, 2, /帧处理/],
    ["acTL", 3, 3, /帧数/],
  ]) {
    const copy = bytes.slice();
    readChunks(copy).find(c => c.type === type).body[offset] = value;
    assert.throws(() => framePngs(copy), error);
  }
});

test("帧矩形与 dispose/blend 原样带出来，面板才有依据合成", async () => {
  const bytes = await apng([solid(16, 16, [9, 9, 9]), solid(16, 16, [8, 8, 8])], { delay: 100 });
  const out = framePngs(bytes);
  for (const f of out.frames) {
    assert.equal(typeof f.dispose, "number");
    assert.equal(typeof f.blend, "number");
    assert.equal(f.index, out.frames.indexOf(f));
    assert.equal(f.delay, 100, "每帧时长跟着 fcTL 一起带出来");
  }
});

test("带 PLTE 的文件：调色板与 tRNS 跟在 IHDR 后面一起搬过去", async () => {
  const bytes = await apng([solid(10, 10, [5, 5, 5]), solid(10, 10, [6, 6, 6])], { delay: 100 });
  // 手工插一个 PLTE（结构上合法，内容假的），看它会不会被搬走
  const plte = makeChunk("PLTE", new Uint8Array([0, 0, 0, 255, 255, 255]));
  const withPlte = new Uint8Array(bytes.length + plte.length);
  withPlte.set(bytes.subarray(0, 33), 0); // 签名 + IHDR（8 + 25）
  withPlte.set(plte, 33);
  withPlte.set(bytes.subarray(33), 33 + plte.length);
  const out = framePngs(withPlte);
  for (const f of out.frames) {
    const types = readChunks(f.png).map((c) => c.type);
    assert.equal(types.indexOf("PLTE"), 1, "PLTE 必须紧跟在 IHDR 后面");
    assert.ok(types.indexOf("PLTE") < types.indexOf("IDAT"));
  }
});

test("60 帧上限是导出常量，跟「GIF 拆帧」同一个量级", () => {
  assert.equal(MAX_FRAMES, 60);
});

test("性能：60 帧 160×120 的切帧在 300 ms 内", async () => {
  const frames = Array.from({ length: 60 }, (_, i) => solid(160, 120, [i * 4, 255 - i * 4, 128]));
  const bytes = await apng(frames, { delay: 100 });
  const t0 = performance.now();
  const out = framePngs(bytes);
  const ms = performance.now() - t0;
  assert.equal(out.frames.length, 60);
  assert.ok(ms < 300, `${ms.toFixed(0)}ms 太慢`);
});
