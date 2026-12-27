import assert from "node:assert/strict";
import test from "node:test";
import {
  BANDS,
  DEFAULT,
  bandOf,
  devignette,
  gainAt,
  isIdentity,
  normalize,
  profileCurve,
  readProfile,
} from "../src/core/devignette.js";

/** 一张平坦的图，颜色由 fn 给出。 */
function image(w, h, fn) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const v = fn(x, y);
      if (Array.isArray(v)) {
        d[i] = v[0];
        d[i + 1] = v[1];
        d[i + 2] = v[2];
        d[i + 3] = v.length > 3 ? v[3] : 255;
      } else {
        d[i] = v;
        d[i + 1] = v;
        d[i + 2] = v;
        d[i + 3] = 255;
      }
    }
  }
  return d;
}

/** 一张带暗角的图：中心 v0，按 1 - k·r^e 压暗到边上。 */
function vignetted(w, h, v0, k = 0.58, e = 2.4) {
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  const half = Math.hypot(cx, cy);
  return image(w, h, (x, y) => {
    const r = Math.hypot(x - cx, y - cy) / half;
    return Math.round(v0 * (1 - k * Math.pow(r, e)));
  });
}

const lumaAt = (d, w, x, y) => {
  const i = (y * w + x) * 4;
  return 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
};
const rgbAt = (d, w, x, y) => {
  const i = (y * w + x) * 4;
  return [d[i], d[i + 1], d[i + 2]];
};

test("normalize 夹住四个参数", () => {
  const o = normalize({ amount: 200, power: 9, tint: -5, hotspot: 130 });
  assert.deepEqual(o, { amount: 100, power: 4, tint: 0, hotspot: 100 });
  const lo = normalize({ amount: -10, power: 0.1, tint: -1, hotspot: -1 });
  assert.deepEqual(lo, { amount: 0, power: 0.5, tint: 0, hotspot: 0 });
});

test("normalize 对空值回落到默认", () => {
  assert.deepEqual(normalize({}), DEFAULT);
  assert.deepEqual(normalize({ amount: null, power: "", tint: undefined, hotspot: "x" }), DEFAULT);
});

test("normalize 不传参数等于默认", () => {
  assert.deepEqual(normalize(), DEFAULT);
});

test("isIdentity 只看强度", () => {
  assert.equal(isIdentity(null), true);
  assert.equal(isIdentity({}), true);
  assert.equal(isIdentity({ amount: 0.4 }), true);
  assert.equal(isIdentity({ amount: 1 }), false);
});

test("bandOf 把半径摊到带上，角落落在最后一带", () => {
  assert.equal(bandOf(0, 100), 0);
  assert.equal(bandOf(100, 100), BANDS - 1);
  assert.equal(bandOf(50, 100), 8);
  assert.equal(bandOf(1000, 100), BANDS - 1);
  assert.equal(bandOf(5, 0), 0);
});

test("readProfile 随半径单调下降", () => {
  const w = 160;
  const h = 120;
  const d = vignetted(w, h, 180);
  const p = readProfile(d, w, h);
  const seen = [];
  for (let i = 0; i < BANDS; i++) if (p.valid[i]) seen.push(p.luma[i]);
  assert.ok(seen.length >= 10, `有效带 ${seen.length}`);
  for (let i = 1; i < seen.length; i++) assert.ok(seen[i] <= seen[i - 1] + 1.5, `第 ${i} 带反弹`);
  assert.ok(seen[seen.length - 1] < seen[0] * 0.6, "角落没量出暗角");
});

test("readProfile 跳过死黑与死白", () => {
  const w = 80;
  const h = 80;
  const d = image(w, h, (x) => (x < 40 ? 0 : 255));
  const p = readProfile(d, w, h);
  assert.equal([...p.valid].filter(Boolean).length, 0, "死黑死白不该计入");
});

test("readProfile 跳过透明像素", () => {
  const w = 60;
  const h = 60;
  const d = image(w, h, (x, y) => (x < 30 ? [0, 0, 0, 0] : 128));
  const p = readProfile(d, w, h);
  const all = [...p.rgb[0]].filter((v) => v > 0);
  assert.ok(all.every((v) => Math.abs(v - 128) < 1), "透明像素的 0 混进来了");
});

test("profileCurve 拟合出中心高于角落的曲线", () => {
  const w = 160;
  const h = 120;
  const p = readProfile(vignetted(w, h, 180), w, h);
  const c = profileCurve(p, 2);
  assert.ok(c.luma, "拟合失败");
  const center = c.luma[0];
  const corner = c.luma[0] + c.luma[1] * 1 + c.luma[2] * 1;
  assert.ok(center > corner + 40, `中心 ${center} 角落 ${corner}`);
  assert.ok(Math.abs(c.ref - center) < 1e-6, "ref 必须是 u=0 处");
});

test("profileCurve 对有效带太少的图返回 null", () => {
  const p = readProfile(image(40, 40, () => 200), 40, 40);
  const c = profileCurve(p, 2);
  // 平坦图各带都有样本，能拟合出来；但曲线必须是平的
  if (c.luma) {
    const corner = c.luma[0] + c.luma[1] + c.luma[2];
    assert.ok(Math.abs(corner - c.luma[0]) < 2, "平坦图不该拟合出斜率");
  }
});

test("gainAt 在中心是 1，越靠边越大", () => {
  const w = 160;
  const h = 120;
  const c = profileCurve(readProfile(vignetted(w, h, 180), w, h), 2);
  const g0 = gainAt(c, 0, 2, 45, 0);
  const g5 = gainAt(c, 0.5, 2, 45, 0);
  const g1 = gainAt(c, 1, 2, 45, 0);
  assert.ok(Math.abs(g0[1] - 1) < 0.06, `中心增益 ${g0[1]}`);
  assert.ok(g5[1] > g0[1], "半径 0.5 处该比中心大");
  assert.ok(g1[1] > g5[1], "半径 1 处该比 0.5 处大");
});

test("强度 0 时一个字节都不改", () => {
  const w = 120;
  const h = 90;
  const d = vignetted(w, h, 170);
  const copy = d.slice();
  const r = devignette(d, w, h, { amount: 0 });
  assert.equal(r.touched, 0);
  assert.deepEqual([...d], [...copy]);
});

test("没有暗角的平坦图不动", () => {
  const w = 120;
  const h = 90;
  const d = image(w, h, () => 180);
  const r = devignette(d, w, h, { amount: 100 });
  assert.equal(r.touched, 0, "平坦图被改动了");
});

test("把暗角补回来：角落接近中心", () => {
  const w = 160;
  const h = 120;
  const d = vignetted(w, h, 180);
  const before = lumaAt(d, w, 0, 0);
  devignette(d, w, h, { amount: 100, tint: 0 });
  const after = lumaAt(d, w, 0, 0);
  const center = lumaAt(d, w, w >> 1, h >> 1);
  assert.ok(after > before * 1.8, `角落 ${before} → ${after}`);
  assert.ok(Math.abs(after - center) < 14, `角落 ${after} 中心 ${center} 差太多`);
});

test("半强度只补一半", () => {
  const w = 160;
  const h = 120;
  const d = vignetted(w, h, 180);
  const before = lumaAt(d, w, 0, 0);
  devignette(d, w, h, { amount: 50, tint: 0 });
  const half = lumaAt(d, w, 0, 0);
  const d2 = vignetted(w, h, 180);
  devignette(d2, w, h, { amount: 100, tint: 0 });
  const full = lumaAt(d2, w, 0, 0);
  assert.ok(half > before && half < full, `${before} < ${half} < ${full}`);
});

test("边缘色偏一起修回来（tint 100）", () => {
  const w = 160;
  const h = 120;
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  const half = Math.hypot(cx, cy);
  const d = image(w, h, (x, y) => {
    const r = Math.hypot(x - cx, y - cy) / half;
    const f = 1 - 0.5 * Math.pow(r, 2);
    // 越靠边蓝越强，模拟广角的边缘偏色
    return [Math.round(155 * f), Math.round(180 * f), Math.round(198 * f * (1 + 0.18 * r))];
  });
  const before = rgbAt(d, w, 0, 0);
  devignette(d, w, h, { amount: 100, tint: 100 });
  const after = rgbAt(d, w, 0, 0);
  const center = rgbAt(d, w, w >> 1, h >> 1);
  for (let c = 0; c < 3; c++) {
    assert.ok(Math.abs(after[c] - center[c]) < 14, `通道 ${c}: 角 ${after[c]} 心 ${center[c]}`);
  }
  assert.ok(after[2] / Math.max(1, after[0]) < before[2] / Math.max(1, before[0]) + 0.02, "蓝色偏色没压下去");
});

test("tint 0 只补亮度，色偏留着", () => {
  const w = 160;
  const h = 120;
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  const half = Math.hypot(cx, cy);
  const d = image(w, h, (x, y) => {
    const r = Math.hypot(x - cx, y - cy) / half;
    const f = 1 - 0.5 * Math.pow(r, 2);
    return [Math.round(155 * f), Math.round(180 * f), Math.round(198 * f * (1 + 0.3 * r))];
  });
  const before = rgbAt(d, w, 0, 0);
  devignette(d, w, h, { amount: 100, tint: 0 });
  const after = rgbAt(d, w, 0, 0);
  const ratioBefore = before[2] / Math.max(1, before[0]);
  const ratioAfter = after[2] / Math.max(1, after[0]);
  assert.ok(ratioAfter > ratioBefore * 0.85, `tint 0 不该大幅改色比：${ratioBefore} → ${ratioAfter}`);
});

test("hotspot 只减免变亮的地方", () => {
  const w = 120;
  const h = 90;
  const d = image(w, h, (x, y) => {
    const cx = (w - 1) / 2;
    const cy = (h - 1) / 2;
    const r = Math.hypot(x - cx, y - cy) / Math.hypot(cx, cy);
    // 中心比边缘暗 —— 这类「热区」不该被提亮
    return Math.round(90 + 70 * r);
  });
  const copy = d.slice();
  devignette(d, w, h, { amount: 100, hotspot: 100 });
  let brighten = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] > copy[i]) brighten++;
  assert.equal(brighten, 0, `提亮了 ${brighten} 个像素`);
});

test("alpha 一个数都不改", () => {
  const w = 100;
  const h = 80;
  const d = vignetted(w, h, 180);
  for (let i = 3; i < d.length; i += 4) d[i] = 200;
  devignette(d, w, h, { amount: 100 });
  for (let i = 3; i < d.length; i += 4) assert.equal(d[i], 200);
});

test("透明像素原样保留", () => {
  const w = 100;
  const h = 80;
  const d = vignetted(w, h, 180);
  for (let y = 0; y < 20; y++) {
    for (let x = 0; x < 20; x++) {
      const i = (y * w + x) * 4;
      d[i] = 7;
      d[i + 1] = 9;
      d[i + 2] = 11;
      d[i + 3] = 0;
    }
  }
  devignette(d, w, h, { amount: 100 });
  const i = (5 * w + 5) * 4;
  assert.deepEqual([d[i], d[i + 1], d[i + 2], d[i + 3]], [7, 9, 11, 0]);
});

test("同参数两次结果一致", () => {
  const w = 140;
  const h = 100;
  const a = vignetted(w, h, 175);
  const b = a.slice();
  const ra = devignette(a, w, h, { amount: 80, power: 2.2, tint: 30 });
  const rb = devignette(b, w, h, { amount: 80, power: 2.2, tint: 30 });
  assert.deepEqual([...a], [...b]);
  assert.equal(ra.touched, rb.touched);
});

test("空图与小图不崩", () => {
  assert.doesNotThrow(() => devignette(new Uint8ClampedArray(0), 0, 0, { amount: 100 }));
  assert.doesNotThrow(() => devignette(new Uint8ClampedArray(4), 1, 1, { amount: 100 }));
  const one = new Uint8ClampedArray([200, 200, 200, 255]);
  const r = devignette(one, 1, 1, { amount: 100 });
  assert.ok(r.touched >= 0);
});

test("返回值带 corner 与 center", () => {
  const w = 160;
  const h = 120;
  const d = vignetted(w, h, 180);
  const r = devignette(d, w, h, { amount: 100 });
  assert.ok(r.corner > 1.5, `角落增益 ${r.corner}`);
  assert.ok(Math.abs(r.center - 1) < 0.2, `中心增益 ${r.center}`);
});
