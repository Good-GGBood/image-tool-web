import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT, TILES, CLIPS, tileCount, buildLuts, applyClahe } from "../src/core/clahe.js";

/** 造一块宽 w 高 h 的图，fn(x,y) 返回 [r,g,b,a] */
function make(w, h, fn) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b, a = 255] = fn(x, y);
      const i = (y * w + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = a;
    }
  }
  return data;
}

const lum = (d, i) => d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;

test("默认强度是 0：什么都没设的时候不许动像素", () => {
  assert.equal(DEFAULT.strength, 0);
  const d = make(16, 16, (x) => [x * 8, x * 8, x * 8]);
  const before = Uint8ClampedArray.from(d);
  assert.equal(applyClahe(d, 16, 16, {}), false);
  assert.deepEqual(d, before);
});

test("分块数不能把一格压到几个像素以下", () => {
  assert.equal(tileCount(2000, 2000, 8), 8);
  assert.equal(tileCount(64, 64, 16), 4); // 64/16 = 4，每格 16px
  assert.equal(tileCount(20, 20, 16), 2); // 再小就保底 2 格
  assert.equal(tileCount(2000, 2000, 999), 32); // 上限 32
  assert.equal(tileCount(2000, 2000, 0), DEFAULT.tiles);
});

test("低对比的雾图被拉开：亮度分布变宽", () => {
  // 100..140 的窄带
  const d = make(64, 64, (x, y) => {
    const v = 100 + Math.round(((x + y) / 126) * 40);
    return [v, v, v];
  });
  // 用分位间距量，不用极值 —— 极值一个离群点就能拉满
  const spread = (arr) => {
    const hist = new Array(256).fill(0);
    let n = 0;
    for (let i = 0; i < arr.length; i += 4) {
      hist[Math.round(lum(arr, i))] += 1;
      n += 1;
    }
    const at = (p) => {
      let acc = 0;
      for (let v = 0; v < 256; v++) {
        acc += hist[v];
        if (acc >= n * p) return v;
      }
      return 255;
    };
    return at(0.95) - at(0.05);
  };
  const before = spread(d);
  assert.equal(applyClahe(d, 64, 64, { strength: 1 }), true);
  assert.ok(spread(d) > before * 1.4, `拉开后应该明显更宽，${before} → ${spread(d)}`);
});

test("削峰限度越大拉得越开：clip 是单调的", () => {
  const build = () => make(64, 64, (x, y) => {
    const v = 100 + Math.round(((x + y) / 126) * 40);
    return [v, v, v];
  });
  const span = (d) => {
    let lo = 255;
    let hi = 0;
    for (let i = 0; i < d.length; i += 4) {
      lo = Math.min(lo, d[i]);
      hi = Math.max(hi, d[i]);
    }
    return hi - lo;
  };
  const spans = CLIPS.map((clip) => {
    const d = build();
    applyClahe(d, 64, 64, { strength: 1, tiles: 8, clip });
    return span(d);
  });
  for (let i = 1; i < spans.length; i++) {
    assert.ok(spans[i] >= spans[i - 1], `clip 变大不该收窄：${spans.join(",")}`);
  }
  assert.ok(spans.at(-1) > spans[0], `最大档应该比最小档宽：${spans.join(",")}`);
});

test("强度是插值的：0.5 的结果落在原图与全程之间", () => {
  const base = make(48, 48, (x, y) => {
    const v = 90 + Math.round(((x * 3 + y) / 189) * 50);
    return [v, v, v];
  });
  const half = Uint8ClampedArray.from(base);
  const full = Uint8ClampedArray.from(base);
  applyClahe(half, 48, 48, { strength: 0.5 });
  applyClahe(full, 48, 48, { strength: 1 });
  const mid = lum(half, 4);
  const a = lum(base, 4);
  const b = lum(full, 4);
  assert.ok(Math.abs(mid - (a + b) / 2) <= 1.5, `半强度应在中间：${a} / ${mid} / ${b}`);
});

test("纯色图不炸：全部像素被映到同一个值，不出现花样", () => {
  const d = make(32, 32, () => [120, 120, 120]);
  applyClahe(d, 32, 32, { strength: 1 });
  const seen = new Set();
  for (let i = 0; i < d.length; i += 4) seen.add(d[i]);
  assert.ok(seen.size <= 2, `纯色图只该有一个值（±1），实际 ${[...seen].join(",")}`);
});

test("色相不变：抬亮度的同时按比例抬 RGB", () => {
  // 一块偏红的灰：r 比 g/b 高
  const d = make(40, 40, (x, y) => {
    const v = 80 + Math.round(((x + y) / 78) * 40);
    return [v + 20, v, v];
  });
  const ratioBefore = d[0] / Math.max(1, d[1]);
  applyClahe(d, 40, 40, { strength: 1 });
  // 找同一个像素再算一次
  let i = 0;
  for (; i < d.length; i += 4) if (d[i + 3] === 255 && d[i + 1] > 0) break;
  const ratioAfter = d[i] / Math.max(1, d[i + 1]);
  assert.ok(Math.abs(ratioAfter - ratioBefore) < 0.25, `红绿比不该跑偏：${ratioBefore} → ${ratioAfter}`);
});

test("全透明像素不动", () => {
  const d = make(16, 16, (x) => (x < 8 ? [10, 10, 10] : [200, 200, 200]));
  for (let i = 0; i < d.length; i += 4) if (d[i] === 200) d[i + 3] = 0;
  const clear = [];
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] === 0) clear.push(i);
  applyClahe(d, 16, 16, { strength: 1 });
  for (const i of clear) assert.deepEqual([d[i], d[i + 1], d[i + 2], d[i + 3]], [200, 200, 200, 0]);
});

test("削峰不丢像素：整块直方图的总量守恒", () => {
  // 大量像素挤在同一档，逼出削峰逻辑
  const d = make(64, 64, (x, y) => (x + y < 40 ? [128, 128, 128] : [180, 180, 180]));
  const luts = buildLuts(d, 64, 64, 4, 2);
  assert.equal(luts.length, 16);
  for (const lut of luts) {
    assert.equal(lut.length, 256);
    // CDF 必须单调不减，最后一档接近 255
    for (let i = 1; i < 256; i++) assert.ok(lut[i] >= lut[i - 1], `第 ${i} 档倒退了`);
    assert.ok(lut[255] >= 250, `末档应该到顶：${lut[255]}`);
  }
});

test("分块数只影响结果不影响尺寸：高低两档切块都能跑完", () => {
  for (const tiles of TILES) {
    for (const clip of CLIPS) {
      const d = make(64, 64, (x, y) => {
        const v = (x * 4 + y * 3) % 256;
        return [v, v, v];
      });
      assert.equal(applyClahe(d, 64, 64, { strength: 1, tiles, clip }), true);
      assert.equal(d.length, 64 * 64 * 4);
    }
  }
});
