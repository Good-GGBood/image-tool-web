import { test } from "node:test";
import assert from "node:assert/strict";
import { createPdf, layout, countPdfPages, readStartXref, SIZES } from "../src/core/pdf.js";

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0xff, 0xd9]);
const text = (bytes) => {
  let s = "";
  for (const c of bytes) s += c >= 32 && c < 127 ? String.fromCharCode(c) : c === 10 ? "\n" : " ";
  return s;
};

test("文件头是 PDF 版本号，结尾有 %%EOF", () => {
  const out = createPdf([{ jpeg: JPEG, width: 100, height: 80 }]);
  assert.equal(text(out.slice(0, 8)), "%PDF-1.4");
  assert.match(text(out.slice(-16)), /%%EOF/);
});

test("页数、对象数与图片数量一致", () => {
  const one = createPdf([{ jpeg: JPEG, width: 100, height: 80 }]);
  const three = createPdf(
    [0, 1, 2].map(() => ({ jpeg: JPEG, width: 100, height: 80 })),
  );
  assert.equal(countPdfPages(one), 1);
  assert.equal(countPdfPages(three), 3);
  // 1 目录 + 2 页面树 + 每页 3 个对象 = 11，trailer 的 /Size 是对象数 + 1
  assert.match(text(three), /\/Count 3/);
  assert.match(text(three), /\/Size 12/);
});

test("startxref 指向的字节确实是 xref 关键字", () => {
  const out = createPdf([{ jpeg: JPEG, width: 640, height: 480 }], { size: "a4" });
  const at = readStartXref(out);
  assert.ok(at > 0);
  assert.equal(text(out.slice(at, at + 4)), "xref");
});

test("JPEG 原始字节被原样写进流，没有二次编码", () => {
  const out = createPdf([{ jpeg: JPEG, width: 100, height: 80 }]);
  const s = text(out);
  assert.match(s, /\/Filter \/DCTDecode/);
  assert.match(s, /\/ColorSpace \/DeviceRGB/);
  // 找一个 FFD8 起点，确认后面跟着原始 JPEG 尾巴
  let found = false;
  for (let i = 0; i < out.length - JPEG.length; i++) {
    if (out[i] === 0xff && out[i + 1] === 0xd8) {
      found = JPEG.every((b, j) => out[i + j] === b);
      if (found) break;
    }
  }
  assert.ok(found, "JPEG 字节没有原样出现");
});

test("跟随图片时页面尺寸就是图片像素", () => {
  assert.deepEqual(layout(800, 600, "auto"), { pageW: 800, pageH: 600, x: 0, y: 0, w: 800, h: 600 });
});

test("A4 下按短边等比缩放并居中，留出边距", () => {
  const b = layout(800, 600, "a4", 20);
  assert.equal(b.pageW, 595.28);
  assert.equal(b.pageH, 841.89);
  // 800×600 是横图，宽度顶到可用宽度 555.28，高度按 0.75 比例
  assert.ok(Math.abs(b.w - 555.28) < 0.5);
  assert.ok(Math.abs(b.h - 416.46) < 0.5);
  assert.ok(Math.abs(b.x - 20) < 0.01);
  assert.ok(b.y > 200 && b.y < 220, "垂直居中");
});

test("竖图在 A4 上受高度限制", () => {
  const b = layout(600, 2000, "a4", 20);
  assert.ok(Math.abs(b.h - (841.89 - 40)) < 0.5);
  assert.ok(b.w < b.h);
});

test("边距被夹住，不会大过纸张", () => {
  const b = layout(100, 100, "a4", 9999);
  assert.ok(b.x >= 0 && b.y >= 0);
  assert.ok(b.w > 0 && b.h > 0);
});

test("空页列表直接报错", () => {
  assert.throws(() => createPdf([]), /没有可导出的图片/);
});

test("尺寸预设覆盖跟随图片与三种纸张", () => {
  assert.deepEqual(SIZES.map((s) => s.key), ["auto", "a4", "a5", "letter"]);
});
