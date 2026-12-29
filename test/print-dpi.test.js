import test from "node:test";
import assert from "node:assert/strict";
import { withPrintDpi } from "../src/core/print-dpi.js";
import { readChunks } from "../src/core/apng.js";
import { SIGNATURE, makeChunk, u32, crc32 } from "../src/core/png-chunks.js";

test("PNG 使用每米像素，替换已有的 pHYs，保留其他块的内容和 CRC", async () => {
  const header = makeChunk("IHDR", [...u32(1), ...u32(1), 8, 6, 0, 0, 0]);
  const payload = makeChunk("IDAT", [9,8,7,6,5,4]);
  const old = new Blob([SIGNATURE, header, makeChunk("pHYs", new Uint8Array(9)),
    makeChunk("sRGB", [1]), payload, makeChunk("IEND", [])], { type: "image/png" });
  const png = await withPrintDpi(await withPrintDpi(old, 72), 300);
  const bytes = new Uint8Array(await png.arrayBuffer());
  const chunks = readChunks(bytes);
  assert.deepEqual(chunks.map(c => c.type), ["IHDR", "sRGB", "pHYs", "IDAT", "IEND"]);
  const pos = chunks[2].body.byteOffset;
  assert.deepEqual([...chunks[2].body], [...u32(11811), ...u32(11811), 1]);
  assert.equal(new DataView(bytes.buffer).getUint32(pos + 9), crc32(bytes.subarray(pos - 4, pos + 9)));
  assert.deepEqual(bytes.slice(pos + 13, pos + 13 + payload.length), payload);
  assert.deepEqual(bytes.slice(8, 8 + header.length), header);
});

test("JPEG 缺少 JFIF 时补齐，重复设置只改变单位和密度", async () => {
  const rest = new Uint8Array([0xff, 0xdb, 0, 3, 7, 0xff, 0xd9]);
  const source = new Blob([new Uint8Array([255, 216]), rest], { type: "image/jpeg" });
  const first = await withPrintDpi(source, 300);
  const result = await withPrintDpi(first, 600);
  const bytes = new Uint8Array(await result.arrayBuffer());
  assert.equal(first.size, result.size);
  assert.equal(result.type, "image/jpeg");
  assert.equal(Buffer.from(bytes.subarray(6, 11)).toString(), "JFIF\0");
  assert.deepEqual([...bytes.subarray(13, 18)], [1, 2, 88, 2, 88]);
  assert.deepEqual(bytes.subarray(20), rest);
});

test("拒绝无效分辨率、格式及截断的文件头", async () => {
  for (const dpi of [0, 1.5, NaN, -1, 65536]) await assert.rejects(withPrintDpi(new Blob(), dpi), /分辨率/);
  await assert.rejects(withPrintDpi(new Blob(), 300), /只支持/);
  await assert.rejects(withPrintDpi(new Blob([SIGNATURE], { type: "image/png" }), 300), /PNG/);
  await assert.rejects(withPrintDpi(new Blob([], { type: "image/jpeg" }), 300), /JPEG/);
});
