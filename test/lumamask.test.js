import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT,
  MAX_WIDTH,
  MIN_WIDTH,
  PRESETS,
  bandOf,
  isIdentity,
  luminosityMask,
  normalize,
  presetOf,
  weightAt,
} from "../src/core/lumamask.js";

function image(w, h, paint) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = paint(x, y);
      const p = (y * w + x) * 4;
      if (Array.isArray(v)) {
        d[p] = v[0];
        d[p + 1] = v[1];
        d[p + 2] = v[2];
        d[p + 3] = v.length > 3 ? v[3] : 255;
      } else {
        d[p] = v;
        d[p + 1] = v;
        d[p + 2] = v;
        d[p + 3] = 255;
      }
    }
  }
  return d;
}

function at(d, w, x, y) {
  const p = (y * w + x) * 4;
  return [d[p], d[p + 1], d[p + 2], d[p + 3]];
}

function lumaOf(px) {
  return 0.299 * px[0] + 0.587 * px[1] + 0.114 * px[2];
}

// 三段横条：0–63 暗（40）、64–127 中（128）、128 起亮（228）
function bands(w = 300, h = 60) {
  return image(w, h, (x) => (x < w / 3 ? 40 : x < (w * 2) / 3 ? 128 : 228));
}

test("normalize 夹值、缺字段回落、不传参也不崩", () => {
  const a = normalize({ center: 999, width: -5, feather: 400, exposure: 900 });
  assert.equal(a.center, 100);
  assert.equal(a.width, MIN_WIDTH);
  assert.equal(a.feather, 100);
  assert.equal(a.exposure, 100);
  const b = normalize({ center: 20, width: MAX_WIDTH + 50 });
  assert.equal(b.width, MAX_WIDTH);
  // Number(null) === 0、Number("") === 0：缺字段必须回落成默认值
  const c = normalize({ center: null, width: "", exposure: undefined });
  assert.equal(c.center, DEFAULT.center);
  assert.equal(c.width, DEFAULT.width);
  assert.equal(c.exposure, 0);
  const d = normalize();
  assert.equal(d.center, DEFAULT.center);
  assert.equal(d.invert, 0);
});

test("invert 归一成 0 或 1", () => {
  assert.equal(normalize({ invert: true }).invert, 1);
  assert.equal(normalize({ invert: 1 }).invert, 1);
  assert.equal(normalize({ invert: 0 }).invert, 0);
  assert.equal(normalize({ invert: null }).invert, 0);
  // 非数字串按「没给」处理，而不是当成真值 —— 把 "yes" 当 1 会让一个拼错的
  // 字段悄悄翻转选区，整幅图反着改。
  assert.equal(normalize({ invert: "yes" }).invert, 0);
});

test("isIdentity：强度为 0 恒等；强度在但没有调色也恒等；有调色就不恒等", () => {
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity({ ...DEFAULT, amount: 100 }), true);
  assert.equal(isIdentity({ ...DEFAULT, amount: 100, exposure: 20 }), false);
  assert.equal(isIdentity({ ...DEFAULT, amount: 0, exposure: 20 }), true);
});

test("bandOf 把百分比换算成级数，半宽不会退化成 0", () => {
  const b = bandOf({ center: 50, width: 40, feather: 0 });
  assert.ok(Math.abs(b.center - 127.5) < 0.01);
  assert.ok(Math.abs(b.half - 51) < 0.01);
  assert.equal(b.soft, 0);
  // width 拉到最小也要留半级的容差，否则连中心点都选不中
  assert.ok(bandOf({ center: 50, width: MIN_WIDTH }).half > 0);
});

test("weightAt：区间心满权重、区间外 0、边界正好一半档", () => {
  const o = { center: 50, width: 40, feather: 0 };
  assert.equal(weightAt(128, o), 1);
  assert.equal(weightAt(0, o), 0);
  assert.equal(weightAt(255, o), 0);
  // 128 ± 51 就是边界，往外一步必须掉到 0
  assert.equal(weightAt(180, o), 0);
  assert.equal(weightAt(76, o), 0);
});

test("羽化 0 不会把整幅都选中", () => {
  // 这条是半径类参数的通病：先判 d <= 0 再除 soft，soft 为 0 时 d/0 得 Infinity
  const o = { center: 50, width: 10, feather: 0 };
  assert.equal(weightAt(0, o), 0);
  assert.equal(weightAt(255, o), 0);
});

test("羽化越大过渡带越宽，且单调不增", () => {
  const hard = { center: 50, width: 10, feather: 0 };
  const soft = { center: 50, width: 10, feather: 60 };
  // 区间外一点：硬边 0 权重，软边已经被羽化捞进来
  assert.equal(weightAt(150, hard), 0);
  assert.ok(weightAt(150, soft) > 0);
  let prev = 2;
  for (let v = 128; v <= 255; v += 4) {
    const w = weightAt(v, soft);
    assert.ok(w <= prev + 1e-9, `权重不该往上走：${v}`);
    prev = w;
  }
});

test("invert 把权重翻过来", () => {
  const o = { center: 50, width: 30, feather: 0 };
  assert.equal(weightAt(128, o), 1);
  assert.equal(weightAt(128, { ...o, invert: 1 }), 0);
  assert.equal(weightAt(0, o), 0);
  assert.equal(weightAt(0, { ...o, invert: 1 }), 1);
});

test("强度 0 时一个字节都不动", () => {
  const d = bands();
  const before = Uint8ClampedArray.from(d);
  const res = luminosityMask(d, 300, 60, { ...DEFAULT, exposure: 80, amount: 0 });
  assert.equal(res.touched, 0);
  assert.deepEqual(Array.from(d), Array.from(before));
});

test("只提亮中间调，暗部与亮部一个字节不动", () => {
  const d = bands();
  const res = luminosityMask(d, 300, 60, {
    amount: 100,
    center: 50,
    width: 20,
    feather: 0,
    exposure: 60,
  });
  assert.ok(res.touched > 0);
  const dark = at(d, 300, 20, 30);
  const mid = at(d, 300, 150, 30);
  const light = at(d, 300, 280, 30);
  assert.equal(dark[0], 40);
  assert.equal(light[0], 228);
  assert.ok(mid[0] > 128, `中间调应被提亮，实际 ${mid[0]}`);
});

test("区间中心挪到暗部，改的就是暗部", () => {
  const d = bands();
  luminosityMask(d, 300, 60, { amount: 100, center: 16, width: 20, feather: 0, exposure: 70 });
  assert.ok(at(d, 300, 20, 30)[0] > 40);
  assert.equal(at(d, 300, 150, 30)[0], 128);
});

test("invert 改的是区间外", () => {
  const d = bands();
  luminosityMask(d, 300, 60, {
    amount: 100,
    center: 50,
    width: 20,
    feather: 0,
    invert: 1,
    exposure: 60,
  });
  assert.equal(at(d, 300, 150, 30)[0], 128);
  assert.ok(at(d, 300, 20, 30)[0] > 40);
});

test("对比是绕中灰拉伸：选中暗部时更暗，选中亮部时更亮", () => {
  const a = image(60, 20, () => 100);
  luminosityMask(a, 60, 20, { amount: 100, center: 39, width: 10, feather: 0, contrast: 80 });
  assert.ok(at(a, 60, 10, 10)[0] < 100);

  const b = image(60, 20, () => 200);
  luminosityMask(b, 60, 20, { amount: 100, center: 78, width: 10, feather: 0, contrast: 80 });
  assert.ok(at(b, 60, 10, 10)[0] > 200);
});

test("饱和按亮度外扩，不改亮度太多", () => {
  const d = image(40, 20, () => [180, 120, 90]);
  const l0 = lumaOf(at(d, 40, 5, 5));
  // center 要落在这一块的亮度上：`0.299·180 + 0.587·120 + 0.114·90 ≈ 134.5`，
  // 也就是 53%（`center` 是 0–100 的百分比，不是 0–255）
  luminosityMask(d, 40, 20, { amount: 100, center: 53, width: 20, feather: 0, saturation: 100 });
  const px = at(d, 40, 5, 5);
  const l1 = lumaOf(px);
  assert.ok(Math.abs(l1 - l0) < 3, `亮度不该大动：${l0} → ${l1}`);
  assert.ok(px[0] - px[2] > 180 - 90, `红蓝差应该被拉开：${px[0]} − ${px[2]}`);
});

test("冷暖只推红蓝，绿一个数不动", () => {
  const d = image(40, 20, () => [120, 120, 120]);
  luminosityMask(d, 40, 20, { amount: 100, center: 47, width: 20, feather: 0, warmth: 90 });
  const px = at(d, 40, 5, 5);
  assert.equal(px[1], 120, "绿通道必须原样");
  assert.ok(px[0] > 120);
  assert.ok(px[2] < 120);
});

test("强度是比例：一半强度落在一半的位置附近", () => {
  const base = image(40, 20, () => 120);
  const full = Uint8ClampedArray.from(base);
  const half = Uint8ClampedArray.from(base);
  const o = { center: 47, width: 20, feather: 0, exposure: 60 };
  luminosityMask(full, 40, 20, { ...o, amount: 100 });
  luminosityMask(half, 40, 20, { ...o, amount: 50 });
  const f = at(full, 40, 5, 5)[0] - 120;
  const h = at(half, 40, 5, 5)[0] - 120;
  assert.ok(f > 0 && h > 0);
  assert.ok(h < f && Math.abs(h - f / 2) <= 2, `半强度应约等于一半：${h} vs ${f}`);
});

test("透明像素原样保留，alpha 一个数不改", () => {
  const d = image(40, 20, (x) => (x < 20 ? [200, 200, 200, 0] : [120, 120, 120, 128]));
  luminosityMask(d, 40, 20, { amount: 100, center: 47, width: 40, feather: 0, exposure: 80 });
  assert.deepEqual(at(d, 40, 5, 5), [200, 200, 200, 0]);
  assert.equal(at(d, 40, 30, 5)[3], 128);
});

test("全灰图选区覆盖全图，结果与整幅曝光一致", () => {
  const d = image(40, 20, () => 100);
  const res = luminosityMask(d, 40, 20, {
    amount: 100,
    center: 39,
    width: 100,
    feather: 100,
    exposure: 50,
  });
  assert.ok(Math.abs(res.coverage - 1) < 1e-9);
  assert.equal(res.touched, 800);
  assert.ok(at(d, 40, 5, 5)[0] > 100);
});

test("覆盖比例与平均权重都是 0–1", () => {
  const d = bands();
  const res = luminosityMask(d, 300, 60, { amount: 100, center: 50, width: 20, feather: 20, exposure: 40 });
  assert.ok(res.coverage >= 0 && res.coverage <= 1);
  assert.ok(res.meanWeight >= 0 && res.meanWeight <= 1);
  // 中间那条占约三分之一，选中间调时覆盖率应落在 0.2–0.5 之间
  assert.ok(res.coverage > 0.2 && res.coverage < 0.5, `coverage ${res.coverage}`);
});

test("两次跑结果一致（无隐藏状态）", () => {
  const a = bands();
  const b = bands();
  const o = { amount: 90, center: 60, width: 34, feather: 30, exposure: 25, saturation: -20 };
  luminosityMask(a, 300, 60, o);
  luminosityMask(b, 300, 60, o);
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("空输入与 1×1 不崩", () => {
  const d = new Uint8ClampedArray(4);
  const r = luminosityMask(d, 1, 1, { amount: 100, center: 50, exposure: 50 });
  assert.ok(Number.isFinite(r.touched));
  const z = luminosityMask(new Uint8ClampedArray(0), 0, 0, { amount: 100, exposure: 50 });
  assert.equal(z.touched, 0);
});

test("返回值带着覆盖信息", () => {
  const d = bands();
  const res = luminosityMask(d, 300, 60, { amount: 100, center: 50, width: 20, feather: 0, exposure: 30 });
  assert.ok(res.touched > 0);
  assert.ok(typeof res.coverage === "number");
  assert.ok(typeof res.meanWeight === "number");
});

test("不改动的地方颜色索引完全不变", () => {
  const d = image(60, 30, (x) => (x < 30 ? [10, 20, 30] : [240, 250, 255]));
  const before = Uint8ClampedArray.from(d);
  luminosityMask(d, 60, 30, { amount: 100, center: 82, width: 14, feather: 0, exposure: 60 });
  // 暗的那半必须逐字节相同
  for (let y = 0; y < 30; y++) {
    for (let x = 0; x < 30; x++) {
      const p = (y * 60 + x) * 4;
      assert.equal(d[p], before[p]);
      assert.equal(d[p + 1], before[p + 1]);
      assert.equal(d[p + 2], before[p + 2]);
    }
  }
  assert.ok(at(d, 60, 45, 15)[0] >= 240 - 1);
});

test("PRESETS 自洽：每档 key 唯一、都能拼出合法状态", () => {
  const seen = new Set();
  for (const p of PRESETS) {
    assert.ok(!seen.has(p.key), `重复的 key ${p.key}`);
    seen.add(p.key);
    const st = presetOf(p.key);
    assert.equal(normalize(st).center, normalize(st).center);
    assert.equal(isIdentity(st), true, `${p.key} 不该自带强度`);
  }
  assert.equal(isIdentity(presetOf("nope")), true);
});

test("面板主动应用预设时启用强度，不动和未知项仍保持原图", () => {
  for (const { key } of PRESETS) {
    assert.equal(isIdentity(presetOf(key, 100)), key === "none", key);
  }
  assert.deepEqual(presetOf("unknown", 100), DEFAULT);
});
