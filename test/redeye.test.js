import { test } from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  PRESETS,
  MIN_AREA,
  MAX_AREA_RATIO,
  MIN_ASPECT,
  MAX_DARK,
  WORK_SHORT,
  normalize,
  isIdentity,
  keyOf,
  workScale,
  detectRedeye,
  redeye,
} from "../src/core/redeye.js";

function make(w, h, f) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const px = f(x, y);
      const i = (y * w + x) * 4;
      d[i] = px[0];
      d[i + 1] = px[1];
      d[i + 2] = px[2];
      d[i + 3] = px[3] === undefined ? 255 : px[3];
    }
  }
  return d;
}

const at = (d, w, x, y) => Array.from(d.slice((y * w + x) * 4, (y * w + x) * 4 + 4));

// 一张灰底图，指定圆心画一块「红瞳」
function face(w, h, eyes, base = [90, 96, 102]) {
  return make(w, h, (x, y) => {
    for (const e of eyes) {
      const dx = x - e.cx;
      const dy = y - e.cy;
      if (dx * dx + dy * dy <= e.r * e.r) return e.rgb ?? [200, 40, 46];
    }
    return base;
  });
}

test("强度为 0 是谁都不动", () => {
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity(null), true);
  assert.equal(isIdentity({ amount: 0, tolerance: 90 }), true);
  assert.equal(isIdentity({ amount: 1 }), false);
  const d = face(120, 120, [{ cx: 40, cy: 40, r: 8 }]);
  const before = Array.from(d);
  const r = redeye(d, 120, 120, DEFAULT);
  assert.equal(r.touched, false);
  assert.equal(r.found, 0);
  assert.deepEqual(Array.from(d), before);
});

test("参数夹回范围，坏值回落默认", () => {
  assert.deepEqual(normalize(null), { amount: 0, tolerance: 40 });
  assert.deepEqual(normalize({ amount: -5 }), { amount: 0, tolerance: 40 });
  assert.deepEqual(normalize({ amount: 400, tolerance: 900 }), { amount: 100, tolerance: 120 });
  assert.deepEqual(normalize({ amount: "", tolerance: "" }), { amount: 0, tolerance: 40 });
  assert.deepEqual(normalize({ amount: "x", tolerance: null }), { amount: 0, tolerance: 40 });
  assert.deepEqual(normalize({ amount: 55.6, tolerance: 33.2 }), { amount: 55.6, tolerance: 33.2 });
});

test("四个预设都合法，不修那一档是恒等", () => {
  assert.equal(PRESETS.length, 4);
  for (const p of PRESETS) {
    const n = normalize(p);
    assert.equal(n.amount, p.amount);
    assert.equal(n.tolerance, p.tolerance);
    assert.equal(keyOf(p), p.key);
  }
  assert.equal(isIdentity(PRESETS[0]), true);
  assert.equal(isIdentity(PRESETS[1]), false);
  assert.equal(keyOf({ amount: 12, tolerance: 77 }), "");
});

test("检测尺度按短边算，只有短边明显超标才真缩", () => {
  // 四舍五入：短边没到 WORK_SHORT 的 1.5 倍就不缩 —— 小图缩了瞳孔只剩两三格，
  // 填充率与长宽比都量不准
  assert.equal(workScale(200, 200), 1);
  assert.equal(workScale(480, 480), 1);
  assert.equal(workScale(960, 700), 1);
  assert.equal(workScale(1400, 1200), 3);
  assert.equal(workScale(4000, 3000), 6);
  assert.equal(WORK_SHORT, 480);
});

test("单个红瞳被找出来，且框住的就是它", () => {
  const d = face(160, 120, [{ cx: 60, cy: 40, r: 9 }]);
  const eyes = detectRedeye(d, 160, 120, { amount: 80 });
  assert.equal(eyes.length, 1);
  const e = eyes[0];
  assert.ok(e.x <= 60 && e.x + e.w >= 60, `框应盖住 60：${e.x}..${e.x + e.w}`);
  assert.ok(e.y <= 40 && e.y + e.h >= 40, `框应盖住 40：${e.y}..${e.y + e.h}`);
  assert.ok(e.w >= 15 && e.w <= 22, `宽度应接近直径 18：${e.w}`);
  assert.ok(e.redness > 100, `红得明显：${e.redness}`);
});

test("大块红色不是红眼（红衣服、红字、夕阳）", () => {
  const d = make(200, 200, (x, y) => (x > 50 && x < 150 && y > 50 && y < 150 ? [210, 40, 50] : [90, 96, 102]));
  const eyes = detectRedeye(d, 200, 200, { amount: 80 });
  assert.equal(eyes.length, 0);
  assert.ok(10000 > 200 * 200 * MAX_AREA_RATIO);
  const r = redeye(d, 200, 200, { amount: 80 });
  assert.deepEqual(r, { touched: false, found: 0 });
});

test("细长的红条不算红瞳", () => {
  const d = make(200, 200, (x, y) => (y >= 98 && y < 101 && x >= 40 && x < 120 ? [200, 40, 46] : [90, 96, 102]));
  assert.equal(detectRedeye(d, 200, 200, { amount: 80 }).length, 0);
  assert.ok(80 / 3 > MIN_ASPECT * 2);
});

test("整块都很亮的红不是红瞳（红气球、红唇）", () => {
  const d = face(160, 120, [{ cx: 50, cy: 50, r: 9, rgb: [235, 205, 60] }]);
  // 黄不红：红减绿蓝只有 30，容差 40 直接不算
  assert.equal(detectRedeye(d, 160, 120, { amount: 80 }).length, 0);
  const pink = face(160, 120, [{ cx: 50, cy: 50, r: 9, rgb: [240, 195, 190] }]);
  const eyes = detectRedeye(pink, 160, 120, { amount: 80, tolerance: 20 });
  assert.equal(eyes.length, 0, "红是红了，但绿通道 195 说明这是亮面，瞳孔不该这么亮");
  assert.ok(195 > MAX_DARK);
});

test("红眼修完，红通道掉到绿蓝附近", () => {
  const d = face(160, 120, [{ cx: 60, cy: 40, r: 9 }]);
  const r = redeye(d, 160, 120, { amount: 100, tolerance: 40 });
  assert.equal(r.found, 1);
  assert.equal(r.touched, true);
  const c = at(d, 160, 60, 40);
  assert.ok(Math.abs(c[0] - 43) <= 6, `红该压到绿蓝之间（约 43），实际 ${c[0]}`);
  assert.equal(c[1], 40, "绿一个像素都不动");
  assert.equal(c[2], 46, "蓝一个像素都不动");
});

test("框外的红色一点没碰（细红条不是红眼，就不该被压）", () => {
  const w = 200;
  const h = 160;
  const d = make(w, h, (x, y) => {
    for (const e of [{ cx: 50, cy: 50, r: 8 }, { cx: 150, cy: 110, r: 8 }]) {
      const dx = x - e.cx;
      const dy = y - e.cy;
      if (dx * dx + dy * dy <= e.r * e.r) return [200, 40, 46];
    }
    // 一根贯穿画面的细红条：长宽比远超瞳孔，不该被当成红眼
    if (y >= 20 && y < 22 && x >= 20 && x < 190) return [220, 30, 40];
    return [90, 96, 102];
  });
  const before = Array.from(d);
  const r = redeye(d, w, h, { amount: 100, tolerance: 40 });
  assert.equal(r.found, 2);
  for (let y = 20; y < 22; y++) {
    for (let x = 20; x < 190; x++) {
      const i = (y * w + x) * 4;
      assert.deepEqual(at(d, w, x, y), [before[i], before[i + 1], before[i + 2], before[i + 3]]);
    }
  }
  assert.ok(at(d, w, 50, 50)[0] < 90, "瞳孔该被压下去");
});

test("两处红眼一起修", () => {
  const d = face(220, 140, [
    { cx: 60, cy: 60, r: 7 },
    { cx: 160, cy: 60, r: 7 },
  ]);
  const r = redeye(d, 220, 140, { amount: 100, tolerance: 40 });
  assert.equal(r.found, 2);
  assert.ok(at(d, 220, 60, 60)[0] < 90, "左眼该压下去");
  assert.ok(at(d, 220, 160, 60)[0] < 90, "右眼该压下去");
});

test("容差之内的偏红不动（嘴唇、肤色）", () => {
  const d = face(160, 120, [{ cx: 60, cy: 40, r: 9, rgb: [170, 145, 140] }]);
  const r = redeye(d, 160, 120, { amount: 100, tolerance: 40 });
  assert.equal(r.touched, false);
  assert.deepEqual(at(d, 160, 60, 40), [170, 145, 140, 255]);
});

test("强度越小压得越少", () => {
  const base = face(160, 120, [{ cx: 60, cy: 40, r: 9 }]);
  const half = Uint8ClampedArray.from(base);
  const full = Uint8ClampedArray.from(base);
  redeye(half, 160, 120, { amount: 50, tolerance: 40 });
  redeye(full, 160, 120, { amount: 100, tolerance: 40 });
  const h = at(half, 160, 60, 40)[0];
  const f = at(full, 160, 60, 40)[0];
  assert.ok(h > f, `50% 应比 100% 保留更多红：${h} vs ${f}`);
  assert.ok(h < 200, "但总得压下去一点");
});

test("透明像素不参与检测也不被改", () => {
  const d = make(160, 120, (x, y) => {
    const dx = x - 60;
    const dy = y - 40;
    if (dx * dx + dy * dy <= 81) return [200, 40, 46, 0];
    return [90, 96, 102];
  });
  const before = Array.from(d);
  const r = redeye(d, 160, 120, { amount: 100, tolerance: 40 });
  assert.deepEqual(r, { touched: false, found: 0 });
  assert.deepEqual(Array.from(d), before);
});

test("alpha 始终不变", () => {
  const d = make(160, 120, (x, y) => {
    const dx = x - 60;
    const dy = y - 40;
    if (dx * dx + dy * dy <= 81) return [200, 40, 46, (x * 7 + y * 5) % 256];
    return [90, 96, 102, 255];
  });
  const before = Array.from(d);
  redeye(d, 160, 120, { amount: 100, tolerance: 40 });
  for (let i = 3; i < d.length; i += 4) assert.equal(d[i], before[i]);
});

test("同参数两遍逐字节一致", () => {
  const build = () => face(200, 160, [{ cx: 70, cy: 60, r: 9 }, { cx: 140, cy: 66, r: 8 }]);
  const a = build();
  const b = build();
  const ra = redeye(a, 200, 160, { amount: 80, tolerance: 35 });
  const rb = redeye(b, 200, 160, { amount: 80, tolerance: 35 });
  assert.deepEqual(ra, rb);
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("大图上坐标按缩放步长换算回原尺寸", () => {
  const w = 960;
  const h = 720;
  const d = face(w, h, [{ cx: 600, cy: 300, r: 16 }]);
  assert.equal(workScale(w, h), 2);
  const eyes = detectRedeye(d, w, h, { amount: 80, tolerance: 40 });
  assert.equal(eyes.length, 1);
  const e = eyes[0];
  assert.ok(e.x <= 600 && e.x + e.w >= 600, `框该盖住 600，实际 ${e.x}..${e.x + e.w}`);
  assert.ok(e.y <= 300 && e.y + e.h >= 300, `框该盖住 300，实际 ${e.y}..${e.y + e.h}`);
  const r = redeye(d, w, h, { amount: 100, tolerance: 40 });
  assert.equal(r.found, 1);
  assert.ok(at(d, w, 600, 300)[0] < 90, `瞳孔中心该压下去：${at(d, w, 600, 300)[0]}`);
});

test("零尺寸与 1×1 不崩", () => {
  assert.deepEqual(detectRedeye(new Uint8ClampedArray(0), 0, 0, DEFAULT), []);
  assert.deepEqual(redeye(new Uint8ClampedArray(0), 0, 0, { amount: 90 }), { touched: false, found: 0 });
  const one = new Uint8ClampedArray([200, 40, 46, 255]);
  assert.deepEqual(redeye(one, 1, 1, { amount: 90 }), { touched: false, found: 0 });
  assert.deepEqual(Array.from(one), [200, 40, 46, 255]);
});

test("小块红斑当噪点丢掉", () => {
  const d = make(200, 200, (x, y) => (x === 100 && y === 100 ? [220, 30, 40] : [90, 96, 102]));
  assert.equal(detectRedeye(d, 200, 200, { amount: 90 }).length, 0);
  assert.ok(1 < MIN_AREA);
});

test("整幅都红的时候不会把整张图当红眼", () => {
  const d = make(200, 200, () => [205, 35, 40]);
  const eyes = detectRedeye(d, 200, 200, { amount: 90 });
  assert.equal(eyes.length, 0);
  const r = redeye(d, 200, 200, { amount: 90 });
  assert.deepEqual(r, { touched: false, found: 0 });
  assert.deepEqual(at(d, 200, 100, 100), [205, 35, 40, 255]);
});
