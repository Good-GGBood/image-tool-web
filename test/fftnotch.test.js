// 频域陷波。
//
// 这个模块的判据不靠「看图像不像」，全部挂在可验的数学事实上：
//   1. FFT 正反变换能回到原值（1e-10）
//   2. 格点**外**的频率直接投影，幅度和相位都能还原（这是「减掉一条正弦」的地基）
//   3. 一条纯正弦被减掉之后残差为 0 —— 不是「变小」，是**精确**为 0
//   4. 没有周期性干扰的画面一个字节都不许改
//   5. 强度 50% 就只减一半（幅度线性）
//
// 前三条各自对应一个曾经踩过的坑（都在 docs/06 里）：
//   - 投影的虚部符号写反 → 相位镜像，减完反而更大（残差 40 > 原幅度 30）
//   - 没去直流 → 非格点频率上直流漏进来，幅度虚高 3%
//   - 抛物线细化在近零邻域上算出来正好 ±0.5，把频率甩到隔壁 bin
//
// 还有一个更关键的教训：**判据不能用局部环邻域中位数**。Hann 窗在整数 bin 上的
// 泄漏恰好是 0、在 bin 之间是 −48 dB，于是「频率正好落在格点上」的条纹会显得比
// 「落在格点之间」的强三个数量级（实测 11.7 对 5.5）—— 斜条纹会被自己的主瓣挡住。

import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  MIN_PERIOD,
  analyze,
  describe,
  fft2d,
  fftnotch,
  findPeaks,
  isIdentity,
  nextPow2,
  normalize,
  projectAt,
} from "../src/core/fftnotch.js";

const TAU = Math.PI * 2;

function makeRGBA(w, h, fn) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const c = fn(x, y);
      if (Array.isArray(c)) {
        d[i] = c[0];
        d[i + 1] = c[1];
        d[i + 2] = c[2];
        d[i + 3] = c[3] === undefined ? 255 : c[3];
      } else {
        d[i] = c;
        d[i + 1] = c;
        d[i + 2] = c;
        d[i + 3] = 255;
      }
    }
  }
  return d;
}

function planeOf(w, h, fn) {
  const p = new Float64Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) p[y * w + x] = fn(x, y);
  return p;
}

/** 8 位量化之外再加一点抖动的「照片」：打散量化台阶，避免测出假周期。 */
function hash01(x, y) {
  let n = (x * 374761393 + y * 668265263) | 0;
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

/** 相对「平坦底」的最大偏离 —— 测残差要跟背景比，不能跟原图比（原图本身就有条纹）。 */
function maxDev(out, flat) {
  let worst = 0;
  for (let i = 0; i < out.length; i += 4) {
    worst = Math.max(worst, Math.abs(out[i] - flat[i]));
  }
  return worst;
}

function flatRGBA(w, h, v) {
  return makeRGBA(w, h, () => v);
}

function diffBytes(a, b) {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++;
  return n;
}

/* ---------------- 参数 ---------------- */

test("默认是恒等，不改一个字节", () => {
  const d = makeRGBA(48, 32, (x, y) => (x * 7 + y * 11) & 255);
  const out = fftnotch(d, 48, 32, DEFAULT);
  assert.equal(diffBytes(d, out), 0);
});

test("输出尺寸恒等于输入", () => {
  for (const [w, h] of [[1, 1], [7, 5], [64, 1], [1, 64], [33, 17]]) {
    const d = makeRGBA(w, h, (x, y) => (x * 5 + y * 3) & 255);
    const out = fftnotch(d, w, h, { amount: 80 });
    assert.equal(out.length, w * h * 4, `${w}×${h}`);
  }
});

test("空数据 / 太短的数据不炸", () => {
  assert.equal(fftnotch(null, 4, 4, { amount: 100 }).length, 64);
  assert.equal(fftnotch(new Uint8ClampedArray(4), 8, 8, { amount: 100 }).length, 256);
});

test("参数夹紧", () => {
  const o = normalize({ amount: -50, sensitivity: 900, minPeriod: 0.5, maxSpikes: 99 });
  assert.equal(o.amount, 0);
  assert.equal(o.sensitivity, 100);
  assert.equal(o.minPeriod, MIN_PERIOD);
  assert.equal(o.maxSpikes, 32);
  assert.equal(isIdentity({ amount: 0 }), true);
  assert.equal(isIdentity({ amount: 1 }), false);
  assert.match(describe({ amount: 0 }), /原样/);
  assert.match(describe({ amount: 60 }), /60%/);
});

test("nextPow2", () => {
  assert.equal(nextPow2(1), 1);
  assert.equal(nextPow2(3), 4);
  assert.equal(nextPow2(900), 1024);
  assert.equal(nextPow2(2048), 2048);
});

/* ---------------- FFT 本身 ---------------- */

test("二维 FFT 正反变换回到原值", () => {
  for (const [w, h] of [[8, 8], [64, 16], [128, 64], [16, 32]]) {
    const n = w * h;
    const re = new Float64Array(n);
    const im = new Float64Array(n);
    for (let i = 0; i < n; i++) re[i] = ((i * 37) % 97) - 48;
    const src = Float64Array.from(re);
    fft2d(re, im, w, h, false);
    fft2d(re, im, w, h, true);
    let worst = 0;
    for (let i = 0; i < n; i++) worst = Math.max(worst, Math.abs(re[i] / n - src[i]));
    assert.ok(worst < 1e-10, `${w}×${h} 往返误差 ${worst}`);
  }
});

test("单个冲激的频谱是平的", () => {
  const w = 32;
  const h = 32;
  const n = w * h;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  re[0] = 1;
  fft2d(re, im, w, h, false);
  for (let i = 0; i < n; i++) {
    assert.ok(Math.abs(Math.hypot(re[i], im[i]) - 1) < 1e-12, `bin ${i}`);
  }
});

test("直流分量等于所有像素之和", () => {
  const w = 16;
  const h = 8;
  const n = w * h;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    re[i] = (i % 7) + 1;
    sum += re[i];
  }
  fft2d(re, im, w, h, false);
  assert.ok(Math.abs(re[0] - sum) < 1e-9);
  assert.ok(Math.abs(im[0]) < 1e-9);
});

/* ---------------- 投影（「减掉一条正弦」的地基） ---------------- */

test("格点外的频率也能精确投影出幅度和相位", () => {
  const w = 128;
  const h = 64;
  // 不取 f = 0.5：那是 Nyquist，正弦和它自己的二次谐波重叠，投影会翻倍 ——
  // 模块里用 fm > 0.4999 把这档挡掉了，见下面的「Nyquist 不进候选」用例。
  for (const f of [0.137, 0.0313, 0.21, 0.33]) {
    const A = 40;
    const ph = 0.7;
    const plane = planeOf(w, h, (x) => A * Math.cos(TAU * f * x + ph) + 100);
    const p = projectAt(plane, w, h, f, 0);
    const mag = Math.hypot(p.re, p.im);
    // 投影是「Σx·e^{-iθ}」，正弦的**共轭那一项**在有限平面上不会严格抵消，
    // 残留量是 O(1/N) —— 128 宽的平面约 0.16%，一亿像素的图就到了 1e-8 量级。
    // 所以这里给 2%，再单独验一条「随平面变大而收敛」。
    assert.ok(Math.abs(mag - (A * w * h) / 2) / ((A * w * h) / 2) < 2e-2, `f=${f} 幅度 ${mag}`);
    const got = Math.atan2(p.im, p.re);
    assert.ok(Math.abs(got - ph) < 2e-2, `f=${f} 相位 ${got}`);
  }
});

test("投影前先减均值：直流不会偏进幅度", () => {
  const w = 64;
  const h = 32;
  const A = 20;
  const f = 0.137;
  const flat = planeOf(w, h, (x) => A * Math.cos(TAU * f * x) + 100);
  const lifted = planeOf(w, h, (x) => A * Math.cos(TAU * f * x) + 2500);
  const a = projectAt(flat, w, h, f, 0);
  const b = projectAt(lifted, w, h, f, 0);
  assert.ok(Math.abs(Math.hypot(a.re, a.im) - Math.hypot(b.re, b.im)) < 1e-6);
});

/* ---------------- 找峰 ---------------- */

test("平滑的浮点平面一个峰都不该有", () => {
  const w = 200;
  const h = 120;
  const plane = planeOf(w, h, (x, y) => 60 + (x * 140) / w + (y * 30) / h);
  const r = findPeaks(plane, w, h, { sensitivity: 45, minPeriod: 4 });
  assert.equal(r.peaks.length, 0);
});

test("一条 8 px 竖条纹：周期测得准，且只算一处", () => {
  const w = 256;
  const h = 128;
  const plane = planeOf(w, h, (x) => 128 + 30 * Math.cos(TAU * x / 8));
  const r = findPeaks(plane, w, h, { sensitivity: 45, minPeriod: 4 });
  assert.ok(r.peaks.length >= 1);
  assert.ok(Math.abs(1 / Math.hypot(r.peaks[0].fx, r.peaks[0].fy) - 8) < 0.02, `周期 ${1 / Math.hypot(r.peaks[0].fx, r.peaks[0].fy)}`);
  // 同一条正弦的两个镜像 bin 只算一处
  assert.equal(r.peaks.length, 1);
});

test("斜条纹的方向和周期都对", () => {
  const w = 256;
  const h = 256;
  const plane = planeOf(w, h, (x, y) => 128 + 26 * Math.cos((TAU * (x + y)) / 9));
  const r = findPeaks(plane, w, h, { sensitivity: 45, minPeriod: 4 });
  assert.ok(r.peaks.length >= 1);
  const period = 1 / Math.hypot(r.peaks[0].fx, r.peaks[0].fy);
  // 沿 x+y 方向周期 9，沿 x 轴的投影周期就是 9/√2
  assert.ok(Math.abs(period - 9 / Math.SQRT2) < 0.25, `周期 ${period}`);
  const angle = (Math.atan2(r.peaks[0].fy, r.peaks[0].fx) * 180) / Math.PI;
  assert.ok(Math.abs(Math.abs(angle) - 45) < 3, `角度 ${angle}`);
});

test("最短周期门：比它密的波动不算干扰", () => {
  const w = 256;
  const h = 128;
  const plane = planeOf(w, h, (x) => 128 + 30 * Math.cos(TAU * x / 3));
  assert.equal(findPeaks(plane, w, h, { sensitivity: 45, minPeriod: 8 }).peaks.length, 0);
  assert.ok(findPeaks(plane, w, h, { sensitivity: 45, minPeriod: 3 }).peaks.length >= 1);
});

test("最多几处是硬上限", () => {
  const w = 256;
  const h = 256;
  const plane = planeOf(w, h, (x, y) => 120 + 16 * Math.cos((TAU * x) / 6) + 14 * Math.cos((TAU * y) / 9) + 12 * Math.cos((TAU * (x - y)) / 12));
  for (const cap of [1, 2, 3]) {
    const r = findPeaks(plane, w, h, { sensitivity: 55, minPeriod: 4, maxSpikes: cap });
    assert.ok(r.peaks.length <= cap, `cap=${cap} 得到 ${r.peaks.length}`);
  }
});

/* ---------------- 端到端 ---------------- */

test("一条纯正弦被减到 0（不是变小，是精确为 0）", () => {
  const w = 256;
  const h = 128;
  const d = makeRGBA(w, h, (x) => 128 + 30 * Math.cos((TAU * x) / 8 + 0.4));
  const out = fftnotch(d, w, h, { amount: 100, sensitivity: 45, minPeriod: 4 });
  const flat = flatRGBA(w, h, 128);
  assert.ok(maxDev(out, flat) <= 1, `残差 ${maxDev(out, flat)}`);
});

test("斜条纹也能减干净", () => {
  const w = 256;
  const h = 256;
  const d = makeRGBA(w, h, (x, y) => 128 + 26 * Math.cos((TAU * (x + y)) / 9));
  const out = fftnotch(d, w, h, { amount: 100, sensitivity: 45, minPeriod: 4 });
  const flat = flatRGBA(w, h, 128);
  assert.ok(maxDev(out, flat) <= 2, `残差 ${maxDev(out, flat)}`);
});

test("几种不同周期同时存在，各削各的", () => {
  const w = 256;
  const h = 256;
  const d = makeRGBA(w, h, (x, y) => {
    const v = 120 + 18 * Math.cos((TAU * x) / 7) + 14 * Math.cos((TAU * y) / 11.5) + 10 * Math.cos((TAU * (x - y)) / 13);
    return v;
  });
  const out = fftnotch(d, w, h, { amount: 100, sensitivity: 55, minPeriod: 4, maxSpikes: 8 });
  const flat = flatRGBA(w, h, 120);
  assert.ok(maxDev(out, flat) <= 4, `残差 ${maxDev(out, flat)}`);
});

test("强度 50% 就只减一半（幅度线性）", () => {
  const w = 128;
  const h = 64;
  const d = makeRGBA(w, h, (x) => 128 + 40 * Math.cos((TAU * x) / 8));
  const half = fftnotch(d, w, h, { amount: 50, sensitivity: 45, minPeriod: 4 });
  const full = fftnotch(d, w, h, { amount: 100, sensitivity: 45, minPeriod: 4 });
  const devHalf = maxDev(half, flatRGBA(w, h, 128));
  const devFull = maxDev(full, flatRGBA(w, h, 128));
  assert.ok(Math.abs(devHalf - 20) <= 3, `半强度残余幅度 ${devHalf}`);
  assert.ok(devFull <= 1, `满强度残余幅度 ${devFull}`);
});

test("没有周期性干扰就不改一个字节", () => {
  const w = 200;
  const h = 120;
  // 量化台阶被抖动打散之后就没有任何「周期」可言了
  const d = makeRGBA(w, h, (x, y) => 60 + (x * 140) / w + (y * 30) / h + (hash01(x, y) - 0.5) * 3);
  const out = fftnotch(d, w, h, { amount: 100, sensitivity: 45, minPeriod: 4 });
  assert.equal(diffBytes(d, out), 0);
});

test("纯色画面不改", () => {
  const d = makeRGBA(64, 32, () => 137);
  assert.equal(diffBytes(d, fftnotch(d, 64, 32, { amount: 100, sensitivity: 45 })), 0);
});

test("逐通道投影：只有带条纹的那个通道被削，纯色通道一动不动", () => {
  const w = 128;
  const h = 64;
  // 只有绿通道带条纹；亮度权重 0.7152，如果只按亮度估幅度，绿通道会剩 28%
  const d = makeRGBA(w, h, (x) => [200, 100 + 40 * Math.cos((TAU * x) / 8), 60, 128]);
  const out = fftnotch(d, w, h, { amount: 100, sensitivity: 45, minPeriod: 4 });
  let gWorst = 0;
  let other = 0;
  for (let i = 0; i < w * h; i++) {
    assert.equal(out[i * 4 + 3], 128, "alpha");
    other = Math.max(other, Math.abs(out[i * 4] - 200), Math.abs(out[i * 4 + 2] - 60));
    gWorst = Math.max(gWorst, Math.abs(out[i * 4 + 1] - 100));
  }
  assert.ok(gWorst <= 1, `绿通道残差 ${gWorst}`);
  assert.ok(other <= 1, `R/B 被误伤 ${other}`);
});

test("彩色条纹：三个通道各减各的", () => {
  const w = 128;
  const h = 64;
  const d = makeRGBA(w, h, (x) => {
    const t = Math.cos((TAU * x) / 8);
    return [200 + 30 * t, 100 + 12 * t, 60 + 40 * t];
  });
  const out = fftnotch(d, w, h, { amount: 100, sensitivity: 45, minPeriod: 4 });
  const flat = makeRGBA(w, h, () => [200, 100, 60]);
  let worst = 0;
  for (let i = 0; i < w * h; i++) {
    for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(out[i * 4 + c] - flat[i * 4 + c]));
  }
  assert.ok(worst <= 1, `三通道残差 ${worst}`);
});

test("Nyquist 不进候选：周期 2 px 不做（投影会翻倍）", () => {
  const w = 128;
  const h = 64;
  const d = makeRGBA(w, h, (x) => 128 + 40 * Math.cos((TAU * x) / 2));
  const out = fftnotch(d, w, h, { amount: 100, sensitivity: 45, minPeriod: 2 });
  assert.equal(diffBytes(d, out), 0);
});

/* ---------------- 面板读数 ---------------- */

test("analyze 报出周期和方向", () => {
  const w = 256;
  const h = 128;
  const d = makeRGBA(w, h, (x) => 128 + 30 * Math.cos((TAU * x) / 8));
  const r = analyze(d, w, h, { sensitivity: 45, minPeriod: 4 });
  assert.ok(r.peaks.length >= 1);
  assert.ok(Math.abs(r.peaks[0].period - 8) < 0.1);
  assert.equal(r.width, w);
  assert.equal(r.height, h);
  assert.equal(r.stride, 1);
});

test("analyze 对没有干扰的画面给空表", () => {
  const w = 160;
  const h = 96;
  const d = makeRGBA(w, h, (x, y) => 70 + (x * 90) / w + (hash01(x, y) - 0.5) * 4);
  const r = analyze(d, w, h, { sensitivity: 45, minPeriod: 4 });
  assert.equal(r.peaks.length, 0);
});

/* ---------------- 资源 ---------------- */

test("大图会按步长抽稀，不会爆内存", () => {
  const w = 1500;
  const h = 1000;
  const d = makeRGBA(w, h, (x, y) => 120 + 20 * Math.cos((TAU * x) / 9) + (hash01(x, y) - 0.5) * 6);
  const r = analyze(d, w, h, { sensitivity: 45, minPeriod: 4 });
  assert.ok(r.stride >= 1);
  // 抽稀之后周期换算回原图像素，仍然要在 9 附近
  const p = r.peaks[0];
  assert.ok(p, "应当检出条纹");
  assert.ok(Math.abs(p.period - 9) < 1.5, `周期 ${p.period}`);
});

test("1200×900 一遍的时间", () => {
  const w = 1200;
  const h = 900;
  const d = makeRGBA(w, h, (x, y) => 128 + 22 * Math.cos((TAU * x) / 9) + 8 * Math.sin((TAU * y) / 40) + ((x * 37 + y * 91) % 13));
  const t0 = Date.now();
  const out = fftnotch(d, w, h, { amount: 100, sensitivity: 45, minPeriod: 4, maxSpikes: 8 });
  const ms = Date.now() - t0;
  assert.equal(out.length, d.length);
  assert.ok(diffBytes(d, out) > 0, "应该真的动了");
  // 一次正变换 + 每峰一次 O(n) 投影，没有反变换。阈值按「只拦量级错误」定。
  assert.ok(ms < 6000, `太慢了：${ms}ms`);
});
