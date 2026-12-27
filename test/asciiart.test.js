import test from "node:test";
import assert from "node:assert/strict";
import {
  CHARSETS,
  DEFAULT,
  MIN_COLS,
  MAX_COLS,
  charsetOf,
  normalize,
  rowsFor,
  asciiArt,
} from "../src/core/asciiart.js";

/** 造一张纯色图。 */
function solid(w, h, r, g, b, a = 255) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = a;
  }
  return data;
}

/** 左黑右白的竖分图。 */
function split(w, h) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const v = x < w / 2 ? 0 : 255;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  return data;
}

test("字符表都非空且首字符是空格", () => {
  assert.ok(CHARSETS.length >= 4);
  for (const [key, label, ramp] of CHARSETS) {
    assert.ok(key.length > 0);
    assert.ok(label.length > 0);
    assert.equal(ramp[0], " ", `${key} 应该从空格起`);
  }
  assert.deepEqual(charsetOf("none-such"), charsetOf(CHARSETS[0][0]));
  assert.equal(charsetOf("minimal").length, 5);
});

test("normalize 夹住列数与对比，坏参数回落默认", () => {
  assert.equal(normalize({ cols: 5 }).cols, MIN_COLS);
  assert.equal(normalize({ cols: 9999 }).cols, MAX_COLS);
  const c = normalize({ cols: "abc", mode: "nope", charset: "nope" });
  assert.equal(c.cols, DEFAULT.cols);
  assert.equal(c.mode, DEFAULT.mode);
  assert.equal(c.charset, DEFAULT.charset);
  assert.equal(normalize(null).cols, DEFAULT.cols);
  const e = normalize({ contrast: -5, gamma: 0, invert: 1 });
  assert.equal(e.contrast, 20);
  assert.equal(e.gamma, 40);
  assert.equal(e.invert, false, "只有 true 才算反相");
});

test("行数按字符宽高比折算", () => {
  assert.equal(rowsFor(200, 100, { cols: 100 }), 25);
  assert.equal(rowsFor(100, 200, { cols: 100 }), 100);
  assert.equal(rowsFor(0, 0, { cols: 80 }), 1);
});

test("纯白图在字符模式下全是空格", () => {
  const r = asciiArt(solid(60, 40, 255, 255, 255), 60, 40, { cols: 30 });
  assert.equal(r.rows, 10);
  assert.equal(r.lines.length, 10);
  assert.equal(r.lines[0].length, 30);
  assert.equal(r.ink, 0);
  assert.equal(r.text.split("\n").length, 10);
});

test("纯黑图在字符模式下是最重的字符", () => {
  const r = asciiArt(solid(60, 40, 0, 0, 0), 60, 40, { cols: 30, charset: "classic" });
  const ramp = charsetOf("classic");
  assert.equal(r.lines[0][0], ramp[ramp.length - 1]);
  assert.equal(r.ink, 1);
});

test("反相把黑白对调", () => {
  const ramp = charsetOf("classic");
  const dark = asciiArt(solid(40, 40, 0, 0, 0), 40, 40, { cols: 20 });
  const inv = asciiArt(solid(40, 40, 0, 0, 0), 40, 40, { cols: 20, invert: true });
  assert.equal(dark.lines[0][0], ramp[ramp.length - 1]);
  assert.equal(inv.lines[0][0], " ");
});

test("左黑右白：左边出重字符、右边出空格", () => {
  const r = asciiArt(split(80, 40), 80, 40, { cols: 40 });
  const line = r.lines[0];
  const ramp = charsetOf("classic");
  assert.equal(line[0], ramp[ramp.length - 1]);
  assert.equal(line[39], " ");
  assert.ok(r.ink > 0.3 && r.ink < 0.7, `覆盖率应在半数附近，实际 ${r.ink}`);
});

test("格内取平均，不是取中心一个像素", () => {
  // 棋盘格：每格平均是纯灰，取中心的话会得到纯黑或纯白
  const w = 40;
  const h = 40;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const v = (x + y) % 2 === 0 ? 0 : 255;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  const r = asciiArt(data, w, h, { cols: 20, charset: "classic" });
  const ramp = charsetOf("classic");
  assert.equal(r.lines[0][0], ramp[Math.round((1 - 0.5) * (ramp.length - 1))]);
});

test("透明像素按白底算，不会变成黑块", () => {
  assert.equal(asciiArt(solid(40, 40, 0, 0, 0, 0), 40, 40, { cols: 20 }).ink, 0);
});

test("对比拉高让偏暗的地方更暗", () => {
  // 亮度 100 是偏暗的一档：对比拉满会把它推离中灰、往黑的一头走
  const gray = solid(40, 40, 100, 100, 100);
  const ramp = charsetOf("classic");
  const soft = asciiArt(gray, 40, 40, { cols: 20, contrast: 100 });
  const hard = asciiArt(gray, 40, 40, { cols: 20, contrast: 300 });
  assert.equal(soft.lines[0][0], ramp[Math.round((1 - 100 / 255) * (ramp.length - 1))]);
  assert.ok(ramp.indexOf(hard.lines[0][0]) > ramp.indexOf(soft.lines[0][0]), `实际 ${hard.lines[0][0]}`);
});

test("gamma 调大整体变亮（字符更少）", () => {
  const gray = solid(40, 40, 110, 110, 110);
  const dark = asciiArt(gray, 40, 40, { cols: 20, gamma: 60 });
  const bright = asciiArt(gray, 40, 40, { cols: 20, gamma: 240 });
  const ramp = charsetOf("classic");
  assert.ok(ramp.indexOf(dark.lines[0][0]) > ramp.indexOf(bright.lines[0][0]));
});

test("盲文模式：纯黑满点、纯白全空", () => {
  const black = asciiArt(solid(40, 40, 0, 0, 0), 40, 40, { cols: 20, mode: "braille" });
  assert.equal(black.lines[0], "\u28ff".repeat(20));
  assert.equal(black.ink, 1);
  const white = asciiArt(solid(40, 40, 255, 255, 255), 40, 40, { cols: 20, mode: "braille" });
  assert.equal(white.lines[0], "\u2800".repeat(20));
  assert.equal(white.ink, 0);
});

test("盲文模式一个字符塞 2×4 个点，点数正好是字符模式的 8 倍", () => {
  const img = solid(64, 64, 0, 0, 0);
  const ramp = asciiArt(img, 64, 64, { cols: 20, mode: "ramp" });
  const brl = asciiArt(img, 64, 64, { cols: 20, mode: "braille" });
  assert.equal(ramp.lines[0].length, 20);
  assert.equal(brl.lines[0].length, 20);
  const dots = brl.lines.length * 4 * brl.lines[0].length * 2;
  const cells = ramp.lines.length * ramp.lines[0].length;
  assert.equal(dots, cells * 8);
});

test("盲文点序对得上：左列四格是 0x01/0x02/0x04/0x40", () => {
  // 40×40、20 列时一个盲文字符正好对 2×4 个像素，映射是一对一的
  const w = 40;
  const h = 40;
  const data = solid(w, h, 255, 255, 255);
  for (let y = 0; y < 4; y += 1) {
    const i = (y * w) * 4;
    data[i] = 0;
    data[i + 1] = 0;
    data[i + 2] = 0;
  }
  const r = asciiArt(data, w, h, { cols: 20, mode: "braille" });
  assert.equal(r.lines[0].charCodeAt(0) - 0x2800, 0x01 | 0x02 | 0x04 | 0x40);
  assert.equal(r.lines[0].charCodeAt(1) - 0x2800, 0);
});

test("列数比图片宽度还大也不崩（重复采样）", () => {
  const r = asciiArt(solid(4, 4, 0, 0, 0), 4, 4, { cols: 40 });
  assert.equal(r.lines[0].length, 40);
  assert.equal(r.ink, 1);
});

test("1×1 图片不崩", () => {
  const r = asciiArt(solid(1, 1, 0, 0, 0), 1, 1, { cols: 20 });
  assert.equal(r.rows, 10);
  assert.equal(r.lines[0].length, 20);
});

test("数据长度不够时返回空结果，不越界", () => {
  const r = asciiArt(new Uint8ClampedArray(4), 40, 40, { cols: 20 });
  assert.deepEqual(r.lines, [""]);
  assert.equal(r.text, "");
  assert.equal(r.ink, 0);
});
