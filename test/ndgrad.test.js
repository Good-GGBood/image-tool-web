import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT,
  PRESETS,
  MAX_ANGLE,
  normalize,
  isIdentity,
  parseColor,
  presetOf,
  weightAt,
  gradSize,
  graduatedNd,
} from "../src/core/ndgrad.js";

/** 造一张 W×H 的中灰图，全部 alpha=255 */
function gray(w, h, v = 200) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < d.length; i += 4) {
    d[i] = v;
    d[i + 1] = v;
    d[i + 2] = v;
    d[i + 3] = 255;
  }
  return d;
}

const px = (d, w, x, y) => {
  const i = (y * w + x) * 4;
  return [d[i], d[i + 1], d[i + 2], d[i + 3]];
};

test("默认参数不动像素：density 与 tintAmount 都是 0", () => {
  const d = gray(8, 8);
  const before = Uint8ClampedArray.from(d);
  const r = graduatedNd(d, 8, 8, DEFAULT);
  assert.equal(r.touched, false);
  assert.deepEqual(Array.from(d), Array.from(before));
  assert.equal(isIdentity(DEFAULT), true);
});

test("参数夹回范围，坏值回落，空对象等于默认", () => {
  const n = normalize({
    angle: 999,
    position: -20,
    feather: 500,
    density: 300,
    tintAmount: -5,
    tint: 42,
  });
  assert.equal(n.angle, 279, "角度按 360 取模，不夹成端点");
  assert.equal(n.position, 0);
  assert.equal(n.feather, 100);
  assert.equal(n.density, 100);
  assert.equal(n.tintAmount, 0);
  assert.equal(n.tint, DEFAULT.tint, "非字符串颜色退回默认");
  assert.deepEqual(normalize({}), normalize(DEFAULT));
  assert.deepEqual(normalize(null), normalize(DEFAULT));
});

test("角度 359 与 360 都归到 0，365 归到 5", () => {
  assert.equal(normalize({ angle: 359 }).angle, 0);
  assert.equal(normalize({ angle: 360 }).angle, 0);
  assert.equal(normalize({ angle: 365 }).angle, 5);
  assert.equal(normalize({ angle: MAX_ANGLE }).angle, 0);
});

test("颜色解析：三位简写、六位、带不带 # 都认，认不出退回默认", () => {
  assert.deepEqual(parseColor("#0a3b6b"), [10, 59, 107]);
  assert.deepEqual(parseColor("0a3b6b"), [10, 59, 107]);
  assert.deepEqual(parseColor("#fff"), [255, 255, 255]);
  assert.deepEqual(parseColor("#abc"), [170, 187, 204]);
  assert.deepEqual(parseColor("nope"), [10, 59, 107]);
  assert.deepEqual(parseColor(null), [10, 59, 107]);
  assert.deepEqual(parseColor("#12345"), [10, 59, 107]);
});

test("默认 90° 压的是上半幅，下半幅原样", () => {
  const w = 40;
  const h = 40;
  const d = gray(w, h);
  const opts = { angle: 90, position: 50, feather: 20, density: 80, tintAmount: 0 };
  const r = graduatedNd(d, w, h, opts);
  assert.equal(r.touched, true);
  const top = px(d, w, 20, 0);
  const bottom = px(d, w, 20, 39);
  assert.ok(top[0] < 60, `上半幅应被压暗，实际 ${top[0]}`);
  assert.equal(bottom[0], 200, "下半幅不该动");
  assert.ok(r.meanWeight > 0.3 && r.meanWeight < 0.7, `平均权重应在一半附近，实际 ${r.meanWeight}`);
});

test("0° 压的是左半幅，180° 压右半幅（方向确实随角度转）", () => {
  const w = 40;
  const h = 20;
  for (const [angle, darkX, lightX] of [
    [0, 2, 37],
    [180, 37, 2],
  ]) {
    const d = gray(w, h);
    graduatedNd(d, w, h, { angle, position: 50, feather: 20, density: 80 });
    assert.ok(px(d, w, darkX, 10)[0] < 60, `angle=${angle} 时 x=${darkX} 该暗`);
    assert.equal(px(d, w, lightX, 10)[0], 200, `angle=${angle} 时 x=${lightX} 该原样`);
  }
});

test("position 是分界线的位置：越大盖得越多，越小盖得越少", () => {
  const w = 20;
  const h = 40;
  const run = (position) => {
    const d = gray(w, h);
    return graduatedNd(d, w, h, { angle: 90, position, feather: 10, density: 80 }).meanWeight;
  };
  const a = run(20);
  const b = run(50);
  const c = run(80);
  assert.ok(a < b && b < c, `权重该随 position 递增（越大盖得越多），实际 ${a} / ${b} / ${c}`);
  assert.ok(c - a > 0.4, "跨度该够大");
});

test("feather 越大过渡带越长：中间值从两行扩散成几十行", () => {
  const w = 8;
  const h = 40;
  const countMid = (feather) => {
    const d = gray(w, h);
    graduatedNd(d, w, h, { angle: 90, position: 50, feather, density: 100 });
    let n = 0;
    for (let y = 0; y < h; y++) {
      const v = px(d, w, 4, y)[0];
      if (v > 2 && v < 198) n++;
    }
    return n;
  };
  const hard = countMid(0);
  const soft = countMid(100);
  assert.ok(hard <= 1, `硬边最多一行中间值，实际 ${hard}`);
  assert.ok(soft >= h * 0.6, `软过渡该有大半行是中间值，实际 ${soft}/${h}`);
  // 顶边两种都该压到底，差别只在过渡带的长度
  const a = gray(w, h);
  const b = gray(w, h);
  graduatedNd(a, w, h, { angle: 90, position: 50, feather: 0, density: 100 });
  graduatedNd(b, w, h, { angle: 90, position: 50, feather: 100, density: 100 });
  assert.ok(px(a, w, 4, 0)[0] < 3 && px(b, w, 4, 0)[0] < 3, "顶边两种都压满");
});

test("feather=0 是硬边，没有中间态（只出现在分界那一行）", () => {
  const w = 4;
  const h = 20;
  const d = gray(w, h);
  graduatedNd(d, w, h, { angle: 90, position: 50, feather: 0, density: 100 });
  const vals = [];
  for (let y = 0; y < h; y++) vals.push(px(d, w, 2, y)[0]);
  const uniq = [...new Set(vals)].sort((a, b) => a - b);
  assert.ok(uniq.length <= 3, `硬边不该有渐变：${uniq.join(",")}`);
  assert.equal(uniq[0], 0);
  assert.equal(uniq[uniq.length - 1], 200);
});

test("weightAt 与主过程算出来的遮罩一致", () => {
  const w = 60;
  const h = 40;
  const opts = { angle: 33, position: 55, feather: 40, density: 100 };
  const d = gray(w, h, 255);
  graduatedNd(d, w, h, opts);
  for (const [x, y] of [[0, 0], [30, 20], [59, 39], [10, 30], [50, 5]]) {
    const expect = 255 * (1 - weightAt((x + 0.5) / w, (y + 0.5) / h, opts, w, h));
    const got = px(d, w, x, y)[0];
    assert.ok(Math.abs(got - expect) <= 2, `(${x},${y}) 期望 ${expect.toFixed(1)} 实得 ${got}`);
  }
});

test("染色是按权重混过去，不是整幅换色", () => {
  const w = 20;
  const h = 20;
  const d = gray(w, h, 200);
  graduatedNd(d, w, h, { angle: 90, position: 50, feather: 2, density: 0, tint: "#ff0000", tintAmount: 100 });
  const top = px(d, w, 10, 1);
  const bottom = px(d, w, 10, 18);
  assert.deepEqual(top.slice(0, 3), [255, 0, 0], "压满的一侧应该是纯染色");
  assert.deepEqual(bottom.slice(0, 3), [200, 200, 200], "另一侧原样");
});

test("压满那一侧：染色在里面、减光在外面（先染后压）", () => {
  const w = 10;
  const h = 10;
  const d = gray(w, h, 255);
  graduatedNd(d, w, h, { angle: 90, position: 50, feather: 2, density: 50, tint: "#ffffff", tintAmount: 100 });
  const top = px(d, w, 5, 0)[0];
  // 白色染到 255，再被减光压 50% → 128
  assert.ok(Math.abs(top - 128) <= 2, `纯白染色 + 压 50% 应该是 128，实际 ${top}`);
  // 反过来：黑染料 + 不压暗，应该被染成黑
  const e = gray(w, h, 255);
  graduatedNd(e, w, h, { angle: 90, position: 50, feather: 2, density: 0, tint: "#000000", tintAmount: 100 });
  assert.ok(px(e, w, 5, 0)[0] < 3, "黑染料拉满该是黑");
});

test("透明像素不参与：铺在棋盘格上不会出现灰块", () => {
  const w = 8;
  const h = 8;
  const d = new Uint8ClampedArray(w * h * 4);
  const r = graduatedNd(d, w, h, { angle: 90, position: 50, feather: 10, density: 100 });
  assert.equal(r.touched, false);
  assert.equal(r.meanWeight > 0, true, "权重照算（它描述的是镜片覆盖范围，跟有没有像素无关）");
  for (let i = 0; i < d.length; i += 4) {
    assert.equal(d[i], 0);
    assert.equal(d[i + 3], 0);
  }
});

test("alpha 一律不动", () => {
  const w = 8;
  const h = 8;
  const d = gray(w, h);
  for (let i = 3; i < d.length; i += 4) d[i] = 128;
  graduatedNd(d, w, h, { angle: 90, position: 50, feather: 10, density: 100 });
  for (let i = 3; i < d.length; i += 4) assert.equal(d[i], 128);
});

test("同一份参数永远同一结果（无随机）", () => {
  const a = gray(16, 16);
  const b = gray(16, 16);
  const opts = { angle: 217, position: 31, feather: 47, density: 63, tint: "#2255aa", tintAmount: 25 };
  graduatedNd(a, 16, 16, opts);
  graduatedNd(b, 16, 16, opts);
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("预设都合法，且除「不压」之外都真的改变画面", () => {
  assert.ok(PRESETS.length >= 5);
  for (const p of PRESETS) {
    const o = presetOf(p.key);
    const n = normalize(o);
    assert.ok(n.density >= 0 && n.density <= 100, `${p.key} density 越界`);
    assert.ok(n.feather >= 0 && n.feather <= 100, `${p.key} feather 越界`);
    if (p.key === "none") {
      assert.equal(isIdentity(n), true, "不压必须是恒等");
      continue;
    }
    assert.equal(isIdentity(n), false, `${p.key} 应该是有效果的`);
    const d = gray(32, 32);
    assert.equal(graduatedNd(d, 32, 32, o).touched, true, `${p.key} 应该真的改像素`);
  }
});

test("预设是副本：改一份不影响下一次", () => {
  const a = presetOf("sky");
  a.density = 999;
  assert.notEqual(presetOf("sky").density, 999);
});

test("未知预设键退回「不压」", () => {
  assert.deepEqual(presetOf("nope"), presetOf("none"));
});

test("不改画幅", () => {
  assert.deepEqual(gradSize(1234, 567), { width: 1234, height: 567 });
  assert.deepEqual(gradSize(0, 0), { width: 1, height: 1 });
});

test("1×1 与空缓冲不崩", () => {
  const d = gray(1, 1);
  const r = graduatedNd(d, 1, 1, { angle: 90, position: 50, feather: 10, density: 100 });
  assert.equal(typeof r.meanWeight, "number");
  assert.equal(graduatedNd(null, 4, 4, DEFAULT).touched, false);
  assert.equal(graduatedNd(new Uint8ClampedArray(0), 0, 0, { density: 50 }).touched, false);
});

test("整幅罩一层（position=100、feather=100）到处都压，但不均匀", () => {
  const w = 24;
  const h = 24;
  const d = gray(w, h);
  const r = graduatedNd(d, w, h, presetOf("wash"));
  assert.equal(r.touched, true);
  assert.ok(r.meanWeight > 0.3, `wash 应该大部分区域都有权重，实际 ${r.meanWeight}`);
  const corner = px(d, w, 0, 0)[0];
  const other = px(d, w, 23, 23)[0];
  assert.ok(corner !== other, "罩一层不等于整幅压平，两端权重该不同");
});
