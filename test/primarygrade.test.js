import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  GAIN_SPAN,
  GAMMA_SPAN,
  LIFT_SPAN,
  MAX_AMOUNT,
  MAX_SAT,
  MAX_Y,
  MIN_SAT,
  MIN_Y,
  WHEELS,
  buildLuts,
  isIdentity,
  normalize,
  primaryGrade,
  tintOf,
} from "../src/core/primarygrade.js";

function image(width, height, paint) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4;
      const v = paint(x, y);
      if (Array.isArray(v)) {
        data[p] = v[0];
        data[p + 1] = v[1];
        data[p + 2] = v[2];
        data[p + 3] = v.length > 3 ? v[3] : 255;
      } else {
        data[p] = v;
        data[p + 1] = v;
        data[p + 2] = v;
        data[p + 3] = 255;
      }
    }
  }
  return data;
}

const at = (data, width, x, y) => {
  const p = (y * width + x) * 4;
  return [data[p], data[p + 1], data[p + 2], data[p + 3]];
};

// 一条 0..255 的灰阶横条：宽 256，第 x 列灰度就是 x
const ramp = () => image(256, 4, (x) => x);
const rampAt = (data, v) => {
  const p = (1 * 256 + v) * 4;
  return [data[p], data[p + 1], data[p + 2]];
};

const on = (extra) => ({ ...DEFAULT, amount: 100, ...extra });

test("normalize 夹住越界值", () => {
  const o = normalize({ amount: 999, liftY: -999, gammaY: 999, gainSat: 500, contrast: -400, saturation: 400 });
  assert.equal(o.amount, MAX_AMOUNT);
  assert.equal(o.liftY, MIN_Y);
  assert.equal(o.gammaY, MAX_Y);
  assert.equal(o.gainSat, MAX_SAT);
  assert.equal(o.contrast, -100);
  assert.equal(o.saturation, 100);
});

test("normalize 空值与不传参都回落到默认", () => {
  const o = normalize({ liftY: null, gammaY: "", gainY: undefined, liftSat: null });
  assert.equal(o.liftY, 0);
  assert.equal(o.gammaY, 0);
  assert.equal(o.gainY, 0);
  assert.equal(o.liftSat, MIN_SAT);
  assert.deepEqual(normalize(), normalize(DEFAULT));
  assert.deepEqual(normalize(null), normalize(DEFAULT));
});

test("色相绕回 0..359", () => {
  assert.equal(normalize({ liftHue: 400 }).liftHue, 40);
  assert.equal(normalize({ liftHue: -30 }).liftHue, 330);
});

test("默认是恒等，强度 0 也是恒等", () => {
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity({ ...DEFAULT, liftY: 40, amount: 100 }), false);
  assert.equal(isIdentity({ ...DEFAULT, liftY: 40, amount: 0 }), true);
  assert.equal(isIdentity({ ...DEFAULT, amount: 0.4 }), true);
});

test("只动色轮不推亮度也算改过", () => {
  assert.equal(isIdentity({ ...DEFAULT, amount: 100, gainSat: 30 }), false);
  assert.equal(isIdentity({ ...DEFAULT, amount: 100, contrast: 20 }), false);
  assert.equal(isIdentity({ ...DEFAULT, amount: 100, saturation: -20 }), false);
});

test("色轮中心不动，边缘各方向一样远", () => {
  const zero = tintOf(120, 0);
  assert.deepEqual(zero, { r: 0, g: 0, b: 0 });
  const red = tintOf(0, 100);
  assert.ok(red.r > 0.9);
  const cyan = tintOf(180, 100);
  assert.ok(cyan.r < -0.9);
  // 六个基色方向的模长应一致
  const lens = [0, 60, 120, 180, 240, 300].map((h) => {
    const t = tintOf(h, 100);
    return Math.hypot(t.r, t.g, t.b);
  });
  const lo = Math.min(...lens);
  const hi = Math.max(...lens);
  assert.ok(hi - lo < 0.02, `${lo} vs ${hi}`);
});

test("强度 0 一个字节都不动", () => {
  const d = ramp();
  const before = d.slice();
  const res = primaryGrade(d, 256, 4, { ...on({ liftY: 60, gainY: -40, gammaY: 30 }), amount: 0 });
  assert.equal(res.touched, 0);
  assert.deepEqual(d, before);
});

test("暗部轮抬黑位：黑变亮、白不动", () => {
  const d = ramp();
  primaryGrade(d, 256, 4, on({ liftY: 100 }));
  assert.ok(rampAt(d, 0)[0] > 60, `黑位 ${rampAt(d, 0)[0]}`);
  assert.equal(rampAt(d, 255)[0], 255);
});

test("暗部轮压黑位：黑仍为 0、中间变暗", () => {
  const d = ramp();
  primaryGrade(d, 256, 4, on({ liftY: -100 }));
  assert.equal(rampAt(d, 0)[0], 0);
  assert.ok(rampAt(d, 128)[0] < 128);
});

test("亮部轮是乘法：黑不动、亮部变亮", () => {
  const d = ramp();
  primaryGrade(d, 256, 4, on({ gainY: 100 }));
  assert.equal(rampAt(d, 0)[0], 0);
  assert.equal(rampAt(d, 255)[0], 255);
  assert.ok(rampAt(d, 180)[0] > 180);
});

test("中间调轮是幂：两端不动、中间动", () => {
  const d = ramp();
  primaryGrade(d, 256, 4, on({ gammaY: 80, gammaHue: 120, gammaSat: 0 }));
  assert.equal(rampAt(d, 0)[0], 0);
  assert.equal(rampAt(d, 255)[0], 255);
  assert.ok(rampAt(d, 96)[0] > 96, `中间 ${rampAt(d, 96)[0]}`);
});

test("三个轮子的力度量级不写死成一样", () => {
  const t = (extra) => {
    const d = ramp();
    primaryGrade(d, 256, 4, on(extra));
    return rampAt(d, 64)[0] - 64;
  };
  const lift = t({ liftY: 100 });
  const gamma = t({ gammaY: 100 });
  const gain = t({ gainY: 100 });
  assert.ok(lift > 0 && gamma > 0 && gain > 0);
  assert.ok(LIFT_SPAN > 0 && GAMMA_SPAN > 0 && GAIN_SPAN > 0);
  // 增益对暗部几乎没影响（乘法权重跟亮度走）
  assert.ok(gain < lift / 2, `gain ${gain} lift ${lift}`);
});

test("暗部偏蓝：暗处蓝多、亮处不动", () => {
  const d = ramp();
  primaryGrade(d, 256, 4, on({ liftHue: 210, liftSat: 100 }));
  const dark = rampAt(d, 20);
  assert.ok(dark[2] - dark[0] > 20, `${dark}`);
  assert.equal(rampAt(d, 255)[2], 255);
});

test("中间调偏红：中灰被染、两端不动", () => {
  const d = ramp();
  primaryGrade(d, 256, 4, on({ gammaHue: 0, gammaSat: 70 }));
  const mid = rampAt(d, 128);
  assert.ok(mid[0] - mid[2] > 8, `${mid}`);
  assert.ok(Math.abs(rampAt(d, 0)[0] - rampAt(d, 0)[2]) <= 1);
});

test("亮部偏黄：高光红绿一起上", () => {
  const d = ramp();
  primaryGrade(d, 256, 4, on({ gainHue: 55, gainSat: 80 }));
  const light = rampAt(d, 210);
  assert.ok(light[0] - light[2] > 6 && light[1] - light[2] > 4, `${light}`);
});

test("饱和度滑杆单列作用", () => {
  const d = image(8, 8, () => [200, 90, 70]);
  primaryGrade(d, 8, 8, on({ saturation: -100 }));
  const [r, g, b] = at(d, 8, 3, 3);
  assert.ok(Math.abs(r - g) <= 2 && Math.abs(g - b) <= 2, `${r} ${g} ${b}`);
});

test("对比绕着中灰拉伸", () => {
  const d = image(8, 8, () => 96);
  primaryGrade(d, 8, 8, on({ contrast: 100 }));
  assert.ok(at(d, 8, 3, 3)[0] < 96);
  const d2 = image(8, 8, () => 160);
  primaryGrade(d2, 8, 8, on({ contrast: 100 }));
  assert.ok(at(d2, 8, 3, 3)[0] > 160);
});

test("透明度保留，透明像素原样不动", () => {
  const d = image(4, 1, (x) => (x === 0 ? [10, 20, 30, 0] : [10, 20, 30, 128]));
  primaryGrade(d, 4, 1, on({ liftY: 100 }));
  assert.deepEqual(at(d, 4, 0, 0), [10, 20, 30, 0]);
  assert.equal(at(d, 4, 1, 0)[3], 128);
});

test("强度是比例：50% 正好落在 0 与 100 中间", () => {
  const src = () => image(256, 2, (x) => x);
  const a = src();
  const b = src();
  const c = src();
  primaryGrade(a, 256, 2, { ...DEFAULT, amount: 0, gainY: 100 });
  primaryGrade(b, 256, 2, { ...DEFAULT, amount: 50, gainY: 100 });
  primaryGrade(c, 256, 2, { ...DEFAULT, amount: 100, gainY: 100 });
  const va = rampAt(a, 60)[0];
  const vb = rampAt(b, 60)[0];
  const vc = rampAt(c, 60)[0];
  assert.ok(Math.abs(vb - (va + vc) / 2) <= 2, `${va} ${vb} ${vc}`);
});

test("查找表是单调的（不会死白又亮回来）", () => {
  const { r } = buildLuts(on({ liftY: 40, gammaY: 40, gainY: 40, contrast: 40 }));
  for (let v = 1; v < 256; v += 1) assert.ok(r[v] >= r[v - 1], `${v}: ${r[v - 1]} -> ${r[v]}`);
});

test("查找表端点：强度低时 0 与 255 都贴近原值", () => {
  const { r } = buildLuts(on({ liftY: 30, gammaY: 20, gainY: 20 }));
  assert.ok(Math.abs(r[255] - 255) <= 3);
});

test("返回值带上 touched 与 amount", () => {
  const d = ramp();
  const res = primaryGrade(d, 256, 4, on({ gainY: 40 }));
  assert.equal(res.amount, 100);
  assert.ok(res.touched > 0);
  const none = primaryGrade(d, 256, 4, DEFAULT);
  assert.equal(none.touched, 0);
});

test("两次跑结果一致", () => {
  const a = ramp();
  const b = ramp();
  const o = on({ liftY: 30, liftSat: 40, gammaSat: 20, gainY: -20, contrast: 25 });
  primaryGrade(a, 256, 4, o);
  primaryGrade(b, 256, 4, o);
  assert.deepEqual(a, b);
});

test("空输入与 1×1 不崩", () => {
  assert.equal(primaryGrade(new Uint8ClampedArray(0), 0, 0, on({ liftY: 50 })).touched, 0);
  const one = new Uint8ClampedArray([80, 80, 80, 255]);
  assert.equal(primaryGrade(one, 1, 1, on({ liftY: 100 })).touched, 1);
});

test("WHEELS 元数据自洽", () => {
  assert.equal(WHEELS.length, 3);
  for (const w of WHEELS) {
    assert.ok(w.key && w.label && w.hint);
    assert.ok(typeof DEFAULT[w.y] === "number");
    assert.ok(typeof DEFAULT[w.hue] === "number");
    assert.ok(typeof DEFAULT[w.sat] === "number");
  }
});

test("抬黑位不会把白色也抬上去", () => {
  const d = image(4, 4, () => 255);
  primaryGrade(d, 4, 4, on({ liftY: 100 }));
  assert.equal(at(d, 4, 2, 2)[0], 255);
});
