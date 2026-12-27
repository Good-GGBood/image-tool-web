import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT, MAX_STRENGTH, MIN_SCALE, MAX_SCALE, KINDS, BLENDS, PRESETS,
  normalize, isIdentity, deviationAt, blendChannel, applyTexture, presetOf,
} from "../src/core/texture.js";

function solid(width, height, rgba) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let p = 0; p < width * height; p += 1) data.set(rgba, p * 4);
  return data;
}

function stats(data) {
  let min = 255;
  let max = 0;
  for (let i = 0; i < data.length; i += 4) {
    min = Math.min(min, data[i]);
    max = Math.max(max, data[i]);
  }
  return { min, max };
}

test("默认状态不动像素", () => {
  const data = solid(16, 16, [120, 130, 140, 255]);
  const before = Array.from(data);
  assert.equal(applyTexture(data, 16, 16, DEFAULT).touched, false);
  assert.deepEqual(Array.from(data), before);
});

test("没传参数也不动", () => {
  const data = solid(8, 8, [90, 90, 90, 255]);
  const before = Array.from(data);
  assert.equal(applyTexture(data, 8, 8, undefined).touched, false);
  assert.deepEqual(Array.from(data), before);
});

test("强度与缩放夹回范围", () => {
  const o = normalize({ kind: "paper", strength: 400, scale: 99 });
  assert.equal(o.strength, MAX_STRENGTH);
  assert.equal(o.scale, MAX_SCALE);
  const p = normalize({ kind: "paper", strength: -20, scale: 0.01 });
  assert.equal(p.strength, 0);
  assert.equal(p.scale, MIN_SCALE);
});

test("缺字段与坏值回落", () => {
  const o = normalize(null);
  assert.equal(o.kind, "none");
  assert.equal(o.strength, 0);
  assert.equal(o.blend, DEFAULT.blend);
  const q = normalize({ kind: "paper", strength: "abc", scale: "", seed: null, blend: "nope" });
  assert.equal(q.strength, 0);
  assert.equal(q.scale, 1);
  assert.equal(q.seed, DEFAULT.seed);
  assert.equal(q.blend, DEFAULT.blend);
});

test("未知纹理与 none 都算不动", () => {
  assert.equal(isIdentity({ kind: "none", strength: 80 }), true);
  assert.equal(isIdentity({ kind: "paper", strength: 0 }), true);
  assert.equal(isIdentity({ kind: "paper", strength: 0.4 }), true);
  assert.equal(isIdentity({ kind: "paper", strength: 1 }), false);
  assert.equal(isIdentity({ kind: "unknown", strength: 50 }), true);
});

test("四种混合模式在 d=0 时都等于原值", () => {
  for (const [key] of BLENDS) {
    for (const c of [0, 0.25, 0.5, 0.75, 1]) {
      assert.ok(Math.abs(blendChannel(c, 0, key) - c) < 1e-9, `${key} ${c}`);
    }
  }
});

test("四种混合模式方向不同", () => {
  // 滤色只会变亮、正片叠底只会变暗，与 d 的正负无关
  assert.ok(blendChannel(0.6, 0.5, "screen") > 0.6);
  assert.ok(blendChannel(0.6, -0.5, "screen") > 0.6);
  assert.ok(blendChannel(0.6, 0.5, "multiply") < 0.6);
  assert.ok(blendChannel(0.6, -0.5, "multiply") < 0.6);
  // 叠加与柔光随 d 的符号变向
  assert.ok(blendChannel(0.6, 0.5, "overlay") > 0.6);
  assert.ok(blendChannel(0.6, -0.5, "overlay") < 0.6);
  assert.ok(blendChannel(0.6, 0.5, "softlight") > 0.6);
  // 柔光的坡度在中间调最大、两端收敛（叠加在暗侧随亮度线性变缓，没有这个收口）
  const mid = blendChannel(0.5, 0.5, "softlight") - 0.5;
  const edge = blendChannel(0.05, 0.5, "softlight") - 0.05;
  assert.ok(mid > edge * 4, `中 ${mid} 边 ${edge}`);
});

test("正片叠底与滤色都是单向的，纯白纯黑也不例外", () => {
  // 叠底：白也被压成纸色（纸不可能是纯白反光）
  assert.ok(blendChannel(1, 1, "multiply") < 1);
  assert.ok(blendChannel(1, -1, "multiply") < 1);
  // 滤色：黑也能提出亮线（划痕是反光）
  assert.ok(blendChannel(0, 1, "screen") > 0);
  assert.ok(blendChannel(0, -1, "screen") > 0);
});

test("叠加与柔光对中间调有效，纯黑纯白在柔光下不动", () => {
  assert.ok(blendChannel(0.5, 0.5, "overlay") > 0.5);
  assert.ok(blendChannel(0.5, -0.5, "overlay") < 0.5);
  assert.equal(blendChannel(0, 0.8, "softlight"), 0);
  assert.equal(blendChannel(1, 0.8, "softlight"), 1);
  assert.ok(blendChannel(0.5, 0.5, "softlight") > 0.5);
});

test("纹理偏离量在 -1..1 内且不是常数", () => {
  for (const [key] of KINDS) {
    const seen = new Set();
    for (let y = 0; y < 24; y += 1) {
      for (let x = 0; x < 24; x += 1) {
        const d = deviationAt(key, x, y, 1, 5);
        assert.ok(d >= -1 && d <= 1, `${key} ${d}`);
        seen.add(d.toFixed(3));
      }
    }
    assert.ok(seen.size > 3, `${key} 偏离量太单调`);
  }
});

test("none 与未知纹理的偏离量恒为 0", () => {
  assert.equal(deviationAt("none", 3, 4, 1, 5), 0);
  assert.equal(deviationAt("zzz", 3, 4, 1, 5), 0);
});

test("纹理可复现，换种子就换一张", () => {
  const a = deviationAt("paper", 12.5, 7.25, 1, 5);
  const b = deviationAt("paper", 12.5, 7.25, 1, 5);
  const c = deviationAt("paper", 12.5, 7.25, 1, 6);
  assert.equal(a, b);
  assert.notEqual(a, c);
});

test("缩放越大纹理越粗（相邻像素差异变小）", () => {
  const rough = (scale) => {
    let sum = 0;
    for (let x = 0; x < 40; x += 1) {
      sum += Math.abs(deviationAt("frost", x + 1, 3, scale, 5) - deviationAt("frost", x, 3, scale, 5));
    }
    return sum / 40;
  };
  assert.ok(rough(0.4) > rough(3));
});

test("划痕是稀疏的：大部分像素没被划到", () => {
  let zero = 0;
  let total = 0;
  for (let y = 0; y < 60; y += 1) {
    for (let x = 0; x < 60; x += 1) {
      total += 1;
      if (deviationAt("scratch", x, y, 1, 5) === 0) zero += 1;
    }
  }
  assert.ok(zero / total > 0.5, `稀疏度 ${zero}/${total}`);
});

test("纸纹是正负都有的，不是只往一个方向偏", () => {
  let pos = 0;
  let neg = 0;
  for (let y = 0; y < 40; y += 1) {
    for (let x = 0; x < 40; x += 1) {
      const d = deviationAt("paper", x, y, 1, 5);
      if (d > 0.02) pos += 1;
      if (d < -0.02) neg += 1;
    }
  }
  assert.ok(pos > 20 && neg > 20, `${pos}/${neg}`);
});

test("纸纹真的改变了画面", () => {
  const data = solid(32, 32, [128, 128, 128, 255]);
  const r = applyTexture(data, 32, 32, { kind: "paper", strength: 60, scale: 1, blend: "overlay" });
  assert.equal(r.touched, true);
  const s = stats(data);
  assert.ok(s.max - s.min > 6, `起伏 ${s.min}..${s.max}`);
});

test("强度是混合：一半强度只压一半", () => {
  const full = solid(24, 24, [140, 140, 140, 255]);
  const half = solid(24, 24, [140, 140, 140, 255]);
  applyTexture(full, 24, 24, { kind: "paper", strength: 100, scale: 1, blend: "overlay" });
  applyTexture(half, 24, 24, { kind: "paper", strength: 50, scale: 1, blend: "overlay" });
  let dFull = 0;
  let dHalf = 0;
  for (let i = 0; i < full.length; i += 4) {
    dFull += Math.abs(full[i] - 140);
    dHalf += Math.abs(half[i] - 140);
  }
  assert.ok(dFull > dHalf * 1.6, `满 ${dFull} 半 ${dHalf}`);
});

test("透明像素原样保留，alpha 不改", () => {
  const data = solid(16, 16, [10, 20, 30, 0]);
  applyTexture(data, 16, 16, { kind: "canvas", strength: 90, scale: 1, blend: "overlay" });
  for (let i = 0; i < data.length; i += 4) {
    assert.equal(data[i], 10);
    assert.equal(data[i + 1], 20);
    assert.equal(data[i + 2], 30);
    assert.equal(data[i + 3], 0);
  }
});

test("半透明像素也会被压，但 alpha 不变", () => {
  const data = solid(16, 16, [100, 100, 100, 128]);
  applyTexture(data, 16, 16, { kind: "paper", strength: 80, scale: 1, blend: "multiply" });
  let changed = 0;
  for (let i = 0; i < data.length; i += 4) {
    assert.equal(data[i + 3], 128);
    if (data[i] !== 100) changed += 1;
  }
  assert.ok(changed > 40);
});

test("滤色模式让整幅变亮，叠底让整幅变暗", () => {
  for (const [blend, dir] of [["screen", 1], ["multiply", -1]]) {
    const data = solid(24, 24, [110, 110, 110, 255]);
    applyTexture(data, 24, 24, { kind: "frost", strength: 80, scale: 1, blend });
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) sum += data[i] - 110;
    assert.equal(Math.sign(sum), dir, `${blend} ${sum}`);
  }
});

test("同参数两次结果一致", () => {
  const a = solid(20, 20, [77, 88, 99, 255]);
  const b = solid(20, 20, [77, 88, 99, 255]);
  const cfg = { kind: "canvas", strength: 70, scale: 1.2, blend: "softlight", seed: 9 };
  applyTexture(a, 20, 20, cfg);
  applyTexture(b, 20, 20, cfg);
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("五套预设都合法，除 none 外都真的改像素", () => {
  for (const p of PRESETS) {
    const o = normalize(p);
    assert.ok(BLENDS.some(([k]) => k === o.blend), `${p.kind} 的混合模式`);
    const data = solid(24, 24, [128, 128, 128, 255]);
    const r = applyTexture(data, 24, 24, p);
    if (p.kind === "none") {
      assert.equal(r.touched, false);
    } else {
      assert.equal(r.touched, true);
      assert.ok(stats(data).max !== stats(data).min || data[0] !== 128, `${p.kind} 没改`);
    }
  }
});

test("预设是副本，改一份不影响下一次", () => {
  const a = presetOf("paper");
  a.strength = 0;
  assert.ok(presetOf("paper").strength > 0);
});

test("未知预设键返回 null", () => {
  assert.equal(presetOf("nope"), null);
});

test("1×1 与空缓冲不崩", () => {
  const one = solid(1, 1, [200, 100, 50, 255]);
  assert.equal(applyTexture(one, 1, 1, { kind: "paper", strength: 50, scale: 1 }).touched, true);
  const empty = new Uint8ClampedArray(0);
  assert.equal(applyTexture(empty, 0, 0, { kind: "paper", strength: 50, scale: 1 }).touched, true);
});

test("返回所用纹理名", () => {
  const data = solid(8, 8, [50, 50, 50, 255]);
  assert.equal(applyTexture(data, 8, 8, { kind: "canvas", strength: 30, scale: 1 }).kind, "canvas");
  assert.equal(applyTexture(data, 8, 8, { kind: "none", strength: 30 }).kind, "none");
});
