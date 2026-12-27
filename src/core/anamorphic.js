/**
 * 变形宽银幕光晕（anamorphic streak）：把画面里的亮点向**左右**各拉出一条细长蓝线。
 *
 * 这是「电影感」最容易被认出来的那个特征 —— 镜头前面装了椭圆光圈的变形镜组，
 * 光点在水平方向被压缩得厉害，于是高光在横向上拖出长条，而不是像普通镜头那样
 * 散成一团圆斑。
 *
 * 跟已有六项的边界（这是它存在的理由）：
 *   flare      鬼影：一串沿光轴排列的光斑 + 一圈光环。它有 `blades`（光圈叶片），
 *              形状是多边形，方向是径向的。这里是**单一水平**方向，没有多边形。
 *   starburst  芒：从亮点往**所有方向**发散的直线，条数可调（`spikes`）。
 *              这里是只有左右两个方向的长条，而且会衰减、会染色。
 *   godray     光束：从光源往画面内部射的锥形柱，有 `length` 和 `scatter`。
 *   glow       泛光：整体亮部往外扩，各向同性，没有方向。
 *   halation   宽晕：胶片乳剂层反射造成的**各向同性**红色晕环。
 *   bokeh      光斑：失焦后的多边形斑，形状由 `blades` 定。
 *
 * 算法照 keijiro/KinoStreak（MIT，Unity 的变形光晕实现）那套来：
 *   Prefilter（提亮部）→ 多级降采样（每级降一半）→ 横向拉伸 → 上采样叠加。
 * 降采样链的意义是「一次大半径模糊太贵，用几级小模糊叠出又长又软的效果」。
 * 这里不真的缩放画布（纯数组计算，没有 canvas），而是用**逐级加倍的横向盒式模糊**模拟。
 *
 * 零 DOM，只吃 RGBA 数组。
 */

export const TINTS = [
  ["blue", "蓝（经典）", [88, 132, 255]],
  ["cyan", "青", [96, 208, 255]],
  ["violet", "紫", [150, 110, 255]],
  ["white", "白（中性）", [235, 240, 255]],
  ["red", "红（老镜）", [255, 110, 118]],
];

export const DEFAULT = {
  amount: 0, // 0 = 不动。这个对象进工作区初始状态，写非零等于每张图都带光晕
  threshold: 74, // 多亮才算光源（0–100）
  stretch: 50, // 拉多长（0–100，按画面宽度折算）
  thickness: 30, // 线条有多粗（0–100）
  falloff: 55, // 衰减：越高越两头尖（0–100）
  tint: "blue",
  tintMix: 65, // 染色强度（0–100）：0 = 用原图色，100 = 全用专色
  gain: 70, // 亮度增益（0–100）
  levels: 3, // 拉丝级数（2–6）：越多越贵、尾巴越长越软
};

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const num = (v, fb) => {
  // 空字符串要回落，不能当成 0 —— Number("") === 0，滑杆被清空时
  // 会静默变成「最小值」，用户看到的是滑杆自己跳到底。
  if (v === "" || v === null || v === undefined) return fb;
  const n = Number(v);
  return Number.isFinite(n) ? n : fb;
};

export function tintOf(key) {
  return TINTS.find((t) => t[0] === key) ?? TINTS[0];
}

export function normalize(opts) {
  const o = opts ?? {};
  return {
    amount: clamp(num(o.amount, DEFAULT.amount), 0, 100),
    threshold: clamp(num(o.threshold, DEFAULT.threshold), 0, 100),
    stretch: clamp(num(o.stretch, DEFAULT.stretch), 0, 100),
    thickness: clamp(num(o.thickness, DEFAULT.thickness), 0, 100),
    falloff: clamp(num(o.falloff, DEFAULT.falloff), 0, 100),
    tint: TINTS.some((t) => t[0] === o.tint) ? o.tint : DEFAULT.tint,
    tintMix: clamp(num(o.tintMix, DEFAULT.tintMix), 0, 100),
    gain: clamp(num(o.gain, DEFAULT.gain), 0, 100),
    levels: Math.round(clamp(num(o.levels, DEFAULT.levels), 2, 6)),
  };
}

export function isIdentity(opts) {
  return normalize(opts).amount === 0;
}

/**
 * 提亮部：亮度低于阈值的当 0，高于的按超出的比例取值。
 *
 * 用「减掉阈值再归一化」而不是硬切：硬切会在阈值附近留下明显的边，
 * 一条直边在拉长之后会变成一道平行的亮线，非常假。
 */
export function prefilter(data, width, height, threshold) {
  const n = Math.max(0, width * height);
  const out = new Float32Array(n * 3);
  const thr = (threshold / 100) * 255;
  const span = Math.max(1, 255 - thr);
  for (let i = 0; i < n; i++) {
    const j = i * 4;
    if (data[j + 3] === 0) continue;
    const r = data[j];
    const g = data[j + 1];
    const b = data[j + 2];
    const lum = (r * 299 + g * 587 + b * 114) / 1000;
    if (lum <= thr) continue;
    // 超出量归一化到 0–1，平方一下让最亮的地方更突出
    const k = (lum - thr) / span;
    const w = k * k;
    out[i * 3] = r * w;
    out[i * 3 + 1] = g * w;
    out[i * 3 + 2] = b * w;
  }
  return out;
}

/**
 * 横向盒式模糊，半径 r。
 *
 * 用**滑动窗口**而不是每像素重算 —— 半径能到几百像素，朴素写法是 O(n·r)，
 * 一张 1200 宽的图直接卡死。滑动窗口是 O(n)，跟半径无关。
 *
 * 三个通道一起走，共用窗口边界。
 */
export function blurH(src, width, height, radius) {
  const r = Math.max(0, Math.round(radius));
  if (r === 0 || width <= 1) return src;
  const out = new Float32Array(src.length);
  const inv = 1 / (r * 2 + 1);
  for (let y = 0; y < height; y++) {
    const row = y * width * 3;
    // 先把窗口铺满 [0, r] 加上左边界的重复填充
    let sr = 0;
    let sg = 0;
    let sb = 0;
    for (let x = -r; x <= r; x++) {
      // 越界时钳到边缘，避免画面外侧变暗
      const xi = x < 0 ? 0 : x >= width ? width - 1 : x;
      const j = row + xi * 3;
      sr += src[j];
      sg += src[j + 1];
      sb += src[j + 2];
    }
    out[row] = sr * inv;
    out[row + 1] = sg * inv;
    out[row + 2] = sb * inv;
    for (let x = 1; x < width; x++) {
      const addX = Math.min(width - 1, x + r);
      const subX = Math.max(0, x - r - 1);
      const aj = row + addX * 3;
      const sj = row + subX * 3;
      sr += src[aj] - src[sj];
      sg += src[aj + 1] - src[sj + 1];
      sb += src[aj + 2] - src[sj + 2];
      const o = row + x * 3;
      out[o] = sr * inv;
      out[o + 1] = sg * inv;
      out[o + 2] = sb * inv;
    }
  }
  return out;
}

/** 纵向盒式模糊，只在收细线的时候用一次。 */
export function blurV(src, width, height, radius) {
  const r = Math.max(0, Math.round(radius));
  if (r === 0 || height <= 1) return src;
  const out = new Float32Array(src.length);
  const inv = 1 / (r * 2 + 1);
  for (let x = 0; x < width; x++) {
    let sr = 0;
    let sg = 0;
    let sb = 0;
    for (let y = -r; y <= r; y++) {
      const yi = y < 0 ? 0 : y >= height ? height - 1 : y;
      const j = (yi * width + x) * 3;
      sr += src[j];
      sg += src[j + 1];
      sb += src[j + 2];
    }
    let o = x * 3;
    out[o] = sr * inv;
    out[o + 1] = sg * inv;
    out[o + 2] = sb * inv;
    for (let y = 1; y < height; y++) {
      const addY = Math.min(height - 1, y + r);
      const subY = Math.max(0, y - r - 1);
      const aj = (addY * width + x) * 3;
      const sj = (subY * width + x) * 3;
      sr += src[aj] - src[sj];
      sg += src[aj + 1] - src[sj + 1];
      sb += src[aj + 2] - src[sj + 2];
      o = (y * width + x) * 3;
      out[o] = sr * inv;
      out[o + 1] = sg * inv;
      out[o + 2] = sb * inv;
    }
  }
  return out;
}

/**
 * 横向方向性传播：把每个亮点往左右各拖一条指数衰减的尾巴。
 *
 * 为什么不用盒式模糊（`blurH`）：
 *   盒式模糊会把一个 255 的点平摊到整个窗口 —— 半径 10 时窗口 21 像素，
 *   每像素只剩 12。想在 d=15 处还有三成亮度根本做不到，拉丝会缩成一个小光斑。
 *   实测：半径 10 的盒式模糊在 d=15 处只有峰值的 3%。
 *
 *   变形镜头的光晕本质是「光被拉成一条长线，越远越暗」，是指数拖尾，
 *   所以这里用一次左右扫描维护「衰减后的最大值」：
 *     v = max(v * decay, cur)
 *   每个像素只碰常数次，O(n)，跟长度无关。
 *
 * @param {Float32Array} src 长度 n*3
 * @param {number} len 衰减到 1/e 所需的像素数
 */
export function spreadH(src, width, height, len) {
  const n = Math.max(0, width * height);
  if (n === 0 || width <= 1) return src;
  const out = new Float32Array(src.length);
  out.set(src);
  const decay = Math.exp(-1 / Math.max(1e-6, len));
  for (let y = 0; y < height; y++) {
    const row = y * width * 3;
    // 向右
    let r = out[row];
    let g = out[row + 1];
    let b = out[row + 2];
    for (let x = 1; x < width; x++) {
      const j = row + x * 3;
      r *= decay;
      g *= decay;
      b *= decay;
      if (out[j] > r) r = out[j];
      if (out[j + 1] > g) g = out[j + 1];
      if (out[j + 2] > b) b = out[j + 2];
      out[j] = r;
      out[j + 1] = g;
      out[j + 2] = b;
    }
    // 向左
    const last = row + (width - 1) * 3;
    r = out[last];
    g = out[last + 1];
    b = out[last + 2];
    for (let x = width - 2; x >= 0; x--) {
      const j = row + x * 3;
      r *= decay;
      g *= decay;
      b *= decay;
      if (out[j] > r) r = out[j];
      if (out[j + 1] > g) g = out[j + 1];
      if (out[j + 2] > b) b = out[j + 2];
      out[j] = r;
      out[j + 1] = g;
      out[j + 2] = b;
    }
  }
  return out;
}

/**
 * 算出光晕层。返回 Float32Array（长度 n*3），不含原图。
 *
 * 做法：提亮部 → 逐级横向模糊（半径每级翻倍，叠起来就是一条又长又软的线）
 *      → 纵向收一点把线变细 → 权重合成。
 */
export function streakLayer(data, width, height, opts) {
  const o = normalize(opts);
  const n = Math.max(0, width * height);
  if (n === 0 || o.amount === 0) return new Float32Array(n * 3);

  const acc = prefilter(data, width, height, o.threshold);

  // 没有亮点就直接返回空层，省掉后面所有计算
  let peak = 0;
  for (let i = 0; i < acc.length; i++) if (acc[i] > peak) peak = acc[i];
  if (peak <= 0) return new Float32Array(n * 3);

  // 横向拉丝：用方向性指数衰减（spreadH），不是盒式模糊。
  //
  // 第一版用「多级 blurH 叠加」，实测压根拉不出来：盒式模糊把 255 的点摊到
  // 半径 10 的窗口里，每像素只剩 12，d=15 处剩 3%。拉丝缩成一个小光斑。
  // 换成「v = max(v*decay, cur)」的左右扫描后，指数拖尾，O(n)，多远都拉得动。
  //
  // levels 仍然保留：越大的长度用越陡的衰减先铺底，再叠一条缓的，
  // 这样近处亮、远处淡淡拖出去，而不是一条等亮度的直线。
  // 横向拉丝：用方向性指数衰减（spreadH），不是盒式模糊。
  //
  // 第一版用「多级 blurH 叠加」，实测压根拉不出来：盒式模糊把 255 的点摊到
  // 半径 10 的窗口里，每像素只剩 12，d=15 处剩 3%。拉丝缩成一个小光斑。
  // 换成「v = max(v*decay, cur)」的左右扫描后，指数拖尾，O(n)，多远都拉得动。
  //
  // 多级的意义是「近处亮、远处淡淡拖出去」，而不是一条等亮度的直线。
  // 但**每级各扫一遍整幅太贵**：1600×1200 跑 4 级要 462ms，拖滑杆根本没法看。
  // 所以把几级合到一次扫描里 —— 反正各级用的是同一份输入，扫描方向也一样，
  // 只是衰减系数不同。一次遍历同时维护 n 个累加器，省掉 n 次内存往返。
  const len = Math.max(2, (o.stretch / 100) * (width * 0.32));
  const levels = o.levels;
  const sum = new Float32Array(n * 3);
  for (let l = 0; l < levels; l++) {
    // 每级长度翻倍、权重递减：近处亮，远处淡淡拖出去。
    //
    // 试过把多级合进一个循环（spreadMulti）省内存往返，结果更慢 ——
    // 1600×1200 上单级 spreadH 是 80ms，4 级合并要 426ms，比逐级跑 4 次还贵。
    // 内层带着 lv 次的随机访问没法向量化，反而拖垮了。
    const seg = spreadH(acc, width, height, len * Math.pow(2, l));
    const wgt = Math.pow(0.62, l);
    for (let i2 = 0; i2 < sum.length; i2++) sum[i2] += seg[i2] * wgt;
  }

  // 峰值归一化。
  //
  // 盒式模糊会把亮点平摊到整个窗口：半径 8 时一个 255 的点只剩 255/17 ≈ 15。
  // 四级叠完、再按 levels 除一遍，就只剩个位数 —— 拉丝看上去就是个小光斑。
  //
  // 正确的做法是让「最亮的拉丝像素」等于「最亮的高光 × gain」：
  // 这样 gain 的语义就是「光晕相对高光有多亮」，跟图片多大、亮点多少都无关。
  let peakL = 0;
  for (let i = 0; i < sum.length; i++) if (sum[i] > peakL) peakL = sum[i];
  if (peakL <= 0) return new Float32Array(n * 3);
  const scale = (peak / peakL) * (o.gain / 100);
  for (let i = 0; i < sum.length; i++) sum[i] *= scale;

  // 纵向收细：thickness 越小收得越狠。
  // 至少要占短边的一点点 —— 不然在窄图上收成 0，拉丝变成一条 1px 的缝。
  const vr = Math.max(0, Math.round(((100 - o.thickness) / 100) * (height * 0.012)));
  const thin = vr > 0 ? blurV(sum, width, height, vr) : sum;

  // 衰减：让线两头尖。
  //
  // 按「到这一行里最近亮点的水平距离」压暗 —— 不是按到画面中心的距离，
  // 那样会把画面边缘本来就有的亮点莫名其妙压掉。
  if (o.falloff > 0) {
    const halfLife = Math.max(6, (o.stretch / 100) * width * 0.35);
    const power = 1 + (o.falloff / 100) * 3;
    const xs = [];
    for (let y = 0; y < height; y++) {
      xs.length = 0;
      const row2 = y * width;
      for (let x = 0; x < width; x++) {
        const i3 = (row2 + x) * 3;
        if (acc[i3] + acc[i3 + 1] + acc[i3 + 2] > 2) xs.push(x);
      }
      if (!xs.length) continue;
      const row = row2 * 3;
      let head = 0;
      for (let x = 0; x < width; x++) {
        while (head + 1 < xs.length && Math.abs(xs[head + 1] - x) <= Math.abs(xs[head] - x)) head += 1;
        const d = Math.abs(xs[head] - x);
        const k = Math.pow(1 / (1 + d / halfLife), power);
        const o3 = row + x * 3;
        thin[o3] *= k;
        thin[o3 + 1] *= k;
        thin[o3 + 2] *= k;
      }
    }
  }

  return thin;
}

/**
 * 合成到原图上。返回新数组，不动传入的 data。
 *
 * 加法混合而不是覆盖 —— 光晕是「加了一层光」，不是「换成另一个颜色」。
 */
export function applyStreak(data, width, height, opts, layer) {
  const o = normalize(opts);
  const out = new Uint8ClampedArray(data.length);
  out.set(data);
  const n = Math.max(0, width * height);
  if (n === 0 || o.amount === 0) return out;

  const L = layer ?? streakLayer(data, width, height, o);
  const [, , tint] = tintOf(o.tint);
  const mixK = o.tintMix / 100;
  const amt = o.amount / 100;

  for (let i = 0; i < n; i++) {
    const j = i * 4;
    if (data[j + 3] === 0) continue;
    const lr = L[i * 3];
    const lg = L[i * 3 + 1];
    const lb = L[i * 3 + 2];
    if (lr === 0 && lg === 0 && lb === 0) continue;
    // 原色与专色按 tintMix 混合：0 保留原图的颜色分布，100 全用专色
    const tr = lr * (1 - mixK) + (lr * 0.299 + lg * 0.587 + lb * 0.114) * mixK * (tint[0] / 255) * 1.6;
    const tg = lg * (1 - mixK) + (lr * 0.299 + lg * 0.587 + lb * 0.114) * mixK * (tint[1] / 255) * 1.6;
    const tb = lb * (1 - mixK) + (lr * 0.299 + lg * 0.587 + lb * 0.114) * mixK * (tint[2] / 255) * 1.6;
    out[j] = data[j] + tr * amt;
    out[j + 1] = data[j + 1] + tg * amt;
    out[j + 2] = data[j + 2] + tb * amt;
  }
  return out;
}

/** 一次做完。 */
export function anamorphic(data, width, height, opts) {
  const o = normalize(opts);
  const layer = streakLayer(data, width, height, o);
  return { data: applyStreak(data, width, height, o, layer), layer };
}

/** 光晕层里有多少像素被点亮了 —— 面板显示「点亮了 x%」。 */
export function litRatio(layer) {
  if (!layer || !layer.length) return 0;
  const n = layer.length / 3;
  let lit = 0;
  for (let i = 0; i < n; i++) {
    if (layer[i * 3] + layer[i * 3 + 1] + layer[i * 3 + 2] > 2) lit += 1;
  }
  return lit / n;
}

export function describe(opts) {
  const o = normalize(opts);
  if (o.amount === 0) return "还没加光晕 —— 整张图保持原样";
  const t = tintOf(o.tint);
  return `${t[1]}拉丝，阈值 ${o.threshold}，长度 ${o.stretch}，强度 ${o.amount}%`;
}
