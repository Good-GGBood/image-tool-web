// 局部放大（放大镜）：在画面上圈一块，把这块里的内容放大后填回同一个圈里，
// 外面再加一圈描边和一点镜片投影。
//
// 它不是「模糊」也不是「变形」：
//   · 径向模糊（radial.js）只把像素糊开，几何一点没动；
//   · 透视校正 / 镜头畸变改的是整幅画面的映射；
//   · 裁剪（crop）是真把边上的像素扔掉。
// 放大镜要的是：画面原样保留，只有一个圈里的内容被重采样放大 —— 圈里那块
// 取景框是**以圈心为中心、边长 2r/zoom 的方块**，放大 zoom 倍正好铺满圆。
//
// 顺序很讲究：先从原图取一块干净的源缓冲，再画圈内、圈外的投影、最后描边。
// 边读边写同一块缓冲的话，圈的左半边会读到已经被放大过的像素，出现一圈重影。

export const DEFAULT = {
  amount: 0,
  cx: 0.5,
  cy: 0.5,
  radius: 0.28,
  zoom: 2.2,
  edge: 60,
  ring: 70,
  ringColor: "#ffffff",
  shadow: 55,
};

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 8;
export const MIN_RADIUS = 0.04;
export const MAX_RADIUS = 0.9;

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
    cx: clamp(num(o.cx, DEFAULT.cx), 0, 1),
    cy: clamp(num(o.cy, DEFAULT.cy), 0, 1),
    radius: clamp(num(o.radius, DEFAULT.radius), MIN_RADIUS, MAX_RADIUS),
    zoom: clamp(num(o.zoom, DEFAULT.zoom), MIN_ZOOM, MAX_ZOOM),
    edge: clamp(num(o.edge, DEFAULT.edge), 0, 100),
    ring: clamp(num(o.ring, DEFAULT.ring), 0, 100),
    ringColor: typeof o.ringColor === "string" && o.ringColor ? o.ringColor : DEFAULT.ringColor,
    shadow: clamp(num(o.shadow, DEFAULT.shadow), 0, 100),
  };
}

export function isIdentity(opts) {
  return !(normalize(opts).amount > 0.5);
}

/** 放大倍数：1 倍等于没放大，所以下限是 1 */
export function zoomOf(zoom) {
  return clamp(num(zoom, DEFAULT.zoom), MIN_ZOOM, MAX_ZOOM);
}

/**
 * 圈的半径（像素）：按**短边**折算。
 * 按长边折算的话，同一组参数在竖图上会变成一个占满宽度的大圆盘，
 * 横图上却缩成一小点 —— 用户以为自己在调的是「占画面多大比例」。
 */
export function radiusOf(radius, width, height) {
  const short = Math.max(1, Math.min(width, height));
  return clamp(num(radius, DEFAULT.radius), MIN_RADIUS, MAX_RADIUS) * short;
}

function hexRgb(color) {
  const text = String(color ?? "").trim().replace(/^#/, "");
  if (text.length === 3) {
    const r = parseInt(text[0] + text[0], 16);
    const g = parseInt(text[1] + text[1], 16);
    const b = parseInt(text[2] + text[2], 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r, g, b];
  }
  if (text.length === 6) {
    const r = parseInt(text.slice(0, 2), 16);
    const g = parseInt(text.slice(2, 4), 16);
    const b = parseInt(text.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return [r, g, b];
  }
  return [255, 255, 255];
}

/** 双线性采样；越界按最近的边像素延拓（不补黑，补黑会在圈边留一圈灰） */
function sampleAt(buf, width, height, fx, fy) {
  const x = clamp(fx, 0, width - 1);
  const y = clamp(fy, 0, height - 1);
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const tx = x - x0;
  const ty = y - y0;
  const out = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const p00 = buf[(y0 * width + x0) * 4 + c];
    const p10 = buf[(y0 * width + x1) * 4 + c];
    const p01 = buf[(y1 * width + x0) * 4 + c];
    const p11 = buf[(y1 * width + x1) * 4 + c];
    const top = p00 + (p10 - p00) * tx;
    const bottom = p01 + (p11 - p01) * tx;
    out[c] = top + (bottom - top) * ty;
  }
  return out;
}

/**
 * 画一块放大镜。
 * @returns {{touched:number, cx:number, cy:number, radius:number, zoom:number}}
 */
export function loupe(data, width, height, opts) {
  const o = normalize(opts);
  const z = zoomOf(o.zoom);
  const r = radiusOf(o.radius, width, height);
  const cx = o.cx * (width - 1);
  const cy = o.cy * (height - 1);
  const result = { touched: 0, cx, cy, radius: r, zoom: z };
  if (!(width > 1) || !(height > 1)) return result;

  const k = o.amount / 100;
  if (k < 0.004) return result;

  // 源缓冲：圈里的像素必须从**原图**采，不能从正在写的这块里采
  const src = data.slice();
  const ringRgb = hexRgb(o.ringColor);
  const ringK = o.ring / 100;
  const lineW = Math.max(1, r * 0.02);
  const shadowK = o.shadow / 100;
  const feather = Math.max(1, (r * clamp(o.edge, 0, 100)) / 100);
  const take = 1 / z; // 取景框半边长 = r/z
  const halo = r * 0.35; // 投影往外延伸的范围

  const x0 = Math.max(0, Math.floor(cx - r - halo - lineW));
  const x1 = Math.min(width - 1, Math.ceil(cx + r + halo + lineW));
  const y0 = Math.max(0, Math.floor(cy - r - halo - lineW));
  const y1 = Math.min(height - 1, Math.ceil(cy + r + halo + lineW));

  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = (y * width + x) * 4;
      if (data[i + 3] === 0) continue;
      const dx = x - cx;
      const dy = y - cy;
      const d = Math.sqrt(dx * dx + dy * dy);

      // 1) 圈内：从取景框重采样，圈边缘按 feather 平滑过渡
      if (d <= r) {
        const fx = cx + dx * take;
        const fy = cy + dy * take;
        const got = sampleAt(src, width, height, fx, fy);
        let mix = k;
        if (feather > 0 && d > r - feather) {
          const t = (d - (r - feather)) / feather;
          mix *= 1 - t * t * (3 - 2 * t);
        }
        if (mix > 0.004) {
          for (let c = 0; c < 3; c++) {
            data[i + c] = data[i + c] + (got[c] - data[i + c]) * mix;
          }
          result.touched++;
        }
      } else if (shadowK > 0 && d < r + halo) {
        // 2) 圈外贴着圆周的一圈压暗，模拟镜片压在纸上的投影
        const t = (d - r) / halo;
        const shade = (1 - t) * (1 - t) * shadowK * k;
        if (shade > 0.004) {
          const mul = 1 - shade * 0.55;
          for (let c = 0; c < 3; c++) data[i + c] = data[i + c] * mul;
          result.touched++;
        }
      }

      // 3) 描边画在圆周上（半个线宽在里、半个在外）
      if (ringK > 0 && Math.abs(d - r) <= lineW / 2) {
        const mix = ringK * k;
        for (let c = 0; c < 3; c++) {
          data[i + c] = data[i + c] + (ringRgb[c] - data[i + c]) * mix;
        }
      }
    }
  }

  return result;
}
