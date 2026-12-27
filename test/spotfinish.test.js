// 专色工艺：选区、羽化、上墨、金属光泽。
//
// 这个模块最容易错的地方：
//   1. 色相区间跨 0 时判断错（340°–20° 是最常见的红色范围）
//   2. 羽化边界算反 —— 区间内应该满，区间外 f 个单位内渐变，再外是 0
//   3. 饱和度阈值没起作用 —— 灰色没有色相，按色相选会把整片灰卷进来
//   4. 没选中的像素被改了 —— 这是「局部工艺」，不是「整幅滤镜」

import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  RANGES,
  SPOTS,
  applySpot,
  coverage,
  describe,
  hueDist,
  hueIn,
  hueSat,
  isIdentity,
  normalize,
  spotFinish,
  spotOf,
  weightMap,
} from "../src/core/spotfinish.js";

function solid(w, h, [r, g, b, a = 255]) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    d[i * 4] = r;
    d[i * 4 + 1] = g;
    d[i * 4 + 2] = b;
    d[i * 4 + 3] = a;
  }
  return d;
}

/** 左半边黑、右半边白。 */
function halfBW(w, h) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const v = x < w / 2 ? 0 : 255;
      d[i] = d[i + 1] = d[i + 2] = v;
      d[i + 3] = 255;
    }
  }
  return d;
}

/* ---------------- 枚举与归一化 ---------------- */

test("SPOTS 的 key 唯一，每个都有合法 rgb", () => {
  const keys = SPOTS.map((s) => s.key);
  assert.equal(new Set(keys).size, keys.length, "专色 key 有重复");
  for (const s of SPOTS) {
    assert.equal(s.rgb.length, 3);
    for (const v of s.rgb) assert.ok(v >= 0 && v <= 255, `${s.key} 的 rgb 越界`);
    assert.ok(s.label.length > 0);
  }
  assert.ok(SPOTS.some((s) => s.metal), "至少要有一个金属专色");
  assert.ok(SPOTS.some((s) => !s.metal), "至少要有一个普通油墨专色");
});

test("RANGES 三个都在", () => {
  assert.deepEqual(RANGES.map((r) => r.key).sort(), ["both", "hue", "lum"]);
});

test("spotOf 认不出来时退回第一个", () => {
  assert.equal(spotOf("gold").key, "gold");
  assert.equal(spotOf("nope").key, SPOTS[0].key);
  assert.equal(spotOf(undefined).key, SPOTS[0].key);
});

test("normalize：亮度区间反了就换回来", () => {
  const o = normalize({ lumFrom: 80, lumTo: 20 });
  assert.equal(o.lumFrom, 20);
  assert.equal(o.lumTo, 80);
});

test("normalize 夹住越界值", () => {
  const o = normalize({ amount: 500, ink: -10, gloss: 999, smooth: 999, satMin: -5 });
  assert.equal(o.amount, 100);
  assert.equal(o.ink, 0);
  assert.equal(o.gloss, 100);
  assert.equal(o.smooth, 40);
  assert.equal(o.satMin, 0);
});

test("normalize 认得出每个 spot 和 range", () => {
  for (const s of SPOTS) assert.equal(normalize({ spot: s.key }).spot, s.key);
  for (const r of RANGES) assert.equal(normalize({ range: r.key }).range, r.key);
});

test("normalize 对空值不炸", () => {
  for (const v of [null, undefined, {}, { amount: null }, { amount: "abc" }]) {
    const o = normalize(v);
    assert.ok(Number.isFinite(o.amount));
    assert.ok(o.lumFrom <= o.lumTo);
  }
});

test("isIdentity 只在 amount=0 时为真", () => {
  assert.equal(isIdentity({}), true);
  assert.equal(isIdentity({ amount: 0 }), true);
  assert.equal(isIdentity({ amount: 1 }), false);
});

/* ---------------- 色相 ---------------- */

test("hueSat：纯色算得对", () => {
  assert.equal(Math.round(hueSat(255, 0, 0).h), 0);
  assert.equal(Math.round(hueSat(0, 255, 0).h), 120);
  assert.equal(Math.round(hueSat(0, 0, 255).h), 240);
  assert.equal(Math.round(hueSat(255, 255, 0).h), 60);
  assert.equal(Math.round(hueSat(0, 255, 255).h), 180);
  assert.equal(Math.round(hueSat(255, 0, 255).h), 300);
});

test("hueSat：灰色的饱和度是 0", () => {
  for (const v of [0, 64, 128, 255]) {
    const { s } = hueSat(v, v, v);
    assert.equal(s, 0, `灰 ${v} 的饱和度应该是 0`);
  }
});

test("hueSat：黑色不除以 0", () => {
  const { h, s } = hueSat(0, 0, 0);
  assert.ok(Number.isFinite(h));
  assert.equal(s, 0);
});

test("hueIn：普通区间", () => {
  assert.equal(hueIn(120, 100, 140), true);
  assert.equal(hueIn(99, 100, 140), false);
  assert.equal(hueIn(141, 100, 140), false);
});

test("hueIn：跨 0 的区间（红色 340–20）", () => {
  assert.equal(hueIn(350, 340, 20), true);
  assert.equal(hueIn(10, 340, 20), true);
  assert.equal(hueIn(0, 340, 20), true);
  assert.equal(hueIn(180, 340, 20), false);
  assert.equal(hueIn(340, 340, 20), true);
  assert.equal(hueIn(20, 340, 20), true);
});

test("hueDist：区间内为 0，区间外给最短角度", () => {
  assert.equal(hueDist(350, 340, 20), 0);
  assert.equal(hueDist(30, 340, 20), 10, "30° 离 20° 差 10");
  assert.equal(hueDist(330, 340, 20), 10, "330° 离 340° 差 10");
  assert.equal(hueDist(180, 340, 20), 160, "180° 离 340 差 160、离 20 差 160");
});

/* ---------------- 选区 ---------------- */

test("weightMap：默认（压暗部）只选黑，不选白", () => {
  const w = 4;
  const h = 2;
  const d = halfBW(w, h);
  const map = weightMap(d, w, h, { amount: 100, range: "lum", lumFrom: 0, lumTo: 32, smooth: 0 });
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (x < w / 2) assert.equal(map[i], 1, "黑应该被选中");
      else assert.equal(map[i], 0, "白不该被选中");
    }
  }
});

test("weightMap：亮度区间反过来也认（normalize 换回来了）", () => {
  const d = solid(2, 2, [0, 0, 0]);
  const a = weightMap(d, 2, 2, { amount: 100, range: "lum", lumFrom: 80, lumTo: 0, smooth: 0 });
  assert.equal(a[0], 1, "黑落在 0–80 里，应该选中");
});

test("weightMap：羽化在边界外线性降", () => {
  // 亮度 100 的灰：区间 0–32，羽化 40 个亮度单位 → 边界在 32，32+40=72 之外才是 0
  const d = solid(1, 1, [100, 100, 100]);
  const inside = weightMap(d, 1, 1, { amount: 100, range: "lum", lumFrom: 0, lumTo: 32, smooth: 0 });
  assert.equal(inside[0], 0, "无羽化时 100 在区间外");

  // 羽化 40：判定线 32*2.55=81.6，羽化带宽 40*2.55=102 → 渐变区 81.6–183.6
  // 亮度 100 落在渐变区里，权重 (183.6-100)/102 ≈ 0.82
  const smooth = weightMap(d, 1, 1, { amount: 100, range: "lum", lumFrom: 0, lumTo: 32, smooth: 40 });
  assert.ok(Math.abs(smooth[0] - (183.6 - 100) / 102) < 1e-3, `羽化权重应该是 0.82，实测 ${smooth[0]}`);
  assert.ok(smooth[0] > 0 && smooth[0] < 1, "羽化后应该是中间值，不是 0 也不是 1");
});

test("weightMap：羽化让边界是渐变而不是断崖", () => {
  // 造一排从 0 到 255 的灰阶
  const w = 256;
  const d = new Uint8ClampedArray(w * 4);
  for (let x = 0; x < w; x++) {
    d[x * 4] = d[x * 4 + 1] = d[x * 4 + 2] = x;
    d[x * 4 + 3] = 255;
  }
  const map = weightMap(d, w, 1, { amount: 100, range: "lum", lumFrom: 0, lumTo: 20, smooth: 10 });
  // 应该单调不增
  for (let x = 1; x < w; x++) {
    assert.ok(map[x] <= map[x - 1] + 1e-6, `在 x=${x} 处不单调：${map[x - 1]} -> ${map[x]}`);
  }
  // 应该有中间值，不是只有 0 和 1
  let mid = 0;
  for (let x = 0; x < w; x++) if (map[x] > 0.05 && map[x] < 0.95) mid += 1;
  assert.ok(mid > 3, `羽化区只有 ${mid} 个中间值，说明是硬边`);
});

test("weightMap：按色相选，选中红色不选蓝色", () => {
  const w = 2;
  const d = new Uint8ClampedArray(w * 4);
  d[0] = 255; d[1] = 0; d[2] = 0; d[3] = 255; // 红
  d[4] = 0; d[5] = 0; d[6] = 255; d[7] = 255; // 蓝
  const map = weightMap(d, w, 1, { amount: 100, range: "hue", hueFrom: 340, hueTo: 20, satMin: 25, smooth: 0 });
  assert.equal(map[0], 1, "红应该被选中");
  assert.equal(map[1], 0, "蓝不该被选中");
});

test("weightMap：按色相选时，灰色不会被卷进来", () => {
  const w = 2;
  const d = new Uint8ClampedArray(w * 4);
  d[0] = 128; d[1] = 128; d[2] = 128; d[3] = 255; // 中灰
  d[4] = 0; d[5] = 128; d[6] = 0; d[7] = 255; // 绿
  const map = weightMap(d, w, 1, { amount: 100, range: "hue", hueFrom: 340, hueTo: 20, satMin: 25, smooth: 0 });
  assert.equal(map[0], 0, "灰色没有色相，不该被选中");
  assert.equal(map[1], 0, "绿色不在红区间里");
});

test("weightMap：饱和度阈值调到 0 时灰色也会被选（因为色相当 0）", () => {
  const d = solid(1, 1, [128, 128, 128]);
  const map = weightMap(d, 1, 1, { amount: 100, range: "hue", hueFrom: 340, hueTo: 20, satMin: 0, smooth: 0 });
  // 灰的色相算 0，落在 340–20 里
  assert.equal(map[0], 1, "satMin=0 时灰会被当成色相 0");
});

test("weightMap：全透明像素不上工艺", () => {
  const d = solid(2, 2, [0, 0, 0, 0]);
  const map = weightMap(d, 2, 2, { amount: 100, range: "lum", lumFrom: 0, lumTo: 100, smooth: 0 });
  for (let i = 0; i < 4; i++) assert.equal(map[i], 0, "透明像素不该被选中");
});

test("weightMap：both 模式要两个条件同时满足", () => {
  const w = 3;
  const d = new Uint8ClampedArray(w * 4);
  // 暗红：亮度低、色相红 → 满足
  d[0] = 60; d[1] = 10; d[2] = 10; d[3] = 255;
  // 亮红：亮度高、色相红 → 亮度不满足
  d[4] = 255; d[5] = 60; d[6] = 60; d[7] = 255;
  // 暗蓝：亮度低、色相不是红 → 色相不满足
  d[8] = 10; d[9] = 10; d[10] = 60; d[11] = 255;
  const map = weightMap(d, w, 1, {
    amount: 100, range: "both", lumFrom: 0, lumTo: 40, hueFrom: 340, hueTo: 20, satMin: 25, smooth: 0,
  });
  assert.equal(map[0], 1, "暗红应该选中");
  assert.equal(map[1], 0, "亮红亮度不满足");
  assert.equal(map[2], 0, "暗蓝色相不满足");
});

test("weightMap：尺寸为 0 时返回空数组", () => {
  const map = weightMap(new Uint8ClampedArray(0), 0, 0, {});
  assert.equal(map.length, 0);
});

/* ---------------- 上工艺 ---------------- */

test("applySpot：没选中的像素一个字节都不变", () => {
  const w = 4;
  const h = 2;
  const d = halfBW(w, h);
  const out = applySpot(d, w, h, {
    amount: 100, spot: "gold", range: "lum", lumFrom: 0, lumTo: 32, smooth: 0, gloss: 0, grain: 0,
  });
  // 右半边（白）必须原样
  for (let y = 0; y < h; y++) {
    for (let x = w / 2; x < w; x++) {
      const j = (y * w + x) * 4;
      assert.equal(out[j], 255, `(${x},${y}) 的红通道被改了`);
      assert.equal(out[j + 1], 255);
      assert.equal(out[j + 2], 255);
    }
  }
  // 左半边（黑）必须变
  assert.notDeepEqual([out[0], out[1], out[2]], [0, 0, 0], "黑应该被上成金色");
});

test("applySpot：不动传入的原始数组", () => {
  const d = halfBW(4, 2);
  const before = Uint8ClampedArray.from(d);
  applySpot(d, 4, 2, { amount: 100, range: "lum", lumFrom: 0, lumTo: 32, smooth: 0 });
  assert.deepEqual(Array.from(d), Array.from(before), "原图被改了");
});

test("applySpot：amount=0 时输出等于输入", () => {
  const d = halfBW(4, 2);
  const out = applySpot(d, 4, 2, { amount: 0 });
  assert.deepEqual(Array.from(out), Array.from(d));
});

test("applySpot：金色专色把黑色染成暖色（R > B）", () => {
  const d = solid(4, 4, [0, 0, 0]);
  const out = applySpot(d, 4, 4, {
    amount: 100, spot: "gold", range: "lum", lumFrom: 0, lumTo: 100, smooth: 0, gloss: 0, grain: 0, ink: 100,
  });
  assert.ok(out[0] > out[2], `金色应该偏暖：R=${out[0]} B=${out[2]}`);
  assert.ok(out[0] > 60, "上满墨时应该够亮");
});

test("applySpot：银色专色不该偏暖", () => {
  const d = solid(4, 4, [0, 0, 0]);
  const out = applySpot(d, 4, 4, {
    amount: 100, spot: "silver", range: "lum", lumFrom: 0, lumTo: 100, smooth: 0, gloss: 0, grain: 0, ink: 100,
  });
  const spread = Math.max(out[0], out[1], out[2]) - Math.min(out[0], out[1], out[2]);
  assert.ok(spread < 40, `银色不该有明显色偏，实测跨度 ${spread}`);
});

test("applySpot：上墨量低时更接近原色", () => {
  const d = solid(4, 4, [0, 0, 0]);
  const full = applySpot(d, 4, 4, { amount: 100, spot: "gold", range: "lum", lumFrom: 0, lumTo: 100, smooth: 0, ink: 100, gloss: 0, grain: 0 });
  const thin = applySpot(d, 4, 4, { amount: 100, spot: "gold", range: "lum", lumFrom: 0, lumTo: 100, smooth: 0, ink: 20, gloss: 0, grain: 0 });
  assert.ok(thin[0] < full[0], `薄墨应该更暗：thin=${thin[0]} full=${full[0]}`);
});

test("applySpot：光泽让画面有明暗变化，不是一块平色", () => {
  const d = solid(40, 40, [0, 0, 0]);
  const flat = applySpot(d, 40, 40, { amount: 100, spot: "gold", range: "lum", lumFrom: 0, lumTo: 100, smooth: 0, gloss: 0, grain: 0 });
  const glossy = applySpot(d, 40, 40, { amount: 100, spot: "gold", range: "lum", lumFrom: 0, lumTo: 100, smooth: 0, gloss: 100, grain: 0 });
  const spread = (arr) => {
    let lo = 255;
    let hi = 0;
    for (let i = 0; i < arr.length; i += 4) {
      lo = Math.min(lo, arr[i]);
      hi = Math.max(hi, arr[i]);
    }
    return hi - lo;
  };
  assert.ok(spread(flat) < 4, `没光泽时应该是平色，实测跨度 ${spread(flat)}`);
  assert.ok(spread(glossy) > 30, `有光泽时应该有明暗，实测跨度 ${spread(glossy)}`);
});

test("applySpot：颗粒用同一个 seed 结果稳定", () => {
  const d = solid(20, 20, [0, 0, 0]);
  const opts = { amount: 100, spot: "gold", range: "lum", lumFrom: 0, lumTo: 100, smooth: 0, gloss: 50, grain: 60, seed: 7 };
  const a = applySpot(d, 20, 20, opts);
  const b = applySpot(d, 20, 20, opts);
  assert.deepEqual(Array.from(a), Array.from(b), "同一个 seed 两次结果应该一样");
});

test("applySpot：换 seed 颗粒就变了", () => {
  const d = solid(20, 20, [0, 0, 0]);
  // 颗粒只对金属专色且 gloss > 0 时生效 —— 平涂油墨没有「表面不平」这回事
  const a = applySpot(d, 20, 20, { amount: 100, spot: "gold", range: "lum", lumFrom: 0, lumTo: 100, smooth: 0, gloss: 50, grain: 80, seed: 7 });
  const b = applySpot(d, 20, 20, { amount: 100, spot: "gold", range: "lum", lumFrom: 0, lumTo: 100, smooth: 0, gloss: 50, grain: 80, seed: 99 });
  assert.notDeepEqual(Array.from(a), Array.from(b), "换 seed 应该不同");
});

test("applySpot：尺寸为 0 时不崩", () => {
  const out = applySpot(new Uint8ClampedArray(0), 0, 0, { amount: 100 });
  assert.equal(out.length, 0);
});

/* ---------------- 覆盖率与描述 ---------------- */

test("coverage：全选是 1，全不选是 0", () => {
  assert.equal(coverage(new Float32Array([1, 1, 1, 1])), 1);
  assert.equal(coverage(new Float32Array([0, 0, 0, 0])), 0);
  assert.equal(coverage(new Float32Array([1, 0, 1, 0])), 0.5);
  assert.equal(coverage(new Float32Array(0)), 0);
  assert.equal(coverage(null), 0);
});

test("spotFinish：一次给出数据、掩膜、覆盖率", () => {
  const w = 4;
  const h = 2;
  const d = halfBW(w, h);
  const r = spotFinish(d, w, h, { amount: 100, range: "lum", lumFrom: 0, lumTo: 32, smooth: 0 });
  assert.equal(r.weights.length, 8);
  assert.ok(Math.abs(r.cover - 0.5) < 1e-9, `覆盖率应该是一半，实测 ${r.cover}`);
  assert.notDeepEqual([r.data[0], r.data[1], r.data[2]], [0, 0, 0]);
});

test("describe：没上工艺时说清楚", () => {
  assert.match(describe({ amount: 0 }), /保持原样/);
});

test("describe：说清楚专色、区间、强度", () => {
  const t = describe({ amount: 60, spot: "gold", range: "lum", lumFrom: 0, lumTo: 30 });
  assert.match(t, /烫金/);
  assert.match(t, /亮度 0–30/);
  assert.match(t, /60%/);
});

/* ---------------- 跟既有代码对表 ---------------- */

test("foil 是整幅烫金，没有选区参数 —— 这就是专色工艺存在的理由", async () => {
  const fs = await import("node:fs");
  const foil = fs.readFileSync(new URL("../src/core/foil.js", import.meta.url), "utf8");
  // foil 的 DEFAULT 里不该有区间类参数
  for (const key of ["lumFrom", "lumTo", "hueFrom", "hueTo", "range"]) {
    assert.ok(!new RegExp(`\\b${key}\\b`).test(foil), `foil 现在有 ${key} 了，两者的分工说明要重写`);
  }
  const self = fs.readFileSync(new URL("../src/core/spotfinish.js", import.meta.url), "utf8");
  assert.ok(self.includes("lumFrom"), "专色工艺必须有选区");
});

test("separation 是「查版」：没有亮度/色相选区，本模块才有", async () => {
  const fs = await import("node:fs");
  const sep = fs.readFileSync(new URL("../src/core/separation.js", import.meta.url), "utf8");
  // separation 的核心产物是浓度版（Float32Array），供查版用
  assert.ok(sep.includes("Float32Array"), "separation 应该出浓度版");
  // 它选专色的方式是「挑一块版看」，不是「按亮度/色相选区」
  for (const key of ["lumFrom", "lumTo", "hueFrom", "hueTo", "weightMap"]) {
    assert.ok(!sep.includes(key), `separation 现在有 ${key} 了，两者的分工说明要重写`);
  }
  const self = fs.readFileSync(new URL("../src/core/spotfinish.js", import.meta.url), "utf8");
  assert.ok(self.includes("weightMap"), "专色工艺必须有选区");
  assert.ok(self.includes("Uint8ClampedArray"), "专色工艺要出像素");
});
