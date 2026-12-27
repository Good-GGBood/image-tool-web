import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT, MIN_CELL, MAX_CELL, SHAPES, ANGLES, normalize, isIdentity, threshold, halftone } from "../src/core/halftone.js";

function img(width, height, fn) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = fn(x, y);
      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = a;
    }
  }
  return data;
}

test("默认点距 0 是恒等", () => {
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(normalize({}).cell, 0);
  const data = img(8, 8, () => [120, 90, 60, 255]);
  const before = Array.from(data);
  const out = halftone(data, 8, 8, DEFAULT);
  assert.equal(out.touched, false);
  assert.deepEqual(Array.from(data), before);
});

test("点距夹到 2–24 并取整", () => {
  assert.equal(normalize({ cell: 1 }).cell, 0);
  assert.equal(normalize({ cell: 2 }).cell, 2);
  assert.equal(normalize({ cell: 6.7 }).cell, 7);
  assert.equal(normalize({ cell: 999 }).cell, MAX_CELL);
  assert.equal(normalize({ cell: MIN_CELL - 0.1 }).cell, 0);
});

test("坏参数回落到默认", () => {
  assert.equal(normalize({ angle: null }).angle, 45);
  assert.equal(normalize({ angle: "" }).angle, 45);
  assert.equal(normalize({ angle: "abc" }).angle, 45);
  assert.equal(normalize({ shape: "nope" }).shape, "dot");
  assert.equal(normalize({ contrast: 0 }).contrast, 0.5);
  assert.equal(normalize({ contrast: 9 }).contrast, 2);
  assert.equal(normalize({ color: "yes" }).color, false);
});

test("角度归到 0–180", () => {
  assert.equal(normalize({ angle: 0 }).angle, 0);
  assert.equal(normalize({ angle: 180 }).angle, 0);
  assert.equal(normalize({ angle: 200 }).angle, 20);
  assert.equal(normalize({ angle: -30 }).angle, 150);
});

test("格心阈值最低、格角最高", () => {
  const c = 8;
  assert.equal(threshold(4, 4, c, "dot"), 0);
  assert.equal(threshold(0, 0, c, "dot"), 1);
  // 半径一半处：0.5² + 0.5² = 0.5
  assert.equal(threshold(2, 2, c, "dot"), 0.5);
  assert.ok(threshold(2.5, 2.5, c, "dot") > 0 && threshold(2.5, 2.5, c, "dot") < 0.5);
});

test("线条形状只看一个方向", () => {
  const c = 8;
  // 同一行不同列，线条阈值相同（墨沿着行连长，不随横坐标变）
  assert.equal(threshold(1, 5, c, "line"), threshold(6, 5, c, "line"));
  assert.equal(threshold(1, 0.2, c, "line"), threshold(6, 0.2, c, "line"));
  // 越靠近格心那一行（y = half）阈值越低
  assert.ok(threshold(1, 0.2, c, "line") > threshold(1, 7, c, "line"));
});

test("十字形状两条中线都低", () => {
  const c = 8;
  assert.equal(threshold(4, 4, c, "cross"), 0);
  assert.ok(threshold(4, 7, c, "cross") < 0.4);
  assert.ok(threshold(7, 4, c, "cross") < 0.4);
  assert.equal(threshold(0, 0, c, "cross"), 1);
});

test("满墨的图整格上满黑", () => {
  for (const [shape] of SHAPES) {
    const data = img(16, 16, () => [0, 0, 0, 255]);
    const out = halftone(data, 16, 16, { cell: 8, shape, angle: 0 });
    assert.equal(out.touched, true);
    for (let i = 0; i < data.length; i += 4) {
      assert.equal(data[i], 0, `${shape} 纯黑图应印成满版黑`);
    }
  }
});

test("纯白纸面不上墨", () => {
  const data = img(16, 16, () => [255, 255, 255, 255]);
  halftone(data, 16, 16, { cell: 8, angle: 0 });
  for (let i = 0; i < data.length; i += 4) {
    assert.equal(data[i], 255, "纯白图不该凭空多出灰点");
  }
});

test("中灰出来是黑白相间的网点", () => {
  const data = img(48, 48, () => [128, 128, 128, 255]);
  halftone(data, 48, 48, { cell: 6, angle: 0 });
  let black = 0;
  let white = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] < 40) black++;
    else if (data[i] > 215) white++;
  }
  const total = 48 * 48;
  assert.ok(black > total * 0.18 && black < total * 0.42, `黑像素应占两到四成，实际 ${black}/${total}`);
  assert.ok(white > total * 0.35, `白像素应占三成半以上，实际 ${white}/${total}`);
});

test("越亮的格子墨点越小", () => {
  const count = (v) => {
    const data = img(32, 32, () => [v, v, v, 255]);
    halftone(data, 32, 32, { cell: 8, angle: 0 });
    let black = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] < 128) black++;
    return black;
  };
  const light = count(200);
  const mid = count(128);
  const dark = count(60);
  assert.ok(light < mid, `${light} 应小于 ${mid}`);
  assert.ok(mid < dark, `${mid} 应小于 ${dark}`);
});

test("点距越大，黑像素占比保持一致（网点只是变大）", () => {
  const ratio = (cell) => {
    const data = img(64, 64, () => [128, 128, 128, 255]);
    halftone(data, 64, 64, { cell, angle: 0 });
    let black = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] < 128) black++;
    return black / (64 * 64);
  };
  const a = ratio(4);
  const b = ratio(12);
  assert.ok(Math.abs(a - b) < 0.12, `点距 4 与 12 的墨量应接近，实际 ${a.toFixed(3)} 与 ${b.toFixed(3)}`);
});

test("角度确实改变图案", () => {
  const shot = (angle) => {
    const data = img(40, 40, () => [128, 128, 128, 255]);
    halftone(data, 40, 40, { cell: 6, angle });
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) sum += data[i];
    return sum;
  };
  const a0 = shot(0);
  const a45 = shot(45);
  let differed = false;
  {
    const d0 = img(40, 40, () => [128, 128, 128, 255]);
    halftone(d0, 40, 40, { cell: 6, angle: 0 });
    const d45 = img(40, 40, () => [128, 128, 128, 255]);
    halftone(d45, 40, 40, { cell: 6, angle: 45 });
    for (let i = 0; i < d0.length; i += 4) {
      if (d0[i] !== d45[i]) {
        differed = true;
        break;
      }
    }
  }
  assert.equal(differed, true, "0° 与 45° 应画出不同的网点");
  assert.ok(Math.abs(a0 - a45) < a0 * 0.2, "但总墨量应接近");
});

test("透明像素一点不动", () => {
  const data = img(16, 16, (x, y) => (x < 8 ? [128, 128, 128, 255] : [200, 100, 50, 0]));
  const before = Array.from(data.slice(8 * 4, 16 * 4));
  halftone(data, 16, 16, { cell: 4, angle: 0 });
  assert.deepEqual(Array.from(data.slice(8 * 4, 16 * 4)), before);
});

test("alpha 通道不被改动", () => {
  const data = img(16, 16, (x) => [128, 128, 128, x < 8 ? 255 : 120]);
  halftone(data, 16, 16, { cell: 4, angle: 0 });
  for (let i = 3; i < data.length; i += 4) {
    assert.ok(data[i] === 255 || data[i] === 120, `alpha 被改成了 ${data[i]}`);
  }
});

test("彩色三版叠印出的是彩色，不是灰", () => {
  const data = img(32, 32, () => [60, 140, 200, 255]);
  const out = halftone(data, 32, 32, { cell: 6, angle: 15, color: true });
  assert.equal(out.plates, 3);
  let colored = 0;
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    if (Math.max(r, g, b) - Math.min(r, g, b) > 20) colored++;
  }
  assert.ok(colored > 32 * 32 * 0.5, `应有过半像素带颜色，实际 ${colored}`);
});

test("彩色版纯白纸面不上墨", () => {
  const data = img(16, 16, () => [255, 255, 255, 255]);
  halftone(data, 16, 16, { cell: 6, angle: 0, color: true });
  for (let i = 0; i < data.length; i += 4) {
    assert.equal(data[i], 255);
    assert.equal(data[i + 1], 255);
    assert.equal(data[i + 2], 255);
  }
});

test("对比度拉高会让明暗差别变大", () => {
  const spread = (contrast) => {
    const data = img(32, 32, (x) => {
      const v = x < 16 ? 90 : 170;
      return [v, v, v, 255];
    });
    halftone(data, 32, 32, { cell: 8, angle: 0, contrast });
    const left = data[(8 * 32 + 8) * 4];
    const right = data[(8 * 32 + 24) * 4];
    return Math.abs(left - right);
  };
  assert.ok(spread(1.8) >= spread(1));
});

test("1×1 与零尺寸不崩", () => {
  const tiny = img(1, 1, () => [100, 100, 100, 255]);
  const out = halftone(tiny, 1, 1, { cell: 4, angle: 45 });
  assert.equal(out.touched, true);
  assert.equal(tiny.length, 4);
  assert.equal(halftone(new Uint8ClampedArray(4), 0, 0, { cell: 4 }).touched, false);
});

test("角度表与形状表都可用", () => {
  assert.equal(ANGLES.length, 5);
  assert.equal(SHAPES.length, 3);
  for (const [shape] of SHAPES) {
    const data = img(16, 16, () => [128, 128, 128, 255]);
    const out = halftone(data, 16, 16, { cell: 6, angle: 30, shape });
    assert.equal(out.touched, true);
  }
});

test("同一组参数重复跑结果完全一致", () => {
  const run = () => {
    const data = img(32, 32, () => [110, 150, 190, 255]);
    halftone(data, 32, 32, { cell: 5, angle: 15, color: true });
    return Array.from(data);
  };
  assert.deepEqual(run(), run());
});
