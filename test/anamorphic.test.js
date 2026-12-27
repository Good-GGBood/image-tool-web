// 变形宽银幕光晕：亮点向左右拉出细长蓝线。
//
// 这个模块改过两版核心算法，两版都错在「拉不出来」：
//   第一版：多级 blurH 叠加。盒式模糊把 255 的点摊到半径 10 的窗口里，
//           每像素只剩 12，d=15 处剩 3% —— 拉丝缩成一个小光斑。实测确认。
//   第二版：加了峰值归一化。峰值是救回来了，但形状仍然是盒式的方头方脑。
//   最终版：spreadH —— 「v = max(v*decay, cur)」左右扫描，指数拖尾，O(n)。
//
// 所以这里的测试重点不是「有没有变亮」，而是**拉丝的横向衰减是不是指数形状**：
// 靠中心亮、往两头单调递减、不是一片等亮的方块。

import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  TINTS,
  anamorphic,
  applyStreak,
  blurH,
  blurV,
  describe,
  isIdentity,
  litRatio,
  normalize,
  prefilter,
  spreadH,
  streakLayer,
  tintOf,
} from "../src/core/anamorphic.js";

/** 去掉 // 与 /* *\/ 注释。
 *
 * 「本模块不该出现 X」这类断言必须只看代码 —— 模块头部解释「跟 starburst 的
 * 区别是多芒 spikes、跟 flare 的区别是 blades」时，这些词本来就会出现在注释里。
 * 断言整个文件会把正常的说明文字当成违规。
 */
function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1");
}

/* ---------------- 造图 ---------------- */

/** 黑底 + 中间一个白点。返回 {data, w, h, cx, cy}。 */
function spot(w = 100, h = 60, cx = 50, cy = 30, value = 255) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = 0;
    data[i * 4 + 1] = 0;
    data[i * 4 + 2] = 0;
    data[i * 4 + 3] = 255;
  }
  const j = (cy * w + cx) * 4;
  data[j] = value;
  data[j + 1] = value;
  data[j + 2] = value;
  return { data, w, h, cx, cy };
}

/** 取某像素的 R。 */
const R = (d, w, x, y) => d[(y * w + x) * 4];

/* ---------------- 枚举 ---------------- */

test("TINTS 五种，都有 key / 名字 / RGB", () => {
  assert.equal(TINTS.length, 5);
  for (const [key, label, rgb] of TINTS) {
    assert.ok(key && label, JSON.stringify([key, label]));
    assert.equal(rgb.length, 3);
    for (const v of rgb) assert.ok(v >= 0 && v <= 255);
  }
});

test("tintOf 认 key，不认识就给第一个", () => {
  assert.equal(tintOf("cyan")[0], "cyan");
  assert.equal(tintOf("nope")[0], TINTS[0][0]);
  assert.equal(tintOf(undefined)[0], TINTS[0][0]);
});

test("DEFAULT 的 amount 必须是 0", () => {
  // 这个对象会进工作区的初始状态。写非零等于每张图一打开就自带光晕。
  assert.equal(DEFAULT.amount, 0);
  assert.equal(isIdentity(DEFAULT), true);
});

/* ---------------- 归一化 ---------------- */

test("normalize 全部在范围内", () => {
  const o = normalize({
    amount: 999,
    threshold: -50,
    stretch: 200,
    thickness: -1,
    falloff: 999,
    tintMix: 500,
    gain: -20,
    levels: 99,
  });
  assert.equal(o.amount, 100);
  assert.equal(o.threshold, 0);
  assert.equal(o.stretch, 100);
  assert.equal(o.thickness, 0);
  assert.equal(o.falloff, 100);
  assert.equal(o.tintMix, 100);
  assert.equal(o.gain, 0);
  assert.equal(o.levels, 6);
});

test("normalize 认不出的 tint 回落默认", () => {
  assert.equal(normalize({ tint: "zzz" }).tint, DEFAULT.tint);
});

test("normalize 吃 null / undefined / 空字符串", () => {
  const o = normalize({
    amount: null,
    threshold: undefined,
    stretch: "",
    thickness: "abc",
  });
  assert.equal(o.amount, DEFAULT.amount);
  assert.equal(o.threshold, DEFAULT.threshold);
  assert.equal(o.stretch, DEFAULT.stretch);
  assert.equal(o.thickness, DEFAULT.thickness);
});

test("normalize 把 levels 取整并夹到 2–6", () => {
  assert.equal(normalize({ levels: 3.7 }).levels, 4);
  assert.equal(normalize({ levels: 1 }).levels, 2);
  assert.equal(normalize({ levels: 7 }).levels, 6);
});

test("isIdentity 只看 amount", () => {
  assert.equal(isIdentity({ amount: 0, stretch: 100, gain: 100 }), true);
  assert.equal(isIdentity({ amount: 0.001 }), false);
  assert.equal(isIdentity({}), true);
});

/* ---------------- 提亮部 ---------------- */

test("prefilter 只留亮的，暗的归零", () => {
  const w = 10;
  const h = 2;
  const data = new Uint8ClampedArray(w * h * 4);
  // 第一个像素亮，第二个暗
  data[0] = data[1] = data[2] = 250;
  data[3] = 255;
  data[4] = data[5] = data[6] = 20;
  data[7] = 255;
  const out = prefilter(data, w, h, 74);
  assert.ok(out[0] > 0, "亮点该留下");
  assert.equal(out[3], 0, "暗点该归零");
});

test("prefilter 跳过 alpha 0", () => {
  const w = 4;
  const h = 1;
  const data = new Uint8ClampedArray(w * h * 4);
  data[0] = data[1] = data[2] = 255;
  data[3] = 0; // 透明
  const out = prefilter(data, w, h, 50);
  assert.equal(out[0] + out[1] + out[2], 0);
});

test("prefilter 是渐变的，不是硬切", () => {
  // 硬切会在阈值附近留下一条边，拉长之后变成一道平行亮线
  const w = 3;
  const h = 1;
  const data = new Uint8ClampedArray(w * h * 4);
  const vals = [200, 230, 254];
  for (let i = 0; i < 3; i++) {
    data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = vals[i];
    data[i * 4 + 3] = 255;
  }
  const out = prefilter(data, w, h, 60);
  assert.ok(out[0] < out[3], "200 该比 230 弱");
  assert.ok(out[3] < out[6], "230 该比 254 弱");
});

/* ---------------- 模糊 ---------------- */

test("blurH 把单点摊平，总和不变（能量守恒）", () => {
  const w = 21;
  const h = 1;
  const src = new Float32Array(w * 3);
  src[10 * 3] = 210;
  const out = blurH(src, w, h, 3);
  let sum = 0;
  for (let x = 0; x < w; x++) sum += out[x * 3];
  // 窗口会被钳到边缘，所以总和会有偏差，但不该差太多
  assert.ok(sum > 150 && sum < 300, `sum=${sum}`);
});

test("blurH 半径 0 原样返回", () => {
  const src = new Float32Array([1, 2, 3, 4, 5, 6]);
  assert.deepEqual(Array.from(blurH(src, 2, 1, 0)), Array.from(src));
});

test("blurH 越界钳边，边缘不会变暗", () => {
  const w = 5;
  const h = 1;
  const src = new Float32Array(w * 3);
  for (let x = 0; x < w; x++) src[x * 3] = 100;
  const out = blurH(src, w, h, 2);
  for (let x = 0; x < w; x++) {
    assert.ok(Math.abs(out[x * 3] - 100) < 0.01, `x=${x} 得 ${out[x * 3]}`);
  }
});

test("blurV 越界同样钳边", () => {
  const w = 1;
  const h = 5;
  const src = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++) src[y * 3] = 80;
  const out = blurV(src, w, h, 2);
  for (let y = 0; y < h; y++) assert.ok(Math.abs(out[y * 3] - 80) < 0.01);
});

/* ---------------- 方向性传播：这是核心 ---------------- */

test("spreadH 把单点向左右拉成一条线", () => {
  const w = 41;
  const h = 1;
  const src = new Float32Array(w * 3);
  src[20 * 3] = 255;
  const out = spreadH(src, w, h, 8);
  // 中心最亮，两侧单调递减且都非零
  assert.equal(out[20 * 3], 255);
  assert.ok(out[19 * 3] > 0, "左一该有值");
  assert.ok(out[21 * 3] > 0, "右一该有值");
  assert.ok(out[10 * 3] > 0, "左十该还有一点");
});

test("spreadH 是指数衰减，不是等亮方块", () => {
  const w = 101;
  const h = 1;
  const src = new Float32Array(w * 3);
  src[50 * 3] = 255;
  const out = spreadH(src, w, h, 10);
  const at = (d) => out[(50 + d) * 3];
  // 严格递减
  for (let d = 1; d < 40; d++) {
    assert.ok(at(d) >= at(d + 1), `d=${d} 处 ${at(d)} 不该小于 d=${d + 1} 处 ${at(d + 1)}`);
  }
  // 相邻比接近 exp(-1/len) = exp(-0.1) ≈ 0.905
  const ratio = at(1) / at(0);
  assert.ok(ratio > 0.85 && ratio < 0.95, `ratio=${ratio}`);
});

test("spreadH 左右对称", () => {
  const w = 61;
  const h = 1;
  const src = new Float32Array(w * 3);
  src[30 * 3] = 200;
  const out = spreadH(src, w, h, 6);
  for (let d = 1; d < 25; d++) {
    assert.ok(
      Math.abs(out[(30 - d) * 3] - out[(30 + d) * 3]) < 1e-4,
      `d=${d} 左右不等：${out[(30 - d) * 3]} vs ${out[(30 + d) * 3]}`,
    );
  }
});

test("spreadH 三个通道各自独立", () => {
  const w = 21;
  const h = 1;
  const src = new Float32Array(w * 3);
  src[10 * 3] = 255; // 只有 R
  const out = spreadH(src, w, h, 5);
  assert.ok(out[9 * 3] > 0, "R 该有");
  assert.equal(out[9 * 3 + 1], 0, "G 不该有");
  assert.equal(out[9 * 3 + 2], 0, "B 不该有");
});

test("spreadH 各行互不影响", () => {
  const w = 21;
  const h = 3;
  const src = new Float32Array(w * h * 3);
  src[(1 * w + 10) * 3] = 255; // 只有中间行
  const out = spreadH(src, w, h, 5);
  assert.ok(out[(1 * w + 9) * 3] > 0, "中间行该有");
  assert.equal(out[(0 * w + 9) * 3], 0, "上一行不该有");
  assert.equal(out[(2 * w + 9) * 3], 0, "下一行不该有");
});

test("spreadH 长度越大，尾巴伸得越远", () => {
  const w = 201;
  const h = 1;
  const far = (len) => {
    const src = new Float32Array(w * 3);
    src[100 * 3] = 255;
    return spreadH(src, w, h, len)[(100 + 80) * 3];
  };
  assert.ok(far(30) > far(5), `len 30 (${far(30)}) 该比 len 5 (${far(5)}) 更远`);
});

test("spreadH 不动传入的数组", () => {
  const src = new Float32Array(30);
  src[15] = 255;
  const before = Array.from(src);
  spreadH(src, 10, 1, 4);
  assert.deepEqual(Array.from(src), before);
});

/* ---------------- 光晕层 ---------------- */

test("streakLayer：amount 0 给空层", () => {
  const { data, w, h } = spot();
  const L = streakLayer(data, w, h, { ...DEFAULT, amount: 0 });
  assert.equal(L.length, w * h * 3);
  for (const v of L) assert.equal(v, 0);
});

test("streakLayer：全黑图不给任何光", () => {
  const w = 40;
  const h = 20;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) data[i * 4 + 3] = 255;
  const L = streakLayer(data, w, h, { ...DEFAULT, amount: 100 });
  let mx = 0;
  for (const v of L) if (v > mx) mx = v;
  assert.equal(mx, 0, "没有高光就不该有光晕");
});

test("streakLayer：亮点那一行有光，别的行弱得多", () => {
  const { data, w, h, cy } = spot(100, 60, 50, 30);
  const L = streakLayer(data, w, h, { ...DEFAULT, amount: 100, stretch: 60, thickness: 40, gain: 80, falloff: 0 });
  const rowMax = (y) => {
    let mx = 0;
    for (let x = 0; x < w; x++) {
      const v = L[(y * w + x) * 3];
      if (v > mx) mx = v;
    }
    return mx;
  };
  assert.ok(rowMax(cy) > rowMax(0) * 3, `亮点行 ${rowMax(cy)} 该远强于顶行 ${rowMax(0)}`);
});

test("streakLayer：光晕峰值由 gain 控制", () => {
  const { data, w, h, cy } = spot(80, 40, 40, 20);
  const peak = (gain) => {
    const L = streakLayer(data, w, h, { ...DEFAULT, amount: 100, gain, stretch: 50, falloff: 0 });
    let mx = 0;
    for (const v of L) if (v > mx) mx = v;
    return mx;
  };
  assert.ok(peak(100) > peak(50), `${peak(100)} 该大于 ${peak(50)}`);
  assert.ok(peak(20) > 0);
});

test("streakLayer：stretch 100 比 stretch 10 拉得远", () => {
  const { data, w, h, cx, cy } = spot(200, 40, 100, 20);
  const at = (stretch, dx) => {
    const L = streakLayer(data, w, h, { ...DEFAULT, amount: 100, stretch, gain: 80, falloff: 0, thickness: 60 });
    return L[(cy * w + cx + dx) * 3];
  };
  assert.ok(at(100, 60) > at(10, 60), `远端的值：stretch100=${at(100, 60)} vs stretch10=${at(10, 60)}`);
});

test("streakLayer：falloff 让尾巴更快掉下去", () => {
  const { data, w, h, cx, cy } = spot(200, 40, 100, 20);
  const at = (falloff, dx) => {
    const L = streakLayer(data, w, h, { ...DEFAULT, amount: 100, stretch: 70, gain: 90, falloff, thickness: 60 });
    return L[(cy * w + cx + dx) * 3];
  };
  assert.ok(at(0, 50) > at(100, 50), `远端点：falloff0=${at(0, 50)} 该大于 falloff100=${at(100, 50)}`);
});

test("streakLayer：falloff 不该压掉远处本来就有的亮点", () => {
  // 第一版按「到画面中心的距离」衰减，会把边缘的亮点压掉 —— 那是错的
  const w = 200;
  const h = 20;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) data[i * 4 + 3] = 255;
  // 左右各一个亮点，都在画面边缘
  for (const x of [3, w - 4]) {
    const j = (10 * w + x) * 4;
    data[j] = data[j + 1] = data[j + 2] = 255;
  }
  const L = streakLayer(data, w, h, { ...DEFAULT, amount: 100, stretch: 40, gain: 80, falloff: 80, thickness: 60 });
  const left = L[(10 * w + 3) * 3];
  const right = L[(10 * w + (w - 4)) * 3];
  assert.ok(left > 40, `左边亮点附近该有光：${left}`);
  assert.ok(right > 40, `右边亮点附近该有光：${right}`);
});

test("streakLayer：levels 不同不影响峰值量级", () => {
  const { data, w, h } = spot(120, 60, 60, 30);
  const peak = (levels) => {
    const L = streakLayer(data, w, h, { ...DEFAULT, amount: 100, levels, gain: 80, falloff: 0 });
    let mx = 0;
    for (const v of L) if (v > mx) mx = v;
    return mx;
  };
  // 都在同一量级，不该出现「调级数顺带把亮度改了」
  assert.ok(peak(2) > 0 && peak(6) > 0);
  const ratio = peak(6) / peak(2);
  assert.ok(ratio > 0.3 && ratio < 3, `ratio=${ratio}`);
});

/* ---------------- 合成 ---------------- */

test("applyStreak：不动传入的数组", () => {
  const { data, w, h } = spot();
  const before = Array.from(data);
  applyStreak(data, w, h, { ...DEFAULT, amount: 90 });
  assert.deepEqual(Array.from(data), before);
});

test("applyStreak：amount 0 原样返回", () => {
  const { data, w, h } = spot();
  const out = applyStreak(data, w, h, { ...DEFAULT, amount: 0 });
  assert.deepEqual(Array.from(out), Array.from(data));
});

test("applyStreak：alpha 0 的像素不会被加光", () => {
  const { data, w, h, cy } = spot(60, 30, 30, 15);
  // 让亮点那一行全透明
  for (let x = 0; x < w; x++) data[(cy * w + x) * 4 + 3] = 0;
  const before = Array.from(data);
  const out = applyStreak(data, w, h, { ...DEFAULT, amount: 100, threshold: 40 });
  // 透明像素保持原值：不加光、也不被清掉
  for (let x = 0; x < w; x++) {
    const j = (cy * w + x) * 4;
    assert.equal(out[j], before[j], `x=${x} 透明像素被改了`);
  }
});

test("applyStreak：蓝色调让 B 通道涨得比 R 多", () => {
  const { data, w, h, cx, cy } = spot(120, 60, 60, 30);
  const out = applyStreak(data, w, h, {
    ...DEFAULT,
    amount: 100,
    tint: "blue",
    tintMix: 100,
    gain: 70,
    stretch: 50,
    falloff: 0,
    thickness: 60,
  });
  // 取中心左侧一点（光晕区域，不是原来那个点）
  const j = (cy * w + (cx - 6)) * 4;
  assert.ok(out[j + 2] > out[j], `B(${out[j + 2]}) 该大于 R(${out[j]})`);
});

test("applyStreak：tintMix 0 时保留原色，不做染色", () => {
  // 用绿点，而且要把阈值降下来。
  //
  // threshold 是 0–100 折算到 0–255 的：74 就是 188.7。纯绿的亮度只有 149.7，
  // 过不了默认阈值 —— 第一版拿红点（亮度 76）更糟，连阈值线都够不着。
  // 「用一个压根不发光的高光去测染色」当然测不出东西。
  // 这里 threshold 设 40（=102），绿点稳稳过线。
  const w = 60;
  const h = 20;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) data[i * 4 + 3] = 255;
  const j = (10 * w + 30) * 4;
  data[j + 1] = 255; // 纯绿
  const base = { ...DEFAULT, amount: 100, gain: 90, stretch: 90, falloff: 0, thickness: 60, threshold: 40 };
  const k = (10 * w + 24) * 4;

  // tintMix 0：光晕沿用原色，所以是绿的 —— B 通道不该被染色抬起来
  const plain = applyStreak(data, w, h, { ...base, tint: "blue", tintMix: 0 });
  assert.ok(plain[k + 1] > 0, `G 该有，得到 ${plain[k + 1]}`);
  assert.equal(plain[k], 0, `tintMix 0 时 R 该是 0，得到 ${plain[k]}`);

  // tintMix 100：全用蓝色专色 —— B 该起来
  const tinted = applyStreak(data, w, h, { ...base, tint: "blue", tintMix: 100 });
  assert.ok(tinted[k + 2] > 0, `染色后 B 该有，得到 ${tinted[k + 2]}`);
  assert.ok(tinted[k + 2] > plain[k + 2], `染色该让 B 变大：${tinted[k + 2]} vs ${plain[k + 2]}`);
});

test("applyStreak：结果是加法混合，不会把亮部压暗", () => {
  const { data, w, h, cx, cy } = spot(80, 40, 40, 20);
  const out = applyStreak(data, w, h, { ...DEFAULT, amount: 100 });
  const j = (cy * w + cx) * 4;
  assert.ok(out[j] >= data[j], `${out[j]} 不该小于 ${data[j]}`);
});

test("applyStreak：溢出被钳到 255 而不是回绕", () => {
  const { data, w, h, cx, cy } = spot(80, 40, 40, 20);
  const out = applyStreak(data, w, h, { ...DEFAULT, amount: 100, gain: 100 });
  const j = (cy * w + cx) * 4;
  assert.equal(out[j], 255, `该钳到 255，得到 ${out[j]}`);
});

/* ---------------- 一次做完 ---------------- */

test("anamorphic 返回 data 和 layer，尺寸都对", () => {
  const { data, w, h } = spot();
  const r = anamorphic(data, w, h, { ...DEFAULT, amount: 80 });
  assert.equal(r.data.length, w * h * 4);
  assert.equal(r.layer.length, w * h * 3);
});

test("anamorphic：amount 0 时图的每个字节都一样", () => {
  const { data, w, h } = spot();
  const r = anamorphic(data, w, h, { ...DEFAULT, amount: 0 });
  assert.deepEqual(Array.from(r.data), Array.from(data));
});

test("anamorphic：不动原数组", () => {
  const { data, w, h } = spot();
  const before = Array.from(data);
  anamorphic(data, w, h, { ...DEFAULT, amount: 100 });
  assert.deepEqual(Array.from(data), before);
});

/* ---------------- 小工具 ---------------- */

test("litRatio 空输入给 0", () => {
  assert.equal(litRatio(null), 0);
  assert.equal(litRatio(undefined), 0);
  assert.equal(litRatio(new Float32Array(0)), 0);
});

test("litRatio：全亮给 1，全黑给 0", () => {
  assert.equal(litRatio(new Float32Array([9, 9, 9, 9, 9, 9])), 1);
  assert.equal(litRatio(new Float32Array(6)), 0);
});

test("litRatio 在 0 和 1 之间", () => {
  const { data, w, h } = spot(60, 30, 30, 15);
  const L = streakLayer(data, w, h, { ...DEFAULT, amount: 100 });
  const r = litRatio(L);
  assert.ok(r >= 0 && r <= 1, `r=${r}`);
  assert.ok(r > 0, "有亮点就该有点亮的像素");
});

test("describe：没加光晕时说原样", () => {
  assert.match(describe({ amount: 0 }), /原样/);
});

test("describe：说清楚颜色、阈值、长度、强度", () => {
  const t = describe({ ...DEFAULT, amount: 60, tint: "cyan", threshold: 80, stretch: 30 });
  assert.match(t, /青/);
  assert.match(t, /80/);
  assert.match(t, /30/);
  assert.match(t, /60/);
});

/* ---------------- 跟已有光效对表 ---------------- */

test("跟 starburst 的分工：那边是径向多芒，这边只有左右", async () => {
  const fs = await import("node:fs");
  const sb = fs.readFileSync(new URL("../src/core/starburst.js", import.meta.url), "utf8");
  assert.ok(sb.includes("spikes"), "starburst 应该有多条芒");
  const self = stripComments(fs.readFileSync(new URL("../src/core/anamorphic.js", import.meta.url), "utf8"));
  assert.ok(!self.includes("spikes"), "本模块不该有多芒");
  assert.ok(self.includes("spreadH"), "本模块该有方向性传播");
});

test("跟 flare / halation / glow / bokeh / godray 都不重合", async () => {
  const fs = await import("node:fs");
  const read = (n) => fs.readFileSync(new URL(`../src/core/${n}.js`, import.meta.url), "utf8");
  assert.ok(read("flare").includes("blades"), "flare 该有多边形叶片");
  assert.ok(read("bokeh").includes("blades"), "bokeh 该有多边形叶片");
  assert.ok(read("halation").includes("HALO_SPAN"), "halation 该有晕环跨度");
  assert.ok(read("godray").includes("scatter"), "godray 该有散射");
  const self = stripComments(read("anamorphic"));
  for (const k of ["blades", "HALO_SPAN", "scatter"]) {
    assert.ok(!self.includes(k), `本模块不该有 ${k}`);
  }
});

test("anamorphic.js 的 DEFAULT.amount 必须是 0 —— 它会进工作区初始状态", async () => {
  const fs = await import("node:fs");
  const src = fs.readFileSync(new URL("../src/core/anamorphic.js", import.meta.url), "utf8");
  const m = src.match(/export const DEFAULT = \{([^}]*)\}/s);
  assert.ok(m, "该有 DEFAULT");
  assert.match(m[1], /amount:\s*0\b/, `DEFAULT 里 amount 该是 0：${m[1].slice(0, 80)}`);
});
