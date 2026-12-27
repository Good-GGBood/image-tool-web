// 去振铃 / 去蚊噪：低码率 JPEG 在高对比边缘旁边留下的那圈「波纹」。
//
// 和去块效应不是一回事：块效应是每 8 像素一道的**网格台阶**（位置可以算出来），
// 振铃是紧贴着真实边缘的**振荡**（位置跟着边缘走，幅度小、正负交替）。
// 它也不是色差或紫边 —— 那两样只出现在彩色通道上，振铃在亮度里。
//
// 怎么认：波纹是「一片平的背景上鼓出来的一个小包（或小坑）」。
// 于是对每个像素、沿四个方向往外走，取同一方向的**两个**采样点当台阶：
//   near = 走 hop 步，far = 再走 hop 步（同一侧，不跨过当前像素）
//   1. near 与 far 差不多高 → 外面是平的，这就是背景；
//   2. 当前值必须**蹦到这两个采样点的同一侧之外**（比它们都高，或都低）——
//      这条一票否决了平坦区和单调斜坡，只有真正的局部极值才可能过；
//   3. 鼓出来的量落在 [门槛, 上限] 之间：太小可能是量化噪声不值得动，
//      太大就是真实的小高光/小暗斑，压平会变成塑料。
// 三条同时满足，才把它压回 near 的高度。
//
// 为什么**不能**像「去紫边」那样左右各取一个点当两侧平台：振铃紧贴边缘，
// 隔着一个 hop 的对面就是那条边本身（差一两百级），永远判成「真过渡」，
// 于是最靠近边缘的那一两圈恰恰修不掉。同侧两点的写法不受这个限制。
//
// 两个必须克制的地方：
//   · **只压不抹**：压到平台高度就停，不做平滑 —— 平滑会把边缘本身也糊掉；
//   · **幅度上限比门槛重要**：没有上限，眼睛里的一点高光、金属反光的一点亮斑
//     都会被当成过冲压平，画面立刻变「塑料」。

export const DEFAULT = { amount: 0, band: 2, threshold: 2, limit: 20, flat: 12 };
export const MIN_BAND = 1;
export const MAX_BAND = 6;
export const MIN_LIMIT = 2;
export const MAX_LIMIT = 48;
export const MIN_FLAT = 2;
export const MAX_FLAT = 40;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function num(value, fallback) {
  if (value === null || value === undefined || value === "") return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function normalize(opts) {
  const o = opts ?? {};
  return {
    amount: clamp(num(o.amount, DEFAULT.amount), 0, 100),
    band: clamp(Math.round(num(o.band, DEFAULT.band)), MIN_BAND, MAX_BAND),
    threshold: clamp(num(o.threshold, DEFAULT.threshold), 1, 20),
    limit: clamp(num(o.limit, DEFAULT.limit), MIN_LIMIT, MAX_LIMIT),
    flat: clamp(num(o.flat, DEFAULT.flat), MIN_FLAT, MAX_FLAT),
  };
}

export function isIdentity(opts) {
  return !(normalize(opts).amount > 0.5);
}

/** 第一个取样距离：跳过紧贴的那一圈（振铃就在那里）。 */
export function reachOf(band) {
  const b = clamp(Math.round(num(band, DEFAULT.band)), MIN_BAND, MAX_BAND);
  return b + 1;
}

/** 判定需要的边框宽度：最远一次取样是 2 × (reach + band) 步。 */
export function marginOf(opts) {
  const o = normalize(opts);
  return 2 * (reachOf(o.band) + o.band);
}

/**
 * 八个方向（水平 / 垂直 / 两条对角，各有正反）在扁平索引上的步长。
 * **必须双向都有**：振铃贴在边缘两侧，每一侧都得朝「背离边缘」的方向去找背景。
 * 只留正向的四个方向时，边缘左边那些波纹往右一探就撞上边缘本身，
 * 于是半边永远修不掉。四周留够了 margin，斜向也不会绕到上一行去。
 */
function stepsOf(width) {
  return [1, -1, width, -width, width - 1, -(width - 1), width + 1, -(width + 1)];
}

/**
 * 单方向上的判定：m 当前值，near 近采样，far 远采样。
 * 返回应该压到的高度，或 null。
 */
export function targetAt(m, near, far, o) {
  const tilt = Math.abs(near - far);
  if (tilt > o.flat) return null; // 外面不平，不是背景
  const peak = m > near && m > far;
  const dip = m < near && m < far;
  if (!peak && !dip) return null; // 夹在两点中间：平坦区或过渡带
  // 压到两点里**更保守**的那一侧：峰值取高的，谷值取低的，
  // 这样外面本来就有轻微倾斜时，大部分倾斜保留下来。
  const target = peak ? Math.max(near, far) : Math.min(near, far);
  // 只算**净过冲**：还要扣掉背景自己的倾斜。
  // 平滑斜坡上「比外两点都低」也成立，但那个落差全来自斜坡本身，
  // 扣掉之后只剩量化误差那一级 —— 拿净过冲去比门槛，斜坡自然出局。
  // 真正的波纹底下是平的（tilt ≈ 0），净过冲就是幅度本身。
  // 不能改用「必须是邻域极值」：紧贴边缘的那一圈，内侧邻居就是那条边本身，
  // 按极值判永远不合格，于是最靠边的那一圈恰恰修不掉。
  const amp = Math.abs(m - target) - tilt;
  if (amp < o.threshold) return null;
  if (Math.abs(m - target) > o.limit) return null;
  return target;
}

/**
 * 沿四个方向往外走访，取「外面最平」的那一处当背景。
 * 返回 { target, amp } 或 null。
 */
function probe(Y, i, steps, o, reach) {
  const m = Y[i];
  if (m < 0) return null;
  let best = null;
  let bestFlat = Infinity;
  for (let d = 0; d < steps.length; d++) {
    const step = steps[d];
    for (let extra = 0; extra <= o.band; extra++) {
      const hop = (reach + extra) * step;
      const near = Y[i + hop];
      const far = Y[i + hop * 2];
      if (near < 0 || far < 0) continue;
      const flat = Math.abs(near - far);
      if (flat > o.flat) continue;
      const t = targetAt(m, near, far, o);
      if (t === null) continue;
      if (flat < bestFlat) {
        bestFlat = flat;
        best = { target: t, amp: Math.abs(m - t) };
      }
      if (flat === 0) break; // 已经找到完全平的背景，这个方向不用再往外走
    }
  }
  return best;
}

function lumaPlane(data, width, height) {
  const n = width * height;
  const Y = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const j = i * 4;
    Y[i] = data[j + 3] === 0 ? -1 : 0.299 * data[j] + 0.587 * data[j + 1] + 0.114 * data[j + 2];
  }
  return Y;
}

/**
 * 量这张图里有多少像素像振铃（面板用）。
 * 返回 { seen, total, ratio, amp } —— amp 是探到的过冲幅度中位数。
 */
export function detect(data, width, height, opts) {
  const o = normalize({ ...(opts ?? {}), amount: 100 });
  const n = width * height;
  const margin = marginOf(o);
  if (width <= margin * 2 || height <= margin * 2) {
    return { seen: 0, total: 0, ratio: 0, amp: 0 };
  }
  const steps = stepsOf(width);
  const reach = reachOf(o.band);
  const Y = lumaPlane(data, width, height);

  const amps = [];
  let seen = 0;
  let total = 0;
  for (let y = margin; y < height - margin; y++) {
    for (let x = margin; x < width - margin; x++) {
      const i = y * width + x;
      if (Y[i] < 0) continue;
      total++;
      const hit = probe(Y, i, steps, o, reach);
      if (!hit) continue;
      seen++;
      amps.push(hit.amp);
    }
  }
  amps.sort((p, q) => p - q);
  return {
    seen,
    total,
    ratio: total ? seen / total : 0,
    amp: amps.length ? Math.round(amps[amps.length >> 1] * 10) / 10 : 0,
  };
}

export function dering(data, width, height, opts) {
  const fallbackReach = reachOf(DEFAULT.band);
  if (isIdentity(opts) || width < 3 || height < 3) return { touched: 0, reach: fallbackReach };
  const o = normalize(opts);
  const reach = reachOf(o.band);
  const margin = marginOf(o);
  if (width <= margin * 2 || height <= margin * 2) return { touched: 0, reach };

  // 亮度先算一遍：读原始值、写新值，不能边读边写（否则后面像素读到的
  // 已经是修过的邻居，一条边会被越抹越软）
  const Y = lumaPlane(data, width, height);
  const k = o.amount / 100;
  const steps = stepsOf(width);
  let touched = 0;

  for (let y = margin; y < height - margin; y++) {
    for (let x = margin; x < width - margin; x++) {
      const i = y * width + x;
      const hit = probe(Y, i, steps, o, reach);
      if (!hit) continue;
      const delta = (hit.target - Y[i]) * k;
      if (Math.abs(delta) < 0.4) continue;
      const j = i * 4;
      let changed = false;
      for (let c = 0; c < 3; c++) {
        const v = data[j + c] + delta;
        const next = v < 0 ? 0 : v > 255 ? 255 : (v + 0.5) | 0;
        if (next !== data[j + c]) {
          data[j + c] = next;
          changed = true;
        }
      }
      if (changed) touched++;
    }
  }
  return { touched, reach };
}
