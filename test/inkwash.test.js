import test from "node:test";
import assert from "node:assert/strict";

import { DEFAULT, PRESETS, inkWash, isIdentity, normalize } from "../src/core/inkwash.js";

/** 造一张图：fn(x, y) 返回 [r,g,b,a]。 */
function makeImage(w, h, fn) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const at = (y * w + x) * 4;
      const [r, g, b, a = 255] = fn(x, y);
      data[at] = r;
      data[at + 1] = g;
      data[at + 2] = b;
      data[at + 3] = a;
    }
  }
  return data;
}

function luma(data, w, at) {
  const i = at * 4;
  return 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
}

const flat = (v) => (w, h) => makeImage(w, h, () => [v, v, v]);

test("normalize 把越界值与坏值拉回范围", () => {
  const n = normalize({ strength: 999, ink: -5, bleed: 120, bone: "x", paper: null, blank: 2, color: "" });
  assert.equal(n.strength, 100);
  assert.equal(n.ink, 0);
  assert.equal(n.bleed, 100);
  assert.equal(n.bone, DEFAULT.bone);
  assert.equal(n.paper, DEFAULT.paper);
  assert.equal(n.blank, 20); // 留白阈值有 20 的下限：全给墨就不是水墨了
  assert.equal(n.color, DEFAULT.color);
});

test("normalize 里空串当没给，不当 0", () => {
  const n = normalize({ strength: "", ink: "" });
  assert.equal(n.strength, DEFAULT.strength);
  assert.equal(n.ink, DEFAULT.ink);
});

test("isIdentity 只在强度为 0 时为真", () => {
  assert.equal(isIdentity(undefined), true);
  assert.equal(isIdentity({ strength: 0 }), true);
  assert.equal(isIdentity({ strength: 0.4 }), true);
  assert.equal(isIdentity({ strength: 1 }), false);
});

test("数据不足或尺寸非法时不动手", () => {
  assert.equal(inkWash(new Uint8ClampedArray(12), 2, 2, { strength: 80 }).touched, false);
  assert.equal(inkWash(new Uint8ClampedArray(0), 0, 0, { strength: 80 }).touched, false);
});

test("强度为 0 一个字节都不改", () => {
  const data = flat(120)(8, 8);
  const before = Uint8ClampedArray.from(data);
  const r = inkWash(data, 8, 8, { strength: 0, ink: 90 });
  assert.equal(r.touched, false);
  assert.deepEqual(Array.from(data), Array.from(before));
});

test("全白的图基本留在留白里", () => {
  const data = flat(255)(12, 12);
  const r = inkWash(data, 12, 12, { strength: 100, blank: 76 });
  assert.equal(r.inkPixels, 0);
  assert.ok(luma(data, 12, 0) > 220, `白纸应该还是亮的，实际 ${luma(data, 12, 0)}`);
});

test("全黑的图变成浓墨", () => {
  const data = flat(0)(12, 12);
  const r = inkWash(data, 12, 12, { strength: 100, ink: 100, blank: 76 });
  assert.ok(r.inkPixels > 100, `墨像素应该占满，实际 ${r.inkPixels}`);
  assert.ok(luma(data, 12, 0) < 70, `浓墨应该很暗，实际 ${luma(data, 12, 0)}`);
});

test("留白越多，能落墨的地方越少", () => {
  // 留白 90 只放过最亮的一成，中灰 120 已经算「白」；留白 25 则中灰照旧吃墨。
  const a = flat(120)(16, 16);
  const b = flat(120)(16, 16);
  const airy = inkWash(a, 16, 16, { strength: 100, blank: 90 });
  const full = inkWash(b, 16, 16, { strength: 100, blank: 25 });
  assert.equal(airy.inkPixels, 0, "留白九成时中灰应该留白");
  assert.ok(full.inkPixels > 0, "留白两成时中灰应该落墨");
});

test("墨量越大整幅越暗", () => {
  const ramp = (w, h) => makeImage(w, h, (x) => [x * 8, x * 8, x * 8]);
  const light = ramp(16, 8);
  const dense = ramp(16, 8);
  inkWash(light, 16, 8, { strength: 100, ink: 20, blank: 40 });
  inkWash(dense, 16, 8, { strength: 100, ink: 95, blank: 40 });
  let sumLight = 0;
  let sumDense = 0;
  for (let p = 0; p < 16 * 8; p++) {
    sumLight += luma(light, 16, p);
    sumDense += luma(dense, 16, p);
  }
  assert.ok(sumDense < sumLight, `浓墨总和 ${sumDense} 应低于淡墨 ${sumLight}`);
});

test("骨力在硬边处补一笔，远处不受影响", () => {
  // 左半 100、右半 255：交界有强梯度，左边远处只有平色。
  const edge = (w, h) => makeImage(w, h, (x) => (x < Math.floor(w / 2) ? [100, 100, 100] : [255, 255, 255]));
  const soft = edge(24, 6);
  const bony = edge(24, 6);
  inkWash(soft, 24, 6, { strength: 100, bone: 0, bleed: 0, paper: 0, blank: 90 });
  inkWash(bony, 24, 6, { strength: 100, bone: 80, bleed: 0, paper: 0, blank: 90 });
  const atEdge = 11; // 交界左侧一格
  const far = 1;
  assert.ok(luma(bony, 24, atEdge) < luma(soft, 24, atEdge), "交界处应该被补浓");
  assert.ok(Math.abs(luma(bony, 24, far * 6) - luma(soft, 24, far * 6)) < 1e-6, "远处不该被牵连");
});

test("洇得越多，相邻像素差越小", () => {
  // 一像素宽的明暗竖条：墨层本来就跟着跳，洇开之后必然被摊平。
  // （不能用灰阶渐变做这个测——线性渐变被盒式均值糊过还是同一根线，差值不变。）
  const stripes = (w, h) => makeImage(w, h, (x) => (x % 2 ? [230, 230, 230] : [40, 40, 40]));
  const dry = stripes(200, 40);
  const wet = stripes(200, 40);
  inkWash(dry, 200, 40, { strength: 100, bleed: 0, bone: 0, paper: 0, blank: 40 });
  inkWash(wet, 200, 40, { strength: 100, bleed: 95, bone: 0, paper: 0, blank: 40 });
  const diff = (data) => {
    let sum = 0;
    const row = 20 * 200;
    for (let x = 1; x < 199; x++) sum += Math.abs(luma(data, 200, row + x) - luma(data, 200, row + x - 1));
    return sum;
  };
  assert.ok(diff(wet) < diff(dry) * 0.8, `洇过之后相邻差 ${diff(wet)} 应明显小于 ${diff(dry)}`);
});

test("纸的纤维只在纸参数打开时才有", () => {
  const a = flat(110)(16, 16);
  const b = flat(110)(16, 16);
  inkWash(a, 16, 16, { strength: 100, paper: 0, bleed: 0, bone: 0, blank: 90 });
  inkWash(b, 16, 16, { strength: 100, paper: 90, bleed: 0, bone: 0, blank: 90 });
  assert.equal(a[0], a[4 * 9], "没有纸纹时平色区应该一模一样");
  assert.notEqual(b[0], b[4 * 9], "有纸纹时平色区应该出现起伏");
});

test("墨色按给的颜色走", () => {
  const data = flat(0)(8, 8);
  inkWash(data, 8, 8, { strength: 100, ink: 100, blank: 20, paper: 0, color: "#ff0000" });
  assert.ok(data[0] > 200, `红墨的红通道应该高，实际 ${data[0]}`);
  assert.ok(data[1] < 60 && data[2] < 60, `绿蓝应该被压下去，实际 ${data[1]}/${data[2]}`);
});

test("半强度就停在原图与满强度之间", () => {
  const src = flat(60)(8, 8);
  const half = Uint8ClampedArray.from(src);
  const full = Uint8ClampedArray.from(src);
  inkWash(half, 8, 8, { strength: 50, ink: 100, blank: 20, paper: 0 });
  inkWash(full, 8, 8, { strength: 100, ink: 100, blank: 20, paper: 0 });
  const a = luma(src, 8, 0);
  const b = luma(half, 8, 0);
  const c = luma(full, 8, 0);
  assert.notEqual(c, a, "满强度必须真的改到像素");
  const lo = Math.min(a, c);
  const hi = Math.max(a, c);
  assert.ok(b > lo && b < hi, `半强度 ${b} 应落在原样 ${a} 与满强度 ${c} 之间`);
});

test("透明像素原样留着", () => {
  const data = makeImage(4, 4, (x, y) => (x === 0 && y === 0 ? [10, 200, 30, 0] : [10, 10, 10, 255]));
  inkWash(data, 4, 4, { strength: 100, ink: 90, blank: 20 });
  assert.deepEqual(Array.from(data.slice(0, 4)), [10, 200, 30, 0]);
});

test("1×1 的图也不崩", () => {
  const data = flat(0)(1, 1);
  const r = inkWash(data, 1, 1, { strength: 100 });
  assert.equal(r.touched, true);
});

test("五个预设都是合法值，且都带 name 与 key", () => {
  for (const [key, label, preset] of PRESETS) {
    assert.ok(key && label);
    const n = normalize({ ...preset, strength: 100 });
    assert.ok(n.blank >= 20 && n.blank <= 100);
    assert.equal(n.color, DEFAULT.color);
  }
});
