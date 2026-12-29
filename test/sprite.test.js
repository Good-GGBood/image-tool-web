import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT,
  DPRS,
  MAX_GAP,
  MAX_HEIGHT,
  MAX_SIDE,
  MIN_HEIGHT,
  cssText,
  fitSizes,
  keyOf,
  manifest,
  nextPow2,
  normalize,
  pack,
  uniqueKeys,
} from "../src/core/sprite.js";

test("normalize：夹范围、认枚举、坏值回落", () => {
  const a = normalize({ maxHeight: 9999, gap: -5, columns: 99, dpr: 3, pot: "no", prefix: "!!" });
  assert.equal(a.maxHeight, MAX_HEIGHT);
  assert.equal(a.gap, 0);
  assert.equal(a.columns, 16);
  assert.equal(a.dpr, 2);
  assert.equal(a.pot, true, "pot 只认 false");
  assert.equal(a.prefix, DEFAULT.prefix);

  const b = normalize({ maxHeight: 2, dpr: 1, pot: false, prefix: "icon" });
  assert.equal(b.maxHeight, MIN_HEIGHT);
  assert.equal(b.dpr, 1);
  assert.equal(b.pot, false);
  assert.equal(b.prefix, "icon");
  assert.deepEqual(normalize(), { ...DEFAULT });
});

test("normalize：gap 上限", () => {
  assert.equal(normalize({ gap: 999 }).gap, MAX_GAP);
});

test("DPRS 两个档", () => {
  assert.deepEqual(DPRS.map(([v]) => v), [1, 2]);
});

test("keyOf：文件名清洗成类名片段", () => {
  assert.equal(keyOf("Logo Main.PNG"), "logo-main");
  assert.equal(keyOf("a_b.c d.png"), "a-b-c-d");
  assert.equal(keyOf("---x---.png"), "x");
  assert.equal(keyOf("图标.png", 4), "img5", "中文名清空后用序号兜底");
  assert.equal(keyOf("", 0), "img1");
});

test("uniqueKeys：重名加序号，保序", () => {
  assert.deepEqual(uniqueKeys(["a.png", "a.jpg", "b.png"]), ["a", "a-2", "b"]);
  assert.deepEqual(uniqueKeys(["图标.png", "图.png"]), ["img1", "img2"]);
});

test("自动序号不能覆盖原有的数字后缀，类名前缀不能以数字开头", () => {
  for (const names of [["a", "a", "a-2"], ["a-2", "A", "a", "a-3", "a"]]) {
    const keys = uniqueKeys(names);
    assert.equal(new Set(keys).size, names.length);
  }
  assert.equal(normalize({ prefix: "42%logo" }).prefix, "spr-42logo");
});

test("补齐 2 的幂时提前折行，手动指定列数也不会截掉末尾", () => {
  const sizes = fitSizes(Array(5).fill({ width: 6, height: 1 }));
  for (const columns of [0, 3]) {
    const a = pack(sizes, { columns });
    assert.equal(a.cols, columns || 2);
    assert.equal(a.width, columns ? 8192 : 4096);
    assert.ok(a.cells.every(c => c.x + c.w <= a.width && c.y + c.h <= a.height));
  }
  const tall = pack(Array(9).fill({ w: 10, h: 1024 }), { columns: 2 });
  assert.equal(tall.height, 8192);
  assert.equal(tall.cells[8].y, 4096);
});

test("2x 奇数间距保留半像素，CSS 和 JSON 的位置一致", () => {
  const atlas = pack([{ w: 20, h: 20 }, { w: 20, h: 20 }], { gap: 1, pot: false });
  const items = [{ key: "a" }, { key: "b" }];
  assert.equal(atlas.cssWidth, 20.5);
  assert.equal(manifest(items, atlas)[1].cssX, 10.5);
  assert.match(cssText(items, atlas), /-10\.5px -0px \/ 20\.5px 10px/);
});

test("fitSizes：高度统一，宽度按比例，最小 1", () => {
  const got = fitSizes(
    [
      { width: 200, height: 100 },
      { width: 100, height: 100 },
      { width: 4000, height: 10 },
    ],
    { maxHeight: 64, dpr: 2 },
  );
  assert.deepEqual(got[0], { cssW: 128, cssH: 64, w: 256, h: 128 });
  assert.deepEqual(got[1], { cssW: 64, cssH: 64, w: 128, h: 128 });
  assert.equal(got[2].cssW, 25600, "极端长条照比例算，不裁剪");
  assert.equal(got[2].h, 128);
});

test("fitSizes：dpr 1 时设备像素等于 CSS 像素", () => {
  const got = fitSizes([{ width: 30, height: 60 }], { maxHeight: 60, dpr: 1 });
  assert.deepEqual(got[0], { cssW: 30, cssH: 60, w: 30, h: 60 });
});

test("nextPow2", () => {
  assert.equal(nextPow2(1), 1);
  assert.equal(nextPow2(5), 8);
  assert.equal(nextPow2(8), 8);
  assert.equal(nextPow2(300), 512);
  assert.equal(nextPow2(9000), MAX_SIDE, "有上限，不会涨到天上");
});

test("pack：两列三行，坐标能口算", () => {
  const sizes = [
    { w: 64, h: 64 },
    { w: 32, h: 64 },
    { w: 64, h: 64 },
    { w: 32, h: 64 },
    { w: 48, h: 64 },
  ];
  const at = pack(sizes, { columns: 2, gap: 8, pot: false, dpr: 2 });
  assert.equal(at.cols, 2);
  assert.equal(at.rows, 3);
  assert.deepEqual(at.cells[0], { x: 0, y: 0, w: 64, h: 64 });
  assert.deepEqual(at.cells[1], { x: 72, y: 0, w: 32, h: 64 });
  assert.deepEqual(at.cells[2], { x: 0, y: 72, w: 64, h: 64 });
  assert.equal(at.width, 104, "最宽的一行是 64+8+32");
  assert.equal(at.height, 72 * 2 + 64);
  assert.equal(at.cssWidth, 52);
  assert.equal(at.cssHeight, 104);
});

test("pack：columns 0 时按 sqrt(n) 自动取列", () => {
  const sizes = Array.from({ length: 9 }, () => ({ w: 10, h: 10 }));
  const at = pack(sizes, { columns: 0, gap: 0, pot: false });
  assert.equal(at.cols, 3);
  assert.equal(at.rows, 3);
  assert.equal(at.width, 30);
  assert.equal(at.height, 30);
  assert.equal(at.fill, 1);
});

test("pack：pot 补齐画布，填充率跟着降", () => {
  const sizes = Array.from({ length: 3 }, () => ({ w: 40, h: 40 }));
  const plain = pack(sizes, { columns: 3, gap: 0, pot: false });
  const pot = pack(sizes, { columns: 3, gap: 0, pot: true });
  assert.equal(plain.width, 120);
  assert.equal(plain.fill, 1);
  assert.equal(pot.width, 128);
  assert.equal(pot.height, 64, "高度也要补到 2 的幂");
  assert.ok(pot.fill < plain.fill);
  // 3 张 40×40 装进 128×64：4800 / 8192
  assert.ok(Math.abs(pot.fill - 4800 / 8192) < 1e-6, String(pot.fill));
});

test("pack：空列表不出 NaN", () => {
  const at = pack([], {});
  assert.deepEqual(at, { width: 0, height: 0, cells: [], rows: 0, cols: 0, fill: 0, cssWidth: 0, cssHeight: 0 });
});

test("pack：单张图时画布就是它自己（补 pow2 之后）", () => {
  const at = pack([{ w: 100, h: 60 }], { columns: 1, gap: 0, pot: false, dpr: 1 });
  assert.equal(at.width, 100);
  assert.equal(at.height, 60);
  assert.equal(at.fill, 1);
});

test("cssText：一条规则一个类，坐标取负、尺寸按 dpr 折", () => {
  const entries = [{ key: "logo", name: "logo.png" }];
  const at = pack([{ w: 128, h: 64 }], { columns: 1, gap: 0, pot: false, dpr: 2 });
  const css = cssText(entries, at, { dpr: 2, prefix: "spr", imageName: "sprite.png" });
  assert.ok(css.includes(".spr-logo{"), css);
  assert.ok(css.includes("width:64px;height:32px;"), css);
  assert.ok(css.includes('background:url("sprite.png") -0px -0px / 64px 32px no-repeat'), css);
  assert.ok(css.endsWith("\n"));
});

test("cssText：第二张的坐标是负偏移", () => {
  const entries = [{ key: "a" }, { key: "b" }];
  const at = pack([{ w: 32, h: 32 }, { w: 32, h: 32 }], { columns: 2, gap: 16, pot: false, dpr: 2 });
  const css = cssText(entries, at, { dpr: 2 });
  const line = css.split("\n").find((l) => l.startsWith(".spr-b{"));
  assert.ok(line.includes("-24px -0px"), line);
  assert.ok(line.includes("/ 40px 16px"), line);
});

test("cssText：dpr 1 时坐标与画布都是原值", () => {
  const entries = [{ key: "a" }, { key: "b" }];
  const at = pack([{ w: 20, h: 20 }, { w: 20, h: 20 }], { columns: 2, gap: 4, pot: false, dpr: 1 });
  const css = cssText(entries, at, { dpr: 1, prefix: "ic" });
  assert.ok(css.includes(".ic-b{"));
  assert.ok(css.includes("-24px -0px"), css);
  assert.ok(css.includes("/ 44px 20px"), css);
});

test("cssText：小数坐标保留两位，不写 0.3333333", () => {
  const entries = [{ key: "a" }, { key: "b" }];
  const at = pack([{ w: 15, h: 15 }, { w: 15, h: 15 }], { columns: 2, gap: 1, pot: false, dpr: 2 });
  const css = cssText(entries, at, { dpr: 2 });
  assert.ok(css.includes("-8px -0px"), css);
  assert.ok(!/\d\.\d{3}/.test(css));
});

test("manifest：两套坐标都在，字段齐", () => {
  const entries = [{ key: "a", name: "a.png" }];
  const at = pack([{ w: 64, h: 32 }], { columns: 1, gap: 0, pot: false, dpr: 2 });
  const m = manifest(entries, at, { dpr: 2 });
  assert.equal(m.length, 1);
  assert.deepEqual(m[0], { key: "a", name: "a.png", x: 0, y: 0, w: 64, h: 32, cssX: 0, cssY: 0, cssW: 32, cssH: 16 });
});

test("端到端：三张图 → 尺寸/坐标/CSS 自洽", () => {
  const imgs = [
    { width: 300, height: 150 },
    { width: 150, height: 150 },
    { width: 150, height: 300 },
  ];
  const o = normalize({ maxHeight: 100, gap: 4, columns: 3, dpr: 2, pot: false });
  const sizes = fitSizes(imgs, o);
  const at = pack(sizes, o);
  const keys = uniqueKeys(["a.png", "b.png", "c.png"]);
  const css = cssText(keys.map((k, i) => ({ key: k, name: `x${i}.png` })), at, o);

  assert.equal(sizes[0].cssW, 200);
  assert.equal(sizes[2].cssH, 100);
  assert.equal(at.cells.length, 3);
  assert.ok(at.width >= 200 * 2 + 150 * 2);
  assert.equal(css.trim().split("\n").length, 4, "第一行注释 + 三条规则");
  const last = css.split("\n")[3];
  assert.ok(last.includes(`-${(at.cells[2].x / 2)}px`), last);
});
