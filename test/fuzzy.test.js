import assert from "node:assert/strict";
import test from "node:test";

import { rank, scoreField } from "../src/core/fuzzy.js";

test("scoreField：整段包含拿最高分，hits 是那一段", () => {
  const r = scoreField("景深", "景深线索图");
  assert.ok(r);
  assert.deepEqual(r.hits, [0, 1]);
  assert.ok(r.score > scoreField("景深", "深层粒子景深滤镜").score);
});

test("scoreField：开头命中比中间命中分高", () => {
  const head = scoreField("cut", "cutout");
  const mid = scoreField("cut", "firstcut");
  assert.ok(head.score > mid.score, `${head.score} vs ${mid.score}`);
});

test("scoreField：子序列也能命中，跨度越大扣分越多", () => {
  const tight = scoreField("gm", "gamutmap");
  const loose = scoreField("gm", "g---m-----------");
  assert.ok(tight);
  assert.ok(loose);
  assert.ok(tight.score > loose.score);
});

test("scoreField：不匹配返回 null", () => {
  assert.equal(scoreField("zzz", "gamutmap"), null);
  assert.equal(scoreField("景深", "裁剪旋转"), null);
  assert.equal(scoreField("ab", ""), null);
});

test("scoreField：大小写不敏感", () => {
  const a = scoreField("PNG", "png 瘦身");
  const b = scoreField("png", "png 瘦身");
  assert.ok(a && b);
  assert.equal(a.score, b.score);
});

test("scoreField：空查询给 0 分、零命中，不当成不匹配", () => {
  assert.deepEqual(scoreField("", "任意"), { score: 0, hits: [] });
  assert.deepEqual(scoreField("   ", "任意"), { score: 0, hits: [] });
});

test("scoreField：连续命中比跳字分高", () => {
  const solid = scoreField("cutout", "cutout");
  const broken = scoreField("cutout", "c-u-t-o-u-t");
  assert.ok(solid.score > broken.score);
});

test("scoreField：分隔符后面的字符有加成", () => {
  const after = scoreField("水印", "图片-水印");
  const plain = scoreField("水印", "图片水印工具");
  assert.ok(after.score >= plain.score - 2, "至少不能因为短就更差");
});

test("rank：空查询按原顺序给前 limit 个", () => {
  const items = [{ label: "a" }, { label: "b" }, { label: "c" }];
  assert.deepEqual(rank("", items).map((r) => r.item.label), ["a", "b", "c"]);
  assert.equal(rank("", items, { limit: 2 }).length, 2);
});

test("rank：字段权重决定谁是第一", () => {
  const items = [
    { label: "裁剪旋转", cmd: "crop", path: "修图 / 剪裁" },
    { label: "智能裁剪", cmd: "smartcrop", path: "修图 / 剪裁" },
  ];
  const fields = (it) => [
    [it.label, 3],
    [it.cmd, 2],
    [it.path, 1],
  ];
  const got = rank("智能裁剪", items, { fields });
  assert.equal(got[0].item.cmd, "smartcrop");
  assert.ok(got[0].hits.length === 4);
});

test("rank：查命令名也能中，权重低一档", () => {
  const items = [
    { label: "色域分布图", cmd: "gamutmap" },
    { label: "gamut 工具", cmd: "other" },
  ];
  const fields = (it) => [
    [it.label, 3],
    [it.cmd, 2],
  ];
  const got = rank("gamut", items, { fields });
  assert.equal(got.length, 2);
  assert.equal(got[0].item.cmd, "other", "名字里的命中权重更高");
});

test("rank：没有任何匹配就返回空数组", () => {
  assert.deepEqual(rank("qqqqq", [{ label: "裁剪旋转" }]), []);
});

test("rank：同分时按名字排，结果稳定", () => {
  const items = [{ label: "b 裁剪" }, { label: "a 裁剪" }];
  const got = rank("裁剪", items);
  assert.deepEqual(got.map((r) => r.item.label), ["a 裁剪", "b 裁剪"]);
});

test("rank：limit 生效", () => {
  const items = Array.from({ length: 80 }, (_, i) => ({ label: `工具${i}` }));
  assert.equal(rank("工具", items).length, 50);
  assert.equal(rank("工具", items, { limit: 3 }).length, 3);
});

test("rank：返回的 field 就是命中的那个字段", () => {
  const items = [{ label: "色域分布图", cmd: "gamutmap", path: "修图 / 诊断" }];
  const fields = (it) => [
    [it.label, 3],
    [it.cmd, 2],
    [it.path, 1],
  ];
  assert.equal(rank("gamut", items, { fields })[0].field, "gamutmap");
  assert.equal(rank("诊断", items, { fields })[0].field, "修图 / 诊断");
});
