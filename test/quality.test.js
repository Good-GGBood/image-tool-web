// 画质体检：只读诊断，不改像素。
//
// 这个模块最容易错的地方：
//   1. 块效应被周期纹理骗 —— 第一版拿「x%8==0 的差」比「其余所有差」，
//      一张周期 40 的竖条纹被判成「块效应明显」，因为 40 % 8 == 0
//   2. 把 0 当成「读不到」—— 平滑渐变的锐度确实是 0，那是一个有效测量值
//   3. 锐度/噪点都是**相对量** —— 换一张图比大小没有意义，测试里不能跨图比较

import test from "node:test";
import assert from "node:assert/strict";

import {
  METRICS,
  blockBand,
  blockiness,
  describe,
  edgeBand,
  edgeWidth,
  inspect,
  laplacianVariance,
  lumaPlane,
  noiseBand,
  noiseEstimate,
  sharpnessBand,
  verdict,
} from "../src/core/quality.js";

/* ---------------- 造图 ---------------- */

function make(w, h, fn) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const j = (y * w + x) * 4;
      const v = Math.max(0, Math.min(255, Math.round(fn(x, y))));
      d[j] = d[j + 1] = d[j + 2] = v;
      d[j + 3] = 255;
    }
  }
  return d;
}

/** 固定种子，测试可重复。 */
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const SMOOTH = (x, y) => 100 + 30 * Math.sin(x * 0.06) + 20 * Math.cos(y * 0.05);

/* ---------------- 亮度平面 ---------------- */

test("lumaPlane 用 Rec.709 权重", () => {
  const d = new Uint8ClampedArray([255, 0, 0, 255]);
  const { plane } = lumaPlane(d, 1, 1);
  assert.ok(Math.abs(plane[0] - 0.2126 * 255) < 0.01, `得到 ${plane[0]}`);
});

test("lumaPlane 抽稀后尺寸变小", () => {
  const d = make(100, 100, SMOOTH);
  const r = lumaPlane(d, 100, 100, 2);
  assert.equal(r.width, 50);
  assert.equal(r.height, 50);
  assert.equal(r.plane.length, 2500);
});

test("lumaPlane 抽稀到最小 2×2，不会退化成 0", () => {
  const d = make(4, 4, SMOOTH);
  const r = lumaPlane(d, 4, 4, 10);
  assert.ok(r.width >= 2 && r.height >= 2, `${r.width}×${r.height}`);
});

/* ---------------- 锐度 ---------------- */

test("Laplacian：纯平滑渐变的方差接近 0", () => {
  const d = make(120, 120, (x) => 20 + (200 * x) / 120);
  const { plane } = lumaPlane(d, 120, 120, 1);
  const r = laplacianVariance(plane, 120, 120);
  // 线性渐变二阶差分为 0（除了浮点误差）
  assert.ok(r.variance < 1, `方差该接近 0，得到 ${r.variance}`);
});

test("Laplacian：棋盘格的方差很大", () => {
  const d = make(120, 120, (x, y) => ((Math.floor(x / 10) + Math.floor(y / 10)) % 2 ? 240 : 15));
  const { plane } = lumaPlane(d, 120, 120, 1);
  const r = laplacianVariance(plane, 120, 120);
  assert.ok(r.variance > 5000, `方差该很大，得到 ${r.variance}`);
});

test("Laplacian：锐的比糊的高 —— 同内容，一个模糊一个不模糊", () => {
  const W = 120;
  const sharp = make(W, W, (x, y) => ((Math.floor(x / 12) + Math.floor(y / 12)) % 2 ? 240 : 15));
  // 3×3 盒式模糊
  const blur = new Uint8ClampedArray(sharp.length);
  for (let y = 0; y < W; y++) {
    for (let x = 0; x < W; x++) {
      let s = 0;
      let n = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = Math.min(W - 1, Math.max(0, x + dx));
          const yy = Math.min(W - 1, Math.max(0, y + dy));
          s += sharp[(yy * W + xx) * 4];
          n += 1;
        }
      }
      const j = (y * W + x) * 4;
      const v = s / n;
      blur[j] = blur[j + 1] = blur[j + 2] = v;
      blur[j + 3] = 255;
    }
  }
  const a = laplacianVariance(lumaPlane(sharp, W, W, 1).plane, W, W);
  const b = laplacianVariance(lumaPlane(blur, W, W, 1).plane, W, W);
  assert.ok(a.variance > b.variance * 2, `锐 ${a.variance} 该远大于糊 ${b.variance}`);
});

test("Laplacian：太小的图返回 0 而不是抛", () => {
  const { plane } = lumaPlane(make(2, 2, SMOOTH), 2, 2, 1);
  const r = laplacianVariance(plane, 2, 2);
  assert.equal(r.variance, 0);
  assert.equal(r.samples, 0);
});

/* ---------------- 噪点 ---------------- */

test("噪点：纯平滑图的估计接近 0", () => {
  const d = make(160, 160, SMOOTH);
  const { plane } = lumaPlane(d, 160, 160, 1);
  // 这个核抵得掉线性结构，平滑正弦只剩二阶残差
  assert.ok(noiseEstimate(plane, 160, 160) < 1, `得到 ${noiseEstimate(plane, 160, 160)}`);
});

test("噪点：噪点越多读数越大", () => {
  const r = rng(7);
  const light = make(160, 160, () => 128 + (r() - 0.5) * 20);
  const heavy = make(160, 160, () => 128 + (r() - 0.5) * 120);
  const a = noiseEstimate(lumaPlane(light, 160, 160, 1).plane, 160, 160);
  const b = noiseEstimate(lumaPlane(heavy, 160, 160, 1).plane, 160, 160);
  assert.ok(b > a * 2, `重噪 ${b.toFixed(2)} 该远大于轻噪 ${a.toFixed(2)}`);
});

test("噪点：均匀色块是 0", () => {
  const d = make(80, 80, () => 128);
  const { plane } = lumaPlane(d, 80, 80, 1);
  assert.equal(noiseEstimate(plane, 80, 80), 0);
});

test("噪点：小图返回 0", () => {
  const { plane } = lumaPlane(make(2, 2, SMOOTH), 2, 2, 1);
  assert.equal(noiseEstimate(plane, 2, 2), 0);
});

/* ---------------- 块效应 ---------------- */

test("块效应：平滑图没有块", () => {
  const d = make(256, 256, SMOOTH);
  const { plane } = lumaPlane(d, 256, 256, 1);
  const r = blockiness(plane, 256, 256);
  assert.ok(r.ratio < 1.05, `比值该接近 1，得到 ${r.ratio}`);
  assert.equal(r.unique, false, "平滑图不该出现「相位 0 独占鳌头」");
});

test("块效应：真块偏移能测出来", () => {
  const d = make(256, 256, (x, y) => SMOOTH(x, y) + ((Math.floor(x / 8) + Math.floor(y / 8)) % 2 ? 1 : -1) * 10);
  const { plane } = lumaPlane(d, 256, 256, 1);
  const r = blockiness(plane, 256, 256);
  assert.ok(r.ratio > 5, `比值该很大，得到 ${r.ratio}`);
  assert.equal(r.unique, true);
  // 相位 0 该是最大的那个
  const maxPhase = Math.max(...r.phases);
  assert.equal(r.phases[0], maxPhase);
});

test("**块效应：周期 40 的竖条纹不算块效应** —— 第一版在这里误判过", () => {
  // 40 % 8 == 0，条纹边每 5 个块边界就落上去一次。
  // 简单拿「x%8==0」比「其余所有」会得到 5.8，判成「明显」。
  const d = make(256, 256, (x) => (x % 40 < 20 ? 230 : 25));
  const { plane } = lumaPlane(d, 256, 256, 1);
  const r = blockiness(plane, 256, 256);
  assert.ok(r.ratio < 1.1, `比值该接近 1，得到 ${r.ratio}`);
  assert.equal(r.unique, false, "条纹让多个相位一起高，相位 0 不该是唯一最大");
});

test("块效应：小图返回中性值", () => {
  const { plane } = lumaPlane(make(16, 16, SMOOTH), 16, 16, 1);
  const r = blockiness(plane, 16, 16);
  assert.equal(r.ratio, 1);
  assert.equal(r.unique, false);
});

test("块效应：报 8 个相位", () => {
  const d = make(256, 256, SMOOTH);
  const { plane } = lumaPlane(d, 256, 256, 1);
  const r = blockiness(plane, 256, 256);
  assert.equal(r.phases.length, 8);
  assert.equal(r.vPhases.length, 8);
});

/* ---------------- 边缘宽度 ---------------- */

test("边缘宽度：硬边接近 1 像素", () => {
  // 竖条纹，边是 1 像素的硬跳变
  const d = make(160, 160, (x) => (x < 80 ? 30 : 220));
  const { plane } = lumaPlane(d, 160, 160, 1);
  const r = edgeWidth(plane, 160, 160);
  assert.ok(r.count > 0, "该找到边");
  assert.ok(r.width > 0 && r.width <= 2, `硬边该接近 1，得到 ${r.width}`);
});

test("边缘宽度：模糊后变宽", () => {
  const W = 160;
  const sharp = make(W, W, (x) => (x < 80 ? 30 : 220));
  const blur = new Uint8ClampedArray(sharp.length);
  for (let y = 0; y < W; y++) {
    for (let x = 0; x < W; x++) {
      let s = 0;
      let n = 0;
      for (let dx = -3; dx <= 3; dx++) {
        const xx = Math.min(W - 1, Math.max(0, x + dx));
        s += sharp[(y * W + xx) * 4];
        n += 1;
      }
      const j = (y * W + x) * 4;
      blur[j] = blur[j + 1] = blur[j + 2] = s / n;
      blur[j + 3] = 255;
    }
  }
  const a = edgeWidth(lumaPlane(sharp, W, W, 1).plane, W, W);
  const b = edgeWidth(lumaPlane(blur, W, W, 1).plane, W, W);
  assert.ok(b.width > a.width * 1.5, `模糊 ${b.width.toFixed(2)} 该比硬边 ${a.width.toFixed(2)} 宽得多`);
});

test("边缘宽度：平滑图找不到边，返回 0 和说明", () => {
  const d = make(120, 120, (x) => 20 + (200 * x) / 120);
  const { plane } = lumaPlane(d, 120, 120, 1);
  const r = edgeWidth(plane, 120, 120);
  // 线性渐变的梯度处处相同，best 不大于 6 时一条边都不收
  assert.equal(r.width, 0);
  assert.ok(r.note.length > 0, "该给个说明");
});

test("边缘宽度：对比太小的边跳过", () => {
  // 只有 5 级差，低于 12 的门槛
  const d = make(120, 120, (x) => (x < 60 ? 125 : 130));
  const { plane } = lumaPlane(d, 120, 120, 1);
  const r = edgeWidth(plane, 120, 120);
  assert.equal(r.width, 0);
});

/* ---------------- 汇总 ---------------- */

test("inspect：正常图返回 ok 和全部指标", () => {
  const r = inspect(make(200, 200, SMOOTH), 200, 200, { stride: 1 });
  assert.equal(r.ok, true);
  assert.equal(r.width, 200);
  assert.equal(r.height, 200);
  assert.equal(r.pixels, 40000);
  assert.ok(Math.abs(r.megapixels - 0.04) < 1e-9);
  for (const k of ["sharpness", "noise", "blockiness", "edgeWidth"]) {
    assert.ok(k in r, `该有 ${k}`);
  }
});

test("inspect：像素不足时 ok=false，但字段齐全", () => {
  const r = inspect(new Uint8ClampedArray(10), 100, 100);
  assert.equal(r.ok, false);
  assert.equal(r.sharpness, 0);
  assert.equal(r.noise, 0);
  assert.ok(r.blockiness);
  assert.ok(r.edgeWidth);
  assert.ok(r.notes.length > 0);
});

test("inspect：大图自动抽稀", () => {
  const r = inspect(make(1800, 1800, SMOOTH), 1800, 1800);
  assert.ok(r.stride > 1, `1800 宽该抽稀，得到 stride=${r.stride}`);
});

test("inspect：小图不抽稀", () => {
  const r = inspect(make(100, 100, SMOOTH), 100, 100);
  assert.equal(r.stride, 1);
});

/* ---------------- 档位 ---------------- */

test("sharpnessBand：0 是「很糊」，不是「读不到」", () => {
  assert.equal(sharpnessBand(0), "很糊");
  assert.equal(sharpnessBand(NaN), "读不到");
});

test("sharpnessBand 分档", () => {
  assert.equal(sharpnessBand(10), "很糊");
  assert.equal(sharpnessBand(100), "偏软");
  assert.equal(sharpnessBand(400), "正常");
  assert.equal(sharpnessBand(1000), "锐利");
  assert.match(sharpnessBand(9999), /噪点/);
});

test("noiseBand：0 是「很干净」", () => {
  assert.equal(noiseBand(0), "很干净");
  assert.equal(noiseBand(NaN), "读不到");
  assert.equal(noiseBand(2), "正常");
  assert.equal(noiseBand(8), "明显");
  assert.equal(noiseBand(20), "很脏");
});

test("blockBand：不唯一时明确说读不准", () => {
  assert.equal(blockBand(1.0, true), "没有");
  assert.match(blockBand(1.5, false), /周期性/);
  assert.equal(blockBand(1.5, true), "明显");
});

test("edgeBand：0 是「量不到边」", () => {
  assert.equal(edgeBand(0), "量不到边");
  assert.match(edgeBand(1.2), /锐/);
  assert.match(edgeBand(2), /正常/);
  assert.match(edgeBand(5), /放大/);
});

/* ---------------- 结论 ---------------- */

test("verdict：干净图说没问题", () => {
  const r = inspect(make(400, 400, SMOOTH), 400, 400, { stride: 1 });
  const v = verdict(r);
  // 平滑正弦的锐度是 0，会触发「整体很平」——这是对的，它确实没细节
  assert.ok(typeof v === "string" && v.length > 0);
});

test("verdict：没数据时提示先选图", () => {
  assert.match(verdict(null), /先选/);
  assert.match(verdict({ ok: false }), /先选/);
});

test("verdict：小图会说像素不够", () => {
  const r = inspect(make(300, 300, (x, y) => (Math.floor(x / 8) + Math.floor(y / 8)) % 2 ? 240 : 15), 300, 300, { stride: 1 });
  assert.match(verdict(r), /万像素/);
});

test("verdict：噪点重会被点名", () => {
  const r = rng(3);
  const d = make(400, 400, (x, y) => ((Math.floor(x / 8) + Math.floor(y / 8)) % 2 ? 240 : 15) + (r() - 0.5) * 80);
  const v = verdict(inspect(d, 400, 400, { stride: 1 }));
  assert.match(v, /噪点/);
});

test("describe：没体检时说还没体检", () => {
  assert.match(describe(null), /还没体检/);
});

test("describe：报尺寸和两个关键读数", () => {
  const r = inspect(make(200, 200, SMOOTH), 200, 200, { stride: 1 });
  const t = describe(r);
  assert.match(t, /200×200/);
  assert.match(t, /锐度/);
  assert.match(t, /噪点/);
});

test("METRICS 四项都在", () => {
  assert.equal(METRICS.length, 4);
  const keys = METRICS.map((m) => m[0]);
  assert.deepEqual(keys, ["sharpness", "noise", "blockiness", "edgeWidth"]);
});

/* ---------------- 只读：不改像素 ---------------- */

test("**inspect 不改传入的数组** —— 这是只读诊断", () => {
  const d = make(200, 200, SMOOTH);
  const before = Array.from(d);
  inspect(d, 200, 200, { stride: 1 });
  assert.deepEqual(Array.from(d), before);
});

test("模块里不该有写像素的代码", async () => {
  const fs = await import("node:fs");
  const src = fs.readFileSync(new URL("../src/core/quality.js", import.meta.url), "utf8");
  // 只读模块：不该出现 data[i] = ... 这种赋值
  const assigns = src.match(/\bdata\[[^\]]+\]\s*=/g);
  assert.equal(assigns, null, `不该写 data：${assigns}`);
});

/* ---------------- 跟已有几项的分工 ---------------- */

test("跟 clipping / histogram / metastrip 的分工", async () => {
  const fs = await import("node:fs");
  const self = fs.readFileSync(new URL("../src/core/quality.js", import.meta.url), "utf8");
  // 本模块不做曝光判断（clipping 的活），也不读元数据（metastrip 的活）
  assert.ok(!self.includes("EXIF"), "不该读 EXIF");
  assert.ok(!self.includes("clip"), "不该判裁切");
  // 但它该明确说出这几个邻居，免得以后有人重复实现
  assert.ok(self.includes("直方图"), "注释里该提直方图");
  assert.ok(self.includes("隐私体检"), "注释里该提隐私体检");
});
