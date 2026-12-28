// EXIF 中的偏移以 TIFF 头为原点。重建时只复制保留字段的值，重新填写指针，
// 不在原文件上擦标签。这样未引用的旧字符串、缩略图和数据区填充不会跟着输出。
const WIDTH = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8];
const POINTERS = [["Exif", 0x8769], ["GPS", 0x8825]];
const ifdBytes = list => 2 + list.length * 12 + 4;

/** 仅供已扫描过的 EXIF 使用，start 和 end 不含 JPEG/PNG 包装。 */
export function rebuildTiff(bytes, start, end, retained) {
  if (!retained.length) return null;
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const little = bytes[start] === 0x49;
  const tables = { IFD0: [], Exif: [], GPS: [] };
  let extra = 0;
  for (const { ifd, tag, entry } of retained) {
    const type = data.getUint16(entry + 2, little);
    const count = data.getUint32(entry + 4, little);
    const size = WIDTH[type] * count;
    if (!size) continue;
    const at = size <= 4 ? entry + 8 : start + data.getUint32(entry + 8, little);
    if (at < start + 8 || at + size > end) continue;
    tables[ifd].push({ tag, type, count, value: bytes.subarray(at, at + size) });
    if (size > 4) extra += size + size % 2;
  }
  for (const [name, tag] of POINTERS) {
    if (tables[name].length) tables.IFD0.push({ tag, type: 4, count: 1, link: name });
  }
  if (!tables.IFD0.length) return null;

  const offsets = {};
  let cursor = 8;
  for (const [name, entries] of Object.entries(tables)) {
    if (!entries.length) continue;
    offsets[name] = cursor;
    cursor += ifdBytes(entries);
  }
  // 不为重复指向同一段内容的字段无限扩容。JPEG APP1 长度最多为 65535。
  const size = cursor + extra;
  if (size > 65527 || size > end - start + retained.length) {
    throw new Error("EXIF 字段过大，无法可靠保留，请使用图片信息面板移除整个 EXIF");
  }
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  const u16 = (at, value) => view.setUint16(at, value, little);
  const u32 = (at, value) => view.setUint32(at, value, little);
  out[0] = out[1] = little ? 0x49 : 0x4d;
  u16(2, 42);
  u32(4, 8);
  for (const [name, base] of Object.entries(offsets)) {
    const list = tables[name].sort((a, b) => a.tag - b.tag);
    u16(base, list.length);
    list.forEach(({ tag, type, count, value, link }, i) => {
      const p = base + 2 + i * 12;
      u16(p, tag);
      u16(p + 2, type);
      u32(p + 4, count);
      if (link) u32(p + 8, offsets[link]);
      else if (value.length <= 4) out.set(value, p + 8);
      else {
        u32(p + 8, cursor);
        out.set(value, cursor);
        cursor += value.length + value.length % 2;
      }
    });
  }
  return out;
}
