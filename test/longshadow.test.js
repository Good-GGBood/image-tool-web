import test from "node:test";
import assert from "node:assert/strict";

import { COLORS, DEFAULT, PRESETS, SOURCES, isIdentity, longShadow, maskFrom, normalize, presetOf, spread } from "../src/core/longshadow.js";

/** w×h 的纯色图；dots 里给出 (x,y) 就画成不透明深色主体，其余透明。 */
function canvas(w, h, { bg = [255, 255, 255, 255], dots = [], dot = [0, 0, 0, 255] } = {}) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = bg[0];
    data[i + 1] = bg[1];
    data[i + 2] = bg[2];
    data[i + 3] = bg[3];
  }
  for (const [x, y] of dots) {
    const p = (y * w + x) * 4;
    data[p] = dot[0];
    data[p + 1] = dot[1];
    data[p + 2] = dot[2];
    data[p + 3] = dot[3];
  }
  return data;
}

const at = (data, w, x, y) => {
  const p = (y * w + x) * 4;
  return [data[p], data[p + 1], data[p + 2], data[p + 3]];
};

/** 朴素实现：一步一步往前叠，用来验证倍增的结果。 */
function naiveSpread(mask, w, h, dx, dy, steps) {
  const out = mask.slice();
  for (let t = 1; t < steps; t++) {
    const ox = Math.round(dx * t);
    const oy = Math.round(dy * t);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const sx = x - ox;
        const sy = y - oy;
        if (sx < 0 || sy < 0 || sx >= w || sy >= h) continue;
        if (mask[sy * w + sx]) out[y * w + x] = 1;
      }
    }
  }
  return out;
}

test("normalize 夹住所有参数，坏值退回默认", () => {
  const a = normalize({ angle: -90, length: 999, opacity: 3, feather: 99, gap: 999, threshold: -5 });
  assert.equal(a.angle, 270);
  assert.equal(a.length, 100);
  assert.equal(a.opacity, 1);
  assert.equal(a.feather, 24);
  assert.equal(a.gap, 40);
  assert.equal(a.threshold, 0);

  const b = normalize({ angle: "", length: null, opacity: undefined, color: "red", from: "wat" });
  assert.equal(b.angle, DEFAULT.angle);
  assert.equal(b.length, DEFAULT.length);
  assert.equal(b.opacity, DEFAULT.opacity);
  assert.equal(b.color, DEFAULT.color);
  assert.equal(b.from, "alpha");
});

test("两种主体识别方式与阈值", () => {
  assert.deepEqual(SOURCES.map((s) => s[0]), ["alpha", "luma"]);
  const w = 4;
  const h = 1;
  const data = canvas(w, h, { dots: [[1, 0], [2, 0]] }); // 白底 + 两个黑点
  const byLuma = maskFrom(data, w, h, { from: "luma", threshold: 128 });
  assert.deepEqual([...byLuma], [0, 1, 1, 0]);
  const byAlpha = maskFrom(data, w, h, { from: "alpha", threshold: 128 });
  assert.deepEqual([...byAlpha], [1, 1, 1, 1]); // 白底也是不透明的，全是主体
});

test("强度或长度为 0 时什么都不做", () => {
  assert.equal(isIdentity(null), true);
  assert.equal(isIdentity({}), true); // 默认强度是 0，等于没开
  assert.equal(isIdentity({ opacity: 0.5, length: 0 }), true);
  assert.equal(isIdentity({ opacity: 0, length: 50 }), true);
  assert.equal(isIdentity({ opacity: 0.5, length: 20 }), false);
});

test("空图、零尺寸、没有主体都不动", () => {
  const data = canvas(4, 4, { bg: [0, 0, 0, 0] });
  const r = longShadow(data, 4, 4, { opacity: 0.6, length: 40, from: "alpha" });
  assert.equal(r.touched, false);
  assert.equal(r.pixels, 0);
  assert.equal(longShadow(new Uint8ClampedArray(4), 4, 4, { opacity: 0.6, length: 40 }).touched, false);
  assert.equal(longShadow(new Uint8ClampedArray(0), 0, 0, { opacity: 0.6, length: 40 }).touched, false);
});

test("倍增铺开的结果与一步一步叠一致", () => {
  const w = 9;
  const h = 7;
  const mask = new Uint8Array(w * h);
  mask[2 * w + 3] = 1;
  mask[4 * w + 5] = 1;
  const build = (angle, steps) => {
    const rad = (angle * Math.PI) / 180;
    const dx = Math.cos(rad);
    const dy = Math.sin(rad);
    return {
      fast: spread(mask, w, h, dx, dy, steps),
      slow: naiveSpread(mask, w, h, dx, dy, steps),
    };
  };
  // 轴对齐时每步都是整数，必须逐像素一致
  for (const angle of [0, 90, 180, 270]) {
    for (const steps of [1, 2, 3, 5, 8, 13, 17]) {
      const { fast, slow } = build(angle, steps);
      assert.deepEqual([...fast], [...slow], `angle ${angle} steps ${steps}`);
    }
  }
  // 斜角每步要四舍五入，倍增与逐步的取整位置不同，允许零星一两像素的差
  for (const angle of [33, 135, 200, 315]) {
    for (const steps of [5, 8, 13, 17]) {
      const { fast, slow } = build(angle, steps);
      let diff = 0;
      let total = 0;
      for (let i = 0; i < fast.length; i++) {
        if (slow[i]) total++;
        if (fast[i] !== slow[i]) diff++;
      }
      assert.ok(diff <= Math.max(2, total * 0.06), `angle ${angle} steps ${steps} diff ${diff}/${total}`);
    }
  }
});

test("默认 45° 往右下铺，主体本身不被压暗", () => {
  const w = 9;
  const h = 9;
  const data = canvas(w, h, { bg: [255, 255, 255, 255], dots: [[1, 1]] });
  const r = longShadow(data, w, h, { from: "luma", threshold: 128, angle: 45, length: 40, opacity: 1, feather: 0 });
  assert.equal(r.touched, true);
  assert.deepEqual(at(data, w, 1, 1), [0, 0, 0, 255]); // 主体原样
  assert.equal(at(data, w, 3, 3)[0] < 40, true); // 右下是影子
  assert.equal(at(data, w, 0, 7)[0], 255); // 左下不该有
  assert.deepEqual(at(data, w, 0, 0), [255, 255, 255, 255]);
});

test("换个角度影子就换个方向", () => {
  const build = (angle) => {
    const data = canvas(9, 9, { dots: [[5, 5]] });
    longShadow(data, 9, 9, { from: "luma", threshold: 128, angle, length: 90, opacity: 1, feather: 0 });
    return data;
  };
  const right = build(0);
  const left = build(180);
  assert.equal(at(right, 9, 8, 5)[0] < 60, true); // 0° 往右
  assert.equal(at(right, 9, 2, 5)[0], 255);
  assert.equal(at(left, 9, 1, 5)[0] < 60, true); // 180° 往左
  assert.equal(at(left, 9, 8, 5)[0], 255);
});

test("长度越长影子伸得越远", () => {
  const reach = (length) => {
    const w = 40;
    const h = 12;
    const data = canvas(w, h, { dots: [[1, 6]] });
    longShadow(data, w, h, { from: "luma", threshold: 128, angle: 0, length, opacity: 1, feather: 0 });
    let far = 0;
    for (let x = 0; x < w; x++) if (at(data, w, x, 6)[0] < 200) far = x;
    return far;
  };
  assert.equal(reach(10) < reach(30), true);
  assert.equal(reach(30) < reach(60), true);
});

test("gap 把影子推离主体，主体附近留出空隙", () => {
  const w = 30;
  const h = 10;
  const data = canvas(w, h, { dots: [[2, 5]] });
  longShadow(data, w, h, { from: "luma", threshold: 128, angle: 0, length: 50, opacity: 1, gap: 30, feather: 0 });
  assert.deepEqual(at(data, w, 3, 5), [255, 255, 255, 255]); // 紧邻主体处是空的
  assert.equal(at(data, w, 6, 5)[0] < 60, true); // 更远处才有影子
});

test("羽化把硬边摊成过渡带", () => {
  const hard = canvas(30, 12, { dots: [[2, 6]] });
  const soft = canvas(30, 12, { dots: [[2, 6]] });
  longShadow(hard, 30, 12, { from: "luma", threshold: 128, angle: 0, length: 50, opacity: 1, feather: 0 });
  longShadow(soft, 30, 12, { from: "luma", threshold: 128, angle: 0, length: 50, opacity: 1, feather: 9 });
  const mid = (data) => {
    let n = 0;
    for (let x = 0; x < 30; x++) {
      const v = at(data, 30, x, 6)[0];
      if (v > 30 && v < 240) n++;
    }
    return n;
  };
  assert.equal(mid(hard), 0);
  assert.equal(mid(soft) > 2, true);
});

test("影子颜色与不透明度都起作用", () => {
  const base = canvas(20, 10, { dots: [[1, 5]] });
  const dark = canvas(20, 10, { dots: [[1, 5]] });
  const soft = canvas(20, 10, { dots: [[1, 5]] });
  const red = canvas(20, 10, { dots: [[1, 5]] });
  longShadow(dark, 20, 10, { from: "luma", threshold: 128, angle: 0, length: 40, opacity: 1, feather: 0, color: "#000000" });
  longShadow(soft, 20, 10, { from: "luma", threshold: 128, angle: 0, length: 40, opacity: 0.4, feather: 0, color: "#000000" });
  longShadow(red, 20, 10, { from: "luma", threshold: 128, angle: 0, length: 40, opacity: 1, feather: 0, color: "#ff0000" });
  const far = 4;
  assert.equal(at(dark, 20, far, 5)[0] < 20, true);
  assert.equal(at(soft, 20, far, 5)[0] > at(dark, 20, far, 5)[0], true);
  assert.equal(at(red, 20, far, 5)[0], 255); // 红影子不动红通道
  assert.equal(at(red, 20, far, 5)[1] < 20, true);
  assert.equal(base[0], 255);
});

test("透明底会长出带透明度的影子", () => {
  const data = canvas(16, 8, { bg: [0, 0, 0, 0], dots: [[1, 4]] });
  const r = longShadow(data, 16, 8, { from: "alpha", threshold: 128, angle: 0, length: 50, opacity: 0.6, feather: 0 });
  assert.equal(r.pixels > 0, true);
  const shadow = at(data, 16, 5, 4);
  assert.equal(shadow[0], 0);
  assert.equal(shadow[3] > 0, true); // 影子带上了 alpha
  assert.equal(shadow[3] <= 170, true); // 但半透明，不是实心黑块
});

test("COLORS 全是合法颜色，白影子只压不染色", () => {
  assert.equal(COLORS.length, 6);
  for (const c of COLORS) assert.match(c, /^#[0-9a-f]{6}$/i);
  const data = canvas(12, 6, { dots: [[1, 3]] });
  longShadow(data, 12, 6, { from: "luma", threshold: 128, angle: 0, length: 40, opacity: 1, feather: 0, color: "#ffffff" });
  assert.equal(at(data, 12, 8, 3)[0], 255); // 白影子不压亮部，什么也没发生
});

test("1×1 与全幅都是主体时不崩", () => {
  const one = new Uint8ClampedArray([0, 0, 0, 255]);
  const r1 = longShadow(one, 1, 1, { opacity: 1, length: 40, from: "alpha" });
  assert.equal(r1.pixels, 0);
  const solid = canvas(6, 6, { bg: [10, 10, 10, 255] });
  const r2 = longShadow(solid, 6, 6, { opacity: 1, length: 40, from: "alpha" });
  assert.equal(r2.pixels, 0); // 没有背景，影子无处可去
});

test("同一组参数跑两次得到一样的结果", () => {
  const opts = { from: "luma", threshold: 128, angle: 33, length: 44, opacity: 0.6, feather: 5 };
  const a = canvas(24, 18, { dots: [[6, 5], [9, 8]] });
  const b = canvas(24, 18, { dots: [[6, 5], [9, 8]] });
  longShadow(a, 24, 18, opts);
  longShadow(b, 24, 18, opts);
  assert.deepEqual([...a], [...b]);
});

test("五档预设都真的会画影子，参数在合法范围内", () => {
  assert.equal(PRESETS.length, 5);
  for (const p of PRESETS) {
    const key = p.key;
    assert.equal(typeof p.label, "string");
    const opts = presetOf(key);
    assert.ok(opts, key);
    assert.equal(isIdentity(opts), false, `${key} 应该是会出影子的`);
    const { key: _key, label: _label, ...params } = opts;
    assert.deepEqual(normalize(params), params);
    const data = canvas(20, 14, { dots: [[4, 3]] });
    const r = longShadow(data, 20, 14, { ...opts, from: "luma" });
    assert.ok(r.pixels > 0, `${key} 一个像素都没动`);
    let darkest = 255;
    for (let i = 0; i < data.length; i += 4) darkest = Math.min(darkest, data[i]);
    assert.ok(darkest < 240, `${key} 画布上一处都没变暗`);
  }
  assert.equal(presetOf("nope"), null);
  assert.equal(isIdentity({ ...DEFAULT }), true);
});
