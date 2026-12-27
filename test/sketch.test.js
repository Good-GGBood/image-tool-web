import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT,
  MIN_RADIUS,
  MAX_RADIUS,
  MIN_DETAIL,
  MAX_DETAIL,
  normalize,
  isIdentity,
  sketch,
} from "../src/core/sketch.js";

/** 造一张 RGBA 图：fn(x,y) 返回 [r,g,b,a] */
function makeImage(w, h, fn) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b, a] = fn(x, y);
      const p = (y * w + x) * 4;
      data[p] = r;
      data[p + 1] = g;
      data[p + 2] = b;
      data[p + 3] = a === undefined ? 255 : a;
    }
  }
  return data;
}

const at = (data, w, x, y) => Array.from(data.slice((y * w + x) * 4, (y * w + x) * 4 + 4));

test("默认不动像素", () => {
  const data = makeImage(8, 8, () => [120, 60, 30, 255]);
  const before = data.slice();
  const res = sketch(data, 8, 8, DEFAULT);
  assert.equal(res.touched, false);
  assert.deepEqual(Array.from(data), Array.from(before));
});

test("半径夹在 0–10 且取整", () => {
  assert.equal(normalize({ radius: -5 }).radius, 0);
  assert.equal(normalize({ radius: 99 }).radius, MAX_RADIUS);
  assert.equal(normalize({ radius: 4.6 }).radius, 5);
});

test("detail 夹在 0.3–2.5，strength 夹 0–100", () => {
  assert.equal(normalize({ detail: 0 }).detail, MIN_DETAIL);
  assert.equal(normalize({ detail: 99 }).detail, MAX_DETAIL);
  assert.equal(normalize({ strength: -20 }).strength, 0);
  assert.equal(normalize({ strength: 500 }).strength, 100);
});

test("缺字段与坏值都回落默认", () => {
  const n = normalize({});
  assert.equal(n.radius, 0);
  assert.equal(n.strength, 100);
  assert.equal(n.detail, 1);
  assert.equal(n.color, false);
  assert.equal(normalize(null).radius, 0);
  assert.equal(normalize({ radius: "abc" }).radius, 0);
  assert.equal(normalize({ radius: "" }).radius, 0);
  assert.equal(normalize({ radius: undefined }).radius, 0);
  assert.equal(normalize({ strength: null }).strength, 100);
});

test("isIdentity 三档", () => {
  assert.equal(isIdentity({ radius: 0 }), true);
  assert.equal(isIdentity({ radius: 0.4 }), true, "四舍五入到 0 也算不画");
  assert.equal(isIdentity({ radius: 3, strength: 0 }), true);
  assert.equal(isIdentity({ radius: 3, strength: 100 }), false);
});

test("纯白图整幅还是白的", () => {
  const data = makeImage(24, 24, () => [255, 255, 255, 255]);
  sketch(data, 24, 24, { radius: 3 });
  for (let i = 0; i < 24 * 24; i++) {
    assert.equal(data[i * 4], 255, `第 ${i} 个像素不该变灰`);
  }
});

test("纯黑图的暗部被压平，不出现灰噪", () => {
  const data = makeImage(24, 24, () => [0, 0, 0, 255]);
  sketch(data, 24, 24, { radius: 3 });
  for (let i = 0; i < 24 * 24; i++) {
    assert.equal(data[i * 4], 0, `第 ${i} 个像素该保持纯黑，实际 ${data[i * 4]}`);
  }
});

test("细线留下、周围的平坦区变成白纸", () => {
  // 浅灰底 + 中间一条 2px 的深线：线该留下，两侧该被推成白纸
  const w = 40;
  const h = 9;
  const data = makeImage(w, h, (x) => {
    if (x === 20 || x === 21) return [30, 30, 30, 255];
    return [220, 220, 220, 255];
  });
  sketch(data, w, h, { radius: 4, strength: 100 });
  const mid = 4;
  const line = at(data, w, 20, mid)[0];
  const near = at(data, w, 15, mid)[0];
  const far = at(data, w, 32, mid)[0];
  assert.ok(line < 90, `细线该被保留成深色，实际 ${line}`);
  assert.ok(near > 250, `线旁的平坦区该被推成白纸，实际 ${near}`);
  assert.ok(far > 250, `远处的平坦区该是白纸，实际 ${far}`);
});

test("缓变渐变整片变成白纸（素描只认高频）", () => {
  const w = 40;
  const h = 8;
  const data = makeImage(w, h, (x) => {
    const v = 40 + Math.round((x / (w - 1)) * 200);
    return [v, v, v, 255];
  });
  sketch(data, w, h, { radius: 5, strength: 100 });
  for (let x = 8; x < 32; x++) {
    const v = at(data, w, x, 4)[0];
    assert.ok(v > 240, `x=${x} 该是白纸，实际 ${v}`);
  }
});

test("半径越大线条越粗（线附近的暗像素更多）", () => {
  const w = 60;
  const h = 16;
  const build = () =>
    makeImage(w, h, (x) => (x === 30 ? [20, 20, 20, 255] : [225, 225, 225, 255]));
  const countDark = (data) => {
    let n = 0;
    for (let x = 0; x < w; x++) if (data[(8 * w + x) * 4] < 200) n++;
    return n;
  };
  const small = build();
  sketch(small, w, h, { radius: 1, strength: 100 });
  const big = build();
  sketch(big, w, h, { radius: 8, strength: 100 });
  assert.ok(countDark(big) >= countDark(small), `大半径该不细于小半径：${countDark(small)} vs ${countDark(big)}`);
});

test("强度 50 的结果在原样与满强度之间", () => {
  const w = 40;
  const h = 12;
  const gen = () =>
    makeImage(w, h, (x) => (x >= 20 && x <= 21 ? [30, 30, 30, 255] : [225, 225, 225, 255]));
  const full = gen();
  sketch(full, w, h, { radius: 4, strength: 100 });
  const half = gen();
  sketch(half, w, h, { radius: 4, strength: 50 });
  const orig = gen();
  const i = (6 * w + 20) * 4;
  const origV = orig[i];
  const fullV = full[i];
  const halfV = half[i];
  assert.ok(Math.abs(halfV - (origV + fullV) / 2) <= 3, `期望约 ${(origV + fullV) / 2}，实际 ${halfV}`);
});

test("detail 越大线条越浓", () => {
  const w = 40;
  const h = 12;
  const gen = () =>
    makeImage(w, h, (x) => (x >= 20 && x <= 21 ? [80, 80, 80, 255] : [225, 225, 225, 255]));
  const light = gen();
  sketch(light, w, h, { radius: 3, strength: 100, detail: 0.5 });
  const heavy = gen();
  sketch(heavy, w, h, { radius: 3, strength: 100, detail: 2 });
  const i = (6 * w + 20) * 4;
  assert.ok(heavy[i] <= light[i], `浓一点该更暗：${light[i]} vs ${heavy[i]}`);
});

test("彩色模式保留原色相，灰色模式三通道相同", () => {
  const w = 30;
  const h = 10;
  const gen = () =>
    makeImage(w, h, (x) => {
      if (x === 15) return [200, 30, 30, 255];
      return [230, 200, 200, 255];
    });
  const color = gen();
  sketch(color, w, h, { radius: 3, strength: 100, color: true });
  const gray = gen();
  sketch(gray, w, h, { radius: 3, strength: 100, color: false });

  const i = (5 * w + 15) * 4;
  const cr = color[i];
  const cb = color[i + 2];
  assert.ok(cr > cb + 30, `彩色模式线该偏红：r=${cr} b=${cb}`);
  assert.equal(gray[i], gray[i + 1], "灰色模式三通道相同");
  assert.equal(gray[i], gray[i + 2]);
});

test("透明像素一个都不动", () => {
  const w = 20;
  const h = 20;
  const data = makeImage(w, h, (x, y) => (x < 10 ? [30, 90, 200, 255] : [0, 0, 0, 0]));
  sketch(data, w, h, { radius: 4, strength: 100 });
  for (let y = 0; y < h; y++) {
    for (let x = 10; x < w; x++) {
      assert.deepEqual(at(data, w, x, y), [0, 0, 0, 0], `(${x},${y}) 该仍是全透明`);
    }
  }
});

test("alpha 一律不改", () => {
  const w = 24;
  const h = 24;
  const data = makeImage(w, h, (x, y) => [((x * 10) % 256), ((y * 10) % 256), 128, 200]);
  const before = [];
  for (let i = 0; i < w * h; i++) before.push(data[i * 4 + 3]);
  sketch(data, w, h, { radius: 2, strength: 100 });
  for (let i = 0; i < w * h; i++) assert.equal(data[i * 4 + 3], before[i]);
});

test("全透明图不报错也不变", () => {
  const data = makeImage(12, 12, () => [0, 0, 0, 0]);
  const res = sketch(data, 12, 12, { radius: 3 });
  assert.equal(res.touched, true);
  for (let i = 0; i < 12 * 12; i++) assert.deepEqual(at(data, 12, i % 12, Math.floor(i / 12)), [0, 0, 0, 0]);
});

test("1×1 与零尺寸不崩", () => {
  const one = makeImage(1, 1, () => [180, 120, 60, 255]);
  const r1 = sketch(one, 1, 1, { radius: 5 });
  assert.equal(r1.touched, true);
  assert.equal(one[3], 255);

  const zero = new Uint8ClampedArray(0);
  const r0 = sketch(zero, 0, 0, { radius: 5 });
  assert.equal(r0.touched, true);
});

test("同一输入两次结果一致", () => {
  const w = 30;
  const h = 20;
  const a = makeImage(w, h, (x, y) => [((x * 37 + y * 91) % 256), 150, 90, 255]);
  const b = a.slice();
  sketch(a, w, h, { radius: 3, strength: 80, detail: 1.4 });
  sketch(b, w, h, { radius: 3, strength: 80, detail: 1.4 });
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("返回实际半径与平均亮度", () => {
  const data = makeImage(30, 30, (x, y) => [x * 8, y * 8, 120, 255]);
  const res = sketch(data, 30, 30, { radius: 6, strength: 100 });
  assert.equal(res.radius, 6);
  assert.ok(res.meanDark > 0 && res.meanDark <= 255, `meanDark 该在 (0,255]，实际 ${res.meanDark}`);
});
