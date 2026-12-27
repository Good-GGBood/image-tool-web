/**
 * 打光：在画面里放一盏虚拟光源，按「到光源的距离 + 朝向」给亮面和落影。
 *
 * 与相邻几步的边界：
 * - glow.js 是「亮部自己揉开」，没有方向，也没光源位置；
 * - godray.js 是空气里的散射光柱，要的是从光源射出的体积感；
 * - flare.js 是镜片之间的反射鬼影，是加进来的杂光；
 * - shadowhighlight.js 只是把亮度提上去压下来，不知道光从哪来。
 * 打光要的是「这盏灯摆在这里，脸朝它的那边亮、背它的那边落下影子」。
 */

export const DEFAULT = {
  amount: 0, // 0–100，0 表示不打
  x: 0.32, // 光源位置，0–1
  y: 0.28,
  reach: 70, // 光能照多远，按半对角线百分比
  softness: 60, // 0–100，越大明暗过渡越缓
  warm: 20, // −100 冷 … 100 暖
  rim: 0, // 0–100，轮廓光
  shade: 25, // 0–100，背光一侧压多少
};

export const PRESETS = [
  { key: "none", label: "不打光", amount: 0, x: 0.32, y: 0.28, reach: 70, softness: 60, warm: 20, rim: 0, shade: 25 },
  { key: "soft", label: "柔光箱", amount: 55, x: 0.3, y: 0.24, reach: 82, softness: 82, warm: 14, rim: 0, shade: 22 },
  { key: "rim", label: "轮廓光", amount: 62, x: 0.72, y: 0.2, reach: 58, softness: 46, warm: 4, rim: 55, shade: 30 },
  { key: "spot", label: "聚光", amount: 74, x: 0.5, y: 0.3, reach: 34, softness: 22, warm: 26, rim: 10, shade: 48 },
  { key: "sunset", label: "夕阳侧光", amount: 66, x: 0.86, y: 0.42, reach: 92, softness: 70, warm: 62, rim: 26, shade: 34 },
];

const num = (v, fallback) => {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** 单个字段归一：全部夹回合法区间，坏值退回默认。 */
export function entryOf(opts) {
  const o = opts ?? {};
  const d = DEFAULT;
  return {
    amount: clamp(num(o.amount, d.amount), 0, 100),
    x: clamp(num(o.x, d.x), 0, 1),
    y: clamp(num(o.y, d.y), 0, 1),
    reach: clamp(num(o.reach, d.reach), 10, 200),
    softness: clamp(num(o.softness, d.softness), 0, 100),
    warm: clamp(num(o.warm, d.warm), -100, 100),
    rim: clamp(num(o.rim, d.rim), 0, 100),
    shade: clamp(num(o.shade, d.shade), 0, 100),
  };
}

export function normalize(opts) {
  return entryOf(opts);
}

/** 只要强度是 0 就没动过；位置、色温这些单独改不产生像素变化。 */
export function isIdentity(opts) {
  return !(entryOf(opts).amount > 0.5);
}

/** key → 预设对象，未知 key 返回 null（与全项目其它 core 一致）。 */
export function presetOf(key) {
  const hit = PRESETS.find((p) => p.key === key);
  return hit ? { ...hit } : null;
}

/** 光色：暖了红上蓝下，冷了反过来。绿不动（人眼对绿最敏感，动了容易发青）。 */
export function tintOf(warm) {
  const w = clamp(num(warm, 0), -100, 100) / 100;
  return [1 + w * 0.26, 1 - Math.abs(w) * 0.04, 1 - w * 0.34];
}

/** 衰减：dn 是「距离 / 有效半径」，等于 1 时正好半亮。soft 越大曲线越平。 */
export function falloffAt(dist, radius, softness) {
  if (!(radius > 0)) return 0;
  const dn = dist / radius;
  const sharp = 1 + (1 - clamp(softness, 0, 100) / 100) * 3.5;
  return 1 / (1 + Math.pow(dn, sharp));
}

/**
 * 打光。
 * @param {Uint8ClampedArray} data
 * @returns {{touched:number}}
 */
export function lighting(data, width, height, opts) {
  const o = entryOf(opts);
  if (o.amount <= 0.5 || width < 1 || height < 1) return { touched: 0 };

  const w = width;
  const h = height;
  const diag = Math.hypot(w, h);
  const lx = o.x * (w - 1);
  const ly = o.y * (h - 1);
  const radius = Math.max(1, (o.reach / 100) * diag * 0.5);
  const k = o.amount / 100;
  const [tr, tg, tb] = tintOf(o.warm);
  const shadeK = (o.shade / 100) * 0.55;
  const rimK = o.rim / 100;

  // 轮廓光要读亮度梯度，单独算一条亮度平面（不改色、不改 alpha）。
  let luma = null;
  if (rimK > 0) {
    luma = new Float32Array(w * h);
    for (let i = 0, p = 0; i < luma.length; i += 1, p += 4) {
      luma[i] = (data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114) / 255;
    }
  }

  let touched = 0;
  for (let y = 0; y < h; y += 1) {
    const dy = y - ly;
    for (let x = 0; x < w; x += 1) {
      const p = (y * w + x) * 4;
      if (data[p + 3] === 0) continue;

      const dx = x - lx;
      const f = falloffAt(Math.sqrt(dx * dx + dy * dy), radius, o.softness);

      // 受光面提亮：往白里推，所以高光会自然收住，不会一加就糊成一片白。
      let lit = f * k;
      let dim = 1 - shadeK * (1 - f);

      if (rimK > 0) {
        const i = y * w + x;
        const xm = x > 0 ? i - 1 : i;
        const xp = x < w - 1 ? i + 1 : i;
        const ym = y > 0 ? i - w : i;
        const yp = y < h - 1 ? i + w : i;
        const gx = (luma[xp] - luma[xm]) * 0.5;
        const gy = (luma[yp] - luma[ym]) * 0.5;
        const mag = Math.sqrt(gx * gx + gy * gy);
        if (mag > 0.004) {
          // 梯度的反方向是「变暗的一侧」，光要从亮面打过来才算轮廓光。
          const dir = Math.sqrt(dx * dx + dy * dy);
          const dot = dir > 1e-6 ? -(gx * dx + gy * dy) / (mag * dir) : 0;
          const facing = clamp(dot, 0, 1);
          lit += Math.min(1, mag * 9) * facing * rimK * k;
        }
      }

      const r0 = data[p];
      const g0 = data[p + 1];
      const b0 = data[p + 2];
      const nr = (r0 + (255 - r0) * Math.min(1, lit * tr)) * dim;
      const ng = (g0 + (255 - g0) * Math.min(1, lit * tg)) * dim;
      const nb = (b0 + (255 - b0) * Math.min(1, lit * tb)) * dim;

      if (nr !== r0 || ng !== g0 || nb !== b0) touched += 1;
      data[p] = nr;
      data[p + 1] = ng;
      data[p + 2] = nb;
    }
  }
  return { touched };
}
