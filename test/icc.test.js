// 色彩配置（ICC）解析与容器定位。
//
// 判据：
//   1. 头部每个字段都要读对：类别、数据空间、PCS、渲染意图、白点、版本
//   2. 认空间靠两样东西：基色矩阵（只有 sRGB 有逐位对得上的标准表）+ 描述关键字
//   3. 曲线的三种形态要分清：count=0 恒等、count=1 单一 gamma、count>1 查找表；
//      查找表还要能认出"这其实是一条 sRGB 曲线"
//   4. 四个容器都要能定位到配置数据：PNG 的 iCCP（zlib 压过）、JPEG 的 APP2（可能分段）、
//      WebP 的 ICCP、AVIF 的 colr/prof
//   5. 坏输入不抛

import { test } from "node:test";
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";

import {
  CLASSES,
  DATA_SPACES,
  INTENTS,
  SRGB_PRIMARIES,
  identifySpace,
  inflateIcc,
  locateIcc,
  parseIcc,
  primariesError,
} from "../src/core/icc.js";

/* ------------------------------ 造字节 ------------------------------ */

const bytes = (arr) => Uint8Array.from(arr);

function be32(v) {
  return [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
}

function be16(v) {
  return [(v >>> 8) & 255, v & 255];
}

function s15(v) {
  const n = Math.round(v * 65536);
  return be32(n < 0 ? n + 0x100000000 : n);
}

const ascii = (s) => [...s].map((c) => c.charCodeAt(0));

/** 'XYZ ' 类型：4 字节保留 + 3 个 s15Fixed16 */
function xyzTag(v) {
  return bytes([...ascii("XYZ "), 0, 0, 0, 0, ...s15(v[0]), ...s15(v[1]), ...s15(v[2])]);
}

/** 'curv' 单一 gamma */
function gammaCurve(g) {
  return bytes([...ascii("curv"), 0, 0, 0, 0, ...be32(1), ...be16(Math.round(g * 256))]);
}

/** 'curv' 恒等 */
function identityCurve() {
  return bytes([...ascii("curv"), 0, 0, 0, 0, ...be32(0)]);
}

/** 'curv' 查找表，vals 是 0..1 的浮点 */
function tableCurve(vals) {
  const out = [...ascii("curv"), 0, 0, 0, 0, ...be32(vals.length)];
  for (const v of vals) out.push(...be16(Math.round(v * 65535)));
  return bytes(out);
}

/** 'para'（参数型曲线） */
function paraTag(fn, params) {
  const out = [...ascii("para"), 0, 0, 0, 0, ...be16(fn), 0, 0];
  for (let i = 0; i < 7; i += 1) out.push(...s15(params[i] ?? 0));
  return bytes(out);
}

/** 'desc'（v2 textDescription） */
function descTag(s) {
  const a = ascii(s);
  return bytes([
    ...ascii("desc"), 0, 0, 0, 0,
    ...be32(a.length + 1), ...a, 0,
    ...be32(0), ...be32(0),
    ...be16(0),
    ...new Array(67).fill(0),
  ]);
}

/** 'mluc'（v4 多语言），一条记录 */
function mlucTag(s) {
  const a = [];
  for (const ch of s) a.push(...be16(ch.charCodeAt(0)));
  const recAt = 28;
  return bytes([
    ...ascii("mluc"), 0, 0, 0, 0,
    ...be32(1), ...be32(12),
    ...be16(0x656e), ...be16(0x5553), ...be32(a.length), ...be32(recAt),
    ...a,
  ]);
}

/**
 * 造一份 ICC 配置。
 * @param {{classCode?:string, dataSpace?:string, pcs?:string, intent?:number, version?:number[],
 *          primaries?:object, trc?:Uint8Array, desc?:Uint8Array, copyright?:Uint8Array,
 *          declaredSize?:number, acsp?:boolean}} opts
 */
function makeIcc(opts = {}) {
  const tags = [];
  if (opts.primaries) {
    tags.push(["rXYZ", xyzTag(opts.primaries.r)]);
    tags.push(["gXYZ", xyzTag(opts.primaries.g)]);
    tags.push(["bXYZ", xyzTag(opts.primaries.b)]);
  }
  if (opts.trc) tags.push(["kTRC", opts.trc]);
  if (opts.desc) tags.push(["desc", opts.desc]);
  if (opts.copyright) tags.push(["cprt", opts.copyright]);

  const tableAt = 128 + 4 + tags.length * 12;
  let dataAt = tableAt;
  const entries = [];
  const bodies = [];
  for (const [sig, data] of tags) {
    entries.push([...ascii(sig), ...be32(dataAt), ...be32(data.length)]);
    bodies.push(data);
    dataAt += data.length;
    while (dataAt % 4) {
      bodies.push(bytes([0]));
      dataAt += 1;
    }
  }
  const size = dataAt;
  const head = new Uint8Array(128);
  const put = (at, arr) => head.set(arr, at);
  put(0, be32(opts.declaredSize ?? size));
  put(4, ascii("none"));
  put(8, [opts.version?.[0] ?? 4, opts.version?.[1] ?? 0x30, opts.version?.[2] ?? 0, 0]);
  put(12, ascii(opts.classCode ?? "mntr"));
  put(16, ascii(opts.dataSpace ?? "RGB "));
  put(20, ascii(opts.pcs ?? "XYZ "));
  put(24, be16(2026));
  put(26, be16(12));
  put(28, be16(11));
  put(30, be16(9));
  put(32, be16(30));
  put(36, ascii(opts.acsp === false ? "xxxx" : "acsp"));
  put(40, ascii("APPL"));
  put(64, be32(opts.intent ?? 0));
  put(68, s15(0.9642));
  put(72, s15(1));
  put(76, s15(0.8249));
  put(80, ascii("none"));

  const out = new Uint8Array(size);
  out.set(head, 0);
  out.set(be32(tags.length), 128);
  let at = 132;
  for (const e of entries) {
    out.set(e, at);
    at += 12;
  }
  at = tableAt;
  for (const b of bodies) {
    out.set(b, at);
    at += b.length;
  }
  return out;
}

const SRGB_P = {
  r: [0.436, 0.2225, 0.0139],
  g: [0.3851, 0.7169, 0.0971],
  b: [0.1431, 0.0606, 0.7141],
};
const P3_P = {
  r: [0.5151, 0.2412, -0.0011],
  g: [0.292, 0.6922, 0.0419],
  b: [0.1571, 0.0666, 0.7841],
};

/* ------------------------------ 容器 ------------------------------ */

function pngWithIcc(profile) {
  const chunk = (type, body) => {
    const len = body.length;
    return bytes([...be32(len), ...ascii(type), ...body, 0, 0, 0, 0]);
  };
  const ihdr = bytes([...be32(2), ...be32(2), 8, 6, 0, 0, 0]);
  const keyword = ascii("ICC profile");
  const iccp = bytes([...keyword, 0, 0, ...deflateSync(Buffer.from(profile))]);
  return bytes([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ...chunk("IHDR", ihdr),
    ...chunk("iCCP", iccp),
    ...chunk("IEND", bytes([])),
  ]);
}

function jpegWithIcc(profile, parts = 1) {
  const per = Math.ceil(profile.length / parts);
  const segs = [];
  for (let i = 0; i < parts; i += 1) {
    const slice = profile.subarray(i * per, Math.min(profile.length, (i + 1) * per));
    const body = bytes([...ascii("ICC_PROFILE"), 0, i + 1, parts, ...slice]);
    segs.push(...[0xff, 0xe2, ...be16(body.length + 2), ...body]);
  }
  return bytes([0xff, 0xd8, ...segs, 0xff, 0xd9]);
}

function webpWithIcc(profile) {
  // RIFF 块 = 类型(4) + 长度(4, 小端) + 数据，长度写漏了整串块都会错位
  const le = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
  const body = bytes([...ascii("ICCP"), ...le(profile.length), ...profile]);
  const pad = profile.length % 2 ? [0] : [];
  const vp8l = bytes([...ascii("VP8L"), 5, 0, 0, 0, 0x2f, 1, 0, 0, 0]);
  const rest = [...body, ...pad, ...vp8l];
  // RIFF 长度是小端，写反了遍历会立刻越界
  return bytes([...ascii("RIFF"), ...le(4 + rest.length), ...ascii("WEBP"), ...rest]);
}

function avifWithIcc(profile) {
  const box = (type, body) => bytes([...be32(body.length + 8), ...ascii(type), ...body]);
  const ftyp = box("ftyp", bytes([...ascii("avif"), ...be32(0), ...ascii("avif")]));
  const colr = box("colr", bytes([...ascii("prof"), ...profile]));
  const mdat = box("mdat", bytes([1, 2, 3, 4]));
  return bytes([...ftyp, ...colr, ...mdat]);
}

const srgbProfile = () =>
  makeIcc({ primaries: SRGB_P, trc: tableCurve(Array.from({ length: 256 }, (_, i) => {
    const x = i / 255;
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  })), desc: descTag("sRGB IEC61966-2.1"), copyright: descTag("Public Domain") });

/* ------------------------------ 头部字段 ------------------------------ */

test("sRGB 配置：头部每个字段都读对", () => {
  const p = parseIcc(srgbProfile());
  assert.equal(p.valid, true);
  assert.equal(p.version, "4.3.0");
  assert.equal(p.classCode, "mntr");
  assert.equal(p.className, CLASSES.mntr);
  assert.equal(p.dataSpace, "RGB");
  assert.equal(p.pcs, "XYZ");
  assert.equal(p.intentLabel, INTENTS[0]);
  assert.ok(Math.abs(p.whitePoint[1] - 1) < 0.001);
  assert.equal(p.description, "sRGB IEC61966-2.1");
  assert.equal(p.copyright, "Public Domain");
  assert.equal(p.date.year, 2026);
  assert.equal(p.date.month, 12);
  assert.equal(p.tagCount, 6);
  assert.equal(p.error, null);
});

test("认空间：基色矩阵对上 sRGB 标准表", () => {
  const p = parseIcc(srgbProfile());
  assert.ok(primariesError(p.primaries) < 0.02, `误差 ${primariesError(p.primaries)}`);
  assert.equal(p.space.name, "sRGB");
  assert.match(p.space.how, /基色矩阵/);
  assert.equal(SRGB_PRIMARIES.r[0], 0.436);
});

test("认空间：P3 的矩阵对不上，靠描述关键字认出来", () => {
  const p = parseIcc(makeIcc({ primaries: P3_P, trc: gammaCurve(2.2), desc: descTag("Display P3") }));
  assert.ok(primariesError(p.primaries) > 0.1);
  assert.equal(p.space.name, "Display P3");
  assert.match(p.space.how, /描述/);
  assert.ok(p.verdict.some((v) => v.includes("过饱和")));
});

test("认空间：描述关键字覆盖 Adobe RGB / ProPhoto / Rec. 2020", () => {
  const mk = (d) => parseIcc(makeIcc({ primaries: P3_P, trc: gammaCurve(2.2), desc: descTag(d) })).space.name;
  assert.equal(mk("Adobe RGB (1998)"), "Adobe RGB (1998)");
  assert.equal(mk("ProPhoto RGB"), "ProPhoto RGB");
  assert.equal(mk("Rec. 2020"), "Rec. 2020");
});

test("认不出就老实说自定义", () => {
  const p = parseIcc(makeIcc({ primaries: P3_P, trc: gammaCurve(2.2), desc: descTag("My Fancy Space") }));
  assert.equal(p.space.name, "自定义");
  assert.match(p.space.how, /对不上/);
});

/* ------------------------------ 曲线 ------------------------------ */

test("曲线三种形态：恒等 / 单一 gamma / 查找表", () => {
  assert.equal(parseIcc(makeIcc({ primaries: SRGB_P, trc: identityCurve() })).trc.kind, "identity");
  const g = parseIcc(makeIcc({ primaries: SRGB_P, trc: gammaCurve(2.2) }));
  assert.equal(g.trc.kind, "gamma");
  assert.ok(Math.abs(g.gamma - 2.2) < 0.01, `gamma ${g.gamma}`);
  assert.match(g.trc.label, /gamma 2\.2/);
});

test("查找表能认出「这其实是一条 sRGB 曲线」", () => {
  const table = Array.from({ length: 1024 }, (_, i) => {
    const x = i / 1023;
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  const p = parseIcc(makeIcc({ primaries: SRGB_P, trc: tableCurve(table) }));
  assert.equal(p.trc.kind, "srgb");
  assert.match(p.trc.label, /sRGB 曲线（1024 项查找表）/);
});

test("参数型 para 的 sRGB 曲线（真实配置基本都是这种）", () => {
  // Chrome / 相机 / 厂商显示器写的 sRGB 用 funcType 4：g=2.4 a=1/1.055 b=0.055/1.055 c=1/12.92 d=0.04045
  const para = paraTag(4, [2.4, 1 / 1.055, 0.055 / 1.055, 1 / 12.92, 0.04045, 0, 0]);
  const p = parseIcc(makeIcc({ primaries: SRGB_P, trc: para }));
  assert.equal(p.trc.kind, "srgb");
  assert.match(p.trc.label, /参数型 func 4/);
  assert.ok(p.trc.maxErr < 0.01);
});

test("参数型 para 的纯 gamma（func 0）", () => {
  const p = parseIcc(makeIcc({ primaries: SRGB_P, trc: paraTag(0, [1.8]) }));
  assert.equal(p.trc.kind, "gamma");
  assert.ok(Math.abs(p.gamma - 1.8) < 0.01, `gamma ${p.gamma}`);
});

test("参数型 para 的 Rec.709 曲线不会被误认成 sRGB", () => {
  // func 4 但 gamma 是 1/0.45 那种（Rec.709 ≈ 2.222），跟 sRGB 差得明显
  const p = parseIcc(makeIcc({ primaries: SRGB_P, trc: paraTag(3, [1 / 0.45, 1 / 1.099, 0.099 / 1.099, 4.5 / 1.099, 0.018, 0, 0]) }));
  assert.equal(p.trc.kind, "parametric");
  assert.match(p.trc.label, /非 sRGB/);
});

test("自定义查找表不会被误认成 sRGB", () => {
  const table = Array.from({ length: 64 }, (_, i) => (i / 63) ** 3);
  const p = parseIcc(makeIcc({ primaries: SRGB_P, trc: tableCurve(table) }));
  assert.equal(p.trc.kind, "table");
  assert.match(p.trc.label, /自定义曲线/);
});

/* ------------------------------ 描述 ------------------------------ */

test("v4 的 mluc 描述也能读", () => {
  const p = parseIcc(makeIcc({ primaries: P3_P, trc: gammaCurve(2.2), desc: mlucTag("Display P3") }));
  assert.equal(p.description, "Display P3");
  assert.equal(p.space.name, "Display P3");
});

/* ------------------------------ 结论 ------------------------------ */

test("头部声明长度不符 → 提示可能被截断", () => {
  const p = parseIcc(makeIcc({ primaries: SRGB_P, trc: gammaCurve(2.2), declaredSize: 9999 }));
  assert.ok(p.verdict.some((v) => v.includes("截断")));
});

test("打印机配置会被点出来", () => {
  const p = parseIcc(makeIcc({ classCode: "prtr", primaries: SRGB_P, trc: gammaCurve(2.2) }));
  assert.equal(p.className, CLASSES.prtr);
  assert.ok(p.verdict.some((v) => v.includes("打印机")));
});

test("坏输入不抛：太短 / 没有 acsp", () => {
  assert.equal(parseIcc(new Uint8Array(10)).valid, false);
  const bad = makeIcc({ primaries: SRGB_P, trc: gammaCurve(2.2), acsp: false });
  const p = parseIcc(bad);
  assert.equal(p.valid, false);
  assert.match(p.error, /acsp/);
});

test("DATA_SPACES 覆盖常用空间", () => {
  assert.equal(DATA_SPACES["RGB "], "RGB");
  assert.equal(DATA_SPACES.GRAY, "灰度");
  assert.equal(DATA_SPACES.CMYK, "CMYK");
});

/* ------------------------------ 容器定位 ------------------------------ */

test("PNG：iCCP 是 zlib 压过的，解开要还原成一模一样的字节", async () => {
  const profile = srgbProfile();
  const found = locateIcc(pngWithIcc(profile));
  assert.ok(found, "没找到 iCCP");
  assert.equal(found.kind, "PNG iCCP 块");
  assert.equal(found.compressed, true);
  const raw = await inflateIcc(found.data);
  assert.deepEqual([...raw], [...profile]);
  assert.equal(parseIcc(raw).description, "sRGB IEC61966-2.1");
});

test("JPEG：单段 APP2", () => {
  const profile = srgbProfile();
  const found = locateIcc(jpegWithIcc(profile));
  assert.equal(found.kind, "JPEG APP2 段");
  assert.deepEqual([...found.data], [...profile]);
});

test("JPEG：分两段时要按序号拼回来", () => {
  const profile = srgbProfile();
  const found = locateIcc(jpegWithIcc(profile, 2));
  assert.match(found.kind, /分 2 段拼接/);
  assert.deepEqual([...found.data], [...profile]);
  assert.equal(parseIcc(found.data).valid, true);
});

test("WebP：ICCP 块（长度按偶数字节对齐）", () => {
  const profile = srgbProfile();
  const found = locateIcc(webpWithIcc(profile));
  assert.equal(found.kind, "WebP ICCP 块");
  assert.equal(found.compressed, false);
  assert.deepEqual([...found.data], [...profile]);
});

test("AVIF：colr 盒的 prof 子类型", () => {
  const profile = srgbProfile();
  const found = locateIcc(avifWithIcc(profile));
  assert.equal(found.kind, "AVIF colr 盒（prof）");
  assert.deepEqual([...found.data], [...profile]);
});

test("没有配置就返回 null", () => {
  assert.equal(locateIcc(bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), null);
  assert.equal(locateIcc(bytes([0xff, 0xd8, 0xff, 0xd9])), null);
  assert.equal(locateIcc(bytes([...ascii("RIFF"), ...be32(4), ...ascii("WEBP")])), null);
  assert.equal(locateIcc(new Uint8Array(0)), null);
});

test("性能：解析 200 次在 60 ms 内", () => {
  const profile = srgbProfile();
  const t0 = performance.now();
  for (let i = 0; i < 200; i += 1) parseIcc(profile);
  const ms = performance.now() - t0;
  assert.ok(ms < 60, `${ms.toFixed(0)}ms 太慢`);
});
