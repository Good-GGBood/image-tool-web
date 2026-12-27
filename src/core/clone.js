// 仿制图章：把画面这一块「复印」到那一块去。
//
// 它和已有的几个都不同：
//   修补（inpaint）是「让算法猜周围长什么样」—— 不用指定从哪抄；
//   磨皮是整片抹平；打码是盖住；液化是挪位。
//   只有这里是**明确指定取样点**：从 A 处抄一块，刷到 B 处。去电线、去路人、
//   去背景里的杂物罐子，只要旁边有一块干净的同材质地面，这一支笔就是最准的。
//
// 三条定死的规矩：
// 1. **取样一律读「这支笔落笔之前」的那份快照**，不读已经被自己刷过的画面。
//    边刷边读自己会越刷越糊（每一下都在抄上一次的糊边），而且同样的笔画顺序
//    换个起点就出不同结果 —— 存下来的笔画就没法复现了。
// 2. **偏移量整笔固定**。一笔之内源点跟着笔走，所以落笔时定下的「从哪抄」
//    就是整笔的位移；弯着刷也还是同一块源区域平行着挪过来。
// 3. **只改 RGB，不动 alpha**。源像素是透明的就跳过 —— 把透明抄过去会在图上
//    凿一排洞；抠过图的素材上刷图章，边缘立刻露出底下的透明。
//
// 存的是笔画（归一化坐标 + 半径 + 软边 + 不透明度），跟局部蒙版一样：
// 预览按屏宽缩、导出按全分辨率，笔画按目标尺寸重新栅格化，两边永远对齐。

export const DEFAULT = { strokes: [], opacity: 100 };

export const MAX_STROKES = 300;
export const MIN_RADIUS = 0.004;
export const MAX_RADIUS = 0.5;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function num(value, fallback) {
  if (value === null || value === undefined || value === "") return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/** 一笔：刷过的线段 x0,y0 → x1,y1，落笔处对应的取样点 sx,sy，半径与软边按短边折算。 */
export function clampStroke(s) {
  if (!s || typeof s !== "object") return null;
  const x0 = clamp(num(s.x0, 0.5), -0.5, 1.5);
  const y0 = clamp(num(s.y0, 0.5), -0.5, 1.5);
  const x1 = clamp(num(s.x1, x0), -0.5, 1.5);
  const y1 = clamp(num(s.y1, y0), -0.5, 1.5);
  return {
    x0,
    y0,
    x1,
    y1,
    sx: clamp(num(s.sx, x0), -1.5, 2.5),
    sy: clamp(num(s.sy, y0), -1.5, 2.5),
    r: clamp(num(s.r, 0.06), MIN_RADIUS, MAX_RADIUS),
    feather: clamp(num(s.feather, 0.4), 0, 1),
    opacity: clamp(num(s.opacity, 1), 0, 1),
  };
}

export function normalize(opts) {
  const src = opts ?? {};
  const list = Array.isArray(src.strokes) ? src.strokes : [];
  const strokes = [];
  for (const raw of list) {
    const s = clampStroke(raw);
    if (s) strokes.push(s);
  }
  return {
    strokes: strokes.slice(-MAX_STROKES),
    opacity: clamp(num(src.opacity, DEFAULT.opacity), 0, 100),
  };
}

export function isIdentity(opts) {
  const o = normalize(opts);
  return o.strokes.length === 0 || o.opacity < 0.5;
}

/** 双线性取样，越界按夹取处理（不补黑：刷到画边会拖出一圈黑边）。 */
function sampleAt(buf, width, height, fx, fy) {
  const x = clamp(fx, 0, width - 1);
  const y = clamp(fy, 0, height - 1);
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = x0 + 1 < width ? x0 + 1 : x0;
  const y1 = y0 + 1 < height ? y0 + 1 : y0;
  const tx = x - x0;
  const ty = y - y0;
  const i00 = (y0 * width + x0) << 2;
  const i10 = (y0 * width + x1) << 2;
  const i01 = (y1 * width + x0) << 2;
  const i11 = (y1 * width + x1) << 2;
  const out = [0, 0, 0, 0];
  for (let c = 0; c < 4; c++) {
    const a = buf[i00 + c] + (buf[i10 + c] - buf[i00 + c]) * tx;
    const b = buf[i01 + c] + (buf[i11 + c] - buf[i01 + c]) * tx;
    out[c] = a + (b - a) * ty;
  }
  return out;
}

/**
 * 按笔画把源区域的像素刷到目标位置。
 * @returns {{touched:number, strokes:number}}
 */
export function cloneStamp(data, width, height, opts) {
  const o = normalize(opts);
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  if (!o.strokes.length || o.opacity < 0.5) return { touched: 0, strokes: 0 };

  // 取样读这份只读快照：读自己刷过的画面会越刷越糊，而且结果依赖笔画顺序，
  // 撤销重做、换台机器重开都对不上。
  const src = data.slice();
  const short = Math.min(w, h);
  const globalK = o.opacity / 100;
  let touched = 0;

  for (const s of o.strokes) {
    const rp = Math.max(0.5, s.r * short);
    const featherPx = rp * s.feather;
    const ax = s.x0 * (w - 1) + 0.5;
    const ay = s.y0 * (h - 1) + 0.5;
    const bx = s.x1 * (w - 1) + 0.5;
    const by = s.y1 * (h - 1) + 0.5;
    // 落笔处的取样点换算成像素，位移整笔固定
    const offX = s.sx * (w - 1) + 0.5 - ax;
    const offY = s.sy * (h - 1) + 0.5 - ay;

    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;

    const pad = rp + featherPx + 1;
    const left = Math.max(0, Math.floor(Math.min(ax, bx) - pad));
    const right = Math.min(w - 1, Math.ceil(Math.max(ax, bx) + pad));
    const top = Math.max(0, Math.floor(Math.min(ay, by) - pad));
    const bottom = Math.min(h - 1, Math.ceil(Math.max(ay, by) + pad));

    for (let y = top; y <= bottom; y++) {
      const py = y + 0.5;
      const row = y * w;
      for (let x = left; x <= right; x++) {
        const px = x + 0.5;
        const t = len2 > 1e-9 ? clamp(((px - ax) * dx + (py - ay) * dy) / len2, 0, 1) : 0;
        const cx = ax + dx * t;
        const cy = ay + dy * t;
        const d = Math.hypot(px - cx, py - cy);
        const a = featherPx > 0 ? clamp((rp + featherPx - d) / featherPx, 0, 1) : d <= rp ? 1 : 0;
        if (a <= 0) continue;

        const p = (row + x) << 2;
        if (data[p + 3] === 0) continue;
        const pick = sampleAt(src, w, h, px + offX, py + offY);
        // 源透明就不刷：抄一个透明像素过去等于在画面上凿洞
        if (pick[3] === 0) continue;

        const k = a * s.opacity * globalK;
        if (k <= 0.004) continue;
        data[p] = data[p] + (pick[0] - data[p]) * k;
        data[p + 1] = data[p + 1] + (pick[1] - data[p + 1]) * k;
        data[p + 2] = data[p + 2] + (pick[2] - data[p + 2]) * k;
        touched += 1;
      }
    }
  }

  return { touched, strokes: o.strokes.length };
}

/**
 * 笔画盖住画面的比例（0–1）。在缩略网格上真铺一遍再数，
 * 不是拿笔画条数估算 —— 几十笔叠在同一处和散在四处，面积差得远。
 */
export function strokeCoverage(opts, width, height) {
  const o = normalize(opts);
  if (!o.strokes.length) return 0;
  const w = Math.max(1, Math.round(width || 160));
  const h = Math.max(1, Math.round(height || 160));
  const cell = new Uint8Array(w * h);
  const short = Math.min(w, h);
  for (const s of o.strokes) {
    const rp = Math.max(0.5, s.r * short);
    const featherPx = rp * s.feather;
    const ax = s.x0 * (w - 1) + 0.5;
    const ay = s.y0 * (h - 1) + 0.5;
    const bx = s.x1 * (w - 1) + 0.5;
    const by = s.y1 * (h - 1) + 0.5;
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const pad = rp + featherPx + 1;
    const left = Math.max(0, Math.floor(Math.min(ax, bx) - pad));
    const right = Math.min(w - 1, Math.ceil(Math.max(ax, bx) + pad));
    const top = Math.max(0, Math.floor(Math.min(ay, by) - pad));
    const bottom = Math.min(h - 1, Math.ceil(Math.max(ay, by) + pad));
    for (let y = top; y <= bottom; y++) {
      const py = y + 0.5;
      for (let x = left; x <= right; x++) {
        const px = x + 0.5;
        const t = len2 > 1e-9 ? clamp(((px - ax) * dx + (py - ay) * dy) / len2, 0, 1) : 0;
        const d = Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
        if (d > rp) continue;
        cell[y * w + x] = 1;
      }
    }
  }
  let hits = 0;
  for (let i = 0; i < cell.length; i++) hits += cell[i];
  return hits / cell.length;
}
