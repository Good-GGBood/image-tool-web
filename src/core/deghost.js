/**
 * 去鬼影：同一场景拍了一叠，中间有人走过、树叶被风吹动。
 * 直接融合会把两种内容叠在一起 —— 半透明的人影就是「鬼影」。
 *
 * 判据不能是「两帧亮度差多少」：曝光不同，同一块砖在两张片上差几十级很正常。
 * 所以先按**中位数**把每帧拉到参考帧的亮度域（中位数只被少数像素影响，
 * 走过一个人改不动它，整体曝光差却全被它吃掉），再同一域里比。
 *
 * 然后看「是不是孤证」：其余帧彼此对得上（极差在容差内），只有这一帧不一样，
 * 那多出来的内容就是鬼影。要是其余帧自己也吵起来，说明不了谁对，就老实不动。
 * 这一步很关键 —— 没有它，一张过曝帧的每个像素都会被当成鬼影。
 */

export const DEFAULT = { tolerance: 12, strength: 100 };
export const MIN_TOLERANCE = 2;
export const MAX_TOLERANCE = 60;
export const MIN_FRAMES = 3;
export const CLIP_LO = 4;
export const CLIP_HI = 251;
export const MIN_GAIN = 0.15;
export const MAX_GAIN = 6;
// 混合比例低于这个值就别动：那点差别是噪点和插值，不是内容不一样
export const MIN_T = 0.12;

const KR = 0.299;
const KG = 0.587;
const KB = 0.114;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function normalize(opts) {
  const o = opts ?? {};
  return {
    tolerance: clamp(Math.round(num(o.tolerance, DEFAULT.tolerance)), MIN_TOLERANCE, MAX_TOLERANCE),
    strength: clamp(Math.round(num(o.strength, DEFAULT.strength)), 0, 100),
  };
}

export function isIdentity(opts) {
  const o = opts ?? {};
  return num(o.strength, DEFAULT.strength) <= 0.5;
}

export function lumaOf(data, i) {
  return data[i] * KR + data[i + 1] * KG + data[i + 2] * KB;
}

/** 中值亮度：走过一个人改不动它，整体曝光差全被它吃住 */
export function medianLuma(data, width, height) {
  const n = Math.max(1, Math.floor(width)) * Math.max(1, Math.floor(height));
  const hist = new Uint32Array(256);
  if (data && data.length >= n * 4) {
    for (let i = 0; i < n; i += 1) {
      const v = Math.round(lumaOf(data, i * 4));
      hist[v < 0 ? 0 : v > 255 ? 255 : v] += 1;
    }
  } else {
    hist[0] = n;
  }
  const half = n / 2;
  let acc = 0;
  for (let v = 0; v < 256; v += 1) {
    acc += hist[v];
    if (acc >= half) return v;
  }
  return 128;
}

/**
 * 两帧之间的亮度倍率（把 frame 乘以它就到 ref 的档位）。
 *
 * 只用中位数比值不够：中位数是分位数，暗部那一段被量化到整数之后误差会被放大，
 * 实测 1.7 倍的那张算出来是 0.6875（真值 0.588），补上去的地方会亮一成多。
 * 所以先拿中位数当粗估，再用它挑出「两边本来就是一回事」的像素做一次最小二乘，
 * 把倍率算准。挑剩下的（走过的人、被风吹动的树叶）自然被排除在外。
 */
export function gainOf(ref, frame, width, height) {
  const a = medianLuma(ref, width, height);
  const b = medianLuma(frame, width, height);
  if (b <= 0) return 1;
  const rough = clamp(a / b, MIN_GAIN, MAX_GAIN);
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const n = w * h;
  if (!ref || !frame || ref.length < n * 4 || frame.length < n * 4) return rough;

  const band = Math.max(10, a * 0.18);
  let sxy = 0;
  let sxx = 0;
  let used = 0;
  for (let i = 0; i < n; i += 2) {
    const j = i * 4;
    const fr = lumaOf(frame, j);
    if (fr <= CLIP_LO || fr >= CLIP_HI) continue;
    const rf = lumaOf(ref, j);
    if (Math.abs(rf - fr * rough) > band) continue;
    sxy += rf * fr;
    sxx += fr * fr;
    used += 1;
  }
  // 对得上的像素太少就别信这次拟合，退回粗估
  if (used * 6 < n || sxx <= 1e-6) return rough;
  return clamp(sxy / sxx, MIN_GAIN, MAX_GAIN);
}

/**
 * 逐帧判鬼影。
 * @param {Uint8ClampedArray[]} frames 已对齐（尺寸一致）的一叠帧，frames[0] 是参考帧
 * @returns {{masks: Uint8Array[], ghosts: number[], gains: number[], decided: number}}
 *   masks[k][i] 255 = 这一帧这块地方和别的帧一致，0 = 只有它这么看（鬼影）。
 */
export function ghostMasks(frames, width, height, opts) {
  const o = normalize(opts);
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const n = w * h;
  const masks = [];
  const ghosts = [];
  const gains = [];
  const usable = [];
  if (Array.isArray(frames)) {
    for (const f of frames) if (f && f.length >= n * 4) usable.push(f);
  }
  for (let k = 0; k < usable.length; k += 1) {
    const m = new Uint8Array(n);
    m.fill(255);
    masks.push(m);
    ghosts.push(0);
    gains.push(gainOf(usable[0], usable[k], w, h));
  }
  if (usable.length < MIN_FRAMES || isIdentity(o)) return { masks, ghosts, gains, decided: 0 };

  const k = usable.length;
  const luma = usable.map((f, idx) => {
    const out = new Float32Array(n);
    const g = gains[idx];
    for (let i = 0; i < n; i += 1) out[i] = lumaOf(f, i * 4) * g;
    return out;
  });
  const raw = usable.map((f) => {
    const out = new Float32Array(n);
    for (let i = 0; i < n; i += 1) out[i] = lumaOf(f, i * 4);
    return out;
  });

  const thr = o.tolerance;
  const span = Math.max(2, thr * 0.6);
  const k0 = o.strength / 100;
  const pool = new Float64Array(k);
  // 贴边的帧会被剔掉，所以池子里的位置和帧号对不上 —— 单独记一份帧号
  const who = new Int32Array(k);
  let decided = 0;
  for (let i = 0; i < n; i += 1) {
    // 只看没贴边的帧：过曝成 255 的像素没有信息，把它算进来只会让极差虚高
    let cnt = 0;
    for (let f = 0; f < k; f += 1) {
      if (raw[f][i] <= CLIP_LO || raw[f][i] >= CLIP_HI) continue;
      pool[cnt] = luma[f][i];
      who[cnt] = f;
      cnt += 1;
    }
    if (cnt < 3) continue;
    decided += 1;
    for (let f = 0; f < k; f += 1) {
      if (raw[f][i] <= CLIP_LO || raw[f][i] >= CLIP_HI) continue;
      const mine = luma[f][i];
      let lo = Infinity;
      let hi = -Infinity;
      let others = 0;
      for (let j = 0; j < cnt; j += 1) {
        if (who[j] === f) continue;
        others += 1;
        if (pool[j] < lo) lo = pool[j];
        if (pool[j] > hi) hi = pool[j];
      }
      if (others < 2) continue;
      // 其余帧自己也对不上 → 说不清谁对
      if (hi - lo > thr) continue;
      const med = (lo + hi) / 2;
      const dev = Math.abs(mine - med);
      if (dev <= thr) continue;
      const t = Math.min(1, clamp((dev - thr) / span, 0, 1) * k0);
      // 差得不够多就别动：那点差别是噪点和重采样的插值，不是「内容不一样」。
      // 留着它去混合，背景会整片白掉一两个色阶，看着像是蒙了一层灰。
      if (t < MIN_T) continue;
      const v = Math.round(255 * (1 - t));
      masks[f][i] = v;
      if (v < 128) ghosts[f] += 1;
    }
  }
  return { masks, ghosts, gains, decided };
}

/**
 * 去鬼影：参考帧上「只有它这么看」的地方，换成和多数一致、曝光最接近参考帧的那一帧的像素。
 * @returns {{data, replaced, count, donor, ghosts}}
 */
export function removeGhosts(ref, frames, width, height, opts) {
  const o = normalize(opts);
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const n = w * h;
  const copy = (src) => {
    const out = new Uint8ClampedArray(n * 4);
    if (src && src.length >= n * 4) out.set(src.subarray(0, n * 4));
    return out;
  };
  const all = [];
  if (ref && ref.length >= n * 4) all.push(ref);
  if (Array.isArray(frames)) {
    for (const f of frames) if (f && f.length >= n * 4) all.push(f);
  }
  if (!ref || ref.length < n * 4 || all.length < MIN_FRAMES || isIdentity(o)) {
    return { data: copy(ref), replaced: 0, count: all.length, donor: all.map(() => 0), ghosts: all.map(() => 0) };
  }

  const { masks, ghosts, gains } = ghostMasks(all, w, h, o);
  // 供体优先取曝光最接近参考帧的
  const order = [];
  for (let k = 1; k < all.length; k += 1) order.push({ k, d: Math.abs(gains[k] - 1) });
  order.sort((a, b) => a.d - b.d);

  const out = copy(ref);
  const donor = all.map(() => 0);
  let replaced = 0;
  for (let i = 0; i < n; i += 1) {
    const mine = masks[0][i];
    if (mine >= 255) continue;
    let pick = -1;
    for (const cand of order) {
      if (masks[cand.k][i] >= 250) {
        pick = cand.k;
        break;
      }
    }
    if (pick < 0) continue;
    const t = (1 - mine / 255) * (o.strength / 100);
    if (t <= 0.004) continue;
    const j = i * 4;
    const src = all[pick];
    // 供体先按倍率搬到参考档位，否则补上去一块会亮一截
    const g = gains[pick];
    out[j] = ref[j] * (1 - t) + clamp(src[j] * g, 0, 255) * t;
    out[j + 1] = ref[j + 1] * (1 - t) + clamp(src[j + 1] * g, 0, 255) * t;
    out[j + 2] = ref[j + 2] * (1 - t) + clamp(src[j + 2] * g, 0, 255) * t;
    out[j + 3] = Math.max(ref[j + 3], src[j + 3]);
    donor[pick] += 1;
    if (t > 0.5) replaced += 1;
  }
  return { data: out, replaced, count: all.length, donor, ghosts };
}
