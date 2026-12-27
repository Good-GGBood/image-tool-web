// 条码识别：把「条形码」面板编出来的码重新读回来。
// 夹具是解析式的：给定模块串和模块宽，直接算每个像素该黑该白（斜着放就超采样）。
// 所以这一整个文件就是一条闭环 —— 编码用生产的 `barcode.js`，解码用生产的
// `barcoderead.js`，中间那段「像素」是可推导的。

import { test } from "node:test";
import assert from "node:assert/strict";

import { encodeBars } from "../src/core/barcode.js";
import {
  ANGLES,
  C128,
  EAN_L,
  EAN_R,
  decodeCode128From,
  decodeEan13From,
  decodeRuns,
  describe,
  eanCheckDigit,
  otsuThreshold,
  readBarcode,
  runsOf,
  sampleLine,
  toGray,
} from "../src/core/barcoderead.js";

// ---------------------------------------------------------------- 夹具

/**
 * 把模块串画成一张 RGBA 图。
 * @param {string} bits
 * @param {{module?:number, margin?:number, barH?:number, w?:number, h?:number,
 *          angle?:number, dx?:number, dy?:number, light?:number, dark?:number,
 *          gradient?:number, blur?:number, noise?:number, seed?:number}} [opts]
 */
/** 只扫 0° 的便宜档：不测角度的用例都用它，省掉 17/18 的采样。 */
const FLAT = { angles: [0] };

function render(bits, opts = {}) {
  const module = opts.module ?? 4;
  const margin = opts.margin ?? 12;
  const barH = opts.barH ?? Math.round(module * 14);
  const angle = opts.angle ?? 0;
  const dark = opts.dark ?? 20;
  const light = opts.light ?? 240;
  const gradient = opts.gradient ?? 0;
  const noise = opts.noise ?? 0;
  const blur = opts.blur ?? 0;

  const codeW = bits.length * module;
  const codeH = barH;
  const bodyW = codeW + margin * 2;
  const bodyH = codeH + margin * 2;
  const rad = (angle * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const rotated = Math.abs(angle % 360) > 1e-9;
  const w = opts.w ?? Math.round(rotated ? bodyW * Math.abs(cos) + bodyH * Math.abs(sin) : bodyW);
  const h = opts.h ?? Math.round(rotated ? bodyW * Math.abs(sin) + bodyH * Math.abs(cos) : bodyH);
  const dx = opts.dx ?? Math.round((w - codeW) / 2);
  const dy = opts.dy ?? Math.round((h - codeH) / 2);

  /** 码自身的坐标（x 沿模块方向，y 沿条方向）处的颜色 */
  const at = (cx, cy) => {
    // 把目标图坐标转回码自身坐标（绕码中心旋转）
    const mx = (dx + codeW / 2);
    const my = (dy + codeH / 2);
    const tx = cx - mx;
    const ty = cy - my;
    const u = tx * cos + ty * sin + codeW / 2;
    const v = -tx * sin + ty * cos + codeH / 2;
    if (u < 0 || v < 0 || u >= codeW || v >= codeH) return light;
    const k = Math.floor(u / module);
    let val = bits[k] === "1" ? dark : light;
    if (gradient) {
      // 横向照度不均：左暗右亮
      const g = gradient * (cx / (w - 1) - 0.5) * 2;
      val = Math.max(0, Math.min(255, val + g));
    } else if (light !== 240 || dark !== 20) {
      val = Math.max(0, Math.min(255, val));
    }
    return val;
  };

  const gray = new Float32Array(w * h);
  const ss = rotated ? 3 : 1; // 斜放时超采样，免得锯齿把条切成碎段
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let sum = 0;
      for (let sy = 0; sy < ss; sy += 1) {
        for (let sx = 0; sx < ss; sx += 1) {
          sum += at(x + (sx + 0.5) / ss, y + (sy + 0.5) / ss);
        }
      }
      gray[y * w + x] = sum / (ss * ss);
    }
  }

  if (blur > 0) {
    const box = (src, r) => {
      const tmp = new Float32Array(w * h);
      const dst = new Float32Array(w * h);
      const d = r * 2 + 1;
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          let acc = 0;
          for (let k = -r; k <= r; k += 1) {
            const xi = Math.min(w - 1, Math.max(0, x + k));
            acc += src[y * w + xi];
          }
          tmp[y * w + x] = acc / d;
        }
      }
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
          let acc = 0;
          for (let k = -r; k <= r; k += 1) {
            const yi = Math.min(h - 1, Math.max(0, y + k));
            acc += tmp[yi * w + x];
          }
          dst[y * w + x] = acc / d;
        }
      }
      return dst;
    };
    const out = box(gray, blur);
    gray.set(out);
  }

  if (noise > 0) {
    let s = (opts.seed ?? 20261212) >>> 0;
    const rnd = () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
    for (let i = 0; i < gray.length; i += 1) {
      gray[i] = Math.max(0, Math.min(255, gray[i] + (rnd() * 2 - 1) * noise));
    }
  }

  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i += 1) {
    const v = Math.round(gray[i]);
    data[i * 4] = v;
    data[i * 4 + 1] = v;
    data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  return { data, width: w, height: h };
}

/** 把模块串按「一像素一格」拆成 run，不经过图像 —— 测纯数学那段。 */
function runsFromBits(bits) {
  const sizes = [];
  const vals = [];
  let cur = bits[0] === "1" ? 1 : 0;
  let len = 1;
  for (let i = 1; i < bits.length; i += 1) {
    const v = bits[i] === "1" ? 1 : 0;
    if (v === cur) {
      len += 1;
    } else {
      sizes.push(len);
      vals.push(cur);
      cur = v;
      len = 1;
    }
  }
  sizes.push(len);
  vals.push(cur);
  return { sizes, vals };
}

// ---------------------------------------------------------------- 灰度与阈值

test("灰度：纯红按 Rec.601 折成 76", () => {
  const data = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255, 255, 255, 255, 255, 0, 0, 0, 255]);
  const gray = toGray(data, 4, 1);
  assert.equal(Math.round(gray[0]), 76); // 0.299 × 255 = 76.2
  assert.equal(Math.round(gray[1]), 150); // 0.587 × 255 = 149.7
  assert.equal(Math.round(gray[2]), 255);
  assert.equal(Math.round(gray[3]), 0);
});

test("灰度：输出长度等于像素数，且与宽高无关", () => {
  const data = new Uint8ClampedArray(6 * 4 * 4).fill(200);
  const gray = toGray(data, 6, 4);
  assert.equal(gray.length, 24);
});

test("Otsu：双峰分布切在两峰之间", () => {
  const values = [];
  for (let i = 0; i < 40; i += 1) values.push(30);
  for (let i = 0; i < 40; i += 1) values.push(220);
  const t = otsuThreshold(values);
  assert.ok(t > 30 && t < 220, `阈值落在两峰之间，实际 ${t}`);
  assert.ok(t > 100, `不该贴着暗峰：${t}`);
});

test("Otsu：一条线的亮度全一样时给个能用的兜底值", () => {
  // 没有两个峰可分：给中性值，后面 runsOf 会把整条线判成一整段「空」，于是没人解码
  assert.equal(otsuThreshold(new Array(50).fill(128)), 128);
  assert.equal(otsuThreshold([]), 128);
  assert.equal(otsuThreshold(new Array(30).fill(0)), 128);
});

test("Otsu：轻微照度不均（±25）也能分开条和空", () => {
  const values = [];
  for (let i = 0; i < 30; i += 1) values.push(25 + Math.round(i * 1.7));
  for (let i = 0; i < 30; i += 1) values.push(215 + Math.round(i * 1.4));
  const t = otsuThreshold(values);
  assert.ok(t > 80 && t < 180, `阈值 ${t}`);
});

// ---------------------------------------------------------------- run-length

test("run-length：黑黑 白白白 黑 → 两段变三段", () => {
  const { sizes, vals } = runsOf([0, 0, 255, 255, 255, 0], 128);
  assert.deepEqual(sizes, [2, 3, 1]);
  assert.deepEqual(vals, [1, 0, 1]);
});

test("run-length：空剖面不炸", () => {
  const { sizes, vals } = runsOf([], 128);
  assert.deepEqual(sizes, []);
  assert.deepEqual(vals, []);
});

test("run-length：交替的单像素条正好一一对应模块", () => {
  const { sizes, vals } = runsOf([0, 255, 0, 255, 0], 128);
  assert.deepEqual(sizes, [1, 1, 1, 1, 1]);
  assert.deepEqual(vals, [1, 0, 1, 0, 1]);
});

// ---------------------------------------------------------------- 校验位

test("EAN 校验位：4006381333931 的第 13 位是 1", () => {
  assert.equal(eanCheckDigit("4006381333931".slice(0, 12)), 1);
});

test("EAN 校验位：全 0 的码校验位是 0", () => {
  assert.equal(eanCheckDigit("000000000000"), 0);
});

// ---------------------------------------------------------------- 纯数学解码

test("纯数学：EAN-13 的模块串直接能解回 13 位", () => {
  const code = encodeBars("4006381333931", "ean13");
  assert.equal(code.modules, 95);
  const { sizes, vals } = runsFromBits(code.bits);
  const hit = decodeRuns(sizes, vals);
  assert.ok(hit, "应该解出来");
  assert.equal(hit.format, "ean13");
  assert.equal(hit.human, "4006381333931");
});

test("纯数学：Code 128 的模块串直接能解回原文", () => {
  const code = encodeBars("HELLO-128", "code128");
  const { sizes, vals } = runsFromBits(code.bits);
  const hit = decodeCode128From(sizes, vals, 0);
  assert.ok(hit, "应该解出来");
  assert.equal(hit.text, "HELLO-128");
  assert.equal(hit.start, "B");
});

test("纯数学：EAN 的每一个首位数字都能靠奇偶性还原（0–9 全跑）", () => {
  for (let first = 0; first <= 9; first += 1) {
    const body = String(first) + "12345678901";
    const code = encodeBars(body.slice(0, 12), "ean13"); // 12 位，自动补校验位
    const { sizes, vals } = runsFromBits(code.bits);
    const hit = decodeEan13From(sizes, vals, 0);
    assert.ok(hit, `首位 ${first} 应该解出来`);
    assert.equal(hit.human, code.human, `首位 ${first}`);
  }
});

test("纯数学：改掉一格就解不出来（校验位不是摆设）", () => {
  const code = encodeBars("4006381333931", "ean13");
  // 把第 3 位（左边第一个数据位）的一格翻掉
  const broken = code.bits.slice(0, 3) + (code.bits[3] === "1" ? "0" : "1") + code.bits.slice(4);
  const { sizes, vals } = runsFromBits(broken);
  const hit = decodeRuns(sizes, vals);
  assert.equal(hit, null, "翻了一格还解出来就说明判据太松");
});

test("纯数学：Code 128 的校验位不对就拒绝", () => {
  const code = encodeBars("CHECKSUM", "code128");
  // 掐掉最后一段（停止符）再拼一个假的停止符，校验位必然对不上
  const cut = code.bits.slice(0, -13);
  const { sizes, vals } = runsFromBits(cut + "2331112");
  assert.equal(decodeCode128From(sizes, vals, 0), null);
});

test("纯数学：Code 128 的图案表长度是 107，最后一项是停止符", () => {
  assert.equal(C128.length, 107);
  assert.equal(C128[106], "2331112");
  assert.equal(C128[104].length, 6); // Start B
});

test("纯数学：EAN 的 L 与 R 图案互为反相（这是左边能靠奇偶性认首位的原因）", () => {
  for (let d = 0; d <= 9; d += 1) {
    const l = EAN_L[d];
    const r = EAN_R[d];
    for (let i = 0; i < 7; i += 1) {
      assert.ok(l[i] !== r[i], `第 ${d} 位第 ${i} 格 L 与 R 应该相反`);
    }
  }
});

// ---------------------------------------------------------------- 像素闭环

test("像素闭环：EAN-13 横着放，读回同样的 13 位", () => {
  const code = encodeBars("4006381333931", "ean13");
  const img = render(code.bits, { module: 4 });
  const hit = readBarcode(img, FLAT);
  assert.ok(hit, "应该读到");
  assert.equal(hit.format, "ean13");
  assert.equal(hit.human, "4006381333931");
  assert.equal(hit.angle, 0);
});

test("像素闭环：Code 128 横着放，读回同样的字", () => {
  const code = encodeBars("A-1 b_2", "code128");
  const img = render(code.bits, { module: 4 });
  const hit = readBarcode(img, FLAT);
  assert.ok(hit, "应该读到");
  assert.equal(hit.text, "A-1 b_2");
});

test("像素闭环：模块宽 2–7 像素都能读", () => {
  const code = encodeBars("MODULE-WIDTH", "code128");
  for (const module of [2, 3, 4, 5, 6, 7]) {
    const img = render(code.bits, { module });
    const hit = readBarcode(img, FLAT);
    assert.ok(hit, `模块宽 ${module} 应该读到`);
    assert.equal(hit.human, "MODULE-WIDTH", `模块宽 ${module}`);
  }
});

test("像素闭环：95 个可打印 ASCII 全都能编能读", () => {
  // 32–126 全跑一遍，分三条：短串、含符号、含空格与波浪号
  const printable = [];
  for (let c = 32; c <= 126; c += 1) printable.push(String.fromCharCode(c));
  const rows = [
    printable.slice(0, 32).join(""),
    printable.slice(32, 64).join(""),
    printable.slice(64).join(""),
    " !\"#$%&'()*+,-./0123456789:;<=>?@",
  ];
  for (const text of rows) {
    const code = encodeBars(text, "code128");
    const hit = readBarcode(render(code.bits, { module: 2, barH: 48 }), FLAT);
    assert.ok(hit, `${text.length} 个字符应该读到`);
    assert.equal(hit.text, text);
  }
});

test("像素闭环：长内容（60 个字符 / 700 多格）也能读", () => {
  const text = "THE-QUICK-BROWN-FOX-JUMPS-OVER-THE-LAZY-DOG-0123456789ABCDEFGHIJ";
  const code = encodeBars(text, "code128");
  assert.ok(code.modules > 700, `模块数 ${code.modules}`);
  const hit = readBarcode(render(code.bits, { module: 2, w: code.modules * 2 + 80, h: 120 }), FLAT);
  assert.ok(hit, "长内容应该读到");
  assert.equal(hit.text, text);
});
test("像素闭环：斜着放（3° / 7° / 20° / −12°）也能读", () => {
  const code = encodeBars("ROTATED", "code128");
  for (const angle of [3, 7, 20, -12]) {
    const img = render(code.bits, { module: 4, angle });
    const hit = readBarcode(img);
    assert.ok(hit, `${angle}° 应该读到`);
    assert.equal(hit.human, "ROTATED", `${angle}°`);
  }
});

test("像素闭环：竖着放（90°，扫码枪要转 90 度那种）也能读", () => {
  const code = encodeBars("VERTICAL", "code128");
  const img = render(code.bits, { module: 4, angle: 90 });
  const hit = readBarcode(img);
  assert.ok(hit, "90° 应该读到");
  assert.equal(hit.human, "VERTICAL");
  assert.equal(Math.abs(hit.angle), 90);
});

test("像素闭环：横向照度不均（±35）照样读", () => {
  const code = encodeBars("UNEVEN-LIGHT", "code128");
  const img = render(code.bits, { module: 4, gradient: 35 });
  const hit = readBarcode(img, FLAT);
  assert.ok(hit, "照度不均应该读到");
  assert.equal(hit.human, "UNEVEN-LIGHT");
});

test("像素闭环：轻模糊（半径 1）+ 噪声（±10）也读得出", () => {
  const code = encodeBars("BLUR-NOISE", "code128");
  for (const [blur, noise] of [[1, 0], [0, 10], [1, 8]]) {
    const img = render(code.bits, { module: 5, blur, noise });
    const hit = readBarcode(img, FLAT);
    assert.ok(hit, `模糊 ${blur} 噪声 ${noise} 应该读到`);
    assert.equal(hit.human, "BLUR-NOISE", `模糊 ${blur} 噪声 ${noise}`);
  }
});

test("像素闭环：码没摆在正中间（贴着左上角）也能读", () => {
  const code = encodeBars("OFF", "code128");
  const img = render(code.bits, { module: 4, w: 520, h: 160, dx: 30, dy: 20 });
  const hit = readBarcode(img, FLAT);
  assert.ok(hit, "偏到左上角应该读到");
  assert.equal(hit.human, "OFF");
});

test("像素闭环：UPC-A（补 0 的 EAN-13）读出来是 13 位、首位 0", () => {
  const code = encodeBars("012345678905", "ean13");
  // 12 位商品码（UPC-A 去掉校验位就是这串），编码器补上 EAN 的第 13 位
  assert.equal(code.human, "0123456789050");
  const img = render(code.bits, { module: 4 });
  const hit = readBarcode(img, FLAT);
  assert.ok(hit, "应该读到");
  assert.equal(hit.human, code.human);
  assert.equal(hit.human[0], "0");
});

test("像素闭环：读出来的模块宽与真实模块宽对得上（±0.7）", () => {
  const code = encodeBars("4006381333931", "ean13");
  for (const module of [3, 4, 6]) {
    const hit = readBarcode(render(code.bits, { module }), FLAT);
    assert.ok(hit, `模块 ${module} 应该读到`);
    assert.ok(Math.abs(hit.moduleWidth - module) < 0.7, `模块 ${module}，读到 ${hit.moduleWidth.toFixed(2)}`);
  }
});

test("像素闭环：多条扫描线确认（票数 ≥ 2）", () => {
  const code = encodeBars("VOTES", "code128");
  const hit = readBarcode(render(code.bits, { module: 4, barH: 90 }));
  assert.ok(hit);
  assert.ok(hit.votes >= 2, `票数 ${hit.votes}`);
  assert.ok(hit.lines >= 7 * 4, `一共试了 ${hit.lines} 条线`);
});

test("像素闭环：白色空图 → 没有条码", () => {
  const img = render("", { w: 320, h: 200, module: 4 });
  assert.equal(readBarcode(img), null);
  assert.equal(readBarcode(img, { angles: [0, 20, 45, 90] }), null);
});

test("像素闭环：纯噪声图 → 不会瞎报一个码出来", () => {
  const w = 260;
  const h = 120;
  const data = new Uint8ClampedArray(w * h * 4);
  let s = 7654321;
  for (let i = 0; i < w * h; i += 1) {
    s = (s * 1103515245 + 12345) >>> 0;
    const v = s % 256;
    data[i * 4] = v;
    data[i * 4 + 1] = v;
    data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  assert.equal(readBarcode({ data, width: w, height: h }, { angles: [0, 20, 45, 90] }), null);
});

test("像素闭环：码被切掉一半 → 解不出来，也不炸", () => {
  const code = encodeBars("TRUNCATED", "code128");
  const img = render(code.bits, { module: 4 });
  const half = { data: img.data, width: Math.round(img.width * 0.55), height: img.height };
  assert.equal(readBarcode(half, { angles: [0, 20, 45, 90] }), null);
});

test("像素闭环：横条纹干扰（不属于任何码）不会被当成条形码", () => {
  // 等宽的粗条纹：形态像码，但没有任何一个符号能通过校验
  const w = 400;
  const h = 140;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const v = Math.floor(x / 10) % 2 === 0 ? 25 : 235;
      const i = (y * w + x) * 4;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  assert.equal(readBarcode({ data, width: w, height: h }, { angles: [0, 20, 45, 90] }), null);
});

test("像素闭环：图太小（不足 8 像素）直接返回 null", () => {
  const data = new Uint8ClampedArray(4 * 4 * 4).fill(255);
  assert.equal(readBarcode({ data, width: 4, height: 4 }), null);
  assert.equal(readBarcode(null), null);
});

// ---------------------------------------------------------------- 采样

test("采样：水平线穿过渐变，取到的就是那些像素", () => {
  const w = 8;
  const h = 2;
  const gray = new Float32Array(w * h);
  for (let x = 0; x < w; x += 1) {
    gray[x] = x * 10;
    gray[w + x] = x * 10;
  }
  const line = sampleLine(gray, w, h, 0, 0, 7, 0, 8);
  assert.deepEqual(line.map(Math.round), [0, 10, 20, 30, 40, 50, 60, 70]);
});

test("采样：出界的点给中灰，不炸", () => {
  const gray = new Float32Array(4).fill(0);
  const line = sampleLine(gray, 2, 2, -4, 0, 5, 0, 4);
  assert.equal(line[0], 127);
  assert.equal(line[3], 127);
});

test("采样：竖直线（90°）取到纵向那一列", () => {
  const w = 2;
  const h = 6;
  const gray = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) gray[y * w + 1] = y * 20;
  const line = sampleLine(gray, w, h, 1, 0, 1, 5, 6);
  assert.deepEqual(line.map(Math.round), [0, 20, 40, 60, 80, 100]);
});

test("采样：点数是调用方给的，最后一个点正好落在终点", () => {
  const gray = new Float32Array(10 * 10).fill(100);
  const line = sampleLine(gray, 10, 10, 0, 0, 9, 9, 5);
  assert.equal(line.length, 5);
  assert.equal(Math.round(line[4]), 100);
});

// ---------------------------------------------------------------- 说明文字

test("说明文字：读到与读不到两种说法都带上关键信息", () => {
  assert.equal(describe(null), "没读到条码");
  const text = describe({ format: "ean13", human: "4006381333931", votes: 5, lines: 210, angle: 0 });
  assert.ok(text.includes("EAN-13"));
  assert.ok(text.includes("4006381333931"));
  assert.ok(text.includes("5/210"));
  const c128 = describe({ format: "code128", human: "HELLO", votes: 3, lines: 210, angle: -20 });
  assert.ok(c128.includes("Code 128"));
  assert.ok(c128.includes("-20°"));
});

test("角度表：0 与 90 都在里面，且没有重复的正负号", () => {
  assert.ok(ANGLES.includes(0));
  assert.ok(ANGLES.includes(90));
  assert.equal(new Set(ANGLES).size, ANGLES.length);
  for (const a of ANGLES) {
    assert.ok(a >= -90 && a <= 90, `${a} 越界`);
  }
});

// ---------------------------------------------------------------- 性能

test("性能：1600×1200 图上有一条码，扫完在 3 秒内", () => {
  const code = encodeBars("PERF-1600", "code128");
  const img = render(code.bits, { module: 6, w: 1600, h: 1200 });
  const t0 = performance.now();
  const hit = readBarcode(img);
  const ms = performance.now() - t0;
  assert.ok(hit, "应该读到");
  assert.equal(hit.human, "PERF-1600");
  assert.ok(ms < 3000, `耗时 ${ms.toFixed(0)} ms`);
});

test("性能：1600×1200 图上没有条码，扫完在 2.5 秒内", () => {
  const img = render("", { w: 1600, h: 1200 });
  const t0 = performance.now();
  assert.equal(readBarcode(img), null);
  const ms = performance.now() - t0;
  assert.ok(ms < 2500, `耗时 ${ms.toFixed(0)} ms`);
});
