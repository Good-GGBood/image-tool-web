// EXIF 解析只吃 ArrayBuffer，不碰 DOM，可以在 Node 里直接测。

import test from "node:test";
import assert from "node:assert/strict";
import { inspectFile, inspectImage, readExif, stripExif, scanJpeg } from "../src/core/exif.js";

/** 拼一张最小 JPEG：SOI + 可选 APP1/Exif + 一个假 SOS 段 */
function fakeJpeg({ make, model, dateTime, gps }) {
  const ascii = (s) => {
    const b = new Uint8Array(s.length + 1);
    for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
    return b;
  };

  const fields = [];
  if (make) fields.push([0x010f, ascii(make)]);
  if (model) fields.push([0x0110, ascii(model)]);
  if (dateTime) fields.push([0x0132, ascii(dateTime)]);

  const count = fields.length + (gps ? 1 : 0);
  const ifd0Len = 2 + count * 12 + 4;
  let off = 8 + ifd0Len;
  const placements = fields.map(([, data]) => {
    const at = off;
    off += data.length;
    return at;
  });

  const tiff = new Uint8Array(off);
  const dv = new DataView(tiff.buffer);
  tiff[0] = 0x4d;
  tiff[1] = 0x4d; // big-endian
  dv.setUint16(2, 42, false);
  dv.setUint32(4, 8, false);
  dv.setUint16(8, count, false);

  let p = 10;
  fields.forEach(([tag, data], i) => {
    dv.setUint16(p, tag, false);
    dv.setUint16(p + 2, 2, false); // ASCII
    dv.setUint32(p + 4, data.length, false);
    dv.setUint32(p + 8, placements[i], false);
    p += 12;
  });
  if (gps) {
    dv.setUint16(p, 0x8825, false);
    dv.setUint16(p + 2, 4, false);
    dv.setUint32(p + 4, 1, false);
    dv.setUint32(p + 8, 0, false);
    p += 12;
  }
  dv.setUint32(p, 0, false);
  fields.forEach(([, data], i) => tiff.set(data, placements[i]));

  const body = new Uint8Array(6 + tiff.length);
  body.set([0x45, 0x78, 0x69, 0x66, 0, 0], 0); // "Exif\0\0"
  body.set(tiff, 6);

  const app1 = new Uint8Array(4 + body.length);
  app1[0] = 0xff;
  app1[1] = 0xe1;
  const len = body.length + 2;
  app1[2] = (len >> 8) & 0xff;
  app1[3] = len & 0xff;
  app1.set(body, 4);

  const sos = new Uint8Array([0xff, 0xda, 0x00, 0x02, 0x01, 0x02, 0x03]);
  const out = new Uint8Array(2 + app1.length + sos.length);
  out[0] = 0xff;
  out[1] = 0xd8;
  out.set(app1, 2);
  out.set(sos, 2 + app1.length);
  return out;
}

const ab = (u8) => u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.length);

test("读出相机型号与拍摄时间", () => {
  const info = readExif(ab(fakeJpeg({ make: "Apple", model: "iPhone 15 Pro", dateTime: "2025:11:20 14:33:01" })));
  assert.equal(info.make, "Apple");
  assert.equal(info.model, "iPhone 15 Pro");
  assert.equal(info.dateTime, "2025:11:20 14:33:01");
  assert.equal(info.hasGps, false);
});

test("GPS 指针在 IFD0 里能被识别", () => {
  const info = readExif(ab(fakeJpeg({ make: "Canon", gps: true })));
  assert.equal(info.hasGps, true);
});

test("非 JPEG 返回 null", () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  assert.equal(readExif(ab(png)), null);
});

test("不带 EXIF 的 JPEG 返回 null", () => {
  const bare = new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0x00, 0x02, 0x39, 0x39]);
  assert.equal(readExif(ab(bare)), null);
});

test("stripExif 删除 APP1 段且保留 SOS 之后的原始字节", () => {
  const src = fakeJpeg({ make: "Nikon", model: "Z6" });
  const { bytes, removed } = stripExif(ab(src));
  assert.ok(removed > 0);
  assert.equal(bytes.length, src.length - removed);
  // 头仍是 SOI，后面直接进 SOS
  assert.equal(bytes[0], 0xff);
  assert.equal(bytes[1], 0xd8);
  assert.deepEqual([...bytes.subarray(2, 8)], [0xff, 0xda, 0x00, 0x02, 0x01, 0x02]);
  // 剥完再解析，应当读不到任何 EXIF
  assert.equal(readExif(ab(bytes)), null);
});

test("scanJpeg 在 SOS 前停止扫描", () => {
  const { app1, isJpeg } = scanJpeg(fakeJpeg({ make: "Sony" }));
  assert.equal(isJpeg, true);
  assert.equal(app1.filter((s) => s.isExif).length, 1);
});

test("文件头分段读取，能跨过大 ICC、标记填充和多个 EXIF，不读取整张照片", async () => {
  const soi = Uint8Array.of(0xff, 0xd8);
  const icc = new Uint8Array(62002);
  icc.set([0xff, 0xe2, 0xf2, 0x30]);
  const xmp = Uint8Array.of(0xff, 0xe1, 0, 6, 88, 77, 80, 0);
  const fill = Uint8Array.of(0xff, 0xff);
  const fake = fakeJpeg({ make: "Camera" });
  const first = fake.subarray(2, -7);
  const gps = fakeJpeg({ gps: true }).subarray(2, -7);
  const rest = fake.subarray(-7);
  const payload = new Uint8Array(2 * 1024 * 1024);
  const file = new Blob([soi, icc, fill, first, xmp, gps, rest, payload], { type: "image/jpeg" });
  let bytesRead = 0;
  const view = {
    size: file.size, type: file.type,
    slice(a, b) { bytesRead += b - a; return file.slice(a, b); },
  };
  const result = await inspectFile(view);
  assert.equal(result.app1Count, 2);
  assert.equal(result.hasGps, true);
  assert.equal(result.summary.make, "Camera");
  assert.ok(bytesRead <= 16384, "只需要两个 8 KiB 窗口");
  const original = await file.arrayBuffer();
  assert.deepEqual(inspectImage(original).fields, result.fields);
  const clean = result.withoutExif();
  const expected = new Blob([soi, icc, fill, xmp, rest, payload]);
  assert.equal(clean.type, file.type);
  assert.deepEqual(await clean.arrayBuffer(), await expected.arrayBuffer());
  assert.deepEqual(stripExif(original).bytes, new Uint8Array(await clean.arrayBuffer()));
});

test("EXIF 内容跨过读取窗口时，仍能读到段尾数据", async () => {
  const make = "A".repeat(32768);
  const file = new Blob([fakeJpeg({ make, model: "Camera Model" })]);
  assert.equal((await inspectFile(file)).summary.model, "Camera Model");
});

test("切图时取消已有的读取，不再继续读取下一段", async () => {
  const controller = new AbortController();
  const file = new Blob([fakeJpeg({ make: "A".repeat(32768) })]);
  let count = 0;
  const pending = inspectFile({
    size: file.size,
    slice(a, b) { count++; return file.slice(a, b); },
  }, controller.signal);
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(count, 1);
});

test("不完整的 APP1、非 JPEG 和图像数据中的假标签不会触发误删", async () => {
  for (const bytes of [
    fakeJpeg({ make: "Camera" }).slice(0, -10),
    Uint8Array.of(0xff, 0xd8, 0xff, 0xe1, 0, 1, 0xff, 0xd9),
    Uint8Array.of(0x89, 0x50, ...fakeJpeg({ gps: true }).subarray(2)),
    Uint8Array.of(0xff, 0xd8, 0xff, 0xda, 0, 2, ...fakeJpeg({ gps: true })),
    Uint8Array.of(0xff, 0xd8, 0xff, 0xd9, ...fakeJpeg({ gps: true }).subarray(2)),
  ]) {
    const info = await inspectFile(new Blob([bytes]));
    assert.equal(info.app1Count, 0);
    assert.equal(stripExif(bytes).removed, 0);
    assert.deepEqual(new Uint8Array(await info.withoutExif().arrayBuffer()), bytes);
  }
});
