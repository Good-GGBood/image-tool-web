// JPEG 结构体检：段解析、量化表反推质量、采样因子、附加数据。
//
// 判据分四层：
//   1. 段走得完、字段读得对（用自己拼的最小 JPEG 验，不依赖任何编码器）
//   2. zigzag 必须摆回栅格：DQT 里第 2 个数是 (0,1) 而不是 (1,0)，摆错了整张表就是转置的
//   3. 质量反推要能自己验自己：用标准表生成 q=30/50/75/95，反推必须回到原值
//   4. 坏输入（非 JPEG / 截断 / 空）不许抛

import test from "node:test";
import assert from "node:assert/strict";

import {
  MARKERS,
  STD_CHROMA,
  STD_LUMA,
  ZIGZAG,
  estimateQuality,
  parseJpeg,
  scaleOf,
  subsampling,
  summary,
  tableFor,
} from "../src/core/jpeginfo.js";

/* ---------- 拼一张最小 JPEG ---------- */

const seg = (marker, body) => {
  const len = body.length + 2;
  return [0xff, marker, (len >> 8) & 0xff, len & 0xff, ...body];
};

/** DQT 段：把栅格顺序的表按 zigzag 摆回去 */
function dqtBody(tables) {
  const body = [];
  for (const { id, raster, precision = 0 } of tables) {
    body.push((precision << 4) | id);
    for (let k = 0; k < 64; k += 1) {
      const v = raster[ZIGZAG[k]];
      if (precision) body.push((v >> 8) & 0xff, v & 0xff);
      else body.push(v & 0xff);
    }
  }
  return body;
}

/** SOF0/SOF2：宽高 + 组件采样因子 */
function sofBody({ w, h, progressive = false, comps = [{ id: 1, h: 2, v: 2, tq: 0 }, { id: 2, h: 1, v: 1, tq: 1 }, { id: 3, h: 1, v: 1, tq: 1 }] }) {
  const body = [8, (h >> 8) & 0xff, h & 0xff, (w >> 8) & 0xff, w & 0xff, comps.length];
  for (const c of comps) body.push(c.id, (c.h << 4) | c.v, c.tq);
  return { body, marker: progressive ? 0xc2 : 0xc0 };
}

function makeJpeg({ w = 64, h = 48, progressive = false, comps, tables, dri = 0, scans = 1, apps = [], tail = [], comment = null } = {}) {
  const t = tables ?? [
    { id: 0, raster: tableFor(75, "luma") },
    { id: 1, raster: tableFor(75, "chroma") },
  ];
  const sof = sofBody({ w, h, progressive, comps });
  const bytes = [0xff, 0xd8];
  for (const a of apps) bytes.push(...seg(a.marker, a.body ?? []));
  if (comment) bytes.push(...seg(0xfe, [...comment].map((c) => c.charCodeAt(0))));
  bytes.push(...seg(0xdb, dqtBody(t)));
  bytes.push(...seg(sof.marker, sof.body));
  if (dri) bytes.push(...seg(0xdd, [(dri >> 8) & 0xff, dri & 0xff]));
  for (let s = 0; s < scans; s += 1) {
    bytes.push(...seg(0xda, [3, 1, 0x00, 2, 0x11, 3, 0x11, 0, 63, 0]));
    bytes.push(0x12, 0x34, 0x56); // 假装是熵编码数据（不带 0xFF）
  }
  bytes.push(0xff, 0xd9);
  bytes.push(...tail);
  return new Uint8Array(bytes);
}

/* ---------- 用例 ---------- */

test("不是 JPEG：不抛，如实说不是", () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const info = parseJpeg(png);
  assert.equal(info.isJpeg, false);
  assert.equal(info.tables.length, 0);
  const s = summary(png);
  assert.equal(s.quality, null);
  assert.match(s.verdict[0], /不是 JPEG/);
});

test("空输入与截断输入不抛", () => {
  assert.equal(parseJpeg(new Uint8Array(0)).isJpeg, false);
  const j = makeJpeg();
  const cut = j.slice(0, 12);
  const info = parseJpeg(cut);
  assert.equal(info.isJpeg, true);
  assert.equal(info.truncated, true);
});

test("读出宽高、组件、采样因子", () => {
  const info = parseJpeg(makeJpeg({ w: 320, h: 240 }));
  assert.equal(info.width, 320);
  assert.equal(info.height, 240);
  assert.equal(info.components.length, 3);
  assert.deepEqual(info.components[0], { id: 1, h: 2, v: 2, tq: 0 });
  assert.equal(info.progressive, false);
});

test("渐进式认得出来", () => {
  const info = parseJpeg(makeJpeg({ progressive: true }));
  assert.equal(info.progressive, true);
  assert.equal(info.frameMarker, 0xc2);
});

test("两张量化表都在，且 zigzag 已摆回栅格", () => {
  const luma = tableFor(75, "luma");
  const chroma = tableFor(75, "chroma");
  const info = parseJpeg(makeJpeg({ tables: [{ id: 0, raster: luma }, { id: 1, raster: chroma }] }));
  assert.equal(info.tables.length, 2);
  assert.deepEqual(info.tables[0].raster, luma);
  assert.deepEqual(info.tables[1].raster, chroma);
  // 用 q50（= IJG 原表）做结构核对：栅格 (0,1)=11 与 (1,0)=12 是不同的数，
  // 摆错 zigzag 就会读到对方，一测就露。
  const q50 = tableFor(50, "luma");
  const flat = parseJpeg(makeJpeg({ tables: [{ id: 0, raster: q50 }] }));
  assert.equal(q50[1], 11);
  assert.equal(q50[8], 12);
  assert.equal(flat.tables[0].values[1], q50[1], "文件第 2 个数 = 栅格 (0,1)");
  assert.equal(flat.tables[0].values[2], q50[8], "文件第 3 个数 = 栅格 (1,0)");
  assert.equal(flat.tables[0].values[3], q50[16], "文件第 4 个数 = 栅格 (2,0)");
});

test("16 位精度的量化表也读得出来", () => {
  const raster = tableFor(90, "luma").map((v) => v * 3);
  const info = parseJpeg(makeJpeg({ tables: [{ id: 0, raster, precision: 1 }] }));
  assert.equal(info.tables[0].precision, 16);
  assert.deepEqual(info.tables[0].raster, raster);
});

test("质量反推：标准表 q30/50/75/95 都能回到原值", () => {
  for (const q of [30, 50, 75, 95]) {
    const got = estimateQuality(tableFor(q, "luma"));
    assert.equal(got.quality, q, `q${q} 反推成 q${got.quality}`);
    assert.equal(got.kind, "luma");
    assert.equal(got.error, 0, "标准表残差必须是 0");
  }
  for (const q of [40, 60, 88]) {
    const got = estimateQuality(tableFor(q, "chroma"));
    assert.equal(got.quality, q);
    assert.equal(got.kind, "chroma");
  }
});

test("质量反推：全 1 的表是最高质量，全 255 是最低", () => {
  assert.equal(estimateQuality(new Array(64).fill(1)).quality, 100);
  assert.equal(estimateQuality(new Array(64).fill(255)).quality, 1);
});

test("质量反推：自定义表给出残差，不假装精确", () => {
  const custom = STD_LUMA.map((v, i) => ((v * 7 + i * 13) % 200) + 1);
  const got = estimateQuality(custom);
  assert.ok(got.error > 1.5, `残差 ${got.error} 应当偏大`);
  assert.ok(got.quality >= 1 && got.quality <= 100);
});

test("scaleOf：q<50 与 q>=50 两段", () => {
  assert.equal(scaleOf(50), 100);
  assert.equal(scaleOf(75), 50);
  assert.equal(scaleOf(100), 0);
  assert.equal(scaleOf(25), 200);
  assert.equal(scaleOf(1), 5000);
});

test("tableFor 与标准表在 q50 处相等", () => {
  assert.deepEqual(tableFor(50, "luma"), STD_LUMA);
  assert.deepEqual(tableFor(50, "chroma"), STD_CHROMA);
});

test("采样因子说人话", () => {
  assert.match(subsampling([{ id: 1, h: 2, v: 2 }, { id: 2, h: 1, v: 1 }]), /4:2:0/);
  assert.match(subsampling([{ id: 1, h: 2, v: 1 }, { id: 2, h: 1, v: 1 }]), /4:2:2/);
  assert.match(subsampling([{ id: 1, h: 1, v: 1 }, { id: 2, h: 1, v: 1 }]), /4:4:4/);
  assert.match(subsampling([{ id: 1, h: 4, v: 1 }, { id: 2, h: 1, v: 1 }]), /4:1:1/);
  assert.equal(subsampling([{ id: 1, h: 1, v: 1 }]), "单通道");
  assert.equal(subsampling([]), "未知");
});

test("重启间隔与扫描段数", () => {
  const info = parseJpeg(makeJpeg({ dri: 17, scans: 3 }));
  assert.equal(info.restartInterval, 17);
  assert.equal(info.scans, 3);
});

test("APP 段：Exif / ICC / Adobe / 注释", () => {
  const info = parseJpeg(
    makeJpeg({
      apps: [
        { marker: 0xe0, body: [..."JFIF\0"].map((c) => c.charCodeAt(0)) },
        { marker: 0xe1, body: [..."Exif\0\0"].map((c) => c.charCodeAt(0)) },
        { marker: 0xe2, body: [1, 2, 3] },
        { marker: 0xee, body: [0, 0] },
      ],
      comment: "hello",
    }),
  );
  assert.equal(info.apps.length, 4);
  assert.equal(info.hasExif, true);
  assert.equal(info.hasIcc, true);
  assert.equal(info.hasAdobe, true);
  assert.deepEqual(info.comments, ["hello"]);
});

test("EOI 之后的附加数据要数出来", () => {
  const info = parseJpeg(makeJpeg({ tail: [1, 2, 3, 4, 5] }));
  assert.ok(info.eoiAt > 0);
  assert.equal(info.trailing, 5);
  assert.ok(summary(makeJpeg({ tail: [9, 9] })).verdict.some((s) => /附加数据/.test(s)));
});

test("汇总：q75 的 4:2:0 基线图", () => {
  const s = summary(makeJpeg({ w: 800, h: 600 }));
  assert.equal(s.quality.luma.quality, 75);
  assert.equal(s.quality.chroma.quality, 75);
  assert.match(s.sampling, /4:2:0/);
  assert.ok(s.verdict.some((v) => /q75/.test(v)));
  assert.ok(s.verdict.some((v) => /4:2:0/.test(v)));
});

test("MARKERS 里常见段都有名字", () => {
  for (const m of [0xc0, 0xc2, 0xc4, 0xdb, 0xdd, 0xda, 0xfe]) assert.ok(MARKERS[m], `0x${m.toString(16)}`);
});

test("性能：4 MB 段数据在 50 ms 内走完", () => {
  const j = makeJpeg();
  const big = new Uint8Array(j.length + 4 * 1024 * 1024);
  big.set(j);
  // 把 EOI 之后填满非 0xFF 的字节，模拟大文件尾部
  const t0 = performance.now();
  const info = parseJpeg(big);
  const ms = performance.now() - t0;
  assert.equal(info.isJpeg, true);
  assert.ok(ms < 50, `${ms.toFixed(0)}ms 太慢`);
});
