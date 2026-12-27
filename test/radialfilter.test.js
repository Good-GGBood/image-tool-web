import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  MIN_RADIUS,
  MAX_RADIUS,
  PRESETS,
  normalize,
  isIdentity,
  presetOf,
  shapeAt,
  weightAt,
  weightFromRadius,
  radialFilter,
  EXPOSURE_GAIN,
} from "../src/core/radialfilter.js";

/** 造一张纯色图；fill 可以是数字或 [r,g,b,a]。 */
function image(w, h, fill) {
  const data = new Uint8ClampedArray(w * h * 4);
  const px = Array.isArray(fill) ? fill : [fill, fill, fill, 255];
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = px[0];
    data[i * 4 + 1] = px[1];
    data[i * 4 + 2] = px[2];
    data[i * 4 + 3] = px[3] ?? 255;
  }
  return data;
}

function at(d, w, x, y) {
  const i = (y * w + x) * 4;
  return [d[i], d[i + 1], d[i + 2], d[i + 3]];
}

const luma = (d, w, x, y) => {
  const p = at(d, w, x, y);
  return 0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2];
};

/** 圆心在正中的圆形，半径 0.3（占短边）。 */
const mid = (extra = {}) => ({ amount: 100, x: 0.5, y: 0.5, rx: 0.3, ry: 0.3, ...extra });

test("normalize 夹住所有越界值", () => {
  const o = normalize({ amount: 500, x: -9, y: 9, rx: 99, ry: 0, feather: 400, exposure: -400, contrast: 400 });
  assert.equal(o.amount, 100);
  assert.equal(o.x, -0.5);
  assert.equal(o.y, 1.5);
  assert.equal(o.rx, MAX_RADIUS);
  assert.equal(o.ry, MIN_RADIUS);
  assert.equal(o.feather, 100);
  assert.equal(o.exposure, -100);
  assert.equal(o.contrast, 100);
});

test("空串与 null 回落到默认值，不是 0", () => {
  const o = normalize({ amount: "", x: null, feather: undefined, invert: "" });
  assert.equal(o.amount, DEFAULT.amount);
  assert.equal(o.x, DEFAULT.x);
  assert.equal(o.feather, DEFAULT.feather);
  assert.equal(o.invert, 0);
});

test("不传参数等于默认值", () => {
  assert.deepEqual(normalize(), normalize(DEFAULT));
});

test("角度取模，359 与 0 是同一朝向", () => {
  assert.equal(normalize({ angle: 360 }).angle, 0);
  assert.equal(normalize({ angle: -90 }).angle, 270);
  assert.equal(normalize({ angle: 359.4 }).angle, 0);
});

test("isIdentity 只看总强度", () => {
  assert.equal(isIdentity(null), true);
  assert.equal(isIdentity({}), true);
  assert.equal(isIdentity({ amount: 0.4 }), true);
  assert.equal(isIdentity({ amount: 1 }), false);
  // 参数全给了但强度是 0，仍然什么都不做
  assert.equal(isIdentity({ amount: 0, exposure: 80, saturation: -50 }), true);
});

test("圆心满权重、边缘正好 0", () => {
  const o = mid({ feather: 0 });
  assert.equal(weightFromRadius(0, 0), 1);
  assert.equal(weightFromRadius(1, 0), 0);
  assert.equal(shapeAt(0.5, 0.5, o, 100, 100), 1);
  // 半径 0.3，往右走到 0.8 就是边缘
  assert.equal(shapeAt(0.8, 0.5, o, 100, 100), 0);
  assert.equal(shapeAt(0.9, 0.5, o, 100, 100), 0);
});

test("羽化从边缘往里，圆心附近仍是满强度", () => {
  const hard = mid({ feather: 0 });
  const soft = mid({ feather: 80 });
  // 半径 0.9（圆内 90% 处）：硬边仍是 1，软边已经衰减
  const r = 0.9;
  assert.equal(weightFromRadius(r, 0), 1);
  assert.ok(weightFromRadius(r, 0.8) < 0.6);
  // 圆心无论羽化多少都是 1
  assert.equal(shapeAt(0.5, 0.5, soft, 100, 100), 1);
  assert.equal(shapeAt(0.5, 0.5, hard, 100, 100), 1);
});

test("羽化权重单调下降，且中点正好一半", () => {
  const f = 0.5;
  let last = 1;
  for (let r = 0.5; r <= 1; r += 0.05) {
    const w = weightFromRadius(r, f);
    assert.ok(w <= last + 1e-9, `r=${r} 应该不升反降`);
    last = w;
  }
  // 过渡带从 0.5 到 1，正中间 0.75 处 smoothstep 给 0.5
  assert.ok(Math.abs(weightFromRadius(0.75, f) - 0.5) < 1e-9);
});

test("半径按短边折算：同一参数在横图上仍是圆的", () => {
  const o = mid({ feather: 0 });
  // 300×100：短边 100，半径 0.3 就是 30 像素
  // 圆心 (150,50)，往右 30 像素正好在边缘（用 32 避开浮点误差）
  assert.equal(weightAt(182 / 300, 50 / 100, o, 300, 100), 0);
  assert.equal(weightAt(175 / 300, 50 / 100, o, 300, 100), 1);
  // 往上 30 像素也一样 —— 如果按各自宽高折算，这里会变成 90 像素才好
  assert.equal(weightAt(150 / 300, 18 / 100, o, 300, 100), 0);
  assert.equal(weightAt(150 / 300, 25 / 100, o, 300, 100), 1);
});

test("invert 把圈里圈外翻过来", () => {
  const o = mid({ feather: 0 });
  assert.equal(weightAt(0.5, 0.5, o, 100, 100), 1);
  assert.equal(weightAt(0.5, 0.5, { ...o, invert: 1 }, 100, 100), 0);
  assert.equal(weightAt(0.98, 0.98, o, 100, 100), 0);
  assert.equal(weightAt(0.98, 0.98, { ...o, invert: 1 }, 100, 100), 1);
});

test("强度 0 时一个字节都不动", () => {
  const d = image(40, 30, [90, 120, 150]);
  const before = d.slice();
  const res = radialFilter(d, 40, 30, { ...mid(), amount: 0, exposure: 100 });
  assert.equal(res.touched, false);
  assert.deepEqual(Array.from(d), Array.from(before));
});

test("曝光只在圈里生效，圈外一个字节不碰", () => {
  const w = 60;
  const h = 60;
  const d = image(w, h, [80, 80, 80]);
  const res = radialFilter(d, w, h, mid({ feather: 0, exposure: 100 }));
  assert.equal(res.touched, true);
  // 圆心明显变亮，且接近 80 * 2^1.2
  const c = luma(d, w, 30, 30);
  assert.ok(c > 160, `圆心应该明显变亮，实际 ${c}`);
  assert.ok(Math.abs(c - 80 * Math.pow(2, EXPOSURE_GAIN)) < 6);
  // 四角一个字节不动
  for (const [x, y] of [[0, 0], [59, 0], [0, 59], [59, 59]]) {
    assert.deepEqual(at(d, w, x, y), [80, 80, 80, 255], `角 (${x},${y}) 不该被动过`);
  }
});

test("压暗时圈外同样不动", () => {
  const w = 60;
  const h = 60;
  const d = image(w, h, 200);
  radialFilter(d, w, h, mid({ feather: 0, exposure: -100, invert: 1 }));
  assert.ok(luma(d, w, 30, 30) === 200, "圈里是反的，应该不动");
  assert.ok(luma(d, w, 2, 2) < 120, "圈外应该被压暗");
});

test("对比朝着 128 拉，不是整体加亮", () => {
  const w = 60;
  const h = 60;
  const d = image(w, h, 180);
  radialFilter(d, w, h, mid({ feather: 0, contrast: 100 }));
  const v = luma(d, w, 30, 30);
  // 180 在 128 之上，(180-128)*1.8+128 = 221.6
  assert.ok(Math.abs(v - 221.6) < 2, `对比拉高应该推离 128，实际 ${v}`);
  const dark = image(w, h, 100);
  radialFilter(dark, w, h, mid({ feather: 0, contrast: 100 }));
  assert.ok(luma(dark, w, 30, 30) < 100, "低于 128 的应该更暗");
});

test("饱和 -100 抽成灰，+\u200b 加饱和让红更红", () => {
  const w = 60;
  const h = 60;
  const d = image(w, h, [200, 60, 60]);
  radialFilter(d, w, h, mid({ feather: 0, saturation: -100 }));
  const p = at(d, w, 30, 30);
  assert.ok(Math.abs(p[0] - p[1]) <= 1 && Math.abs(p[1] - p[2]) <= 1, `应该变灰，实际 ${p}`);

  const hot = image(w, h, [200, 60, 60]);
  radialFilter(hot, w, h, mid({ feather: 0, saturation: 100 }));
  const q = at(hot, w, 30, 30);
  assert.ok(q[0] - q[1] > 200 - 60, `饱和拉满红绿差应该更大，实际 ${q}`);
});

test("冷暖只推红蓝，绿几乎不动", () => {
  const w = 60;
  const h = 60;
  const warm = image(w, h, [128, 128, 128]);
  radialFilter(warm, w, h, mid({ feather: 0, warmth: 100 }));
  const p = at(warm, w, 30, 30);
  assert.ok(p[0] > 150, `偏暖红应该上去，实际 ${p[0]}`);
  assert.ok(p[2] < 110, `偏暖蓝应该下去，实际 ${p[2]}`);
  assert.equal(p[1], 128, "绿一个数都不该动");

  const cool = image(w, h, [128, 128, 128]);
  radialFilter(cool, w, h, mid({ feather: 0, warmth: -100 }));
  const q = at(cool, w, 30, 30);
  assert.ok(q[0] < 110 && q[2] > 150, `偏冷应该反过来，实际 ${q}`);
});

test("透明像素原样保留，alpha 不改", () => {
  const w = 40;
  const h = 40;
  const d = image(w, h, [120, 120, 120]);
  // 中心挖一块全透明
  for (let y = 15; y < 25; y++) {
    for (let x = 15; x < 25; x++) {
      const i = (y * w + x) * 4;
      d[i] = 0;
      d[i + 1] = 0;
      d[i + 2] = 0;
      d[i + 3] = 0;
    }
  }
  radialFilter(d, w, h, mid({ feather: 0, exposure: 100 }));
  for (let y = 15; y < 25; y++) {
    for (let x = 15; x < 25; x++) {
      assert.deepEqual(at(d, w, x, y), [0, 0, 0, 0], `透明像素 (${x},${y}) 不该被动`);
    }
  }
  // 不透明的 alpha 也不该被改
  assert.equal(at(d, w, 5, 5)[3], 255);
  assert.equal(at(d, w, 35, 35)[3], 255);
});

test("强度是比例：50 正好落在原值与满值中间", () => {
  const w = 60;
  const h = 60;
  const a = image(w, h, [70, 70, 70]);
  const b = image(w, h, [70, 70, 70]);
  radialFilter(a, w, h, mid({ feather: 0, exposure: 100, amount: 50 }));
  radialFilter(b, w, h, mid({ feather: 0, exposure: 100, amount: 100 }));
  const ha = a[(30 * w + 30) * 4];
  const hb = b[(30 * w + 30) * 4];
  const mid0 = (70 + hb) / 2;
  assert.ok(Math.abs(ha - mid0) < 2, `50% 应该是中点，实际 ${ha} 而中点是 ${mid0}`);
});

test("羽化让过渡带出现中间值", () => {
  const w = 100;
  const h = 100;
  const d = image(w, h, 60);
  radialFilter(d, w, h, mid({ feather: 100, exposure: 100 }));
  // feather 100 → 从圆心一路过渡到边缘，半径 0.5 处应该是个中间值
  const v = luma(d, w, 50 + 15, 50);
  assert.ok(v > 62 && v < 130, `过渡带应该是中间值，实际 ${v}`);
});

test("旋转椭圆：长轴跟着 angle 走", () => {
  const o = { amount: 100, x: 0.5, y: 0.5, rx: 0.4, ry: 0.1, feather: 0, angle: 90 };
  // 90° 之后长轴竖过来：往上 0.3 仍在内，往右 0.3 已经出了
  assert.equal(weightAt(0.5, 0.5 - 0.3, o, 100, 100), 1);
  assert.equal(weightAt(0.5 + 0.3, 0.5, o, 100, 100), 0);
});

test("两次跑同一组参数结果完全一致", () => {
  const w = 50;
  const h = 50;
  const a = image(w, h, 110);
  const b = image(w, h, 110);
  const o = mid({ feather: 40, exposure: 30, contrast: 20, saturation: -30, warmth: 25 });
  radialFilter(a, w, h, o);
  radialFilter(b, w, h, o);
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("1×1 与空输入不崩", () => {
  const tiny = new Uint8ClampedArray([10, 20, 30, 255]);
  const res = radialFilter(tiny, 1, 1, mid({ exposure: 100 }));
  assert.equal(typeof res.touched, "boolean");
  assert.equal(radialFilter(null, 10, 10, mid()).touched, false);
  assert.equal(radialFilter(new Uint8ClampedArray(0), 0, 0, mid()).touched, false);
  // 缓冲比声明的小，直接放弃而不是读到越界
  assert.equal(radialFilter(new Uint8ClampedArray(16), 10, 10, mid()).touched, false);
});

test("四个参数都没给时不动，哪怕总强度拉满", () => {
  const d = image(30, 30, 140);
  const before = d.slice();
  const res = radialFilter(d, 30, 30, mid());
  assert.equal(res.touched, false);
  assert.deepEqual(Array.from(d), Array.from(before));
});

test("返回值带覆盖率，圈越大覆盖越多", () => {
  const small = image(80, 80, 100);
  const big = image(80, 80, 100);
  const rs = radialFilter(small, 80, 80, mid({ rx: 0.2, ry: 0.2, feather: 0, exposure: 40 }));
  const rb = radialFilter(big, 80, 80, mid({ rx: 0.5, ry: 0.5, feather: 0, exposure: 40 }));
  assert.ok(rs.coverage > 0 && rs.coverage < 1);
  assert.ok(rb.coverage > rs.coverage, "半径大的覆盖率应该更大");
  assert.ok(rb.meanWeight > rs.meanWeight);
});

test("预设都落在合法范围里，且 none 是恒等", () => {
  for (const p of PRESETS) {
    const o = normalize(presetOf(p.key));
    assert.equal(o.amount, normalize(p).amount);
    assert.ok(o.amount >= 0 && o.amount <= 100);
    assert.ok(o.feather >= 0 && o.feather <= 100);
  }
  assert.equal(isIdentity(presetOf("none")), true);
  assert.equal(isIdentity(presetOf("subject")), false);
});
