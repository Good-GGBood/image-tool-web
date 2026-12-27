import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT,
  MODES,
  MIN_THRESHOLD,
  MAX_THRESHOLD,
  BLUE_STEP,
  normalize,
  isIdentity,
  skyMask,
  paintSky,
  horizonOf,
  replaceSky,
} from "../src/core/skyreplace.js";

const W = 160;
const H = 100;

/** 上蓝天、下草地、中间一块白墙、顶行一截树梢。 */
function scene(w = W, h = H) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      let r;
      let g;
      let b;
      if (y < h * 0.5) {
        const t = y / (h * 0.5);
        r = 120 + 40 * t;
        g = 170 + 30 * t;
        b = 225 + 20 * t;
      } else {
        const t = (y - h * 0.5) / (h * 0.5);
        const n = ((x * 7 + y * 13) % 11) - 5;
        r = 70 + 40 * t + n;
        g = 80 + 30 * t + n;
        b = 62 + 20 * t + n;
      }
      if (x > w * 0.3 && x < w * 0.55 && y > h * 0.45 && y < h * 0.62) {
        r = 238;
        g = 238;
        b = 236;
      }
      if (y < h * 0.08 && x > w * 0.62 && x < w * 0.8) {
        r = 34;
        g = 52;
        b = 30;
      }
      d[i] = r;
      d[i + 1] = g;
      d[i + 2] = b;
      d[i + 3] = 255;
    }
  }
  return d;
}

function flat(w, h, r, g, b, a = 255) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    d[i * 4] = r;
    d[i * 4 + 1] = g;
    d[i * 4 + 2] = b;
    d[i * 4 + 3] = a;
  }
  return d;
}

const px = (d, w, x, y) => {
  const i = (y * w + x) * 4;
  return [d[i], d[i + 1], d[i + 2], d[i + 3]];
};

const same = (a, b) => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
};

test("常量自洽", () => {
  assert.ok(MIN_THRESHOLD < MAX_THRESHOLD);
  assert.ok(BLUE_STEP > 0 && BLUE_STEP < 255);
  assert.equal(MODES.length, 4);
  assert.equal(new Set(MODES.map((m) => m[0])).size, 4);
  assert.ok(MODES.some((m) => m[0] === DEFAULT.mode));
  assert.equal(DEFAULT.strength, 0, "默认不能自己生效");
});

test("normalize 夹值、坏值回落", () => {
  const o = normalize({ strength: 999, threshold: -50, feather: 500, detail: -9, sunX: 300 });
  assert.equal(o.strength, 100);
  assert.equal(o.threshold, MIN_THRESHOLD);
  assert.equal(o.feather, 100);
  assert.equal(o.detail, 0);
  assert.equal(o.sunX, 100);
  const bad = normalize({ mode: "nope", strength: null, threshold: "x", seed: 1e9 });
  assert.equal(bad.mode, DEFAULT.mode);
  assert.equal(bad.strength, DEFAULT.strength);
  assert.equal(bad.threshold, DEFAULT.threshold);
  assert.equal(bad.seed, 9999);
  assert.deepEqual(normalize(), normalize(DEFAULT));
});

test("强度 0 是恒等，正数才算动", () => {
  assert.equal(isIdentity({ strength: 0 }), true);
  assert.equal(isIdentity({}), true);
  assert.equal(isIdentity({ strength: 1 }), false);
});

test("天空换成另一个颜色，地面一字不动", () => {
  const src = scene();
  const r = replaceSky(src, W, H, { ...DEFAULT, strength: 100, detail: 0 });
  assert.ok(r.touched > 2000, `touched ${r.touched}`);
  const skyBefore = px(src, W, 40, 20);
  const skyAfter = px(r.data, W, 40, 20);
  assert.notDeepEqual(skyAfter.slice(0, 3), skyBefore.slice(0, 3));
  assert.deepEqual(px(r.data, W, 20, 85), px(src, W, 20, 85));
  assert.equal(px(r.data, W, 20, 85)[3], 255, "alpha 不动");
});

test("白墙不会被当成天空换掉", () => {
  const src = scene();
  const r = replaceSky(src, W, H, { ...DEFAULT, strength: 100, detail: 0 });
  const wall = px(src, W, 60, 50);
  assert.equal(wall[0], 238, "夹具里这块确实是白墙");
  assert.deepEqual(px(r.data, W, 60, 50), wall);
});

test("掩码不越过水平线", () => {
  const src = scene();
  const { mask, coverage } = skyMask(src, W, H, DEFAULT);
  assert.ok(coverage > 0.35 && coverage < 0.65, `coverage ${coverage}`);
  // 下半幅（地面）基本一个都不选
  let ground = 0;
  for (let y = Math.round(H * 0.64); y < H; y += 1) {
    for (let x = 0; x < W; x += 1) if (mask[y * W + x] > 128) ground += 1;
  }
  assert.ok(ground < W * H * 0.02, `ground selected ${ground}`);
});

test("强度 0 逐字节退回", () => {
  const src = scene();
  const r = replaceSky(src, W, H, { ...DEFAULT, strength: 0 });
  assert.equal(same(r.data, src), true);
  assert.equal(r.touched, 0);
});

test("四种天色互不相同", () => {
  const src = scene();
  const cols = MODES.map(([mode]) => px(replaceSky(src, W, H, { ...DEFAULT, mode, strength: 100, detail: 0 }).data, W, 40, 15).slice(0, 3).join(","));
  assert.equal(new Set(cols).size, 4, cols.join(" | "));
});

test("星空比阴天暗，而且有星点", () => {
  const night = paintSky(W, H, { ...DEFAULT, mode: "night" }, 0.5);
  const over = paintSky(W, H, { ...DEFAULT, mode: "overcast" }, 0.5);
  const avg = (rgb) => {
    let s = 0;
    for (let i = 0; i < rgb.length; i += 3) s += rgb[i];
    return s / (rgb.length / 3);
  };
  assert.ok(avg(night.rgb) < avg(over.rgb));
  // 星空里要有明显亮过底色的点
  let bright = 0;
  for (let i = 0; i < night.rgb.length; i += 3) if (night.rgb[i] > 120) bright += 1;
  assert.ok(bright > 10, `bright ${bright}`);
});

test("太阳位置跟着参数走", () => {
  const left = paintSky(W, H, { ...DEFAULT, mode: "sunset", sunX: 12, sunY: 30 }, 0.6);
  const at = (rgb, x, y) => rgb[(y * W + x) * 3];
  assert.ok(at(left.rgb, Math.round(W * 0.12), Math.round(H * 0.3)) > at(left.rgb, Math.round(W * 0.8), Math.round(H * 0.3)));
});

test("太阳关掉就没有圆盘", () => {
  const on = paintSky(W, H, { ...DEFAULT, sun: 90 }, 0.6);
  const off = paintSky(W, H, { ...DEFAULT, sun: 0, glow: 0 }, 0.6);
  const x = Math.round(W * 0.72);
  const y = Math.round(H * 0.3);
  assert.ok(on.rgb[(y * W + x) * 3] > off.rgb[(y * W + x) * 3] + 20);
});

test("纯蓝天整幅都被选中", () => {
  const sky = flat(W, H, 130, 175, 230);
  const { coverage } = skyMask(sky, W, H, DEFAULT);
  assert.ok(coverage > 0.9, `coverage ${coverage}`);
});

test("没有天的图一个字节都不动", () => {
  const ground = flat(W, H, 70, 78, 60);
  const r = replaceSky(ground, W, H, { ...DEFAULT, strength: 100 });
  assert.equal(r.coverage, 0);
  assert.equal(r.touched, 0);
  assert.equal(same(r.data, ground), true);
});

test("门槛越高选中的越少", () => {
  const src = scene();
  const low = skyMask(src, W, H, { ...DEFAULT, threshold: MIN_THRESHOLD }).coverage;
  const high = skyMask(src, W, H, { ...DEFAULT, threshold: MAX_THRESHOLD }).coverage;
  assert.ok(low >= high, `low ${low} high ${high}`);
});

test("羽化越大过渡带越宽", () => {
  const src = scene();
  const edge = (feather) => {
    const { mask } = skyMask(src, W, H, { ...DEFAULT, feather });
    let soft = 0;
    for (let i = 0; i < mask.length; i += 1) if (mask[i] > 20 && mask[i] < 235) soft += 1;
    return soft;
  };
  assert.ok(edge(90) > edge(5));
});

test("细节拉满比关掉更花", () => {
  const src = scene();
  const sd = (detail) => {
    const d = replaceSky(src, W, H, { ...DEFAULT, strength: 100, detail }).data;
    let s = 0;
    let m = 0;
    for (let y = 0; y < 30; y += 1) {
      for (let x = 0; x < W; x += 1) {
        const v = px(d, W, x, y)[2];
        s += v;
        m += 1;
      }
    }
    const mean = s / m;
    let v2 = 0;
    for (let y = 0; y < 30; y += 1) {
      for (let x = 0; x < W; x += 1) v2 += (px(d, W, x, y)[2] - mean) ** 2;
    }
    return v2 / m;
  };
  assert.ok(sd(100) > sd(0));
});

test("强度是比例：50 比 100 更接近原图", () => {
  const src = scene();
  const at = (strength) => px(replaceSky(src, W, H, { ...DEFAULT, strength }).data, W, 40, 20)[0];
  const base = px(src, W, 40, 20)[0];
  const half = at(50);
  const full = at(100);
  assert.ok(Math.abs(half - base) < Math.abs(full - base));
});

test("透明像素不碰", () => {
  const src = scene();
  const i = (20 * W + 40) * 4;
  src[i + 3] = 0;
  const r = replaceSky(src, W, H, { ...DEFAULT, strength: 100 });
  assert.equal(r.data[i + 3], 0);
  assert.equal(r.data[i], src[i]);
});

test("水平线落在天空下沿", () => {
  const src = scene();
  const { mask } = skyMask(src, W, H, DEFAULT);
  const hz = horizonOf(mask, W, H);
  assert.ok(hz > 0.4 && hz < 0.7, `horizon ${hz}`);
  assert.equal(horizonOf(new Uint8ClampedArray(W * H), W, H), 0.62, "空掩码给默认值");
});

test("蓝味相邻跳变太大的接不上", () => {
  // 上半幅蓝天，紧贴一条饱和红带，再上面还是蓝 —— 红带里的蓝味跳得远
  const w = 80;
  const h = 80;
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const isRed = y >= 36 && y < 44;
      d[i] = isRed ? 240 : 130;
      d[i + 1] = isRed ? 30 : 175;
      d[i + 2] = isRed ? 40 : 230;
      d[i + 3] = 255;
    }
  }
  const { mask } = skyMask(d, w, h, DEFAULT);
  // 只看红带的芯：边缘一两行会被羽化从上面那片天渗下来，那是描边不是选错
  let red = 0;
  for (let y = 39; y < 42; y += 1) {
    for (let x = 0; x < w; x += 1) if (mask[y * w + x] > 128) red += 1;
  }
  assert.equal(red, 0, "红带芯不该被当成天空");
});

test("坏输入不崩", () => {
  const n = replaceSky(null, W, H, DEFAULT);
  assert.equal(n.touched, 0);
  assert.equal(n.data.length, 0);
  const s = replaceSky(new Uint8ClampedArray(16), W, H, DEFAULT);
  assert.equal(s.touched, 0);
  const e = replaceSky(new Uint8ClampedArray(W * H * 4), W, H, DEFAULT);
  assert.equal(e.touched, 0);
  assert.equal(skyMask(null, W, H, DEFAULT).coverage, 0);
});

test("两次跑结果一致", () => {
  const src = scene();
  const a = replaceSky(src, W, H, { ...DEFAULT, mode: "night", strength: 100 }).data;
  const b = replaceSky(src, W, H, { ...DEFAULT, mode: "night", strength: 100 }).data;
  assert.equal(same(a, b), true);
});

test("换完之后最亮处仍在天空，地面保持原样", () => {
  const src = scene();
  const r = replaceSky(src, W, H, { ...DEFAULT, mode: "bluehour", strength: 100, detail: 0 });
  const skyLuma = (d, x, y) => {
    const p = px(d, W, x, y);
    return p[0] * 0.299 + p[1] * 0.587 + p[2] * 0.114;
  };
  assert.ok(skyLuma(r.data, 40, 10) > 30);
  assert.equal(skyLuma(r.data, 20, 90), skyLuma(src, 20, 90));
});

test("天空占比太小时不动", () => {
  // 只有最上面两行是蓝的，占不到 1.5%
  const src = flat(W, H, 70, 78, 60);
  for (let y = 0; y < 1; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const i = (y * W + x) * 4;
      src[i] = 130;
      src[i + 1] = 175;
      src[i + 2] = 230;
    }
  }
  const r = replaceSky(src, W, H, { ...DEFAULT, strength: 100 });
  assert.ok(r.coverage < 0.015);
  assert.equal(same(r.data, src), true, "占比不够就不动");
});
