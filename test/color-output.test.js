import assert from "node:assert/strict";
import test from "node:test";
import { readChunks } from "../src/core/apng.js";
import { tagCanvasOutput } from "../src/core/color-output.js";
import { profileOf } from "../src/core/colorspace.js";
import { inflateIcc, locateIcc, parseIcc } from "../src/core/icc.js";
import { SIGNATURE, makeChunk } from "../src/core/png-chunks.js";

async function verify(blob, target) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const found = locateIcc(bytes);
  assert.ok(found);
  const raw = found.compressed ? await inflateIcc(found.data) : found.data;
  assert.equal(new DataView(raw.buffer, raw.byteOffset).getUint32(0), raw.length);
  const parsed = parseIcc(raw);
  assert.equal(parsed.space.name, target.label);
  assert.equal(parsed.description, target.label);
  return bytes;
}

test("PNG：去掉冲突的色彩块，替换已有配置，不改动图像数据", async () => {
  const payload = Uint8Array.of(1, 2, 3);
  const png = new Blob([
    SIGNATURE, makeChunk("IHDR", new Uint8Array(13)), makeChunk("sRGB", [0]),
    makeChunk("gAMA", [0, 0, 177, 143]), makeChunk("IDAT", payload), makeChunk("IEND", []),
  ], { type: "image/png" });
  let result = png;
  for (const key of ["p3", "adobe", "srgb"]) {
    const target = profileOf(key);
    result = await tagCanvasOutput(result, target);
    const chunks = readChunks(await verify(result, target));
    assert.deepEqual(chunks.map(c => c.type), ["IHDR", "iCCP", "IDAT", "IEND"]);
    assert.deepEqual(chunks[2].body, payload);
  }
});

test("JPEG：替换旧 ICC，不删除其他 APP2 段或改变扫描数据", async () => {
  const header = Uint8Array.of(255, 216, 255, 226, 0, 5, 65, 66, 67);
  // 读取器可能在第一个 SOF 就确定色彩配置；不能把 ICC 放到 SOS 前、SOF 后。
  const frame = Uint8Array.of(255, 192, 0, 11, 8, 0, 1, 0, 1, 1, 1, 17, 0);
  const scan = Uint8Array.of(255, 218, 0, 2, 0, 1, 2, 255, 217);
  let result = new Blob([header, frame, scan], { type: "image/jpeg" });
  for (const key of ["srgb", "p3", "adobe"]) {
    const target = profileOf(key);
    result = await tagCanvasOutput(result, target);
    const bytes = await verify(result, target);
    assert.deepEqual(bytes.subarray(0, header.length), header);
    assert.deepEqual(bytes.subarray(-scan.length - frame.length, -scan.length), frame);
    assert.deepEqual(bytes.subarray(-scan.length), scan);
  }
});

test("损坏或不支持的编码不能冒充有目标配置的文件", async () => {
  for (const type of ["image/png", "image/jpeg", "image/webp"]) {
    await assert.rejects(tagCanvasOutput(new Blob([], { type }), profileOf("p3")), /写入色彩配置/);
  }
});
