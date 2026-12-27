// 去条纹：扫描仪、复印机、传真、以及某些手机的「卷帘快门 + 交流电光源」，
// 会在画面上留下一条条横纹（或竖纹）—— 每隔几行就整体偏亮或偏暗一格。
//
// 它不是噪点，也不是网点：
//   - 噪点是每个像素各跳各的；
//   - 网点是二维周期重复的；
//   - 条纹是**整行/整列一起偏**，一行的平均值就是这条纹的全部幅度。
//
// 所以判据不是「这个像素像不像脏的」，而是「这一整行比它上下一带暗了多少」：
//   1. 逐行（或逐列）算一个稳健的亮度代表值 prof；
//   2. 用长窗口的滑动均值当基准 base（窗口跨过几十行，一两行条纹在均值里只剩零头）；
//   3. 偏差 dev = base − prof，按比例换算成这一行的增益，乘回去。
// 修正必须是**乘**而不是加：条纹多半是照明或传感器的增益不均，乘一个系数
// 能把整行拉平，又不改变这一行内部的明暗对比（加一个常数会把暗部顶灰）。
//
// 一个真实的坑：文档里的表格线、下划线也是「整行偏暗」，会被当成条纹。
// 所以幅度上限（limit）默认只给 20%，并且要求偏差占基准的比例超过门槛。

export const DEFAULT = { amount: 0, axis: "row", window: 20, threshold: 15, limit: 20 };

export const AXES = [
  ["row", "横向条纹"],
  ["col", "纵向条纹"],
];

const MIN_WINDOW = 5;
const MAX_WINDOW = 60;
const MIN_THRESHOLD = 0.002;
const MAX_THRESHOLD = 0.05;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function num(value, fallback) {
  if (value === null || value === undefined || value === "") return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function normalize(opts) {
  const o = opts ?? {};
  const axis = o.axis === "col" ? "col" : "row";
  return {
    amount: clamp(num(o.amount, DEFAULT.amount), 0, 100),
    axis,
    window: clamp(num(o.window, DEFAULT.window), MIN_WINDOW, MAX_WINDOW),
    threshold: clamp(num(o.threshold, DEFAULT.threshold), 0, 100),
    limit: clamp(num(o.limit, DEFAULT.limit), 0, 60),
  };
}

export function isIdentity(opts) {
  return !(normalize(opts).amount > 0.5);
}

/** 门槛：滑杆 0–100 映射成「偏差占基准的比例」0.2% – 5%。 */
export function thresholdOf(threshold) {
  const t = clamp(num(threshold, DEFAULT.threshold), 0, 100) / 100;
  return MIN_THRESHOLD + (MAX_THRESHOLD - MIN_THRESHOLD) * t;
}

/** 基准窗口：滑杆是「跨过整条边长的百分之几」，至少 3 行。 */
export function windowOf(window, length) {
  const pct = clamp(num(window, DEFAULT.window), MIN_WINDOW, MAX_WINDOW) / 100;
  const len = Math.max(1, Math.round(num(length, 1)));
  return clamp(Math.round(len * pct), 3, len);
}

export function maxGainOf(limit) {
  return clamp(num(limit, DEFAULT.limit), 0, 60) / 100;
}

/**
 * 逐行（axis=row）或逐列（axis=col）的亮度代表值。
 *
 * 取 **75 百分位**，不是平均值：一行里同时有纸和插图时，平均值会被插图的面积带走，
 * 于是「有没有内容」变成了「这一行偏不偏」，紧贴插图的那几行就补过了头（实测 232 冲到 253）。
 * 纸通常占一行里的大多数，75 百分位量到的基本就是纸的亮度；而条纹是整行乘一个系数，
 * 百分位也跟着同比例变，一样能量出来。
 */
export function profileOf(data, width, height, axis) {
  const horizontal = axis !== "col";
  const lines = horizontal ? height : width;
  const span = horizontal ? width : height;
  const prof = new Float32Array(lines);
  const hist = new Uint32Array(256);
  for (let i = 0; i < lines; i++) {
    hist.fill(0);
    let cnt = 0;
    for (let j = 0; j < span; j++) {
      const x = horizontal ? j : i;
      const y = horizontal ? i : j;
      const p = (y * width + x) * 4;
      if (data[p + 3] === 0) continue;
      const l = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
      if (l < 6 || l > 250) continue; // 死黑死白量不出条纹
      hist[l | 0]++;
      cnt++;
    }
    if (cnt < 4) {
      prof[i] = cnt > 0 ? 128 : -1;
      continue;
    }
    const want = Math.max(1, Math.round(cnt * 0.75));
    let seen = 0;
    let pick = 255;
    for (let v = 0; v < 256; v++) {
      seen += hist[v];
      if (seen >= want) {
        pick = v;
        break;
      }
    }
    prof[i] = pick;
  }
  return prof;
}

export const REF_LAG = 3;

/** 两侧各自的中位数（用不到 6 个数，直接插入排序）。不足一侧就返回 -1。 */
function medianOf(values, count) {
  if (count < 1) return -1;
  for (let i = 1; i < count; i++) {
    const v = values[i];
    let j = i - 1;
    while (j >= 0 && values[j] > v) {
      values[j + 1] = values[j];
      j--;
    }
    values[j + 1] = v;
  }
  const mid = count >> 1;
  return count % 2 ? values[mid] : (values[mid - 1] + values[mid]) * 0.5;
}

/**
 * 基准：**上下两侧各取一小段的中位数**，并且只有当这一行「比两边都暗」或
 * 「比两边都亮」时才认为它是一条纹。
 *
 * 为什么不用「长窗口的中位数」：画面里一块压在几十行上的暗内容（插图、色块），
 * 会把长窗口的中位数拉成它自己的亮度，紧贴它的那几行干净纸反而被判成「偏亮」而压暗，
 * 糊出一圈掉色的带子 —— 实测 320×240 的条纹图带一块色块，修完色块上下各留六行 204。
 *
 * 为什么不用「上下隔几行取一对邻居」：内容块的边界上，无论隔几行，那一对里总有一个
 * 落在块内，取「差最小的一对」等于挑了一个被污染的基准，边界那两行照样被压暗。
 *
 * 「必须比两边都偏」这条是真正的判据：
 *   - 条纹只有一两行，它比上下两侧都偏 → 认；
 *   - 干净纸紧贴内容块时，它和上面几行一样亮，只是和下面不同 → 不偏，跳过；
 *   - 内容块内部每行都一样 → 不偏，跳过。
 * 再加一条「两侧中位数本身要接近」（差不超过 6%），真实的内容台阶整段放弃。
 */
export function refOf(prof, lag = REF_LAG) {
  const n = prof.length;
  const out = new Float32Array(n);
  const buf = new Float32Array(Math.max(REF_LAG, lag)); // 共享暂存，必须够 lag 行（写越界会被静默丢掉）
  for (let i = 0; i < n; i++) {
    out[i] = -1;
    const val = prof[i];
    if (!(val > 0)) continue;
    const before = Math.min(lag, i);
    const after = Math.min(lag, n - 1 - i);
    if (before < 1 || after < 1) continue;
    let ok = true;
    for (let k = 0; k < before; k++) {
      buf[k] = prof[i - 1 - k];
      if (!(buf[k] > 0)) ok = false;
    }
    if (!ok) continue;
    const lo = medianOf(buf, before);
    for (let k = 0; k < after; k++) {
      buf[k] = prof[i + 1 + k];
      if (!(buf[k] > 0)) ok = false;
    }
    if (!ok) continue;
    const hi = medianOf(buf, after);
    if (lo < 0 || hi < 0) continue;
    // 比较留一点余量：两侧中位数是 5 行的中位，噪声本身有 ±1 级，
    // 不留余量的话内容块边上的干净纸会因为差一两个数被当成「比两边都亮」。
    const floor = Math.max(2, 0.012 * Math.max(lo, hi));
    // 基准取**更亮的一侧**（亮纹则取更暗的一侧）：两侧里总有一侧被紧邻的内容块拽低了，
    // 那一侧不是纸的亮度。取更亮的那侧才补得回纸的颜色，取更暗的那侧会把纹路留在原地。
    if (val < lo - floor && val < hi - floor) {
      out[i] = Math.max(lo, hi);
    } else if (val > lo + floor && val > hi + floor) {
      out[i] = Math.min(lo, hi);
    }
  }
  return out;
}

/** 窗口滑杆（跨边长的百分之几）换算成「上下各比几行」，1–6。 */
export function lagOf(win) {
  return clamp(Math.round(num(win, DEFAULT.window) / 10), 1, 6);
}

export function gainOf(prof, base, opts) {
  const o = normalize(opts);
  const thr = thresholdOf(o.threshold);
  const lim = maxGainOf(o.limit);
  const k = o.amount / 100;
  const gains = new Float32Array(prof.length);
  for (let i = 0; i < prof.length; i++) {
    gains[i] = 1;
    if (prof[i] <= 0 || base[i] <= 0) continue;
    const dev = (base[i] - prof[i]) / Math.max(8, base[i]);
    if (Math.abs(dev) < thr) continue;
    // 增益是 base ÷ prof，不是「1 + 偏差占基准的比例」：后一种把「要乘多少」算成了
    // 「差多少」，偏差小的时候两者接近，差两成时 1.219 修不到 1.282，留一道洗不掉的影子。
    gains[i] = 1 + clamp(base[i] / prof[i] - 1, -lim, lim) * k;
  }
  return gains;
}

export function detect(data, width, height, opts) {
  const o = normalize(opts);
  const prof = profileOf(data, width, height, o.axis);
  const win = windowOf(o.window, prof.length);
  const base = refOf(prof, lagOf(win));
  const thr = thresholdOf(o.threshold);
  let lines = 0;
  let worst = 0;
  let total = 0;
  for (let i = 0; i < prof.length; i++) {
    if (prof[i] <= 0 || base[i] <= 0) continue;
    const dev = (base[i] - prof[i]) / Math.max(8, base[i]);
    total += Math.abs(dev);
    if (Math.abs(dev) >= thr) lines++;
    if (Math.abs(dev) > Math.abs(worst)) worst = dev;
  }
  return { lines, worst, ratio: total / Math.max(1, prof.length), window: win };
}

export function destripe(data, width, height, opts) {
  const empty = { touched: 0, lines: 0, worst: 0 };
  if (!data || width < 1 || height < 1) return empty;
  if (data.length < width * height * 4) return empty;
  const o = normalize(opts);
  if (!(o.amount > 0.5)) return empty;

  const prof = profileOf(data, width, height, o.axis);
  const win = windowOf(o.window, prof.length);
  const base = refOf(prof, lagOf(win));
  const gains = gainOf(prof, base, o);

  const horizontal = o.axis !== "col";
  const lines = gains.length;
  const span = horizontal ? width : height;
  let touched = 0;
  let hit = 0;
  let worst = 0;
  for (let i = 0; i < lines; i++) {
    const g = gains[i];
    if (Math.abs(g - 1) < 0.001) continue;
    hit++;
    if (prof[i] > 0 && base[i] > 0) {
      const dev = (base[i] - prof[i]) / Math.max(8, base[i]);
      if (Math.abs(dev) > Math.abs(worst)) worst = dev;
    }
    for (let j = 0; j < span; j++) {
      const x = horizontal ? j : i;
      const y = horizontal ? i : j;
      const p = (y * width + x) * 4;
      if (data[p + 3] === 0) continue;
      data[p] = clamp((data[p] * g + 0.5) | 0, 0, 255);
      data[p + 1] = clamp((data[p + 1] * g + 0.5) | 0, 0, 255);
      data[p + 2] = clamp((data[p + 2] * g + 0.5) | 0, 0, 255);
      touched++;
    }
  }
  return { touched, lines: hit, worst };
}
