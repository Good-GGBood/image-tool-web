/**
 * 镜头散景（bokeh）：按光圈形状把画面散开，并把亮点散成光斑。
 *
 * 和项目里其它几种模糊的分工：
 *   移轴     —— 按到一条线的距离算模糊量，内容是清楚的
 *   径向模糊 —— 沿着从中心出发的方向采样，做出「冲」的动感
 *   动感模糊 —— 沿一条直线采样，做出拖影
 *   光晕     —— 只取亮部揉开再滤色叠回，锐度不动
 *   这个     —— 整幅按光圈形状散开，亮点会膨成一块块同形状的光斑
 *
 * 存的是参数不是卷积核：预览与导出尺寸差好几倍，核得按目标尺寸现算。
 */

export const DEFAULT = { radius: 0, blades: 0, boost: 45, threshold: 70 };

/** 半径滑杆上限，折算成短边的 12%。 */
export const MAX_RADIUS = 100;

/** 光斑最多做到九边形（再多样子就看不出区别了）。 */
export const MAX_BLADES = 9;

/** 光圈全开时的最小边数，低于这个数就是圆孔。 */
export const MIN_BLADES = 3;

const TAU = Math.PI * 2;

export const PRESETS = [
  { key: "none", label: "不散", radius: 0, blades: 0, boost: 45, threshold: 70 },
  { key: "soft", label: "轻微", radius: 18, blades: 0, boost: 35, threshold: 72 },
  { key: "portrait", label: "人像散景", radius: 42, blades: 7, boost: 55, threshold: 68 },
  { key: "night", label: "夜景光斑", radius: 66, blades: 6, boost: 85, threshold: 58 },
  { key: "hexagon", label: "六边形光斑", radius: 52, blades: 6, boost: 40, threshold: 62 },
  { key: "big", label: "开到最大", radius: 100, blades: 0, boost: 70, threshold: 60 },
];

export function presetOf(key) {
  const found = PRESETS.find((p) => p.key === key);
  return found ? { ...found } : null;
}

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
  const blades = Math.round(num(o.blades, 0));
  return {
    radius: Math.round(clamp(num(o.radius, 0), 0, MAX_RADIUS)),
    // 0 是圆孔，否则夹到 3–9 边；2 边形是个线段，1 边形没意义
    blades: blades <= 0 ? 0 : Math.round(clamp(blades, MIN_BLADES, MAX_BLADES)),
    boost: Math.round(clamp(num(o.boost, 45), 0, 100)),
    threshold: Math.round(clamp(num(o.threshold, 70), 0, 100)),
  };
}

export function isIdentity(opts) {
  const o = normalize(opts);
  return o.radius <= 0;
}

/** 半径滑杆换算成像素（按短边）。 */
export function blurOf(radius, width, height) {
  const o = normalize({ radius });
  const short = Math.min(width, height);
  return Math.round((o.radius / MAX_RADIUS) * short * 0.12);
}

/**
 * 多边形光圈在某个角度上的「半径系数」。
 * 正多边形内切于半径 1 的圆：顶点方向系数为 1，边中点方向为 cos(π/k)。
 */
export function apertureAt(theta, blades) {
  if (!blades) return 1;
  const step = TAU / blades;
  // 折到 [0, step) 再算：|cos| 的周期是 π，直接按 step 折会少算一半
  const t = ((theta % step) + step) % step;
  const d = t - step / 2;
  const half = step / 2;
  return Math.cos(half) / Math.cos(d);
}

/**
 * 采样点表。向日葵排法（黄金角 + 面积均匀的半径）比规则格点更不容易出同心环。
 * 返回 [dx, dy, ...] 归一化到半径 1 的圆内，已经按光圈形状压过。
 */
export function tapsFor(blades, count) {
  const n = Math.max(1, Math.round(count));
  const out = new Float32Array(n * 2);
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const a = i * golden;
    const r = Math.sqrt((i + 0.5) / n);
    const k = apertureAt(a, blades);
    out[i * 2] = Math.cos(a) * r * k;
    out[i * 2 + 1] = Math.sin(a) * r * k;
  }
  return out;
}

/** 采样点数随半径走：小半径用不到那么多点，大半径少了会出花瓣。 */
export function tapCountFor(radiusPx) {
  return Math.round(clamp(radiusPx * 1.6, 8, 64));
}

function luma(r, g, b) {
  return (r * 0.299 + g * 0.587 + b * 0.114) / 255;
}

/**
 * @param {Uint8ClampedArray} data RGBA
 * @param {number} width
 * @param {number} height
 * @param {object} opts
 * @returns {{touched:boolean, radius:number, taps:number}}
 */
export function bokeh(data, width, height, opts) {
  if (isIdentity(opts) || width < 1 || height < 1) {
    return { touched: false, radius: 0, taps: 0 };
  }
  const o = normalize(opts);
  const r = blurOf(o.radius, width, height);
  if (r < 1) return { touched: false, radius: 0, taps: 0 };

  // 大半径先缩图再散：散景本来就把细节抹掉了，缩一半看不出来，采样数直接省四倍
  const scale = r >= 24 ? 4 : r >= 8 ? 2 : 1;
  const sw = Math.max(1, Math.floor(width / scale));
  const sh = Math.max(1, Math.floor(height / scale));
  const src = new Float32Array(sw * sh * 3);
  const alpha = new Uint8ClampedArray(sw * sh);

  // 缩放用盒式平均，顺便把透明像素排除在外（跟像素化同一条规矩）
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let sa = 0;
      let n = 0;
      // 颜色只累加有内容的像素，除以 solid 而不是 n：把透明当黑会把整块拖暗
      let solid = 0;
      for (let dy = 0; dy < scale && y * scale + dy < height; dy++) {
        const py = y * scale + dy;
        for (let dx = 0; dx < scale && x * scale + dx < width; dx++) {
          const i = (py * width + x * scale + dx) * 4;
          const a = data[i + 3];
          sa += a;
          n++;
          if (a === 0) continue;
          solid++;
          sr += data[i];
          sg += data[i + 1];
          sb += data[i + 2];
        }
      }
      const k = x + y * sw;
      alpha[k] = n ? Math.round(sa / n) : 0;
      const d = solid || 1;
      src[k * 3] = sr / d;
      src[k * 3 + 1] = sg / d;
      src[k * 3 + 2] = sb / d;
    }
  }

  const taps = tapCountFor(r / scale);
  const off = tapsFor(o.blades, taps);
  const boost = o.boost / 100;
  const thr = o.threshold / 100;
  const span = Math.max(1e-4, 1 - thr);
  const rr = r / scale;
  const out = new Float32Array(sw * sh * 3);

  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      let cr = 0;
      let cg = 0;
      let cb = 0;
      let wsum = 0;
      let hiSum = 0;
      for (let t = 0; t < taps; t++) {
        let fx = Math.round(x + off[t * 2] * rr);
        let fy = Math.round(y + off[t * 2 + 1] * rr);
        // 边缘夹取：补零会在四周糊出一圈暗框
        if (fx < 0) fx = 0;
        else if (fx > sw - 1) fx = sw - 1;
        if (fy < 0) fy = 0;
        else if (fy > sh - 1) fy = sh - 1;
        const j = (fy * sw + fx) * 3;
        const hi = clamp((luma(src[j], src[j + 1], src[j + 2]) - thr) / span, 0, 1);
        // 亮点算得更重：光圈里一颗灯泡散开是一块亮斑，不是一块灰
        const w = 1 + boost * hi;
        cr += src[j] * w;
        cg += src[j + 1] * w;
        cb += src[j + 2] * w;
        wsum += w;
        hiSum += hi;
      }
      const k = (x + y * sw) * 3;
      const meanHi = hiSum / taps;
      // 再把整块按「周围有多少亮」提一档：满档时亮部会顶到 255，就是光斑的边缘
      const lift = 1 + boost * meanHi;
      out[k] = (cr / wsum) * lift;
      out[k + 1] = (cg / wsum) * lift;
      out[k + 2] = (cb / wsum) * lift;
    }
  }

  // 放大回原尺寸（双线性），alpha 用最近邻：半透明处插值会出现灰边
  for (let y = 0; y < height; y++) {
    const sy = Math.min(sh - 1, (y + 0.5) / scale - 0.5);
    const y0 = Math.max(0, Math.floor(sy));
    const y1 = Math.min(sh - 1, y0 + 1);
    const fy = sy - y0;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (data[i + 3] === 0) continue;
      const sx = Math.min(sw - 1, (x + 0.5) / scale - 0.5);
      const x0 = Math.max(0, Math.floor(sx));
      const x1 = Math.min(sw - 1, x0 + 1);
      const fx = sx - x0;
      const a = (x0 + y0 * sw) * 3;
      const b = (x1 + y0 * sw) * 3;
      const c = (x0 + y1 * sw) * 3;
      const d = (x1 + y1 * sw) * 3;
      for (let ch = 0; ch < 3; ch++) {
        const top = out[a + ch] + (out[b + ch] - out[a + ch]) * fx;
        const bot = out[c + ch] + (out[d + ch] - out[c + ch]) * fx;
        data[i + ch] = top + (bot - top) * fy;
      }
    }
  }

  return { touched: true, radius: r, taps };
}
