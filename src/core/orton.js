// 奥顿效果（Orton）：把整幅糊一遍，再用滤色叠回原图，最后压一点反差。
// 老暗房里的做法是「把底片和一张糊掉的正片叠在一起曝一次」，出来的是发亮、发雾、
// 又不脏的那种柔光，风景和婚纱照用得最多。

export const DEFAULT = { amount: 0, radius: 14, contrast: 0 };

export const MAX_RADIUS = 60;

export const MAX_CONTRAST = 60;

export const PRESETS = [
  { key: "off", label: "不加", amount: 0, radius: 14, contrast: 0 },
  { key: "soft", label: "轻雾", amount: 30, radius: 10, contrast: 0 },
  { key: "dream", label: "梦幻", amount: 55, radius: 16, contrast: -8 },
  { key: "creamy", label: "奶油", amount: 72, radius: 24, contrast: -14 },
  { key: "mist", label: "重雾", amount: 45, radius: 40, contrast: -4 },
];

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function normalize(opts) {
  const o = opts ?? {};
  return {
    amount: Math.round(clamp(num(o.amount, DEFAULT.amount), 0, 100)),
    radius: Math.round(clamp(num(o.radius, DEFAULT.radius), 0, MAX_RADIUS)),
    contrast: Math.round(clamp(num(o.contrast, DEFAULT.contrast), -MAX_CONTRAST, MAX_CONTRAST)),
  };
}

export function isIdentity(opts) {
  const o = normalize(opts);
  return o.amount <= 0;
}

export function presetOf(key) {
  const hit = PRESETS.find((p) => p.key === key);
  if (!hit) return null;
  return { amount: hit.amount, radius: hit.radius, contrast: hit.contrast };
}

/** 糊的半径按短边折算像素：14% 的短边，最小 1。 */
export function blurOf(radius, width, height) {
  const short = Math.max(1, Math.min(width, height));
  return Math.max(1, Math.round((radius / 100) * short));
}

/** 一趟横向或纵向的盒式模糊，单通道原地。 */
function blurAxis(src, dst, width, height, radius, horizontal) {
  const span = radius * 2 + 1;
  if (horizontal) {
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      let sum = 0;
      for (let x = -radius; x <= radius; x += 1) sum += src[row + clamp(x, 0, width - 1)];
      for (let x = 0; x < width; x += 1) {
        dst[row + x] = sum / span;
        sum -= src[row + clamp(x - radius, 0, width - 1)];
        sum += src[row + clamp(x + radius + 1, 0, width - 1)];
      }
    }
  } else {
    for (let x = 0; x < width; x += 1) {
      let sum = 0;
      for (let y = -radius; y <= radius; y += 1) sum += src[clamp(y, 0, height - 1) * width + x];
      for (let y = 0; y < height; y += 1) {
        dst[y * width + x] = sum / span;
        sum -= src[clamp(y - radius, 0, height - 1) * width + x];
        sum += src[clamp(y + radius + 1, 0, height - 1) * width + x];
      }
    }
  }
}

/**
 * 三趟横竖交替的盒式模糊逼近高斯。一趟方核会把亮点的形状糊成方角，
 * 三趟之后角就圆了，成本还是 O(1) 每个像素。
 */
function blurPlane(src, width, height, radius) {
  let a = src;
  let b = new Float32Array(src.length);
  for (let i = 0; i < 3; i += 1) {
    blurAxis(a, b, width, height, radius, true);
    const t = a;
    a = b;
    b = t;
  }
  return a;
}

/**
 * 奥顿效果。
 * @param {Uint8ClampedArray} data
 * @param {number} width
 * @param {number} height
 * @param {object} opts
 * @returns {{touched:boolean, blur:number}}
 */
export function orton(data, width, height, opts) {
  const o = normalize(opts);
  const blur = blurOf(o.radius, width, height);
  if (isIdentity(o) || width < 1 || height < 1) return { touched: false, blur };

  const w = Math.floor(width);
  const h = Math.floor(height);
  const n = w * h;
  const k = o.amount / 100;
  const c = o.contrast / 100;

  // 三张平面分开糊：一起糊会把 R 和 B 的边缘混到一起，光边会泛紫。
  const planes = [];
  for (let ch = 0; ch < 3; ch += 1) {
    const plane = new Float32Array(n);
    for (let p = 0, i = ch; p < n; p += 1, i += 4) plane[p] = data[i];
    planes.push(blurPlane(plane, w, h, blur));
  }

  let touched = false;
  for (let p = 0, i = 0; p < n; p += 1, i += 4) {
    // 透明像素不参与：糊出来的色不该在没有画面的地方显形，否则边缘会浮出一圈雾。
    if (data[i + 3] === 0) continue;
    for (let ch = 0; ch < 3; ch += 1) {
      const a = data[i + ch];
      const b = planes[ch][p];
      // 滤色：1-(1-a)(1-b)，换成 0-255 就是 a + b - a*b/255。只会变亮，不会变暗。
      const screen = a + b - (a * b) / 255;
      let v = a + (screen - a) * k;
      // 压反差：以中灰为轴收拢或拉开。奥顿本来就靠「亮点变多」讨好眼睛，
      // 不压一点反差的话整张会像蒙了层白纱，一张比一张灰。
      // 滑杆正值拉大反差、负值压平，所以这里是 (1 + c) 不是 (1 - c)。
      if (c !== 0) v = 128 + (v - 128) * (1 + c);
      data[i + ch] = v;
    }
    touched = true;
  }

  return { touched, blur };
}
