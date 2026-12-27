import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT,
  MAX_RADIUS,
  MIN_RADIUS,
  normalize,
  isIdentity,
  slideMin,
  darkChannel,
  estimateAtmosphere,
  transmissionMap,
  dehaze,
} from "../src/core/dehaze.js";

/** 朴素滑动最小值：窗口裁到边界内，唯一正确性的参照 */
function naiveMin(src, width, height, radius, axis) {
  const r = Math.max(1, Math.round(radius));
  const out = new Float32Array(src.length);
  const horizontal = axis !== "v";
  const outer = horizontal ? height : width;
  const inner = horizontal ? width : height;
  const at = horizontal ? (a, b) => a * width + b : (a, b) => b * width + a;
  for (let a = 0; a < outer; a += 1) {
    for (let b = 0; b < inner; b += 1) {
      const lo = Math.max(0, b - r);
      const hi = Math.min(inner - 1, b + r);
      let v = src[at(a, lo)];
      for (let k = lo + 1; k <= hi; k += 1) v = Math.min(v, src[at(a, k)]);
      out[at(a, b)] = v;
    }
  }
  return out;
}

function noise(width, height, seed = 1) {
  const out = new Float32Array(width * height);
  let s = seed;
  for (let i = 0; i < out.length; i += 1) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    out[i] = (s % 1000) / 1000;
  }
  return out;
}

test("slideMin 横向与朴素实现逐像素一致", () => {
  const width = 37;
  const height = 23;
  const src = noise(width, height, 7);
  for (const r of [1, 2, 3, 5, 15]) {
    const fast = slideMin(src, width, height, r, "h");
    const slow = naiveMin(src, width, height, r, "h");
    for (let i = 0; i < src.length; i += 1) {
      assert.equal(fast[i], slow[i], `r=${r} 第 ${i} 个不一致`);
    }
  }
});

test("slideMin 纵向与朴素实现逐像素一致", () => {
  const width = 19;
  const height = 41;
  const src = noise(width, height, 99);
  for (const r of [1, 4, 9]) {
    const fast = slideMin(src, width, height, r, "v");
    const slow = naiveMin(src, width, height, r, "v");
    for (let i = 0; i < src.length; i += 1) {
      assert.equal(fast[i], slow[i], `r=${r} 第 ${i} 个不一致`);
    }
  }
});

test("slideMin 半径大于边长时不崩且等于全行最小值", () => {
  const width = 5;
  const height = 3;
  const src = new Float32Array([9, 3, 7, 1, 5, 4, 8, 2, 6, 0, 5, 5, 5, 5, 5]);
  const out = slideMin(src, width, height, 20, "h");
  assert.equal(out.length, src.length);
  for (let y = 0; y < height; y += 1) {
    let rowMin = Infinity;
    for (let x = 0; x < width; x += 1) rowMin = Math.min(rowMin, src[y * width + x]);
    for (let x = 0; x < width; x += 1) assert.equal(out[y * width + x], rowMin);
  }
});

test("slideMin 半径 1 时等于 3×3 邻域最小（横竖两趟合成）", () => {
  const width = 8;
  const height = 6;
  const src = noise(width, height, 3);
  const h = slideMin(src, width, height, 1, "h");
  const both = slideMin(h, width, height, 1, "v");
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let v = Infinity;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const yy = Math.min(height - 1, Math.max(0, y + dy));
          const xx = Math.min(width - 1, Math.max(0, x + dx));
          v = Math.min(v, src[yy * width + xx]);
        }
      }
      assert.equal(both[y * width + x], v, `(${x},${y})`);
    }
  }
});

test("normalize 夹值与缺值回落", () => {
  const a = normalize({ strength: 500, radius: 1, omega: 5, t0: -1 });
  assert.equal(a.strength, 100);
  assert.equal(a.radius, MIN_RADIUS);
  assert.equal(a.omega, 1);
  assert.equal(a.t0, 0.02);
  const b = normalize({ strength: -3, radius: 999 });
  assert.equal(b.strength, 0);
  assert.equal(b.radius, MAX_RADIUS);
  // 空串/null/undefined 不能用 Number() 变成 0
  const c = normalize({ strength: null, radius: "", omega: undefined, t0: null });
  assert.equal(c.strength, DEFAULT.strength);
  assert.equal(c.radius, DEFAULT.radius);
  assert.equal(c.omega, DEFAULT.omega);
  assert.equal(c.t0, DEFAULT.t0);
  assert.equal(normalize().radius, DEFAULT.radius);
});

test("isIdentity 只在强度为 0 时成立", () => {
  assert.equal(isIdentity(), true);
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity({ strength: 0 }), true);
  assert.equal(isIdentity({ strength: 0.005 }), true);
  assert.equal(isIdentity({ strength: 1 }), false);
  assert.equal(isIdentity({ strength: null }), true);
});

test("darkChannel 取每像素三通道最小", () => {
  const data = new Uint8ClampedArray([200, 57, 43, 255, 47, 126, 200, 255, 0, 0, 0, 0]);
  const dc = darkChannel(data, 3, 1);
  assert.deepEqual([...dc], [43, 47, 0]);
});

test("estimateAtmosphere 取暗通道最亮处而不是全图最亮像素", () => {
  // 三块：一片正常天空（灰蓝）、一处极亮灯（纯白）、一片暗地
  const width = 30;
  const height = 10;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const p = i * 4;
    data[p] = 190;
    data[p + 1] = 200;
    data[p + 2] = 210;
    data[p + 3] = 255;
  }
  // 灯：只有一个像素是纯白，占不到千分之一... 用 2% 面积确保它被"最亮像素"规则选中
  for (let i = 0; i < width * height * 0.02; i += 1) {
    const p = i * 4;
    data[p] = 255;
    data[p + 1] = 255;
    data[p + 2] = 255;
  }
  const dark = darkChannel(data, width, height);
  const air = estimateAtmosphere(data, dark, width, height);
  // 纯白像素的暗通道是 255，天空是 190 —— 千分之一那档会落到 255
  assert.equal(air.r, 255);
  // 把灯去掉后，大气光应该回到天空的暗值，而不是 0
  const soft = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const p = i * 4;
    soft[p] = 190;
    soft[p + 1] = 200;
    soft[p + 2] = 210;
    soft[p + 3] = 255;
  }
  const air2 = estimateAtmosphere(soft, darkChannel(soft, width, height), width, height);
  assert.ok(air2.r >= 190, `大气光应接近天空亮度，实得 ${air2.r}`);
  assert.ok(air2.g >= 200 && air2.b >= 210);
});

test("estimateAtmosphere 不返回 0（全黑图也不除零）", () => {
  const data = new Uint8ClampedArray(4 * 4 * 4);
  const air = estimateAtmosphere(data, darkChannel(data, 4, 4), 4, 4);
  assert.ok(air.r >= 0 && air.r <= 255);
  const out = dehaze(data, 4, 4, { strength: 100 });
  assert.equal(out.touched, false, "全黑图去雾不该有任何变化");
});

test("transmissionMap 在天更厚的地方更低", () => {
  const width = 40;
  const height = 20;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4;
      // 左半雾厚（亮、对比低），右半雾薄
      const v = x < width / 2 ? 235 : 150;
      data[p] = v;
      data[p + 1] = v;
      data[p + 2] = v;
      data[p + 3] = 255;
    }
  }
  const air = { r: 240, g: 240, b: 240 };
  const t = transmissionMap(data, width, height, air, 0.95, 5);
  const left = t[10 * width + 5];
  const right = t[10 * width + 35];
  assert.ok(left < right, `雾厚处透射率应更低：left=${left} right=${right}`);
  assert.ok(left > 0 && right <= 1);
});

test("dehaze 让雾图的对比度变大", () => {
  const width = 60;
  const height = 40;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4;
      // 棋盘：暗格 40、亮格 120，再整体加 120 的雾
      const base = (x >> 3) % 2 === (y >> 3) % 2 ? 40 : 120;
      data[p] = base + 120;
      data[p + 1] = base + 120;
      data[p + 2] = base + 120;
      data[p + 3] = 255;
    }
  }
  const before = data.slice();
  const res = dehaze(data, width, height, { strength: 100, radius: 5 });
  assert.equal(res.touched, true);
  let lo = 255;
  let hi = 0;
  for (let i = 0; i < data.length; i += 4) {
    lo = Math.min(lo, data[i]);
    hi = Math.max(hi, data[i]);
  }
  assert.ok(hi - lo > 80, `去雾后明暗差应变大，实得 ${hi - lo}`);
  // 原图差是 80，去雾应扩大
  assert.ok(hi - lo > 80);
  assert.ok(before[0] !== data[0]);
});

test("strength 是混合：50% 的结果落在原样与 100% 之间", () => {
  const width = 40;
  const height = 20;
  const build = () => {
    const d = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const p = (y * width + x) * 4;
        const base = (x >> 2) % 2 === (y >> 2) % 2 ? 50 : 130;
        d[p] = base + 100;
        d[p + 1] = base + 105;
        d[p + 2] = base + 110;
        d[p + 3] = 255;
      }
    }
    return d;
  };
  const plain = build();
  const half = build();
  const full = build();
  dehaze(half, width, height, { strength: 50, radius: 4 });
  dehaze(full, width, height, { strength: 100, radius: 4 });
  // 取一个暗格像素看单调性
  const p = (3 * width + 3) * 4;
  const v0 = plain[p];
  const v5 = half[p];
  const v10 = full[p];
  assert.ok(v5 < v0, `50% 应已比原样暗：${v5} vs ${v0}`);
  assert.ok(v10 <= v5, `100% 应最暗：${v10} vs ${v5}`);
});

test("透明像素不动", () => {
  const data = new Uint8ClampedArray([200, 200, 200, 0, 200, 200, 200, 0, 200, 200, 200, 0, 200, 200, 200, 0]);
  const copy = data.slice();
  dehaze(data, 2, 2, { strength: 100 });
  assert.deepEqual([...data], [...copy]);
});

test("强度为 0 时完全不碰数据", () => {
  const data = new Uint8ClampedArray([200, 57, 43, 255, 47, 126, 200, 255]);
  const copy = data.slice();
  const res = dehaze(data, 2, 1, DEFAULT);
  assert.equal(res.touched, false);
  assert.deepEqual([...data], [...copy]);
});

test("1×1 与空图不崩", () => {
  const one = new Uint8ClampedArray([100, 120, 140, 255]);
  const res = dehaze(one, 1, 1, { strength: 100, radius: 3 });
  assert.equal(typeof res.touched, "boolean");
  assert.equal(one.length, 4);
  const empty = dehaze(new Uint8ClampedArray(0), 0, 0, { strength: 100 });
  assert.equal(empty.touched, false);
});

test("meanT 在有内容时落在 (0,1]", () => {
  const width = 30;
  const height = 30;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const p = i * 4;
    data[p] = 180;
    data[p + 1] = 190;
    data[p + 2] = 200;
    data[p + 3] = 255;
  }
  const res = dehaze(data, width, height, { strength: 100, radius: 6 });
  assert.ok(res.meanT > 0 && res.meanT <= 1, `meanT=${res.meanT}`);
});
