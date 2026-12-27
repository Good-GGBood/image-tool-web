// 扫描件增强：把「手机拍的书页」拉成「看起来像扫出来的」。
//
// 与相邻功能的边界：
//   - 色阶（levels.js）是拿整幅的黑白场做三点重映射：纸背哪儿亮哪儿暗它管不了，
//     一张右上角打光不足的书页，拉完是「一边白一边灰」。
//   - 白平衡（whitebalance.js）按灰度世界算一个通道增益：纸是暖黄的时候它能把黄去掉，
//     但去不掉「左边亮右边暗」这种空间上的不均匀。
//   - 阴影高光（shadowhighlight.js）提的是局部层次，不认「纸」和「字」，提完了纸背的灰还在。
// 这里做的是另一件事：**先把纸背当成照明场估出来、除掉，再按纸是白的、墨是黑的去定调。**
//
// 三步：
//   ① 估照明场 —— 把亮度大幅缩小再放大回来（等价于一个半径极大的平滑），得到一张「这张纸
//      本该多亮」的地图。字比纸背小得多，缩到几十像素之后字被平均掉了，剩下的就是纸背。
//   ② 除掉它 —— 每个像素乘 `参考亮度 / 照明场`，纸背就平了。参考亮度取照明场的高分位，
//      也就是「这片纸里最亮的那一档」，跟着原图的曝光走，不用手调。
//   ③ 定调 —— 纸往纯白推、墨往纯黑压、中间再绕「纸墨中线」拉一次对比。
//
// 颜色是跟着亮度走的：所有处理都在亮度上算，最后按 `目标亮度 / 原亮度` 给三个通道乘同一个系数，
// 所以红章还是红的、蓝图还是蓝的，不会像分通道各拉各的那样把印色拉成灰。

export const DEFAULT = { amount: 0, level: 70, paper: 65, text: 50, punch: 45 };

/**
 * 照明场的格距（像素）：一格至少这么宽，短边 / 8 再夹在这个区间里。
 *
 * 这个数字必须比字粗 —— 一格要是整格落在笔画里，这一格就找不到纸，
 * 会被当成「这里本来就暗」，除掉照明场时反而把字往上乘、把字洗白。
 * 反过来说，格距太大就只剩几个大方块，纸背上「靠窗口那一半更亮」的渐变估不出来。
 * 8–96 是这两个要求之间的窗口，实际取「短边 / 8」再夹进去。
 */
export const BG_CELL_MIN = 8;
export const BG_CELL_MAX = 96;
export const BG_CELL_DIV = 8;

/** 旧名字留着：它是「照明场最细不会细过这个像素数」的等价说法。 */
export const BG_SHORT = BG_CELL_MAX;

/**
 * 照明场的下限，按参考亮度的比例算。
 *
 * 一格整格都落在笔画/照片里时，这一格找不到纸，会把墨本身当成「这里的纸就这么暗」，
 * 于是除掉照明场时把墨往上乘 —— 字被洗白。纸的照明再差也不会掉到最亮处的三分之一以下，
 * 按这条给个地板，最坏也只是提亮到 3 倍，不会把黑字冲成白纸。
 */
export const FIELD_FLOOR = 0.34;

/** 纸白推升的亮度起点与终点：低于 lo 一点不动，高于 hi 直接推满。 */
export const PAPER_LO = 150;
export const PAPER_HI = 232;

/** 提神的旋转中心：取纸（255 附近）与墨（0 附近）之间偏纸一侧，拉对比时纸才不掉下来。 */
export const PIVOT = 180;

/** 压黑只在这条亮度以下生效，避免把中间的灰层次一起压成墨点。 */
export const DARK_HI = 110;

/**
 * 色度到这里就算「完全是有彩色」，一点压黑与提神都不给（0 = 只认中性色）。
 * 取 70：淡黄的信纸（差 20）仍然算纸，红章（差 160）完全保住，荧光笔（差 120）也保住。
 */
export const CHROMA_GUARD = 70;

export const PRESETS = [
  { key: "none", label: "不处理", amount: 0, level: 70, paper: 65, text: 50, punch: 45 },
  { key: "copy", label: "复印件", amount: 100, level: 75, paper: 80, text: 60, punch: 50 },
  { key: "pure", label: "白纸黑字", amount: 100, level: 90, paper: 100, text: 85, punch: 70 },
  { key: "book", label: "手机拍书", amount: 85, level: 65, paper: 55, text: 40, punch: 45 },
  { key: "faded", label: "褪色旧件", amount: 90, level: 70, paper: 45, text: 75, punch: 65 },
];

export function presetOf(key) {
  return PRESETS.find((p) => p.key === key) ?? null;
}

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** 五个参数都夹回各自的区间；缺字段回落 DEFAULT。 */
export function normalize(opts) {
  const o = opts ?? {};
  return {
    amount: clamp(num(o.amount, DEFAULT.amount), 0, 100),
    level: clamp(num(o.level, DEFAULT.level), 0, 100),
    paper: clamp(num(o.paper, DEFAULT.paper), 0, 100),
    text: clamp(num(o.text, DEFAULT.text), 0, 100),
    punch: clamp(num(o.punch, DEFAULT.punch), 0, 100),
  };
}

/** 只有强度会改像素；别的滑杆单独动不产生变化，面板里靠它拦住空导出。 */
export function isIdentity(opts) {
  const o = opts ?? {};
  return num(o.amount, DEFAULT.amount) <= 0.5;
}

/**
 * 定调：纸白 → 提神 → 压黑。三步都作用在亮度上，返回值夹在 0–255。
 * 单独导出是为了能直接验证曲线形状，不用搭一张图。
 *
 * `neutral` 是「这个像素有多像纸墨」的权重（0–1）：纸是中性色、墨是中性色，而红章、蓝图、
 * 荧光笔是有彩色的。提神与压黑都乘上它 —— 红色在亮度上是暗的（红章亮度只有七十多），
 * 不挡的话会跟字一起被压成黑块，印章就没了。
 */
export function toneAt(
  v,
  paperK = DEFAULT.paper / 100,
  textK = DEFAULT.text / 100,
  punchK = DEFAULT.punch / 100,
  neutral = 1,
) {
  const nk = clamp01(neutral);
  let out = v;
  // ① 纸背推白：只在亮部生效，暗部一点不动，否则字会被一起提亮、变成灰糊
  const t = clamp01((out - PAPER_LO) / (PAPER_HI - PAPER_LO));
  out += (255 - out) * paperK * t;
  // ② 提神：绕 PIVOT 线性拉开。纸在这条线上方被推出去（夹回 255），墨在下方被拉下去
  out = PIVOT + (out - PIVOT) * (1 + punchK * 1.8 * nk);
  // ③ 压黑：只压 DARK_HI 以下的，中间的灰层次保留
  out = clamp(out, 0, 255);
  const d = clamp01((DARK_HI - out) / DARK_HI);
  out -= out * textK * d * nk;
  return clamp(out, 0, 255);
}

/** 每格按亮度分这么多档找「纸」；16 档 × 每档 16 级，够分辨纸与墨了。 */
const FIELD_BINS = 16;

/** 一格里有这个比例的像素落在最亮那几档，就认它是纸。 */
const PAPER_SHARE = 0.15;

/**
 * 照明场缩图：每格取「这一格里纸的那一档亮度」，**不是块平均**。
 *
 * 块平均会栽在一个最常见的情形上：整页密排文字时，一格里有小一半是墨，
 * 平均下来这一格就被判成「这里本来就暗」，除掉照明场时反而把字往上乘 —— 字被洗白。
 * 纸在同一格里总是亮的那一半，所以按档取最亮的、占比够 15% 的那一档，墨就被挡在外面。
 *
 * 代价：整格都是深色内容（照片、大块墨底）时没有「纸」可找，会被当成纸提亮。
 * 这是平板场估计的通病，靠总强度滑杆把它压回去。
 */
function paperDown(L, w, h, sw, sh) {
  const out = new Float32Array(sw * sh);
  const hist = new Uint32Array(FIELD_BINS);
  const bsum = new Float32Array(FIELD_BINS);
  const xr = w / sw;
  const yr = h / sh;
  for (let y = 0; y < sh; y += 1) {
    const y0 = Math.floor(y * yr);
    const y1 = Math.max(y0 + 1, Math.min(h, Math.floor((y + 1) * yr)));
    for (let x = 0; x < sw; x += 1) {
      const x0 = Math.floor(x * xr);
      const x1 = Math.max(x0 + 1, Math.min(w, Math.floor((x + 1) * xr)));
      hist.fill(0);
      bsum.fill(0);
      let n = 0;
      for (let yy = y0; yy < y1; yy += 1) {
        const row = yy * w;
        for (let xx = x0; xx < x1; xx += 1) {
          const v = L[row + xx];
          const b = v < 0 ? 0 : v > 255 ? FIELD_BINS - 1 : (v >> 4);
          hist[b] += 1;
          bsum[b] += v;
          n += 1;
        }
      }
      let pick = 0;
      if (n) {
        const need = Math.max(1, Math.round(n * PAPER_SHARE));
        let acc = 0;
        for (let b = FIELD_BINS - 1; b >= 0; b -= 1) {
          acc += hist[b];
          if (acc >= need) { pick = b; break; }
        }
      }
      out[y * sw + x] = hist[pick] ? bsum[pick] / hist[pick] : 0;
    }
  }
  return out;
}

/** 粗网格上加一次 3×3 平均：格与格之间纸的亮度本来就连着，去台阶。 */
function soften(src, sw, sh) {
  const out = new Float32Array(sw * sh);
  for (let y = 0; y < sh; y += 1) {
    for (let x = 0; x < sw; x += 1) {
      let sum = 0;
      let n = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        const yy = y + dy;
        if (yy < 0 || yy >= sh) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          const xx = x + dx;
          if (xx < 0 || xx >= sw) continue;
          sum += src[yy * sw + xx];
          n += 1;
        }
      }
      out[y * sw + x] = n ? sum / n : 0;
    }
  }
  return out;
}

/** 双线性放回原尺寸。采样点用像素中心，边缘夹取，不出黑边。 */
function bilinearUp(src, sw, sh, w, h) {
  const out = new Float32Array(w * h);
  const xr = sw / w;
  const yr = sh / h;
  for (let y = 0; y < h; y += 1) {
    const fy = clamp((y + 0.5) * yr - 0.5, 0, sh - 1);
    const y0 = Math.floor(fy);
    const y1 = Math.min(sh - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < w; x += 1) {
      const fx = clamp((x + 0.5) * xr - 0.5, 0, sw - 1);
      const x0 = Math.floor(fx);
      const x1 = Math.min(sw - 1, x0 + 1);
      const tx = fx - x0;
      const a = src[y0 * sw + x0] * (1 - tx) + src[y0 * sw + x1] * tx;
      const b = src[y1 * sw + x0] * (1 - tx) + src[y1 * sw + x1] * tx;
      out[y * w + x] = a * (1 - ty) + b * ty;
    }
  }
  return out;
}

/** 照明场的高分位（默认 0.9）：纸是画面里最亮的那一大片，取这一档当「纸该有多亮」。 */
export function levelRef(plane, q = 0.9) {
  const n = plane.length;
  if (!n) return 0;
  const hist = new Uint32Array(256);
  for (let i = 0; i < n; i += 1) {
    hist[clamp(Math.round(plane[i]), 0, 255)] += 1;
  }
  const want = Math.min(n, Math.max(1, Math.round(n * clamp01(q))));
  let seen = 0;
  for (let v = 0; v < 256; v += 1) {
    seen += hist[v];
    if (seen >= want) return v;
  }
  return 255;
}

/**
 * 扫描件增强。
 * @returns {{touched:boolean, ref:number, grid:{w:number, h:number}}}
 */
export function docscan(data, width, height, opts) {
  const w = Math.max(0, Math.floor(width));
  const h = Math.max(0, Math.floor(height));
  if (!(w > 0 && h > 0) || data.length < w * h * 4) {
    return { touched: false, ref: 0, grid: { w: 0, h: 0 } };
  }
  if (isIdentity(opts)) return { touched: false, ref: 0, grid: { w: 0, h: 0 } };

  const o = normalize(opts);
  const amountK = o.amount / 100;
  const levelK = o.level / 100;
  const paperK = o.paper / 100;
  const textK = o.text / 100;
  const punchK = o.punch / 100;

  const n = w * h;
  const L = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i += 1, p += 4) {
    L[i] = data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114;
  }

  // 照明场：格距按「短边 / 8」定，再夹在 24–96 像素之间（理由见 BG_CELL_MIN）
  const short = Math.min(w, h);
  const cellPx = clamp(Math.round(short / BG_CELL_DIV), BG_CELL_MIN, BG_CELL_MAX);
  const sw = Math.max(1, Math.round(w / cellPx));
  const sh = Math.max(1, Math.round(h / cellPx));
  const field = soften(paperDown(L, w, h, sw, sh), sw, sh);
  const ref = levelRef(field, 0.9);
  const floor = Math.max(1, ref * FIELD_FLOOR);
  for (let i = 0; i < field.length; i += 1) {
    if (field[i] < floor) field[i] = floor;
  }
  const bg = bilinearUp(field, sw, sh, w, h);

  let touched = 0;
  for (let i = 0, p = 0; i < n; i += 1, p += 4) {
    if (data[p + 3] === 0) continue;
    const l = L[i];
    if (l <= 0.5) continue;
    // ① 除掉照明场：纸背偏暗的地方乘一个大系数，偏亮的地方乘小系数
    const flat = ref / Math.max(1, bg[i]);
    const factor = 1 + (flat - 1) * levelK;
    const l1 = clamp(l * factor, 0, 255);
    // ② 定调：先看这个像素有多像纸墨（有彩色的是印章、是荧光笔，不该被压成黑）
    const r0 = data[p];
    const g0 = data[p + 1];
    const b0 = data[p + 2];
    const hi = r0 > g0 ? (r0 > b0 ? r0 : b0) : g0 > b0 ? g0 : b0;
    const lo = r0 < g0 ? (r0 < b0 ? r0 : b0) : g0 < b0 ? g0 : b0;
    const neutral = clamp01(1 - (hi - lo) / CHROMA_GUARD);
    const l2 = toneAt(l1, paperK, textK, punchK, neutral);
    // ③ 按强度混回：amount=0 时 gain 恒为 1，一个像素都不动
    const goal = l + (l2 - l) * amountK;
    const gain = goal / l;
    if (Math.abs(gain - 1) < 1e-4) continue;
    const r = clamp(data[p] * gain, 0, 255);
    const g = clamp(data[p + 1] * gain, 0, 255);
    const b = clamp(data[p + 2] * gain, 0, 255);
    if (r !== data[p] || g !== data[p + 1] || b !== data[p + 2]) {
      data[p] = r;
      data[p + 1] = g;
      data[p + 2] = b;
      touched += 1;
    }
  }
  return { touched: touched > 0, ref, grid: { w: sw, h: sh } };
}
