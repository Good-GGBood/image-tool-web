import test from "node:test";
import assert from "node:assert/strict";
import { SIZE_BOUND_LABELS, remapSnapshot, scaleRect } from "../src/core/copyedit.js";

const FROM = { width: 4000, height: 3000 };
const TO = { width: 800, height: 600 };

/** 最小可用快照：只带 remap 关心的字段 + 几个"不该被动"的参数 */
function snap(extra = {}) {
  return {
    state: { crop: { x: 1000, y: 500, w: 2000, h: 1500 }, rotate: 0, flipH: false, flipV: false, resize: null },
    regions: [],
    clone: { opacity: 0.8, strokes: [] },
    adjust: { brightness: 12, contrast: -5 },
    watermark: { text: "样本", opacity: 0.3 },
    ...extra,
  };
}

test("scaleRect：同尺寸原样返回", () => {
  assert.deepEqual(scaleRect({ x: 10, y: 20, w: 300, h: 400 }, FROM, FROM), { x: 10, y: 20, w: 300, h: 400 });
});

test("scaleRect：放大两倍，位置与宽高一起放大", () => {
  assert.deepEqual(scaleRect({ x: 100, y: 50, w: 200, h: 100 }, TO, FROM), { x: 500, y: 250, w: 1000, h: 500 });
});

test("scaleRect：缩小五倍，取整", () => {
  assert.deepEqual(scaleRect({ x: 1000, y: 500, w: 2000, h: 1500 }, FROM, TO), { x: 200, y: 100, w: 400, h: 300 });
});

test("scaleRect：放大后超出目标的宽高被钳进去", () => {
  const r = scaleRect({ x: 900, y: 700, w: 200, h: 200 }, { width: 1000, height: 1000 }, { width: 2000, height: 2000 });
  assert.equal(r.x + r.w <= 2000, true);
  assert.equal(r.y + r.h <= 2000, true);
  assert.equal(r.w, 400);
});

test("scaleRect：零面积或负数宽高至少给 1 像素", () => {
  const r = scaleRect({ x: 0, y: 0, w: 0, h: -5 }, FROM, TO);
  assert.equal(r.w >= 1, true);
  assert.equal(r.h >= 1, true);
});

test("scaleRect：越界的起点被拉回 0", () => {
  const r = scaleRect({ x: -300, y: -20, w: 100, h: 100 }, FROM, TO);
  assert.equal(r.x, 0);
  assert.equal(r.y, 0);
});

test("scaleRect：坏输入返回 null，不抛", () => {
  assert.equal(scaleRect(null, FROM, TO), null);
  assert.equal(scaleRect({ x: 0, y: 0, w: 1, h: 1 }, null, TO), null);
  assert.equal(scaleRect({ x: 0, y: 0, w: 1, h: 1 }, FROM, { width: 0, height: 0 }), null);
  assert.equal(scaleRect("x", FROM, TO), null);
});

test("remapSnapshot：裁剪框按比例缩放", () => {
  const { snap: out } = remapSnapshot(snap(), FROM, TO);
  assert.deepEqual(out.state.crop, { x: 200, y: 100, w: 400, h: 300 });
  assert.equal(out.state.crop.w / out.state.crop.h, 4 / 3);
});

test("remapSnapshot：未编辑过的目标图不套位置时使用整幅，保持没有打码框", () => {
  const { snap: out } = remapSnapshot(snap({ regions: [{ x: 100, y: 100, w: 200, h: 200, mode: "blur", strength: 1 }] }), FROM, TO, { geometry: false });
  assert.deepEqual(out.state.crop, { x: 0, y: 0, w: 800, h: 600 });
  assert.deepEqual(out.regions, []);
});

test("不套位置时保留目标图原有裁剪和遮挡，勾选后默认合并且不会累积重复框", () => {
  const existing = { x: 30, y: 32, w: 50, h: 78, mode: "solid", strength: 1 };
  const original = { state: { crop: { x: 12, y: 14, w: 675, h: 500 } }, regions: [existing] };
  const src = snap({ regions: [{ x: 103, y: 107, w: 19, h: 5, mode: "mosaic", strength: 2 }] });
  const added = { x: 20, y: 21, w: 5, h: 2, mode: "mosaic", strength: 2 };
  const skipped = remapSnapshot(src, FROM, TO, { geometry: false, keepRegions: false, target: original }).snap;
  assert.deepEqual(skipped.regions, [existing]);
  assert.deepEqual(skipped.state.crop, original.state.crop);
  assert.notEqual(skipped.state.crop, original.state.crop);
  assert.notEqual(skipped.regions[0], existing);
  const merged = remapSnapshot(src, FROM, TO, { target: original }).snap;
  assert.deepEqual(merged.regions, [existing, added]);
  const twice = remapSnapshot(src, FROM, TO, { target: merged }).snap;
  assert.deepEqual(twice.regions, merged.regions);
  assert.deepEqual(remapSnapshot(src, FROM, TO, { target: original, keepRegions: false }).snap.regions, [added]);
  assert.deepEqual(original.regions, [existing]);
});

test("按比例复制打码框时两个端点都向外覆盖，包括窄至 1 像素的目标", () => {
  const r = { x: 33.5, y: 24.2, w: 44.7, h: 96.9, mode: "solid", strength: 1 };
  for (const width of [1, 7, 80, 701, 4000]) {
    const to = { width, height: 621 };
    const [b] = remapSnapshot(snap({ regions: [r] }), FROM, to).snap.regions;
    assert.ok(b.x <= r.x * width / FROM.width);
    assert.ok(b.x + b.w >= (r.x + r.w) * width / FROM.width);
    assert.ok(b.y <= r.y * to.height / FROM.height);
    assert.ok(b.y + b.h >= (r.y + r.h) * to.height / FROM.height);
  }
});

test("remapSnapshot：打码框跟着缩放，模式与强度保留", () => {
  const { snap: out } = remapSnapshot(
    snap({ regions: [{ x: 400, y: 300, w: 800, h: 600, mode: "pixelate", strength: 2 }] }),
    FROM,
    TO,
  );
  assert.deepEqual(out.regions, [{ x: 80, y: 60, w: 160, h: 120, mode: "pixelate", strength: 2 }]);
});

test("remapSnapshot：打码框缩到极限也还在目标范围内", () => {
  const { snap: out } = remapSnapshot(snap({ regions: [{ x: 1, y: 1, w: 2, h: 2, mode: "blur", strength: 1 }] }), FROM, TO);
  assert.equal(out.regions.length, 1);
  const r = out.regions[0];
  assert.equal(r.x >= 0 && r.y >= 0, true);
  assert.equal(r.x + r.w <= TO.width, true);
  assert.equal(r.y + r.h <= TO.height, true);
});

test("remapSnapshot：尺寸不同时图章笔触被丢掉，并如实报告", () => {
  const strokes = [{ x0: 10, y0: 10, x1: 20, y1: 20, sx: 5, sy: 5, r: 8 }];
  const { snap: out, dropped } = remapSnapshot(snap({ clone: { opacity: 0.8, strokes } }), FROM, TO);
  assert.deepEqual(out.clone.strokes, []);
  assert.equal(out.clone.opacity, 0.8);
  assert.deepEqual(dropped, [SIZE_BOUND_LABELS.clone]);
});

test("remapSnapshot：同尺寸的图章笔触原样保留", () => {
  const strokes = [{ x0: 10, y0: 10, x1: 20, y1: 20, sx: 5, sy: 5, r: 8 }];
  const { snap: out, dropped } = remapSnapshot(snap({ clone: { opacity: 0.8, strokes } }), FROM, FROM);
  assert.equal(out.clone.strokes.length, 1);
  assert.deepEqual(out.clone.strokes[0], strokes[0]);
  assert.deepEqual(dropped, []);
});

test("remapSnapshot：不套几何时同尺寸也丢掉图章笔触（那本来就不是颜色参数）", () => {
  const strokes = [{ x0: 10, y0: 10, x1: 20, y1: 20, sx: 5, sy: 5, r: 8 }];
  const { snap: out, dropped } = remapSnapshot(snap({ clone: { opacity: 0.8, strokes } }), FROM, FROM, { geometry: false });
  assert.deepEqual(out.clone.strokes, []);
  assert.deepEqual(dropped, [SIZE_BOUND_LABELS.clone]);
});

test("remapSnapshot：跟位置无关的参数原样透传", () => {
  const src = snap();
  const { snap: out } = remapSnapshot(src, FROM, TO);
  assert.deepEqual(out.adjust, { brightness: 12, contrast: -5 });
  assert.deepEqual(out.watermark, { text: "样本", opacity: 0.3 });
  assert.equal(out.state.rotate, 0);
});

test("remapSnapshot：resize 是产物尺寸，照搬不动", () => {
  const src = snap();
  src.state.resize = { w: 1200, h: 800 };
  const { snap: out } = remapSnapshot(src, FROM, TO);
  assert.deepEqual(out.state.resize, { w: 1200, h: 800 });
});

test("remapSnapshot：不改传进来的快照", () => {
  const src = snap();
  const before = JSON.stringify(src);
  remapSnapshot(src, FROM, TO);
  assert.equal(JSON.stringify(src), before);
});

test("remapSnapshot：state 缺失时不崩，也不编一个假的", () => {
  const { snap: out } = remapSnapshot({ adjust: { brightness: 3 } }, FROM, TO);
  assert.equal(out.state, null);
  assert.deepEqual(out.adjust, { brightness: 3 });
});

test("remapSnapshot：坏输入原样返回、不报丢东西", () => {
  assert.equal(remapSnapshot(null, FROM, TO).snap, null);
  assert.deepEqual(remapSnapshot(null, FROM, TO).dropped, []);
  const src = snap();
  assert.equal(remapSnapshot(src, null, TO).snap, src);
  assert.equal(remapSnapshot(src, FROM, undefined).snap, src);
});

test("remapSnapshot：目标比裁剪框还小的时候仍然钳在范围内", () => {
  const tiny = { width: 10, height: 10 };
  const { snap: out } = remapSnapshot(snap(), FROM, tiny);
  const c = out.state.crop;
  assert.equal(c.w <= 10 && c.h <= 10, true);
  assert.equal(c.x + c.w <= 10, true);
  assert.equal(c.y + c.h <= 10, true);
});
