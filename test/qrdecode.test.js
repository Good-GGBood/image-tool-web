import assert from "node:assert/strict";
import test from "node:test";

import { encodeQr } from "../src/core/qr.js";
import { decodeQr, firstLine } from "../src/core/qrdecode.js";

/** 把点阵铺成 RGBA：scale 像素一格，四周 quiet 格静区 */
function render(qr, scale = 4, quiet = 4, invert = false) {
  const size = qr.size + quiet * 2;
  const w = size * scale;
  const h = w;
  const data = new Uint8ClampedArray(w * h * 4);
  const dark = invert ? 255 : 0;
  const light = invert ? 0 : 255;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const mx = Math.floor(x / scale) - quiet;
      const my = Math.floor(y / scale) - quiet;
      const on = mx >= 0 && my >= 0 && mx < qr.size && my < qr.size && qr.modules[my * qr.size + mx] === 1;
      const i = (y * w + x) * 4;
      const v = on ? dark : light;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  return { data, width: w, height: h };
}

test("qrdecode: 普通网址能读回来", () => {
  const qr = encodeQr("https://example.com/a?b=1");
  const img = render(qr);
  const got = decodeQr(img.data, img.width, img.height);
  assert.ok(got);
  assert.equal(got.text, "https://example.com/a?b=1");
  assert.equal(got.version, qr.version);
});

test("qrdecode: 中文按 UTF-8 读回来", () => {
  const qr = encodeQr("中文内容测试");
  const img = render(qr);
  const got = decodeQr(img.data, img.width, img.height);
  assert.equal(got.text, "中文内容测试");
  assert.equal(got.bytes, new TextEncoder().encode("中文内容测试").length);
});

test("qrdecode: 高版本（10 版）也能读", () => {
  const text = "x".repeat(240);
  const qr = encodeQr(text, { ecc: "L", maxVersion: 10 });
  assert.equal(qr.version, 10);
  const img = render(qr, 3, 4);
  const got = decodeQr(img.data, img.width, img.height);
  assert.equal(got.text, text);
});

test("qrdecode: 小版本（1 版）也能读", () => {
  const qr = encodeQr("hi", { ecc: "H" });
  assert.equal(qr.version, 1);
  const img = render(qr, 6, 2);
  const got = decodeQr(img.data, img.width, img.height);
  assert.equal(got.text, "hi");
});

test("qrdecode: 反色码（白码黑底）也能读", () => {
  const qr = encodeQr("inverted-ok");
  const img = render(qr, 4, 4, true);
  const got = decodeQr(img.data, img.width, img.height);
  assert.equal(got.text, "inverted-ok");
});

test("qrdecode: 传 invert:false 就不再试反色", () => {
  const qr = encodeQr("only-normal");
  const img = render(qr, 4, 4, true);
  assert.equal(decodeQr(img.data, img.width, img.height, { invert: false }), null);
});

test("qrdecode: 四个角点落在画面里", () => {
  const qr = encodeQr("corners");
  const img = render(qr, 4, 4);
  const got = decodeQr(img.data, img.width, img.height);
  assert.equal(got.corners.length, 4);
  for (const p of got.corners) {
    assert.ok(p.x >= 0 && p.x <= img.width && p.y >= 0 && p.y <= img.height);
  }
});

test("qrdecode: 没有码的纯色图返回 null", () => {
  const w = 64;
  const h = 64;
  const data = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  assert.equal(decodeQr(data, w, h), null);
});

test("qrdecode: 纯噪声返回 null", () => {
  const w = 80;
  const h = 80;
  const data = new Uint8ClampedArray(w * h * 4);
  let s = 7;
  for (let i = 0; i < data.length; i += 4) {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    const v = s % 256;
    data[i] = v;
    data[i + 1] = v;
    data[i + 2] = v;
    data[i + 3] = 255;
  }
  assert.equal(decodeQr(data, w, h), null);
});

test("qrdecode: 尺寸或数据不对时直接返回 null，不抛错", () => {
  assert.equal(decodeQr(null, 10, 10), null);
  assert.equal(decodeQr(new Uint8ClampedArray(16), 10, 10), null);
  assert.equal(decodeQr(new Uint8ClampedArray(400), 0, 10), null);
});

test("qrdecode: 同一张图读两次结果一样", () => {
  const qr = encodeQr("stable");
  const img = render(qr, 4, 3);
  const a = decodeQr(img.data, img.width, img.height);
  const b = decodeQr(img.data, img.width, img.height);
  assert.equal(a.text, b.text);
  assert.deepEqual(a.corners, b.corners);
});

test("qrdecode: firstLine 只取第一行并折长", () => {
  assert.equal(firstLine("第一行\n第二行"), "第一行");
  assert.equal(firstLine(""), "");
  assert.equal(firstLine(null), "");
  assert.equal(firstLine("a".repeat(200), 10), "aaaaaaaaaa…");
  assert.equal(firstLine("短", 10), "短");
});
