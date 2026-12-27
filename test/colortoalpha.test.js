import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT,
  cornerColor,
  normalize,
  isIdentity,
  keyOf,
  difference,
  colorToAlpha,
  describe,
} from "../src/core/colortoalpha.js";

/** 造一张图：fn(x, y) 给 [r,g,b,a]。 */
function make(w, h, fn) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const p = (y * w + x) * 4;
      const [r, g, b, a = 255] = fn(x, y);
      data[p] = r;
      data[p + 1] = g;
      data[p + 2] = b;
      data[p + 3] = a;
    }
  }
  return data;
}

const px = (data, i) => [data[i * 4], data[i * 4 + 1], data[i * 4 + 2], data[i * 4 + 3]];

/** 按 alpha 合成到底色上 —— 「转透明之后放到白纸上还长得一样」就靠它验。 */
function composite(rgba, key) {
  const a = rgba[3] / 255;
  return [0, 1, 2].map((k) => Math.round(a * rgba[k] + (1 - a) * key[k]));
}

/** 一块白底 + 中间一块红。100×100，四角干净。 */
function logo() {
  return make(100, 100, (x, y) => {
    const dx = x - 50;
    const dy = y - 50;
    return dx * dx + dy * dy < 400 ? [200, 30, 40] : [255, 255, 255];
  });
}

/** 白底 + 红色，沿 x 方向做出半透明渐变：alpha 从 0 到 1。 */
function ramp() {
  return make(256, 4, (x) => {
    const t = x / 255; // 混合系数：0=纯白，1=纯红
    return [Math.round(255 * (1 - t) + 200 * t), Math.round(255 * (1 - t) + 30 * t), Math.round(255 * (1 - t) + 40 * t)];
  });
}

test("默认强度 0：一个字节都不改", () => {
  const data = logo();
  const copy = data.slice();
  const r = colorToAlpha(data, 100, 100, DEFAULT);
  assert.equal(r.touched, false);
  assert.deepEqual(Array.from(data), Array.from(copy));
});

test("强度也给了、但只有 0.4：仍然算没开", () => {
  assert.equal(isIdentity({ amount: 0.4 }), true);
  assert.equal(isIdentity({ amount: 100 }), false);
});

test("白底转透明：白底清成透明，红块解出来之后放回白纸上还是原来的红", () => {
  const data = logo();
  const r = colorToAlpha(data, 100, 100, { amount: 100, color: "#ffffff" });
  assert.equal(r.touched, true);
  assert.deepEqual(r.key, [255, 255, 255]);
  assert.equal(px(data, 0)[3], 0, "左上角那片白底应该透明了");
  assert.ok(r.cleared > 8600, `白底该清掉一大片，实际 ${r.cleared}`);

  // 红块 (200,30,40) 在白底上，解出来不是「原样不透明」，而是「更深的红 + 88% 不透明」——
  // 因为绿通道离白纸只有 30，按「往黑的方向还剩多少」归一化，它只能被解释成 88% 的混合。
  // 这不是算错：合成回白纸必须等于原像素，这才是硬判据。
  const out = px(data, 50 * 100 + 50);
  assert.equal(out[3], 225, `红块的 alpha 实际 ${out[3]}`);
  assert.deepEqual(out.slice(0, 3), [193, 0, 11], "解出来的原色更深");
  assert.deepEqual(composite(out, [255, 255, 255]), [200, 30, 40], "合成回白底必须等于原像素");
});

test("饱和色被判成半透明：这是「取最大距离」的代价，靠不透明阈值换回来", () => {
  const data = make(1, 1, () => [200, 30, 40]);
  colorToAlpha(data, 1, 1, { amount: 100, color: "#ffffff" });
  assert.equal(px(data, 0)[3], 225);
  // 把不透明阈值压到 88 以下，同一个红块就变成完全不透明（代价是边缘那圈也一起变实）
  const hard = make(1, 1, () => [200, 30, 40]);
  colorToAlpha(hard, 1, 1, { amount: 100, color: "#ffffff", opaque: 80 });
  assert.deepEqual(px(hard, 0), [200, 30, 40, 255], "这时候既不反解也不压 alpha");
});

test("反解正确：半透明混色能还原出原色，合成回白底等于原像素", () => {
  // 目标：纯蓝 (0,0,255) 以 50% 盖在白纸上 → (128,128,255)。
  const data = make(2, 1, () => [128, 128, 255]);
  const r = colorToAlpha(data, 2, 1, { amount: 100, color: "#ffffff" });
  assert.deepEqual(r.key, [255, 255, 255]);
  const out = px(data, 0);
  assert.equal(out[3], 127, `alpha 应该解回一半（127/255），实际 ${out[3]}`);
  assert.deepEqual(out.slice(0, 3), [0, 0, 255], "底色要被减掉，剩下的才是原色");
  const back = composite(out, [255, 255, 255]);
  assert.deepEqual(back, [128, 128, 255], `合成回白底应该等于原像素，实际 ${back}`);
  // 换个底：放到黑纸上就不该还是白的。
  const onBlack = composite(out, [0, 0, 0]);
  assert.deepEqual(onBlack, [0, 0, 127]);
});

test("整条渐变都对得上：每一格还原后合成回去，和原像素差不超过 1", () => {
  const before = ramp();
  const data = ramp();
  colorToAlpha(data, 256, 4, { amount: 100, color: "#ffffff" });
  let worst = 0;
  for (let i = 0; i < 256; i += 1) {
    const orig = px(before, i);
    const back = composite(px(data, i), [255, 255, 255]);
    for (let k = 0; k < 3; k += 1) worst = Math.max(worst, Math.abs(back[k] - orig[k]));
  }
  assert.ok(worst <= 1, `最大偏差 ${worst} 超过 1 级`);
});

test("前景纯色完全不动：离底色够远就是 1", () => {
  const data = make(2, 1, () => [0, 0, 0]);
  colorToAlpha(data, 2, 1, { amount: 100, color: "#ffffff" });
  assert.deepEqual(px(data, 0), [0, 0, 0, 255]);
  assert.deepEqual(px(data, 1), [0, 0, 0, 255]);
});

test("黑底不炸：除以 K 的方向被分支关死了，纯黑透明、纯白不动", () => {
  const data = make(2, 1, (x) => (x === 0 ? [0, 0, 0] : [255, 255, 255]));
  colorToAlpha(data, 2, 1, { amount: 100, color: "#000000" });
  assert.deepEqual(px(data, 0), [0, 0, 0, 0], "纯黑底应该清掉");
  assert.deepEqual(px(data, 1), [255, 255, 255, 255], "纯白是前景，不该动");
});

test("灰底会把同灰度的前景一起吃 —— 已知限制，不是 bug", () => {
  const data = make(2, 1, () => [128, 128, 128]);
  colorToAlpha(data, 2, 1, { amount: 100, color: "#808080" });
  assert.equal(px(data, 0)[3], 0, "距离 0，全清");
});

test("透明阈值抬高：只剩一点点底色的边缘也被直接清掉", () => {
  const data = ramp();
  const r = colorToAlpha(data, 256, 4, { amount: 100, color: "#ffffff", transparent: 20 });
  // 前 20% 的渐变（离白纸最近的那段）alpha 应该是 0
  for (let x = 0; x <= 50; x += 1) {
    assert.equal(px(data, x)[3], 0, `x=${x} 该被清掉`);
  }
  assert.ok(r.cleared >= 51 * 4);
});

test("不透明阈值压低：中间调被强行做实，反解就不再做减法", () => {
  const data = ramp();
  const r = colorToAlpha(data, 256, 4, { amount: 100, color: "#ffffff", opaque: 60 });
  // 距离 ≥ 0.6 的地方 alpha 直接给满
  const far = 250;
  assert.equal(px(data, far)[3], 255);
  // 中间调（距离 0.6 以内）还是渐变的
  const near = 100;
  assert.ok(px(data, near)[3] > 0 && px(data, near)[3] < 255, `x=${near} 应该还是半透明，实际 ${px(data, near)[3]}`);
  assert.ok(r.soft > 0);
});

test("两个阈值打架时自动拉开，不出 NaN、不出除零", () => {
  const o = normalize({ amount: 100, transparent: 100, opaque: 20 });
  assert.equal(o.transparent, 0.99);
  assert.equal(o.opaque, 1);
  assert.ok(o.opaque > o.transparent);
  const data = make(2, 1, (x) => (x === 0 ? [255, 255, 255] : [10, 20, 30]));
  colorToAlpha(data, 2, 1, { amount: 100, color: "#ffffff", transparent: 60, opaque: 40 });
  assert.deepEqual(px(data, 0), [255, 255, 255, 0], "白底距离 0，落在透明阈值以内");
  assert.deepEqual(px(data, 1), [10, 20, 30, 255], "深色距离 0.96，超出被拉开的 0.61，原样留着");
});

test("已经有 alpha 的像素：只往下压，不会凭空变实", () => {
  const data = make(2, 1, (x) => (x === 0 ? [255, 255, 255, 0] : [128, 128, 255, 64]));
  colorToAlpha(data, 2, 1, { amount: 100, color: "#ffffff" });
  assert.deepEqual(px(data, 0), [255, 255, 255, 0], "本来就全透明的，不动");
  assert.equal(px(data, 1)[3], Math.round(64 * 0.498), "原来的 64 要乘上去");
});

test("强度 50：反解照做，只把不透明度收一半 —— 背景只淡掉一半", () => {
  const full = make(2, 1, () => [128, 128, 255]);
  const half = make(2, 1, () => [128, 128, 255]);
  colorToAlpha(full, 2, 1, { amount: 100, color: "#ffffff" });
  colorToAlpha(half, 2, 1, { amount: 50, color: "#ffffff" });
  assert.deepEqual(px(half, 0).slice(0, 3), px(full, 0).slice(0, 3), "RGB 那一步跟强度无关");
  assert.equal(px(half, 0)[3], Math.round(px(full, 0)[3] / 2), "alpha 只有一半");
});

test("四角取中位数：中间的内容不该影响底色，一个杂点也不该", () => {
  const data = logo();
  // 在左上角 5×5 方块里塞一个纯黑杂点
  data[0] = 0;
  data[1] = 0;
  data[2] = 0;
  assert.deepEqual(cornerColor(data, 100, 100), [255, 255, 255]);
});

test("四角取样能扛住渐变：四角亮度不同的底色按中位数走", () => {
  const data = make(60, 60, (x) => (x % 2 ? [250, 250, 250] : [255, 255, 250]));
  const k = cornerColor(data, 60, 60);
  assert.ok(k[0] >= 250 && k[0] <= 255, `R 实际 ${k[0]}`);
  assert.ok(k[2] >= 250 && k[2] <= 255, `B 实际 ${k[2]}`);
});

test("全透明的图没有底色可谈：回白色，也不炸", () => {
  const data = make(10, 10, () => [10, 200, 60, 0]);
  assert.deepEqual(cornerColor(data, 10, 10), [255, 255, 255]);
});

test("留空 = 自动取四角；给了颜色就按给的算", () => {
  const data = make(50, 50, () => [255, 255, 255]);
  assert.deepEqual(keyOf({ color: "" }, data, 50, 50), [255, 255, 255]);
  assert.deepEqual(keyOf({ color: "#123456" }, data, 50, 50), [0x12, 0x34, 0x56]);
  // 认不出来的写法当没给，退回自动
  assert.deepEqual(keyOf({ color: "not a color" }, data, 50, 50), [255, 255, 255]);
});

test("内联的算式和导出的参照实现算出同一个数（两套实现对拍）", () => {
  // 造一批颜色，逐个数：`difference()` 是参照，循环里是内联的那份。
  const key = [37, 200, 90];
  let bad = 0;
  for (let r = 0; r < 256; r += 17) {
    for (let g = 0; g < 256; g += 23) {
      for (let b = 0; b < 256; b += 29) {
        const data = new Uint8ClampedArray([r, g, b, 255]);
        // 用「透明阈值顶到 99、不透明阈值 100」把 a 逼成一个纯测量：a = far*100 附近
        const viaLoop = (() => {
          const d = new Uint8ClampedArray([r, g, b, 255]);
          colorToAlpha(d, 1, 1, { amount: 100, color: `#${key.map((v) => v.toString(16).padStart(2, "0")).join("")}`, opaque: 100 });
          return d[3] / 255;
        })();
        const viaRef = difference(r, g, b, key);
        // 循环里 a=far（transparent 0, opaque 1），输出 alpha = 255*far
        if (Math.abs(Math.round(viaRef * 255) - viaLoop * 255) > 1.5) bad += 1;
        assert.equal(data[3], 255);
      }
    }
  }
  assert.equal(bad, 0, `${bad} 个颜色对不上`);
});

test("describe 的文案跟着参数走", () => {
  assert.match(describe({ amount: 0 }), /强度 0/);
  assert.match(describe({ amount: 100 }), /自动/);
  assert.match(describe({ amount: 100, color: "#ffffff" }), /#ffffff/);
  assert.match(describe({ amount: 60, transparent: 10, opaque: 80 }), /60% · 门限 10%–80%/);
});

test("1×1 的图也不炸；数据长度不够时直接说没动", () => {
  const one = new Uint8ClampedArray([255, 255, 255, 255]);
  const r = colorToAlpha(one, 1, 1, { amount: 100 });
  assert.equal(r.touched, true);
  assert.equal(one[3], 0);
  const short = new Uint8ClampedArray([255, 255, 255, 255]);
  assert.equal(colorToAlpha(short, 2, 2, { amount: 100 }).touched, false);
  assert.equal(colorToAlpha(one, 0, 0, { amount: 100 }).touched, false);
});

test("性能：1000×1000 白底红块，转一遍不超过 500 ms", () => {
  const data = make(1000, 1000, (x, y) => {
    const dx = x - 500;
    const dy = y - 500;
    return dx * dx + dy * dy < 40000 ? [200, 30, 40] : [255, 255, 255];
  });
  const t0 = process.hrtime.bigint();
  colorToAlpha(data, 1000, 1000, { amount: 100, color: "#ffffff" });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(ms < 500, `100 万像素跑了 ${ms.toFixed(1)} ms`);
});
