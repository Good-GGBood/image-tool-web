import test from "node:test";
import assert from "node:assert/strict";

import { buildIco, readIco, SIZES } from "../src/core/ico.js";

const png = (n) => new Uint8Array(Array.from({ length: n }, (_, i) => (i * 7 + 13) & 0xff));

test("ico: 目录项写在头部之后，图片紧跟着目录表", () => {
	const a = png(20);
	const b = png(40);
	const ico = buildIco([
		{ width: 16, height: 16, png: a },
		{ width: 32, height: 32, png: b },
	]);

	const view = new DataView(ico.buffer);
	assert.equal(view.getUint16(0, true), 0);
	assert.equal(view.getUint16(2, true), 1, "type 1 = icon");
	assert.equal(view.getUint16(4, true), 2, "两个目录项");

	assert.equal(ico.byteLength, 6 + 32 + 60);
});

test("ico: 偏移量递增，第一张紧跟目录表末尾", () => {
	const ico = buildIco([
		{ width: 16, height: 16, png: png(20) },
		{ width: 48, height: 48, png: png(40) },
	]);
	const entries = readIco(ico);

	assert.deepEqual(entries.map((e) => e.offset), [38, 58]);
	assert.deepEqual(entries.map((e) => e.length), [20, 40]);
	assert.deepEqual(entries.map((e) => e.bits), [32, 32]);
});

test("ico: 拒绝目录无法表达的尺寸和空数据", () => {
	for (const size of [0, 1.5, 257, 512]) {
		assert.throws(() => buildIco([{ width: size, height: size, png: png(8) }]), /宽高/);
	}
	assert.throws(() => buildIco([{ width: 32, height: 32, png: png(0) }]), /PNG/);
});

test("ico: 256 用 0 表示（1 字节存不下 256）", () => {
	const ico = buildIco([
		{ width: 256, height: 256, png: png(8) },
		{ width: 64, height: 64, png: png(8) },
	]);
	assert.equal(ico[6], 0, "256 -> 0");
	assert.equal(ico[7], 0);
	assert.equal(ico[6 + 16], 64);

	const entries = readIco(ico);
	assert.equal(entries[0].width, 256, "读回来还原成 256");
	assert.equal(entries[1].width, 64);
});

test("ico: 图片字节原样落在偏移位置", () => {
	const a = png(24);
	const ico = buildIco([{ width: 16, height: 16, png: a }]);
	const [entry] = readIco(ico);
	assert.deepEqual(Array.from(ico.slice(entry.offset, entry.offset + 24)), Array.from(a));
});

test("ico: 空数组报错而不是产出坏文件", () => {
	assert.throws(() => buildIco([]), /至少要有一张图/);
});

test("ico: 默认尺寸都是合法边长", () => {
	assert.deepEqual(SIZES, [16, 24, 32, 48, 64, 128, 256]);
	const sorted = [...SIZES].sort((x, y) => x - y);
	assert.deepEqual(SIZES, sorted, "尺寸从小到大");
});
