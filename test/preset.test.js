import test from "node:test";
import assert from "node:assert/strict";
import {
  BUILTIN,
  KEYS,
  MAX_NAME,
  MAX_PRESETS,
  VERSION,
  applyEffects,
  captureFrom,
  isBlank,
  makePreset,
  mergePresets,
  parse,
  presetTransfer,
  readPresets,
  sanitizeEffects,
  serialize,
  uniqueName,
} from "../src/core/preset.js";
import { PRESETS as CHANNEL, mixChannels, IDENTITY } from "../src/core/channel.js";
import { PRESETS as MONO, toMono } from "../src/core/mono.js";
import { DEFAULT as ADJUST_DEFAULT } from "../src/core/adjust.js";
import { DEFAULT as HUE_DEFAULT } from "../src/core/hue.js";
import { DEFAULT as CURVES_DEFAULT } from "../src/core/curves.js";

test("全默认被认成空预设", () => {
  assert.equal(isBlank(captureFrom({})), true);
  assert.equal(isBlank(sanitizeEffects({})), true);
});

test("任何一个旋钮动过就不是空预设", () => {
  assert.equal(isBlank({ adjust: { ...ADJUST_DEFAULT, brightness: 1.1 } }), false);
  assert.equal(isBlank({ hue: { ...HUE_DEFAULT, rotate: 12 } }), false);
  assert.equal(isBlank({ sharpen: { amount: 20, radius: 1, threshold: 0 } }), false);
  assert.equal(isBlank({ grain: { amount: 5 } }), false);
  assert.equal(
    isBlank({ curves: { points: [{ x: 0, y: 10 }, { x: 255, y: 250 }] } }),
    false,
    "两端一起挪也算动过",
  );
});

test("坏数据被夹回合法范围，不是整条丢弃", () => {
  const e = sanitizeEffects({
    adjust: { brightness: 99, contrast: -5, saturation: "x", warmth: 8, vignette: -1 },
    sharpen: { amount: 1e9, radius: 0, threshold: -3 },
    grain: { amount: 500, size: 0, seed: 1e9 },
    clahe: { strength: 9, tiles: 7, clip: 0 },
    radial: { mode: "乱写", amount: 999, cx: -2, cy: 5 },
  });
  assert.equal(e.adjust.brightness, 4);
  assert.equal(e.adjust.contrast, 0.05);
  assert.equal(e.adjust.saturation, ADJUST_DEFAULT.saturation, "非数字回默认");
  assert.equal(e.adjust.warmth, 1);
  assert.equal(e.adjust.vignette, 0);
  assert.equal(e.sharpen.amount, 200);
  assert.equal(e.sharpen.radius, 1);
  assert.equal(e.sharpen.threshold, 0);
  assert.equal(e.grain.amount, 100);
  assert.equal(e.grain.size, 1);
  assert.ok(e.grain.seed <= 99999);
  assert.equal(e.clahe.strength, 1);
  assert.equal(e.clahe.tiles, 8, "不在选项表里的倍数要回默认");
  assert.equal(e.clahe.clip, 1);
  assert.equal(e.radial.mode, "zoom");
  assert.equal(e.radial.amount, 100);
  assert.equal(e.radial.cx, 0);
  assert.equal(e.radial.cy, 1);
});

test("缺字段时补齐成默认，不是 undefined", () => {
  const e = sanitizeEffects(null);
  for (const key of KEYS) assert.ok(e[key] && typeof e[key] === "object", `${key} 必须存在`);
  assert.deepEqual(e.curves.points, CURVES_DEFAULT.points);
  assert.equal(e.toning.balance, 0.5);
});

test("曲线点被排序并限量", () => {
  const many = [];
  for (let i = 0; i < 40; i += 1) many.push({ x: 255 - i * 3, y: i * 5 });
  const e = sanitizeEffects({ curves: { points: many } });
  assert.ok(e.curves.points.length <= 12, `最多 12 个点，实际 ${e.curves.points.length}`);
  for (let i = 1; i < e.curves.points.length; i += 1) {
    assert.ok(e.curves.points[i].x > e.curves.points[i - 1].x, "x 必须递增");
  }
});

test("渐变映射的色标少于两个就当没设", () => {
  assert.equal(sanitizeEffects({ gradient: { stops: [[0, [0, 0, 0]]] } }).gradient.stops, null);
  assert.equal(sanitizeEffects({ gradient: { stops: "x" } }).gradient.stops, null);
  const ok = sanitizeEffects({ gradient: { stops: [[200, [1, 2, 3]], [0, [9, 9, 9]]] } });
  assert.deepEqual(ok.gradient.stops.map((s) => s[0]), [0, 200], "色标要按位置排序");
});

test("通道矩阵兼容旧版系数，统一写成面板和渲染都使用的二维百分数", () => {
  assert.equal(sanitizeEffects({ channel: { matrix: [1, 2, 3] } }).channel.matrix, null);
  assert.equal(sanitizeEffects({ channel: { matrix: "x" } }).channel.matrix, null);
  const m = sanitizeEffects({ channel: { matrix: [1, 0, 0, 0, 1, 0, 0, 0, 1] } }).channel.matrix;
  assert.deepEqual(m, IDENTITY);
  assert.equal(isBlank({ channel: { matrix: m } }), true);
  assert.equal(isBlank({ hue: { band: { range: 30, shift: 0 } } }), true);
  assert.equal(isBlank({ curves: { points: [{ x: 15, y: 0 }, { x: 220, y: 255 }] } }), false);
});

test("所有通道和黑白滤镜经过捕获、文件和套用后逐像素一致", () => {
  for (const [key, presets, render] of [["channel", CHANNEL, mixChannels], ["mono", MONO, toMono]]) {
    for (const p of presets) {
      const source = { [key]: { ...p, preset: p.key, amount: 0.78 } };
      const effects = captureFrom(source);
      assert.equal(isBlank(effects), p.key === "none", p.key);
      const stored = parse(serialize([makePreset("色调", effects)]))[0];
      const restored = {};
      applyEffects(restored, stored.effects);
      const before = new Uint8ClampedArray([230, 15, 40, 255, 20, 190, 150, 128, 30, 90, 210, 255]);
      const after = before.slice();
      render(before, 3, 1, source[key]);
      render(after, 3, 1, restored[key]);
      assert.deepEqual(after, before, p.key);
    }
  }
});

test("旧版丢失的矩阵和截断的黑白权重只有内置名称明确时才自动还原", () => {
  const flat = Object.fromEntries(Object.keys(MONO[1].channels).map((k) => [k, 3]));
  const result = sanitizeEffects({ channel: { preset: "swapRB", matrix: null }, mono: { preset: "red", channels: flat } });
  assert.deepEqual(result.channel.matrix, CHANNEL.find((p) => p.key === "swapRB").matrix);
  assert.deepEqual(result.mono.channels, MONO.find((p) => p.key === "red").channels);
  assert.deepEqual(sanitizeEffects({ mono: { channels: flat } }).mono.channels, flat);
  assert.equal(sanitizeEffects({ channel: { preset: "custom", matrix: null } }).channel.matrix, null);
});

test("自定义调色往返保留负权重、小数和零值，并隔离异常色标及无关数据", () => {
  const matrix = [[110, -10, 0], [2.5, 100, -2.5], [0, 0, 100]];
  const { channel, mono, gradient } = sanitizeEffects({
    channel: { matrix, preset: { wrong: 1 } },
    mono: { channels: { red: 0, blue: 125, text: "不应保留" } },
    gradient: { stops: [null, 5, [0, [20, 50, 0]], [255, [255, 255, 255]]] },
  });
  assert.deepEqual(channel.matrix, matrix);
  assert.notEqual(channel.matrix[1], matrix[1]);
  assert.equal(channel.preset, null);
  assert.deepEqual(mono.channels, { red: 0, yellow: 100, green: 100, cyan: 100, blue: 125, magenta: 100 });
  assert.equal(gradient.stops.length, 2);
});

test("色相区间用 range，别名对不上会悄悄失效", () => {
  const e = sanitizeEffects({ hue: { rotate: 30, band: { center: 120, range: 40, shift: 20, feather: 12 } } });
  assert.equal(e.hue.band.range, 40);
  assert.equal(e.hue.band.shift, 20);
  assert.equal(e.hue.band.center, 120);
  // 传旧名字 width 的不会凭空变成 range
  const wrong = sanitizeEffects({ hue: { band: { center: 60, width: 50, shift: 10 } } });
  assert.equal(wrong.hue.band.range, 30, "认不出就用默认宽度");
});

test("预设名去空白、截断、重名加序号", () => {
  assert.equal(uniqueName("  暖调  "), "暖调");
  assert.equal(uniqueName(""), "未命名");
  assert.equal(uniqueName("x".repeat(80)).length, MAX_NAME);
  assert.equal(uniqueName("暖调", ["暖调"]), "暖调·2");
  assert.equal(uniqueName("暖调", ["暖调", "暖调·2"]), "暖调·3");
});

test("序列化再解析，内容不丢", () => {
  const p = makePreset("测试", { adjust: { brightness: 1.2, contrast: 1.1, saturation: 1, warmth: 0.1, vignette: 0.2 } });
  const back = parse(serialize([p]));
  assert.equal(back.length, 1);
  assert.equal(back[0].name, "测试");
  assert.equal(back[0].effects.adjust.brightness, 1.2);
  assert.equal(back[0].effects.adjust.vignette, 0.2);
  assert.equal(back[0].id, p.id, "id 要稳定，列表重建后仍是同一条");
});

test("JSON 坏掉回落到传入的兜底，不抛异常", () => {
  assert.deepEqual(parse("{不是 json", []), []);
  assert.deepEqual(parse("", []), []);
  assert.deepEqual(parse(null, []), []);
  assert.deepEqual(parse(JSON.stringify({ v: 1 }), []), []);
  const keep = [{ id: "a", name: "留着", effects: sanitizeEffects({}) }];
  assert.equal(parse("坏", keep).length, 1);
});

test("一条坏预设只丢它自己，其余照读", () => {
  const text = JSON.stringify({
    v: VERSION,
    presets: [
      { id: "ok", name: "好的", effects: { adjust: { brightness: 1.3 } } },
      { id: "bad" }, // 没有 effects
      null,
      "字符串",
      { id: "ok2", name: "也好", effects: { sharpen: { amount: 40 } } },
    ],
  });
  const list = parse(text, []);
  assert.equal(list.length, 2);
  assert.deepEqual(list.map((p) => p.id), ["ok", "ok2"]);
});

test("存储上限之内的才留下", () => {
  const many = [];
  for (let i = 0; i < MAX_PRESETS + 10; i += 1) many.push(makePreset(`第${i}条`, {}));
  const back = parse(serialize(many), []);
  assert.equal(back.length, MAX_PRESETS);
});

test("无版本老文件仍可读，新版本拒绝降级写入，异常项不波及其他预设", () => {
  const p = { name: "暖", effects: { adjust: { warmth: 0.1 } } };
  for (const data of [[p], { presets: [p] }]) assert.equal(readPresets(JSON.stringify(data)).presets.length, 1);
  const newer = JSON.stringify({ v: VERSION + 1, presets: [p] });
  assert.throws(() => mergePresets([], newer), /版本/);
  assert.deepEqual(parse(newer, [p]), [p]);
  assert.throws(() => readPresets("null"), /列表/);
  const result = mergePresets([], JSON.stringify([
    { effects: [] }, { effects: "字符串" }, { effects: { crop: { x: 1 } } }, { effects: { adjust: {} } },
    { name: { toString: 1 }, effects: { adjust: { brightness: { toString: 1 } } } },
    { ...p, effects: { ...p.effects, watermark: { text: "忽略" }, gradient: { stops: [null, 3] } } },
  ]));
  assert.equal(result.invalid, 5);
  assert.equal(result.added, 1);
  assert.equal(result.next[0].name, "暖");
  assert.equal(Object.hasOwn(result.next[0].effects, "watermark"), false);
});

test("重名自动编号，重导改名后的条目也能去重，不改原列表", () => {
  const base = "夜".repeat(MAX_NAME - 3) + "🌒";
  const make = (v) => makePreset(base, { adjust: { warmth: v } });
  const before = [make(0.1)];
  const backup = serialize([make(0.1), make(0.2), make(0.3), make(0.3)]);
  const first = mergePresets(before, backup);
  assert.equal(before.length, 1);
  assert.equal(first.added, 2);
  assert.equal(first.renamed, 2);
  assert.equal(first.duplicate, 2);
  assert.ok(first.next[1].name.endsWith("·2"));
  assert.ok(first.next.every((p) => p.name.length <= MAX_NAME && p.name.isWellFormed()));
  const second = mergePresets(parse(serialize(first.next)), backup);
  assert.equal(second.added, 0);
  assert.equal(second.duplicate, 4);
  assert.deepEqual(second.next, first.next);
});

test("只补空位，满额时仍分别报告重复和容量不足", () => {
  const before = Array.from({ length: MAX_PRESETS - 1 }, (_, i) => makePreset("已有" + i, BUILTIN[0].effects));
  const incoming = [makePreset("一", BUILTIN[1].effects), makePreset("二", BUILTIN[2].effects), before[1]];
  const { next, full, added, duplicate } = mergePresets(before, serialize(incoming));
  assert.deepEqual([next.length, full, added, duplicate], [MAX_PRESETS, 1, 1, 1]);
  assert.equal(next.at(-1).name, "一");
  assert.equal(readPresets(JSON.stringify([...before, ...incoming])).overflow, 2);
});

test("批量只套调色时保留各图位置、水印、其他效果，跳过相同参数并隔离不同图片", () => {
  const source = { ...BUILTIN[1].effects, watermark: { text: "来源" }, regions: [], state: null };
  const target = {
    watermark: { text: "目的" }, regions: [{ x: 23, w: 14 }], state: { rotate: 90, crop: { x: 3 } },
    wb: { temp: 2 }, sharpen: { amount: 65 },
  };
  const copy = presetTransfer(source);
  const one = copy(target);
  const two = copy({});
  assert.equal(copy(one), null);
  assert.equal(one.sharpen.amount, 0);
  assert.equal(target.sharpen.amount, 65);
  for (const key of ["regions", "state", "wb", "watermark"]) assert.deepEqual(one[key], target[key]);
  one.toning.shadow.hue = 165;
  assert.notEqual(one.toning.shadow.hue, two.toning.shadow.hue);
  assert.notEqual(one.toning.shadow.hue, source.toning.shadow.hue);
});

test("写回工作区只碰预设负责的那几个键", () => {
  const target = {
    adjust: { ...ADJUST_DEFAULT },
    sharpen: { amount: 0, radius: 1, threshold: 0 },
    watermark: { text: "别动我" },
    regions: [{ x: 1, y: 2, w: 3, h: 4 }],
  };
  applyEffects(target, { adjust: { brightness: 1.4 }, sharpen: { amount: 60, radius: 2, threshold: 3 } });
  assert.equal(target.adjust.brightness, 1.4);
  assert.equal(target.sharpen.amount, 60);
  assert.equal(target.watermark.text, "别动我", "水印不该被预设覆盖");
  assert.equal(target.regions.length, 1, "打码框不该被预设覆盖");
});

test("写回是深拷贝：改工作区不会反过来改预设", () => {
  const effects = sanitizeEffects({ curves: { points: [{ x: 0, y: 0 }, { x: 255, y: 200 }] } });
  const target = {};
  applyEffects(target, effects);
  target.curves.points[1].y = 10;
  assert.equal(effects.curves.points[1].y, 200, "预设里的点必须还是 200");
});

test("内置预设都合法，且没有一个是空预设", () => {
  assert.ok(BUILTIN.length >= 3);
  for (const p of BUILTIN) {
    assert.ok(p.name && p.id);
    assert.equal(isBlank(p.effects), false, `${p.name} 不该是空预设`);
    assert.deepEqual(Object.keys(p.effects).sort(), [...KEYS].sort());
  }
});

test("抓取也做净化：工作区里多出来的字段不会漏进预设", () => {
  const e = captureFrom({ adjust: ADJUST_DEFAULT, watermark: { text: "水印" }, regions: [{}] });
  assert.deepEqual(Object.keys(e).sort(), [...KEYS].sort());
  assert.equal(e.watermark, undefined);
});
