import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  FIELDS,
  MAX_TIFF,
  buildApp1,
  countOf,
  crc32,
  isEmpty,
  isJpeg,
  isPng,
  normalize,
  readMeta,
  readPngText,
  supports,
  writeJpegMeta,
  writeMeta,
  writePngMeta,
} from "../src/core/metawrite.js";
import { inspectImage } from "../src/core/exif.js";

const META = {
  desc: "Sunset over the pier",
  artist: "YG",
  copyright: "(c) 2026 YG",
  software: "image-tool",
  dateTime: "2026-12-07 10:30:00",
};

function concat(...parts) {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let p = 0;
  for (const part of parts) {
    out.set(part, p);
    p += part.length;
  }
  return out;
}

/** 造一个结构完整、但没有真像素数据的 JPEG：SOI + APP0 + [APP1] + SOS + 扫描数据 + EOI */
function makeJpeg(app1 = null) {
  const soi = Uint8Array.from([0xff, 0xd8]);
  // APP0 的长度字段是 16，所以整段 18 字节：2 字节标记 + 16 字节（含长度字段本身）
  const app0 = Uint8Array.from([
    0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0,
  ]);
  const sos = Uint8Array.from([0xff, 0xda, 0x00, 0x08, 1, 1, 0, 0, 0x3f, 0]);
  const scan = Uint8Array.from([0x11, 0x22, 0x33, 0x44, 0x55, 0xff, 0xd9]);
  return app1 ? concat(soi, app0, app1, sos, scan) : concat(soi, app0, sos, scan);
}

function chunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

function makePng() {
  const sig = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, 4);
  view.setUint32(4, 4);
  ihdr[8] = 8; // 位深
  ihdr[9] = 6; // RGBA
  const idat = Uint8Array.from([0x78, 0x9c, 0x63, 0, 0, 0, 1, 0, 0x01]);
  return concat(sig, chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", new Uint8Array(0)));
}

test("五个字段与默认值", () => {
  assert.deepEqual(
    FIELDS.map(([key, label]) => [key, label]),
    [
      ["desc", "图像描述"],
      ["artist", "作者"],
      ["copyright", "版权"],
      ["software", "软件"],
      ["dateTime", "修改时间"],
    ],
  );
  assert.deepEqual(Object.keys(DEFAULT), ["desc", "artist", "copyright", "software", "dateTime"]);
  assert.equal(countOf(DEFAULT), 0);
  assert.equal(isEmpty(DEFAULT), true);
});

test("normalize 修剪空白、丢未知字段、非字符串当空", () => {
  const n = normalize({ desc: "  x  ", artist: 42, copyright: null, junk: "y" });
  assert.equal(n.desc, "x");
  assert.equal(n.artist, "");
  assert.equal(n.copyright, "");
  assert.equal("junk" in n, false);
  assert.deepEqual(normalize(null), DEFAULT);
});

test("countOf 数有值的项", () => {
  assert.equal(countOf(META), 5);
  assert.equal(countOf({ ...DEFAULT, artist: "YG" }), 1);
});

test("supports 只认 jpeg 与 png", () => {
  assert.equal(supports("jpeg"), true);
  assert.equal(supports("JPG"), true);
  assert.equal(supports("png"), true);
  assert.equal(supports("webp"), false);
  assert.equal(supports("avif"), false);
  assert.equal(supports(""), false);
});

test("没有内容就不造 APP1", () => {
  assert.equal(buildApp1(DEFAULT), null);
  assert.equal(buildApp1({ desc: "   " }), null);
});

test("APP1 的结构：标记、长度、Exif 标识、小端 TIFF 头", () => {
  const app1 = buildApp1(META);
  const view = new DataView(app1.buffer);
  assert.equal(app1[0], 0xff);
  assert.equal(app1[1], 0xe1);
  assert.equal(view.getUint16(2), app1.length - 2);
  assert.deepEqual([...app1.subarray(4, 10)], [0x45, 0x78, 0x69, 0x66, 0, 0]);
  assert.equal(String.fromCharCode(app1[10], app1[11]), "II");
  assert.equal(view.getUint16(12, true), 42);
  assert.equal(view.getUint32(14, true), 8);
  assert.equal(view.getUint16(18, true), 5); // 五个条目
  // 条目按 tag 升序：0x010e < 0x0131 < 0x0132 < 0x013b < 0x8298
  const tags = [];
  for (let i = 0; i < 5; i += 1) tags.push(view.getUint16(20 + i * 12, true));
  assert.deepEqual(tags, [0x010e, 0x0131, 0x0132, 0x013b, 0x8298]);
});

test("短值内联进偏移字段、长值走数据区", () => {
  const long = "This description is definitely longer than four";
  const app1 = buildApp1({ desc: long, artist: "Y" });
  const view = new DataView(app1.buffer);
  const count = view.getUint16(18, true);
  assert.equal(count, 2);
  const entries = [];
  for (let i = 0; i < count; i += 1) {
    const e = 20 + i * 12;
    entries.push({
      at: e,
      tag: view.getUint16(e, true),
      type: view.getUint16(e + 2, true),
      num: view.getUint32(e + 4, true),
      off: view.getUint32(e + 8, true),
    });
  }
  const artist = entries.find((x) => x.tag === 0x013b);
  const desc = entries.find((x) => x.tag === 0x010e);
  assert.equal(artist.type, 2);
  assert.equal(artist.num, 2); // "Y" 加结尾的 0
  assert.equal(app1[artist.at + 8], "Y".charCodeAt(0)); // 两个字节，内联在条目里
  assert.equal(app1[artist.at + 9], 0);
  assert.ok(desc.off >= 10 + count * 12); // 五十个字节放不下，偏移指向数据区（相对 TIFF 头）
  assert.equal(desc.num, long.length + 1);
});

test("元数据过长会明确报错", () => {
  assert.throws(() => buildApp1({ desc: "x".repeat(MAX_TIFF + 10) }), /元数据太长.*EXIF 一段最多/);
});

test("写进 JPEG 之后能用自家 EXIF 读回来", () => {
  const src = makeJpeg();
  const { bytes, added, format } = writeMeta(src, META);
  assert.equal(format, "jpeg");
  assert.ok(added > 0);
  const info = inspectImage(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  assert.equal(info.isJpeg, true);
  assert.equal(info.app1Count, 1);
  const map = new Map(info.fields.map((f) => [f.tag, f]));
  assert.equal(map.get(0x010e).value, META.desc);
  assert.equal(map.get(0x013b).value, META.artist);
  assert.equal(map.get(0x8298).value, META.copyright);
  assert.equal(map.get(0x0131).value, META.software);
  assert.equal(map.get(0x0132).value, META.dateTime);
});

test("新 APP1 紧跟在 SOI 之后", () => {
  const out = writeJpegMeta(makeJpeg(), META).bytes;
  assert.deepEqual([...out.subarray(0, 4)], [0xff, 0xd8, 0xff, 0xe1]);
});

test("旧的 EXIF 被替换，不会叠成两段", () => {
  const old = makeJpeg(buildApp1({ artist: "别人", desc: "旧的描述" }));
  assert.equal(old.length > makeJpeg().length, true);
  const out = writeJpegMeta(old, META);
  const info = inspectImage(out.bytes.buffer.slice(out.bytes.byteOffset, out.bytes.byteOffset + out.bytes.byteLength));
  assert.equal(info.app1Count, 1);
  const map = new Map(info.fields.map((f) => [f.tag, f.value]));
  assert.equal(map.get(0x013b), "YG");
  assert.equal(map.get(0x010e), META.desc);
});

test("SOS 之后的图像数据一个字节都不动", () => {
  const src = makeJpeg();
  const out = writeJpegMeta(src, META).bytes;
  const findSos = (b) => {
    for (let i = 0; i < b.length - 1; i += 1) if (b[i] === 0xff && b[i + 1] === 0xda) return i;
    return -1;
  };
  const a = findSos(src);
  const b = findSos(out);
  assert.ok(a > 0 && b > 0);
  assert.deepEqual([...out.subarray(b)], [...src.subarray(a)]);
});

test("空元数据只剥不写", () => {
  const old = makeJpeg(buildApp1({ artist: "别人" }));
  const out = writeJpegMeta(old, DEFAULT);
  assert.equal(out.added, 0);
  const info = inspectImage(out.bytes.buffer.slice(out.bytes.byteOffset, out.bytes.byteOffset + out.bytes.byteLength));
  assert.equal(info.app1Count, 0);
  assert.equal(out.bytes.length, makeJpeg().length);
});

test("同样的元数据连写两次字节相同", () => {
  const once = writeJpegMeta(makeJpeg(), META).bytes;
  const twice = writeJpegMeta(once, META).bytes;
  assert.deepEqual([...twice], [...once]);
});

test("不是 JPEG 就原样返回", () => {
  const junk = Uint8Array.from([1, 2, 3, 4]);
  const out = writeJpegMeta(junk, META);
  assert.equal(out.added, 0);
  assert.equal(out.bytes, junk);
  assert.equal(isJpeg(junk), false);
});

test("PNG 写 iTXt 之后能读回来（中文按 UTF-8 不走样）", () => {
  const src = makePng();
  assert.equal(isPng(src), true);
  const { bytes, added, format } = writeMeta(src, { ...META, copyright: "© 2026 老王" });
  assert.equal(format, "png");
  assert.ok(added > 0);
  const text = readPngText(bytes);
  assert.equal(text.Description, META.desc);
  assert.equal(text.Author, META.artist);
  assert.equal(text.Copyright, "© 2026 老王");
  assert.equal(text.Software, META.software);
  assert.equal(text["Creation Time"], META.dateTime);
});

test("PNG 的原有块结构与 CRC 保持完好", () => {
  const src = makePng();
  const out = writePngMeta(src, META).bytes;
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  const types = [];
  let p = 8;
  while (p + 12 <= out.length) {
    const len = view.getUint32(p);
    types.push(String.fromCharCode(out[p + 4], out[p + 5], out[p + 6], out[p + 7]));
    assert.equal(view.getUint32(p + 8 + len), crc32(out.subarray(p + 4, p + 8 + len)));
    p += 12 + len;
  }
  assert.deepEqual(types, ["IHDR", "IDAT", "iTXt", "iTXt", "iTXt", "iTXt", "iTXt", "IEND"]);
});

test("PNG 连写两次不会叠块", () => {
  const once = writePngMeta(makePng(), META).bytes;
  const twice = writePngMeta(once, META).bytes;
  assert.deepEqual([...twice], [...once]);
  const view = new DataView(twice.buffer, twice.byteOffset, twice.byteLength);
  let count = 0;
  let p = 8;
  while (p + 12 <= twice.length) {
    const len = view.getUint32(p);
    if (String.fromCharCode(twice[p + 4], twice[p + 5], twice[p + 6], twice[p + 7]) === "iTXt") count += 1;
    p += 12 + len;
  }
  assert.equal(count, 5);
});

test("CRC 坏掉的文本块被跳过", () => {
  const out = writePngMeta(makePng(), { artist: "YG" }).bytes;
  // 找到 Author 那个 iTXt，改它数据区里的一个字节，CRC 就对不上了
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  let p = 8;
  let hit = -1;
  while (p + 12 <= out.length) {
    const len = view.getUint32(p);
    const type = String.fromCharCode(out[p + 4], out[p + 5], out[p + 6], out[p + 7]);
    if (type === "iTXt" && out[p + 8] === 0x41 && out[p + 9] === 0x75) hit = p + 8;
    p += 12 + len;
  }
  assert.ok(hit > 0);
  const broken = Uint8Array.from(out);
  broken[hit + 4] = 0x21; // Author 里的 h 换成 !
  const text = readPngText(broken);
  assert.equal("Author" in text, false);
});

test("PNG 空元数据原样返回", () => {
  const src = makePng();
  const out = writePngMeta(src, DEFAULT);
  assert.equal(out.added, 0);
  assert.deepEqual([...out.bytes], [...src]);
});

test("writeMeta 按魔数分派，认不出的原样返回", () => {
  assert.equal(writeMeta(makeJpeg(), META).format, "jpeg");
  assert.equal(writeMeta(makePng(), META).format, "png");
  const junk = Uint8Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const out = writeMeta(junk, META);
  assert.equal(out.format, "");
  assert.equal(out.added, 0);
  assert.deepEqual([...out.bytes], [...junk]);
});

test("JPEG 里的中文按 UTF-8 存，读回来还是原文", () => {
  const out = writeJpegMeta(makeJpeg(), { copyright: "版权所有" }).bytes;
  const info = inspectImage(out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength));
  const field = info.fields.find((f) => f.tag === 0x8298);
  assert.equal(field.value, "版权所有");
  // 字节确实是 UTF-8：「版」是 E7 89 88，不是 Big5/GBK
  let found = false;
  for (let i = 0; i < out.length - 2; i += 1) {
    if (out[i] === 0xe7 && out[i + 1] === 0x89 && out[i + 2] === 0x88) found = true;
  }
  assert.equal(found, true);
});

test("老文件里的 Latin-1 字节不会被 UTF-8 解坏", () => {
  // 「François」按 Latin-1 存成 François：UTF-8 解码会失败，必须退回逐字节
  const latin1 = new Uint8Array([...Buffer.from("Fran", "latin1"), 0xe7, ...Buffer.from("ois", "latin1"), 0]);
  const dataAt = 8 + 2 + 12 + 4; // 头 8 + 条目数 2 + 一条 12 + 下一个 IFD 指针 4
  const tiff = new Uint8Array(dataAt + latin1.length);
  const dv = new DataView(tiff.buffer);
  tiff[0] = 0x49; tiff[1] = 0x49; dv.setUint16(2, 42, true); dv.setUint32(4, 8, true);
  dv.setUint16(8, 1, true); dv.setUint16(10, 0x013b, true); dv.setUint16(12, 2, true);
  dv.setUint32(14, latin1.length, true); dv.setUint32(18, dataAt, true);
  dv.setUint32(20, 0, true); // 没有下一个 IFD
  tiff.set(latin1, dataAt);
  // 包成 JPEG：SOI + APP1(Exif) + EOI —— inspectImage 只认 JPEG
  const app1 = new Uint8Array(2 + 6 + tiff.length);
  new DataView(app1.buffer).setUint16(0, 2 + 6 + tiff.length, false);
  app1.set([0x45, 0x78, 0x69, 0x66, 0, 0], 2); // "Exif\0\0"
  app1.set(tiff, 8);
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, ...app1, 0xff, 0xd9]);
  const info = inspectImage(jpeg.buffer);
  const field = info.fields.find((f) => f.tag === 0x013b);
  assert.equal(field.value, "François");
});

test("写进 JPEG 的字段能读回来", () => {
  const { bytes } = writeMeta(makeJpeg(), META);
  assert.deepEqual(readMeta(bytes), META);
});

test("写进 PNG 的字段能读回来", () => {
  const { bytes } = writeMeta(makePng(), META);
  assert.deepEqual(readMeta(bytes), META);
});

test("没元数据的文件读回来是空的", () => {
  assert.deepEqual(readMeta(makeJpeg()), DEFAULT);
  assert.deepEqual(readMeta(makePng()), DEFAULT);
});

test("认不出的格式读回来是空的，不抛错", () => {
  assert.deepEqual(readMeta(new Uint8Array([1, 2, 3, 4])), DEFAULT);
});
