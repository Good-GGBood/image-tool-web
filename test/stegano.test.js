import { test } from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT,
  HEADER_BITS,
  MAGIC,
  MAX_PLANES,
  MAX_TEXT_BYTES,
  MIN_PLANES,
  byteLengthOf,
  capacityOf,
  checksum,
  embed,
  extract,
  isIdentity,
  normalize,
  walkOf,
} from "../src/core/stegano.js";

function image(w, h, fill = 128) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    d[i * 4] = fill;
    d[i * 4 + 1] = fill;
    d[i * 4 + 2] = fill;
    d[i * 4 + 3] = 255;
  }
  return d;
}

/** 有内容的图：渐变 + 噪点，最低位各自不同，才能验证「写进去的位真的生效」。 */
function textured(w, h) {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      d[i] = (x * 7 + y * 3) & 0xff;
      d[i + 1] = (x * 5 + y * 11) & 0xff;
      d[i + 2] = (x * 13 + y * 2) & 0xff;
      d[i + 3] = 255;
    }
  }
  return d;
}

function maxDiff(a, b) {
  let m = 0;
  for (let i = 0; i < a.length; i++) {
    if (i % 4 === 3) continue;
    const d = Math.abs(a[i] - b[i]);
    if (d > m) m = d;
  }
  return m;
}

test("normalize 把参数夹回范围", () => {
  const o = normalize({ text: "abc", planes: 99, seed: -5 });
  assert.equal(o.planes, MAX_PLANES);
  assert.equal(o.seed, 0);
  assert.equal(normalize({ planes: -3 }).planes, MIN_PLANES);
});

test("空串与 null 回落到默认值", () => {
  assert.equal(normalize({ planes: "", seed: "" }).planes, DEFAULT.planes);
  assert.equal(normalize(null).planes, DEFAULT.planes);
  assert.equal(normalize(null).text, "");
});

test("不传参等于默认值", () => {
  const o = normalize();
  assert.deepEqual(o, { text: "", planes: 1, seed: DEFAULT.seed });
});

test("isIdentity 只在没有文字时为真", () => {
  assert.equal(isIdentity(null), true);
  assert.equal(isIdentity({}), true);
  assert.equal(isIdentity({ text: "" }), true);
  assert.equal(isIdentity({ text: "x" }), false);
});

test("capacityOf 随位平面线性增长", () => {
  const a = capacityOf(100, 100, 1);
  const b = capacityOf(100, 100, 2);
  assert.ok(b > a * 1.9 && b < a * 2.1, `${a} ${b}`);
  assert.equal(a, Math.floor((100 * 100 * 3 - HEADER_BITS) / 8));
});

test("capacityOf 对极小图给出 0 或负数时夹到 0", () => {
  assert.equal(capacityOf(1, 1, 1), 0);
  assert.equal(capacityOf(0, 0, 1), 0);
});

test("checksum 同样的字节给同样的值，动一个字节就变", () => {
  const a = new Uint8Array([1, 2, 3]);
  const b = new Uint8Array([1, 2, 4]);
  assert.equal(checksum(a), checksum(new Uint8Array([1, 2, 3])));
  assert.notEqual(checksum(a), checksum(b));
});

test("byteLengthOf 按 UTF-8 数字节，不是数字符", () => {
  assert.equal(byteLengthOf("abc"), 3);
  assert.equal(byteLengthOf("中"), 3);
  assert.equal(byteLengthOf(""), 0);
});

test("walkOf 真的走遍每一个下标", () => {
  const order = walkOf(97, 7);
  const seen = new Set(order);
  assert.equal(seen.size, 97);
  assert.equal(Math.min(...seen), 0);
  assert.equal(Math.max(...seen), 96);
});

test("walkOf 在总数与步长不互质时也能走全", () => {
  for (const count of [64, 96, 120, 250, 512]) {
    const order = walkOf(count, 4);
    assert.equal(new Set(order).size, count, `count ${count}`);
  }
});

test("walkOf 空输入返回空数组", () => {
  assert.equal(walkOf(0, 3).length, 0);
  assert.equal(walkOf(-5, 3).length, 0);
});

test("强度为空时一个字节都不改", () => {
  const d = textured(32, 32);
  const before = d.slice(0);
  const res = embed(d, 32, 32, { text: "" });
  assert.equal(res.ok, false);
  assert.equal(res.status, "empty");
  assert.equal(maxDiff(d, before), 0);
});

test("藏进去能原样读出来", () => {
  const d = textured(64, 64);
  const res = embed(d, 64, 64, { text: "photo by 小码酱" });
  assert.equal(res.ok, true);
  assert.equal(res.status, "ok");
  const back = extract(d, 64, 64, {});
  assert.equal(back.status, "ok");
  assert.equal(back.text, "photo by 小码酱");
});

test("改动不超过最低位：最大差 1", () => {
  const d = textured(64, 64);
  const before = d.slice(0);
  embed(d, 64, 64, { text: "xyz" });
  assert.ok(maxDiff(d, before) <= 1);
});

test("alpha 一个字节都不动", () => {
  const d = textured(40, 40);
  const before = d.slice(0);
  embed(d, 40, 40, { text: "abc" });
  for (let i = 3; i < d.length; i += 4) assert.equal(d[i], before[i]);
});

test("没藏字的图读出来是 nomagic，不是乱码", () => {
  const d = textured(64, 64);
  const res = extract(d, 64, 64, {});
  assert.equal(res.status, "nomagic");
  assert.equal(res.text, "");
});

test("纯色图也能藏能读", () => {
  const d = image(48, 48, 200);
  embed(d, 48, 48, { text: "flat" });
  assert.equal(extract(d, 48, 48, {}).text, "flat");
});

test("写不下就一个字都不写", () => {
  const d = image(8, 8, 90);
  const before = d.slice(0);
  const res = embed(d, 8, 8, { text: "this will never fit in such a tiny image" });
  assert.equal(res.ok, false);
  assert.equal(res.status, "over");
  assert.equal(maxDiff(d, before), 0);
});

test("容量边界：刚好塞满能成功，再多一字节就失败", () => {
  const w = 20;
  const h = 20;
  const cap = capacityOf(w, h, 1);
  const d = image(w, h, 128);
  assert.equal(embed(d, w, h, { text: "a".repeat(cap) }).ok, true);

  const d2 = image(w, h, 128);
  assert.equal(embed(d2, w, h, { text: "a".repeat(cap + 1) }).status, "over");
});

test("位平面越多容量越大，且都能读回来", () => {
  const w = 24;
  const h = 24;
  const text = "layers";
  for (const planes of [1, 2, 3]) {
    const d = image(w, h, 140);
    const res = embed(d, w, h, { text, planes });
    assert.equal(res.ok, true, `planes ${planes}`);
    const back = extract(d, w, h, { planes });
    assert.equal(back.text, text, `planes ${planes}`);
  }
});

test("seed 不同走位不同，但都能读回来", () => {
  const a = image(32, 32, 100);
  const b = image(32, 32, 100);
  embed(a, 32, 32, { text: "hi", seed: 1 });
  embed(b, 32, 32, { text: "hi", seed: 999 });
  assert.notEqual(maxDiff(a, b), 0);
  assert.equal(extract(a, 32, 32, { seed: 1 }).text, "hi");
  assert.equal(extract(b, 32, 32, { seed: 999 }).text, "hi");
});

test("seed 不对读不出来（但不会崩）", () => {
  const d = image(32, 32, 100);
  embed(d, 32, 32, { text: "secret", seed: 3 });
  const bad = extract(d, 32, 32, { seed: 4 });
  assert.notEqual(bad.status, "ok");
  assert.equal(bad.text, "");
});

test("改坏一个最低位就校验失败，不会读出半截文字", () => {
  const d = image(32, 32, 100);
  embed(d, 32, 32, { text: "checksum me" });
  // 走位铺满整张图，随手挑一个像素未必用过 —— 必须按同一条走位挑正文里的一位。
  const order = walkOf(32 * 32, DEFAULT.seed);
  const slot = HEADER_BITS + 3;
  d[order[Math.floor(slot / 3)] * 4 + (slot % 3)] ^= 1;
  const res = extract(d, 32, 32, {});
  assert.ok(res.status === "badcrc" || res.status === "short", res.status);
  assert.equal(res.text, "");
});

test("超长文字直接拒绝，不写半截", () => {
  const d = image(16, 16, 80);
  const before = d.slice(0);
  const res = embed(d, 16, 16, { text: "x".repeat(MAX_TEXT_BYTES + 1) });
  assert.equal(res.ok, false);
  assert.equal(res.status, "toolong");
  assert.equal(maxDiff(d, before), 0);
});

test("两次写同样的内容得到同样的像素", () => {
  const a = image(32, 32, 120);
  const b = image(32, 32, 120);
  embed(a, 32, 32, { text: "same" });
  embed(b, 32, 32, { text: "same" });
  assert.equal(maxDiff(a, b), 0);
});

test("空图与 1×1 不崩", () => {
  const tiny = image(1, 1, 128);
  assert.equal(embed(tiny, 1, 1, { text: "a" }).ok, false);
  assert.equal(extract(tiny, 1, 1, {}).status, "empty");
  assert.equal(extract(new Uint8ClampedArray(0), 0, 0, {}).status, "empty");
});

test("返回值带 capacity 与 used", () => {
  const d = image(40, 40, 110);
  const res = embed(d, 40, 40, { text: "abcdef" });
  assert.equal(res.used, 6);
  assert.equal(res.capacity, capacityOf(40, 40, 1));
  assert.ok(res.pixels > 0);
});

test("MAGIC 与头部长度常量自洽", () => {
  assert.equal(MAGIC, 0x494d4731);
  assert.equal(HEADER_BITS, 32 + 16 + 32);
});

test("透明和半透明像素不写入，Canvas 舍入后仍能读回", () => {
  for (const planes of [1, 2, 3]) {
    const d = textured(64, 32);
    for (let i = 3; i < d.length; i += 8) d[i] = i % 16 === 3 ? 0 : 127;
    const before = d.slice();
    const opts = { text: "签名 Studio 2026", planes, seed: 7 };
    const res = embed(d, 64, 32, opts);
    assert.equal(res.capacity, capacityOf(32, 32, planes));
    assert.ok(res.ok);
    for (let i = 0; i < d.length; i += 8) {
      assert.deepEqual(d.subarray(i, i + 4), before.subarray(i, i + 4));
      d.fill(0, i, i + 3);
    }
    assert.equal(extract(d, 64, 32, opts).text, opts.text);
  }
});

test("不透明像素不足时不写半截，旧版已写入的位仍可读", () => {
  const d = textured(40, 40);
  d.fill(0, 16);
  const before = d.slice();
  assert.equal(embed(d, 40, 40, { text: "x" }).status, "over");
  assert.deepEqual(d, before);
  const old = textured(40, 40);
  embed(old, 40, 40, { text: "old" });
  old[DEFAULT.seed * 4 + 3] = 220;
  assert.equal(extract(old, 40, 40, {}).text, "old");
});
