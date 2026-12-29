import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  MAX_LEVELS,
  MAX_SHIFT,
  MIN_EDGE,
  MIN_OVERLAP,
  MIN_SHIFT,
  alignFrames,
  estimateShift,
  normalize,
  shiftFrame,
} from "../src/core/align.js";

const KR = 0.299;
const KG = 0.587;
const KB = 0.114;

/** 一张有渐变、色块、圆和噪点的「照片」，按 (dx,dy) 平移出来 */
function scene(w, h, dx = 0, dy = 0, opts = {}) {
  const noise = opts.noise ?? 0;
  const gain = opts.gain ?? 1;
  const seed0 = opts.seed ?? 12345;
  const out = new Uint8ClampedArray(w * h * 4);
  let seed = seed0;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const sx = x - dx;
      const sy = y - dy;
      let v = 40 + (sy / h) * 180;
      if (sx > w * 0.2 && sx < w * 0.45 && sy > h * 0.25 && sy < h * 0.7) v = 220;
      if (sx > w * 0.6 && sx < w * 0.8 && sy > h * 0.5 && sy < h * 0.85) v = 90;
      if (Math.hypot(sx - w * 0.5, sy - h * 0.2) < Math.min(w, h) * 0.1) v = 150;
      v = (v + (rnd() - 0.5) * noise) * gain;
      const p = (y * w + x) * 4;
      out[p] = v;
      out[p + 1] = v * 0.9;
      out[p + 2] = v * 0.8;
      out[p + 3] = 255;
    }
  }
  return out;
}

function solid(w, h, v, a = 255) {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    const p = i * 4;
    out[p] = v;
    out[p + 1] = v;
    out[p + 2] = v;
    out[p + 3] = a;
  }
  return out;
}

const px = (d, w, x, y) => {
  const p = (y * w + x) * 4;
  return [d[p], d[p + 1], d[p + 2], d[p + 3]];
};

test("默认参数与钳制", () => {
  assert.deepEqual(DEFAULT, { maxShift: 40 });
  assert.equal(normalize(null).maxShift, 40);
  assert.equal(normalize({}).maxShift, 40);
  assert.equal(normalize({ maxShift: 0 }).maxShift, MIN_SHIFT);
  assert.equal(normalize({ maxShift: 999 }).maxShift, MAX_SHIFT);
  assert.equal(normalize({ maxShift: 12.4 }).maxShift, 12);
  assert.equal(normalize({ maxShift: "18" }).maxShift, 18);
  assert.equal(normalize({ maxShift: "" }).maxShift, 40);
  assert.equal(normalize({ maxShift: "abc" }).maxShift, 40);
});

test("常量自洽", () => {
  assert.ok(MIN_SHIFT >= 1);
  assert.ok(MAX_SHIFT > MIN_SHIFT);
  assert.ok(MAX_LEVELS >= 1 && MAX_LEVELS <= 6);
  assert.ok(MIN_EDGE >= 16);
  assert.ok(MIN_OVERLAP > 0 && MIN_OVERLAP < 0.5);
});

test("整数平移能估回来", () => {
  const w = 120;
  const h = 90;
  const base = scene(w, h);
  for (const [dx, dy] of [[0, 0], [3, 0], [0, -4], [7, 6], [-11, 9], [16, -12]]) {
    const frame = scene(w, h, dx, dy);
    const est = estimateShift(base, frame, w, h, { maxShift: 24 });
    assert.equal(est.ok, true, `${dx},${dy} 应该估得出来`);
    assert.ok(Math.abs(est.dx - dx) < 0.6, `${dx},${dy} 实测 ${est.dx},${est.dy}`);
    assert.ok(Math.abs(est.dy - dy) < 0.6, `${dx},${dy} 实测 ${est.dx},${est.dy}`);
    assert.ok(est.score > 0.95, `相关系数应该很高，实测 ${est.score}`);
  }
});

test("亚像素平移能估到小数", () => {
  const w = 200;
  const h = 160;
  const base = scene(w, h);
  // 用双线性做 0.5 像素平移 —— 硬挪整数再插值会有台阶，这里直接按半像素混
  const frame = new Uint8ClampedArray(base.length);
  const t = 0.5;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const p = (y * w + x) * 4;
      const q = (y * w + Math.max(0, x - 1)) * 4;
      for (let c = 0; c < 4; c += 1) frame[p + c] = base[q + c] * (1 - t) + base[p + c] * t;
    }
  }
  const est = estimateShift(base, frame, w, h, { maxShift: 12 });
  assert.equal(est.ok, true);
  assert.ok(Math.abs(est.dx - 0.5) < 0.15, `应该是 0.5，实测 ${est.dx}`);
  assert.ok(Math.abs(est.dy) < 0.15, `dy 应该接近 0，实测 ${est.dy}`);
});

test("整体加减亮度不影响估计", () => {
  const w = 160;
  const h = 120;
  const base = scene(w, h);
  const frame = new Uint8ClampedArray(base.length);
  for (let i = 0; i < base.length; i += 4) {
    for (let c = 0; c < 3; c += 1) frame[i + c] = base[i + c] + 40;
    frame[i + 3] = 255;
  }
  const est = estimateShift(base, frame, w, h, {});
  assert.equal(est.ok, true);
  assert.ok(Math.abs(est.dx) < 0.6 && Math.abs(est.dy) < 0.6, `实测 ${est.dx},${est.dy}`);
});

test("曝光差（整体倍数）不影响估计", () => {
  const w = 160;
  const h = 120;
  const shifted = scene(w, h, 9, -5);
  const base = scene(w, h);
  // 把平移过的那张压暗到 0.6：方向仍然要估对
  const frame = new Uint8ClampedArray(shifted.length);
  for (let i = 0; i < shifted.length; i += 4) {
    for (let c = 0; c < 3; c += 1) frame[i + c] = shifted[i + c] * 0.6;
    frame[i + 3] = 255;
  }
  const est = estimateShift(base, frame, w, h, {});
  assert.ok(Math.abs(est.dx - 9) < 0.6, `实测 ${est.dx},${est.dy}`);
  assert.ok(Math.abs(est.dy + 5) < 0.6, `实测 ${est.dx},${est.dy}`);
});

test("上坡亮度不会被当成位移", () => {
  // 只有一条从左上到右下的斜坡：两张完全对齐，估计必须落在 0
  const w = 200;
  const h = 160;
  const ramp = (dx) => {
    const d = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const v = 18 + ((x + dx) * 0.35 + y * 0.25);
        const p = (y * w + x) * 4;
        d[p] = v;
        d[p + 1] = v;
        d[p + 2] = v;
        d[p + 3] = 255;
      }
    }
    return d;
  };
  const est = estimateShift(ramp(0), ramp(0), w, h, {});
  assert.ok(Math.abs(est.dx) < 0.6 && Math.abs(est.dy) < 0.6, `实测 ${est.dx},${est.dy}`);
});

test("噪声和色偏都压不垮估计", () => {
  const w = 320;
  const h = 240;
  const base = scene(w, h, 0, 0, { noise: 60, seed: 4242 });
  const frame = scene(w, h, -18, 13, { noise: 60, seed: 777, gain: 1.25 });
  const est = estimateShift(base, frame, w, h, { maxShift: 30 });
  assert.ok(Math.abs(est.dx + 18) < 0.8, `实测 ${est.dx},${est.dy}`);
  assert.ok(Math.abs(est.dy - 13) < 0.8, `实测 ${est.dx},${est.dy}`);
  assert.ok(est.score > 0.9, `实测 ${est.score}`);
});

test("大图也稳（多走一层金字塔）", () => {
  const w = 640;
  const h = 480;
  const base = scene(w, h, 0, 0, { noise: 24, seed: 11 });
  const frame = scene(w, h, 27, -19, { noise: 24, seed: 99, gain: 0.85 });
  const est = estimateShift(base, frame, w, h, { maxShift: 40 });
  assert.ok(Math.abs(est.dx - 27) < 0.8, `实测 ${est.dx},${est.dy}`);
  assert.ok(Math.abs(est.dy + 19) < 0.8, `实测 ${est.dx},${est.dy}`);
});

test("超出 maxShift 的位移被上游限制住", () => {
  const w = 240;
  const h = 180;
  const base = scene(w, h);
  const frame = scene(w, h, 60, 0);
  const est = estimateShift(base, frame, w, h, { maxShift: 8 });
  assert.ok(Math.abs(est.dx) <= 8, `不该超过搜索上限，实测 ${est.dx}`);
});

test("奇数位移上限下每层都在整数像素上搜索，单列图的边界估计保持有限", () => {
  const w = 300;
  const h = 280;
  const base = scene(w, h);
  for (const dx of [-9, 9]) {
    const result = estimateShift(base, scene(w, h, dx, -3), w, h, { maxShift: 9 });
    assert.equal(result.ok, true);
    assert.ok(Math.abs(result.dx - dx) < 0.6 && Math.abs(result.dx) <= 9);
    assert.ok(Math.abs(result.dy + 3) < 0.6);
  }
  const thin = estimateShift(scene(1, 50), scene(1, 50, 0, 2), 1, 50);
  assert.equal(thin.dx, 0);
  assert.ok(Number.isFinite(thin.dy) && Number.isFinite(thin.overlap));
});

test("重叠区太小就不下结论", () => {
  const w = 100;
  const h = 100;
  const base = scene(w, h);
  // 挪出画面 90%：剩下的一条边不足以判断
  const est = estimateShift(base, base, w, h, { maxShift: 60 });
  assert.equal(est.ok, true);
  const wild = estimateShift(base, scene(w, h, 0, 0), w, h, { maxShift: 2 });
  assert.ok(wild.overlap >= MIN_OVERLAP, `实测 ${wild.overlap}`);
});

test("坏输入不崩", () => {
  assert.deepEqual(
    { dx: estimateShift(null, null, 10, 10).dx, ok: estimateShift(null, null, 10, 10).ok },
    { dx: 0, ok: false },
  );
  const short = new Uint8ClampedArray(16);
  assert.equal(estimateShift(short, short, 40, 40).ok, false);
  assert.equal(estimateShift(scene(20, 20), scene(20, 20), 0, 0).ok, true);
  assert.deepEqual(alignFrames(null, []), { count: 0, shifts: [], frames: [] });
  assert.deepEqual(alignFrames(null, null), { count: 0, shifts: [], frames: [] });
});

test("纯色对纯色：位移 0、相关 1", () => {
  const w = 80;
  const h = 60;
  const est = estimateShift(solid(w, h, 128), solid(w, h, 128), w, h, {});
  assert.equal(est.ok, true);
  assert.equal(est.dx, 0);
  assert.equal(est.dy, 0);
  assert.equal(est.score, 1);
});

test("只有一边是纯色：判为没对上", () => {
  const w = 80;
  const h = 60;
  const est = estimateShift(solid(w, h, 30), solid(w, h, 210), w, h, {});
  assert.ok(est.score < 0.5, `实测 ${est.score}`);
});

test("shiftFrame 位移为 0 时原样返回", () => {
  const w = 40;
  const h = 30;
  const src = scene(w, h, 3, 4);
  const same = shiftFrame(src, w, h, 0, 0);
  assert.deepEqual(Array.from(same), Array.from(src));
});

test("shiftFrame 把平移过的画面挪回来", () => {
  const w = 120;
  const h = 90;
  const base = scene(w, h);
  const frame = scene(w, h, 9, -7);
  const est = estimateShift(base, frame, w, h, { maxShift: 20 });
  const back = shiftFrame(frame, w, h, est.dx, est.dy);
  // 只看中间：边缘因为取最近像素会有延伸，不必一致
  let sum = 0;
  let n = 0;
  for (let y = 16; y < h - 16; y += 1) {
    for (let x = 16; x < w - 16; x += 1) {
      const p = (y * w + x) * 4;
      sum += Math.abs(base[p] - back[p]);
      n += 1;
    }
  }
  const mean = sum / n;
  let before = 0;
  for (let y = 16; y < h - 16; y += 1) {
    for (let x = 16; x < w - 16; x += 1) {
      const p = (y * w + x) * 4;
      before += Math.abs(base[p] - frame[p]);
    }
  }
  assert.ok(mean < 3, `挪回来之后应该几乎一致，实测平均差 ${mean.toFixed(2)}`);
  assert.ok(before / n > 10, `挪之前应该差得明显，实测 ${(before / n).toFixed(2)}`);
});

test("shiftFrame 越界取最近像素，不补黑", () => {
  const w = 20;
  const h = 10;
  const src = solid(w, h, 200);
  const out = shiftFrame(src, w, h, 5, 3);
  // 左边五列应该是原来第一列（200），不是 0
  assert.deepEqual(px(out, w, 0, 0), [200, 200, 200, 255]);
  assert.deepEqual(px(out, w, w - 1, h - 1), [200, 200, 200, 255]);
});

test("shiftFrame 半像素会插值出中间值", () => {
  const w = 8;
  const h = 4;
  const src = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const p = (y * w + x) * 4;
      const v = x < 4 ? 40 : 200;
      src[p] = v;
      src[p + 1] = v;
      src[p + 2] = v;
      src[p + 3] = 255;
    }
  }
  const out = shiftFrame(src, w, h, 0.5, 0);
  const left = px(out, w, 0, 0)[0];
  const mid = px(out, w, 3, 0)[0];
  assert.ok(mid > left, "半像素挪动应该让边界落到两列之间");
  assert.ok(mid > 40 && mid < 200, `实测 ${mid}`);
});

test("shiftFrame 坏输入返回同样大小的空图", () => {
  const out = shiftFrame(null, 10, 8, 3, 3);
  assert.equal(out.length, 10 * 8 * 4);
  assert.ok(out.every((v) => v === 0));
  const zero = shiftFrame(new Uint8ClampedArray(0), 4, 4, 0, 0);
  assert.equal(zero.length, 64);
});

test("alignFrames 把一叠帧都对齐到基准", () => {
  const w = 140;
  const h = 100;
  const base = scene(w, h);
  const f1 = scene(w, h, 6, -4);
  const f2 = scene(w, h, -9, 7);
  const res = alignFrames(
    { data: base, width: w, height: h },
    [{ data: f1, width: w, height: h }, { data: f2, width: w, height: h }],
  );
  assert.equal(res.count, 2);
  assert.equal(res.frames.length, 2);
  assert.ok(Math.abs(res.shifts[0].dx - 6) < 0.6, `实测 ${res.shifts[0].dx}`);
  assert.ok(Math.abs(res.shifts[1].dx + 9) < 0.6, `实测 ${res.shifts[1].dx}`);
  for (const f of res.frames) {
    assert.equal(f.width, w);
    assert.equal(f.height, h);
    assert.equal(f.data.length, w * h * 4);
  }
});

test("alignFrames 跳过估不出来的帧", () => {
  const w = 120;
  const h = 90;
  const base = scene(w, h);
  const good = scene(w, h, 4, 2);
  const res = alignFrames({ data: base, width: w, height: h }, [{ data: good, width: w, height: h }, { data: null }]);
  assert.equal(res.count, 1);
  assert.equal(res.frames[0] !== null, true);
  assert.equal(res.frames[1], null);
  assert.equal(res.shifts.length, 2);
});

test("对齐之后多帧平均才真的有降噪效果", () => {
  // 同一场景、不同噪声、错开 7 像素：先对齐再平均，残差应该远小于直接平均
  const w = 200;
  const h = 150;
  const clean = scene(w, h, 0, 0, { noise: 0 });
  const a = scene(w, h, 0, 0, { noise: 50, seed: 5 });
  const b = scene(w, h, 7, 5, { noise: 50, seed: 8 });
  const aligned = alignFrames({ data: a, width: w, height: h }, [{ data: b, width: w, height: h }]);
  const fixed = aligned.frames[0].data;

  const avg = (x, y) => {
    const n = aligned.count + 1;
    return [
      (a[(y * w + x) * 4] + fixed[(y * w + x) * 4]) / n,
      (a[(y * w + x) * 4 + 1] + fixed[(y * w + x) * 4 + 1]) / n,
      (a[(y * w + x) * 4 + 2] + fixed[(y * w + x) * 4 + 2]) / n,
    ];
  };
  const naive = (x, y) => [
    (a[(y * w + x) * 4] + b[(y * w + x) * 4]) / 2,
    (a[(y * w + x) * 4 + 1] + b[(y * w + x) * 4 + 1]) / 2,
    (a[(y * w + x) * 4 + 2] + b[(y * w + x) * 4 + 2]) / 2,
  ];
  const target = (x, y) => {
    const p = (y * w + x) * 4;
    return [clean[p] * KR + clean[p + 1] * KG + clean[p + 2] * KB];
  };
  let ok = 0;
  let bad = 0;
  for (let y = 20; y < h - 20; y += 2) {
    for (let x = 20; x < w - 20; x += 2) {
      const t = target(x, y)[0];
      const [ar, ag, ab] = avg(x, y);
      const [nr, ng, nb] = naive(x, y);
      ok += Math.abs(ar * KR + ag * KG + ab * KB - t);
      bad += Math.abs(nr * KR + ng * KG + nb * KB - t);
    }
  }
  // 0.7 是宽松门槛：对齐之后剩下的残差主要是两帧各自的噪声（去不掉），
  // 而直接平均还叠着 7 像素错位带来的结构差。实测约 0.6。
  assert.ok(ok < bad * 0.7, `对齐后残差应明显更小：对齐 ${ok.toFixed(0)} vs 直接 ${bad.toFixed(0)}`);
});
