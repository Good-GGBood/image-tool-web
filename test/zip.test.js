import { test } from "node:test";
import assert from "node:assert/strict";
import { createZip, zipNames } from "../src/core/zip.js";

/** 从 ZIP 字节里把条目取回来（只支持 store 方法，够验证用） */
async function unzipAll(blob) {
  const buf = new Uint8Array(await blob.arrayBuffer());
  const view = new DataView(buf.buffer);

  // 从尾部找 EOCD
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  assert.ok(eocd >= 0, "找不到 EOCD");

  const count = view.getUint16(eocd + 10, true);
  const cdOffset = view.getUint32(eocd + 16, true);

  const out = [];
  let p = cdOffset;
  for (let i = 0; i < count; i++) {
    assert.equal(view.getUint32(p, true), 0x02014b50, "中央目录签名不对");
    const nameLen = view.getUint16(p + 28, true);
    const name = new TextDecoder().decode(buf.subarray(p + 46, p + 46 + nameLen));
    const localOffset = view.getUint32(p + 42, true);

    assert.equal(view.getUint32(localOffset, true), 0x04034b50, "local header 签名不对");
    const lNameLen = view.getUint16(localOffset + 26, true);
    assert.equal(new TextDecoder().decode(buf.subarray(localOffset + 30, localOffset + 30 + lNameLen)), name);
    assert.equal(view.getUint32(localOffset + 14, true), view.getUint32(p + 16, true));
    const lExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const size = view.getUint32(localOffset + 18, true);
    out.push({ name, bytes: buf.subarray(dataStart, dataStart + size) });

    p += 46 + nameLen + view.getUint16(p + 30, true) + view.getUint16(p + 32, true);
  }
  return out;
}

test("zip: 单文件往返，内容不变", async () => {
  const payload = new Uint8Array([1, 2, 3, 4, 5]);
  const zip = await createZip([{ name: "a.bin", blob: new Blob([payload]) }]);
  const got = await unzipAll(zip);
  assert.equal(got.length, 1);
  assert.equal(got[0].name, "a.bin");
  assert.deepEqual([...got[0].bytes], [1, 2, 3, 4, 5]);
});

test("zip: 多文件顺序与名字正确", async () => {
  const zip = await createZip([
    { name: "one.png", blob: new Blob([new Uint8Array([9])]) },
    { name: "two.webp", blob: new Blob([new Uint8Array([8, 8])]) },
    { name: "三.jpg", blob: new Blob([new Uint8Array([7, 7, 7])]) },
  ]);
  const got = await unzipAll(zip);
  assert.deepEqual(
    got.map((e) => e.name),
    ["one.png", "two.webp", "三.jpg"],
  );
  assert.deepEqual([...got[2].bytes], [7, 7, 7]);
});

test("zip: crc32 写入正确（用空文件校验固定值）", async () => {
  const zip = await createZip([{ name: "empty.bin", blob: new Blob([new Uint8Array(0)]) }]);
  const buf = new Uint8Array(await zip.arrayBuffer());
  const view = new DataView(buf.buffer);
  // local header 在偏移 0，crc 在偏移 14；空内容的 crc32 是 0
  assert.equal(view.getUint32(14, true), 0);
  const got = await unzipAll(zip);
  assert.equal(got[0].bytes.length, 0);
});

test("zip: 内容变化会改变 crc", async () => {
  const a = await createZip([{ name: "x.bin", blob: new Blob([new Uint8Array([1])]) }]);
  const b = await createZip([{ name: "x.bin", blob: new Blob([new Uint8Array([2])]) }]);
  const ca = new DataView(await a.arrayBuffer()).getUint32(14, true);
  const cb = new DataView(await b.arrayBuffer()).getUint32(14, true);
  assert.notEqual(ca, cb);
});

test("zip: 声明为 application/zip", async () => {
  const zip = await createZip([{ name: "a.bin", blob: new Blob([new Uint8Array([1])]) }]);
  assert.equal(zip.type, "application/zip");
});

test("zip: 处理名字连环冲突、大小写、不同 Unicode 形式，保持字节和顺序", async () => {
  const names = ["a.png", "a-2.png", "a-3.png", "a.png", "A.PNG", "é.png", "e\u0301.png"];
  const result = await unzipAll(await createZip(names.map((name, i) => ({ name, blob: new Blob([String(i)]) }))));
  assert.deepEqual(result.map(x => x.name), ["a.png", "a-2.png", "a-3.png", "a-4.png", "A-5.PNG", "é.png", "é-2.png"]);
  result.forEach((entry, i) => assert.equal(new TextDecoder().decode(entry.bytes), String(i)));
});

test("zip: 平铺、处理不可用名称、按 UTF-8 字节缩短名字并保留后缀", () => {
  const long = "🙂照片".repeat(60) + ".webp";
  const names = zipNames(["dir/one.jpg", "dir\\two.jpg", "A:B*.jpg", "CON.png", "...", long, long]);
  assert.deepEqual(names.slice(0, 5), ["one.jpg", "two.jpg", "A_B_.jpg", "_CON.png", "image"]);
  assert.equal(new Set(names).size, names.length);
  for (const name of names.slice(5)) {
    assert.ok(new TextEncoder().encode(name).length <= 255);
    assert.ok(name.endsWith(".webp"));
    assert.ok(name.isWellFormed());
  }
});

test("zip: 跨块 CRC32 与完整读入一致，不复制整份大文件", async () => {
  const data = new Uint8Array(1024 * 1024 + 17).fill(65);
  const blob = new Blob([data]);
  blob.arrayBuffer = () => { throw new Error("不应一次读入整个文件"); };
  const zip = await createZip([{ name: "data.bin", blob }]);
  const bytes = new DataView(await zip.slice(0, 30).arrayBuffer());
  // 用 zlib 独立计算的固定值，兼容尚未提供 zlib.crc32 的 Node 20。
  assert.equal(bytes.getUint32(14, true), 0x3bf6c758);
  assert.deepEqual((await unzipAll(zip))[0].bytes, data);
});

test("zip: 打包可以中止，过大时在读取之前拒绝", async () => {
  await assert.rejects(createZip([], { signal: AbortSignal.abort() }), { name: "AbortError" });
  await assert.rejects(createZip(new Array(0xffff)), /文件数/);
  await assert.rejects(createZip([{ name: "huge", blob: { size: 0xffffffff - 32 } }]), /4 GiB/);
});

test("zip: 按最终写入的 UTF-8 名字判重，包括非配对代理项", async () => {
  const raw = ["a\ud800.webp", "a\udc00.webp", "a�.webp"];
  const files = await unzipAll(await createZip(raw.map(name => ({ name, blob: new Blob() }))));
  assert.deepEqual(files.map(f => f.name), ["a�.webp", "a�-2.webp", "a�-3.webp"]);
});

test("zip: 不同的长文件名在截短后冲突，仍连续编号并避开已占用的后缀", () => {
  const prefix = "长".repeat(84);
  const files = Array.from({ length: 128 }, (_, i) => prefix + i + ".png");
  const taken = "长".repeat(83) + "-3.PNG";
  const names = zipNames([taken, ...files]);
  assert.equal(names[0], taken);
  assert.equal(names[1], "长".repeat(83) + ".png");
  assert.ok(names[2].endsWith("-2.png"));
  assert.ok(names[3].endsWith("-4.png"));
  assert.ok(names.at(-1).endsWith("-129.png"));
  assert.ok(names.every(name => Buffer.byteLength(name) <= 255));
  assert.equal(new Set(names.map(n => n.toUpperCase())).size, names.length);
});