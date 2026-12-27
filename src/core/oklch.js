// sRGB ↔ OKLab / OKLCH 转换。
// 公式照搬 Björn Ottosson 的 OKLab 参考实现（2020，https://bottosson.github.io/posts/oklab/）：
// 先把 sRGB 转线性、乘两次矩阵，再开三次方拿 L / a / b。OKLab 的卖点是「同样的 L 看起来一样亮」，
// 所以按它调明度不会像 HSL 那样把黄色压成泥。
//
// 越界处理：OKLCH 里合法的 (L, C, h) 不一定在 sRGB 色域内（青色的 C 可以很大）。
// 这里不做「裁到 255」（那会把色相扭掉），而是把 C 二分压到刚好进色域为止 —— 保住色相和明度，
// 只损失一点饱和度。这和 CSS Color 4 的 gamut mapping 思路一致，只是简化成纯 C 收缩。

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** #rgb / #rrggbb / rgb() 里的 6 位十六进制 → [r,g,b]（0-255）；认不出返回 null */
export function parseHex(input) {
  const s = String(input ?? "").trim().replace(/^#/, "");
  const m = /^([\da-f]{6})$/i.exec(s) ?? /^([\da-f]{3})$/i.exec(s);
  if (!m) return null;
  let hex = m[1];
  if (hex.length === 3) hex = hex.replace(/./g, (c) => c + c);
  return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
}

/** [r,g,b]（0-255，可越界）→ #rrggbb */
export function formatHex(rgb) {
  return "#" + rgb.map((v) => Math.round(clamp01(v / 255) * 255).toString(16).padStart(2, "0")).join("");
}

/** sRGB 8bit → OKLab { L, a, b } */
export function srgbToOklab(rgb) {
  const lin = (v) => {
    const c = clamp01(v / 255);
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const r = lin(rgb[0]);
  const g = lin(rgb[1]);
  const b = lin(rgb[2]);

  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);

  return {
    L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}

/** OKLab → sRGB，返回 0-255 的浮点（可能越界，用来判断"在不在色域里"） */
export function oklabToSrgb({ L, a, b }) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;

  const enc = (v) => {
    const c = v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
    return c * 255;
  };
  return [
    enc(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    enc(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    enc(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

/** OKLab → OKLCH（h 用角度 0-360，C 是彩度） */
export function oklabToOklch({ L, a, b }) {
  const C = Math.hypot(a, b);
  let h = (Math.atan2(b, a) * 180) / Math.PI;
  if (h < 0) h += 360;
  return { L, C, h: C < 1e-6 ? 0 : h };
}

/** OKLCH → OKLab */
export function oklchToOklab({ L, C, h }) {
  const rad = (h * Math.PI) / 180;
  return { L, a: Math.cos(rad) * C, b: Math.sin(rad) * C };
}

/** 这个 (L, C, h) 在 sRGB 里表示得出来吗（容差 0.5/255） */
function inGamut(L, C, h) {
  const rgb = oklabToSrgb(oklchToOklab({ L, C, h }));
  return rgb.every((v) => v >= -0.5 && v <= 255.5);
}

/**
 * 把一个 OKLCH 收进 sRGB 色域：保住 L 和 h，只把 C 二分压小。
 * @param {{L:number, C:number, h:number}} color
 * @param {number} [steps] 二分次数，10 次够到 1/1024 精度
 */
export function fitToGamut({ L, C, h }, steps = 12) {
  const l = clamp01(L);
  if (C <= 0 || inGamut(l, C, h)) return { L: l, C: Math.max(0, C), h };
  let lo = 0;
  let hi = C;
  for (let i = 0; i < steps; i++) {
    const mid = (lo + hi) / 2;
    if (inGamut(l, mid, h)) lo = mid;
    else hi = mid;
  }
  return { L: l, C: lo, h };
}

/** #rrggbb → OKLCH */
export function hexToOklch(hex) {
  const rgb = parseHex(hex);
  if (!rgb) return { L: 0, C: 0, h: 0 };
  return oklabToOklch(srgbToOklab(rgb));
}

/** OKLCH（自动收色域）→ #rrggbb */
export function oklchToHex(color) {
  const fit = fitToGamut(color);
  return formatHex(oklabToSrgb(oklchToOklab(fit)));
}

/** 色相环上转一个角度，结果规整到 0-360 */
export function rotateHue(h, deg) {
  return ((h + deg) % 360 + 360) % 360;
}
