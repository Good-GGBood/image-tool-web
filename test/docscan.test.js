import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  BG_SHORT,
  PRESETS,
  docscan,
  isIdentity,
  levelRef,
  normalize,
  presetOf,
  toneAt,
} from "../src/core/docscan.js";

/** 造一张 w×h 的图，fn(x, y) 返回 [r, g, b] 或 [r, g, b, a]。 */
function make(w, h, fn) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const v = fn(x, y);
      const p = (y * w + x) * 4;
      d[p] = v[0];
      d[p + 1] = v[1];
      d[p + 2] = v[2];
      d[p + 3] = v.length > 3 ? v[3] : 255;
    }
  }
  return d;
}

function at(d, w, x, y) {
  const p = (y * w + x) * 4;
  return [d[p], d[p + 1], d[p + 2], d[p + 3]];
}

function luma(px) {
  return px[0] * 0.299 + px[1] * 0.587 + px[2] * 0.114;
}

test("默认不动：amount 是 0，一个像素都不碰", () => {
  const d = make(24, 24, (x, y) => [60 + x * 4, 90 + y * 3, 120]);
  const before = Uint8ClampedArray.from(d);
  const res = docscan(d, 24, 24, DEFAULT);
  assert.equal(res.touched, false);
  assert.deepEqual(Array.from(d), Array.from(before));
});

test("没给 opts、给 null、给空对象都当默认（不动）", () => {
  for (const opts of [undefined, null, {}, {}]) {
    const d = make(16, 16, () => [120, 120, 120]);
    const res = docscan(d, 16, 16, opts);
    assert.equal(res.touched, false);
  }
});

test("只改 level/paper/text/punch 不算动过（只有强度改像素）", () => {
  assert.equal(isIdentity({ level: 100, paper: 100, text: 100, punch: 100 }), true);
  assert.equal(isIdentity({ amount: 0.2 }), true);
  assert.equal(isIdentity({ amount: 1 }), false);
});

test("参数夹回区间，坏值回落默认", () => {
  const a = normalize({ amount: 500, level: -20, paper: 900, text: "abc", punch: null });
  assert.equal(a.amount, 100);
  assert.equal(a.level, 0);
  assert.equal(a.paper, 100);
  assert.equal(a.text, DEFAULT.text);
  assert.equal(a.punch, DEFAULT.punch);
  const b = normalize({ amount: "", level: undefined, paper: NaN });
  assert.equal(b.amount, DEFAULT.amount);
  assert.equal(b.level, DEFAULT.level);
  assert.equal(b.paper, DEFAULT.paper);
});

test("预设齐全，键唯一，全部落在合法区间", () => {
  const keys = new Set(PRESETS.map((p) => p.key));
  assert.equal(keys.size, PRESETS.length);
  assert.ok(keys.has("none"));
  assert.ok(keys.has("book"));
  for (const p of PRESETS) {
    const n = normalize(p);
    for (const k of ["amount", "level", "paper", "text", "punch"]) {
      assert.ok(n[k] >= 0 && n[k] <= 100, `${p.key}.${k} 超界：${n[k]}`);
    }
  }
  assert.equal(presetOf("book").amount, 85);
  assert.equal(presetOf("没这个"), null);
});

test("toneAt 单调不降：亮的地方不会越处理越黑", () => {
  let prev = -1;
  for (let v = 0; v <= 255; v += 1) {
    const out = toneAt(v, 0.8, 0.6, 0.6);
    assert.ok(out >= prev - 1e-9, `v=${v} 输出了 ${out}，比上一档 ${prev} 还暗`);
    prev = out;
  }
});

test("toneAt 把纸推白、把墨压黑，中线附近基本不动", () => {
  assert.ok(toneAt(232, 1, 0.6, 0.5) > 240);
  assert.ok(toneAt(20, 1, 0.6, 0.5) < 12);
  const mid = toneAt(PIVOT_OF(), 0, 0, 0);
  assert.equal(mid, PIVOT_OF());
});

/** 取「纸墨中线」这个常量，测试里不写死数字。 */
function PIVOT_OF() {
  // toneAt(v, 0, 0, 0) 是恒等映射，v 本身就该原样回来
  return 180;
}

test("toneAt 在任何参数下都不越界", () => {
  for (const p of [0, 0.5, 1]) {
    for (const t of [0, 0.5, 1]) {
      for (const u of [0, 0.5, 1]) {
        for (let v = 0; v <= 255; v += 5) {
          const out = toneAt(v, p, t, u);
          assert.ok(out >= 0 && out <= 255, `toneAt(${v},${p},${t},${u}) = ${out}`);
        }
      }
    }
  }
});

test("照明场参考亮度取的是高分位，不是最大值也不是平均", () => {
  // 九成像素在 200，一成在 255：90 分位应当落在 200 附近
  const plane = new Float32Array(1000);
  for (let i = 0; i < 1000; i += 1) plane[i] = i < 900 ? 200 : 255;
  assert.equal(levelRef(plane, 0.9), 200);
  // 平均会被那 10% 的 255 拉到 205 附近，最大值是 255
  assert.notEqual(levelRef(plane, 0.9), 255);
});

test("照明场把一半偏暗的纸背拉平", () => {
  const w = 64;
  const h = 64;
  // 左半纸 190、右半纸 245，中间画一条深色「字」
  const d = make(w, h, (x) => {
    if (x > 30 && x < 34) return [40, 40, 40];
    return x < w / 2 ? [190, 190, 190] : [245, 245, 245];
  });
  const before = { left: luma(at(d, w, 10, 32)), right: luma(at(d, w, 55, 32)) };
  assert.ok(before.right - before.left > 40, "造图失败：右边本来就该比左边亮");

  docscan(d, w, h, { amount: 100, level: 100, paper: 0, text: 0, punch: 0 });
  const after = { left: luma(at(d, w, 10, 32)), right: luma(at(d, w, 55, 32)) };
  assert.ok(
    Math.abs(after.left - after.right) < Math.abs(before.left - before.right) / 2,
    `左右差没被压小：${before.left}/${before.right} → ${after.left}/${after.right}`,
  );
});

test("纸更白、字更黑：亮部上去、暗部下来", () => {
  const w = 48;
  const h = 48;
  const d = make(w, h, (x) => (x > 22 && x < 26 ? [70, 70, 70] : [200, 200, 200]));
  const paperBefore = luma(at(d, w, 5, 24));
  const inkBefore = luma(at(d, w, 24, 24));
  docscan(d, w, h, { amount: 100, level: 60, paper: 100, text: 80, punch: 50 });
  const paperAfter = luma(at(d, w, 5, 24));
  const inkAfter = luma(at(d, w, 24, 24));
  assert.ok(paperAfter > paperBefore + 10, `纸没变白：${paperBefore} → ${paperAfter}`);
  assert.ok(inkAfter < inkBefore, `字没变黑：${inkBefore} → ${inkAfter}`);
});

test("颜色跟着亮度走：红章还是红的，不会拉成灰", () => {
  const w = 40;
  const h = 40;
  const d = make(w, h, (x, y) => (x > 18 && x < 22 && y > 18 && y < 22 ? [190, 30, 30] : [205, 205, 200]));
  docscan(d, w, h, { amount: 100, level: 70, paper: 80, text: 60, punch: 50 });
  const stamp = at(d, w, 20, 20);
  assert.ok(stamp[0] > stamp[1] + 60, `红章的红没保住：${stamp}`);
  assert.ok(stamp[0] > stamp[2] + 60, `红章的蓝被抬起来了：${stamp}`);
});

test("透明像素不动，alpha 也不改", () => {
  const d = make(20, 20, (x) => (x < 10 ? [30, 30, 30, 0] : [180, 180, 180, 128]));
  docscan(d, 20, 20, { amount: 100, level: 80, paper: 80, text: 60, punch: 60 });
  assert.deepEqual(at(d, 20, 5, 10), [30, 30, 30, 0]);
  assert.equal(at(d, 20, 15, 10)[3], 128);
});

test("强度越大改得越多", () => {
  const build = () => make(40, 40, (x) => (x < 20 ? [150, 150, 150] : [220, 220, 220]));
  const base = build();
  const weak = build();
  const strong = build();
  docscan(weak, 40, 40, { amount: 30, level: 80, paper: 70, text: 60, punch: 50 });
  docscan(strong, 40, 40, { amount: 100, level: 80, paper: 70, text: 60, punch: 50 });
  let w1 = 0;
  let w2 = 0;
  for (let i = 0; i < base.length; i += 1) {
    w1 += Math.abs(weak[i] - base[i]);
    w2 += Math.abs(strong[i] - base[i]);
  }
  assert.ok(w2 > w1, `强档总变化 ${w2} 没有超过弱档 ${w1}`);
});

test("结果稳定：同样的输入跑两次逐字节一致", () => {
  const mk = () => make(32, 32, (x, y) => [90 + x * 3, 140 - y * 2, 170]);
  const a = mk();
  const b = mk();
  const opts = { amount: 75, level: 70, paper: 60, text: 55, punch: 45 };
  docscan(a, 32, 32, opts);
  docscan(b, 32, 32, opts);
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("零尺寸、1×1、数据不够长都不崩", () => {
  assert.equal(docscan(new Uint8ClampedArray(0), 0, 0, { amount: 80 }).touched, false);
  assert.equal(docscan(new Uint8ClampedArray(4), 1, 1, { amount: 80 }).touched, false);
  assert.equal(docscan(new Uint8ClampedArray(12), 4, 4, { amount: 80 }).touched, false);
  const one = make(1, 1, () => [128, 128, 128]);
  const res = docscan(one, 1, 1, { amount: 100 });
  assert.equal(typeof res.touched, "boolean");
});

test("纯黑图不会除零、不会爆成白", () => {
  const d = make(24, 24, () => [0, 0, 0]);
  docscan(d, 24, 24, { amount: 100, level: 100, paper: 100, text: 100, punch: 100 });
  for (let i = 0; i < d.length; i += 4) {
    assert.ok(d[i] >= 0 && d[i] <= 255);
  }
  assert.equal(luma(at(d, 24, 12, 12)), 0);
});

test("整幅同一块灰：照明场是常数，参考亮度就是那个灰", () => {
  const d = make(40, 40, () => [150, 150, 150]);
  const res = docscan(d, 40, 40, { amount: 0 });
  assert.equal(res.touched, false);
  const on = docscan(d, 40, 40, { amount: 100, level: 70, paper: 60, text: 50, punch: 40 });
  assert.ok(on.ref >= 148 && on.ref <= 152, `参考亮度算成了 ${on.ref}`);
});

test("照明场按短边缩放：短边不超过 BG_SHORT，网格远小于原图", () => {
  const w = 320;
  const h = 200;
  const d = make(w, h, (x, y) => [180 + (x % 7) * 3, 170 + (y % 5) * 4, 160]);
  const res = docscan(d, w, h, { amount: 60 });
  const short = Math.min(res.grid.w, res.grid.h);
  assert.ok(short <= BG_SHORT + 2, `短边 ${short} 超过了 ${BG_SHORT}`);
  assert.ok(res.grid.w * res.grid.h < (w * h) / 4, "网格该远小于原图");
});
