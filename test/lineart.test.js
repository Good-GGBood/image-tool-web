import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT, MAX_THICKNESS, MODES, isIdentity, lineArt, normalize } from "../src/core/lineart.js";

function solid(w, h, r, g, b, a = 255) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = a;
  }
  return { data, width: w, height: h };
}

/** 左半黑右半白，竖边正好在 x = w/2。 */
function halfSplit(w, h) {
  const f = solid(w, h, 0, 0, 0);
  for (let y = 0; y < h; y += 1) {
    for (let x = w / 2; x < w; x += 1) {
      const i = (y * w + x) * 4;
      f.data[i] = 255;
      f.data[i + 1] = 255;
      f.data[i + 2] = 255;
    }
  }
  return f;
}

function lumaAt(f, x, y) {
  const i = (y * f.width + x) * 4;
  return f.data[i] * 0.299 + f.data[i + 1] * 0.587 + f.data[i + 2] * 0.114;
}

test("normalize 兜住坏参数", () => {
  assert.deepEqual(normalize(), {
    strength: DEFAULT.strength,
    threshold: DEFAULT.threshold,
    thickness: DEFAULT.thickness,
    mode: DEFAULT.mode,
    color: DEFAULT.color,
  });
  assert.equal(normalize({ mode: "nope" }).mode, "ink");
  assert.equal(normalize({ strength: -5 }).strength, 0);
  assert.equal(normalize({ strength: 300 }).strength, 100);
  assert.equal(normalize({ strength: "" }).strength, DEFAULT.strength);
  assert.equal(normalize({ threshold: 400 }).threshold, 100);
  assert.equal(normalize({ thickness: 0 }).thickness, 1);
  assert.equal(normalize({ thickness: 99 }).thickness, MAX_THICKNESS);
  assert.equal(normalize({ thickness: 2.6 }).thickness, 3);
  assert.equal(normalize({ color: "red" }).color, DEFAULT.color);
  assert.equal(normalize({ color: "#FF0000" }).color, "#FF0000");
  assert.ok(MODES.every(([key]) => ["ink", "glow", "overlay"].includes(key)));
});

test("isIdentity：强度为 0 或没给参数就不干活", () => {
  assert.equal(isIdentity(), true);
  assert.equal(isIdentity({ strength: 0 }), true);
  assert.equal(isIdentity({ strength: 0.4 }), true);
  assert.equal(isIdentity({ strength: 1 }), false);
});

test("强度 0 一个字节都不动", () => {
  const f = halfSplit(8, 4);
  const before = Array.from(f.data);
  const r = lineArt(f.data, 8, 4, { strength: 0 });
  assert.equal(r.touched, false);
  assert.deepEqual(Array.from(f.data), before);
});

test("平场出白纸：没有梯度就没有线", () => {
  const f = solid(6, 6, 120, 120, 120);
  const r = lineArt(f.data, 6, 6, { strength: 100, mode: "ink" });
  assert.equal(r.touched, true);
  assert.equal(r.marks, 0);
  assert.equal(f.data[0], 255);
  assert.equal(f.data[1], 255);
  assert.equal(f.data[2], 255);
});

test("黑底模式下平场全黑", () => {
  const f = solid(6, 6, 120, 120, 120);
  lineArt(f.data, 6, 6, { strength: 100, mode: "glow" });
  assert.equal(f.data[0], 0);
  assert.equal(f.data[1], 0);
  assert.equal(f.data[2], 0);
});

test("描图模式下平场保持原样", () => {
  const f = solid(6, 6, 120, 90, 60);
  lineArt(f.data, 6, 6, { strength: 100, mode: "overlay" });
  assert.deepEqual(Array.from(f.data.slice(0, 3)), [120, 90, 60]);
});

test("竖边被画成线，远处仍是白纸", () => {
  const f = halfSplit(16, 8);
  const r = lineArt(f.data, 16, 8, { strength: 100, mode: "ink" });
  assert.ok(r.marks > 0, "边上应该有像素");
  assert.ok(lumaAt(f, 8, 4) < 200, `边左侧应压暗，实际 ${lumaAt(f, 8, 4)}`);
  assert.ok(lumaAt(f, 15, 4) > 250, `最右边应是白纸，实际 ${lumaAt(f, 15, 4)}`);
});

test("阈值拉高只剩最硬的边，弱边被丢掉", () => {
  // 黑白硬边是最强的边，阈值拉满也照样留下；所以这里用一条只有 12 级差的弱边来验
  const f = solid(16, 8, 100, 100, 100);
  for (let y = 0; y < 8; y += 1) {
    for (let x = 8; x < 16; x += 1) {
      const i = (y * 16 + x) * 4;
      f.data[i] = 112;
      f.data[i + 1] = 112;
      f.data[i + 2] = 112;
    }
  }
  const weak = lineArt(f.data.slice(), 16, 8, { strength: 100, threshold: 40 });
  assert.equal(weak.marks, 0);
  const kept = lineArt(f.data.slice(), 16, 8, { strength: 100, threshold: 0 });
  assert.ok(kept.marks > 0, "低阈值应该看得见这条弱边");
});

test("阈值放低，留下的像素更多", () => {
  // 一张弱渐变的图：只有低阈值才认得出边
  const f = solid(16, 16, 100, 100, 100);
  for (let y = 0; y < 16; y += 1) {
    for (let x = 8; x < 16; x += 1) {
      const i = (y * 16 + x) * 4;
      f.data[i] = 108;
      f.data[i + 1] = 108;
      f.data[i + 2] = 108;
    }
  }
  const low = lineArt(f.data.slice(), 16, 16, { strength: 100, threshold: 0 }).marks;
  const high = lineArt(f.data.slice(), 16, 16, { strength: 100, threshold: 90 }).marks;
  assert.ok(low > high, `低阈值应更多，实际 ${low} vs ${high}`);
});

test("强度一半时线更淡", () => {
  const full = halfSplit(16, 8);
  lineArt(full.data, 16, 8, { strength: 100, mode: "ink" });
  const half = halfSplit(16, 8);
  lineArt(half.data, 16, 8, { strength: 50, mode: "ink" });
  const dark = Math.min(...[0, 1, 2, 3, 4, 5, 6, 7].map((x) => lumaAt(full, x + 4, 4)));
  const light = Math.min(...[0, 1, 2, 3, 4, 5, 6, 7].map((x) => lumaAt(half, x + 4, 4)));
  assert.ok(light > dark, `半强度应更亮，实际 ${light} vs ${dark}`);
});

test("加粗让线真的变宽，而不是变亮", () => {
  const thin = halfSplit(24, 8);
  lineArt(thin.data, 24, 8, { strength: 100, thickness: 1, mode: "ink" });
  const fat = halfSplit(24, 8);
  lineArt(fat.data, 24, 8, { strength: 100, thickness: 3, mode: "ink" });
  const count = (f) => {
    let n = 0;
    for (let x = 0; x < 24; x += 1) if (lumaAt(f, x, 4) < 250) n += 1;
    return n;
  };
  assert.ok(count(fat) > count(thin), `粗线应覆盖更多列，实际 ${count(fat)} vs ${count(thin)}`);
});

test("线色可以指定", () => {
  const f = halfSplit(16, 8);
  lineArt(f.data, 16, 8, { strength: 100, mode: "ink", color: "#ff0000" });
  const i = (4 * 16 + 8) * 4;
  assert.equal(f.data[i], 255);
  assert.ok(f.data[i + 1] < 120, `绿通道应被压下去，实际 ${f.data[i + 1]}`);
});

test("透明像素原样保留，透明通道一概不动", () => {
  const f = halfSplit(16, 8);
  f.data[3] = 0;
  const r = lineArt(f.data, 16, 8, { strength: 100, mode: "ink" });
  assert.equal(r.touched, true);
  assert.deepEqual(Array.from(f.data.slice(0, 4)), [0, 0, 0, 0]);
  assert.equal(f.data[7], 255, "其他像素的 alpha 不该被改");
});

test("1×1 与空图不崩", () => {
  const one = solid(1, 1, 10, 20, 30);
  const r = lineArt(one.data, 1, 1, { strength: 100 });
  assert.equal(r.touched, true);
  assert.equal(one.data[3], 255);
  // 空数组（画布还没画）：直接报没动，别写出界
  const empty = lineArt(new Uint8ClampedArray(0), 0, 0, { strength: 100 });
  assert.equal(empty.touched, false);
  assert.equal(empty.marks, 0);
});

test("所有模式都能跑，且描图模式保住原色彩", () => {
  for (const [mode] of MODES) {
    const f = halfSplit(16, 8);
    const r = lineArt(f.data, 16, 8, { strength: 100, mode });
    assert.equal(r.touched, true);
  }
  const f = halfSplit(16, 8);
  lineArt(f.data, 16, 8, { strength: 100, mode: "overlay" });
  // 远离边界的白区仍是白的，黑区仍是黑的
  assert.ok(lumaAt(f, 15, 4) > 250);
  assert.ok(lumaAt(f, 0, 4) < 5);
});
