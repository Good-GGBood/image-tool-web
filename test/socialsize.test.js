import { test } from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  FITS,
  GROUPS,
  PLATFORMS,
  groupList,
  normalize,
  platformOf,
  pickedOf,
  planOf,
  safeArea,
  summaryOf,
  fileNameOf,
} from "../src/core/socialsize.js";

test("平台表每一项都合法，key 不重复", () => {
  const seen = new Set();
  for (const p of PLATFORMS) {
    assert.match(p.key, /^[a-z][a-zA-Z0-9]*$/);
    assert.ok(p.label.length > 0);
    assert.ok(GROUPS.includes(p.group), `${p.key} 的 group ${p.group} 不在分组表里`);
    assert.ok(p.width >= 200 && p.width <= 4000, `${p.key} 宽 ${p.width}`);
    assert.ok(p.height >= 200 && p.height <= 4000, `${p.key} 高 ${p.height}`);
    assert.ok(!seen.has(p.key), `${p.key} 重复`);
    seen.add(p.key);
  }
});

test("分组表把每个分组都列出来，且每个分组都有平台", () => {
  const groups = groupList();
  assert.equal(groups.length, GROUPS.length);
  for (const g of groups) {
    assert.ok(g.items.length > 0, `${g.name} 是空的`);
    for (const p of g.items) assert.equal(p.group, g.name);
  }
});

test("取消所有尺寸不会自动选回封面", () => {
  assert.deepEqual(pickedOf({ keys: [] }), []);
  assert.deepEqual(summaryOf({ keys: [] }), { count: 0, totalPixels: 0, largest: null });
});

test("左右取景独立于纵向，留白时保留整张图", () => {
  const spec = platformOf("avatar");
  for (const [anchorX, sx] of [[-5, 0], [25, 250], [50, 500], [100, 1000], [201, 1000]]) {
    const plan = planOf(2000, 1000, spec, { anchorX });
    assert.equal(plan.sx, sx);
    assert.equal(plan.sy, 0);
    assert.equal(plan.sw, 1000);
    assert.equal(planOf(2000, 1000, spec, { anchorX, fit: "contain" }).sx, 0);
  }
  assert.equal(normalize({ anchorX: 123 }).anchorX, 100);
  assert.equal(normalize({ transparent: true }).transparent, true);
});

test("默认选项是合法的、且能查到每一个平台", () => {
  const o = normalize();
  assert.ok(o.keys.length > 0);
  for (const k of o.keys) assert.ok(platformOf(k), k);
  assert.equal(o.fit, "cover");
  assert.equal(o.anchor, 50);
});

test("未知平台被丢掉，顺序按表来不按输入顺序", () => {
  const o = normalize({ keys: ["yt", "nope", "wechatCover", 42] });
  assert.deepEqual(o.keys, ["wechatCover", "yt"]);
});

test("全给未知平台时退回默认的第一个", () => {
  const o = normalize({ keys: ["nope", "nada"] });
  assert.deepEqual(o.keys, [DEFAULT.keys[0]]);
});

test("keys 不是数组时用默认列表", () => {
  assert.deepEqual(normalize({ keys: "yt" }).keys, normalize().keys);
  assert.deepEqual(normalize({ keys: null }).keys, normalize().keys);
});

test("取景、底色、模式都被夹回或退回默认", () => {
  assert.equal(normalize({ anchor: 999 }).anchor, 100);
  assert.equal(normalize({ anchor: -20 }).anchor, 0);
  assert.equal(normalize({ anchor: "" }).anchor, DEFAULT.anchor);
  assert.equal(normalize({ anchor: "abc" }).anchor, DEFAULT.anchor);
  assert.equal(normalize({ fit: "stretch" }).fit, DEFAULT.fit);
  assert.equal(normalize({ bg: "red" }).bg, DEFAULT.bg);
  assert.equal(normalize({ bg: "#12345" }).bg, DEFAULT.bg);
  assert.equal(normalize({ bg: "#1A2B3C" }).bg, "#1A2B3C");
  assert.equal(normalize({ guides: 0 }).guides, true);
  assert.equal(normalize({ guides: false }).guides, false);
});

test("null / 空对象 / undefined 都能用", () => {
  for (const v of [null, undefined, {}, 0]) {
    const o = normalize(v);
    assert.ok(o.keys.length > 0);
  }
});

test("pickedOf 按平台表的顺序返回对象", () => {
  const picked = pickedOf({ keys: ["yt", "avatar"] });
  assert.deepEqual(picked.map((p) => p.key), ["avatar", "yt"]);
});

test("cover：横图放进竖版，裁的是左右，高用满", () => {
  const spec = platformOf("xhs");
  const plan = planOf(2000, 1000, spec, { fit: "cover" });
  assert.equal(plan.width, spec.width);
  assert.equal(plan.height, spec.height);
  assert.equal(plan.dw, spec.width);
  assert.equal(plan.dh, spec.height);
  // 放满要按 1.44 倍放大，源图裁出来的那块是 750×1000（比例 0.75，正好是目标的比例）
  assert.equal(plan.sw, 750, "裁出来应该是 3:4 的一块");
  assert.equal(plan.sh, 1000);
  assert.equal(plan.sy, 0);
  assert.equal(plan.sx, 625, "左右各裁 625");
});

test("cover：竖图放进横版，裁的是上下，取景滑杆真的在动", () => {
  const spec = platformOf("yt");
  const top = planOf(1000, 2000, spec, { fit: "cover", anchor: 0 });
  const mid = planOf(1000, 2000, spec, { fit: "cover", anchor: 50 });
  const bot = planOf(1000, 2000, spec, { fit: "cover", anchor: 100 });
  assert.equal(top.sw, 1000);
  assert.equal(top.sh, 563, "1280×720 放满，源图取 1000×563");
  assert.equal(top.sy, 0);
  assert.equal(mid.sy, Math.round((2000 - 563) / 2));
  assert.equal(bot.sy, 2000 - 563);
  assert.ok(top.sy < mid.sy && mid.sy < bot.sy);
});

test("cover 的取景结果永远不会越出源图", () => {
  for (const spec of PLATFORMS) {
    for (const anchor of [0, 25, 50, 75, 100]) {
      const plan = planOf(700, 1300, spec, { fit: "cover", anchor });
      assert.ok(plan.sx >= 0 && plan.sy >= 0, `${spec.key}@${anchor} 取在负坐标`);
      assert.ok(plan.sx + plan.sw <= 700, `${spec.key}@${anchor} 右边越界`);
      assert.ok(plan.sy + plan.sh <= 1300, `${spec.key}@${anchor} 下边越界`);
      assert.ok(plan.sw >= 1 && plan.sh >= 1);
    }
  }
});

test("contain：整张放得下，居中，比例不变", () => {
  const spec = platformOf("yt");
  const plan = planOf(1000, 1000, spec, { fit: "contain" });
  assert.equal(plan.sx, 0);
  assert.equal(plan.sy, 0);
  assert.equal(plan.sw, 1000);
  assert.equal(plan.sh, 1000);
  assert.equal(plan.dh, 720, "高对齐，放满是 720");
  assert.equal(plan.dw, 720);
  assert.equal(plan.dy, 0);
  assert.equal(plan.dx, Math.round((1280 - 720) / 2));
});

test("contain 的落点永远在目标画布内", () => {
  for (const spec of PLATFORMS) {
    const plan = planOf(3000, 900, spec, { fit: "contain" });
    assert.ok(plan.dx >= 0 && plan.dy >= 0, spec.key);
    assert.ok(plan.dx + plan.dw <= spec.width, spec.key);
    assert.ok(plan.dy + plan.dh <= spec.height, spec.key);
  }
});

test("cover 裁出来的那块是目标的形状，contain 放进去的那块是源的形状", () => {
  for (const spec of PLATFORMS) {
    const c = planOf(1200, 800, spec, { fit: "cover" });
    // cover 裁的是源图的一块，这块必须与目标同形，否则画上去会被拉变形
    assert.ok(Math.abs(c.sw / c.sh - spec.width / spec.height) < 0.01, `${spec.key} cover 取块形状不对`);
    const i = planOf(1200, 800, spec, { fit: "contain" });
    // contain 不裁，落点必须保持源图比例
    assert.ok(Math.abs(i.dw / i.dh - 1200 / 800) < 0.01, `${spec.key} contain 比例变了`);
  }
});

test("坏尺寸不崩：0 宽、负宽、非数字都当 1", () => {
  for (const bad of [0, -5, null, undefined, "abc", NaN]) {
    const plan = planOf(bad, bad, platformOf("square"), { fit: "cover" });
    assert.equal(plan.width, 1080);
    assert.ok(plan.sw >= 1 && plan.sh >= 1);
  }
  const spec = { width: 0, height: "x" };
  const plan = planOf(100, 100, spec, { fit: "cover" });
  assert.equal(plan.width, 1);
  assert.equal(plan.height, 1);
});

test("安全区：横图四边各让 6%，竖图底部让 16%", () => {
  const wide = safeArea(platformOf("yt"));
  assert.equal(wide.x, 0.06);
  assert.equal(wide.y, 0.06);
  assert.ok(Math.abs(wide.h - 0.88) < 1e-9);

  const tall = safeArea(platformOf("douyin"));
  assert.equal(tall.y, 0.06);
  assert.ok(Math.abs(tall.h - (1 - 0.06 - 0.16)) < 1e-9);
  assert.ok(tall.h < wide.h, "竖图的安全区应该更矮");
});

test("安全区永远落在画面里", () => {
  for (const spec of PLATFORMS) {
    const s = safeArea(spec);
    assert.ok(s.x >= 0 && s.y >= 0, spec.key);
    assert.ok(s.x + s.w <= 1 + 1e-9, spec.key);
    assert.ok(s.y + s.h <= 1 + 1e-9, spec.key);
  }
});

test("summaryOf 数出张数、总像素、最大一张", () => {
  const s = summaryOf({ keys: ["avatar", "yt"] });
  assert.equal(s.count, 2);
  assert.equal(s.totalPixels, 400 * 400 + 1280 * 720);
  assert.equal(s.largest.key, "yt");
});

test("summaryOf 只有一个平台时它自己就是最大的", () => {
  const s = summaryOf({ keys: ["square"] });
  assert.equal(s.count, 1);
  assert.equal(s.largest.key, "square");
});

test("文件名带平台键与宽高", () => {
  assert.equal(fileNameOf("海边", platformOf("xhs"), "jpg"), "海边-xhs-1080x1440.jpg");
  assert.equal(fileNameOf("", platformOf("yt"), "png"), "image-yt-1280x720.png");
  assert.equal(fileNameOf("  ", platformOf("yt"), "webp"), "image-yt-1280x720.webp");
});

test("两种模式的名字与选项表一一对应", () => {
  assert.equal(FITS.length, 2);
  assert.deepEqual(FITS.map(([k]) => k), ["cover", "contain"]);
});

test("同一份输入跑两次结果完全一样", () => {
  const a = normalize({ keys: ["yt", "xhs", "avatar"], anchor: 33 });
  const b = normalize({ keys: ["yt", "xhs", "avatar"], anchor: 33 });
  assert.deepEqual(a, b);
  assert.deepEqual(planOf(1234, 987, platformOf("bili"), a), planOf(1234, 987, platformOf("bili"), b));
});
