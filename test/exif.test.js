// EXIF 解析只吃 ArrayBuffer，不碰 DOM，可以在 Node 里直接测。

import test from "node:test";
import assert from "node:assert/strict";
import { readExif, stripExif, scanJpeg } from "../src/core/exif.js";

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
