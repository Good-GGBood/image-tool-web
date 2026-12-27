/**
 * 老照片做旧（vintage）：让一张图看起来像在抽屉里压了三十年。
 *
 * 三层叠起来：
 *   1. 褪色  —— 印相纸的染料会先掉对比、再把黑位抬起来（黑不再黑，是灰褐）
 *   2. 泛黄  —— 纸基氧化，整体往暖里偏，亮部比暗部黄得更多
 *   3. 损伤  —— 细划痕、斑点、四角磨损
 *
 * 和现有几个容易混的分工：
 *   分色调  —— 整幅按亮度染一个偏色，均匀、可控
 *   胶片颗粒 —— 均匀的颗粒度，跟位置无关
 *   调色的暗角 —— 一个光滑的径向渐变
 *   这个    —— 偏色跟"纸的氧化程度"走，损伤是结构性的（有方向、有位置）
 */

export const DEFAULT = { fade: 0, warm: 0, scratch: 0, dust: 0, edge: 0, seed: 12 };

export const PRESETS = [
  { key: "none", label: "不做旧", fade: 0, warm: 0, scratch: 0, dust: 0, edge: 0, seed: 12 },
  { key: "faded", label: "褪色", fade: 55, warm: 30, scratch: 0, dust: 10, edge: 18, seed: 12 },
  { key: "album", label: "相册里", fade: 42, warm: 52, scratch: 22, dust: 26, edge: 34, seed: 7 },
  { key: "drawer", label: "压箱底", fade: 68, warm: 74, scratch: 48, dust: 52, edge: 58, seed: 21 },
  { key: "ruined", label: "快烂了", fade: 84, warm: 88, scratch: 76, dust: 80, edge: 78, seed: 33 },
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
  return {
    fade: Math.round(clamp(num(o.fade, 0), 0, 100)),
    warm: Math.round(clamp(num(o.warm, 0), 0, 100)),
    scratch: Math.round(clamp(num(o.scratch, 0), 0, 100)),
    dust: Math.round(clamp(num(o.dust, 0), 0, 100)),
    edge: Math.round(clamp(num(o.edge, 0), 0, 100)),
    seed: Math.round(num(o.seed, 12)),
  };
}

export function isIdentity(opts) {
  const o = normalize(opts);
  return o.fade <= 0 && o.warm <= 0 && o.scratch <= 0 && o.dust <= 0 && o.edge <= 0;
}

/** 整数哈希：同一个 seed 每帧都一样，不靠 Math.random（否则一动滑杆整幅在抖）。 */
function hash(x, y, seed) {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

/** 把 [0,1) 的均匀值推成"大多是 0、偶尔冒一个尖"的稀疏分布。 */
function sparse(v, rate) {
  // rate 是"大概百分之几的格子会中"，总和中值保持一致
  const t = v * 100;
  return t < rate ? 1 - t / Math.max(1e-4, rate) : 0;
}

/**
 * @param {Uint8ClampedArray} data RGBA
 * @param {number} width
 * @param {number} height
 * @param {object} opts
 * @returns {{touched:boolean}}
 */
export function vintage(data, width, height, opts) {
  if (isIdentity(opts) || width < 1 || height < 1) return { touched: false };
  const o = normalize(opts);
  const kFade = o.fade / 100;
  const kWarm = o.warm / 100;
  const kEdge = o.edge / 100;
  const kDust = o.dust / 100;
  const kScratch = o.scratch / 100;

  const short = Math.min(width, height);
  // 划痕按尺寸定条数：小图上几十条就糊成一片，大图上少了看不出来
  const scratchCount = Math.round(kScratch * Math.max(2, (short / 26) | 0));
  const dustCount = Math.round(kDust * Math.max(20, ((width * height) / 900) | 0));

  // 划痕先算成表：每条一个 x 起点、倾角、长度、明暗，之后逐行查
  const scratches = [];
  for (let i = 0; i < scratchCount; i++) {
    const r1 = hash(i, 1, o.seed);
    const r2 = hash(i, 2, o.seed);
    const r3 = hash(i, 3, o.seed);
    const r4 = hash(i, 4, o.seed);
    scratches.push({
      x0: r1 * width,
      // 划痕几乎都是竖着的（相纸被抽出、被叠放时的擦伤），-0.25 到 0.25 的小倾斜
      dx: (r2 - 0.5) * 0.5,
      // y0 必须取整：行号是浮点的话 (py * width + x) * 4 就是小数，
      // 写进 Uint8ClampedArray 的下标会被当成普通属性丢掉，划痕一条都画不出来
      y0: Math.round(r3 * height),
      len: (0.15 + r4 * 0.85) * height,
      // 一半是亮痕（乳剂被刮掉露出纸基），一半是暗痕（灰垢积在划痕里）
      light: hash(i, 5, o.seed) > 0.42,
      strength: 0.25 + hash(i, 6, o.seed) * 0.75,
    });
  }

  // 边缘磨损：四边各记一条"从边上往里褪"的宽度
  const edgeW = Math.max(1, short * 0.18 * kEdge);

  // 左右两边的系数与行无关，先算成表；上下两边的逐行算
  const colEdge = new Float32Array(width);
  if (kEdge > 0) {
    for (let x = 0; x < width; x++) {
      const dx = Math.min(x, width - 1 - x);
      const t = 1 - Math.min(1, dx / edgeW);
      colEdge[x] = t * t;
    }
  }

  for (let y = 0; y < height; y++) {
    // 上下边的系数
    let eRow = 0;
    if (kEdge > 0) {
      const dy = Math.min(y, height - 1 - y);
      const t = 1 - Math.min(1, dy / edgeW);
      eRow = t * t;
    }

    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (data[i + 3] === 0) continue;
      // 四边取更重的那一侧：角上会被两条边叠着老化，正是照片角上先烂的样子
      const e = kEdge > 0 ? Math.max(eRow, colEdge[x]) : 0;

      let r = data[i];
      let g = data[i + 1];
      let b = data[i + 2];
      const l = (r * 0.299 + g * 0.587 + b * 0.114) / 255;

      // 1) 褪色：对比往中间收，同时黑位抬起来（老照片的黑是灰褐，不是纯黑）
      //    只收对比不收黑位的话，整张会像"加了层白"，而不是"掉了色"
      if (kFade > 0) {
        const c = 1 - 0.42 * kFade;
        r = (r - 128) * c + 128;
        g = (g - 128) * c + 128;
        b = (b - 128) * c + 128;
        const lift = 26 * kFade;
        r += lift * 1.02;
        g += lift * 0.96;
        b += lift * 0.8;
      }

      // 2) 泛黄：纸基氧化。亮部黄得更厉害（纸是从表面开始黄的，亮处厚）
      if (kWarm > 0) {
        const w = kWarm * (0.55 + 0.45 * l);
        r += 30 * w;
        g += 14 * w;
        b -= 24 * w;
      }

      // 3) 四边磨损：边缘被摸得发白偏黄，还掉一点对比
      if (e > 0) {
        r += 34 * e;
        g += 24 * e;
        b += 6 * e;
      }

      // 4) 斑点：稀疏的深色小点（霉斑、灰垢）
      if (kDust > 0) {
        // 取 2×2 一组，让它是一小团而不是单像素（单像素在缩图上等于看不见）
        const gx = x >> 1;
        const gy = y >> 1;
        const v = hash(gx, gy, o.seed + 91);
        const hit = sparse(v, 100 * kDust * 0.06);
        if (hit > 0) {
          // 每团只亮一半、暗一半，看起来才像脏而不像噪点
          const tone = hash(gx, gy, o.seed + 17) > 0.5 ? 1 : -1;
          const amt = hit * (18 + kDust * 40) * tone;
          r -= amt * 0.9;
          g -= amt * 0.85;
          b -= amt * 0.75;
        }
      }

      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
    }
  }

  // 5) 划痕单独一轮：它要跨行连成线，逐行算的话每行的起点都会抖
  if (scratchCount > 0) {
    for (let s = 0; s < scratches.length; s++) {
      const sc = scratches[s];
      const steps = Math.max(1, Math.round(sc.len));
      for (let t = 0; t < steps; t++) {
        const px = sc.x0 + sc.dx * t + (hash(s, t, o.seed + 5) - 0.5) * 0.6;
        const py = sc.y0 + t;
        if (py >= height) break;
        const x = Math.round(px);
        if (x < 0 || x >= width) continue;
        // 划痕是断断续续的：一路到底的直线看着像画上去的
        if (hash(s, t, o.seed + 11) > 0.82) continue;
        const amt = 255 * sc.strength * (sc.light ? 0.42 : -0.3);
        const i = (py * width + x) * 4;
        if (data[i + 3] === 0) continue;
        data[i] += amt;
        data[i + 1] += sc.light ? amt * 0.97 : amt * 0.9;
        data[i + 2] += sc.light ? amt * 0.84 : amt * 0.76;
      }
    }
  }

  // 6) 大块的污渍：dust 只做小点的话，整幅像撒了胡椒而不是旧；补几片云状暗斑
  if (kDust > 0) {
    const blotches = Math.round(kDust * 7);
    for (let bIdx = 0; bIdx < blotches; bIdx++) {
      const cx = hash(bIdx, 31, o.seed) * width;
      const cy = hash(bIdx, 32, o.seed) * height;
      const rad = (0.05 + hash(bIdx, 33, o.seed) * 0.13) * short;
      const dark = hash(bIdx, 34, o.seed) > 0.5;
      const x0 = Math.max(0, Math.floor(cx - rad));
      const x1 = Math.min(width - 1, Math.ceil(cx + rad));
      const y0 = Math.max(0, Math.floor(cy - rad));
      const y1 = Math.min(height - 1, Math.ceil(cy + rad));
      const amt = (dark ? -1 : 1) * 16 * kDust;
      for (let y = y0; y <= y1; y++) {
        const dy = (y - cy) / rad;
        for (let x = x0; x <= x1; x++) {
          const dx = (x - cx) / rad;
          const d2 = dx * dx + dy * dy;
          if (d2 > 1) continue;
          // 软边：用 (1-d²)² 让中间实、边上淡，硬边会看出是个圆
          const w = (1 - d2) * (1 - d2) * amt;
          const i = (y * width + x) * 4;
          if (data[i + 3] === 0) continue;
          data[i] += w;
          data[i + 1] += w * 0.92;
          data[i + 2] += w * 0.7;
        }
      }
    }
  }

  return { touched: true };
}
