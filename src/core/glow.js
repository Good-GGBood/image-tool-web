// 光晕：把画面里亮的地方挑出来、揉开、再叠回原图。
// 摄影上叫柔焦（soft focus）或者发光（bloom），人像和风景收尾都用它。
//
// 两个参数决定它是"发光"还是"发雾"：
//   threshold 高 → 只有高光参与，暗部干净，亮部往外渗光（发光）；
//   threshold 低 → 整幅图都参与，画面像蒙了层纱（柔焦）。
// 所以这一个效果当两个用，不另开面板。

export const DEFAULT = { strength: 0, radius: 18, threshold: 0.55 };
export const MAX_RADIUS = 60;
export const MIN_RADIUS = 1;

function num(value, fallback) {
  if (value === null || value === undefined || value === "") return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(value, lo, hi) {
  return value < lo ? lo : value > hi ? hi : value;
}

/** 参数归一。radius 是短边的百分比。 */
export function normalize(opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  return {
    strength: clamp(num(o.strength, DEFAULT.strength), 0, 100),
    radius: clamp(Math.round(num(o.radius, DEFAULT.radius)), MIN_RADIUS, MAX_RADIUS),
    threshold: clamp(num(o.threshold, DEFAULT.threshold), 0, 1),
  };
}

export function isIdentity(glow) {
  return !(normalize(glow).strength > 0.005);
}

/**
 * 亮部提取：按亮度做一条软膝，亮度不够的像素全清零，够的按超出比例保留。
 * 硬阈值会让亮暗交界处冒出一圈硬边，软膝过渡自然。
 */
export function brightPass(data, width, height, threshold) {
  const out = new Uint8ClampedArray(data.length);
  const t = clamp(threshold, 0, 1);
  const span = 1 - t;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const lum = (data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114) / 255;
    if (lum <= t) continue;
    const w = span > 1e-6 ? Math.min(1, (lum - t) / span) : 1;
    out[i] = data[i] * w;
    out[i + 1] = data[i + 1] * w;
    out[i + 2] = data[i + 2] * w;
    out[i + 3] = 255;
  }
  return out;
}

/**
 * 单趟盒式模糊（滑动窗口和）。越界按边缘像素补齐 —— 补零会让画面四周变暗一圈。
 * 传进来的 src/dst 必须尺寸一致，alpha 不参与模糊只跟着搬。
 */
export function blurAxis(src, dst, width, height, radius, horizontal) {
  const span = radius * 2 + 1;
  if (horizontal) {
    for (let y = 0; y < height; y++) {
      const row = y * width * 4;
      let s0 = 0;
      let s1 = 0;
      let s2 = 0;
      for (let k = -radius; k <= radius; k++) {
        const x = k < 0 ? 0 : k >= width ? width - 1 : k;
        const p = row + x * 4;
        s0 += src[p];
        s1 += src[p + 1];
        s2 += src[p + 2];
      }
      for (let x = 0; x < width; x++) {
        const p = row + x * 4;
        dst[p] = s0 / span;
        dst[p + 1] = s1 / span;
        dst[p + 2] = s2 / span;
        dst[p + 3] = src[p + 3];
        const drop = x - radius < 0 ? 0 : x - radius;
        const take = x + radius + 1 >= width ? width - 1 : x + radius + 1;
        s0 += src[row + take * 4] - src[row + drop * 4];
        s1 += src[row + take * 4 + 1] - src[row + drop * 4 + 1];
        s2 += src[row + take * 4 + 2] - src[row + drop * 4 + 2];
      }
    }
    return;
  }
  for (let x = 0; x < width; x++) {
    const col = x * 4;
    let s0 = 0;
    let s1 = 0;
    let s2 = 0;
    for (let k = -radius; k <= radius; k++) {
      const y = k < 0 ? 0 : k >= height ? height - 1 : k;
      const p = y * width * 4 + col;
      s0 += src[p];
      s1 += src[p + 1];
      s2 += src[p + 2];
    }
    for (let y = 0; y < height; y++) {
      const p = y * width * 4 + col;
      dst[p] = s0 / span;
      dst[p + 1] = s1 / span;
      dst[p + 2] = s2 / span;
      dst[p + 3] = src[p + 3];
      const drop = y - radius < 0 ? 0 : y - radius;
      const take = y + radius + 1 >= height ? height - 1 : y + radius + 1;
      s0 += src[take * width * 4 + col] - src[drop * width * 4 + col];
      s1 += src[take * width * 4 + col + 1] - src[drop * width * 4 + col + 1];
      s2 += src[take * width * 4 + col + 2] - src[drop * width * 4 + col + 2];
    }
  }
}

/** 三趟盒式 ≈ 高斯：一趟的核太方，叠三趟才像镜头里那种散光。 */
export function blurRounds(data, width, height, radius, rounds = 3) {
  if (radius < 1) return data;
  let a = new Uint8ClampedArray(data);
  let b = new Uint8ClampedArray(data.length);
  for (let i = 0; i < rounds; i++) {
    blurAxis(a, b, width, height, radius, true);
    blurAxis(b, a, width, height, radius, false);
  }
  return a;
}

/** 按 factor×factor 块平均缩小。光晕是低频的东西，缩了再糊看不出差别，快十几倍。 */
export function downsample(src, width, height, factor) {
  const w = Math.max(1, Math.floor(width / factor));
  const h = Math.max(1, Math.floor(height / factor));
  const out = new Uint8ClampedArray(w * h * 4);
  const area = factor * factor;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s0 = 0;
      let s1 = 0;
      let s2 = 0;
      for (let dy = 0; dy < factor; dy++) {
        const sy = Math.min(height - 1, y * factor + dy);
        for (let dx = 0; dx < factor; dx++) {
          const sx = Math.min(width - 1, x * factor + dx);
          const p = (sy * width + sx) * 4;
          s0 += src[p];
          s1 += src[p + 1];
          s2 += src[p + 2];
        }
      }
      const q = (y * w + x) * 4;
      out[q] = s0 / area;
      out[q + 1] = s1 / area;
      out[q + 2] = s2 / area;
      out[q + 3] = 255;
    }
  }
  return { data: out, width: w, height: h };
}

/** 双线性放大回原尺寸。缩的时候块平均过，放大了也是软的，正好是光晕要的。 */
export function upsample(src, sw, sh, width, height) {
  const out = new Uint8ClampedArray(width * height * 4);
  if (sw < 1 || sh < 1) return out;
  // 每一列的源下标与权重先算好：内层循环里再除一次的话，一百万像素就是一百万次浮点除法
  const cols = new Int32Array(width * 2);
  const wx = new Float32Array(width);
  const kx = sw / width;
  for (let x = 0; x < width; x++) {
    const fx = Math.min(sw - 1, Math.max(0, (x + 0.5) * kx - 0.5));
    const x0 = fx | 0;
    cols[x * 2] = x0 * 4;
    cols[x * 2 + 1] = Math.min(sw - 1, x0 + 1) * 4;
    wx[x] = fx - x0;
  }
  const ky = sh / height;
  for (let y = 0; y < height; y++) {
    const fy = Math.min(sh - 1, Math.max(0, (y + 0.5) * ky - 0.5));
    const y0 = fy | 0;
    const row0 = y0 * sw * 4;
    const row1 = Math.min(sh - 1, y0 + 1) * sw * 4;
    const wy = fy - y0;
    const wy1 = 1 - wy;
    let q = y * width * 4;
    for (let x = 0; x < width; x++) {
      const c0 = cols[x * 2];
      const c1 = cols[x * 2 + 1];
      const w = wx[x];
      const w0 = 1 - w;
      const p00 = row0 + c0;
      const p10 = row0 + c1;
      const p01 = row1 + c0;
      const p11 = row1 + c1;
      out[q] = (src[p00] * w0 + src[p10] * w) * wy1 + (src[p01] * w0 + src[p11] * w) * wy;
      out[q + 1] = (src[p00 + 1] * w0 + src[p10 + 1] * w) * wy1 + (src[p01 + 1] * w0 + src[p11 + 1] * w) * wy;
      out[q + 2] = (src[p00 + 2] * w0 + src[p10 + 2] * w) * wy1 + (src[p01 + 2] * w0 + src[p11 + 2] * w) * wy;
      out[q + 3] = 255;
      q += 4;
    }
  }
  return out;
}

/**
 * 主过程。
 * @returns {{touched:boolean, radiusPx:number, meanDelta:number}}
 */
export function glow(data, width, height, opts) {
  const o = normalize(opts);
  const out = { touched: false, radiusPx: 0, meanDelta: 0 };
  if (!(o.strength > 0) || width < 1 || height < 1) return out;
  const short = Math.min(width, height);
  // 三趟盒式加起来张开约 3r，所以每趟用目标半径的三分之一。
  // 必须是整数：blurAxis 拿它当步长，小数会让索引变成 2.67 这种值，取到 undefined 再变 NaN。
  const radiusPx = Math.max(1, Math.round(((o.radius / 100) * short) / 3));
  out.radiusPx = radiusPx * 3;

  // 亮部先挑出来（这一步不能省，缩图之后亮度分布就变了）
  const bright = brightPass(data, width, height, o.threshold);

  // 在缩小的图上模糊：光晕本来就没有细节，缩了再糊看不出差别，实测快十几倍。
  // 缩小倍数跟着半径走 —— 半径很小时不能缩太狠，否则细光边会被抹平。
  const factor = radiusPx >= 8 ? 4 : radiusPx >= 4 ? 2 : 1;
  let soft;
  if (factor > 1) {
    const small = downsample(bright, width, height, factor);
    const r = Math.max(1, Math.round(radiusPx / factor));
    const blurred = blurRounds(small.data, small.width, small.height, r, 3);
    soft = upsample(blurred, small.width, small.height, width, height);
  } else {
    soft = blurRounds(bright, width, height, radiusPx, 3);
  }

  const k = o.strength / 100;
  let total = 0;
  let count = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    // 滤色混合：结果永远比两者都亮，所以只会把光加出去，不会把暗部压死
    const b0 = soft[i];
    const b1 = soft[i + 1];
    const b2 = soft[i + 2];
    if (b0 + b1 + b2 === 0) continue;
    const n0 = data[i] + ((255 - data[i]) * b0) / 255 * k;
    const n1 = data[i + 1] + ((255 - data[i + 1]) * b1) / 255 * k;
    const n2 = data[i + 2] + ((255 - data[i + 2]) * b2) / 255 * k;
    total += (n0 - data[i] + n1 - data[i + 1] + n2 - data[i + 2]) / 3;
    count += 1;
    data[i] = n0;
    data[i + 1] = n1;
    data[i + 2] = n2;
  }
  out.touched = count > 0;
  out.meanDelta = count > 0 ? total / count : 0;
  return out;
}
