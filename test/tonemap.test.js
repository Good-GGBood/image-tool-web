import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  OPERATORS,
  normalize,
  isIdentity,
  startOf,
  gainOf,
  mapLuma,
  tonemap,
} from "../src/core/tonemap.js";

/** 造一张 RGBA 图，像素由函数给。 */
function makeImage(width, height, fn) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4;
      const [r, g, b, a = 255] = fn(x, y);
      data[p] = r;
      data[p + 1] = g;
      data[p + 2] = b;
      data[p + 3] = a;
    }
  }
  return data;
}

function px(data, width, x, y) {
  const p = (y * width + x) * 4;
  return [data[p], data[p + 1], data[p + 2], data[p + 3]];
}

function mean(data) {
  let sum = 0;
  let n = 0;
  for (let p = 0; p < data.length; p += 4) {
    sum += (data[p] + data[p + 1] + data[p + 2]) / 3;
    n += 1;
  }
  return sum / n;
}

test("tonemap: 默认不动任何像素", () => {
  const data = makeImage(8, 6, (x, y) => [x * 30, y * 30, 200]);
  const before = Array.from(data);
  const res = tonemap(data, 8, 6, DEFAULT);
  assert.equal(res.touched, false);
  assert.equal(res.px, 0);
  assert.deepEqual(Array.from(data), before);
});

test("tonemap: isIdentity 只看强度，其它参数不独自生效", () => {
  assert.equal(isIdentity(null), true);
  assert.equal(isIdentity({}), true);
  assert.equal(isIdentity({ strength: 0, exposure: 100, detail: 100 }), true);
  assert.equal(isIdentity({ strength: 0.5 }), true);
  assert.equal(isIdentity({ strength: 1 }), false);
  assert.equal(DEFAULT.strength, 0, "默认强度必须是 0：不然每张图一进面板就被改");
});

test("tonemap: normalize 夹值、坏字段回到默认、坏算子回退", () => {
  const o = normalize({
    operator: "不存在",
    strength: 999,
    exposure: -999,
    whitePoint: 0,
    detail: 999,
  });
  assert.equal(o.operator, DEFAULT.operator);
  assert.equal(o.strength, 100);
  assert.equal(o.exposure, -100);
  assert.equal(o.whitePoint, 10);
  assert.equal(o.detail, 100);

  const empty = normalize({
    operator: "",
    strength: "",
    exposure: null,
    whitePoint: undefined,
    detail: "",
  });
  assert.equal(empty.operator, DEFAULT.operator);
  assert.equal(empty.strength, DEFAULT.strength);
  assert.equal(empty.exposure, DEFAULT.exposure);
  assert.equal(empty.whitePoint, DEFAULT.whitePoint);
  assert.equal(empty.detail, DEFAULT.detail);
});

test("tonemap: 白点与增益的换算", () => {
  assert.ok(Math.abs(startOf(50) - 0.5) < 1e-9);
  assert.ok(Math.abs(startOf(70) - 0.7) < 1e-9);
  assert.equal(startOf(0), 0.1);
  assert.equal(startOf(999), 1);
  assert.equal(gainOf(0), 1);
  assert.equal(gainOf(100), 4);
  assert.equal(gainOf(-100), 0.25);
});

test("tonemap: 三种算子都单调、有界，且白点以上收拢", () => {
  const start = 0.7;
  for (const [key] of OPERATORS) {
    assert.ok(Math.abs(mapLuma(start, key, start) - start) < 1e-6, `${key} 在白点处不连续`);
    assert.ok(mapLuma(1, key, start) < 0.95, `${key} 白点以上没收拢`);
    if (key === "shoulder") {
      assert.ok(Math.abs(mapLuma(0.3, key, start) - 0.3) < 1e-6, "shoulder 不该动白点以下的量");
    }
    if (key === "film") {
      assert.ok(mapLuma(0.3, key, start) < 0.3, "film 的趾部该把暗部压下去");
    }
    if (key === "log") {
      assert.ok(mapLuma(0.3, key, start) > 0.3, "log 该把暗部抬起来");
    }
    let prev = -1;
    for (let i = 0; i <= 200; i += 1) {
      const v = mapLuma((i / 200) * 1.6, key, start);
      assert.ok(v >= prev, `${key} 在 ${i} 处不单调`);
      assert.ok(v >= 0 && v <= 1, `${key} 越界`);
      prev = v;
    }
  }
});

test("tonemap: 白点以上超出 1 的光也能被压回范围里", () => {
  for (const [key] of OPERATORS) {
    assert.ok(mapLuma(3, key, 0.7) <= 1, `${key} 没压到 1 以内`);
    assert.ok(mapLuma(100, key, 0.7) <= 1, `${key} 极亮处溢出`);
  }
});

test("tonemap: 亮部被压下来，两段高光重新分得开", () => {
  const data = makeImage(20, 20, (x, y) => (y < 10 ? [255, 255, 255] : [230, 230, 230]));
  const res = tonemap(data, 20, 20, { strength: 100, operator: "shoulder", whitePoint: 50 });
  assert.equal(res.touched, true);
  const top = px(data, 20, 5, 2);
  const mid = px(data, 20, 5, 15);
  assert.ok(top[0] < 250, `纯白没被压下来：${top[0]}`);
  assert.ok(top[0] > mid[0], `两段高光塌成一片：${top[0]} vs ${mid[0]}`);
});

test("tonemap: 曝光拉高后整幅变亮", () => {
  const data = makeImage(16, 16, (x, y) => [80 + x * 8, 80 + y * 8, 120]);
  const before = mean(data);
  tonemap(data, 16, 16, { strength: 100, exposure: 60 });
  assert.ok(mean(data) > before + 4, `没变亮：${before} → ${mean(data)}`);
});

test("tonemap: 按比例映射，暖白压完还是暖的（不去饱和）", () => {
  const data = makeImage(24, 12, (x) => (x < 12 ? [255, 250, 240] : [90, 90, 90]));
  tonemap(data, 24, 12, { strength: 100, whitePoint: 40 });
  const white = px(data, 24, 3, 3);
  assert.ok(white[0] > white[2] + 5, `白墙去饱和成了灰：${white.slice(0, 3).join(",")}`);
  assert.ok(white[0] > 150, `白墙被压过头：${white[0]}`);
});

test("tonemap: 强度是混合，50% 落在原样与满强度之间", () => {
  const src = makeImage(16, 16, () => [255, 250, 245]);
  const full = new Uint8ClampedArray(src);
  const half = new Uint8ClampedArray(src);
  tonemap(full, 16, 16, { strength: 100, whitePoint: 50 });
  tonemap(half, 16, 16, { strength: 50, whitePoint: 50 });
  const a = px(src, 16, 0, 0)[0];
  const b = px(full, 16, 0, 0)[0];
  const c = px(half, 16, 0, 0)[0];
  assert.ok(b < a, `满强度没压下去：${a} → ${b}`);
  assert.ok(c < a && c > b, `半强度不在中间：原 ${a} 满 ${b} 半 ${c}`);
});

test("tonemap: 局部细节拉高局部反差（同图比全局映射更散）", () => {
  // 大块亮面旁边跟着一圈中间调：全局映射会把亮面和它周围一起压平，
  // 局部映射按「这块基底有多亮」分开压，亮暗两边的差反而被拉开。
  const src = makeImage(80, 80, (x, y) => {
    const d = Math.hypot(x - 40, y - 40);
    const v = d < 14 ? 250 : d < 26 ? 150 : 60;
    return [v, v, v];
  });
  const flat = new Uint8ClampedArray(src);
  const local = new Uint8ClampedArray(src);
  const opts = { strength: 100, exposure: 30, whitePoint: 40 };
  tonemap(flat, 80, 80, { ...opts, detail: 0 });
  tonemap(local, 80, 80, { ...opts, detail: 100 });

  const spread = (data) => {
    let sum = 0;
    let sq = 0;
    let n = 0;
    for (let p = 0; p < data.length; p += 4) {
      const v = (data[p] + data[p + 1] + data[p + 2]) / 3;
      sum += v;
      sq += v * v;
      n += 1;
    }
    return sq / n - (sum / n) ** 2;
  };
  assert.ok(spread(local) > spread(flat) * 1.02, `局部映射没有拉开反差：${spread(flat)} → ${spread(local)}`);
});

test("tonemap: 透明像素一个字节都不动", () => {
  const data = makeImage(10, 10, (x) => (x < 5 ? [255, 240, 230, 0] : [200, 200, 200, 255]));
  tonemap(data, 10, 10, { strength: 100 });
  for (let x = 0; x < 5; x += 1) {
    assert.deepEqual(px(data, 10, x, 0), [255, 240, 230, 0], "透明像素被改了");
  }
});

test("tonemap: alpha 保持不变", () => {
  const data = makeImage(8, 8, (x) => [180, 170, 160, 100 + x]);
  const alphas = [];
  for (let x = 0; x < 8; x += 1) alphas.push(px(data, 8, x, 0)[3]);
  tonemap(data, 8, 8, { strength: 100, exposure: 40 });
  for (let x = 0; x < 8; x += 1) assert.equal(px(data, 8, x, 0)[3], alphas[x]);
});

test("tonemap: 纯黑不发光", () => {
  const data = makeImage(6, 6, () => [0, 0, 0]);
  tonemap(data, 6, 6, { strength: 100, exposure: 100, detail: 100 });
  assert.deepEqual(px(data, 6, 0, 0), [0, 0, 0, 255], "纯黑被抬起来了");
});

test("tonemap: 同参数两次结果一致", () => {
  const a = makeImage(20, 16, (x, y) => [(x * 13) % 256, (y * 17) % 256, 140]);
  const b = new Uint8ClampedArray(a);
  const opts = { strength: 70, operator: "film", exposure: 20, detail: 40 };
  tonemap(a, 20, 16, opts);
  tonemap(b, 20, 16, opts);
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("tonemap: 小图与坏数据不崩", () => {
  const one = makeImage(1, 1, () => [128, 128, 128]);
  const res1 = tonemap(one, 1, 1, { strength: 100, detail: 100 });
  assert.equal(typeof res1.touched, "boolean");

  const res2 = tonemap(new Uint8ClampedArray(0), 0, 0, { strength: 100 });
  assert.equal(res2.touched, false);

  const res3 = tonemap(new Uint8ClampedArray(12), 8, 8, { strength: 100 });
  assert.equal(res3.touched, false);
  assert.equal(res3.px, 0);
});

test("tonemap: 三种算子结果互不相同", () => {
  const outs = [];
  for (const [key] of OPERATORS) {
    const data = makeImage(24, 24, (x, y) => [(x * 10) % 256, (y * 10) % 256, 200]);
    const res = tonemap(data, 24, 24, { strength: 100, operator: key, whitePoint: 40 });
    assert.equal(res.touched, true, `${key} 没动`);
    outs.push(Array.from(data).join(","));
  }
  assert.notEqual(outs[0], outs[1]);
  assert.notEqual(outs[1], outs[2]);
  assert.notEqual(outs[0], outs[2]);
});

test("tonemap: 白点越高，保留下来的亮部越多", () => {
  const low = makeImage(16, 16, () => [220, 220, 220]);
  const high = makeImage(16, 16, () => [220, 220, 220]);
  tonemap(low, 16, 16, { strength: 100, whitePoint: 20 });
  tonemap(high, 16, 16, { strength: 100, whitePoint: 100 });
  assert.ok(px(low, 16, 0, 0)[0] < px(high, 16, 0, 0)[0], "白点没起作用");
});
