// 隐私体检与清理：扫描、分级、剥离。
//
// 这个模块最容易错的地方：
//   1. 子 IFD 的偏移没加 TIFF 头基准 —— GPS 和 Exif 子 IFD 全读不出来
//   2. 删段时越过了 SOS —— 压缩数据里碰巧有 0xFF,0xE1，当成段就毁了整张图
//   3. 把 low 等级也删了 —— 朝向没了图会躺倒，色彩空间没了会变色
//   4. 剥离后剩下的字节被改动 —— 只该删段，不该碰压缩数据

import test from "node:test";
import assert from "node:assert/strict";

import { buildApp1, crc32 } from "../src/core/metawrite.js";
import { inspectImage } from "../src/core/exif.js";
import {
  DEFAULT,
  EXIF_TAGS,
  GPS_TAGS,
  LEVELS,
  MARK,
  PNG_CHUNKS,
  describeStrip,
  inspect,
  isIdentity,
  isJpeg,
  isPng,
  jpegSegments,
  normalize,
  pngChunks,
  readIfdEntries,
  strip,
  verdict,
} from "../src/core/metastrip.js";

/* ---------------- 造图工具 ---------------- */

/** 用 metawrite 自己的 buildApp1 造合法的 EXIF APP1 段。 */
function app1Of(meta) {
  const app1 = buildApp1(meta);
  assert.ok(app1 && app1.length > 10, "buildApp1 应该给出内容");
  return app1;
}

/** 拼一张 JPEG：SOI + 若干段 + 假压缩数据 + EOI。 */
function makeJpeg(segments, payload) {
  const parts = [new Uint8Array([0xff, MARK.SOI])];
  for (const seg of segments) parts.push(seg);
  // SOS 之后放一段「压缩数据」，里面故意塞一个 0xFF,0xE1
  parts.push(new Uint8Array([0xff, MARK.SOS, 0x00, 0x04, 0x00, 0x00]));
  parts.push(payload ?? new Uint8Array([0x12, 0x34, 0xff, 0xe1, 0x56, 0x78]));
  parts.push(new Uint8Array([0xff, MARK.EOI]));
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let w = 0;
  for (const p of parts) {
    out.set(p, w);
    w += p.length;
  }
  return out;
}

/** 造一个 COM 段。 */
function comSegment(text) {
  const data = new TextEncoder().encode(text);
  const len = data.length + 2;
  const out = new Uint8Array(4 + data.length);
  out[0] = 0xff;
  out[1] = MARK.COM;
  out[2] = (len >> 8) & 0xff;
  out[3] = len & 0xff;
  out.set(data, 4);
  return out;
}

/** 造一个 APP13 段。 */
function app13Segment(body) {
  const len = body.length + 2;
  const out = new Uint8Array(4 + body.length);
  out[0] = 0xff;
  out[1] = MARK.APP13;
  out[2] = (len >> 8) & 0xff;
  out[3] = len & 0xff;
  out.set(body, 4);
  return out;
}

/** 造一个 PNG 块。 */
function pngChunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  const crcInput = out.subarray(4, 8 + data.length);
  let c = 0xffffffff;
  for (let i = 0; i < crcInput.length; i++) {
    c ^= crcInput[i];
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  view.setUint32(8 + data.length, (c ^ 0xffffffff) >>> 0);
  return out;
}

/** 造一个最小 PNG：签名 + IHDR + 若干块 + IEND。 */
function makePng(extra) {
  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdrData = new Uint8Array(13);
  const dv = new DataView(ihdrData.buffer);
  dv.setUint32(0, 4);
  dv.setUint32(4, 4);
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = 6; // RGBA
  const parts = [sig, pngChunk("IHDR", ihdrData), ...extra, pngChunk("IEND", new Uint8Array(0))];
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let w = 0;
  for (const p of parts) {
    out.set(p, w);
    w += p.length;
  }
  return out;
}

/** 造一个 tEXt 块。 */
function textChunk(keyword, value) {
  const k = new TextEncoder().encode(keyword);
  const v = new TextEncoder().encode(value);
  const data = new Uint8Array(k.length + 1 + v.length);
  data.set(k, 0);
  data[k.length] = 0;
  data.set(v, k.length + 1);
  return pngChunk("tEXt", data);
}

/* ---------------- 枚举与归一化 ---------------- */

test("LEVELS 三档都在，顺序是高→一般→保图", () => {
  assert.deepEqual(LEVELS.map((l) => l.key), ["high", "mid", "low"]);
  for (const l of LEVELS) assert.ok(l.label && l.hint);
});

test("EXIF_TAGS 的等级都合法", () => {
  const ok = new Set(LEVELS.map((l) => l.key));
  for (const [tag, info] of Object.entries(EXIF_TAGS)) {
    assert.ok(ok.has(info.level), `tag ${tag} 的等级 ${info.level} 不合法`);
    assert.ok(info.name, `tag ${tag} 没有名字`);
  }
});

test("GPS_TAGS 全是高危 —— 有经纬度就知道你在哪", () => {
  for (const [tag, info] of Object.entries(GPS_TAGS)) {
    assert.equal(info.level, "high", `GPS tag ${tag} 不该是 ${info.level}`);
  }
});

test("关键标签分级对得上", () => {
  assert.equal(EXIF_TAGS[0xa431].level, "high", "机身序列号应该高危");
  assert.equal(EXIF_TAGS[0xa435].level, "high", "镜头序列号应该高危");
  assert.equal(EXIF_TAGS[0xa430].level, "high", "所有者应该高危");
  assert.equal(EXIF_TAGS[0x9003].level, "high", "拍摄时间应该高危");
  assert.equal(EXIF_TAGS[0x0112].level, "low", "朝向必须保，删了图会躺倒");
  assert.equal(EXIF_TAGS[0x011a].level, "low", "分辨率必须保");
});

test("PNG 的保图块不会被标成可删", () => {
  for (const t of ["pHYs", "gAMA", "cHRM", "sRGB", "iCCP", "bKGD", "sBIT", "tRNS"]) {
    assert.equal(PNG_CHUNKS[t].level, "low", `${t} 应该保`);
  }
});

test("normalize 默认只删高危和 COM/APP13", () => {
  const o = normalize();
  assert.equal(o.removeHigh, true);
  assert.equal(o.removeMid, false, "一般信息默认不删");
  assert.equal(o.removeCom, true);
  assert.equal(o.removeApp13, true);
});

test("normalize 认 false", () => {
  const o = normalize({ removeHigh: false, removeMid: true, removeCom: false, removeApp13: false });
  assert.equal(o.removeHigh, false);
  assert.equal(o.removeMid, true);
  assert.equal(o.removeCom, false);
  assert.equal(o.removeApp13, false);
});

test("isIdentity：全关才为真", () => {
  assert.equal(isIdentity({ removeHigh: false, removeMid: false, removeCom: false, removeApp13: false }), true);
  assert.equal(isIdentity({}), false);
});

/* ---------------- 格式识别 ---------------- */

test("isJpeg / isPng 认得出", () => {
  assert.equal(isJpeg(makeJpeg([])), true);
  assert.equal(isPng(makePng([])), true);
  assert.equal(isJpeg(makePng([])), false);
  assert.equal(isPng(makeJpeg([])), false);
});

test("inspect：不认识的格式返回空结果", () => {
  const r = inspect(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]));
  assert.equal(r.format, "unknown");
  assert.equal(r.total, 0);
  assert.equal(r.worstLevel, null);
});

/* ---------------- JPEG 段遍历 ---------------- */

test("jpegSegments 到 SOS 就停，不把压缩数据当段", () => {
  const jpg = makeJpeg([app1Of({ desc: "x" })]);
  const segs = jpegSegments(jpg);
  assert.ok(segs.length >= 1);
  for (const s of segs) {
    assert.ok(s.marker !== MARK.SOS, "不该把 SOS 收进来");
  }
  // 压缩数据里的 0xFF,0xE1 不能被当成 APP1
  assert.equal(segs.filter((s) => s.marker === MARK.APP1).length, 1);
});

test("jpegSegments：非 JPEG 返回空", () => {
  assert.deepEqual(jpegSegments(new Uint8Array([1, 2, 3])), []);
});

/* ---------------- 扫描 ---------------- */

test("inspect：读出作者并归为高危", () => {
  const jpg = makeJpeg([app1Of({ artist: "张三" })]);
  const r = inspect(jpg);
  assert.equal(r.format, "jpeg");
  const high = r.groups.find((g) => g.level === "high");
  assert.ok(high, "应该有一个高危组");
  assert.ok(high.items.some((i) => i.name === "作者"), `没找到作者：${JSON.stringify(high.items)}`);
});

test("inspect：软件、描述、时间归为一般", () => {
  const jpg = makeJpeg([app1Of({ desc: "风景", software: "GIMP 2.10", dateTime: "2024:01:02 03:04:05" })]);
  const r = inspect(jpg);
  const mid = r.groups.find((g) => g.level === "mid");
  assert.ok(mid, "应该有一个一般组");
  const names = mid.items.map((i) => i.name);
  assert.ok(names.includes("处理软件"), JSON.stringify(names));
  assert.ok(names.includes("图像描述"), JSON.stringify(names));
});

test("inspect：拍摄时间（0x9003）是高危，修改时间（0x0132）是一般", () => {
  // buildApp1 只会写 0x0132，所以这里直接验标签表的分级
  assert.equal(EXIF_TAGS[0x9003].level, "high");
  assert.equal(EXIF_TAGS[0x0132].level, "mid");
});

test("inspect：COM 注释段被识别", () => {
  const jpg = makeJpeg([comSegment("导出工具 v3")]);
  const r = inspect(jpg);
  assert.ok(r.total > 0, "应该识别出东西");
  const all = r.groups.flatMap((g) => g.items.map((i) => i.name));
  assert.ok(all.includes("注释段"), JSON.stringify(all));
});

test("inspect：APP13 被识别", () => {
  const jpg = makeJpeg([app13Segment(new Uint8Array([0x38, 0x42, 0x49, 0x4d]))]);
  const r = inspect(jpg);
  const all = r.groups.flatMap((g) => g.items.map((i) => i.name));
  assert.ok(all.includes("Photoshop 资源块"), JSON.stringify(all));
});

test("inspect：APP0(JFIF) 不算隐私，不进结果", () => {
  const app0 = new Uint8Array([0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01]);
  const jpg = makeJpeg([app0]);
  const r = inspect(jpg);
  assert.equal(r.total, 0, `APP0 不该被算成隐私：${JSON.stringify(r.groups)}`);
});

test("inspect：同一标签去重，不重复列", () => {
  const jpg = makeJpeg([app1Of({ software: "A" }), app1Of({ software: "A" })]);
  const r = inspect(jpg);
  const items = r.groups.flatMap((g) => g.items);
  const soft = items.filter((i) => i.name === "处理软件");
  assert.equal(soft.length, 1, "同一个标签只该列一次");
});

/* ---------------- PNG ---------------- */

test("inspect：PNG 的 tEXt 关键词被读出来", () => {
  const png = makePng([textChunk("Software", "GIMP")]);
  const r = inspect(png);
  assert.equal(r.format, "png");
  const all = r.groups.flatMap((g) => g.items.map((i) => i.name));
  assert.ok(all.some((n) => n.includes("Software")), JSON.stringify(all));
});

test("inspect：PNG 里关键词带 GPS 的文本升级为高危", () => {
  const png = makePng([textChunk("GPSLatitude", "31.23")]);
  const r = inspect(png);
  assert.equal(r.worstLevel, "high", `应该是高危：${JSON.stringify(r.groups)}`);
});

test("inspect：PNG 的 eXIf 块是高危", () => {
  const png = makePng([pngChunk("eXIf", new Uint8Array([1, 2, 3, 4]))]);
  const r = inspect(png);
  assert.equal(r.worstLevel, "high");
});

test("inspect：PNG 的 sRGB / pHYs 是保图级", () => {
  const png = makePng([pngChunk("sRGB", new Uint8Array([0])), pngChunk("pHYs", new Uint8Array(9))]);
  const r = inspect(png);
  const low = r.groups.find((g) => g.level === "low");
  assert.ok(low, "应该有一个保图组");
  assert.ok(low.items.length >= 2, JSON.stringify(low.items));
});

test("pngChunks 到 IEND 停", () => {
  const png = makePng([textChunk("A", "1")]);
  const chunks = pngChunks(png);
  assert.equal(chunks[chunks.length - 1].type, "IEND");
});

/* ---------------- 剥离 ---------------- */

function mixedExif() {
  const app1 = app1Of({ desc: "X", artist: "private author", software: "editor 123" });
  const view = new DataView(app1.buffer, app1.byteOffset);
  const first = 10 + 8 + 2;
  view.setUint16(first, 0x0112, true);
  view.setUint16(first + 2, 3, true);
  view.setUint32(first + 4, 1, true);
  view.setUint32(first + 8, 6, true);
  return app1;
}

test("同段含作者、朝向和软件时，按选项精确保留并清掉未引用的原字符串", () => {
  const jpeg = makeJpeg([mixedExif()]);
  const result = strip(jpeg, DEFAULT);
  assert.equal(inspectImage(result.bytes).orientation, 6);
  assert.deepEqual(inspectImage(result.bytes).fields.map(f => f.tag), [0x0112, 0x0131]);
  assert.ok(!new TextDecoder().decode(result.bytes).includes("private author"));
  assert.equal(inspectImage(result.bytes).fields[1].value, "editor 123");
  const onlyMid = strip(jpeg, { removeHigh: false, removeMid: true });
  assert.deepEqual(inspectImage(onlyMid.bytes).fields.map(f => f.tag), [0x0112, 0x013b]);
  const all = strip(jpeg, { removeMid: true });
  assert.equal(inspectImage(all.bytes).orientation, 6);
  assert.equal(inspectImage(all.bytes).fields.length, 1);
  assert.equal(strip(all.bytes, { removeMid: true }).removed, 0);
});

test("PNG 的 eXIf 重建后保留方向、重新计算长度和 CRC", () => {
  const png = makePng([pngChunk("eXIf", mixedExif().subarray(10))]);
  const { bytes } = strip(png, { removeMid: true });
  const c = pngChunks(bytes).find(row => row.type === "eXIf");
  assert.deepEqual(readIfdEntries(bytes, c.start + 8, c.end - 4).map(e => e.tag), [0x0112]);
  assert.equal(new DataView(bytes.buffer).getUint32(c.end - 4), crc32(bytes.subarray(c.start + 4, c.end - 4)));
});

test("JPEG XMP、普通 APP1 和注释的保留互不干扰", () => {
  const xmp = comSegment("http://ns.adobe.com/xap/1.0/\0test");
  const other = comSegment("other");
  xmp[1] = other[1] = MARK.APP1;
  const jpeg = makeJpeg([xmp, other, comSegment("comment")]);
  assert.deepEqual(strip(jpeg, { removeXmp: false }).bytes, makeJpeg([xmp, other]));
  assert.deepEqual(strip(jpeg, { removeXmp: true }).bytes, makeJpeg([other]));
  assert.deepEqual(strip(jpeg, { removeMid: true, removeXmp: false }).bytes, makeJpeg([xmp]));
});

test("strip：删掉 EXIF 后，扫描结果归零", () => {
  const jpg = makeJpeg([app1Of({ artist: "张三", software: "X" })]);
  assert.ok(inspect(jpg).total > 0);
  const res = strip(jpg, { removeHigh: true, removeMid: true });
  assert.equal(inspect(res.bytes).total, 0, "剥完不该还有东西");
});

test("strip：只删高危时，一般信息还在", () => {
  const jpg = makeJpeg([app1Of({ software: "GIMP" })]);
  const onlyMid = inspect(jpg).groups.find((g) => g.level === "mid");
  assert.ok(onlyMid, "先要有一般信息");
  const res = strip(jpg, { removeHigh: true, removeMid: false, removeCom: false, removeApp13: false });
  assert.deepEqual(res.bytes, jpg);
  assert.equal(isJpeg(res.bytes), true, "剥完还得是合法 JPEG");
});

test("strip：不动传入的原始数组", () => {
  const jpg = makeJpeg([app1Of({ artist: "张三" })]);
  const before = Array.from(jpg);
  strip(jpg, { removeHigh: true });
  assert.deepEqual(Array.from(jpg), before, "原数组被改了");
});

test("strip：压缩数据一个字节都没动", () => {
  const payload = new Uint8Array([0x11, 0x22, 0x33, 0xff, 0xe1, 0x44, 0x55]);
  const jpg = makeJpeg([app1Of({ artist: "张三" })], payload);
  const res = strip(jpg, { removeHigh: true, removeMid: true });
  // 尾部去掉 EOI 两个字节后，应该正好以原 payload 结尾
  const tail = res.bytes.subarray(res.bytes.length - 2 - payload.length, res.bytes.length - 2);
  assert.deepEqual(Array.from(tail), Array.from(payload), "压缩数据被碰了");
});

test("strip：剩下的头尾还是 SOI 和 EOI", () => {
  const jpg = makeJpeg([app1Of({ artist: "张三" })]);
  const res = strip(jpg, { removeHigh: true });
  assert.equal(res.bytes[0], 0xff);
  assert.equal(res.bytes[1], MARK.SOI);
  assert.equal(res.bytes[res.bytes.length - 1], MARK.EOI);
});

test("strip：removeCom 关掉时 COM 段留下", () => {
  const jpg = makeJpeg([comSegment("留着")]);
  const keep = strip(jpg, { removeHigh: true, removeMid: false, removeCom: false, removeApp13: false });
  assert.equal(keep.removedBytes, 0, "关掉就该一个字节都不删");
  const gone = strip(jpg, { removeHigh: true, removeCom: true });
  assert.ok(gone.removedBytes > 0, "打开就该删掉");
  assert.deepEqual(gone.kinds, ["com"]);
});

test("strip：removeApp13 关掉时 APP13 留下", () => {
  const jpg = makeJpeg([app13Segment(new Uint8Array([1, 2, 3, 4]))]);
  const keep = strip(jpg, { removeHigh: true, removeMid: false, removeCom: false, removeApp13: false });
  assert.equal(keep.removedBytes, 0);
  const gone = strip(jpg, { removeApp13: true });
  assert.deepEqual(gone.kinds, ["app13"]);
});

test("strip：PNG 的 tEXt 能被删掉，sRGB 留着", () => {
  const png = makePng([textChunk("Software", "GIMP"), pngChunk("sRGB", new Uint8Array([0]))]);
  const res = strip(png, { removeHigh: true, removeMid: true });
  const left = pngChunks(res.bytes).map((c) => c.type);
  assert.ok(!left.includes("tEXt"), `tEXt 应该被删：${left}`);
  assert.ok(left.includes("sRGB"), `sRGB 不该被删：${left}`);
  assert.equal(res.bytes[0], 0x89, "PNG 签名还在");
});

test("strip：PNG 的保图块永远不删", () => {
  const png = makePng([pngChunk("pHYs", new Uint8Array(9)), pngChunk("gAMA", new Uint8Array(4))]);
  const res = strip(png, { removeHigh: true, removeMid: true });
  assert.equal(res.removedBytes, 0, "保图块不该被删");
  assert.equal(isPng(res.bytes), true);
});

test("strip：什么都不删时原样返回", () => {
  const jpg = makeJpeg([app1Of({ artist: "张三" })]);
  const res = strip(jpg, { removeHigh: false, removeMid: false, removeCom: false, removeApp13: false });
  assert.equal(res.removedBytes, 0);
  assert.deepEqual(Array.from(res.bytes), Array.from(jpg));
});

test("strip：不认识的格式原样返回", () => {
  const junk = new Uint8Array([9, 9, 9, 9]);
  const res = strip(junk, { removeHigh: true });
  assert.equal(res.removedBytes, 0);
  assert.deepEqual(Array.from(res.bytes), Array.from(junk));
});

test("strip：没有任何元数据的 JPEG 不报错", () => {
  const jpg = makeJpeg([]);
  const res = strip(jpg, { removeHigh: true });
  assert.equal(res.removedBytes, 0);
  assert.equal(isJpeg(res.bytes), true);
});

/* ---------------- 文案 ---------------- */

test("verdict：区分未发现、未检查和只有显示字段", () => {
  assert.match(verdict(inspect(makeJpeg([]))), /未发现/);
  assert.match(verdict(null), /未检查/);
  assert.match(verdict(inspect(new Uint8Array(4))), /未检查/);
  assert.match(verdict(inspect(makePng([pngChunk("sRGB", Uint8Array.of(0))]))), /显示/);
});

test("verdict：有作者时提到高危", () => {
  const r = inspect(makeJpeg([app1Of({ artist: "张三" })]));
  assert.match(verdict(r), /高危/);
});

test("describeStrip：没删时说没删", () => {
  assert.match(describeStrip({ removedBytes: 0 }), /没删/);
  assert.match(describeStrip(null), /没删/);
});

test("describeStrip：说清楚删了多少字节和什么", () => {
  const t = describeStrip({ removedBytes: 122, kinds: ["exif"] });
  assert.match(t, /122 B/);
  assert.match(t, /exif/);
});

/* ---------------- 跟既有代码对表 ---------------- */

test("exif.js 的 stripExif 只削 JPEG APP1，本模块跨格式并分级", async () => {
  const fs = await import("node:fs");
  const exif = fs.readFileSync(new URL("../src/core/exif.js", import.meta.url), "utf8");
  // stripExif 只认 APP1
  assert.ok(exif.includes("stripExif"), "exif.js 应该有 stripExif");
  assert.ok(!exif.includes("tEXt"), "exif.js 不该处理 PNG 文本块 —— 那是本模块的事");
  const self = fs.readFileSync(new URL("../src/core/metastrip.js", import.meta.url), "utf8");
  assert.ok(self.includes("tEXt"), "本模块要认 PNG 文本块");
  assert.ok(self.includes("GPS_TAGS"), "本模块要单独认 GPS 标签");
});

test("metawrite.js 是写入，本模块是剥离", async () => {
  const fs = await import("node:fs");
  const mw = fs.readFileSync(new URL("../src/core/metawrite.js", import.meta.url), "utf8");
  assert.ok(mw.includes("buildApp1"), "metawrite 应该能造 APP1");
  assert.ok(mw.includes("writeJpegMeta"));
  const self = fs.readFileSync(new URL("../src/core/metastrip.js", import.meta.url), "utf8");
  assert.ok(!self.includes("buildApp1("), "本模块不该造段，只删段");
});

/* ---------------- TIFF 解析 ---------------- */

test("readIfdEntries：读得出 buildApp1 写进去的标签", () => {
  const app1 = app1Of({ software: "GIMP 2.10" });
  const jpg = makeJpeg([app1]);
  const seg = jpegSegments(jpg).find((s) => s.marker === MARK.APP1);
  assert.ok(seg, "应该有 APP1 段");
  const entries = readIfdEntries(jpg, seg.start + 10, seg.end);
  assert.ok(entries.length > 0, "应该读出标签");
  assert.ok(entries.some((e) => e.name === "处理软件"), JSON.stringify(entries));
});

test("readIfdEntries：字节序不对时返回空而不是抛", () => {
  const junk = new Uint8Array(20);
  const entries = readIfdEntries(junk, 0, 20);
  assert.deepEqual(entries, []);
});

test("readIfdEntries：magic 不是 42 时返回空", () => {
  const b = new Uint8Array(20);
  b[0] = 0x49;
  b[1] = 0x49;
  b[2] = 0x2b; // 43，不是 42
  b[3] = 0x00;
  assert.deepEqual(readIfdEntries(b, 0, 20), []);
});
