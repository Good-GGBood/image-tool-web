// data URI 内嵌：编解码、往返、四种贴法壳子、体积账。
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT,
  KINDS,
  MIMES,
  base64From,
  bytesFromBase64,
  dataUriOf,
  overheadOf,
  parseDataUri,
  reportOf,
  snippetOf,
  uriBytes,
} from "../src/core/datauri.js";

const bytes = (...v) => new Uint8Array(v);

test("base64 编解码往返任意长度", () => {
  for (let n = 0; n <= 40; n += 1) {
    const src = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) src[i] = (i * 37 + 11) & 255;
    const b64 = base64From(src);
    const back = bytesFromBase64(b64);
    assert.deepEqual(Array.from(back), Array.from(src), `${n} 字节往返失败`);
  }
});

test("base64 对得上标准向量", () => {
  assert.equal(base64From(bytes()), "");
  assert.equal(base64From(bytes(0x66)), "Zg==");
  assert.equal(base64From(bytes(0x66, 0x6f)), "Zm8=");
  assert.equal(base64From(bytes(0x66, 0x6f, 0x6f)), "Zm9v");
  assert.equal(base64From(bytes(0x66, 0x6f, 0x6f, 0x62)), "Zm9vYg==");
  assert.equal(base64From(bytes(0x66, 0x6f, 0x6f, 0x62, 0x61)), "Zm9vYmE=");
  assert.equal(base64From(bytes(0x66, 0x6f, 0x6f, 0x62, 0x61, 0x72)), "Zm9vYmFy");
});

test("大输入不会爆栈（超过单次 fromCharCode 的量）", () => {
  const n = 300000;
  const src = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) src[i] = (i * 7) & 255;
  const b64 = base64From(src);
  assert.equal(b64.length, Math.ceil(n / 3) * 4);
  const back = bytesFromBase64(b64);
  assert.equal(back.length, n);
  assert.equal(back[0], 0);
  assert.equal(back[n - 1], ((n - 1) * 7) & 255);
});

test("解码能吃下行内空白与缺省的填充号", () => {
  assert.deepEqual(Array.from(bytesFromBase64("Zm9v\nYmFy")), Array.from(new TextEncoder().encode("foobar")));
  assert.deepEqual(Array.from(bytesFromBase64("Zg")), [0x66]);
  assert.deepEqual(Array.from(bytesFromBase64("  Zm8=  ")), [0x66, 0x6f]);
});

test("非法 base64 返回 null，不猜", () => {
  assert.equal(bytesFromBase64("Zm9v!!"), null);
  assert.equal(bytesFromBase64("Zm9vY"), null); // 长度 %4 === 1
  assert.equal(bytesFromBase64(null), null);
  assert.equal(bytesFromBase64(123), null);
});

test("dataUriOf 按格式给 mime", () => {
  assert.equal(dataUriOf(bytes(1, 2, 3), "png"), "data:image/png;base64,AQID");
  assert.equal(dataUriOf(bytes(1, 2, 3), "jpeg"), "data:image/jpeg;base64,AQID");
  assert.equal(dataUriOf(bytes(1, 2, 3), "webp"), "data:image/webp;base64,AQID");
  // 未知格式退回 png，不会编出个扫不出来的 mime
  assert.equal(dataUriOf(bytes(1, 2, 3), "bmp"), "data:image/png;base64,AQID");
  assert.deepEqual(Object.keys(MIMES).sort(), ["avif", "gif", "jpeg", "png", "webp"]);
});

test("parseDataUri 拆得出 mime 与字节", () => {
  const r = parseDataUri("data:image/webp;base64,AQID");
  assert.equal(r.mime, "image/webp");
  assert.equal(r.base64, "AQID");
  assert.deepEqual(Array.from(r.bytes), [1, 2, 3]);
});

test("parseDataUri 容忍 charset 之类的额外参数", () => {
  const r = parseDataUri("data:image/png;charset=utf-8;base64,AQID");
  assert.equal(r.mime, "image/png");
  assert.deepEqual(Array.from(r.bytes), [1, 2, 3]);
});

test("parseDataUri 不是 data URI 就给 null", () => {
  assert.equal(parseDataUri("https://example.com/a.png"), null);
  assert.equal(parseDataUri("data:image/png,AQID"), null); // 没有 base64 标记
  assert.equal(parseDataUri("data:image/png;base64,"), null); // 尾巴空的
  assert.equal(parseDataUri(""), null);
  assert.equal(parseDataUri(null), null);
});

test("往返：编成 URI 再拆回来字节一模一样", () => {
  const src = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 1, 2, 3, 255);
  const uri = dataUriOf(src, "png");
  const back = parseDataUri(uri);
  assert.equal(back.mime, "image/png");
  assert.deepEqual(Array.from(back.bytes), Array.from(src));
});

test("uriBytes 数的是字符数（ASCII 就等于字节数）", () => {
  const uri = dataUriOf(bytes(1, 2, 3), "png");
  assert.equal(uriBytes(uri), uri.length);
  assert.equal(uriBytes(null), 0);
});

test("overheadOf：base64 至少吃 4/3，加上前缀更多", () => {
  const raw = 3000;
  const uri = dataUriOf(new Uint8Array(raw), "png");
  const ratio = overheadOf(raw, uri);
  assert.ok(ratio > 1.33, `比值 ${ratio} 应大于 1.33`);
  assert.ok(ratio < 1.4, `比值 ${ratio} 应小于 1.4`);
  assert.equal(overheadOf(0, uri), 0);
});

test("snippetOf 四种壳子都对", () => {
  const uri = "data:image/png;base64,AQID";
  assert.equal(snippetOf(uri, "img", { alt: "封面" }), `<img src="${uri}" alt="封面">`);
  assert.equal(snippetOf(uri, "css"), `background-image: url("${uri}");`);
  assert.equal(snippetOf(uri, "js", { name: "cover" }), `const cover = "${uri}";`);
  assert.equal(snippetOf(uri, "md", { alt: "封面" }), `![封面](${uri})`);
  assert.deepEqual(KINDS.map(([k]) => k), ["img", "css", "js", "md"]);
});

test("snippetOf 会把引号与尖括号转义，不会把 HTML 撑破", () => {
  const uri = "data:image/png;base64,AQID";
  const html = snippetOf(uri, "img", { alt: '他说"你好"<b>' });
  assert.ok(!html.includes('"你好"'), "引号应被转义");
  assert.ok(html.includes("&quot;"));
  assert.ok(html.includes("&lt;b&gt;"));
});

test("snippetOf 遇到非法变量名退回 img", () => {
  const uri = "data:image/png;base64,AQID";
  assert.ok(snippetOf(uri, "js", { name: "my-cover" }).startsWith("const img ="));
  assert.ok(snippetOf(uri, "js", { name: "myCover" }).startsWith("const myCover ="));
});

test("snippetOf 空 URI 给空串", () => {
  assert.equal(snippetOf("", "img"), "");
  assert.equal(snippetOf(null, "css"), "");
});

test("reportOf 把字节账算全", () => {
  const raw = 1000;
  const uri = dataUriOf(new Uint8Array(raw), "png");
  const r = reportOf({ rawBytes: raw, uri, width: 800, height: 600 });
  assert.equal(r.rawBytes, raw);
  assert.equal(r.chars, uri.length);
  assert.equal(r.pixels, 480000);
  assert.ok(Math.abs(r.ratio - uri.length / raw) < 1e-9);

  // 没给尺寸就不瞎猜像素数
  assert.equal(reportOf({ rawBytes: 10, uri }).pixels, 0);
});
