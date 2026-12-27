// 红眼修正：把闪光灯打在视网膜上反回来的那圈红压回去。
// 自动找小块红斑（瞳孔），只压红通道，绿蓝一个像素都不动 —— 瞳孔本来就该是黑的，
// 红通道掉到绿蓝的水平之后它自然就黑了，不需要另外加暗。
// 零 DOM：只吃数字和数组。

export const DEFAULT = { amount: 0, tolerance: 40 };

/** 检测在这条短边上跑，再按比例换算回全分辨率。 */
export const WORK_SHORT = 480;
/** 小于这个格数的红斑当噪点（缩图上瞳孔也有几十格，噪点是一两格）。 */
export const MIN_AREA = 12;
/** 大过画面这个比例的红块不是红眼，是红衣服、红字、夕阳。 */
export const MAX_AREA_RATIO = 0.02;
export const MAX_EYES = 24;
/** 红斑在框里的填充率：瞳孔是实心的，红色反光是一圈细边。 */
export const MIN_FILL = 0.22;
/** 瞳孔是圆的：又细又长的红条是红笔、红绳。 */
export const MIN_ASPECT = 0.45;
export const MAX_ASPECT = 2.2;
/** 瞳孔里面是暗的。整块都亮（红气球、红唇）平均绿通道会很高。 */
export const MAX_DARK = 175;
/** 红色超出容差多少算「压满」。留这一段是为了边缘柔和过渡，不出硬边。 */
export const SOFT_SPAN = 40;

export const PRESETS = [
  { key: "off", label: "不修", amount: 0, tolerance: 40 },
  { key: "faint", label: "淡红", amount: 62, tolerance: 26 },
  { key: "normal", label: "一般", amount: 78, tolerance: 40 },
  { key: "deep", label: "深红", amount: 96, tolerance: 62 },
];

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function num(v, fallback) {
  // Number(null) 是 0、Number("") 也是 0：缺字段必须回落，否则「没给」会变成「给了 0」
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function normalize(o) {
  const s = o ?? {};
  return {
    amount: clamp(num(s.amount, DEFAULT.amount), 0, 100),
    tolerance: clamp(num(s.tolerance, DEFAULT.tolerance), 0, 120),
  };
}

export function isIdentity(o) {
  return !o || !(num(o.amount, 0) > 0);
}

export function keyOf(o) {
  const n = normalize(o);
  for (const p of PRESETS) if (p.amount === n.amount && p.tolerance === n.tolerance) return p.key;
  return "";
}

/** 检测用的缩放步长：短边超过 WORK_SHORT 就按整数倍点采样。 */
export function workScale(width, height) {
  const short = Math.min(width, height);
  return Math.max(1, Math.round(short / WORK_SHORT));
}

/**
 * 找出画面里所有像红眼的红斑，坐标是全分辨率像素。
 * 只读 data，不改。
 * @returns {{x:number,y:number,w:number,h:number,pixels:number,redness:number}[]}
 */
export function detectRedeye(data, width, height, opts) {
  const o = normalize(opts);
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  if (w < 3 || h < 3) return [];
  const step = workScale(w, h);
  const sw = Math.max(1, Math.ceil(w / step));
  const sh = Math.max(1, Math.ceil(h / step));
  const cells = sw * sh;

  // 点采样而不是块平均：瞳孔只有几个像素宽，和周围的暗色一平均红色就被摊薄，
  // 正好卡在容差线上，检测框会整块漏掉。
  const red = new Uint8Array(cells);
  const cellR = new Uint8Array(cells);
  const cellG = new Uint8Array(cells);
  let any = false;
  for (let y = 0; y < sh; y++) {
    const sy = Math.min(h - 1, y * step + (step >> 1));
    for (let x = 0; x < sw; x++) {
      const sx = Math.min(w - 1, x * step + (step >> 1));
      const i = (sy * w + sx) * 4;
      if (!data[i + 3]) continue;
      const r = data[i];
      if (r < 50) continue;
      const g = data[i + 1];
      const b = data[i + 2];
      cellR[y * sw + x] = r;
      cellG[y * sw + x] = g;
      if (r - (g > b ? g : b) > o.tolerance) {
        red[y * sw + x] = 1;
        any = true;
      }
    }
  }
  if (!any) return [];

  const seen = new Uint8Array(cells);
  const queue = new Int32Array(cells);
  const found = [];
  for (let start = 0; start < cells; start++) {
    if (!red[start] || seen[start]) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    seen[start] = 1;
    let minX = sw;
    let maxX = -1;
    let minY = sh;
    let maxY = -1;
    let count = 0;
    let sumG = 0;
    let sumR = 0;
    while (head < tail) {
      const q = queue[head++];
      const x = q % sw;
      const y = (q - x) / sw;
      count++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      sumG += cellG[q];
      sumR += cellR[q];
      for (let k = 0; k < 4; k++) {
        const nx = x + (k === 0 ? -1 : k === 1 ? 1 : 0);
        const ny = y + (k === 2 ? -1 : k === 3 ? 1 : 0);
        if (nx < 0 || ny < 0 || nx >= sw || ny >= sh) continue;
        const n = ny * sw + nx;
        // 访问标记：少了它，同一格会被反复入队，队列涨到画面大小之外，框也会被拉歪
        if (!red[n] || seen[n]) continue;
        seen[n] = 1;
        queue[tail++] = n;
      }
    }
    if (count < MIN_AREA) continue;
    if (count > cells * MAX_AREA_RATIO) continue;
    const bw = maxX - minX + 1;
    const bh = maxY - minY + 1;
    if (count / (bw * bh) < MIN_FILL) continue;
    const aspect = bw / bh;
    if (aspect < MIN_ASPECT || aspect > MAX_ASPECT) continue;
    if (sumG / count > MAX_DARK) continue;
    const x0 = minX * step;
    const y0 = minY * step;
    found.push({
      x: x0,
      y: y0,
      w: Math.min(w - x0, bw * step),
      h: Math.min(h - y0, bh * step),
      pixels: count,
      redness: Math.round(sumR / count - sumG / count),
    });
  }

  found.sort((a, b) => b.pixels - a.pixels);
  return found.slice(0, MAX_EYES);
}

/**
 * 修红眼。先检测，再只在检测到的框里压红通道 —— 框外的红色（红衣服、口红）一律不碰。
 * @returns {{touched:boolean, found:number}}
 */
export function redeye(data, width, height, opts) {
  if (isIdentity(opts) || !(width >= 1) || !(height >= 1)) return { touched: false, found: 0 };
  const o = normalize(opts);
  const eyes = detectRedeye(data, width, height, o);
  if (!eyes.length) return { touched: false, found: 0 };
  const k = o.amount / 100;
  const tol = o.tolerance;
  let touched = false;
  for (const e of eyes) {
    const x0 = Math.max(0, Math.floor(e.x));
    const y0 = Math.max(0, Math.floor(e.y));
    const x1 = Math.min(width, Math.floor(e.x + e.w));
    const y1 = Math.min(height, Math.floor(e.y + e.h));
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * width + x) * 4;
        if (!data[i + 3]) continue;
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const d = r - (g > b ? g : b);
        if (d <= tol) continue;
        const gate = Math.min(1, (d - tol) / SOFT_SPAN) * k;
        // 目标是「红通道掉到绿蓝的水平」：眼睛本来就是黑的，红一去就黑，
        // 不用再乘一个变暗系数 —— 乘了会把瞳孔周围正常的虹膜也压灰。
        const nr = r + ((g + b) / 2 - r) * gate;
        if (nr === r) continue;
        data[i] = nr;
        touched = true;
      }
    }
  }
  return { touched, found: eyes.length };
}
