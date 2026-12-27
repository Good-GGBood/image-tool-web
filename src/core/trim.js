/**
 * 自动裁边：把图四周的纯色边（白底、扫描黑边、截图留白）找出来，返回该裁的矩形。
 *
 * 判定背景色不看"四角平均"——扫描件常有一个角是脏的，平均出来的颜色谁也匹配不上。
 * 改成四个角各取一个，谁的票数多算谁；四角全不同时用左上角。
 */

const CORNERS = [
  [0, 0],
  [1, 0],
  [0, 1],
  [1, 1],
];

function sameColor(a, b) {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
}

/** 四角投票选出背景色（RGBA 数组）。全透明角会赢在很多带 alpha 的图里，这正是想要的。 */
export function cornerColor(data, width, height) {
  const picks = CORNERS.map(([fx, fy]) => {
    const x = fx ? width - 1 : 0;
    const y = fy ? height - 1 : 0;
    const at = (y * width + x) * 4;
    return [data[at], data[at + 1], data[at + 2], data[at + 3]];
  });

  let best = picks[0];
  let bestVotes = 0;
  for (const pick of picks) {
    const votes = picks.filter((other) => sameColor(pick, other)).length;
    if (votes > bestVotes) {
      best = pick;
      bestVotes = votes;
    }
  }
  return best;
}

function isBackground(data, at, bg, tolerance) {
  return (
    Math.abs(data[at] - bg[0]) <= tolerance &&
    Math.abs(data[at + 1] - bg[1]) <= tolerance &&
    Math.abs(data[at + 2] - bg[2]) <= tolerance &&
    Math.abs(data[at + 3] - bg[3]) <= tolerance
  );
}

/**
 * 找内容的边界框。整张都是背景色时返回整图（宁可不动，也别裁成 0×0）。
 * 返回的是像素坐标，整数。
 */
export function detectTrim(data, width, height, { tolerance = 12 } = {}) {
  const full = { x: 0, y: 0, w: width, h: height };
  if (!width || !height || data.length < width * height * 4) return full;

  const bg = cornerColor(data, width, height);
  const tol = Math.max(0, Math.min(255, Math.round(tolerance)));

  const rowBlank = (y) => {
    const base = y * width * 4;
    for (let x = 0; x < width; x++) if (!isBackground(data, base + x * 4, bg, tol)) return false;
    return true;
  };
  const colBlank = (x) => {
    for (let y = 0; y < height; y++) if (!isBackground(data, (y * width + x) * 4, bg, tol)) return false;
    return true;
  };

  let top = 0;
  while (top < height && rowBlank(top)) top++;
  if (top === height) return full;

  let bottom = height - 1;
  while (bottom > top && rowBlank(bottom)) bottom--;

  let left = 0;
  while (left < width && colBlank(left)) left++;

  let right = width - 1;
  while (right > left && colBlank(right)) right--;

  return { x: left, y: top, w: right - left + 1, h: bottom - top + 1 };
}

/** 在裁好的框外面再补一圈边距（0~0.5 的比例），坐标夹在原图范围内。 */
export function padRect(rect, width, height, pad = 0) {
  const p = Math.min(0.5, Math.max(0, pad || 0));
  const padX = Math.round(rect.w * p);
  const padY = Math.round(rect.h * p);
  const x = Math.max(0, rect.x - padX);
  const y = Math.max(0, rect.y - padY);
  const right = Math.min(width, rect.x + rect.w + padX);
  const bottom = Math.min(height, rect.y + rect.h + padY);
  return { x, y, w: Math.max(1, right - x), h: Math.max(1, bottom - y) };
}

/** 按采样比例把小图上的框换算回原图（先缩再检测，便宜且稳）。 */
export function scaleRect(rect, k) {
  if (k === 1) return { ...rect };
  return {
    x: Math.round(rect.x * k),
    y: Math.round(rect.y * k),
    w: Math.max(1, Math.round(rect.w * k)),
    h: Math.max(1, Math.round(rect.h * k)),
  };
}
