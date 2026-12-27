import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT,
  KEYS,
  parseColor,
  colorOf,
  keyVector,
  normalize,
  isIdentity,
  gatesOf,
  project,
  coverageAt,
  spillWeight,
  spillChannel,
  despillAt,
  chromakey,
} from "../src/core/chromakey.js";

/** 造一张纯色块：像素按 rows 的字符填，G = 纯绿幕布，S = 肤色，K = 黑，B = 蓝。 */
function makeField(rows) {
  const map = {
    G: [0, 177, 64],
    S: [210, 160, 140],
    K: [8, 8, 8],
    B: [0, 71, 187],
    W: [255, 255, 255],
  };
  const h = rows.length;
  const w = rows[0].length;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const p = (y * w + x) * 4;
      const rgb = map[rows[y][x]] ?? [128, 128, 128];
      data[p] = rgb[0];
      data[p + 1] = rgb[1];
      data[p + 2] = rgb[2];
      data[p + 3] = 255;
    }
  }
  return { data, width: w, height: h };
}

test("默认不生效：强度是 0 时 isIdentity 为真", () => {
  assert.equal(isIdentity(null), true);
  assert.equal(isIdentity({}), true);
  assert.equal(DEFAULT.strength, 0);
  assert.equal(isIdentity(DEFAULT), true);
  assert.equal(isIdentity({ ...DEFAULT, strength: 100 }), false);
});

test("normalize 夹值、坏幕布回退、空串当没给", () => {
  const o = normalize({ key: "purple", tolerance: 500, softness: -20, despill: 300, shrink: 999, strength: "" });
  assert.equal(o.key, "green", "不认识的幕布名退回绿幕");
  assert.equal(o.tolerance, 100);
  assert.equal(o.softness, 0);
  assert.equal(o.despill, 100);
  assert.equal(o.shrink, 100);
  assert.equal(o.strength, DEFAULT.strength, "空串当作没给，回落到默认强度");
  assert.equal(normalize(null).key, "green");
});

test("parseColor 认三种写法，坏输入给 null", () => {
  assert.deepEqual(parseColor("#00b140"), [0, 177, 64]);
  assert.deepEqual(parseColor("#0b4"), [0, 187, 68]);
  assert.deepEqual(parseColor("rgb(1,2,3)"), [1, 2, 3]);
  assert.equal(parseColor("nope"), null);
  assert.equal(parseColor(null), null);
  assert.equal(parseColor("#12"), null);
});

test("colorOf：没填自定义就用预设，填了就用自定义", () => {
  assert.deepEqual(colorOf({}), [0, 177, 64]);
  assert.deepEqual(colorOf({ key: "blue" }), [0, 71, 187]);
  assert.deepEqual(colorOf({ color: "#123456" }), [18, 52, 86]);
  assert.deepEqual(colorOf({ color: "乱写" }), [0, 177, 64], "认不出就退回预设");
});

test("keyVector：绿幕与蓝幕方向相反，长度都在八十以上", () => {
  const g = keyVector({ key: "green" });
  const b = keyVector({ key: "blue" });
  assert.ok(g.len > 80);
  assert.ok(b.len > 80);
  assert.ok(g.cb < 0 && g.cr < 0);
  assert.ok(b.cb > 0 && b.cr < 0, "蓝幕的 cb 是正的、cr 是负的，跟绿幕完全不同向");
});

test("gatesOf：容差越大门限越低，柔化越大过渡带越宽", () => {
  const narrow = gatesOf({ ...DEFAULT, tolerance: 0 });
  const wide = gatesOf({ ...DEFAULT, tolerance: 100 });
  assert.ok(narrow.reach > wide.reach, "容差 0 时要求投影走得更远");
  const sharp = gatesOf({ ...DEFAULT, softness: 0 });
  const softest = gatesOf({ ...DEFAULT, softness: 100 });
  assert.ok(softest.band > sharp.band);
  assert.ok(softest.width > sharp.width);
});

test("project：中灰投影为零，纯幕布色投影接近色度长度", () => {
  const kv = keyVector({ key: "green" });
  assert.ok(Math.abs(project(128, 128, 128, kv).proj) < 1);
  const pure = project(0, 177, 64, kv);
  assert.ok(pure.proj > 80, `纯绿投影应接近 83，实得 ${pure.proj}`);
  assert.ok(pure.perp < 1);
});

test("覆盖率：纯幕布 1，中灰、白、肤色、红蓝青全 0", () => {
  const at = (rgb) => coverageAt(rgb[0], rgb[1], rgb[2], { ...DEFAULT, strength: 100 });
  assert.equal(at([0, 177, 64]), 1);
  assert.equal(at([0, 110, 40]), 1, "暗部那块布也得抠掉，靠亮度补偿");
  for (const rgb of [[128, 128, 128], [255, 255, 255], [10, 10, 10], [210, 160, 140], [200, 40, 40], [0, 200, 200], [40, 60, 180]]) {
    assert.equal(at(rgb), 0, `不该抠 ${rgb.join(",")}`);
  }
});

test("容差拉低时偏绿的像素抠不掉，拉高才连浅绿一起抠", () => {
  const pale = [60, 170, 90];
  const at = (tolerance) => coverageAt(pale[0], pale[1], pale[2], { ...DEFAULT, strength: 100, tolerance });
  assert.equal(at(0), 0);
  assert.equal(at(20), 0);
  assert.ok(at(42) > 0 && at(42) < 1, `默认容差下浅绿只该部分抠掉，实得 ${at(42)}`);
  assert.equal(at(70), 1);
  assert.equal(at(100), 1);
  const bright = [90, 220, 120];
  assert.ok(coverageAt(bright[0], bright[1], bright[2], { ...DEFAULT, strength: 100, tolerance: 20 }) < 1);
  assert.equal(coverageAt(bright[0], bright[1], bright[2], { ...DEFAULT, strength: 100, tolerance: 42 }), 1);
});

test("柔化越大，边缘那圈像素的覆盖率越低", () => {
  const pale = coverageAt(60, 170, 90, { ...DEFAULT, strength: 100 });
  const soft = coverageAt(60, 170, 90, { ...DEFAULT, strength: 100, softness: 100 });
  assert.ok(soft < pale, `柔化拉满应让半透明区更宽，实得 ${soft} vs ${pale}`);
  assert.equal(coverageAt(0, 177, 64, { ...DEFAULT, strength: 100, softness: 100 }), 1, "正对幕布色的还得抠干净");
});

test("spillChannel 跟着幕布色走", () => {
  assert.equal(spillChannel({ key: "green" }), 1);
  assert.equal(spillChannel({ key: "blue" }), 2);
  assert.equal(spillChannel({ color: "#ff0000" }), 0, "自定义红色幕布压红通道");
});

test("despillAt：只压幕布那个通道，中性色与别的幕布返回 null", () => {
  const green = despillAt(30, 180, 70, { ...DEFAULT, strength: 100 });
  assert.equal(green.ch, 1);
  assert.ok(green.value < 180, "绿通道该被压下来");
  assert.ok(green.k > 0 && green.k <= 1);
  assert.equal(despillAt(128, 128, 128, { ...DEFAULT, strength: 100 }), null);
  assert.equal(despillAt(30, 60, 175, { ...DEFAULT, strength: 100 }), null, "绿幕下这点蓝不算溢色");
  const blue = despillAt(30, 60, 175, { ...DEFAULT, strength: 100, key: "blue" });
  assert.equal(blue.ch, 2, "蓝幕要压的是蓝通道");
  assert.ok(blue.value < 175);
});

test("spillWeight 随投影靠近幕布而增大", () => {
  const reach = gatesOf(DEFAULT).reach;
  assert.equal(spillWeight(0, reach), 0);
  const near = spillWeight(reach * 0.9, reach);
  const mid = spillWeight(reach * 0.5, reach);
  assert.ok(mid > 0);
  assert.ok(near > mid, "越靠近幕布色越该压");
});

test("整片绿幕被抠干净，肤色原样留着", () => {
  const { data, width, height } = makeField(["GGGGSS", "GGGGSS", "GGGGSS", "GGGGSS"]);
  const res = chromakey(data, width, height, { ...DEFAULT, strength: 100 });
  assert.equal(res.touched, true);
  assert.equal(res.cleared, 16, "每行 4 个绿幕像素，4 行共 16");
  assert.equal(data[3], 0, "绿幕像素的 alpha 清零");
  const skinAt = (0 * width + 5) * 4;
  assert.equal(data[skinAt + 3], 255, "肤色不动");
});

test("强度一半时整片都变成半透明，不写死不透明也不写死透明", () => {
  const { data, width, height } = makeField(["GGGG", "GGGG"]);
  const res = chromakey(data, width, height, { ...DEFAULT, strength: 50 });
  assert.equal(res.soft, 8);
  assert.equal(res.cleared, 0);
  for (let i = 3; i < data.length; i += 4) assert.equal(data[i], 128);
});

test("蓝幕不误伤绿幕像素", () => {
  const { data, width, height } = makeField(["GGBB", "GGBB"]);
  const res = chromakey(data, width, height, { ...DEFAULT, strength: 100, key: "blue" });
  assert.equal(res.cleared, 4, "只有两个蓝块共 4 个像素");
  assert.equal(data[3], 255, "绿幕在蓝幕模式下不动");
  assert.equal(data[(0 * width + 2) * 4 + 3], 0);
});

test("透明像素跳过，不会被算进 cleared", () => {
  const { data, width, height } = makeField(["GG", "GG"]);
  data[3] = 0;
  const res = chromakey(data, width, height, { ...DEFAULT, strength: 100 });
  assert.equal(res.cleared, 3);
  assert.equal(data[3], 0);
});

test("溢色抑制把偏绿的边缘往中性拉，纯灰不加绿", () => {
  const { data, width, height } = makeField(["G", "G"]);
  const before = data[1];
  chromakey(data, width, height, { ...DEFAULT, strength: 100, despill: 100 });
  assert.ok(data[1] <= before, "绿通道不该被抬高");
});

test("同参数两次结果逐字节相同", () => {
  const a = makeField(["GGSK", "GGSK"]).data;
  const b = makeField(["GGSK", "GGSK"]).data;
  chromakey(a, 4, 2, { ...DEFAULT, strength: 100 });
  chromakey(b, 4, 2, { ...DEFAULT, strength: 100 });
  assert.deepEqual(a, b);
});

test("坏数据与空缓冲不崩", () => {
  assert.deepEqual(chromakey(new Uint8ClampedArray(4), 0, 0, { ...DEFAULT, strength: 100 }), { touched: false, cleared: 0, soft: 0 });
  assert.deepEqual(chromakey(new Uint8ClampedArray(4), 1, 1, { ...DEFAULT, strength: 0 }), { touched: false, cleared: 0, soft: 0 });
  const tiny = new Uint8ClampedArray([0, 177, 64, 255]);
  assert.equal(chromakey(tiny, 1, 1, { ...DEFAULT, strength: 100 }).cleared, 1);
});

test("KEYS 里每一条都能用，且颜色能解析回数组", () => {
  assert.equal(KEYS.length, 2);
  for (const [key, label, hex] of KEYS) {
    assert.ok(label.length > 0);
    assert.deepEqual(colorOf({ key }), parseColor(hex));
    assert.ok(keyVector({ key }).len > 80);
  }
});
