import { test } from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  PRESETS,
  SOFT_RATIO,
  MAX_OFFSET,
  presetOf,
  normalize,
  isIdentity,
  offsetOf,
  emboss,
} from "../src/core/emboss.js";

function make(w, h, fn) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b, a = 255] = fn(x, y);
      const p = (y * w + x) * 4;
      data[p] = r;
      data[p + 1] = g;
      data[p + 2] = b;
      data[p + 3] = a;
    }
  }
  return data;
}

function at(data, w, x, y) {
  const p = (y * w + x) * 4;
  return [data[p], data[p + 1], data[p + 2], data[p + 3]];
}

test("默认参数不动画面", () => {
  const data = make(12, 12, (x, y) => [x * 20, y * 20, 90]);
  const before = Array.from(data);
  const out = emboss(data, 12, 12, DEFAULT);
  assert.equal(out.touched, false);
  assert.deepEqual(Array.from(data), before);
  assert.equal(isIdentity(DEFAULT), true);
});

test("强度为 0 不管别的参数怎么调都不动", () => {
  const data = make(10, 10, (x, y) => [x * 25, y * 25, 40]);
  const before = Array.from(data);
  const out = emboss(data, 10, 10, { depth: 0, angle: 40, softness: 90, keep: 100 });
  assert.equal(out.touched, false);
  assert.deepEqual(Array.from(data), before);
});

test("参数夹回范围，坏值回落默认", () => {
  const o = normalize({ depth: 400, angle: -30, softness: -9, keep: 999 });
  assert.deepEqual(o, { depth: 100, angle: 330, softness: 0, keep: 100 });
  assert.deepEqual(normalize(null), DEFAULT);
  assert.deepEqual(normalize(), DEFAULT);
  assert.equal(normalize({ depth: "abc" }).depth, DEFAULT.depth);
  assert.equal(normalize({ softness: "" }).softness, DEFAULT.softness);
  assert.equal(normalize({ keep: null }).keep, DEFAULT.keep);
});

test("五个预设都合法，none 是恒等", () => {
  assert.equal(PRESETS.length, 5);
  for (const p of PRESETS) {
    const o = normalize(p);
    assert.equal(o.depth, p.depth);
    assert.equal(o.angle, p.angle);
  }
  assert.equal(isIdentity(presetOf("none")), true);
  assert.equal(isIdentity(presetOf("relief")), false);
  assert.equal(presetOf("nope"), null);
});

test("前后取样距离按短边算，且封顶", () => {
  assert.equal(offsetOf(30, 400, 300), offsetOf(30, 300, 400));
  assert.equal(offsetOf(0, 400, 300), 1);
  assert.ok(offsetOf(100, 400, 300) <= MAX_OFFSET);
  assert.equal(offsetOf(100, 4000, 3000), MAX_OFFSET);
  // 短边 300 时 30% 是 1 + 0.3*300*0.02 = 2.8 → 3
  assert.equal(offsetOf(30, 300, 300), 3);
  // 80×60 这种小图上满档也挪不到 2 像素，柔化在这里基本看不出
  assert.equal(offsetOf(40, 80, 60), 1);
  assert.ok(SOFT_RATIO > 0);
});

test("纯色图压出来还是纯色（任何角度都没有斜面）", () => {
  const data = make(20, 20, () => [120, 120, 120]);
  emboss(data, 20, 20, { depth: 80, angle: 135, softness: 20, keep: 0 });
  for (let y = 0; y < 20; y++) {
    for (let x = 0; x < 20; x++) assert.deepEqual(at(data, 20, x, y), [128, 128, 128, 255]);
  }
});

test("竖直边上压出一道亮脊：脊顶跨在分界线两侧，远处还是中性灰", () => {
  const w = 400;
  const h = 300;
  const data = make(w, h, (x) => (x < 200 ? [200, 200, 200] : [60, 60, 60]));
  const r = emboss(data, w, h, { depth: 100, angle: 135, softness: 40, keep: 0 });
  assert.equal(r.offset, 3);
  // 实测 150 行 x=188…212：128×8, 154, 180, 205, 231, 231, 205, 180, 154, 128×8
  assert.ok(at(data, w, 199, 150)[0] > 220, `脊顶应接近 231，实际 ${at(data, w, 199, 150)[0]}`);
  assert.ok(at(data, w, 200, 150)[0] > 220, "脊顶两侧一样亮（台阶是同一个台阶）");
  assert.ok(at(data, w, 196, 150)[0] > 140, "脊的外沿也要亮起来");
  assert.ok(at(data, w, 203, 150)[0] > 140, "脊的两侧对称");
  // 远离边的内部两侧都接近中性灰
  assert.ok(Math.abs(at(data, w, 20, 150)[0] - 128) <= 2, "远处应是 128");
  assert.ok(Math.abs(at(data, w, 380, 150)[0] - 128) <= 2, "远处应是 128");
});

test("换个角度，同一处的明暗整个反过来", () => {
  const w = 80;
  const h = 60;
  const build = () => make(w, h, (x) => (x < 40 ? [200, 200, 200] : [60, 60, 60]));
  const a = build();
  emboss(a, w, h, { depth: 100, angle: 135, softness: 40, keep: 0 });
  const b = build();
  emboss(b, w, h, { depth: 100, angle: 315, softness: 40, keep: 0 });
  // 实测 x=39：135 提亮到 214、315 压暗到 42；x=41：135 到 171、315 到 85
  assert.ok(at(a, w, 39, 30)[0] > 130, "135 在原亮侧还要更亮");
  assert.ok(at(b, w, 39, 30)[0] < 126, "315 在同一处压暗");
  assert.ok(at(a, w, 41, 30)[0] > 130, "135 在另一侧也亮起来");
  assert.ok(at(b, w, 41, 30)[0] < 126, "315 在另一侧也压暗");
});

test("keep=0 是纯灰浮雕，keep=100 保住原色只在斜面上加明暗", () => {
  const w = 60;
  const h = 40;
  const build = () => make(w, h, (x) => (x < 30 ? [200, 40, 40] : [40, 40, 180]));
  const gray = build();
  emboss(gray, w, h, { depth: 100, angle: 135, softness: 40, keep: 0 });
  // 纯浮雕：三通道差不超过 1 级（shade 是三个通道共用的同一个量）
  for (const x of [5, 29, 31, 55]) {
    const [r, g, b] = at(gray, w, x, 20);
    assert.ok(Math.abs(r - g) <= 1 && Math.abs(g - b) <= 1, `(${x},20) 应接近灰 ${r},${g},${b}`);
  }

  const color = build();
  emboss(color, w, h, { depth: 100, angle: 135, softness: 40, keep: 100 });
  // 左半边本来就是 [200,40,40]，蓝在右半边（[40,40,180]）
  const left = at(color, w, 5, 20);
  assert.ok(Math.abs(left[0] - 200) <= 2, `远处红应保持 200，实际 ${left[0]}`);
  assert.ok(Math.abs(left[1] - 40) <= 2, `远处绿应保持 40，实际 ${left[1]}`);
  assert.ok(Math.abs(left[2] - 40) <= 2, `远处蓝应保持 40，实际 ${left[2]}`);
  const right = at(color, w, 55, 20);
  assert.ok(Math.abs(right[2] - 180) <= 2, `右半边蓝应保持 180，实际 ${right[2]}`);
});

test("强度越大，斜面明暗差越大", () => {
  const w = 80;
  const h = 60;
  const build = () => make(w, h, (x) => (x < 40 ? [200, 200, 200] : [60, 60, 60]));
  const a = build();
  emboss(a, w, h, { depth: 20, angle: 135, softness: 40, keep: 0 });
  const b = build();
  emboss(b, w, h, { depth: 90, angle: 135, softness: 40, keep: 0 });
  const da = Math.abs(at(a, w, 39, 30)[0] - 128);
  const db = Math.abs(at(b, w, 39, 30)[0] - 128);
  assert.ok(db > da * 2, `深度 90 的起伏应明显大于 20：${da} vs ${db}`);
});

test("柔化越大，斜面越宽（极值不在边上一格）", () => {
  const w = 160;
  const h = 40;
  const build = () => make(w, h, (x) => (x < 80 ? [220, 220, 220] : [30, 30, 30]));
  const sharp = build();
  emboss(sharp, w, h, { depth: 100, angle: 135, softness: 0, keep: 0 });
  const soft = build();
  emboss(soft, w, h, { depth: 100, angle: 135, softness: 100, keep: 0 });

  const peakOf = (d) => {
    let best = -1;
    let bx = 0;
    for (let x = 0; x < w; x++) {
      const v = d[(20 * w + x) * 4];
      if (v > best) {
        best = v;
        bx = x;
      }
    }
    return bx;
  };
  // 硬边时峰值贴着分界（79 或 80 附近）；柔化之后峰值被推到离边更远的地方
  const sharpPeak = peakOf(sharp);
  const softPeak = peakOf(soft);
  assert.ok(Math.abs(sharpPeak - 80) <= 3, `硬边峰值应在分界附近，实际 ${sharpPeak}`);
  assert.ok(Math.abs(softPeak - 80) > Math.abs(sharpPeak - 80), `柔化后峰值应更远，实际 ${softPeak}`);
});

test("透明像素不参与也不被染色", () => {
  const w = 20;
  const h = 20;
  const data = make(w, h, (x) => (x < 10 ? [200, 180, 30] : [10, 10, 10, 0]));
  emboss(data, w, h, { depth: 100, angle: 135, softness: 30, keep: 0 });
  for (let y = 0; y < h; y++) {
    for (let x = 10; x < w; x++) assert.deepEqual(at(data, w, x, y), [10, 10, 10, 0]);
  }
});

test("alpha 始终不变", () => {
  const data = make(30, 30, (x, y) => [x * 8, y * 8, 100, (x * 7 + y * 5) % 256]);
  const before = Array.from(data);
  emboss(data, 30, 30, { depth: 70, angle: 200, softness: 50, keep: 40 });
  for (let i = 3; i < data.length; i += 4) assert.equal(data[i], before[i]);
});

test("零尺寸与 1×1 不崩", () => {
  assert.deepEqual(emboss(new Uint8ClampedArray(0), 0, 0, PRESETS[2]), { touched: false, offset: 0 });
  // 1×1 时前后两个取样点夹到同一像素，坡度恒为 0：
  // keep=100 的预设原样返回；keep=0 的纯浮雕会铺成中性灰底（这是对的，不是 bug）
  const one = new Uint8ClampedArray([90, 80, 70, 255]);
  assert.equal(emboss(one, 1, 1, PRESETS[4]).touched, false);
  assert.deepEqual(Array.from(one), [90, 80, 70, 255]);
  const flat = new Uint8ClampedArray([90, 80, 70, 255]);
  emboss(flat, 1, 1, PRESETS[2]);
  assert.deepEqual(Array.from(flat), [128, 128, 128, 255]);
});

test("返回值带 offset，且同参数两遍逐字节一致", () => {
  const build = () => make(60, 50, (x, y) => [(x * 13 + y * 7) % 256, (x * 3) % 256, (y * 11) % 256]);
  const a = build();
  const ra = emboss(a, 60, 50, { depth: 70, angle: 120, softness: 45, keep: 30 });
  const b = build();
  const rb = emboss(b, 60, 50, { depth: 70, angle: 120, softness: 45, keep: 30 });
  assert.ok(ra.offset >= 1);
  assert.equal(ra.offset, rb.offset);
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("输出不会溢出 0–255 之外（极强参数下也只是夹住）", () => {
  const data = make(40, 40, (x) => (x < 20 ? [255, 255, 255] : [0, 0, 0]));
  emboss(data, 40, 40, { depth: 100, angle: 135, softness: 0, keep: 0 });
  for (let i = 0; i < data.length; i++) {
    assert.ok(data[i] >= 0 && data[i] <= 255, `第 ${i} 个字节越界：${data[i]}`);
  }
});

test("角度 0 与 90 各自只沿一个轴取样，副轴方向没有起伏", () => {
  const w = 60;
  const h = 60;
  // 只沿 y 变化的横条纹：角度 0（沿 +x 取样）时没有斜面 → 全灰
  const data = make(w, h, (x, y) => [(y * 4) % 256, (y * 4) % 256, (y * 4) % 256]);
  emboss(data, w, h, { depth: 100, angle: 0, softness: 0, keep: 0 });
  for (let x = 0; x < w; x++) {
    const v = data[(30 * w + x) * 4];
    assert.ok(Math.abs(v - 128) <= 2, `沿 x 方向没有变化，应全灰，实际 ${v}`);
  }

  // 角度 90（沿 +y 取样）时横条纹就有斜面了
  const b = make(w, h, (x, y) => [(y * 4) % 256, (y * 4) % 256, (y * 4) % 256]);
  emboss(b, w, h, { depth: 100, angle: 90, softness: 0, keep: 0 });
  let varied = false;
  for (let x = 0; x < w; x++) {
    const v = b[(30 * w + x) * 4];
    if (Math.abs(v - 128) > 4) varied = true;
  }
  assert.equal(varied, true);
});
