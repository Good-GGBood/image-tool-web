/**
 * 景深合成：同一机位拍了一串不同对焦位置的图，每像素挑「哪里最实」，拼成一张全清晰的。
 *
 * 跟「多帧合成」不是一回事，别混：
 *   多帧平均  治的是噪声 —— 帧之间内容一样，取平均把随机噪声压下去。
 *   按亮度取最佳  治的是曝光 —— 帧之间亮度不同，暗部用亮帧、亮部用暗帧。
 *   景深合成  治的是对焦 —— 帧之间清晰的位置不同，每块地方都得从「那里最实」的帧里取。
 *
 * 判「实不实」用拉普拉斯绝对值：四邻域减去自己四倍，边缘处跳得大、模糊处跳得小。
 * 这是最便宜的清晰度度量，比方差稳（纯色块方差为 0 会误判成最实）、比梯度对噪声敏感度低。
 *
 * 关键在于**别按像素硬切**：一像素一像素地挑最实，接缝处会出现一圈细碎的「虫咬边」。
 * 做法是先把清晰度图糊开（清晰度是局部性质，一块地方实就是一片都实），再用幂次权重加权平均。
 * 权重取 s^p，p 越大越接近硬切、p 越小越接近等权平均 —— 这就是「过渡」滑杆。
 *
 * 不做对齐：串拍的图机位本来就不该动，错开了说明是手持，那得先做配准，是另一个量级的活。
 */

export const DEFAULT = { sharpness: 50, smooth: 40, strength: 100 };

/** 清晰度图糊开的半径上限（像素）。再大就把前后景糊成一片，挑选也就没意义了。 */
const MAX_SMOOTH = 12;

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function normalize(opts) {
  const o = opts ?? {};
  return {
    sharpness: Math.max(0, Math.min(100, num(o.sharpness, DEFAULT.sharpness))),
    smooth: Math.max(0, Math.min(100, num(o.smooth, DEFAULT.smooth))),
    strength: Math.max(0, Math.min(100, num(o.strength, DEFAULT.strength))),
  };
}

/** 只有一帧、或者强度是 0，合成等于不做。 */
export function isIdentity(opts) {
  if (!opts) return true;
  const frames = opts.frames;
  if (!Array.isArray(frames) || frames.length < 2) return true;
  return !(num(opts.strength, DEFAULT.strength) > 0.5);
}

/** 糊开半径：平滑 0 → 1px，100 → 12px。清晰度本来就是一片一片的，半径太小等于没糊。 */
export function smoothRadius(smooth) {
  return Math.max(1, Math.round(1 + (num(smooth, DEFAULT.smooth) / 100) * (MAX_SMOOTH - 1)));
}

/** 幂次：挑选 0 → 1（等权平均），100 → 5（几乎硬切）。 */
export function powerOf(sharpness) {
  return 1 + (num(sharpness, DEFAULT.sharpness) / 100) * 4;
}

/** 亮度平面：拉普拉斯要读五遍，逐像素现算等于每次三乘两加。 */
function lumaPlane(data, w, h) {
  const out = new Float32Array(w * h);
  for (let i = 0, p = 0; i < out.length; i++, p += 4) {
    out[i] = data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114;
  }
  return out;
}

/** 一帧的清晰度图（未糊）。边界按夹取处理，不补零：补零会在画边造出一圈假边缘。 */
export function sharpnessMap(data, w, h) {
  const lum = lumaPlane(data, w, h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const up = y > 0 ? y - 1 : 0;
    const down = y < h - 1 ? y + 1 : h - 1;
    for (let x = 0; x < w; x++) {
      const left = x > 0 ? x - 1 : 0;
      const right = x < w - 1 ? x + 1 : w - 1;
      const c = lum[y * w + x];
      const v = 4 * c - lum[up * w + x] - lum[down * w + x] - lum[y * w + left] - lum[y * w + right];
      out[y * w + x] = v < 0 ? -v : v;
    }
  }
  return out;
}

/** 两趟盒式（横、竖各一次）当低通用。清晰度是粗尺度信息，高斯和盒式在这里看不出差别。 */
function boxBlur(plane, w, h, radius) {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  const r = Math.max(0, Math.round(radius));
  if (!r) return plane.slice();
  const win = r * 2 + 1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = 0;
    for (let x = -r; x <= r; x++) sum += plane[row + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = sum / win;
      const add = Math.min(w - 1, x + r + 1);
      const drop = Math.max(0, x - r);
      sum += plane[row + add] - plane[row + drop];
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let y = -r; y <= r; y++) sum += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = sum / win;
      const add = Math.min(h - 1, y + r + 1);
      const drop = Math.max(0, y - r);
      sum += tmp[add * w + x] - tmp[drop * w + x];
    }
  }
  return out;
}

/** 一帧的清晰度图（已糊）。 */
export function focusMap(frame, opts) {
  const o = normalize(opts);
  const map = sharpnessMap(frame.data, frame.width, frame.height);
  return boxBlur(map, frame.width, frame.height, smoothRadius(o.smooth));
}

/**
 * 合成。
 * @param {{data:Uint8ClampedArray,width:number,height:number}[]} frames 尺寸必须一致
 * @param {{sharpness?:number, smooth?:number, strength?:number}} opts
 * @returns {{data:Uint8ClampedArray, width:number, height:number, weights:Float32Array}|null}
 */
export function focusStack(frames, opts) {
  const list = (Array.isArray(frames) ? frames : []).filter(
    (f) => f && f.data && f.width > 0 && f.height > 0,
  );
  if (!list.length) return null;
  const width = list[0].width;
  const height = list[0].height;
  const same = list.filter((f) => f.width === width && f.height === height);
  if (same.length < 2) {
    const only = same[0] ?? list[0];
    return { data: new Uint8ClampedArray(only.data), width: only.width, height: only.height, weights: new Float32Array([1]) };
  }

  const o = normalize(opts);
  const k = o.strength / 100;
  const p = powerOf(o.sharpness);
  const maps = same.map((f) => focusMap(f, o));
  const pixels = width * height;
  const data = new Uint8ClampedArray(pixels * 4);
  const weights = new Float32Array(same.length);

  // 每像素归一化后加权平均。alpha 也用同一组权重：透明区不该靠硬选决定去留。
  for (let i = 0; i < pixels; i++) {
    let sum = 0;
    for (let n = 0; n < same.length; n++) {
      const w = Math.pow(maps[n][i] + 0.5, p);
      weights[n] = w;
      sum += w;
    }
    const q = i * 4;
    let r = 0;
    let g = 0;
    let b = 0;
    let a = 0;
    for (let n = 0; n < same.length; n++) {
      const w = weights[n] / sum;
      const s = same[n].data;
      r += s[q] * w;
      g += s[q + 1] * w;
      b += s[q + 2] * w;
      a += s[q + 3] * w;
    }
    const base = same[0].data;
    data[q] = base[q] + (r - base[q]) * k;
    data[q + 1] = base[q + 1] + (g - base[q + 1]) * k;
    data[q + 2] = base[q + 2] + (b - base[q + 2]) * k;
    data[q + 3] = base[q + 3] + (a - base[q + 3]) * k;
  }

  return { data, width, height, weights };
}
