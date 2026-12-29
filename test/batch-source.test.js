import test from "node:test";
import assert from "node:assert/strict";
import { applySource, batchSource, limitOutput, maskCount } from "../src/studio/batch-source.js";
import { createState, outputSize } from "../src/core/transform.js";

test("套用到全部只使用各自遮挡，按统一旋转翻转和缩放向外取整，可选保留各自裁剪", () => {
  const region = { mode: "solid", x: 50, y: 25, w: 60, h: 40 };
  const crop = { x: 20, y: 10, w: 160, h: 80 };
  const snap = { state: { ...createState(200, 100), crop }, regions: [region], regionSpace: "source" };
  const doc = { width: 200, height: 100, snap, file: { name: "乙.png" } };
  const ws = { doc: {}, regions: [{ ...region, x: 0 }] };
  const shared = { rotate: 90, flipH: true, resize: { maxEdge: 100 } };
  const full = applySource(ws, doc, shared);
  assert.deepEqual(outputSize(full.state), { width: 50, height: 100 });
  assert.deepEqual(full.regions, [{ mode: "solid", x: 17, y: 45, w: 21, h: 30 }]);
  const kept = applySource(ws, doc, { ...shared, resize: null }, { keepCrop: true });
  assert.deepEqual(outputSize(kept.state), { width: 80, height: 160 });
  assert.deepEqual(kept.regions, [{ mode: "solid", x: 25, y: 70, w: 40, h: 60 }]);
  assert.equal(applySource(ws, doc, shared, { keepRegions: false }).regions, null);
  assert.equal(applySource(ws, { ...doc, snap: null }, shared).regions, null);
  assert.equal(snap.state.rotate, 0);
  assert.equal(region.x, 50);
  assert.throws(() => applySource(ws, { ...doc, snap: null, edited: true }, shared), /乙.png/);
});

test("各自编辑的长边限制在裁剪、旋转和自定义宽高之后生效", () => {
  const state = {
    ...createState(320, 200), crop: { x: 17, y: 4, w: 210, h: 70 }, rotate: 90,
  };
  assert.deepEqual(outputSize(limitOutput(state, 60)), { width: 20, height: 60 });
  assert.equal(limitOutput(state, 400), state);
  assert.equal(limitOutput(state, 0), state);
  assert.equal(state.resize, null);
  const resized = { ...state, resize: { w: 250, h: 200 } };
  assert.deepEqual(outputSize(limitOutput(resized, 50)), { width: 50, height: 40 });
  assert.deepEqual(resized.resize, { w: 250, h: 200 });
});

test("当前图片取实时快照，停放图片使用自己的附加图层和打码框", () => {
  const snap = { state: createState(300, 150), regionSpace: "source", regions: [{ mode: "solid" }] };
  const a = { snap: { ...snap, regions: [] }, logo: {}, topImage: {} };
  const b = { snap, logo: {}, topImage: {} };
  const ws = {
    doc: a, docs: [a, b], regions: snap.regions, snapshotNow: () => snap,
    stamp: { src: {} }, double: { src: {} },
  };
  assert.equal(maskCount(ws), 2);
  const { edits: live } = batchSource(ws, a, 64);
  assert.equal(live.stamp.src, ws.stamp.src);
  assert.equal(live.double.src, ws.double.src);
  assert.equal(live.regions.length, 1);
  const { edits: other } = batchSource(ws, b, 80);
  assert.equal(other.stamp.src, b.logo);
  assert.equal(other.double.src, b.topImage);
  assert.deepEqual(outputSize(other.state), { width: 80, height: 40 });
  assert.equal(snap.state.resize, null);
});

test("未打开过的原图可直接缩小，缺失或旧坐标系的打码记录不能退回原图输出", () => {
  const doc = { width: 200, height: 140, file: { name: "image.png" } };
  const ws = { doc: {} };
  const input = batchSource(ws, doc, 100);
  assert.equal(input.edits, null);
  assert.deepEqual(outputSize(input.state), { width: 100, height: 70 });
  assert.throws(() => batchSource(ws, { ...doc, edited: true }, 0), /image.png/);
  const snap = { state: createState(200, 140), regions: [{ mode: "solid" }] };
  assert.throws(() => batchSource(ws, { ...doc, snap }, 0), /编辑记录/);
});
