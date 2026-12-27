// 多图色彩一致性：像素统计、稳健偏离（中位数 + MAD）、结论文字。
//
// 判据：
//   1. 统计要能被手算验证：纯色块的亮度/饱和/反差都是闭式解
//   2. Lab 的色温/色偏方向要对：暖色 b* > 0、冷色 b* < 0、品红 a* > 0、绿 a* < 0
//   3. MAD 不能把噪声放大：整批几乎一样时，0.5 的差不能算 5σ（floor 兜底）
//   4. 单点离谱不能带偏中位数（这正是用中位数而不是均值的理由）
//   5. 透明像素不参与、空输入不抛

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  METRICS,
  MIN_DOCS,
  OUTLIER_Z,
  compare,
  medianOf,
  readStats,
  verdictOf,
} from "../src/core/consistency.js";

/** 造一张纯色图 */
function solid(r, g, b, w = 8, h = 8, a = 255) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = a;
  }
  return { data, w, h };
}

/** 造一张有反差的灰度图：一半 a、一半 b */
function split(a, b, w = 8, h = 8) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let p = 0; p < w * h; p += 1) {
    const v = p < (w * h) / 2 ? a : b;
    const i = p * 4;
    data[i] = v;
    data[i + 1] = v;
    data[i + 2] = v;
    data[i + 3] = 255;
  }
  return { data, w, h };
}

test("纯中灰：亮度 128、反差 0、饱和 0", () => {
  const { data, w, h } = solid(128, 128, 128);
  const s = readStats(data, w, h);
  assert.equal(s.pixels, 64);
  assert.ok(Math.abs(s.luma - 128) < 0.01);
  assert.ok(Math.abs(s.contrast) < 1e-6);
  assert.ok(Math.abs(s.sat) < 1e-9);
  assert.equal(s.lumaMedian, 128);
});

test("纯红：饱和 1，Lab 的 a* 明显为正、b* 为正", () => {
  const { data, w, h } = solid(255, 0, 0);
  const s = readStats(data, w, h);
  assert.ok(Math.abs(s.sat - 1) < 1e-9);
  assert.ok(s.tint > 60, `a* ${s.tint}`);
  assert.ok(s.warmth > 40, `b* ${s.warmth}`);
});

test("色温方向：暖色 b* 为正，冷色 b* 为负", () => {
  const warm = readStats(...Object.values(solid(255, 190, 120)).slice(0, 1), 8, 8);
  const warm2 = (() => {
    const t = solid(255, 190, 120);
    return readStats(t.data, t.w, t.h);
  })();
  const cool = (() => {
    const t = solid(120, 170, 255);
    return readStats(t.data, t.w, t.h);
  })();
  assert.ok(warm2.warmth > 15, `暖色 b* ${warm2.warmth}`);
  assert.ok(cool.warmth < -15, `冷色 b* ${cool.warmth}`);
  assert.ok(warm.warmth > 0);
});

test("色偏方向：品红 a* 为正，绿 a* 为负", () => {
  const magenta = (() => {
    const t = solid(230, 80, 200);
    return readStats(t.data, t.w, t.h);
  })();
  const green = (() => {
    const t = solid(80, 200, 120);
    return readStats(t.data, t.w, t.h);
  })();
  assert.ok(magenta.tint > 25, `品红 a* ${magenta.tint}`);
  assert.ok(green.tint < -25, `绿 a* ${green.tint}`);
});

test("反差：一半 40 一半 200 的灰度图，标准差是 80", () => {
  const { data, w, h } = split(40, 200);
  const s = readStats(data, w, h);
  assert.ok(Math.abs(s.luma - 120) < 0.01);
  assert.ok(Math.abs(s.contrast - 80) < 0.01, `反差 ${s.contrast}`);
});

test("高光/阴影裁剪比例", () => {
  const { data, w, h } = split(0, 255);
  const s = readStats(data, w, h);
  assert.ok(Math.abs(s.shadowClip - 0.5) < 1e-9);
  assert.ok(Math.abs(s.highlightClip - 0.5) < 1e-9);
});

test("透明像素不参与统计", () => {
  const data = new Uint8ClampedArray(4 * 4 * 4);
  // 一半透明黑，一半实心中灰
  for (let p = 0; p < 16; p += 1) {
    const i = p * 4;
    const solidHalf = p >= 8;
    data[i] = solidHalf ? 128 : 0;
    data[i + 1] = solidHalf ? 128 : 0;
    data[i + 2] = solidHalf ? 128 : 0;
    data[i + 3] = solidHalf ? 255 : 0;
  }
  const s = readStats(data, 4, 4);
  assert.equal(s.pixels, 8);
  assert.ok(Math.abs(s.luma - 128) < 0.01);
});

test("空输入不抛", () => {
  assert.equal(readStats(null, 0, 0).pixels, 0);
  assert.equal(readStats(new Uint8ClampedArray(0), 0, 0).pixels, 0);
});

test("medianOf：奇偶与空", () => {
  assert.equal(medianOf([3, 1, 2]), 2);
  assert.equal(medianOf([4, 1, 3, 2]), 2.5);
  assert.equal(medianOf([]), 0);
  assert.equal(medianOf([5, NaN, 1]), 3);
});

test("一批一致的图：不算离群", () => {
  const rows = [100, 102, 101, 99].map((v, i) => {
    const t = solid(v, v, v);
    return { name: `图${i}`, stats: readStats(t.data, t.w, t.h) };
  });
  const r = compare(rows);
  assert.equal(r.count, 4);
  assert.equal(r.consistent, true);
  assert.equal(r.worst, null);
  assert.ok(r.rows.every((x) => x.score < OUTLIER_Z));
  assert.match(verdictOf(r)[0], /一致/);
});

test("单点离谱：中位数不被带偏，离群点被抓出来", () => {
  const rows = [100, 101, 99, 100, 220].map((v, i) => {
    const t = solid(v, v, v);
    return { name: `图${i}`, stats: readStats(t.data, t.w, t.h) };
  });
  const r = compare(rows);
  assert.ok(Math.abs(r.medians.luma - 100) < 0.01, `中位数 ${r.medians.luma}`);
  assert.equal(r.consistent, false);
  assert.equal(r.worst.name, "图4");
  assert.ok(r.worst.outliers.includes("luma"));
  const v = verdictOf(r);
  assert.match(v[0], /偏离/);
  assert.ok(v.some((s) => s.includes("图4")));
});

test("整批几乎一样时不把 0.5 的差放大成 σ", () => {
  const rows = [100, 100, 100.5, 100].map((v, i) => {
    const t = solid(v, v, v);
    return { name: `图${i}`, stats: readStats(t.data, t.w, t.h) };
  });
  const r = compare(rows);
  assert.equal(r.consistent, true, "0.5 的差不该算离群");
  assert.ok(r.rows.every((x) => x.score < 1));
});

test("色温离群：一张偏黄会被标出来，且指出是 b*", () => {
  const neutral = () => {
    const t = solid(128, 128, 128);
    return readStats(t.data, t.w, t.h);
  };
  const yellow = () => {
    const t = solid(150, 140, 70);
    return readStats(t.data, t.w, t.h);
  };
  const r = compare([
    { name: "a", stats: neutral() },
    { name: "b", stats: neutral() },
    { name: "c", stats: neutral() },
    { name: "暖", stats: yellow() },
  ]);
  assert.equal(r.worst.name, "暖");
  assert.ok(r.worst.outliers.includes("warmth"));
  assert.ok(verdictOf(r).some((s) => s.includes("色温")));
});

test("少于两张：只说没法比", () => {
  const t = solid(120, 120, 120);
  const r = compare([{ name: "a", stats: readStats(t.data, t.w, t.h) }]);
  assert.equal(r.count, 1);
  assert.match(verdictOf(r)[0], /少于/);
  assert.equal(MIN_DOCS, 2);
});

test("最亮/最暗与最暖/最冷各有一条", () => {
  const mk = (v, name) => {
    const t = solid(v, v - 20, v - 40);
    return { name, stats: readStats(t.data, t.w, t.h) };
  };
  const r = compare([mk(60, "暗"), mk(180, "亮"), mk(120, "中")]);
  const v = verdictOf(r);
  assert.ok(v.some((s) => s.includes("最亮的是「亮」")), v.join(" | "));
  assert.ok(v.some((s) => s.includes("最暗的是「暗」")));
});

test("METRICS 五项齐全且都有 floor", () => {
  assert.equal(METRICS.length, 5);
  for (const m of METRICS) {
    assert.ok(m.key && m.label, m.key);
    assert.ok(m.floor > 0, m.key);
  }
});

test("性能：400×300 的统计在 60 ms 内", () => {
  const w = 400;
  const h = 300;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = i & 255;
    data[i + 1] = (i >> 3) & 255;
    data[i + 2] = (i >> 5) & 255;
    data[i + 3] = 255;
  }
  // 跑 5 遍取最快的一次：`node --test` 会把用例分给多个子进程并行跑，
  // 单看一次很容易被调度噪声带偏（本机单跑 50~56 ms，整轮并行时能到 100 ms 以上）。
  // 门槛还是 60 ms —— 改成取最小值只是把噪声去掉，没有放宽标准。
  assert.equal(readStats(data, w, h).pixels, w * h);
  let ms = Infinity;
  for (let k = 0; k < 5; k += 1) {
    const t0 = performance.now();
    readStats(data, w, h);
    ms = Math.min(ms, performance.now() - t0);
  }
  assert.ok(ms < 60, `${ms.toFixed(0)}ms 太慢`);
});
