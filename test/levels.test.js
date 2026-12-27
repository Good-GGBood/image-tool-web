import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  CHANNELS,
  PRESETS,
  MIN_GAMMA,
  MAX_GAMMA,
  entryOf,
  normalize,
  isIdentity,
  presetOf,
  buildLut,
  levels,
  autoEntry,
} from "../src/core/levels.js";

/** 造一张 RGBA 图：fn(x,y) 返回 [r,g,b]，alpha 一律 255。 */
function make(w, h, fn) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b] = fn(x, y);
      const i = (y * w + x) * 4;
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = 255;
    }
  }
  return d;
}

const px = (d, x, y, w) => {
  const i = (y * w + x) * 4;
  return [d[i], d[i + 1], d[i + 2]];
};

test("默认参数什么都不改", () => {
  const d = make(4, 4, (x, y) => [x * 60, y * 60, 128]);
  const before = Uint8ClampedArray.from(d);
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(levels(d, 4, 4, DEFAULT).touched, false);
  assert.deepEqual(Array.from(d), Array.from(before));
});

test("参数为 0 / null / 缺字段都当没设", () => {
  assert.equal(isIdentity(null), true);
  assert.equal(isIdentity({}), true);
  const e = entryOf({ black: null, white: undefined, gamma: "" });
  assert.deepEqual(e, { black: 0, white: 255, gamma: 1 });
});

test("黑场白场夹回合法范围，白场至少比黑场大 1", () => {
  assert.deepEqual(entryOf({ black: -40, white: 400, gamma: 2 }), { black: 0, white: 255, gamma: 2 });
  // 白场被黑场顶上去
  assert.deepEqual(entryOf({ black: 200, white: 120, gamma: 1 }), { black: 200, white: 201, gamma: 1 });
  // 黑场不能到 255，否则白场没有位置
  assert.deepEqual(entryOf({ black: 999, white: 999, gamma: 1 }), { black: 254, white: 255, gamma: 1 });
});

test("gamma 夹回区间", () => {
  assert.equal(entryOf({ gamma: 0.001 }).gamma, MIN_GAMMA);
  assert.equal(entryOf({ gamma: 99 }).gamma, MAX_GAMMA);
  assert.equal(entryOf({ gamma: "abc" }).gamma, 1);
});

test("normalize 补齐四个通道", () => {
  const n = normalize({ rgb: { black: 10, white: 200 } });
  assert.deepEqual(Object.keys(n), CHANNELS);
  assert.deepEqual(n.rgb, { black: 10, white: 200, gamma: 1 });
  assert.deepEqual(n.r, { black: 0, white: 255, gamma: 1 });
});

test("查找表把黑场压到 0、白场抬到 255，中间线性", () => {
  const lut = buildLut({ black: 50, white: 200, gamma: 1 });
  assert.equal(lut[0], 0);
  assert.equal(lut[50], 0);
  assert.equal(lut[200], 255);
  assert.equal(lut[255], 255);
  // 中间点 (125 - 50) / 150 = 0.5 → 128
  assert.equal(lut[125], 128);
});

test("gamma 大于 1 提亮中间调，小于 1 压暗，两端不动", () => {
  const up = buildLut({ black: 0, white: 255, gamma: 2 });
  const down = buildLut({ black: 0, white: 255, gamma: 0.5 });
  assert.equal(up[0], 0);
  assert.equal(up[255], 255);
  assert.equal(down[0], 0);
  assert.equal(down[255], 255);
  assert.ok(up[128] > 180, `提亮后中点应明显更亮，实际 ${up[128]}`);
  assert.ok(down[128] < 80, `压暗后中点应明显更暗，实际 ${down[128]}`);
});

test("黑场白场把动态范围拉满", () => {
  // 只有 60..200 这一段有内容
  const d = make(4, 4, (x) => [60 + x * 40, 60 + x * 40, 60 + x * 40]);
  levels(d, 4, 4, { rgb: { black: 60, white: 180 } });
  assert.deepEqual(px(d, 0, 0, 4), [0, 0, 0]);
  assert.deepEqual(px(d, 3, 0, 4), [255, 255, 255]);
});

test("分通道色阶能校色偏：蓝通道单独拉一次", () => {
  // 蓝通道只到 128，红绿占满 → 画面偏黄
  const d = make(2, 1, (x) => [255, 255, x === 0 ? 0 : 128]);
  levels(d, 2, 1, { b: { black: 0, white: 128 } });
  assert.deepEqual(px(d, 1, 0, 2), [255, 255, 255]);
});

test("分通道先于主通道：主通道按校色后的值再定调", () => {
  // 挑一组"换顺序结果不同"的参数：蓝通道白场 128（拉伸一倍）+ 主通道 gamma 2（提亮中间调）
  //   先校色再定调：64 →(×2) 128 →(gamma 2) 181
  //   先定调再校色：64 →(gamma 2) 128 →(×2) 255
  // 两者差得远，顺序写反就会被这条抓住。
  const d = make(1, 1, () => [0, 0, 64]);
  levels(d, 1, 1, { rgb: { gamma: 2 }, b: { black: 0, white: 128 } });
  assert.deepEqual(px(d, 0, 0, 1), [0, 0, 181]);
});

test("透明像素一个都不碰", () => {
  const d = new Uint8ClampedArray(4 * 4);
  // 全透明，RGB 随便写
  d[2] = 90;
  levels(d, 1, 1, { rgb: { black: 10, white: 200 } });
  assert.equal(d[2], 90);
});

test("alpha 不变", () => {
  const d = make(2, 1, () => [100, 100, 100]);
  d[3] = 33;
  d[7] = 200;
  levels(d, 2, 1, { rgb: { black: 20, white: 220 } });
  assert.equal(d[3], 33);
  assert.equal(d[7], 200);
});

test("强度不随图大小变：同一颜色在任何尺寸下结果一致", () => {
  const a = make(1, 1, () => [77, 88, 99]);
  const b = make(300, 200, () => [77, 88, 99]);
  const opts = { rgb: { black: 10, white: 240, gamma: 1.3 } };
  levels(a, 1, 1, opts);
  levels(b, 300, 200, opts);
  assert.deepEqual(px(a, 0, 0, 1), px(b, 150, 100, 300));
  assert.notDeepEqual(px(b, 150, 100, 300), [77, 88, 99]);
});

test("五条预设都合法，除不调以外都真的改动画面", () => {
  assert.equal(PRESETS.length, 5);
  const keys = PRESETS.map((p) => p.key);
  assert.deepEqual(keys, ["none", "punch", "lift", "crush", "fade"]);
  for (const p of PRESETS) {
    const o = normalize({ rgb: p.rgb });
    assert.equal(o.rgb.black < o.rgb.white, true, `${p.key} 的黑场必须小于白场`);
    const d = make(2, 1, () => [128, 128, 128]);
    const before = px(d, 0, 0, 2);
    const touched = levels(d, 2, 1, { rgb: p.rgb }).touched;
    if (p.key === "none") {
      assert.equal(touched, false);
      assert.deepEqual(px(d, 0, 0, 2), before);
    } else {
      assert.equal(touched, true);
      assert.notDeepEqual(px(d, 0, 0, 2), before, `${p.key} 应该改变中灰`);
    }
  }
});

test("预设只动主通道，分通道留原样", () => {
  const p = presetOf("punch");
  assert.equal(p.rgb.black, 26);
  assert.equal("r" in p, false);
  assert.equal(presetOf("nope"), null);
});

test("预设是拷贝：改一份不影响下一次", () => {
  const a = presetOf("punch");
  a.rgb.black = 200;
  assert.equal(presetOf("punch").rgb.black, 26);
});

test("自动色阶按分位把两头切掉，纯色图不动", () => {
  // 一张 10×10：90 个 100，5 个 20，5 个 220
  const d = new Uint8ClampedArray(100 * 4);
  for (let i = 0; i < 100; i++) {
    const v = i < 5 ? 20 : i < 95 ? 100 : 220;
    d[i * 4] = v;
    d[i * 4 + 1] = v;
    d[i * 4 + 2] = v;
    d[i * 4 + 3] = 255;
  }
  const auto = autoEntry(d, 10, 10, 0.05);
  assert.ok(auto.rgb.black >= 20 && auto.rgb.black <= 100, `黑场 ${auto.rgb.black}`);
  assert.ok(auto.rgb.white >= 100 && auto.rgb.white <= 220, `白场 ${auto.rgb.white}`);
  assert.equal(auto.rgb.black < auto.rgb.white, true);
  // 纯色：黑白场贴在一起，回落恒等
  const flat = make(8, 8, () => [77, 77, 77]);
  const same = autoEntry(flat, 8, 8, 0.05);
  assert.deepEqual(same.rgb, { black: 0, white: 255, gamma: 1 });
});

test("自动色阶能把偏黄的图校回中性", () => {
  // 蓝通道只到 128，红绿满 → 拉完之后三通道范围一致
  const d = make(20, 20, (x) => [x * 12, x * 12, Math.min(128, x * 12)]);
  const auto = autoEntry(d, 20, 20, 0.01);
  assert.ok(auto.b.white < auto.g.white, `蓝通道白场 ${auto.b.white} 应低于绿 ${auto.g.white}`);
});

test("零尺寸与 1×1 不崩", () => {
  assert.equal(levels(new Uint8ClampedArray(0), 0, 0, { rgb: { black: 10 } }).touched, false);
  const d = make(1, 1, () => [90, 90, 90]);
  assert.equal(levels(d, 1, 1, { rgb: { black: 40, white: 200 } }).touched, true);
  // (90 - 40) / 160 = 0.3125 → 80
  assert.deepEqual(px(d, 0, 0, 1), [80, 80, 80]);
});

test("同一份参数跑两次，结果逐字节一致", () => {
  const a = make(30, 20, (x, y) => [(x * 7) % 256, (y * 11) % 256, (x + y) % 256]);
  const b = Uint8ClampedArray.from(a);
  const opts = { rgb: { black: 12, white: 240, gamma: 1.25 }, r: { gamma: 0.9 } };
  levels(a, 30, 20, opts);
  levels(b, 30, 20, opts);
  assert.deepEqual(Array.from(a), Array.from(b));
});
