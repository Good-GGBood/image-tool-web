import test from "node:test";
import assert from "node:assert/strict";

import {
  CRESTS,
  DEFAULT,
  MAX_DEPTH,
  MIN_SIZE,
  colorOf,
  edgeRadius,
  isIdentity,
  normalize,
  waxSeal,
} from "../src/core/waxseal.js";

function image(w, h, fill) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const j = (y * w + x) * 4;
      const v = fill(x, y);
      d[j] = v[0];
      d[j + 1] = v[1];
      d[j + 2] = v[2];
      d[j + 3] = v[3] ?? 255;
    }
  }
  return d;
}

const at = (d, w, x, y) => {
  const j = (y * w + x) * 4;
  return [d[j], d[j + 1], d[j + 2], d[j + 3]];
};

const luma = (p) => 0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2];

function changed(a, b) {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++;
  return n;
}

/** 用来测「一圈里某个方向比另一个方向亮」的夹具 */
function neutral(w, h) {
  return image(w, h, () => [128, 128, 128]);
}

test("色值解析：认不出的一律回落到暗红", () => {
  assert.deepEqual(colorOf("#8d2534"), [141, 37, 52]);
  assert.deepEqual(colorOf("8d2534"), [141, 37, 52]);
  assert.deepEqual(colorOf("abc"), [141, 37, 52]);
  assert.deepEqual(colorOf("zzz"), [141, 37, 52]);
  assert.deepEqual(colorOf(""), [141, 37, 52]);
  assert.deepEqual(colorOf(null), [141, 37, 52]);
  assert.deepEqual(colorOf("#ffffff"), [255, 255, 255]);
});

test("默认参数：不盖、中偏右上、暗红、同心圈", () => {
  const o = normalize();
  assert.equal(o.seal, 0);
  assert.equal(o.color, "#8d2534");
  assert.equal(o.crest, "rings");
  assert.equal(o.x, 70);
  assert.equal(o.y, 68);
  assert.ok(o.size >= MIN_SIZE);
});

test("normalize 夹值，认不出的纹样回落", () => {
  const o = normalize({
    seal: 999, size: -5, x: 200, y: -10, rim: 300,
    depth: -9, grain: 999, crest: "nope", color: "bad", seed: -4,
  });
  assert.equal(o.seal, 100);
  assert.equal(o.size, MIN_SIZE);
  assert.equal(o.x, 100);
  assert.equal(o.y, 0);
  assert.equal(o.rim, 100);
  assert.equal(o.depth, 0);
  assert.equal(o.grain, 100);
  assert.equal(o.shadow, DEFAULT.shadow);
  assert.equal(o.crest, DEFAULT.crest);
  assert.equal(o.color, DEFAULT.color);
  assert.equal(o.seed, 4, "负数种子取绝对值");
});

test("normalize 里 null / undefined / 空串都回落，不是变成 0", () => {
  const o = normalize({ seal: null, size: undefined, x: "", rim: "" });
  assert.equal(o.seal, DEFAULT.seal);
  assert.equal(o.size, DEFAULT.size);
  assert.equal(o.x, DEFAULT.x);
  assert.equal(o.rim, DEFAULT.rim);
});

test("isIdentity 只看强度", () => {
  assert.equal(isIdentity(), true);
  assert.equal(isIdentity({}), true);
  assert.equal(isIdentity({ seal: 0 }), true);
  assert.equal(isIdentity({ seal: 0.4 }), true);
  assert.equal(isIdentity({ seal: 1 }), false);
  assert.equal(isIdentity({ seal: 100 }), false);
  assert.equal(isIdentity(null), true);
});

test("强度 0：一个字节都不动", () => {
  const w = 80;
  const h = 60;
  const a = image(w, h, (x, y) => [20 + x, 30 + y, 40]);
  const b = a.slice();
  const r = waxSeal(b, w, h, { ...DEFAULT, seal: 0 });
  assert.equal(r.touched, 0);
  assert.equal(changed(a, b), 0);
});

test("盖一枚章：中心变蜡色，四角一动不动", () => {
  const w = 200;
  const h = 160;
  const d = image(w, h, () => [235, 240, 245]);
  const r = waxSeal(d, w, h, { ...DEFAULT, seal: 100 });
  assert.ok(r.touched > 200, `touched=${r.touched}`);
  assert.ok(r.radius > 4);
  const c = at(d, w, Math.round(r.cx), Math.round(r.cy));
  assert.ok(c[0] > c[1] + 30, "中心应该是偏红的蜡色");
  assert.deepEqual(at(d, w, 1, 1), [235, 240, 245, 255]);
  assert.deepEqual(at(d, w, w - 2, h - 2), [235, 240, 245, 255]);
});

test("蜡饼占画面一小块，不会糊满整张图", () => {
  const w = 200;
  const h = 160;
  const d = image(w, h, () => [235, 240, 245]);
  const r = waxSeal(d, w, h, { ...DEFAULT, seal: 100, size: 16 });
  assert.ok(r.touched / (w * h) < 0.15, `占了 ${(r.touched / (w * h)).toFixed(3)}`);
  assert.ok(r.touched > 100);
});

test("强度是比例：盖两次比盖一次重", () => {
  const w = 200;
  const h = 160;
  const mk = (s) => {
    const d = image(w, h, () => [240, 240, 240]);
    const r = waxSeal(d, w, h, { ...DEFAULT, seal: s, size: 30, x: 50, y: 50 });
    return at(d, w, Math.round(r.cx), Math.round(r.cy))[0];
  };
  const a = mk(40);
  const b = mk(80);
  const c = mk(100);
  assert.ok(a > b, `40→${a} 应该比 80→${b} 更接近底色`);
  assert.ok(b > c, `80→${b} 应该比 100→${c} 更接近底色`);
  assert.ok(c >= 100, `满强度应该接近纯蜡色，实际红 ${c}`);
});

test("卷边受光：光从左上来，左上比右下亮", () => {
  const w = 240;
  const h = 240;
  const d = neutral(w, h);
  waxSeal(d, w, h, { ...DEFAULT, seal: 100, size: 60, x: 50, y: 50, grain: 0, shadow: 0 });
  const cx = 120;
  const cy = 120;
  // 明暗集中在卷边那一圈（压平面之内几乎全平）
  const rr = Math.round(48 * 0.88);
  assert.ok(
    luma(at(d, w, cx - rr, cy)) > luma(at(d, w, cx + rr, cy)),
    "左侧该比右侧亮",
  );
  assert.ok(
    luma(at(d, w, cx, cy - rr)) > luma(at(d, w, cx, cy + rr)),
    "上侧该比下侧亮",
  );
});

test("压平面比卷边平：中心那一块几乎没有明暗差", () => {
  const w = 240;
  const h = 240;
  const d = neutral(w, h);
  // 纹样本身就是浮雕，会盖住「压平」这件事 —— 这里只量没有纹样时的平面
  const r = waxSeal(d, w, h, {
    ...DEFAULT, seal: 100, size: 60, x: 50, y: 50, grain: 0, shadow: 0, crest: "none",
  });
  const cx = Math.round(r.cx);
  const cy = Math.round(r.cy);
  const flat = [];
  for (let dy = -8; dy <= 8; dy += 4) {
    for (let dx = -8; dx <= 8; dx += 4) flat.push(luma(at(d, w, cx + dx, cy + dy)));
  }
  const spread = Math.max(...flat) - Math.min(...flat);
  assert.ok(spread < 12, `压平面不该有明显起伏，实际差 ${spread.toFixed(1)}`);
});

test("投影只落在蜡饼外沿的下方，上方同距离是干净的", () => {
  const w = 240;
  const h = 240;
  const d = image(w, h, () => [250, 250, 250]);
  waxSeal(d, w, h, { ...DEFAULT, seal: 100, size: 40, x: 50, y: 50, shadow: 100, grain: 0 });
  const cx = 120;
  const cy = 120;
  const down = [];
  const up = [];
  for (let k = 48; k <= 54; k += 2) {
    down.push(luma(at(d, w, cx, cy + k)));
    up.push(luma(at(d, w, cx, cy - k)));
  }
  assert.ok(Math.min(...down) < 230, `正下方该有影子，实际 ${down.map(Math.round)}`);
  assert.ok(Math.min(...up.slice(1)) > 240, `正上方不该有影子，实际 ${up.map(Math.round)}`);
});

test("透明底上不凭空冒出黑影", () => {
  const w = 160;
  const h = 160;
  const d = image(w, h, (x) => (x < 80 ? [200, 200, 200] : [0, 0, 0, 0]));
  waxSeal(d, w, h, { ...DEFAULT, seal: 100, size: 60, x: 50, y: 50, shadow: 100 });
  assert.deepEqual(at(d, w, 150, 150), [0, 0, 0, 0]);
});

test("蜡饼是不透明的：盖住的地方 alpha 拉满", () => {
  const w = 160;
  const h = 160;
  const d = image(w, h, () => [10, 10, 10, 0]);
  const r = waxSeal(d, w, h, { ...DEFAULT, seal: 100, size: 40, x: 50, y: 50 });
  const c = at(d, w, Math.round(r.cx), Math.round(r.cy));
  assert.equal(c[3], 255);
});

test("边缘半径真的随角度起伏", () => {
  const o = normalize({ ...DEFAULT, grain: 100 });
  const rs = [];
  for (let i = 0; i < 24; i++) rs.push(edgeRadius((i / 24) * Math.PI * 2, 50, o));
  const spread = Math.max(...rs) - Math.min(...rs);
  assert.ok(spread > 1, `轮廓该有起伏，实际只差 ${spread.toFixed(2)}`);
  assert.ok(spread < 20, `起伏不该把圆撑成奇怪的形状，实际差 ${spread.toFixed(2)}`);
});

test("颗粒越粗，蜡面越花", () => {
  const w = 160;
  const h = 160;
  const sd = (g) => {
    const d = neutral(w, h);
    waxSeal(d, w, h, {
      ...DEFAULT, seal: 100, size: 70, x: 50, y: 50, grain: g, shadow: 0, crest: "none",
    });
    const vals = [];
    for (let y = 68; y < 92; y++) for (let x = 68; x < 92; x++) vals.push(luma(at(d, w, x, y)));
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    return Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length);
  };
  const g0 = sd(0);
  const g100 = sd(100);
  assert.ok(g100 > g0 * 1.2, `粗颗粒该更花：${g0.toFixed(2)} → ${g100.toFixed(2)}`);
});

test("六种纹样各不相同", () => {
  const w = 160;
  const h = 160;
  const sigs = new Set();
  for (const [key] of CRESTS) {
    const d = neutral(w, h);
    waxSeal(d, w, h, {
      ...DEFAULT, seal: 100, size: 70, x: 50, y: 50, crest: key, grain: 0, shadow: 0,
    });
    let s = 0;
    for (let i = 0; i < d.length; i += 4) s = (s + d[i] * (i % 97)) % 1000003;
    sigs.add(s);
  }
  assert.equal(sigs.size, CRESTS.length);
});

test("位置参数真的管用", () => {
  const w = 200;
  const h = 160;
  const left = image(w, h, () => [240, 240, 240]);
  const r1 = waxSeal(left, w, h, { ...DEFAULT, seal: 100, size: 20, x: 20, y: 50 });
  assert.ok(Math.abs(r1.cx - w * 0.2) < 2);
  assert.ok(Math.abs(r1.cy - h * 0.5) < 2);
  const leftC = at(left, w, Math.round(r1.cx), Math.round(r1.cy));
  assert.ok(leftC[0] > leftC[1] + 30);

  const right = image(w, h, () => [240, 240, 240]);
  const r2 = waxSeal(right, w, h, { ...DEFAULT, seal: 100, size: 20, x: 80, y: 50 });
  assert.ok(Math.abs(r2.cx - w * 0.8) < 2);
  const rightC = at(right, w, Math.round(r2.cx), Math.round(r2.cy));
  assert.ok(rightC[0] > rightC[1] + 30);
});

test("尺寸滑杆：越大小占比越高，但都装得下", () => {
  const w = 200;
  const h = 200;
  const share = (s) => {
    const d = image(w, h, () => [240, 240, 240]);
    const r = waxSeal(d, w, h, { ...DEFAULT, seal: 100, size: s, x: 50, y: 50 });
    return { share: r.touched / (w * h), radius: r.radius };
  };
  const small = share(6);
  const big = share(36);
  assert.ok(big.radius > small.radius * 3);
  assert.ok(big.share > small.share);
  assert.ok(big.share < 0.75, `再大也不该占满，实际 ${big.share.toFixed(3)}`);
});

test("换颜色就换蜡色", () => {
  const w = 160;
  const h = 160;
  const mk = (c) => {
    const d = image(w, h, () => [240, 240, 240]);
    const r = waxSeal(d, w, h, { ...DEFAULT, seal: 100, size: 40, x: 50, y: 50, color: c, grain: 0 });
    return at(d, w, Math.round(r.cx), Math.round(r.cy));
  };
  const gold = mk("#c9a227");
  assert.ok(gold[0] > gold[2] + 40, "金色该红蓝差得远");
  const navy = mk("#1b3a6b");
  assert.ok(navy[2] > navy[0] + 40, "藏青该蓝远大于红");
});

test("同参两跑结果一致", () => {
  const w = 120;
  const h = 100;
  const mk = () => image(w, h, (x, y) => [100 + x, 120, 140 + y]);
  const a = mk();
  const b = mk();
  waxSeal(a, w, h, DEFAULT);
  waxSeal(b, w, h, DEFAULT);
  assert.equal(changed(a, b), 0);
});

test("坏输入不崩", () => {
  assert.equal(waxSeal(null, 10, 10, DEFAULT).touched, 0);
  assert.equal(waxSeal(new Uint8ClampedArray(4), 10, 10, DEFAULT).touched, 0);
  assert.equal(waxSeal(new Uint8ClampedArray(400), 0, 0, DEFAULT).touched, 0);
  assert.equal(waxSeal(new Uint8ClampedArray(400), 10, 10, null).touched, 0);
});

test("1600×1200 一枚章不到 300ms", () => {
  const w = 1600;
  const h = 1200;
  const d = image(w, h, (x, y) => [40 + (x % 90), 60 + (y % 70), 90]);
  const t = Date.now();
  const r = waxSeal(d, w, h, { ...DEFAULT, seal: 100, size: 14 });
  const ms = Date.now() - t;
  assert.ok(r.touched > 1000);
  assert.ok(ms < 300, `花了 ${ms}ms`);
});

test("厚度参数影响卷边的明暗幅度", () => {
  const w = 240;
  const h = 240;
  const contrast = (depth) => {
    const d = neutral(w, h);
    // 油光不跟厚度走，会盖住坡度差 —— 这里把它关掉，只量坡
    const r = waxSeal(d, w, h, {
      ...DEFAULT, seal: 100, size: 60, x: 50, y: 50, grain: 0, shadow: 0, depth, rim: 0, crest: "none",
    });
    const cx = Math.round(r.cx);
    const cy = Math.round(r.cy);
    const rr = Math.round(r.radius * 0.88);
    return luma(at(d, w, cx - rr, cy)) - luma(at(d, w, cx + rr, cy));
  };
  const shallow = contrast(0);
  const deep = contrast(100);
  assert.ok(deep > shallow, `厚度拉满该更有立体感：${shallow.toFixed(1)} → ${deep.toFixed(1)}`);
});
