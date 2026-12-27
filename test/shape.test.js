import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT,
  SHAPES,
  alphaAt,
  fieldAt,
  insideAt,
  normalize,
} from "../src/core/shape.js";

const W = 200;
const H = 200;
// 默认是「不裁」，测形状的用例统一显式给 circle
const CIRCLE = { ...DEFAULT, shape: "circle" };

test("八种形状都在（含不裁），默认值合法", () => {
  assert.equal(SHAPES.length, 8);
  assert.deepEqual(
    SHAPES.map(([k]) => k),
    ["none", "circle", "rounded", "squircle", "star", "heart", "hexagon", "diamond"],
  );
  const o = normalize(DEFAULT);
  assert.equal(o.shape, "none");
  assert.equal(o.background, "#ffffff");
  assert.ok(o.radius >= 0 && o.radius <= 50);
});

test("参数被夹回范围，没给才回落默认", () => {
  const o = normalize({ shape: "star", radius: -5, points: 2, inner: 99, feather: 99 });
  assert.equal(o.radius, 0);
  assert.equal(o.points, 3);
  assert.equal(o.inner, 90);
  assert.equal(o.feather, 40);
  const o2 = normalize({ radius: 80, points: 4.6, inner: 5, feather: -3 });
  assert.equal(o2.radius, 50);
  assert.equal(o2.points, 5);
  assert.equal(o2.inner, 10);
  assert.equal(o2.feather, 0);
});

test("未知形状退回不裁，背景只认六位色或 null", () => {
  assert.equal(normalize({ shape: "hexagon" }).shape, "hexagon");
  assert.equal(normalize({ shape: "blob" }).shape, "none");
  assert.equal(normalize({ shape: null }).shape, "none");
  assert.equal(normalize({ background: null }).background, null);
  assert.equal(normalize({ background: "red" }).background, DEFAULT.background);
  assert.equal(normalize({ background: "#00FF88" }).background, "#00FF88");
  assert.equal(normalize({}).background, DEFAULT.background);
});

test("圆形：中心在里，四角在外，宽图上还是正圆", () => {
  assert.ok(insideAt(CIRCLE, W, H, 100, 100));
  assert.ok(!insideAt(CIRCLE, W, H, 5, 5));
  assert.ok(!insideAt(CIRCLE, W, H, 195, 195));
  // 400×200：半径按短边一半 = 100，所以左右两头切掉、上下贴边
  assert.ok(!insideAt(CIRCLE, 400, 200, 10, 100));
  assert.ok(insideAt(CIRCLE, 400, 200, 200, 10));
  assert.ok(insideAt(CIRCLE, 400, 200, 200, 100));
});

test("圆角矩形：半径小时四角被切，边中点留着", () => {
  const o = { shape: "rounded", radius: 25 };
  assert.ok(!insideAt(o, W, H, 3, 3));
  assert.ok(insideAt(o, W, H, 100, 1));
  assert.ok(insideAt(o, W, H, 1, 100));
  assert.ok(insideAt(o, W, H, 100, 100));
});

test("圆角半径 50% 在宽图上就是一个药丸", () => {
  const pill = { shape: "rounded", radius: 50 };
  assert.ok(insideAt(pill, 400, 200, 1, 100), "左端中点应该还在药丸里");
  assert.ok(!insideAt(pill, 400, 200, 1, 5), "左端上下角应该被切掉");
  assert.ok(!insideAt(pill, 400, 200, 2, 2));
});

test("超椭圆盖住整个画框，四角圆掉但不软塌", () => {
  const o = { shape: "squircle", radius: 25 };
  assert.ok(insideAt(o, W, H, 100, 1));
  assert.ok(insideAt(o, W, H, 1, 100));
  assert.ok(!insideAt(o, W, H, 2, 2));
  // 角上比圆形留得多一点：同一个点圆在外、超椭圆在里
  assert.ok(!insideAt({ shape: "circle" }, W, H, 22, 22));
  assert.ok(insideAt(o, W, H, 22, 22));
});

test("星形五尖朝上：尖在里，两尖之间的谷在外", () => {
  const o = { shape: "star", points: 5, inner: 45 };
  assert.ok(insideAt(o, W, H, 100, 3), "正上方是尖");
  // 36° 方向正好是第二个顶点（谷），半径 45
  const a = (36 * Math.PI) / 180;
  const gx = 100 + 95 * Math.sin(a) - 0.5;
  const gy = 100 - 95 * Math.cos(a) - 0.5;
  assert.ok(!insideAt(o, W, H, gx, gy), "半径 0.95 在谷里应该在外面");
  const ix = 100 + 40 * Math.sin(a) - 0.5;
  const iy = 100 - 40 * Math.cos(a) - 0.5;
  assert.ok(insideAt(o, W, H, ix, iy), "半径 0.4 在谷里应该在里面");
});

test("星尖数量跟着 points 走", () => {
  const eight = { shape: "star", points: 8, inner: 45 };
  assert.ok(insideAt(eight, W, H, 100, 3));
  const a = Math.PI / 8;
  assert.ok(!insideAt(eight, W, H, 100 + 95 * Math.sin(a) - 0.5, 100 - 95 * Math.cos(a) - 0.5));
  const three = { shape: "star", points: 3, inner: 45 };
  assert.ok(insideAt(three, W, H, 100, 3));
  assert.ok(!insideAt(three, W, H, 100, 190));
});

test("心形：中心在里、四角在外、左右对称、顶上中间是凹的", () => {
  const o = { shape: "heart" };
  assert.ok(insideAt(o, W, H, 100, 110));
  assert.ok(!insideAt(o, W, H, 4, 4));
  assert.ok(!insideAt(o, W, H, 196, 196));
  assert.ok(Math.abs(alphaAt(o, W, H, 60, 110) - alphaAt(o, W, H, 140, 110)) < 1e-9);
  assert.ok(!insideAt(o, W, H, 100, 4), "心口凹下去那块应该在外面");
  assert.ok(insideAt(o, W, H, 55, 60), "左上那半个瓣应该在里");
});

test("六边形尖朝上", () => {
  const o = { shape: "hexagon" };
  assert.ok(insideAt(o, W, H, 100, 3));
  assert.ok(!insideAt(o, W, H, 3, 100), "赤道处半宽只有 0.866，贴左边就出去了");
  assert.ok(insideAt(o, W, H, 100, 100));
  assert.ok(!insideAt(o, W, H, 190, 100));
});

test("菱形顶点落在画框上", () => {
  const o = { shape: "diamond" };
  assert.ok(insideAt(o, W, H, 100, 2));
  assert.ok(insideAt(o, W, H, 197, 100));
  assert.ok(insideAt(o, W, H, 100, 197));
  assert.ok(!insideAt(o, W, H, 2, 2));
  assert.ok(!insideAt(o, W, H, 160, 160));
});

test("每个形状的中心都在里面", () => {
  for (const [key] of SHAPES) {
    const o = { shape: key, radius: 20, points: 5, inner: 45 };
    assert.ok(fieldAt(o, W, H, 100, 100) < 0, `${key} 的中心应该在里面`);
  }
});

test("过渡带只有一个像素左右，正好压在几何边界上", () => {
  const o = { shape: "circle" };
  // 圆半径 100、圆心 (100,100)：边界在 x≈200 那一列。
  // 不逐点钉死 alpha（边界落在像素中心之间，半个像素就能让值从 0.4 跳到 1），
  // 而是找 alpha 穿过一半的位置，看它离几何边界差多少。
  let cross = null;
  for (let x = 190; x <= 210; x += 1) {
    const a = alphaAt(o, W, H, x, 100);
    if (cross === null && a <= 0.5) cross = x;
  }
  assert.ok(cross !== null, "应该有穿过一半的位置");
  assert.ok(Math.abs(cross - 200) <= 1.5, `一半的位置在 x=${cross}，几何边界是 200`);
  assert.equal(alphaAt(o, W, H, 100, 100), 1);
  assert.equal(alphaAt(o, W, H, 1, 1), 0);
  // 硬边不能摊开：离边 3 像素就应该是 0
  assert.equal(alphaAt(o, W, H, 203, 100), 0);
});

test("羽化把边摊开：0 的时候外面几像素就干净了", () => {
  const hard = alphaAt({ shape: "circle", feather: 0 }, W, H, 205, 100);
  const soft = alphaAt({ shape: "circle", feather: 20 }, W, H, 205, 100);
  assert.equal(hard, 0);
  assert.ok(soft > 0.05 && soft < 1, `soft=${soft}`);
  const mid = alphaAt({ shape: "circle", feather: 20 }, W, H, 199, 100);
  assert.ok(mid > soft, "靠里应该更实");
  // 羽化按像素算：离边 5 像素时，羽化 20 大约剩一半不到
  assert.ok(Math.abs(soft - (0.5 - 5 / 21)) < 0.05, `离边 5px 的 alpha=${soft}`);
  // 羽化 40：过渡带以边界为中心、单边约 20 像素，出了这一圈就彻底干净
  assert.ok(alphaAt({ shape: "circle", feather: 40 }, W, H, 212, 100) > 0.15);
  assert.equal(alphaAt({ shape: "circle", feather: 40 }, W, H, 225, 100), 0);
});

test("insideAt 与 alphaAt 一致：在里面就不透明", () => {
  const o = { shape: "star", points: 5, inner: 45, feather: 0 };
  for (let y = 4; y < H; y += 23) {
    for (let x = 4; x < W; x += 19) {
      const inside = insideAt(o, W, H, x, y);
      const a = alphaAt(o, W, H, x, y);
      if (inside) assert.ok(a > 0.5, `(${x},${y}) 在里面却 alpha=${a}`);
      else assert.ok(a < 0.5, `(${x},${y}) 在外面却 alpha=${a}`);
    }
  }
});

test("竖图里圆也是圆，不是椭圆", () => {
  // 直径按短边算 = 200，圆心在 (100,200)：左右正好贴边，上下各空出 100
  assert.ok(insideAt(CIRCLE, 200, 400, 5, 200));
  assert.ok(insideAt(CIRCLE, 200, 400, 195, 200));
  assert.ok(insideAt(CIRCLE, 200, 400, 100, 101), "竖直方向也是 100 半径");
  assert.ok(!insideAt(CIRCLE, 200, 400, 100, 99), "再往上一点就出去了");
  assert.ok(!insideAt(CIRCLE, 200, 400, 100, 5));
});

test("尺寸退化到 1 与 0 也不抛错", () => {
  assert.equal(typeof fieldAt(DEFAULT, 1, 1, 0, 0), "number");
  assert.equal(typeof fieldAt(DEFAULT, 0, 0, 0, 0), "number");
  assert.equal(typeof alphaAt(DEFAULT, 1, 1, 0, 0), "number");
});
