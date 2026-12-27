import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  MIN_TOLERANCE,
  MAX_TOLERANCE,
  MIN_FRAMES,
  MIN_GAIN,
  MAX_GAIN,
  normalize,
  isIdentity,
  lumaOf,
  medianLuma,
  gainOf,
  ghostMasks,
  removeGhosts,
} from "../src/core/deghost.js";

const W = 64;
const H = 48;

/** 左低右高的渐变 + 斜纹；ghost=[x0,y0,x1,y1] 时贴一块亮斑（走过的人） */
function scene(gain, ghost) {
  const d = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const v = 30 + (x / W) * 90 + ((x * 2 + y * 3) % 18);
      const i = (y * W + x) * 4;
      d[i] = Math.min(255, v * gain);
      d[i + 1] = Math.min(255, v * gain * 0.95);
      d[i + 2] = Math.min(255, v * gain * 0.9);
      d[i + 3] = 255;
    }
  }
  if (ghost) {
    for (let y = ghost[1]; y < ghost[3]; y += 1) {
      for (let x = ghost[0]; x < ghost[2]; x += 1) {
        const i = (y * W + x) * 4;
        d[i] = 235;
        d[i + 1] = 230;
        d[i + 2] = 220;
      }
    }
  }
  return d;
}

const GHOST = [24, 12, 38, 36];

function px(d, x, y) {
  const i = (y * W + x) * 4;
  return [d[i], d[i + 1], d[i + 2]];
}

function maxDelta(a, b, skip) {
  let worst = 0;
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      if (skip && x >= skip[0] && x < skip[2] && y >= skip[1] && y < skip[3]) continue;
      const i = (y * W + x) * 4;
      for (let c = 0; c < 3; c += 1) worst = Math.max(worst, Math.abs(a[i + c] - b[i + c]));
    }
  }
  return worst;
}

test("默认参数与上下限自洽", () => {
  assert.equal(DEFAULT.tolerance, 12);
  assert.equal(DEFAULT.strength, 100);
  assert.ok(MIN_TOLERANCE < DEFAULT.tolerance);
  assert.ok(MAX_TOLERANCE > DEFAULT.tolerance);
  assert.equal(MIN_FRAMES, 3);
  assert.ok(MIN_GAIN < 1 && MAX_GAIN > 1);
});

test("normalize 把容差夹进范围、强度夹进 0..100", () => {
  assert.equal(normalize({ tolerance: -5 }).tolerance, MIN_TOLERANCE);
  assert.equal(normalize({ tolerance: 999 }).tolerance, MAX_TOLERANCE);
  assert.equal(normalize({ strength: -20 }).strength, 0);
  assert.equal(normalize({ strength: 400 }).strength, 100);
});

test("normalize 空值回落默认，不传参也不崩", () => {
  assert.deepEqual(normalize(), { tolerance: 12, strength: 100 });
  assert.deepEqual(normalize(null), { tolerance: 12, strength: 100 });
  const o = normalize({ tolerance: null, strength: "" });
  assert.equal(o.tolerance, 12);
  assert.equal(o.strength, 100);
});

test("强度 0 就是恒等，缺省参数不是恒等", () => {
  assert.equal(isIdentity({ strength: 0 }), true);
  assert.equal(isIdentity({}), false);
  assert.equal(isIdentity({ strength: 100 }), false);
});

test("lumaOf 按 0.299/0.587/0.114 加权", () => {
  assert.equal(lumaOf([255, 255, 255, 255], 0), 255);
  assert.equal(lumaOf([0, 0, 0, 255], 0), 0);
  const green = lumaOf([0, 255, 0, 255], 0);
  assert.ok(Math.abs(green - 149.685) < 0.01);
});

test("medianLuma 对常数图返回那个常数", () => {
  const d = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i += 1) {
    d[i * 4] = 90;
    d[i * 4 + 1] = 90;
    d[i * 4 + 2] = 90;
    d[i * 4 + 3] = 255;
  }
  assert.equal(medianLuma(d, W, H), 90);
});

test("medianLuma 不被一小块亮斑带跑（这是它能当曝光基准的原因）", () => {
  const plain = scene(1, null);
  const withGhost = scene(1, [24, 12, 32, 24]);
  const a = medianLuma(plain, W, H);
  const b = medianLuma(withGhost, W, H);
  assert.ok(Math.abs(a - b) <= 3, `中值应几乎不受亮斑影响，实测 ${a} vs ${b}`);
});

test("gainOf 是两帧中值的比值，把 frame 拉到 ref 档位", () => {
  const ref = scene(1, null);
  const dark = scene(0.5, null);
  const g = gainOf(ref, dark, W, H);
  assert.ok(Math.abs(g - 2) < 0.08, `期望约 2，实测 ${g}`);
  assert.equal(gainOf(ref, ref, W, H), 1);
});

test("gainOf 遇到全黑帧给 1 而不是 Infinity", () => {
  const ref = scene(1, null);
  const black = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i += 1) black[i * 4 + 3] = 255;
  assert.equal(gainOf(ref, black, W, H), 1);
});

test("ghostMasks 只把孤立的那一块标成鬼影，背景保持 255", () => {
  const ref = scene(1, GHOST);
  const c1 = scene(0.55, null);
  const c2 = scene(1.6, null);
  const { masks, ghosts } = ghostMasks([ref, c1, c2], W, H, {});
  assert.equal(masks[0][30 * W + 30], 0, "参考帧的亮斑应被判为鬼影");
  assert.equal(masks[0][5 * W + 5], 255, "背景不该被判为鬼影");
  assert.equal(masks[1][30 * W + 30], 255, "干净帧在亮斑位置保持可用");
  assert.equal(masks[2][30 * W + 30], 255);
  assert.ok(ghosts[0] > 300, `参考帧的鬼影像素应接近 ${(38 - 24) * (36 - 12)}，实测 ${ghosts[0]}`);
  assert.equal(ghosts[1], 0);
  assert.equal(ghosts[2], 0);
});

test("ghostMasks 帧数不足三张时全放行", () => {
  const ref = scene(1, GHOST);
  const c1 = scene(0.55, null);
  const { masks, ghosts } = ghostMasks([ref, c1], W, H, {});
  assert.equal(masks.length, 2);
  assert.ok(masks.every((m) => m.every((v) => v === 255)));
  assert.deepEqual(ghosts, [0, 0]);
});

test("ghostMasks 在强度 0 时全放行", () => {
  const { masks } = ghostMasks([scene(1, GHOST), scene(0.55, null), scene(1.6, null)], W, H, { strength: 0 });
  assert.ok(masks.every((m) => m.every((v) => v === 255)));
});

test("去鬼影把参考帧上的亮斑换成背景，并且颜色落在渐变里", () => {
  const ref = scene(1, GHOST);
  const res = removeGhosts(ref, [scene(0.55, null), scene(1.6, null)], W, H, {});
  const got = px(res.data, 30, 24);
  assert.ok(got[0] < 150, `亮斑应被抹掉，实测 ${got}`);
  assert.ok(got[0] > got[2], "应保留暖色偏，不是灰");
});

test("去鬼影不动背景：鬼影区之外最多差两三个色阶", () => {
  const ref = scene(1, GHOST);
  const res = removeGhosts(ref, [scene(0.55, null), scene(1.6, null)], W, H, {});
  const worst = maxDelta(ref, res.data, GHOST);
  assert.ok(worst <= 4, `背景改动应可忽略，实测最大 ${worst}`);
});

test("去鬼影的 replaced 数量与亮斑面积相当", () => {
  const ref = scene(1, GHOST);
  const res = removeGhosts(ref, [scene(0.55, null), scene(1.6, null)], W, H, {});
  const area = (GHOST[2] - GHOST[0]) * (GHOST[3] - GHOST[1]);
  assert.ok(Math.abs(res.replaced - area) < area * 0.15, `期望约 ${area}，实测 ${res.replaced}`);
});

test("供体优先选曝光最接近参考帧的那一帧", () => {
  const ref = scene(1, GHOST);
  const res = removeGhosts(ref, [scene(0.55, null), scene(1.6, null)], W, H, {});
  assert.ok(res.donor[2] > res.donor[1], `0.6875 倍那张更接近 1，应被优先用，实测 ${res.donor}`);
});

test("只有两张帧时不动手：没有第三张就无法判断谁对", () => {
  const ref = scene(1, GHOST);
  const res = removeGhosts(ref, [scene(0.55, null)], W, H, {});
  assert.equal(res.replaced, 0);
  assert.equal(maxDelta(ref, res.data, null), 0);
});

test("强度 0 逐字节原样返回", () => {
  const ref = scene(1, GHOST);
  const res = removeGhosts(ref, [scene(0.55, null), scene(1.6, null)], W, H, { strength: 0 });
  assert.equal(res.replaced, 0);
  assert.ok(res.data.every((v, i) => v === ref[i]));
});

test("参考帧本身干净时一个字都不改", () => {
  const ref = scene(1, null);
  const g1 = scene(0.55, GHOST);
  const g2 = scene(1.6, GHOST);
  const res = removeGhosts(ref, [g1, g2], W, H, {});
  assert.equal(res.replaced, 0);
  assert.equal(maxDelta(ref, res.data, null), 0);
});

test("三帧内容完全一致时不动手", () => {
  const ref = scene(1, GHOST);
  const res = removeGhosts(ref, [scene(1, GHOST), scene(1, GHOST)], W, H, {});
  assert.equal(res.replaced, 0);
});

test("三帧各带不同的鬼影，参考帧那一块仍能靠多数定下来", () => {
  const ref = scene(1, GHOST);
  const res = removeGhosts(
    ref,
    [scene(0.55, [4, 4, 14, 14]), scene(1.6, [46, 30, 60, 44])],
    W,
    H,
    {}
  );
  assert.ok(res.replaced > 300, `实测 ${res.replaced}`);
  assert.ok(px(res.data, 30, 24)[0] < 150, "参考帧的亮斑还是该被抹掉");
});

test("容差越小越激进，容差变大后结果收敛", () => {
  const ref = scene(1, GHOST);
  const frames = [scene(0.55, null), scene(1.6, null)];
  const tight = removeGhosts(ref, frames, W, H, { tolerance: 3 }).replaced;
  const loose = removeGhosts(ref, frames, W, H, { tolerance: 12 }).replaced;
  const looser = removeGhosts(ref, frames, W, H, { tolerance: 40 }).replaced;
  assert.ok(tight >= loose, `容差小时不该更保守，实测 ${tight} vs ${loose}`);
  assert.equal(loose, looser);
});

test("坏输入不崩，返回同样大小的原图", () => {
  const res = removeGhosts(null, null, W, H, {});
  assert.equal(res.data.length, W * H * 4);
  assert.equal(res.replaced, 0);
  const short = new Uint8ClampedArray(8);
  const res2 = removeGhosts(short, [short, short], W, H, {});
  assert.equal(res2.data.length, W * H * 4);
  assert.equal(res2.replaced, 0);
});

test("返回的 count 与 donor、ghosts 长度对得上帧数", () => {
  const ref = scene(1, GHOST);
  const res = removeGhosts(ref, [scene(0.55, null), scene(1.6, null), scene(1, null)], W, H, {});
  assert.equal(res.count, 4);
  assert.equal(res.donor.length, 4);
  assert.equal(res.ghosts.length, 4);
});

test("输出全在 0..255，alpha 不会掉成透明", () => {
  const ref = scene(1, GHOST);
  const res = removeGhosts(ref, [scene(0.4, null), scene(2.2, null)], W, H, {});
  for (let i = 0; i < W * H; i += 1) {
    assert.ok(res.data[i * 4 + 3] === 255, `第 ${i} 个像素的 alpha 掉了`);
  }
});

test("同样的输入跑两次结果完全一致", () => {
  const ref = scene(1, GHOST);
  const a = removeGhosts(ref, [scene(0.55, null), scene(1.6, null)], W, H, {});
  const b = removeGhosts(ref, [scene(0.55, null), scene(1.6, null)], W, H, {});
  assert.ok(a.data.every((v, i) => v === b.data[i]));
});
