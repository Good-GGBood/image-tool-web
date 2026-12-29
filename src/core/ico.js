// ICO 生成。.ico 就是一个目录表 + 若干张图，Windows Vista 之后目录项里可以直接塞 PNG，
// 所以这里不必自己写 BMP/AND 掩码 —— 每档尺寸编一张 PNG 就够了。
//
// 目录项 16 字节，宽度/高度用 1 字节存，0 表示 256（256 塞不进 1 字节）。

export const SIZES = [16, 24, 32, 48, 64, 128, 256];

export const DEFAULT = { sizes: [16, 32, 48, 256] };

function u16(view, at, value) {
	view.setUint16(at, value, true);
}

function u32(view, at, value) {
	view.setUint32(at, value, true);
}

/**
 * 把已编码好的 PNG 拼成 ICO 字节。
 * @param {{width:number, height:number, png:Uint8Array}[]} entries
 */
export function buildIco(entries) {
	if (!entries.length) throw new Error("至少要有一张图");

	if (entries.length > 65535) throw new RangeError("ICO 目录项过多");
	for (const { width, height, png } of entries) {
		if (![width, height].every(n => Number.isInteger(n) && n >= 1 && n <= 256)) {
			throw new RangeError("ICO 图标宽高应在 1 到 256 之间");
		}
		if (!(png instanceof Uint8Array) || !png.length) throw new Error("缺少图标 PNG 数据");
	}
	const header = 6;
	const dir = 16 * entries.length;
	let offset = header + dir;
	const total = offset + entries.reduce((sum, e) => sum + e.png.byteLength, 0);

	if (total > 0xffffffff) throw new RangeError("ICO 文件过大");
	const buffer = new ArrayBuffer(total);
	const view = new DataView(buffer);
	const bytes = new Uint8Array(buffer);

	u16(view, 0, 0); // reserved
	u16(view, 2, 1); // 1 = icon
	u16(view, 4, entries.length);

	entries.forEach((entry, i) => {
		const at = header + i * 16;
		bytes[at] = entry.width >= 256 ? 0 : entry.width;
		bytes[at + 1] = entry.height >= 256 ? 0 : entry.height;
		bytes[at + 2] = 0; // 调色板色数，真彩图为 0
		bytes[at + 3] = 0; // reserved
		u16(view, at + 4, 1); // color planes
		u16(view, at + 6, 32); // bits per pixel
		u32(view, at + 8, entry.png.byteLength);
		u32(view, at + 12, offset);
		bytes.set(entry.png, offset);
		offset += entry.png.byteLength;
	});

	return bytes;
}

/**
 * 读回 ICO 的目录表，测试与调试用。
 * @param {Uint8Array} bytes
 */
export function readIco(bytes) {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const count = view.getUint16(4, true);
	const entries = [];
	for (let i = 0; i < count; i++) {
		const at = 6 + i * 16;
		entries.push({
			width: bytes[at] || 256,
			height: bytes[at + 1] || 256,
			bits: view.getUint16(at + 6, true),
			length: view.getUint32(at + 8, true),
			offset: view.getUint32(at + 12, true),
		});
	}
	return entries;
}
