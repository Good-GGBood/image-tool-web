import { test } from "node:test";
import assert from "node:assert/strict";
import { createZip } from "../src/core/zip.js";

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
