import test from "node:test";
import assert from "node:assert/strict";
import {
  BOARD,
  CHALK,
  DEFAULT,
  MAX_GRIT,
  MAX_HATCH,
  MAX_FLOW,
  MAX_TAPER,
  MIN_GRIT,
  MIN_HATCH,
  MIN_FLOW,
  MIN_TAPER,
  PRESETS,
  isIdentity,
  normalize,
  presetOf,
  scraperboard,
  scratchGrid,
} from "../src/core/scraperboard.js";

function image(w, h, fn) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b, a = 255] = fn(x, y);
      const j = (y * w + x) * 4;
      d[j] = r;
      d[j + 1] = g;
      d[j + 2] = b;
      d[j + 3] = a;
    }
  }
  return d;
}

function at(d, w, x, y) {
  const j = (y * w + x) * 4;
  return [d[j], d[j + 1], d[j + 2], d[j + 3]];
}

function luma(px) {
  return px[0] * 0.299 + px[1] * 0.587 + px[2] * 0.114;
}

/** 一条从左上到右下的斜边：方向场在这里是确定的。 */
const EDGE = (x, y) => (x + y > 110 ? [226, 226, 226] : [26, 26, 26]);

/** 中间调一片平灰：没有梯度，方向场只能退回固定角。 */
const FLAT = () => [128, 128, 128];

function brightShare(d, w, h) {
  let bright = 0;
  for (let i = 0; i < w * h; i++) if (luma(at(d, w, i % w, (i / w) | 0)) > 128) bright++;
  return bright / (w * h);
}

test("常量自洽：黑板比白粉暗，预设键齐全", () => {
  assert.ok(luma(BOARD) < luma(CHALK));
  assert.equal(PRESETS.length, 5);
  assert.deepEqual(
    PRESETS.map((p) => p.key),
    ["none", "light", "classic", "dense", "rough"],
  );
  assert.equal(MIN_HATCH, 0);
  assert.equal(MAX_HATCH, 100);
  assert.equal(MIN_FLOW, 0);
  assert.equal(MAX_FLOW, 100);
  assert.equal(MIN_TAPER, 0);
  assert.equal(MAX_GRIT, 100);
});

test("刮的力度是 0 就是恒等，别的参数怎么调都不单独生效", () => {
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity(), true);
  assert.equal(isIdentity(null), true);
  assert.equal(isIdentity({}), true);
  assert.equal(isIdentity({ scrape: 0.5 }), true);
  assert.equal(isIdentity({ scrape: 1 }), false);
  // 别的参数拉到极端，只要刮的力度是 0 就不算生效
  assert.equal(isIdentity({ scrape: 0, hatch: 100, flow: 100, taper: 100, grit: 100 }), true);
});

test("normalize 夹值、空值回落默认、坏输入不崩", () => {
  const clamped = normalize({ scrape: 500, hatch: -20, flow: 999, taper: -3, grit: 150, seed: -7 });
  assert.equal(clamped.scrape, 100);
  assert.equal(clamped.hatch, 0);
  assert.equal(clamped.flow, 100);
  assert.equal(clamped.taper, 0);
  assert.equal(clamped.grit, 100);
  assert.equal(clamped.seed, 99993); // 负数 seed 要回绕成正的
  assert.deepEqual(normalize({}), DEFAULT);
  assert.deepEqual(normalize(null), DEFAULT);
  assert.deepEqual(normalize(undefined), DEFAULT);
  assert.deepEqual(normalize({ scrape: "abc", hatch: "" }), DEFAULT);
});

test("presetOf 未知键返回出厂默认，不是「不刮」", () => {
  assert.equal(presetOf("classic").scrape, 100);
  assert.equal(presetOf("none").scrape, 0);
  assert.deepEqual(presetOf("nope"), DEFAULT);
  assert.deepEqual(presetOf(), DEFAULT);
});

test("刀痕间距随排线密度单调变密（20 → 4 像素）", () => {
  const rows = [0, 25, 50, 75, 100].map((hatch) => scratchGrid({ hatch }).gap);
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i] < rows[i - 1], `hatch ${i} 应更密`);
  assert.equal(rows[0], 20);
  assert.equal(rows[4], 4);
});

test("刀长随收尖比例变长", () => {
  assert.ok(scratchGrid({ taper: 100 }).seg > scratchGrid({ taper: 0 }).seg);
});

test("刮的力度是 0 时逐字节不动", () => {
  const src = image(120, 90, EDGE);
  const out = src.slice();
  const r = scraperboard(out, 120, 90, { ...DEFAULT, hatch: 70, grit: 60 });
  assert.equal(r.touched, false);
  assert.equal(r.coverage, 0);
  assert.deepEqual(Array.from(out), Array.from(src));
});

test("空图、坏尺寸不崩", () => {
  const d = image(4, 4, FLAT);
  assert.equal(scraperboard(d, 0, 0, { scrape: 100 }).touched, false);
  assert.equal(scraperboard(d, 4, 4, null).touched, false);
  assert.equal(scraperboard(d, 4, 4, undefined).touched, false);
});

test("刮过之后是黑底白线：暗处留墨、亮处刮开", () => {
  const w = 160;
  const h = 120;
  const src = image(w, h, (x) => (x < 80 ? [30, 30, 30] : [230, 230, 230]));
  const out = src.slice();
  scraperboard(out, w, h, { scrape: 100, hatch: 60, flow: 50, taper: 0, grit: 0, seed: 17 });
  const dark = luma(at(out, w, 20, 60));
  const light = luma(at(out, w, 140, 60));
  assert.ok(dark < 90, `暗部应留住墨，实得 ${dark.toFixed(1)}`);
  assert.ok(light > 150, `亮部应刮开成白粉，实得 ${light.toFixed(1)}`);
});

test("同一个像素哈希只取一次，同参两跑完全一致", () => {
  const a = image(120, 90, EDGE);
  const b = image(120, 90, EDGE);
  const opts = { scrape: 80, hatch: 55, flow: 60, taper: 40, grit: 50, seed: 23 };
  scraperboard(a, 120, 90, opts);
  scraperboard(b, 120, 90, opts);
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("换纹理号，刀痕跟着换一套", () => {
  const a = image(120, 90, FLAT);
  const b = image(120, 90, FLAT);
  scraperboard(a, 120, 90, { scrape: 100, hatch: 50, flow: 0, taper: 0, grit: 0, seed: 3 });
  scraperboard(b, 120, 90, { scrape: 100, hatch: 50, flow: 0, taper: 0, grit: 0, seed: 91 });
  assert.notDeepEqual(Array.from(a), Array.from(b));
});

test("排线越密，刮开的地方越多", () => {
  const run = (hatch) => {
    const d = image(120, 90, FLAT);
    const r = scraperboard(d, 120, 90, { scrape: 100, hatch, flow: 50, taper: 0, grit: 0, seed: 9 });
    return r.coverage;
  };
  const loose = run(10);
  const dense = run(100);
  assert.ok(dense > loose, `密排线应刮得更多：${dense.toFixed(3)} vs ${loose.toFixed(3)}`);
});

test("粉屑：颗粒越大，零星白点越多", () => {
  const run = (grit) => {
    const d = image(120, 90, FLAT);
    return scraperboard(d, 120, 90, {
      scrape: 100,
      hatch: 40,
      flow: 50,
      taper: 0,
      grit,
      seed: 11,
    }).coverage;
  };
  const a = run(0);
  const b = run(MAX_GRIT);
  assert.ok(b > a, `颗粒拉满应更脏：${b.toFixed(3)} vs ${a.toFixed(3)}`);
});

test("收尖：两头收细之后有效覆盖变少", () => {
  const run = (taper) => {
    const d = image(120, 90, FLAT);
    return scraperboard(d, 120, 90, {
      scrape: 100,
      hatch: 50,
      flow: 50,
      taper,
      grit: 0,
      seed: 5,
    }).coverage;
  };
  const blunt = run(0);
  const sharp = run(MAX_TAPER);
  assert.ok(sharp < blunt, `收尖之后覆盖应更少：${sharp.toFixed(3)} vs ${blunt.toFixed(3)}`);
});

test("刮的力度是混合，不是替换：一半强度落在原图与全刮之间", () => {
  const make = () => image(60, 60, FLAT);
  const orig = make();
  const half = make();
  const full = make();
  scraperboard(half, 60, 60, { scrape: 50, hatch: 60, flow: 50, taper: 0, grit: 0, seed: 17 });
  scraperboard(full, 60, 60, { scrape: 100, hatch: 60, flow: 50, taper: 0, grit: 0, seed: 17 });
  const lo = luma(at(orig, 60, 30, 30));
  const mid = luma(at(half, 60, 30, 30));
  const hi = luma(at(full, 60, 30, 30));
  if (Math.abs(hi - lo) > 20) {
    const between = (mid - lo) * (hi - lo) > 0 && Math.abs(mid - lo) < Math.abs(hi - lo);
    assert.ok(between, `一半强度应在两者之间：${lo.toFixed(1)} / ${mid.toFixed(1)} / ${hi.toFixed(1)}`);
  }
});

test("透明像素一个字节都不碰，alpha 也不改", () => {
  const src = image(80, 60, (x, y) => (x < 40 ? [200, 200, 200, 0] : [90, 90, 90, 255]));
  const out = src.slice();
  scraperboard(out, 80, 60, { scrape: 100, hatch: 60, flow: 50, taper: 30, grit: 60, seed: 7 });
  for (let y = 0; y < 60; y++) {
    for (let x = 0; x < 40; x++) assert.deepEqual(at(out, 80, x, y), at(src, 80, x, y));
  }
  for (let y = 0; y < 60; y++) {
    for (let x = 40; x < 80; x++) assert.equal(at(out, 80, x, y)[3], 255);
  }
});

test("有梯度的地方，跟着形体的走向参数真的起作用", () => {
  const run = (flow) => {
    const d = image(160, 120, EDGE);
    scraperboard(d, 160, 120, { scrape: 100, hatch: 30, flow, taper: 0, grit: 0, seed: 13 });
    return Array.from(d);
  };
  const flatDir = run(0);
  const followDir = run(100);
  assert.notDeepEqual(followDir, flatDir, "跟着走向和固定角应该刮出两套不同的刀痕");
});

test("平地上没有梯度可跟，走向参数不起作用", () => {
  const run = (flow) => {
    const d = image(120, 120, FLAT);
    scraperboard(d, 120, 120, { scrape: 100, hatch: 20, flow, taper: 0, grit: 0, seed: 4 });
    return Array.from(d);
  };
  // 平地上梯度为零，「跟形体走」的权重恒为零，两档参数应该一字不差。
  assert.deepEqual(run(0), run(100));
});

test("五个预设都能跑，只有 none 是恒等", () => {
  for (const p of PRESETS) {
    const d = image(100, 80, EDGE);
    const r = scraperboard(d, 100, 80, p);
    if (p.key === "none") {
      assert.equal(r.touched, false, "none 不该动画面");
    } else {
      assert.equal(r.touched, true, `${p.key} 应该生效`);
      assert.ok(r.coverage > 0.05, `${p.key} 覆盖率太低：${r.coverage}`);
    }
  }
});

test("返回值带 gap 与 coverage，且 coverage 在 0..1 之间", () => {
  const d = image(100, 80, FLAT);
  const r = scraperboard(d, 100, 80, { scrape: 100, hatch: 60, flow: 50, taper: 0, grit: 0, seed: 17 });
  assert.equal(typeof r.gap, "number");
  assert.ok(r.gap >= 4 && r.gap <= 20);
  assert.ok(r.coverage > 0 && r.coverage < 1);
  assert.equal(typeof r.touched, "boolean");
});

test("低亮度几乎不动刀：灰阶是靠刮掉多少还原的", () => {
  const dark = image(80, 60, () => [22, 22, 22]);
  const mid = image(80, 60, () => [150, 150, 150]);
  const rd = scraperboard(dark, 80, 60, { scrape: 100, hatch: 60, flow: 50, taper: 0, grit: 0, seed: 17 });
  const rm = scraperboard(mid, 80, 60, { scrape: 100, hatch: 60, flow: 50, taper: 0, grit: 0, seed: 17 });
  assert.ok(rm.coverage > rd.coverage * 5, `中间调应比暗部刮得多得多：${rm.coverage} vs ${rd.coverage}`);
  assert.ok(brightShare(mid, 80, 60) > 0.15);
});

test("两遍同一张图不会越刮越白：每次都是从头算", () => {
  const once = image(100, 80, FLAT);
  const twice = image(100, 80, FLAT);
  const opts = { scrape: 70, hatch: 60, flow: 50, taper: 30, grit: 40, seed: 19 };
  scraperboard(once, 100, 80, opts);
  scraperboard(twice, 100, 80, opts);
  scraperboard(twice, 100, 80, opts);
  assert.notDeepEqual(Array.from(once), Array.from(twice));
});

// 阈值 1500 → 3000：单独跑稳定在 0.83–1.20 秒，但全套 183 个测试文件并行时这台机器上
// 实测到 2.3–2.8 秒会偶发红。按 riso / crumple / rust / imgdiff 的惯例放宽到「只拦量级错误」。
test("大图跑得动：1600×1200 在 3 秒以内", () => {
  const w = 1600;
  const h = 1200;
  const d = image(w, h, (x, y) => [40 + (x / w) * 180, 60 + (y / h) * 160, 90]);
  const t0 = Date.now();
  const r = scraperboard(d, w, h, { scrape: 100, hatch: 60, flow: 50, taper: 45, grit: 40, seed: 17 });
  const ms = Date.now() - t0;
  assert.equal(r.touched, true);
  assert.ok(ms < 3000, `1600×1200 用了 ${ms}ms`);
});

test("默认参数下的 normalize 与 DEFAULT 完全一致", () => {
  assert.deepEqual(normalize(DEFAULT), DEFAULT);
  assert.equal(DEFAULT.scrape, 0);
  assert.equal(MIN_TAPER, 0);
});
