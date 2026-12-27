// 等距投影：把一张平面画面斜放在台面上，做成一块有厚度的板。
// 零 DOM：采样只吃 Uint8ClampedArray，Node 里能直接测。
//
// 三个要点：
//   1) 先转再压扁 —— 真等距是「旋转 45°、纵向压到 57.7%」，压扁之后正方形才变成菱形；
//      只转不压就是一张转歪的图，不是等距。
//   2) 厚度是「把同一张图再往下画一遍、画暗一点」，不是画一个立方体：
//      顶面先空着，底部那份露出来的那一圈就是侧面。
//   3) 阴影是一个椭圆按距离衰减，不是高斯模糊 —— 模糊得靠 ctx.filter，Safari 没有，
//      而且预览和导出会对不上。

export const DEFAULT = {
  angle: 45,
  squash: 58,
  depth: 6,
  shade: 45,
  shadow: 40,
  pad: 6,
};

export const MIN_ANGLE = 0;
export const MAX_ANGLE = 89;
export const MIN_SQUASH = 10;
export const MAX_SQUASH = 100;
export const MIN_DEPTH = 0;
export const MAX_DEPTH = 40;
export const MIN_SHADE = 0;
export const MAX_SHADE = 100;
export const MIN_SHADOW = 0;
export const MAX_SHADOW = 100;
export const MIN_PAD = 0;
export const MAX_PAD = 30;

/** 侧面的暗度上限：再怎么加厚也不会黑成一块剪影。 */
const SHADE_FLOOR = 0.28;

export const PRESETS = [
  { key: "none", label: "不立", angle: 0, squash: 100, depth: 0, shade: 45, shadow: 0, pad: 0 },
  { key: "desk", label: "斜放桌面", angle: 45, squash: 58, depth: 6, shade: 45, shadow: 40, pad: 6 },
  { key: "card", label: "厚卡", angle: 32, squash: 72, depth: 12, shade: 55, shadow: 52, pad: 8 },
  { key: "flat", label: "薄板", angle: 45, squash: 58, depth: 2, shade: 30, shadow: 28, pad: 5 },
  { key: "dramatic", label: "重投", angle: 55, squash: 50, depth: 16, shade: 62, shadow: 72, pad: 10 },
];

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/** 全部参数夹进合法区间；空值与非法值回落默认。 */
export function normalize(opts) {
  const o = opts ?? {};
  return {
    angle: Math.round(clamp(num(o.angle, DEFAULT.angle), MIN_ANGLE, MAX_ANGLE)),
    squash: Math.round(clamp(num(o.squash, DEFAULT.squash), MIN_SQUASH, MAX_SQUASH)),
    depth: Math.round(clamp(num(o.depth, DEFAULT.depth), MIN_DEPTH, MAX_DEPTH)),
    shade: Math.round(clamp(num(o.shade, DEFAULT.shade), MIN_SHADE, MAX_SHADE)),
    shadow: Math.round(clamp(num(o.shadow, DEFAULT.shadow), MIN_SHADOW, MAX_SHADOW)),
    pad: Math.round(clamp(num(o.pad, DEFAULT.pad), MIN_PAD, MAX_PAD)),
  };
}

/** 不转、不压、不加厚、不留白、不投影 —— 这时输出和输入一模一样。 */
export function isIdentity(opts) {
  const n = normalize(opts);
  return n.angle === 0 && n.squash === 100 && n.depth === 0 && n.shadow === 0 && n.pad === 0;
}

/** 五个预设；未知键回落默认（面板的复位按钮要能回到「斜放桌面」）。 */
export function presetOf(key) {
  const hit = PRESETS.find((p) => p.key === key);
  return hit ? { ...hit } : { ...DEFAULT };
}

/**
 * 算出输出画布多大、顶面落在哪。
 *
 * 顶面的包围盒是「源图四角转完之后的 min/max」—— 不能拿 sw × sh 直接乘三角函数，
 * 那样只对正方形成立，宽图高图会截掉角。
 */
export function geometry(width, height, opts) {
  const n = normalize(opts);
  const sw = Math.max(1, Math.round(width));
  const sh = Math.max(1, Math.round(height));
  const rad = (n.angle * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const s = n.squash / 100;
  const cx = sw / 2;
  const cy = sh / 2;

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [dx, dy] of [
    [-cx, -cy],
    [cx, -cy],
    [cx, cy],
    [-cx, cy],
  ]) {
    const rx = dx * cos - dy * sin;
    const ry = (dx * sin + dy * cos) * s;
    if (rx < minX) minX = rx;
    if (rx > maxX) maxX = rx;
    if (ry < minY) minY = ry;
    if (ry > maxY) maxY = ry;
  }

  const short = Math.min(sw, sh);
  const pad = Math.round((short * n.pad) / 100);
  const depth = Math.round((short * n.depth) / 100);
  const faceW = Math.max(1, Math.ceil(maxX - minX));
  const faceH = Math.max(1, Math.ceil(maxY - minY));

  return {
    width: faceW + pad * 2,
    height: faceH + depth + pad * 2,
    // face 是「顶面包围盒」在输出画布里的位置，origin 是它在投影坐标里的左下界。
    // 两者必须分开：包围盒的 minX/minY 是负数，混进 face 里会让顶面整体偏出画布。
    face: { x: pad, y: pad, width: faceW, height: faceH },
    origin: { x: minX, y: minY },
    pad,
    depth,
    angle: n.angle,
    squash: n.squash,
    shade: n.shade,
    shadow: n.shadow,
  };
}

/** 源图坐标 → 顶面坐标（相对顶面左上角）。 */
function project(px, py, sw, sh, angle, squash) {
  const rad = (angle * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const s = squash / 100;
  const dx = px - sw / 2;
  const dy = py - sh / 2;
  return { x: dx * cos - dy * sin, y: (dx * sin + dy * cos) * s };
}

/**
 * 输出像素 → 源图坐标。project 的逆运算：先把压扁还原，再反着转回去。
 * 返回 null 表示这个像素落在画面外。
 */
function unproject(X, Y, sw, sh, angle, squash) {
  const rad = (angle * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const s = squash / 100;
  if (s < 1e-6) return null;
  const ux = X;
  const uy = Y / s;
  const dx = ux * cos + uy * sin;
  const dy = -ux * sin + uy * cos;
  const x = dx + sw / 2;
  const y = dy + sh / 2;
  if (!(x >= 0 && y >= 0 && x <= sw - 1 && y <= sh - 1)) return null;
  return { x, y };
}

/** 双线性采样，越界夹到边缘（调用前已经判过范围，这里只防浮点越界）。 */
function sample(src, sw, sh, fx, fy, out, o) {
  const maxX = sw - 1;
  const maxY = sh - 1;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  const ix0 = x0 < 0 ? 0 : x0 > maxX ? maxX : x0;
  const iy0 = y0 < 0 ? 0 : y0 > maxY ? maxY : y0;
  const ix1 = x0 + 1 < 0 ? 0 : x0 + 1 > maxX ? maxX : x0 + 1;
  const iy1 = y0 + 1 < 0 ? 0 : y0 + 1 > maxY ? maxY : y0 + 1;

  const i00 = (iy0 * sw + ix0) * 4;
  const i10 = (iy0 * sw + ix1) * 4;
  const i01 = (iy1 * sw + ix0) * 4;
  const i11 = (iy1 * sw + ix1) * 4;

  const w00 = (1 - tx) * (1 - ty);
  const w10 = tx * (1 - ty);
  const w01 = (1 - tx) * ty;
  const w11 = tx * ty;

  for (let c = 0; c < 4; c++) {
    out[o + c] =
      src[i00 + c] * w00 + src[i10 + c] * w10 + src[i01 + c] * w01 + src[i11 + c] * w11;
  }
  return out[o + 3];
}

/**
 * 整幅合成：阴影 → 底部那一份（画暗）→ 顶面。
 *
 * 顺序不能反：底部那份先画，顶面后画，露在下面的那一圈才是侧面。
 * 三样都在同一趟循环里判，省两遍整幅扫描。
 */
export function isometric(data, width, height, opts) {
  const n = normalize(opts);
  const g = geometry(width, height, n);
  const sw = Math.max(1, Math.round(width));
  const sh = Math.max(1, Math.round(height));
  const out = new Uint8ClampedArray(g.width * g.height * 4);
  if (!data || width < 1 || height < 1 || data.length < sw * sh * 4) {
    return { data: out, touched: false, ...g };
  }

  const shadeK = n.shade / 100;
  const shadowA = (n.shadow / 100) * 0.55;
  const shadowCx = g.face.x + g.face.width / 2;
  const shadowCy = g.face.y + g.face.height * 0.94 + g.depth * 0.4;
  const shadowRx = Math.max(1, g.face.width * 0.52);
  const shadowRy = Math.max(1, g.face.height * 0.44);

  let touched = false;
  const o4 = [0, 0, 0, 0];

  for (let Y = 0; Y < g.height; Y++) {
    for (let X = 0; X < g.width; X++) {
      const o = (Y * g.width + X) * 4;

      // ① 阴影：椭圆内按归一化距离平方衰减，椭圆外一个字节都不写
      if (shadowA > 0) {
        const ex = (X - shadowCx) / shadowRx;
        const ey = (Y - shadowCy) / shadowRy;
        const d2 = ex * ex + ey * ey;
        if (d2 < 1) {
          const k = 1 - d2;
          out[o + 3] = Math.round(255 * shadowA * k * k);
          touched = true;
        }
      }

      // ② 底部那一份：同一套投影，只是整体往下偏 depth 像素
      if (g.depth > 0) {
        const p = unproject(X - g.face.x + g.origin.x, Y - g.depth - g.face.y + g.origin.y, sw, sh, n.angle, n.squash);
        if (p) {
          const a = sample(data, sw, sh, p.x, p.y, o4, 0);
          if (a > 0) {
            const dim = 1 - shadeK * (1 - SHADE_FLOOR);
            out[o] = o4[0] * dim;
            out[o + 1] = o4[1] * dim;
            out[o + 2] = o4[2] * dim;
            out[o + 3] = a;
            touched = true;
          }
        }
      }

      // ③ 顶面：原样贴，覆盖掉侧面重叠的部分
      const p = unproject(X - g.face.x + g.origin.x, Y - g.face.y + g.origin.y, sw, sh, n.angle, n.squash);
      if (p) {
        const a = sample(data, sw, sh, p.x, p.y, o4, 0);
        if (a > 0) {
          out[o] = o4[0];
          out[o + 1] = o4[1];
          out[o + 2] = o4[2];
          out[o + 3] = a;
          touched = true;
        }
      }
    }
  }

  return { data: out, touched, ...g };
}

/** 顶面四个角在输出画布里的位置（面板画对位框、文档量尺寸都要用）。 */
export function faceQuad(width, height, opts) {
  const n = normalize(opts);
  const g = geometry(width, height, n);
  const sw = Math.max(1, Math.round(width));
  const sh = Math.max(1, Math.round(height));
  const pts = [
    [0, 0],
    [sw, 0],
    [sw, sh],
    [0, sh],
  ].map(([px, py]) => {
    const q = project(px, py, sw, sh, n.angle, n.squash);
    return { x: q.x - g.origin.x + g.face.x, y: q.y - g.origin.y + g.face.y };
  });
  return { quad: pts, ...g };
}
