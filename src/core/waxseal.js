// 火漆印章：往画面上按一枚蜡封 —— 不规则流淌的蜡饼、卷起来的亮边、压平的印章面。
// 零 DOM：只吃像素数组，纹样全用极坐标几何算，Node 里能直接测。
//
// 三个要点：
//   1) 蜡饼的轮廓不是圆，是「圆 + 三个频率的起伏」：蜡流出去多少是随机的，但必须平滑
//      （三个正弦叠加），否则边缘会像锯齿，看着像切出来的贴纸不是流出来的蜡。
//   2) 压平面比外圈低：印章压下去把中间压平了，挤出来的蜡在外圈堆起来成卷边。
//      明暗全靠这个高度场的径向坡度算，不是贴一张阴影图 —— 换个角度的光就对不上。
//   3) 投影是「偏移后的蜡饼形状减掉现在的蜡饼形状」，不是模糊：模糊得靠 ctx.filter，
//      Safari 没有，而且预览和导出会对不上。

export const CRESTS = [
  ["none", "空白"],
  ["rings", "同心圈"],
  ["rays", "放射线"],
  ["star", "八角星"],
  ["grid", "网纹"],
  ["waves", "波浪"],
];

export const DEFAULT = {
  seal: 0,
  size: 16,
  x: 70,
  y: 68,
  color: "#8d2534",
  rim: 55,
  depth: 52,
  grain: 38,
  crest: "rings",
  shadow: 46,
  seed: 11,
};

export const MIN_SIZE = 4;
export const MAX_SIZE = 40;
export const MAX_DEPTH = 100;
export const MAX_GRAIN = 100;
export const MAX_RIM = 100;
export const MAX_SHADOW = 100;

/** 压平面的半径占比：印章直径大概是蜡饼的七成半，剩下那一圈是被挤出来的蜡 */
const FLAT = 0.74;

/** 轮廓起伏的幅度（相对半径） */
const WOBBLE = 0.085;

/** 高度场的像素级差分增益 —— 差分已经按「一个像素」跨了，这里只调手感 */
const SHADE_GAIN = 0.85;

/** 归一化用的参考斜率：卷边在满厚度、半径 48 像素时实测出来的量级 */
const SLOPE_REF = 6.2;

const LIGHT = Math.PI * 1.25;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function num(v, fallback) {
  const n = Number(v);
  return v === null || v === undefined || v === "" || !Number.isFinite(n) ? fallback : n;
}

function hash2(x, y) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const HEX = /^#?([0-9a-f]{6})$/i;

/** 把 #rrggbb 解析成 [r,g,b]；认不出就用暗红 —— 蜡封的默认色 */
export function colorOf(hex) {
  const m = HEX.exec(String(hex || "").trim());
  if (!m) return [141, 37, 52];
  const v = parseInt(m[1], 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

export function normalize(opts) {
  const o = opts ?? {};
  let c = String(o.color ?? DEFAULT.color).trim();
  if (!HEX.test(c)) c = DEFAULT.color;
  if (c[0] !== "#") c = `#${c}`;
  const crest = CRESTS.some(([k]) => k === o.crest) ? o.crest : DEFAULT.crest;
  return {
    seal: clamp(num(o.seal, 0), 0, 100),
    size: clamp(num(o.size, DEFAULT.size), MIN_SIZE, MAX_SIZE),
    x: clamp(num(o.x, DEFAULT.x), 0, 100),
    y: clamp(num(o.y, DEFAULT.y), 0, 100),
    color: c.toLowerCase(),
    rim: clamp(num(o.rim, DEFAULT.rim), 0, MAX_RIM),
    depth: clamp(num(o.depth, DEFAULT.depth), 0, MAX_DEPTH),
    grain: clamp(num(o.grain, DEFAULT.grain), 0, MAX_GRAIN),
    crest,
    shadow: clamp(num(o.shadow, DEFAULT.shadow), 0, MAX_SHADOW),
    seed: Math.abs(Math.trunc(num(o.seed, DEFAULT.seed))) % 100000,
  };
}

export function isIdentity(opts) {
  return num(opts?.seal, 0) <= 0.5;
}

/** 圆加上三个频率的起伏：蜡流出去多少随机，但必须平滑 */
function wobbleAt(theta, o) {
  const a = (o.seed % 97) * 0.0649;
  const b = ((o.seed * 7) % 89) * 0.0706;
  const c = ((o.seed * 13) % 83) * 0.0757;
  return (
    Math.sin(theta * 3 + a) * 0.5 +
    Math.sin(theta * 5 + b) * 0.3 +
    Math.sin(theta * 8 + c) * 0.2
  );
}

/** 压平面里的纹样，返回 -1..1 的浮雕高度 */
function crestAt(q, theta, o, px, py) {
  if (o.crest === "none") return 0;
  switch (o.crest) {
    case "rings":
      // 三道同心圈：靠外的两道更明显，像印章上刻的边
      return Math.cos(q * Math.PI * 4) * (0.35 + 0.65 * q);
    case "rays": {
      // 放射线只在靠外的地方开始，中心留一块平的（那是印面中间的字位）
      const gate = q < 0.34 ? 0 : Math.min(1, (q - 0.34) / 0.2);
      return Math.sin(theta * 20) * gate;
    }
    case "star": {
      // 八角星：用极坐标的余弦做星芒，越往外越尖
      const k = Math.cos(theta * 8);
      return Math.sign(k) * Math.pow(Math.abs(k), 0.6) * q * 1.1;
    }
    case "grid": {
      const k = 0.028;
      return Math.sin(px * k) * Math.sin(py * k) * 0.9;
    }
    case "waves":
      return Math.sin(theta * 3 + q * 9) * 0.8;
    default:
      return 0;
  }
}

/**
 * 高度场：r 是归一化到蜡饼边缘的距离（1 = 边缘）。
 * 压平面 0..FLAT 略低且平，外圈一路抬到卷边顶，最后一点点再往下压回一点。
 */
function heightAt(r, theta, o, px, py) {
  if (r >= 1.06) return 0;
  const amp = 0.4 + 0.9 * (o.depth / 100);
  let h;
  if (r <= FLAT) {
    const q = r / FLAT;
    h = 0.30 - 0.10 * q * q;
    h += crestAt(q, theta, o, px, py) * 0.15;
  } else {
    const t = (r - FLAT) / (1 - FLAT);
    h = 0.20 + 0.62 * t * t;
    // 卷边到头会往回卷一点，这一小段往下压才有「边翘起来」的感觉
    if (t > 0.86) h -= ((t - 0.86) / 0.14) * 0.18;
  }
  return h * amp;
}

/** 蜡饼在这个角度上的实际半径（像素） */
export function edgeRadius(theta, radius, o) {
  return radius * (1 + wobbleAt(theta, o) * WOBBLE * (0.4 + 0.6 * (o.grain / 100)));
}

/**
 * 盖一枚蜡封。返回 {touched, cx, cy, radius}。
 * 只改蜡饼覆盖的那一块，圈外一个字都不动。
 */
export function waxSeal(data, width, height, opts) {
  const o = normalize(opts);
  const cx = (o.x / 100) * width;
  const cy = (o.y / 100) * height;
  const short = Math.min(width, height);
  const radius = Math.max(4, (short * o.size) / 200);
  const out = { touched: 0, cx, cy, radius };

  if (!data || data.length < width * height * 4) return out;
  if (width < 1 || height < 1) return out;
  if (o.seal <= 0.5) return out;

  const k = o.seal / 100;
  const [cr, cg, cb] = colorOf(o.color);
  const grainK = o.grain / 100;
  const rimK = o.rim / 100;
  const shadowK = o.shadow / 100;
  const seed = o.seed;

  // 只扫蜡饼的包围盒：半径加上投影能到的最远处
  const reach = radius * (1 + WOBBLE + 0.3);
  const x0 = Math.max(0, Math.floor(cx - reach));
  const x1 = Math.min(width - 1, Math.ceil(cx + reach));
  const y0 = Math.max(0, Math.floor(cy - reach));
  const y1 = Math.min(height - 1, Math.ceil(cy + reach));

  // 投影偏移：光从左上来，影子往右下走
  const offX = radius * 0.16 * shadowK;
  const offY = radius * 0.2 * shadowK;

  let touched = 0;

  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      const theta = Math.atan2(dy, dx);
      const dist = Math.sqrt(dx * dx + dy * dy);
      const edge = edgeRadius(theta, radius, o);
      const r = dist / edge;

      if (r >= 1.14) continue;

      let cr2 = 0;
      let cg2 = 0;
      let cb2 = 0;
      let cover = 0;

      if (r < 1) {
        // 蜡饼内部：高度场的径向坡度 × 光的方位 = 明暗。
        // 差分必须按「一个像素」跨 —— 按固定的 r 步长取的话，小图上坡陡得离谱，
        // 大图上又平得没有明暗，同一组参数换尺寸就是另一枚章。
        const dr = 1 / edge;
        const h0 = heightAt(r + dr, theta, o, x, y);
        const h1 = heightAt(r - dr, theta, o, x, y);
        // 除以参考斜率而不是直接夹：直接夹的话峰值总是冲过上限，
        // 「厚度」这根滑杆就再也压不出差别了。
        const slope = (h0 - h1) / (dr * 2) / SLOPE_REF;
        const lightR = Math.cos(theta - LIGHT);
        const shade = clamp(slope, -1, 1) * lightR * SHADE_GAIN;

        // 蜡面本身的颗粒，压在明暗之上
        const n = hash2(x * 3 + seed, y * 5 - seed) - 0.5;
        let base = 1 + shade + n * grainK * 0.24;

        // 卷边最外那一圈受光更狠，给一点接近白的提亮（蜡的油光）
        const ridge = r > FLAT ? (r - FLAT) / (1 - FLAT) : 0;
        const glow = Math.max(0, lightR) * ridge * ridge * rimK * 0.42;
        base = clamp(base, 0.42, 1.75);

        cr2 = clamp(cr * base + glow * 255, 0, 255);
        cg2 = clamp(cg * base + glow * 240, 0, 255);
        cb2 = clamp(cb * base + glow * 230, 0, 255);

        // 边缘做一点点软过渡，不然外沿是硬邦邦的圆
        cover = r > 0.985 ? 1 - (r - 0.985) / 0.015 : 1;
        cover = clamp(cover, 0, 1);
      } else if (shadowK > 0) {
        // 投影：以偏移后的位置为准再算一次「在不在蜡饼里」
        const sdx = x + 0.5 - cx - offX;
        const sdy = y + 0.5 - cy - offY;
        const sTheta = Math.atan2(sdy, sdx);
        const sEdge = edgeRadius(sTheta, radius, o);
        const sR = Math.sqrt(sdx * sdx + sdy * sdy) / sEdge;
        if (sR < 1) {
          // 投影的浓淡看「离蜡饼边缘多远」，不是看离影子圆心多远：
          // 影子圆心那一块正好被蜡饼自己压住，露在外面的永远是它最淡的地方。
          const span = 0.06 + 0.22 * shadowK;
          const fade = clamp((r - 1) / span, 0, 1);
          // 影子圆的远端再做一次软收边，不然外沿是一道硬边
          const lip = clamp((1 - sR) / 0.16, 0, 1);
          cover = shadowK * 0.62 * Math.pow(1 - fade, 1.5) * lip;
          if (cover > 0.001) {
            cr2 = 18;
            cg2 = 12;
            cb2 = 14;
          } else {
            cover = 0;
          }
        }
      }

      if (cover <= 0.002) continue;

      const m = cover * k;
      if (m <= 0.002) continue;

      const j = (y * width + x) * 4;
      const a = data[j + 3] / 255;
      if (r >= 1) {
        // 投影是往下压暗，按原像素的透明度乘 —— 透明底上不该凭空出现黑影
        if (a <= 0.004) continue;
      }
      data[j] = data[j] + (cr2 - data[j]) * m;
      data[j + 1] = data[j + 1] + (cg2 - data[j + 1]) * m;
      data[j + 2] = data[j + 2] + (cb2 - data[j + 2]) * m;
      if (r < 1) {
        // 蜡饼是不透明的，底下什么都透不过来
        const na = 255 * Math.max(cover, 0);
        data[j + 3] = Math.max(data[j + 3], Math.min(255, na * k + data[j + 3] * (1 - k)));
      }
      touched++;
    }
  }

  out.touched = touched;
  return out;
}
