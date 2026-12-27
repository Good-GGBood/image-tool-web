// 去雾：把大气散射造成的灰白薄纱剥掉。
// 原理是暗通道先验（He et al.）：无雾的自然图像里，每个小窗口总有某个通道很暗；
// 起雾后这个"暗通道"被大气光抬平了 —— 抬了多少，就说明雾有多厚。
//
// 三个要点：
// 1. 暗通道要有最小值滤波（形态学腐蚀），用单调队列做到每像素 O(1)；
// 2. 大气光不是"最亮的像素"，是暗通道最亮那批像素处的原图值（最亮像素很可能是灯或雪）；
// 3. 透射率要留底（t0），否则雾最浓处除以接近 0 会把噪点放大成一片黑斑。

export const DEFAULT = { strength: 0, radius: 15, omega: 0.95, t0: 0.12 };

export const MAX_RADIUS = 40;
export const MIN_RADIUS = 3;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const num = (v, fallback) => {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

/** 参数归一化：强度 0–100、半径夹在 3–40、omega 0–1、t0 0.02–0.5 */
export function normalize(opts) {
  const o = opts ?? {};
  return {
    strength: clamp(num(o.strength, DEFAULT.strength), 0, 100),
    radius: Math.round(clamp(num(o.radius, DEFAULT.radius), MIN_RADIUS, MAX_RADIUS)),
    omega: clamp(num(o.omega, DEFAULT.omega), 0, 1),
    t0: clamp(num(o.t0, DEFAULT.t0), 0.02, 0.5),
  };
}

export function isIdentity(opts) {
  const o = normalize(opts ?? {});
  return !(o.strength > 0.01);
}

/**
 * 一维滑动最小值（单调队列，摊还 O(1)/像素）。
 * 边界不做补边而是缩窗口：补边会在图边造出一圈"假的最暗值"，把边缘的雾留得比中间厚。
 * @param {Float32Array} src
 * @param {number} width
 * @param {number} height
 * @param {number} radius
 * @param {"h"|"v"} axis
 * @returns {Float32Array}
 */
export function slideMin(src, width, height, radius, axis) {
  const r = Math.max(1, Math.round(radius));
  const out = new Float32Array(src.length);
  const horizontal = axis !== "v";
  const outer = horizontal ? height : width;
  const inner = horizontal ? width : height;
  const at = horizontal ? (a, b) => a * width + b : (a, b) => b * width + a;

  // 队列里存下标，值单调递增：队首永远是窗口最小值
  const q = new Int32Array(inner);
  for (let a = 0; a < outer; a += 1) {
    let head = 0;
    let tail = 0;
    for (let b = 0; b < inner; b += 1) {
      const v = src[at(a, b)];
      while (tail > head && src[at(a, q[tail - 1])] >= v) tail -= 1;
      q[tail] = b;
      tail += 1;
      // 右边还没进队的不影响"左侧半径内"的最小值，但窗口是对称的，
      // 所以推到一个位置就写 b-r：它的窗口 [b-2r, b] 这时刚好全部进队了。
      const target = b - r;
      if (target >= 0) {
        while (q[head] < target - r) head += 1;
        out[at(a, target)] = src[at(a, q[head])];
      }
    }
    // 收尾：右侧窗口被裁短，队首继续往后让
    for (let b = Math.max(0, inner - r); b < inner; b += 1) {
      while (head < tail && q[head] < b - r) head += 1;
      if (head < tail) out[at(a, b)] = src[at(a, q[head])];
    }
  }
  return out;
}

/** 暗通道：每像素取 RGB 最小值 */
export function darkChannel(data, width, height) {
  const out = new Float32Array(width * height);
  for (let i = 0, p = 0; i < out.length; i += 1, p += 4) {
    out[i] = Math.min(data[p], data[p + 1], data[p + 2]);
  }
  return out;
}

/**
 * 大气光：暗通道最亮的千分之一那批像素的平均色。
 * 两个"不取"：不取全图最亮像素（那往往是一盏灯或一片雪，取它会把整幅压暗），
 * 也不取那批里的单个最亮像素（高光、镜面反射都会混进来，一个坏点就能改掉整幅的底）。
 * 平均能挡住孤立高光，代价是如果整幅没有成片的雾（比如只有几块彩色物体），
 * 估出来的大气光会偏色 —— 那时候该调小"去雾比例"，而不是硬套。
 * @returns {{r:number,g:number,b:number,level:number}}
 */
export function estimateAtmosphere(data, dark, width, height) {
  const total = width * height;
  if (!total) return { r: 255, g: 255, b: 255, level: 255 };
  const pick = Math.max(1, Math.round(total * 0.001));
  const hist = new Uint32Array(256);
  for (let i = 0; i < total; i += 1) hist[Math.min(255, dark[i] | 0)] += 1;
  let seen = 0;
  let level = 0;
  for (let v = 255; v >= 0; v -= 1) {
    seen += hist[v];
    if (seen >= pick) {
      level = v;
      break;
    }
  }
  let sr = 0;
  let sg = 0;
  let sb = 0;
  let n = 0;
  for (let i = 0, p = 0; i < total; i += 1, p += 4) {
    if ((dark[i] | 0) < level) continue;
    sr += data[p];
    sg += data[p + 1];
    sb += data[p + 2];
    n += 1;
  }
  if (!n) return { r: 255, g: 255, b: 255, level };
  return { r: Math.round(sr / n), g: Math.round(sg / n), b: Math.round(sb / n), level };
}

/**
 * 透射率图：t = 1 − ω · min(逐通道除以大气光后的最小值再最小值滤波)。
 * 大气光先夹到 ≥1，否则除以 0 会得到 Infinity，整幅变黑。
 */
export function transmissionMap(data, width, height, atmosphere, omega, radius) {
  const ar = Math.max(1, atmosphere.r);
  const ag = Math.max(1, atmosphere.g);
  const ab = Math.max(1, atmosphere.b);
  const raw = new Float32Array(width * height);
  for (let i = 0, p = 0; i < raw.length; i += 1, p += 4) {
    raw[i] = Math.min(data[p] / ar, data[p + 1] / ag, data[p + 2] / ab);
  }
  const mined = slideMin(raw, width, height, radius, "h");
  const smooth = slideMin(mined, width, height, radius, "v");
  const t = new Float32Array(smooth.length);
  for (let i = 0; i < smooth.length; i += 1) t[i] = 1 - omega * smooth[i];
  return t;
}

/**
 * 就地去雾：J = (I − A) / max(t, t0) + A，再按 strength 与原样混。
 * @param {Uint8ClampedArray} data RGBA
 * @param {number} width
 * @param {number} height
 * @param {object} opts
 * @returns {{touched:boolean, atmosphere:{r:number,g:number,b:number}, meanT:number}}
 */
export function dehaze(data, width, height, opts = {}) {
  const o = normalize(opts);
  const still = { touched: false, atmosphere: { r: 0, g: 0, b: 0 }, meanT: 1 };
  if (!(o.strength > 0.01) || width < 1 || height < 1) return still;

  const dark = darkChannel(data, width, height);
  const atmosphere = estimateAtmosphere(data, dark, width, height);
  const t = transmissionMap(data, width, height, atmosphere, o.omega, o.radius);

  const k = o.strength / 100;
  const t0 = o.t0;
  const air = [atmosphere.r, atmosphere.g, atmosphere.b];
  let sumT = 0;
  let nT = 0;
  let touched = false;

  for (let i = 0, p = 0; i < t.length; i += 1, p += 4) {
    if (data[p + 3] === 0) continue;
    const tv = t[i] < t0 ? t0 : t[i];
    sumT += tv;
    nT += 1;
    for (let c = 0; c < 3; c += 1) {
      const a = air[c];
      const v = (data[p + c] - a) / tv + a;
      const mixed = data[p + c] + (v - data[p + c]) * k;
      const out = mixed < 0 ? 0 : mixed > 255 ? 255 : mixed;
      if (out !== data[p + c]) touched = true;
      data[p + c] = out;
    }
  }
  return { touched, atmosphere, meanT: nT ? sumT / nT : 1 };
}
