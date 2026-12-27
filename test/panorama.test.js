// 全景拼接的判据。夹具按**真实成像模型**造：
// 先定义一个「按角度说话」的场景 scene(λ, μ)，再模拟相机转动去拍它 ——
// 这样柱面展开之后两帧之间的差异**恰好**是水平平移，位移有精确的真值可比。
//
// 直接用「从宽图上抠两个窗口」当夹具是错的：那是相机横着挪（平移），
// 两帧之间夹着透视变化，柱面展开之后不是纯平移。这个区别记在 docs/06。

import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  MIN_FOV,
  MAX_FOV,
  MIN_SCORE,
  normalize,
  describe,
  focalOf,
  cylinderWidth,
  projectFrame,
  lumaPlane,
  columnProfile,
  rowProfile,
  structureScore,
  profileShift,
  estimateShift,
  plan,
  blendInto,
  overlapGain,
  stitchFrames,
} from "../src/core/panorama.js";

const W = 240;
const H = 160;
const FOV = 60;

/**
 * 场景：按角度定义的**非周期、像素尺度上连续**的纹理。取值 0–255。
 *
 * 两条讲究：
 * 1. 不用正弦 —— 正弦是周期的，位移差一个周期也对得上，剖面相关会在好几个
 *    位置同时给出高分。那是夹具的歧义，不是算法的毛病。
 * 2. 不能白到像素级 —— 每弧度 40 个采样（约 5 个像素一个），否则相邻列之间
 *    互不相干，真值只要带小数就整段对不上。真照片的列剖面本来就是连续的。
 */
function lcgTable(n, seed) {
  const out = new Float32Array(n);
  let s = seed >>> 0;
  for (let i = 0; i < n; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    out[i] = (s >>> 8) / 16777216;
  }
  return out;
}

const LAM_TABLE = lcgTable(4096, 20261211);
const MU_TABLE = lcgTable(4096, 19260817);
const SAMPLE_PER_RAD = 40;

function pick(table, t) {
  const x = Math.max(0, Math.min(table.length - 2, t));
  const i = Math.floor(x);
  const f = x - i;
  return table[i] * (1 - f) + table[i + 1] * f;
}

function sceneAt(lam, mu) {
  const a = pick(LAM_TABLE, 2048 + lam * SAMPLE_PER_RAD);
  const b = pick(MU_TABLE, 2048 + mu * SAMPLE_PER_RAD);
  return 40 + 150 * a + 65 * (b - 0.5);
}

/**
 * 拍一帧：相机朝 turn（弧度，正数表示往左转）抬 pitch 拍一张 w×h 的针孔图。
 * 像素 (x,y) 的方向：λ = atan((x+0.5−cx)/f)，μ = atan((y+0.5−cy)·cosλ / f)。
 */
function shoot(w, h, f, turn = 0, pitch = 0, gain = 1) {
  const data = new Uint8ClampedArray(w * h * 4);
  const cx = w / 2;
  const cy = h / 2;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const lamCam = Math.atan((x + 0.5 - cx) / f);
      const muCam = Math.atan(((y + 0.5 - cy) * Math.cos(lamCam)) / f);
      const v = sceneAt(lamCam + turn, muCam + pitch) * gain;
      const i = (y * w + x) * 4;
      data[i] = v;
      data[i + 1] = v * 0.93;
      data[i + 2] = v * 0.82;
      data[i + 3] = 255;
    }
  }
  return { data, width: w, height: h };
}

/**
 * 拍一串：第 i 帧朝左转，使它在柱面上比上一帧往右挪 stepPx 像素。
 * 真值直接用像素说，省得每次再乘一次 f。
 */
function shootSeries(count, stepPx, opts = {}) {
  const w = opts.w ?? W;
  const h = opts.h ?? H;
  const f = focalOf(w, opts.fov ?? FOV);
  const out = [];
  for (let i = 0; i < count; i++) {
    out.push(shoot(w, h, f, (i * stepPx) / f, ((opts.pitch ?? 0) * i)));
  }
  return { frames: out, f, stepPx };
}

test("默认参数：视角 60°、羽化 24、开曝光对齐", () => {
  const o = normalize({ ...DEFAULT });
  assert.equal(o.fov, 60);
  assert.equal(o.blend, 24);
  assert.equal(o.exposure, true);
});

test("视角被夹在 15–150 之间；留空回默认", () => {
  assert.equal(normalize({ fov: 1 }).fov, MIN_FOV);
  assert.equal(normalize({ fov: 999 }).fov, MAX_FOV);
  assert.equal(normalize({}).fov, DEFAULT.fov);
  assert.equal(normalize({ fov: "abc" }).fov, DEFAULT.fov);
  assert.equal(normalize({ blend: -5 }).blend, 0);
  assert.equal(normalize({ blend: 999 }).blend, 160);
});

test("describe 跟着参数走", () => {
  assert.match(describe({ fov: 60, blend: 24, exposure: true }), /视角 60°/);
  assert.match(describe({ fov: 60, blend: 24, exposure: true }), /羽化 24 px/);
  assert.ok(!/对齐曝光/.test(describe({ fov: 60, blend: 24, exposure: false })));
});

test("焦距与弧长：60° 时 f = (w/2)/tan(30°)，弧长永远比原宽窄", () => {
  const f = focalOf(600, 60);
  assert.ok(Math.abs(f - 300 / Math.tan(Math.PI / 6)) < 1e-9);
  const cw = cylinderWidth(600, 60);
  assert.equal(cw, Math.round(f * (Math.PI / 3)));
  assert.ok(cw < 600, `柱面该比原图窄，实际 ${cw}`);
  assert.ok(cw > 600 * 0.85, `60° 时该还有九成宽，实际 ${cw}`);
  assert.ok(cylinderWidth(600, 150) < cylinderWidth(600, 60), "越广角越窄");
});

test("柱面展开：绕竖轴转拍的一帧，每一列都对应一个角度", () => {
  const f = focalOf(W, FOV);
  const frame = shoot(W, H, f);
  const p = projectFrame(frame.data, W, H, FOV);
  const plane = lumaPlane(p.data, p.width, p.height);
  const cols = columnProfile(plane, p.width, p.height);
  // 每一列的平均就是那一列的值（场景只随 μ 轻微变化，逐列平均后仍是列值的函数）
  let worst = 0;
  for (let x = 0; x < p.width; x++) {
    let s = 0;
    for (let y = 0; y < p.height; y++) s += plane[y * p.width + x];
    worst = Math.max(worst, Math.abs(s / p.height - cols[x]));
  }
  assert.ok(worst < 0.5, `列剖面自相矛盾 ${worst}`);
  // 上下两端不该是黑的：钳边之后没有黑角
  const corner = p.data[(0 * p.width + 0) * 4];
  assert.ok(corner > 0, "左上角不该是黑的");
  assert.ok(p.data[(p.height - 1) * p.width * 4] > 0, "左下角不该是黑的");
});

test("柱面展开：两帧之间的差异恰好是水平平移（整数像素真值）", () => {
  const { frames, stepPx } = shootSeries(2, 12);
  const a = projectFrame(frames[0].data, W, H, FOV);
  const b = projectFrame(frames[1].data, W, H, FOV);
  const pa = columnProfile(lumaPlane(a.data, a.width, a.height), a.width, a.height);
  const pb = columnProfile(lumaPlane(b.data, b.width, b.height), b.width, b.height);
  let worst = 0;
  let n = 0;
  for (let i = 0; i + stepPx < pa.length; i++) {
    worst = Math.max(worst, Math.abs(pa[i + stepPx] - pb[i]));
    n++;
  }
  assert.ok(n > pa.length * 0.5, `重叠只有 ${n} 列`);
  // 5 上下是两次双线性重采样的相位差，不是错位：真错位会是几十。
  assert.ok(worst < 8, `按真值位移对不上，最大差 ${worst.toFixed(2)}`);
});

test("结构判据：单调渐变的剖面「没有东西可比」", () => {
  const ramp = new Float32Array(200);
  for (let i = 0; i < 200; i++) ramp[i] = 30 + i * 0.8;
  assert.ok(structureScore(ramp) < 0.02, `直线剖面该被判成没结构，实际 ${structureScore(ramp)}`);
  const flat = new Float32Array(200).fill(128);
  assert.equal(structureScore(flat), 0);
  const wavy = new Float32Array(200);
  for (let i = 0; i < 200; i++) wavy[i] = 128 + 60 * Math.sin(i / 7);
  assert.ok(structureScore(wavy) > 0.9, `起伏剖面该接近 1，实际 ${structureScore(wavy)}`);
});

test("一维相关：符号约定是 b[i] ≈ a[i + shift]", () => {
  const a = new Float32Array(96);
  for (let i = 0; i < 96; i++) a[i] = 50 + 40 * Math.sin(i / 3.1) + 10 * Math.cos(i / 1.7);
  // b[i] = a[i + s]：b 的内容取自 a 右边 s 个像素处，该摆在 a 右边
  const shifted = (s) => {
    const b = new Float32Array(96);
    for (let i = 0; i < 96; i++) b[i] = a[i + s] ?? a[a.length - 1];
    return profileShift(a, b, 0.2).shift;
  };
  assert.equal(shifted(0), 0);
  assert.equal(shifted(5), 5);
  assert.equal(shifted(-5), -5);
  assert.equal(shifted(23), 23);
  assert.equal(shifted(-17), -17);
});

test("一维相关：重叠比例要报出来，同源两段该接近 1", () => {
  const a = new Float32Array(120);
  for (let i = 0; i < 120; i++) a[i] = Math.sin(i / 5) * 100 + 30 * Math.cos(i / 2.3);
  const b = new Float32Array(120);
  for (let i = 0; i < 120; i++) b[i] = a[i + 30] ?? 0;
  const r = profileShift(a, b, 0.15);
  assert.equal(r.shift, 30);
  assert.ok(Math.abs(r.overlap - 0.75) <= 0.02, `重叠 ${r.overlap}`);
  assert.ok(r.score > 0.99, `同源该近似 1，实际 ${r.score}`);
  assert.ok(r.pnr > 0.3, `峰独占该明显，实际 ${r.pnr.toFixed(3)}`);
});

test("两张对不上：相关系数上不去，不硬拼", () => {
  const f = focalOf(W, FOV);
  const a = shoot(W, H, f, 0);
  // 换成完全不同的场景（另一套种子、另一套频率），位移再小也对不上
  const other = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const v = 128 + 70 * Math.sin(x / 2.3 + y / 1.1) * Math.cos(y / 4.7) + 40 * Math.cos(x / 0.7);
      other[i] = v;
      other[i + 1] = 255 - v;
      other[i + 2] = v * 0.5;
      other[i + 3] = 255;
    }
  }
  const cw = cylinderWidth(W, FOV);
  const pa = lumaPlane(projectFrame(a.data, W, H, FOV).data, cw, H);
  const pb = lumaPlane(projectFrame(other, W, H, FOV).data, cw, H);
  const s = estimateShift(pa, pb, cw, H);
  assert.ok(s.score < MIN_SCORE, `不该过门槛，score=${s.score.toFixed(3)} pnr=${s.pnr.toFixed(3)}`);
  const r = stitchFrames([a, { data: other, width: W, height: H }], { fov: FOV });
  assert.ok(r && r.failed, "该明确报接不上");
});

test("端到端：两帧错开 12.5 像素，位移误差 ≤ 1 像素", () => {
  const { frames, stepPx } = shootSeries(2, 12.5);
  const r = stitchFrames(frames, { fov: FOV, blend: 24, exposure: false });
  assert.ok(r && !r.failed, "该接得起来");
  assert.ok(Math.abs(r.shifts[0].dx - stepPx) <= 1, `位移估成 ${r.shifts[0].dx.toFixed(2)}，真值 ${stepPx}`);
  assert.ok(r.shifts[0].score > 0.95, `相关系数 ${r.shifts[0].score.toFixed(3)}`);
  assert.ok(r.width > r.frameWidth, "输出该比单帧宽");
  assert.ok(Math.abs(r.width - (r.frameWidth + Math.round(stepPx))) <= 2, `输出宽度 ${r.width}`);
});

test("接出来的图：重叠区外原样、重叠区两边一致、接缝右边落点精确", () => {
  const { frames, stepPx } = shootSeries(2, 20);
  const r = stitchFrames(frames, { fov: FOV, blend: 32, exposure: false });
  assert.ok(r && !r.failed);
  const p0 = projectFrame(frames[0].data, W, H, FOV);
  const p1 = projectFrame(frames[1].data, W, H, FOV);
  const ox = r.offsets[1].x;
  const oy = r.offsets[0].y;
  const mid = Math.floor(r.height / 2) + oy;
  const at = (r2, x) => r2.data[(mid * r2.width + x) * 4];

  // 1. 第二帧落点左边（重叠区之外）：逐像素等于第一帧自己的柱面展开
  let bad = 0;
  for (let y = 0; y + oy < r.height; y += 7) {
    for (let x = 0; x < ox - 4; x++) {
      if (Math.abs(r.data[((y + oy) * r.width + x) * 4] - p0.data[(y * p0.width + x) * 4]) > 1) bad++;
    }
  }
  assert.equal(bad, 0, bad + " 个像素的第一帧被后来的帧改动了");

  // 2. 只有第二帧覆盖的那一段：必须精确等于第二帧自己的柱面展开（落点没错位）
  let worstRight = 0;
  for (let x = ox + 40; x < r.width; x++) {
    worstRight = Math.max(worstRight, Math.abs(at(r, x) - p1.data[(Math.floor(p1.height / 2) * p1.width + (x - ox)) * 4]));
  }
  assert.ok(worstRight <= 1, "接缝右边跟第二帧差 " + worstRight);

  // 3. 重叠区里：两帧说的是同一件事，所以羽化后的值该同时贴近两边
  let worstA = 0;
  let worstB = 0;
  for (let x = ox; x < ox + 40; x++) {
    const v = at(r, x);
    worstA = Math.max(worstA, Math.abs(v - p0.data[(Math.floor(p0.height / 2) * p0.width + x) * 4]));
    worstB = Math.max(worstB, Math.abs(v - p1.data[(Math.floor(p1.height / 2) * p1.width + (x - ox)) * 4]));
  }
  assert.ok(worstA < 10 && worstB < 10, "重叠区混出来两边都不像：对第一帧差 " + worstA + "，对第二帧差 " + worstB);
});

test("羽化：羽化 64 的接缝不会比硬拼更跳", () => {
  const { frames } = shootSeries(2, 16);
  const soft = stitchFrames(frames, { fov: FOV, blend: 64, exposure: false });
  const hard = stitchFrames(frames, { fov: FOV, blend: 1, exposure: false });
  const jump = (r) => {
    const mid = Math.floor(r.height / 2);
    let worst = 0;
    for (let x = 1; x < r.width; x++) {
      worst = Math.max(worst, Math.abs(r.data[(mid * r.width + x) * 4] - r.data[(mid * r.width + x - 1) * 4]));
    }
    return worst;
  };
  assert.ok(jump(soft) <= jump(hard) + 2, `羽化后 ${jump(soft)} 不该比硬拼 ${jump(hard)} 大`);
});

test("曝光对齐：压暗 12% 的第二帧会被抬回来", () => {
  const { frames } = shootSeries(2, 24);
  const dark = { data: new Uint8ClampedArray(frames[1].data), width: W, height: H };
  for (let i = 0; i < dark.data.length; i += 4) {
    dark.data[i] *= 0.88;
    dark.data[i + 1] *= 0.88;
    dark.data[i + 2] *= 0.88;
  }
  const on = stitchFrames([frames[0], dark], { fov: FOV, blend: 40, exposure: true });
  const off = stitchFrames([frames[0], dark], { fov: FOV, blend: 40, exposure: false });
  assert.ok(on && !on.failed && off && !off.failed);
  const mid = Math.floor(on.height / 2);
  // 重叠区靠右处挑一列：对齐后该比不对齐更接近第一帧的说法
  const col = Math.round(24) + Math.round(on.frameWidth * 0.6);
  const ref = (() => {
    const p = projectFrame(frames[0].data, W, H, FOV);
    return p.data[(Math.floor(p.height / 2) * p.width + col) * 4];
  })();
  const withGain = on.data[(mid * on.width + col) * 4];
  const without = off.data[(mid * off.width + col) * 4];
  assert.ok(Math.abs(withGain - ref) < Math.abs(without - ref) - 1, `对齐后 ${withGain}，不对齐 ${without}，参考 ${ref}`);
});

test("三帧：累计位移逐段相加，第三帧落在第二帧右边", () => {
  const { frames, stepPx } = shootSeries(3, 15);
  const r = stitchFrames(frames, { fov: FOV, blend: 20, exposure: false });
  assert.ok(r && !r.failed);
  assert.equal(r.shifts.length, 2);
  const total = r.shifts[0].dx + r.shifts[1].dx;
  assert.ok(Math.abs(total - stepPx * 2) <= 2, `累计位移 ${total.toFixed(1)}，真值 ${stepPx * 2}`);
  assert.ok(r.offsets[2].x > r.offsets[1].x, "第三帧该在第二帧右边");
  assert.ok(r.width > Math.round(stepPx * 2), `输出宽 ${r.width} 该大于总位移 ${Math.round(stepPx * 2)}`);
});

test("竖直漂移：抬头拍的第二帧能被测出来", () => {
  const { frames } = shootSeries(2, 20, { pitch: 0.05 });
  const r = stitchFrames(frames, { fov: FOV, blend: 16, exposure: false });
  assert.ok(r && !r.failed);
  const s = r.shifts[0];
  assert.equal(s.dyReliable, true, "竖直方向有纹理，该估得出来");
  // 抬头 0.05 rad、f≈208 → 内容往下挪 f·tan(0.05) ≈ 10 像素
  assert.ok(s.dy > 5, `纵向位移估成 ${s.dy}，该是十个像素上下`);
  assert.ok(r.height > r.frameHeight, "纵向错开之后输出该变高");
});

test("竖直方向没有结构时：dy 报 0，并且标明不可靠", () => {
  // 场景只有横向纹理（竖直方向完全平坦）
  const f = focalOf(W, FOV);
  const flat = (turn) => {
    const d = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const lam = Math.atan((x + 0.5 - W / 2) / f) + turn;
        const v = sceneAt(lam, 0);
        const i = (y * W + x) * 4;
        d[i] = v;
        d[i + 1] = v;
        d[i + 2] = v;
        d[i + 3] = 255;
      }
    }
    return { data: d, width: W, height: H };
  };
  const r = stitchFrames([flat(0), flat(0.06)], { fov: FOV, blend: 16, exposure: false });
  assert.ok(r && !r.failed);
  assert.equal(r.shifts[0].dy, 0);
  assert.equal(r.shifts[0].dyReliable, false, "竖直平坦时不能假装估出来了");
});

test("横向单调的场景：估不出位移，明确报接不上而不是瞎拼", () => {
  const f = focalOf(W, FOV);
  const ramp = (turn) => {
    const d = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const lam = Math.atan((x + 0.5 - W / 2) / f) + turn;
        const v = 128 + lam * 150; // 纯线性（不削顶）：任何位移都一样相关
        const i = (y * W + x) * 4;
        d[i] = v;
        d[i + 1] = v;
        d[i + 2] = v;
        d[i + 3] = 255;
      }
    }
    return { data: d, width: W, height: H };
  };
  const r = stitchFrames([ramp(0), ramp(0.08)], { fov: FOV, blend: 16, exposure: false });
  assert.ok(r && r.failed, "纯线性渐变该被判成估不出来");
  assert.ok(r.structure < 0.02, `结构量 ${r.structure}`);
});

test("参数不够：0 张、1 张、空对象都说接不了", () => {
  assert.equal(stitchFrames([], {}), null);
  assert.equal(stitchFrames([{ data: new Uint8ClampedArray(4), width: 1, height: 1 }], {}), null);
  assert.equal(stitchFrames(null, {}), null);
  assert.equal(stitchFrames(undefined, undefined), null);
});

test("plan：位移全零时输出就是单帧大小", () => {
  const p = plan(100, 50, [{ dx: 0, dy: 0 }, { dx: 0, dy: 0 }]);
  assert.deepEqual([p.width, p.height], [100, 50]);
  assert.deepEqual(p.offsets[1], { x: 0, y: 0 });
});

test("plan：往左接（负位移）时整体平移到 0 起", () => {
  const p = plan(100, 50, [{ dx: -30, dy: 0 }]);
  assert.equal(p.width, 130);
  assert.deepEqual(p.offsets[0], { x: 30, y: 0 });
  assert.deepEqual(p.offsets[1], { x: 0, y: 0 });
});

test("blendInto：第一帧原样写入，第二帧在羽化区里按列混", () => {
  const acc = new Uint8ClampedArray(4 * 2 * 4);
  const filled = new Uint8Array(4 * 2);
  const f1 = new Uint8ClampedArray(4 * 2 * 4).fill(100);
  blendInto(acc, 4, 2, filled, f1, 4, 2, 0, 0, 2, 1, "left");
  assert.equal(acc[0], 100);
  assert.equal(filled[0], 1);
  const f2 = new Uint8ClampedArray(4 * 2 * 4).fill(200);
  blendInto(acc, 4, 2, filled, f2, 4, 2, 0, 0, 2, 1, "left");
  assert.equal(acc[0], 100, "第 0 列 t=0，原样保留");
  assert.equal(acc[4], 150, "第 1 列 t=0.5，一半一半");
  assert.equal(acc[8], 200, "第 2 列 t=1，整列换掉");
  assert.equal(acc[12], 200, "第 3 列也在羽化区外");
});

test("blendInto：side=right 时从右边淡入", () => {
  const acc = new Uint8ClampedArray(4 * 2 * 4);
  const filled = new Uint8Array(4 * 2);
  blendInto(acc, 4, 2, filled, new Uint8ClampedArray(4 * 2 * 4).fill(100), 4, 2, 0, 0, 2, 1, "right");
  blendInto(acc, 4, 2, filled, new Uint8ClampedArray(4 * 2 * 4).fill(200), 4, 2, 0, 0, 2, 1, "right");
  assert.equal(acc[12], 100, "最右一列 t=0");
  assert.equal(acc[8], 150, "倒数第二列 t=0.5");
  assert.equal(acc[0], 200, "最左一列 t=1");
});

test("blendInto：增益会乘到新帧上", () => {
  const acc = new Uint8ClampedArray(2 * 1 * 4);
  const filled = new Uint8Array(2);
  blendInto(acc, 2, 1, filled, new Uint8ClampedArray(2 * 1 * 4).fill(100), 2, 1, 0, 0, 0, 1.5, "left");
  assert.equal(acc[0], 150);
});

test("overlapGain：没有重叠区就不动增益", () => {
  const acc = new Uint8ClampedArray(4 * 2 * 4).fill(100);
  const filled = new Uint8Array(4 * 2);
  const f = new Uint8ClampedArray(4 * 2 * 4).fill(50);
  assert.equal(overlapGain(acc, 4, 2, filled, f, 4, 2, 0, 0), 1);
});

test("overlapGain：重叠区里已有的亮度是新的两倍，增益就该是 2", () => {
  const acc = new Uint8ClampedArray(8 * 8 * 4).fill(200);
  const filled = new Uint8Array(8 * 8).fill(1);
  const f = new Uint8ClampedArray(8 * 8 * 4).fill(100);
  const g = overlapGain(acc, 8, 8, filled, f, 8, 8, 0, 0);
  assert.ok(Math.abs(g - 2) < 0.02, `增益 ${g}`);
});

test("性能：三张 800×600 接一遍不超过 1.2 秒", () => {
  const w = 800;
  const h = 600;
  const f = focalOf(w, FOV);
  const frames = [0, 1, 2].map((i) => shoot(w, h, f, (i * 120) / f));
  const t0 = performance.now();
  const r = stitchFrames(frames, { fov: FOV, blend: 24, exposure: true });
  const ms = performance.now() - t0;
  assert.ok(r && !r.failed);
  assert.ok(ms < 1200, `三张 800×600 跑了 ${ms.toFixed(1)} ms`);
});
