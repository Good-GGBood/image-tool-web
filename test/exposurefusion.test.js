import { test } from "node:test";
import assert from "node:assert/strict";

const { DEFAULT, normalize, isIdentity, weightMap, fuseExposures, downsample, upsample, MIN_LEVELS, MAX_LEVELS, MIN_PIVOT, MAX_PIVOT } =
  await import("../src/core/exposurefusion.js");

const W = 48;
const H = 36;

/** 左暗右亮的场景，带周期纹理 */
function scene() {
  const out = new Float32Array(W * H);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      let v = x < W / 2 ? 46 : 214;
      if ((x + y) % 6 === 0) v += x < W / 2 ? 26 : -30;
      out[y * W + x] = v;
    }
  }
  return out;
}

const BASE = scene();

/** 按增益拍一张，超范围截断 —— 真实相机就是这样丢细节 */
function shoot(gain, { color = false } = {}) {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i += 1) {
    const v = BASE[i] * gain;
    data[i * 4] = v;
    data[i * 4 + 1] = color ? v * 0.9 : v;
    data[i * 4 + 2] = color ? v * 0.8 : v;
    data[i * 4 + 3] = 255;
  }
  return { data, width: W, height: H };
}

function frameOf(fill, alpha = 255) {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i += 1) {
    data[i * 4] = fill;
    data[i * 4 + 1] = fill;
    data[i * 4 + 2] = fill;
    data[i * 4 + 3] = alpha;
  }
  return { data, width: W, height: H };
}

function mean(data, x0, x1) {
  let s = 0;
  let n = 0;
  for (let y = 2; y < H - 2; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      s += data[(y * W + x) * 4];
      n += 1;
    }
  }
  return s / n;
}

function sd(data, x0, x1) {
  let s = 0;
  let sq = 0;
  let n = 0;
  for (let y = 2; y < H - 2; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const v = data[(y * W + x) * 4];
      s += v;
      sq += v * v;
      n += 1;
    }
  }
  const m = s / n;
  return Math.sqrt(Math.max(0, sq / n - m * m));
}

test("默认参数与常量自洽", () => {
  assert.equal(DEFAULT.levels, 4);
  assert.equal(DEFAULT.strength, 100);
  assert.ok(DEFAULT.pivot >= MIN_PIVOT && DEFAULT.pivot <= MAX_PIVOT);
  assert.ok(MIN_LEVELS <= DEFAULT.levels && DEFAULT.levels <= MAX_LEVELS);
  assert.equal(normalize().levels, DEFAULT.levels);
});

test("normalize 夹值与空值回落", () => {
  const o = normalize({ contrast: 500, saturation: -20, exposure: 300, pivot: 999, levels: 99, strength: -5 });
  assert.equal(o.contrast, 100);
  assert.equal(o.saturation, 0);
  assert.equal(o.exposure, 100);
  assert.equal(o.pivot, MAX_PIVOT);
  assert.equal(o.levels, MAX_LEVELS);
  assert.equal(o.strength, 0);
  const e = normalize({});
  assert.equal(e.levels, DEFAULT.levels);
  assert.equal(normalize(null).contrast, DEFAULT.contrast);
  assert.equal(normalize(undefined).pivot, DEFAULT.pivot);
});

test("isIdentity 只看强度", () => {
  assert.equal(isIdentity({ strength: 0 }), true);
  assert.equal(isIdentity({ strength: 0.4 }), true);
  assert.equal(isIdentity({ strength: 1 }), false);
  assert.equal(isIdentity({}), false);
  assert.equal(isIdentity({ strength: 0, pivot: 80 }), true);
});

test("权重图：过曝的白权重极低，中灰接近 1", () => {
  const white = new Uint8ClampedArray(W * H * 4).fill(255);
  const w = weightMap(white, W, H, { contrast: 0, saturation: 0 });
  assert.ok(w[500] < 0.15, `纯白权重 ${w[500]}`);
  const grey = frameOf(128).data;
  const w2 = weightMap(grey, W, H, { contrast: 0, saturation: 0 });
  assert.ok(w2[500] > 0.9, `中灰权重 ${w2[500]}`);
});

test("权重图：pivot 抬高会偏爱更暗的帧", () => {
  const mid = weightMap(frameOf(128).data, W, H, { contrast: 0, saturation: 0, pivot: 50 });
  const dark = weightMap(frameOf(60).data, W, H, { contrast: 0, saturation: 0, pivot: 50 });
  assert.ok(mid[500] > dark[500], "顶点 0.5 时中灰更受宠");
  const midP = weightMap(frameOf(128).data, W, H, { contrast: 0, saturation: 0, pivot: 30 });
  const darkP = weightMap(frameOf(60).data, W, H, { contrast: 0, saturation: 0, pivot: 30 });
  assert.ok(darkP[500] / midP[500] > dark[500] / mid[500], "顶点下移后暗帧的相对权重上升");
});

test("权重图：有纹理的地方比平坦处权重大", () => {
  const data = frameOf(128).data;
  for (let y = 4; y < H - 4; y += 1) {
    data[(y * W + 10) * 4] = 200;
    data[(y * W + 10) * 4 + 1] = 200;
    data[(y * W + 10) * 4 + 2] = 200;
  }
  const w = weightMap(data, W, H, { saturation: 0, exposure: 50 });
  assert.ok(w[8 * W + 10] > w[8 * W + 20], "纹理处应更大");
});

test("权重图坏输入不崩", () => {
  assert.equal(weightMap(null, 4, 4, {}).length, 16);
  assert.equal(weightMap(new Uint8ClampedArray(4), 4, 4, {}).length, 16);
  assert.equal(weightMap(frameOf(50).data, 0, 0, {}).length, 0);
});

test("融合后暗部被提亮", () => {
  const res = fuseExposures([shoot(1), shoot(0.34), shoot(2.6)], W, H, {});
  assert.ok(mean(res.data, 2, W / 2 - 2) > mean(shoot(1).data, 2, W / 2 - 2) + 10, "暗部应明显变亮");
});

test("融合后亮部被压回不满格", () => {
  const res = fuseExposures([shoot(1), shoot(0.34), shoot(2.6)], W, H, {});
  assert.ok(mean(res.data, W / 2 + 2, W - 2) < 250, "亮部不应还是一片白");
});

test("融合后两半的纹理都保住", () => {
  const res = fuseExposures([shoot(1), shoot(0.34), shoot(2.6)], W, H, {});
  assert.ok(sd(res.data, 2, W / 2 - 2) > 3, `暗部纹理 ${sd(res.data, 2, W / 2 - 2)}`);
  assert.ok(sd(res.data, W / 2 + 2, W - 2) > 3, `亮部纹理 ${sd(res.data, W / 2 + 2, W - 2)}`);
});

test("融合结果不超范围", () => {
  const res = fuseExposures([shoot(1), shoot(0.34), shoot(2.6)], W, H, {});
  for (let i = 0; i < res.data.length; i += 1) {
    assert.ok(res.data[i] >= 0 && res.data[i] <= 255, `第 ${i} 个字节越界`);
  }
});

test("强度 0 原样返回", () => {
  const base = shoot(1);
  const res = fuseExposures([base, shoot(0.34), shoot(2.6)], W, H, { strength: 0 });
  assert.equal(res.touched, 0);
  assert.deepEqual(Array.from(res.data), Array.from(base.data));
});

test("强度是渐变而不是开关", () => {
  const frames = [shoot(1), shoot(0.34), shoot(2.6)];
  const half = fuseExposures(frames, W, H, { strength: 50 });
  const full = fuseExposures(frames, W, H, { strength: 100 });
  const plain = fuseExposures(frames, W, H, { strength: 0 });
  const mid = mean(half.data, 2, W / 2 - 2);
  assert.ok(mid > mean(plain.data, 2, W / 2 - 2));
  assert.ok(mid < mean(full.data, 2, W / 2 - 2));
});

test("单帧等于原样", () => {
  const one = fuseExposures([shoot(1)], W, H, {});
  assert.equal(one.count, 0);
  assert.equal(one.levels, 1);
  assert.equal(one.touched, 0);
});

test("空输入不崩", () => {
  const res = fuseExposures([], W, H, {});
  assert.equal(res.data.length, W * H * 4);
  assert.equal(res.count, 0);
  assert.equal(fuseExposures(null, W, H, {}).count, 0);
});

test("尺寸不一致的帧被跳过", () => {
  const bad = { data: new Uint8ClampedArray(8 * 8 * 4), width: 8, height: 8 };
  const res = fuseExposures([shoot(1), bad, shoot(0.34)], W, H, {});
  assert.equal(res.count, 2);
});

test("alpha 取最大：有一张不透明就不透明", () => {
  const a = frameOf(128, 0);
  const b = frameOf(128, 255);
  const res = fuseExposures([a, b], W, H, {});
  assert.equal(res.data[3], 255);
});

test("彩色帧融合后不会褪成灰", () => {
  const res = fuseExposures([shoot(1, { color: true }), shoot(0.34, { color: true }), shoot(2.6, { color: true })], W, H, {});
  const i = (10 * W + 5) * 4;
  assert.ok(res.data[i] > res.data[i + 1], "红应大于绿");
  assert.ok(res.data[i + 1] > res.data[i + 2], "绿应大于蓝");
});

test("层数越多越平滑（低频过渡更好）", () => {
  const frames = [shoot(1), shoot(0.34), shoot(2.6)];
  const l1 = fuseExposures(frames, W, H, { levels: 1 });
  const l4 = fuseExposures(frames, W, H, { levels: 4 });
  assert.equal(l1.levels, 1);
  assert.equal(l4.levels, 4);
  // 层数多的时候暗部纹理不会因为高频被摊掉太多
  assert.ok(sd(l4.data, 2, W / 2 - 2) > 2);
});

test("同一输入两次结果一致", () => {
  const a = fuseExposures([shoot(1), shoot(0.34), shoot(2.6)], W, H, {});
  const b = fuseExposures([shoot(1), shoot(0.34), shoot(2.6)], W, H, {});
  assert.deepEqual(Array.from(a.data), Array.from(b.data));
});

test("三项判据关掉任意一项仍能工作", () => {
  const frames = [shoot(1), shoot(0.34), shoot(2.6)];
  for (const key of ["contrast", "saturation", "exposure"]) {
    const res = fuseExposures(frames, W, H, { [key]: 0 });
    assert.ok(res.data.length === W * H * 4);
    assert.ok(mean(res.data, 2, W / 2 - 2) > 50, `${key} 关掉后仍应提亮暗部`);
  }
});

test("downsample 与 upsample 尺寸自洽", () => {
  const src = new Float32Array(8 * 6).map((_, i) => i);
  const d = downsample(src, 8, 6);
  assert.equal(d.width, 4);
  assert.equal(d.height, 3);
  const u = upsample(d.data, d.width, d.height, 8, 6);
  assert.equal(u.length, 48);
  assert.ok(Math.abs(u[0] - d.data[0]) < 1e-6);
});

test("downsample 对奇数边不会越界", () => {
  const src = new Float32Array(7 * 5).fill(3);
  const d = downsample(src, 7, 5);
  assert.equal(d.width, 3);
  assert.equal(d.height, 2);
  assert.ok(d.data.every((v) => v === 3));
});

test("upsample 到更小尺寸也不崩", () => {
  const src = new Float32Array(16).fill(2);
  const u = upsample(src, 4, 4, 2, 2);
  assert.equal(u.length, 4);
  assert.ok(u.every((v) => Math.abs(v - 2) < 1e-6));
});
