import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT,
  MAX_ITER,
  MAX_RADIUS,
  MIN_ITER,
  MIN_RADIUS,
  MODES,
  WORK_SHORT,
  deconvolve,
  isIdentity,
  normalize,
} from "../src/core/deconvolve.js";

const W = 96;
const H = 64;

function image(w, h, fn) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      const v = fn(x, y);
      if (Array.isArray(v)) {
        d[p] = v[0];
        d[p + 1] = v[1];
        d[p + 2] = v[2];
        d[p + 3] = v[3] === undefined ? 255 : v[3];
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

const luma = (d, w, x, y) => {
  const p = (y * w + x) * 4;
  return 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
};

/** 竖条纹：周期 period，左半边暗右半边亮 */
function bars(w = W, h = H, period = 16) {
  return image(w, h, (x) => (Math.floor(x / period) % 2 === 0 ? 30 : 225));
}

/** 三趟盒式模糊：模拟失焦，和 core 里 blur 模式的形状一致 */
function blurPlane(d, w, h, r) {
  const n = w * h;
  let a = new Float32Array(n);
  let b = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) a[i] = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
  const pass = (src, dst) => {
    const win = r * 2 + 1;
    const inv = 1 / win;
    const t = new Float32Array(n);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      let sum = 0;
      for (let i = -r; i <= r; i++) sum += src[row + Math.min(w - 1, Math.max(0, i))];
      for (let x = 0; x < w; x++) {
        t[row + x] = sum * inv;
        sum += src[row + Math.min(w - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let i = -r; i <= r; i++) sum += t[Math.min(h - 1, Math.max(0, i)) * w + x];
      for (let y = 0; y < h; y++) {
        dst[y * w + x] = sum * inv;
        sum += t[Math.min(h - 1, y + r + 1) * w + x] - t[Math.max(0, y - r) * w + x];
      }
    }
  };
  for (let k = 0; k < 3; k++) {
    pass(a, b);
    const t = a;
    a = b;
    b = t;
  }
  const out = new Uint8ClampedArray(d.length);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const have = Math.max(1e-4, 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2]);
    const f = a[i] / have;
    out[p] = d[p] * f;
    out[p + 1] = d[p + 1] * f;
    out[p + 2] = d[p + 2] * f;
    out[p + 3] = d[p + 3];
  }
  return out;
}

/** 一行里最大的相邻跳变：越小越糊、越大越清晰 */
function steepness(d, w = W, h = H) {
  const y = h >> 1;
  let best = 0;
  for (let x = 1; x < w - 1; x++) {
    const step = Math.abs(luma(d, w, x + 1, y) - luma(d, w, x, y));
    if (step > best) best = step;
  }
  return best;
}

test("normalize 夹值", () => {
  const o = normalize({ strength: 200, radius: 99, iterations: 99, denoise: -5 });
  assert.equal(o.strength, 100);
  assert.equal(o.radius, MAX_RADIUS);
  assert.equal(o.iterations, MAX_ITER);
  assert.equal(o.denoise, 0);
  assert.equal(normalize({ radius: -3 }).radius, MIN_RADIUS);
  assert.equal(normalize({ iterations: 0 }).iterations, MIN_ITER);
});

test("normalize 空值回落到默认", () => {
  const o = normalize({ strength: null, radius: undefined, iterations: "", denoise: "abc" });
  assert.equal(o.strength, DEFAULT.strength);
  assert.equal(o.radius, DEFAULT.radius);
  assert.equal(o.iterations, DEFAULT.iterations);
  assert.equal(o.denoise, DEFAULT.denoise);
});

test("normalize 不传参等于默认", () => {
  assert.deepEqual(normalize(), normalize({}));
});

test("角度按 180° 折回", () => {
  assert.equal(normalize({ angle: -30 }).angle, 150);
  assert.equal(normalize({ angle: 210 }).angle, 30);
  assert.equal(normalize({ angle: 180 }).angle, 0);
});

test("未知的形状回落到失焦", () => {
  assert.equal(normalize({ kind: "whatever" }).kind, "blur");
  assert.equal(normalize({ kind: "motion" }).kind, "motion");
  assert.deepEqual(
    MODES.map((m) => m[0]),
    ["blur", "motion"],
  );
});

test("isIdentity 只认强度", () => {
  assert.equal(isIdentity(null), true);
  assert.equal(isIdentity({}), true);
  assert.equal(isIdentity({ strength: 0.4 }), true);
  assert.equal(isIdentity({ strength: 1, radius: 8, iterations: 30 }), false);
});

test("强度是 0 时一个字节都不动", () => {
  const blurred = blurPlane(bars(), W, H, 2);
  const before = Uint8ClampedArray.from(blurred);
  const r = deconvolve(blurred, W, H, { strength: 0, radius: 2, iterations: 20 });
  assert.equal(r.touched, 0);
  assert.deepEqual(Array.from(blurred), Array.from(before));
});

test("模糊过的边缘被推陡", () => {
  const src = bars();
  const blurred = blurPlane(src, W, H, 2);
  const sharp = steepness(src);
  const soft = steepness(blurred);
  const a = Uint8ClampedArray.from(blurred);
  deconvolve(a, W, H, { strength: 100, kind: "blur", radius: 2, iterations: 20, denoise: 0 });
  const after = steepness(a);
  assert.ok(soft < sharp * 0.4, `模糊后应该明显更糊：${soft} vs ${sharp}`);
  assert.ok(after > soft * 1.3, `去模糊后应该更陡：${after} vs ${soft}`);
});

test("强度越大推得越陡", () => {
  const blurred = blurPlane(bars(), W, H, 2);
  const rows = [];
  for (const strength of [0, 30, 60, 100]) {
    const a = Uint8ClampedArray.from(blurred);
    deconvolve(a, W, H, { strength, kind: "blur", radius: 2, iterations: 16 });
    rows.push(steepness(a));
  }
  for (let i = 1; i < rows.length; i++) {
    assert.ok(rows[i] > rows[i - 1], `第 ${i} 档应该更强：${rows.join(",")}`);
  }
});

test("迭代越多越陡，但有上限不炸", () => {
  const blurred = blurPlane(bars(), W, H, 2);
  const a = Uint8ClampedArray.from(blurred);
  deconvolve(a, W, H, { strength: 100, kind: "blur", radius: 2, iterations: 4, denoise: 0 });
  const few = steepness(a);
  const b = Uint8ClampedArray.from(blurred);
  deconvolve(b, W, H, { strength: 100, kind: "blur", radius: 2, iterations: 24, denoise: 0 });
  const many = steepness(b);
  assert.ok(many > few, `多迭代应该更陡：${many} vs ${few}`);
  // 不许炸成整幅黑白
  let clipped = 0;
  for (let i = 0; i < b.length; i += 4) if (b[i] < 3 || b[i] > 252) clipped++;
  assert.ok(clipped / (W * H) < 0.5, `削顶像素不该过半：${clipped / (W * H)}`);
});

test("半径估错不会把画面搞崩", () => {
  const blurred = blurPlane(bars(), W, H, 2);
  const meanOf = (d, x0, x1) => {
    const y = H >> 1;
    let sum = 0;
    for (let x = x0; x < x1; x++) sum += luma(d, W, x, y);
    return sum / (x1 - x0);
  };
  for (const radius of [1, 5, 9]) {
    const a = Uint8ClampedArray.from(blurred);
    deconvolve(a, W, H, { strength: 100, kind: "blur", radius, iterations: 20, denoise: 0 });
    // 每一行仍然分成明暗两片：不许出现整幅乱码
    const dark = meanOf(a, 4, 12);
    const bright = meanOf(a, 20, 28);
    assert.ok(Number.isFinite(dark) && Number.isFinite(bright), `radius=${radius} 算出 NaN`);
    assert.ok(bright - dark > 100, `radius=${radius} 时明暗两片要还在：${dark.toFixed(1)} / ${bright.toFixed(1)}`);
  }
});

test("平坦区不会被反推出一层纹理", () => {
  const flat = image(W, H, () => 128);
  const a = Uint8ClampedArray.from(flat);
  const r = deconvolve(a, W, H, { strength: 100, kind: "blur", radius: 2, iterations: 20, denoise: 0 });
  let worst = 0;
  for (let i = 0; i < a.length; i += 4) worst = Math.max(worst, Math.abs(a[i] - 128));
  assert.ok(worst <= 2, `平坦区最多动两级：${worst}`);
  assert.ok(r.touched / (W * H) < 0.02);
});

test("透明像素原样保留，alpha 一点不动", () => {
  const t = image(W, H, (x) => (x < 30 ? [200, 90, 40, 0] : [200, 90, 40, 255]));
  const a = Uint8ClampedArray.from(t);
  deconvolve(a, W, H, { strength: 100, kind: "blur", radius: 2, iterations: 12 });
  for (let i = 0; i < W * H; i++) {
    const p = i * 4;
    assert.equal(a[p + 3], t[p + 3], `alpha 被改了：idx ${i}`);
    if (i % W < 30) {
      assert.equal(a[p], 200);
      assert.equal(a[p + 1], 90);
      assert.equal(a[p + 2], 40);
    }
  }
});

test("三通道按同一比例缩放，色相不变", () => {
  const hued = image(W, H, (x) => (Math.floor(x / 16) % 2 === 0 ? [180, 60, 30] : [40, 60, 90]));
  const blurred = blurPlane(hued, W, H, 2);
  const a = Uint8ClampedArray.from(blurred);
  deconvolve(a, W, H, { strength: 100, kind: "blur", radius: 2, iterations: 12, denoise: 0 });
  // 两片中间取各自稳定的像素，比 R/B 的比值
  const ratio = (d, x) => {
    const p = ((H >> 1) * W + x) * 4;
    return d[p] / Math.max(1, d[p + 2]);
  };
  const before = ratio(blurred, 6) / ratio(blurred, 26);
  const after = ratio(a, 6) / ratio(a, 26);
  assert.ok(Math.abs(after / before - 1) < 0.12, `色比不该被改变：${before} → ${after}`);
});

test("手抖模式对同向拖影有效", () => {
  // 造一张横向拖影：把竖条沿水平方向挪着叠一遍
  const sharpBars = bars(W, H, 24);
  const dragged = image(W, H, (x, y) => {
    let r = 0;
    let g = 0;
    let b = 0;
    for (let k = -2; k <= 2; k++) {
      const sx = Math.min(W - 1, Math.max(0, x + k));
      const p = (y * W + sx) * 4;
      r += sharpBars[p];
      g += sharpBars[p + 1];
      b += sharpBars[p + 2];
    }
    return [r / 5, g / 5, b / 5];
  });
  const before = steepness(dragged);
  const a = Uint8ClampedArray.from(dragged);
  deconvolve(a, W, H, { strength: 100, kind: "motion", angle: 0, radius: 2, iterations: 20, denoise: 0 });
  const after = steepness(a);
  assert.ok(after > before * 1.15, `手抖模式应该把拖影收窄：${after} vs ${before}`);
});

test("大图会先缩到工作尺寸再算", () => {
  const big = bars(400, 300, 20);
  const r = deconvolve(big, 400, 300, { strength: 60, kind: "blur", radius: 2, iterations: 4 });
  assert.ok(r.work <= Math.max(400, WORK_SHORT));
  assert.ok(r.work >= 3);
});

test("同参数两次结果一致", () => {
  const blurred = blurPlane(bars(), W, H, 2);
  const a = Uint8ClampedArray.from(blurred);
  const b = Uint8ClampedArray.from(blurred);
  deconvolve(a, W, H, { strength: 80, kind: "blur", radius: 2, iterations: 12, denoise: 20 });
  deconvolve(b, W, H, { strength: 80, kind: "blur", radius: 2, iterations: 12, denoise: 20 });
  assert.deepEqual(Array.from(a), Array.from(b));
});

test("返回值带 touched / iterations / work", () => {
  const blurred = blurPlane(bars(), W, H, 2);
  const r = deconvolve(blurred, W, H, { strength: 100, kind: "blur", radius: 2, iterations: 8 });
  assert.ok(r.touched > 0);
  assert.equal(r.iterations, 8);
  assert.equal(r.work, W);
});

test("空图与 1×1 不崩", () => {
  assert.deepEqual(deconvolve(new Uint8ClampedArray(0), 0, 0, { strength: 100 }), { touched: 0, iterations: 0, work: 0 });
  assert.deepEqual(deconvolve(new Uint8ClampedArray(4), 1, 1, { strength: 100 }), { touched: 0, iterations: 0, work: 0 });
  assert.equal(deconvolve(new Uint8ClampedArray(2 * 2 * 4), 2, 2, { strength: 100 }).touched, 0);
});

test("坏输入不抛", () => {
  assert.doesNotThrow(() => deconvolve(new Uint8ClampedArray(W * H * 4), W, H, null));
  assert.doesNotThrow(() => deconvolve(new Uint8ClampedArray(W * H * 4), W, H, { strength: "abc" }));
});

test("预平滑不改变「去模糊」这个方向", () => {
  const blurred = blurPlane(bars(), W, H, 2);
  const plain = Uint8ClampedArray.from(blurred);
  const smoothed = Uint8ClampedArray.from(blurred);
  deconvolve(plain, W, H, { strength: 100, kind: "blur", radius: 2, iterations: 16, denoise: 0 });
  deconvolve(smoothed, W, H, { strength: 100, kind: "blur", radius: 2, iterations: 16, denoise: 60 });
  assert.ok(steepness(smoothed) > steepness(blurred) * 1.2);
  assert.ok(steepness(smoothed) <= steepness(plain) + 1, `预平滑不该比不预处理更陡：${steepness(smoothed)} vs ${steepness(plain)}`);
});

test("默认对象不许带非零强度", () => {
  assert.equal(DEFAULT.strength, 0);
});
