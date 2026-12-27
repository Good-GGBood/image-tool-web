import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  MIN_INK,
  MAX_INK,
  PAPER_STOPS,
  PRESETS,
  normalize,
  isIdentity,
  presetOf,
  tintOf,
  paperLabel,
  rgbToCmyk,
  cmykToRgb,
  limitInk,
  inkOverflow,
  softProof,
} from "../src/core/cmyk.js";

const make = (w, h, fn) => {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const p = (y * w + x) * 4;
      const [r, g, b, a] = fn(x, y);
      d[p] = r;
      d[p + 1] = g;
      d[p + 2] = b;
      d[p + 3] = a ?? 255;
    }
  }
  return d;
};

const at = (d, w, x, y) => {
  const p = (y * w + x) * 4;
  return [d[p], d[p + 1], d[p + 2], d[p + 3]];
};

const sum = (p) => p[0] + p[1] + p[2];

test("默认是不打样", () => {
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity(undefined), true);
  assert.equal(isIdentity(null), true);
  assert.equal(isIdentity({ amount: 0.2 }), true);
  assert.equal(isIdentity({ amount: 100 }), false);
});

test("参数夹回合法区间，坏值退回默认", () => {
  const o = normalize({ amount: 500, inkLimit: 10, gcr: -20, paper: -5, gain: 300, mark: 900 });
  assert.equal(o.amount, 100);
  assert.equal(o.inkLimit, MIN_INK);
  assert.equal(o.gcr, 0);
  assert.equal(o.paper, 0);
  assert.equal(o.gain, 100);
  assert.equal(o.mark, 100);
  assert.equal(normalize({ inkLimit: 9999 }).inkLimit, MAX_INK);
  const bad = normalize({ amount: "", inkLimit: null, gcr: NaN, gain: undefined });
  assert.equal(bad.amount, DEFAULT.amount);
  assert.equal(bad.inkLimit, DEFAULT.inkLimit);
  assert.equal(bad.gcr, DEFAULT.gcr);
  assert.equal(bad.gain, DEFAULT.gain);
  assert.equal(normalize(null).amount, DEFAULT.amount);
});

test("五个预设都合法，未知 key 返回 null", () => {
  assert.equal(PRESETS.length, 5);
  for (const p of PRESETS) {
    const o = normalize(p);
    assert.ok(o.inkLimit >= MIN_INK && o.inkLimit <= MAX_INK, p.key);
    assert.ok(o.gcr >= 0 && o.gcr <= 100, p.key);
    assert.ok(o.gain >= 0 && o.gain <= 100, p.key);
  }
  assert.equal(presetOf("nope"), null);
  assert.equal(presetOf("news").inkLimit, 240);
});

test("纸张色偏：档位越高越黄，0 档不带偏色", () => {
  const zero = tintOf(0);
  assert.ok(Math.abs(zero[0]) < 1e-9 && Math.abs(zero[1]) < 1e-9 && Math.abs(zero[2]) < 1e-9);
  const news = tintOf(100);
  assert.ok(news[0] > 0 && news[2] < 0, `新闻纸该偏黄，实际 ${news}`);
  assert.ok(tintOf(50)[0] < news[0], "半档的偏色要更轻");
});

test("纸张档位给得出名字", () => {
  assert.equal(paperLabel(0), "铜版纸");
  assert.equal(paperLabel(100), "新闻纸");
  assert.equal(paperLabel(28), "胶版纸");
  assert.equal(PAPER_STOPS.length, 4);
});

test("RGB→CMYK：纯黑满黑、纯白全空", () => {
  assert.deepEqual(rgbToCmyk(0, 0, 0, 100), [0, 0, 0, 1]);
  assert.deepEqual(rgbToCmyk(255, 255, 255, 60), [0, 0, 0, 0]);
});

test("RGB→CMYK：纯红没有青，品与黄各一", () => {
  const [c, m, y] = rgbToCmyk(255, 0, 0, 60);
  assert.ok(Math.abs(c) < 1e-9, `青该是 0，实际 ${c}`);
  assert.ok(m > 0.99 && y > 0.99, `品 ${m} 黄 ${y}`);
});

test("GCR 越大黑版越重，GCR 0 完全不出黑", () => {
  assert.equal(rgbToCmyk(90, 110, 80, 0)[3], 0);
  const low = rgbToCmyk(90, 110, 80, 30)[3];
  const high = rgbToCmyk(90, 110, 80, 100)[3];
  assert.ok(high > low, `${low} vs ${high}`);
});

test("CMYK 往返回到原色", () => {
  for (const [r, g, b] of [
    [0, 0, 0],
    [255, 255, 255],
    [200, 57, 43],
    [47, 126, 200],
    [128, 128, 128],
    [12, 240, 33],
  ]) {
    const back = cmykToRgb(...rgbToCmyk(r, g, b, 60));
    assert.ok(Math.abs(back[0] - r) < 1.5, `R ${r} -> ${back[0]}`);
    assert.ok(Math.abs(back[1] - g) < 1.5, `G ${g} -> ${back[1]}`);
    assert.ok(Math.abs(back[2] - b) < 1.5, `B ${b} -> ${back[2]}`);
  }
});

test("油墨总量没超时一个数都不改", () => {
  const r = limitInk([0.2, 0.2, 0.2, 0.2], 300);
  assert.equal(r.over, 0);
  assert.deepEqual(r.cmyk, [0.2, 0.2, 0.2, 0.2]);
});

test("超总量时按比例减青品黄，黑一点不动", () => {
  const r = limitInk([0.7, 0.7, 0.7, 0.6], 240);
  assert.ok(r.over > 0, "该报超量");
  assert.equal(r.cmyk[3], 0.6, "黑必须留着");
  const total = (r.cmyk[0] + r.cmyk[1] + r.cmyk[2] + r.cmyk[3]) * 100;
  assert.ok(Math.abs(total - 240) < 0.01, `总量该正好落到上限，实际 ${total}`);
  assert.ok(Math.abs(r.cmyk[0] - r.cmyk[1]) < 1e-9, "三层等比缩");
});

test("压到极限时黑也原样保留，总量正好落在上限", () => {
  const r = limitInk([0.9, 0.9, 0.9, 0.9], 200);
  assert.equal(r.cmyk[3], 0.9, "黑一点都不能动");
  for (const v of r.cmyk) assert.ok(v >= 0 && Number.isFinite(v), `坏值 ${v}`);
  const total = (r.cmyk[0] + r.cmyk[1] + r.cmyk[2] + r.cmyk[3]) * 100;
  assert.ok(Math.abs(total - 200) < 0.01, `总量 ${total}`);
  assert.ok(r.over > 0);
});

test("超油墨比例：暗艳色有、灰几乎没有", () => {
  const o = { amount: 100, inkLimit: 240, gcr: 60 };
  const grey = inkOverflow(128, 128, 128, o);
  const deep = inkOverflow(10, 6, 20, o);
  assert.ok(grey < 0.02, `灰该不超，实际 ${grey}`);
  assert.ok(deep > grey, `暗紫该超得更多：${deep} vs ${grey}`);
});

test("打样把纯色的饱和度压下来", () => {
  // 打样会同时做两件事：亮通道压到纸白以下、暗通道抬到纸黑以上，
  // 所以三通道之和不一定变小 —— 真正损失的是「鲜艳」，要用饱和度衡量。
  const sat = (p) => (Math.max(p[0], p[1], p[2]) - Math.min(p[0], p[1], p[2])) / Math.max(1, Math.max(p[0], p[1], p[2]));
  const d = make(8, 8, () => [255, 0, 255]);
  const before = at(d, 8, 2, 2);
  softProof(d, 8, 8, { amount: 100, inkLimit: 300, gcr: 60, gain: 20 });
  const after = at(d, 8, 2, 2);
  assert.ok(sat(after) < sat(before), `饱和度该降：${sat(before).toFixed(3)} -> ${sat(after).toFixed(3)}`);
  assert.ok(after[1] > 0, "纸上印不出纯 0 的绿通道，该被抬起来");
});

test("灰阶打样后仍然是灰（色相不乱）", () => {
  const w = 10;
  const d = make(w, 1, (x) => {
    const v = 8 + x * 25;
    return [v, v, v];
  });
  softProof(d, w, 1, { amount: 100, inkLimit: 300, gcr: 60, gain: 20 });
  for (let x = 0; x < w; x += 1) {
    const [r, g, b] = at(d, w, x, 0);
    assert.ok(Math.abs(r - g) <= 2 && Math.abs(g - b) <= 2, `x=${x} 偏色 ${r}/${g}/${b}`);
  }
});

test("打样压不到纯黑：最深处也留一点灰", () => {
  const d = make(4, 4, () => [0, 0, 0]);
  softProof(d, 4, 4, { amount: 100, inkLimit: 300, gcr: 60, paper: 0, gain: 0 });
  const p = at(d, 4, 1, 1);
  assert.ok(p[0] > 0, `纸上印不出纯黑，实际 ${p[0]}`);
  assert.ok(p[0] < 30, `但也不能太亮，实际 ${p[0]}`);
});

test("纸张越糙越黄、越暗", () => {
  const build = () => make(6, 6, () => [140, 140, 140]);
  const a = build();
  const b = build();
  softProof(a, 6, 6, { amount: 100, inkLimit: 300, gcr: 60, paper: 0, gain: 22 });
  softProof(b, 6, 6, { amount: 100, inkLimit: 300, gcr: 60, paper: 100, gain: 22 });
  const pa = at(a, 6, 2, 2);
  const pb = at(b, 6, 2, 2);
  assert.ok(pb[0] > pa[0], `新闻纸该更黄：${pb[0]} vs ${pa[0]}`);
  assert.ok(pb[2] < pa[2], `新闻纸蓝该更低：${pb[2]} vs ${pa[2]}`);

  // 糙纸的效果不是「整幅变暗」，而是明暗范围被两头挤压：白顶不到、黑也压不下去
  const range = (paper) => {
    const black = make(2, 1, () => [0, 0, 0]);
    const white = make(2, 1, () => [255, 255, 255]);
    softProof(black, 2, 1, { amount: 100, inkLimit: 300, gcr: 60, paper, gain: 0 });
    softProof(white, 2, 1, { amount: 100, inkLimit: 300, gcr: 60, paper, gain: 0 });
    return at(white, 2, 0, 0)[0] - at(black, 2, 0, 0)[0];
  };
  assert.ok(range(100) < range(0), `新闻纸明暗范围该更窄：${range(100)} vs ${range(0)}`);
});

test("网点扩大越大中间调越暗", () => {
  const run = (gain) => {
    const d = make(6, 6, () => [128, 128, 128]);
    softProof(d, 6, 6, { amount: 100, inkLimit: 300, gcr: 60, gain });
    return at(d, 6, 2, 2)[0];
  };
  assert.ok(run(60) < run(0), "扩大越多越暗");
});

test("油墨上限越低，深色越印不出（会被抬亮）", () => {
  // 上限是「这台机器最多能吃多少墨」。上限低 = 深色印不下去，只能减墨 → 颜色变淡。
  const run = (limit) => {
    const d = make(6, 6, () => [10, 6, 20]);
    const r = softProof(d, 6, 6, { amount: 100, inkLimit: limit, gcr: 60 });
    return { v: at(d, 6, 2, 2)[2], over: r.over };
  };
  const lo = run(160);
  const hi = run(340);
  assert.ok(lo.v > hi.v, `低上限该抬得更高：${lo.v} vs ${hi.v}`);
  assert.ok(lo.over > 0, "低上限该报超墨");
  assert.equal(hi.over, 0, "340% 容得下这个颜色");
});

test("标记把超限的暗艳色挑出来，正常色不标", () => {
  const d = make(8, 4, (x) => (x < 4 ? [10, 6, 20] : [200, 200, 200]));
  const r = softProof(d, 8, 4, { amount: 100, inkLimit: 200, gcr: 60, mark: 100 });
  assert.ok(r.marked > 0, "该标出超限像素");
  assert.ok(r.over > 0);
  const dark = at(d, 8, 1, 1);
  const light = at(d, 8, 6, 1);
  assert.ok(dark[0] > dark[2], `标出来的该偏洋红：${dark}`);
  assert.ok(Math.abs(light[0] - light[2]) < 60, `浅灰不该被标：${light}`);
});

test("标记关掉时不动颜色", () => {
  const run = (mark) => {
    const d = make(6, 6, () => [10, 6, 20]);
    softProof(d, 6, 6, { amount: 100, inkLimit: 200, gcr: 60, mark });
    return at(d, 6, 2, 2);
  };
  const a = run(0);
  const b = run(100);
  assert.ok(b[0] > a[0], "开了标记红该更高");
  assert.ok(b[1] < a[1], "开了标记绿该更低");
});

test("强度为 0 一个像素都不碰", () => {
  const d = make(6, 6, () => [200, 30, 90]);
  const before = [...d];
  const r = softProof(d, 6, 6, { amount: 0 });
  assert.equal(r.touched, 0);
  assert.deepEqual([...d], before);
});

test("透明像素不动，alpha 也不改", () => {
  const w = 8;
  const h = 4;
  const d = make(w, h, (x) => (x < 4 ? [30, 60, 90, 0] : [30, 60, 90, 200]));
  softProof(d, w, h, { amount: 100, inkLimit: 200, gcr: 80, paper: 80, mark: 100 });
  assert.deepEqual(at(d, w, 1, 1), [30, 60, 90, 0]);
  for (let y = 0; y < h; y += 1) {
    for (let x = 4; x < w; x += 1) assert.equal(at(d, w, x, y)[3], 200);
  }
});

test("同一张图跑两次逐字节一致", () => {
  const build = () => make(12, 9, (x, y) => [(x * 21) % 256, (y * 33) % 256, ((x + y) * 11) % 256]);
  const a = build();
  const b = build();
  const o = { amount: 80, inkLimit: 260, gcr: 75, paper: 40, gain: 30, mark: 40 };
  softProof(a, 12, 9, o);
  softProof(b, 12, 9, o);
  assert.deepEqual([...a], [...b]);
});

test("零尺寸与 1×1 不崩", () => {
  assert.equal(softProof(new Uint8ClampedArray(0), 0, 0, { amount: 100 }).touched, 0);
  const one = new Uint8ClampedArray([120, 60, 30, 255]);
  const r = softProof(one, 1, 1, { amount: 100, inkLimit: 240 });
  assert.equal(r.touched, 1);
  for (const v of one) assert.ok(v >= 0 && v <= 255);
});

test("打样结果一定在 0–255 内", () => {
  const d = make(20, 20, (x, y) => [(x * 13) % 256, (y * 17) % 256, ((x * y) * 7) % 256]);
  softProof(d, 20, 20, { amount: 100, inkLimit: 400, gcr: 100, paper: 100, gain: 100, mark: 100 });
  for (const v of d) assert.ok(v >= 0 && v <= 255, `越界 ${v}`);
});
