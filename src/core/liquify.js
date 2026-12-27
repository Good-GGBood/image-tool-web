// 液化：拿笔刷推挤、鼓胀、收紧、拧一圈。
//
// 存笔画不存位移场 —— 预览按屏宽缩、导出按全分辨率，位移场是按目标尺寸现算的，
// 两边永远对齐；真存一张位移场，导出时不是糊就是错位。
// 零 DOM：只吃数字和数组。

export const DEFAULT = { strokes: [] };

export const MAX_STROKES = 320;
export const MIN_RADIUS = 0.01;
export const MAX_RADIUS = 0.5;

export const MODES = [
  ["push", "推挤"],
  ["bloat", "膨胀"],
  ["pinch", "收缩"],
  ["twirl", "漩涡"],
];

const MODE_KEYS = MODES.map(([k]) => k);

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function num(v, fallback) {
  // Number(null) 是 0、Number("") 也是 0：缺字段必须回落，否则"没给"会变成"给了 0"
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * 一条笔画：线段两个端点 + 半径（占短边比例）+ 力量（-100..100，负号是反方向）。
 * 拖动时每一步都落一条短线段，累积起来才平滑；一条笔画记一整段路径没法逐段控制力量。
 */
export function clampStroke(s) {
  if (!s || typeof s !== "object") return null;
  const x0 = clamp(num(s.x0, 0.5), -0.5, 1.5);
  const y0 = clamp(num(s.y0, 0.5), -0.5, 1.5);
  return {
    x0,
    y0,
    x1: clamp(num(s.x1, x0), -0.5, 1.5),
    y1: clamp(num(s.y1, y0), -0.5, 1.5),
    r: clamp(num(s.r, 0.08), MIN_RADIUS, MAX_RADIUS),
    strength: clamp(num(s.strength, 50), -100, 100),
    mode: MODE_KEYS.includes(s.mode) ? s.mode : "push",
  };
}

export function normalize(opts) {
  const src = opts ?? {};
  const list = Array.isArray(src.strokes) ? src.strokes : [];
  const strokes = [];
  for (const raw of list) {
    const s = clampStroke(raw);
    if (s && s.strength !== 0) strokes.push(s);
  }
  // 超出上限只留最新的：旧笔画已经被后面的推过一遍，删掉它们视觉上最不留痕迹
  return { strokes: strokes.slice(-MAX_STROKES) };
}

export function isIdentity(opts) {
  return !opts || !Array.isArray(opts.strokes) || opts.strokes.length === 0;
}

/**
 * 把笔画攒成一张位移场：每个输出像素该去源图的哪个相对位置取色。
 *
 * 位移量按短边换算（跟笔刷半径同一把尺子），所以同一份笔画在 400px 预览与 4000px 导出上
 * 推出去的是同一块地方，而不是差十倍。
 *
 * @returns {Float32Array} 长度 width*height*2，[dx, dy] 交错
 */
export function buildOffsets(strokes, width, height) {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const field = new Float32Array(w * h * 2);
  if (!Array.isArray(strokes) || !strokes.length) return field;

  const short = Math.min(w, h);
  for (const raw of strokes) {
    const s = clampStroke(raw);
    if (!s || s.strength === 0) continue;

    const ax = s.x0 * (w - 1) + 0.5;
    const ay = s.y0 * (h - 1) + 0.5;
    const bx = s.x1 * (w - 1) + 0.5;
    const by = s.y1 * (h - 1) + 0.5;
    const rp = Math.max(1, s.r * short);
    const segX = bx - ax;
    const segY = by - ay;
    const segLen2 = segX * segX + segY * segY;
    const segLen = Math.sqrt(segLen2);

    // 推挤的方向：沿笔画方向；落笔没拖动时退化成"从笔心往外"，点一下也能鼓一块
    let dirX = 0;
    let dirY = 0;
    if (segLen > 1e-6) {
      dirX = segX / segLen;
      dirY = segY / segLen;
    }

    const k = s.strength / 100;
    const reach = rp;
    const y0 = Math.max(0, Math.floor(Math.min(ay, by) - reach));
    const y1 = Math.min(h - 1, Math.ceil(Math.max(ay, by) + reach));
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - reach));
    const x1 = Math.min(w - 1, Math.ceil(Math.max(ax, bx) + reach));

    for (let y = y0; y <= y1; y++) {
      const py = y + 0.5;
      for (let x = x0; x <= x1; x++) {
        const px = x + 0.5;
        // 到线段的最近点（线段退化成点时 t=0，正好是笔心）
        let t = segLen2 > 1e-9 ? ((px - ax) * segX + (py - ay) * segY) / segLen2 : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const cx = ax + segX * t;
        const cy = ay + segY * t;
        const dx = px - cx;
        const dy = py - cy;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d >= reach) continue;

        // 边缘导数为 0 的钟形权重：直接线性收尾会在落笔边缘留一圈折痕
        const q = d / reach;
        const f = (1 - q * q) * (1 - q * q);

        const o = (y * w + x) * 2;
        if (s.mode === "push") {
          // 拖动方向决定推的方向；没拖动就按笔心朝外
          let ux = dirX;
          let uy = dirY;
          if (segLen <= 1e-6) {
            const len = d > 1e-6 ? d : 1;
            ux = dx / len;
            uy = dy / len;
          }
          // 位移取负：场里记的是「这一格去源图哪取色」。要画面往右走，就得往回（左）取样。
          const push = (segLen > 1e-6 ? Math.min(segLen, reach) : reach * 0.35) * k * f;
          field[o] -= ux * push;
          field[o + 1] -= uy * push;
        } else if (s.mode === "bloat") {
          // 膨胀 = 把这一圈等比放大。取样点朝笔心挪 dx*a（a 与权重成正比），
          // 等价于「以笔心为中心缩一圈再看」，中心不动、边缘也不动，中间鼓起来。
          const a = 0.6 * k * f;
          field[o] -= dx * a;
          field[o + 1] -= dy * a;
        } else if (s.mode === "pinch") {
          // 收缩是同一件事反着做：取样点往外挪，画面内容被吸向笔心。
          const a = 0.6 * k * f;
          field[o] += dx * a;
          field[o + 1] += dy * a;
        } else {
          // 漩涡：绕笔心拧。位移与半径成正比，所以中心几乎不动、外圈转得最多。
          // 0.9 是让满力量拧约 50°，再多就没有"拧一下"的手感了。
          const ang = k * f * 0.9;
          field[o] += -dy * ang;
          field[o + 1] += dx * ang;
        }
      }
    }
  }
  return field;
}

function samplePixel(data, w, h, fx, fy, out) {
  let x = fx;
  let y = fy;
  if (x < 0) x = 0;
  else if (x > w - 1) x = w - 1;
  if (y < 0) y = 0;
  else if (y > h - 1) y = h - 1;
  const x0 = x | 0;
  const y0 = y | 0;
  const x1 = x0 + 1 < w ? x0 + 1 : x0;
  const y1 = y0 + 1 < h ? y0 + 1 : y0;
  const tx = x - x0;
  const ty = y - y0;
  const i00 = (y0 * w + x0) * 4;
  const i10 = (y0 * w + x1) * 4;
  const i01 = (y1 * w + x0) * 4;
  const i11 = (y1 * w + x1) * 4;
  const w00 = (1 - tx) * (1 - ty);
  const w10 = tx * (1 - ty);
  const w01 = (1 - tx) * ty;
  const w11 = tx * ty;
  for (let c = 0; c < 4; c++) {
    out[c] = data[i00 + c] * w00 + data[i10 + c] * w10 + data[i01 + c] * w01 + data[i11 + c] * w11;
  }
}

/**
 * 按位移场重采样。边缘夹取而不是补透明：变形不该在画面边上撕出一圈空洞，
 * 夹取最多把最外一列拉伸几个像素，看不出接缝。
 *
 * @returns {{moved:number, strokes:number}} moved 是被挪动过的像素数
 */
export function liquify(data, width, height, opts) {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const o = normalize(opts);
  if (!o.strokes.length || w < 2 || h < 2) return { moved: 0, strokes: 0 };

  const field = buildOffsets(o.strokes, w, h);
  const src = new Uint8ClampedArray(data);
  const tmp = new Float32Array(4);
  let moved = 0;

  for (let y = 0; y < h; y++) {
    const rowO = y * w * 2;
    const rowP = y * w * 4;
    for (let x = 0; x < w; x++) {
      const dx = field[rowO + x * 2];
      const dy = field[rowO + x * 2 + 1];
      if (dx === 0 && dy === 0) continue;
      moved++;
      const sx = x + dx;
      const sy = y + dy;
      samplePixel(src, w, h, sx, sy, tmp);
      const p = rowP + x * 4;
      data[p] = tmp[0];
      data[p + 1] = tmp[1];
      data[p + 2] = tmp[2];
      data[p + 3] = tmp[3];
    }
  }
  return { moved, strokes: o.strokes.length };
}
