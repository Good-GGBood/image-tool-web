// 检查工作台生成的 store ZIP，核对浏览器实际下载中的目录、文件名、偏移和 CRC。
import assert from "node:assert/strict";
import { crc32 } from "../src/core/metawrite.js";

export function zipEntries(zip) {
  const end = zip.length - 22;
  assert.equal(zip.readUInt32LE(end), 0x06054b50);
  const count = zip.readUInt16LE(end + 10);
  const start = zip.readUInt32LE(end + 16);
  assert.equal(zip.readUInt32LE(end + 12), end - start);
  let pos = start;
  let local = 0;
  const entries = [];
  for (let i = 0; i < count; i++) {
    assert.equal(zip.readUInt32LE(pos), 0x02014b50);
    assert.equal(zip.readUInt32LE(pos + 42), local);
    assert.equal(zip.readUInt32LE(local), 0x04034b50);
    assert.equal(zip.readUInt16LE(pos + 10), 0);
    assert.equal(zip.readUInt16LE(local + 8), 0);
    const length = zip.readUInt16LE(pos + 28);
    const name = zip.toString("utf8", pos + 46, pos + 46 + length);
    assert.equal(zip.readUInt16LE(local + 26), length);
    assert.equal(zip.toString("utf8", local + 30, local + 30 + length), name);
    const size = zip.readUInt32LE(pos + 20);
    assert.equal(zip.readUInt32LE(pos + 24), size);
    assert.equal(zip.readUInt32LE(local + 18), size);
    const offset = local + 30 + length + zip.readUInt16LE(local + 28);
    const data = zip.subarray(offset, offset + size);
    const crc = crc32(data);
    assert.equal(zip.readUInt32LE(local + 14), crc);
    assert.equal(zip.readUInt32LE(pos + 16), crc);
    entries.push({ name, data });
    local = offset + size;
    pos += 46 + length + zip.readUInt16LE(pos + 30) + zip.readUInt16LE(pos + 32);
  }
  assert.equal(pos, end);
  assert.equal(local, start);
  return entries;
}
