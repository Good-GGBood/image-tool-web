import assert from "node:assert";
import test from "node:test";
import {
  DEFAULT,
  MAX_BLOCK,
  MAX_THRESHOLD,
  MIN_BLOCK,
  MIN_THRESHOLD,
  deblock,
  detectPhase,
  isIdentity,
  maxStepOf,
  normalize,
} from "../src/core/deblock.js";

function image(w, h, fn) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = fn(x, y);
      const i = (y * w + x) * 4;
      if (Array.isArray(v)) {
        d[i] = v[0];
        d[i + 1] = v[1];
        d[i + 2] = v[2];
        d[i + 3] = v.length > 3 ? v[3] : 255;
      } else {
        d[i] = d[i + 1] = d[i + 2] = v;
        d[i + 3] = 255;
      }
    }
  }
  return d;
}

/** 每块各自偏一点：块内平坦、跨边界跳变 —— 这就是块效应在像素上的样子。 */
function blocked(w, h, block, step = 7, phase = 0) {
  return image(w, h, (x, y) => {
    const bx = Math.floor((x - phase) / block);
    const by = Math.floor(y / block);
    const t = ((bx * 7 + by * 13) % 5) / 4;
    return Math.round(128 + (t - 0.5) * step * 2);
  });
}

/** 平均跨边界跳变 与 平均块内跳变 之差，块效应抹掉后前者应掉到后者附近。 */
function jumps(d, w, h, block = 8, phase = 0) {
  let onEdge = 0;
  let inBlock = 0;
  let ne = 0;
  let ni = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 1; x < w; x++) {
      const i = (y * w + x) * 4;
      const j = Math.abs(d[i] - d[i - 4]);
      if ((x - phase) % block === 0) {
        onEdge += j;
        ne++;
      } else {
        inBlock += j;
        ni++;
      }
    }
  }
  return { edge: onEdge / ne, inner: inBlock / ni };
}

const at = (d, w, x, y) => d[(y * w + x) * 4];

test("normalize 把参数夹回合法范围", () => {
  const o = normalize({ amount: 500, block: 100, threshold: -3, phase: 99 });
  assert.equal(o.amount, 100);
  assert.equal(o.block, MAX_BLOCK);
  assert.equal(o.threshold, MIN_THRESHOLD);
  assert.equal(o.phase, MAX_BLOCK - 1);
});

test("normalize 空串与 null 回落到默认值，不传参等于默认值", () => {
  const o = normalize({ amount: "", block: null, threshold: undefined });
  assert.equal(o.amount, DEFAULT.amount);
  assert.equal(o.block, DEFAULT.block);
  assert.equal(o.threshold, DEFAULT.threshold);
  assert.deepEqual(normalize(), { ...DEFAULT });
  assert.deepEqual(normalize(null), { ...DEFAULT });
});

test("phase 被夹在 0 到 block−1 之间", () => {
  assert.equal(normalize({ block: 4, phase: 9 }).phase, 3);
  assert.equal(normalize({ block: 4, phase: -2 }).phase, 0);
});

test("isIdentity 只在强度为 0 时为真", () => {
  assert.equal(isIdentity(null), true);
  assert.equal(isIdentity({}), true);
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity({ amount: 30 }), false);
});

test("强度为 0 时一个字节都不动", () => {
  const d = blocked(96, 64, 8);
  const keep = d.slice();
  const out = deblock(d, 96, 64, { amount: 0 });
  assert.equal(out.touched, 0);
  assert.deepEqual([...d], [...keep]);
});

test("块边界的跳变被摊平，块内保持不变平", () => {
  const w = 96;
  const h = 64;
  const d = blocked(w, h, 8, 12);
  const before = jumps(d, w, h);
  deblock(d, w, h, { amount: 100, block: 8, threshold: 6 });
  const after = jumps(d, w, h);
  assert.ok(before.edge > 12, `起点跨边界跳变 ${before.edge.toFixed(2)}`);
  assert.ok(after.edge < before.edge * 0.5, `${before.edge.toFixed(2)} → ${after.edge.toFixed(2)}`);
  assert.ok(after.inner < 4, `块内被磨平了：${after.inner.toFixed(2)}`);
});

test("每一道台阶两侧的像素和不变（只搬不加减光）", () => {
  const w = 96;
  const h = 64;
  const d = blocked(w, h, 8, 6);
  let before = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < 8; x++) before += at(d, w, x, y);
  deblock(d, w, h, { amount: 100, block: 8, threshold: 6 });
  let after = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < 8; x++) after += at(d, w, x, y);
  // 只有边界上那一对像素在搬，块内不动，所以整块总和守恒
  const near = Math.abs(after - before) / (w * h);
  assert.ok(near < 1.5, `第一块总和变了 ${after - before}`);
});

test("真实边缘哪怕正好压在网格线上也不动", () => {
  const w = 96;
  const h = 64;
  const d = image(w, h, (x) => (x < 40 ? 40 : 210));
  const keep = d.slice();
  const out = deblock(d, w, h, { amount: 100, block: 8, threshold: 6 });
  assert.equal(out.touched, 0);
  assert.equal(at(d, w, 39, 32), 40);
  assert.equal(at(d, w, 40, 32), 210);
  assert.deepEqual([...d], [...keep]);
});

test("块内侧不平（有纹理）时不认作块效应", () => {
  const w = 96;
  const h = 64;
  // 每一列都在上下跳：跨边界确实有台阶，但两侧内部同样有台阶
  const d = image(w, h, (x) => 100 + ((x * 37) % 11) * 9);
  const out = deblock(d, w, h, { amount: 100, block: 8, threshold: 6 });
  assert.equal(out.touched, 0);
});

test("水平方向的块边界同样处理", () => {
  const w = 96;
  const h = 64;
  const d = image(w, h, (x, y) => {
    const by = Math.floor(y / 8);
    return 128 + ((by * 7) % 5) * 6;
  });
  const before = d.slice();
  const out = deblock(d, w, h, { amount: 100, block: 8, threshold: 6 });
  assert.ok(out.touched > 0);
  assert.ok(out.lines > 0);
  let changed = 0;
  for (let i = 0; i < d.length; i++) if (d[i] !== before[i]) changed++;
  assert.ok(changed > 0);
});

test("平坦图一个像素都不动", () => {
  const d = image(64, 64, () => 128);
  const out = deblock(d, 64, 64, { amount: 100 });
  assert.equal(out.touched, 0);
  assert.equal(out.lines, 0);
});

test("门槛越高越保守", () => {
  const w = 96;
  const h = 64;
  const loose = blocked(w, h, 8, 4);
  const tight = blocked(w, h, 8, 4);
  const a = deblock(loose, w, h, { amount: 100, threshold: 2 });
  const b = deblock(tight, w, h, { amount: 100, threshold: 30 });
  assert.ok(a.touched > b.touched, `${a.touched} vs ${b.touched}`);
});

test("maxStepOf 随门槛单调上升", () => {
  assert.ok(maxStepOf(2) < maxStepOf(6));
  assert.ok(maxStepOf(6) < maxStepOf(MIN_THRESHOLD + 20));
  assert.equal(maxStepOf(MAX_THRESHOLD), MAX_THRESHOLD * 3 + 16);
});

test("块大小换了，网格线也跟着换", () => {
  const w = 96;
  const h = 64;
  const d = blocked(w, h, 16, 7);
  deblock(d, w, h, { amount: 100, block: 16, threshold: 6 });
  const j = jumps(d, w, h, 16);
  assert.ok(j.edge < 5, `16 像素块没修好：${j.edge.toFixed(2)}`);
});

test("相位错一格就压不动", () => {
  const w = 96;
  const h = 64;
  const d = blocked(w, h, 8, 7);
  const out = deblock(d, w, h, { amount: 100, block: 8, threshold: 6, phase: 4 });
  assert.ok(out.touched < 400, `错相位也修了 ${out.touched} 像素`);
});

test("detectPhase 找得到标准网格", () => {
  const w = 96;
  const h = 64;
  const d = blocked(w, h, 8, 7);
  const r = detectPhase(d, w, h, 8);
  assert.equal(r.phase, 0);
  assert.ok(r.contrast > 8, `对比不够：${r.contrast}`);
});

test("detectPhase 找得到偏移过的网格", () => {
  const w = 128;
  const h = 64;
  const d = blocked(w, h, 8, 7, 3);
  const r = detectPhase(d, w, h, 8);
  assert.equal(r.phase, 3);
});

test("平坦图里 detectPhase 的对比度接近 0", () => {
  const d = image(64, 64, () => 200);
  const r = detectPhase(d, 64, 64, 8);
  assert.ok(r.contrast < 1, `${r.contrast}`);
});

test("透明像素原样保留", () => {
  const w = 96;
  const h = 64;
  const d = blocked(w, h, 8, 7);
  const keep = d.slice();
  for (let i = 0; i < w * h; i += 2) d[i * 4 + 3] = 0;
  const alpha = d.slice();
  deblock(d, w, h, { amount: 100, block: 8, threshold: 6 });
  for (let i = 0; i < w * h; i += 2) {
    assert.equal(d[i * 4 + 3], 0);
    assert.deepEqual([...d.slice(i * 4, i * 4 + 4)], [...alpha.slice(i * 4, i * 4 + 4)]);
  }
  assert.deepEqual([...keep.slice(3, 4)], [255]);
});

test("彩色块效应：三通道一起搬，色调不变", () => {
  const w = 96;
  const h = 64;
  const d = image(w, h, (x) => {
    const bx = Math.floor(x / 8);
    const k = 1 + ((bx * 7) % 5) * 0.02;
    return [120 * k, 90 * k, 70 * k];
  });
  const beforeMean = (() => {
    let r = 0;
    let g = 0;
    let b = 0;
    for (let i = 0; i < w * h; i++) {
      r += d[i * 4];
      g += d[i * 4 + 1];
      b += d[i * 4 + 2];
    }
    const n = w * h;
    return [r / n, g / n, b / n];
  })();
  deblock(d, w, h, { amount: 100, block: 8, threshold: 4 });
  const afterMean = (() => {
    let r = 0;
    let g = 0;
    let b = 0;
    for (let i = 0; i < w * h; i++) {
      r += d[i * 4];
      g += d[i * 4 + 1];
      b += d[i * 4 + 2];
    }
    const n = w * h;
    return [r / n, g / n, b / n];
  })();
  for (let c = 0; c < 3; c++) assert.ok(Math.abs(afterMean[c] - beforeMean[c]) < 0.6);
});

test("同参数跑两次结果一致", () => {
  const a = blocked(96, 64, 8, 7);
  const b = blocked(96, 64, 8, 7);
  deblock(a, 96, 64, { amount: 80, block: 8, threshold: 6 });
  deblock(b, 96, 64, { amount: 80, block: 8, threshold: 6 });
  assert.deepEqual([...a], [...b]);
});

test("数据不足与空图不崩", () => {
  assert.equal(deblock(new Uint8ClampedArray(0), 0, 0, { amount: 100 }).touched, 0);
  assert.equal(deblock(new Uint8ClampedArray(4), 1, 1, { amount: 100 }).touched, 0);
  assert.equal(detectPhase(new Uint8ClampedArray(0), 0, 0, 8).phase, 0);
});

test("返回值带上块大小与相位", () => {
  const d = blocked(96, 64, 8, 7);
  const out = deblock(d, 96, 64, { amount: 100, block: 8, threshold: 6 });
  assert.equal(out.block, 8);
  assert.equal(out.phase, 0);
  assert.ok(out.lines > 0);
});
