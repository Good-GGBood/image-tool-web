// 全景拼接：把几张有重叠的照片按拍摄顺序接成一张宽图。
//
// 跟「拼接」的区别：那个是排版（并排放，不认内容），这个要**认内容** ——
// 先估出相邻两张差了多少像素，再按估出来的位置叠上去，重叠区羽化过渡。
//
// 跟「对齐堆栈」的区别：那个只认平移、上限 60 像素，用来修手抖；全景的位移
// 动辄几百像素（一张图的三到七成），而且两张图之间夹着的是一次镜头转动。
// 所以这里先把每帧按针孔模型投到柱面上 —— 绕竖轴转拍的两帧，投影之后剩下的
// 差异**只有水平平移**，这正是「对齐」那套金字塔做不了的事（它的搜索上限是 60 px）。
//
// 上游查过：npm 上的 `jsfeat`（MIT）有完整的 FAST/ORB/BRIEF + RANSAC 单应，
// 那套东西能扛俯仰和滚转，代价是 4000 行以上，还要在浏览器里跑特征匹配。
// 静态站上真正需要它的场合（手持歪着拍、近景有视差）占少数，多数全景是
// 「站着转半圈」。所以这里走柱面 + 一维剖面相关：四百行，位移可以精确验证。
// 不做的部分写在面板的「限制」里，不含糊过去。
//
// 一个必须记住的前提：**剖面相关只对「转过镜头」有效，对「平移镜头」只是近似。**
// 相机横着挪一步（不是转），两帧之间除了位移还有透视变化，柱面展开之后不会变成
// 纯平移，估出来的位移会偏几个像素。这条写在文档里，也让面板报相关系数。

/** 默认参数：视角 60°、羽化 24 像素、开曝光对齐。 */
export const DEFAULT = { fov: 60, blend: 24, exposure: true };

/** 视角夹在 15–150°：再窄就跟长焦没区别，再宽柱面会把两边压得只剩一半宽。 */
export const MIN_FOV = 15;
export const MAX_FOV = 150;

/** 重叠小于这个比例就不认 —— 拿两条边去猜位移，猜出来的纯属瞎蒙。 */
export const MIN_OVERLAP = 0.15;

/**
 * 相关系数低于这个数就当「这两张对不上」，不硬拼。
 * 0.75 是量出来的：同一场景转过去的两帧在 0.98 以上，毫不相干的两段随机剖面
 * 在几百个位移里最高能凑到 0.5–0.6（挑最大值本身就会抬高），中间空得很宽。
 */
export const MIN_SCORE = 0.75;

/** 剖面「去掉直线之后还剩多少起伏」低于这个数，这个方向就估不出位移。 */
export const MIN_STRUCTURE = 0.02;

/**
 * 峰值要比背景高出这个数才算「找到了」。
 *
 * 只看相关系数的绝对值不够：两张毫不相干的图，在很短的窗口上也能凑出 0.98。
 * 所以还要看峰**独占** —— 峰减去整条相关曲线的中位数，跟 #201 的分桶判据、
 * #203 的目标桶判据是同一个思路。
 */
export const MIN_PNR = 0.25;

/** 羽化上限：比这更宽的重叠区用不满，只会把中间调磨平。 */
export const MAX_BLEND = 160;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function normalize(opts) {
  const src = opts ?? {};
  return {
    fov: clamp(num(src.fov, DEFAULT.fov), MIN_FOV, MAX_FOV),
    blend: clamp(Math.round(num(src.blend, DEFAULT.blend)), 0, MAX_BLEND),
    exposure: src.exposure === undefined ? DEFAULT.exposure : Boolean(src.exposure),
  };
}

export function describe(opts) {
  const o = normalize(opts);
  return `全景拼接 · 视角 ${Math.round(o.fov)}° · 羽化 ${o.blend} px${o.exposure ? " · 对齐曝光" : ""}`;
}

/** 针孔模型：水平视角 fov 对应焦距 f = (w/2) / tan(fov/2)。 */
export function focalOf(width, fovDeg) {
  const half = (clamp(fovDeg, MIN_FOV, MAX_FOV) * Math.PI) / 360;
  return width / 2 / Math.tan(half);
}

/**
 * 柱面展开之后这张图有多宽：弧长 = f × 水平张角。
 *
 * 注意它**永远比原图窄**（60° 时 91%，150° 时 58%）：针孔图两边的像素本来就被
 * 拉长了，柱面按角度重新分配列数，边上的列自然少下来。这不是 bug，面板上
 * 把「每帧尺寸」直接报出来。
 */
export function cylinderWidth(width, fovDeg) {
  return Math.round(focalOf(width, fovDeg) * ((clamp(fovDeg, MIN_FOV, MAX_FOV) * Math.PI) / 180));
}

/**
 * 针孔图 → 柱面图。输出宽度是弧长，高度不变，上下居中。
 *
 * 反解用的是闭式：
 *   x = cx + f·tan(X/f)
 *   y = cy + Y / cos(X/f)
 * 没有迭代、没有查表。
 */
export function projectFrame(data, width, height, fovDeg) {
  const f = focalOf(width, fovDeg);
  const outW = Math.max(1, cylinderWidth(width, fovDeg));
  const outH = height;
  const out = new Uint8ClampedArray(outW * outH * 4);
  const cx = width / 2;
  const cy = height / 2;
  const ocx = outW / 2;

  // 每一列只算一次 tan / 1/cos：整幅图共用同一组，省掉逐像素的三角函数。
  const xs = new Float32Array(outW);
  const invCos = new Float32Array(outW);
  const okCol = new Uint8Array(outW);
  for (let X = 0; X < outW; X++) {
    const lam = (X + 0.5 - ocx) / f;
    const c = Math.cos(lam);
    const sx = cx + f * Math.tan(lam);
    xs[X] = sx - 0.5; // 减半像素：转到「像素中心」坐标
    invCos[X] = 1 / c;
    okCol[X] = sx >= -1 && sx <= width ? 1 : 0;
  }

  for (let Y = 0; Y < outH; Y++) {
    const dy = Y + 0.5 - cy;
    let o = Y * outW * 4;
    for (let X = 0; X < outW; X++, o += 4) {
      if (!okCol[X]) continue;
      // 竖直方向钳边而不是丢弃：每列按 1/cos 放大，边缘的上下两行会越界，
      // 丢掉就是四个黑角。钳边让边缘重复一行，拼完再裁掉，不留黑。
      const sy = clamp(cy + dy * invCos[X] - 0.5, 0, height - 1);
      const fx = xs[X];
      const fy = sy;
      const x0 = fx < 0 ? 0 : fx > width - 1 ? width - 1 : Math.floor(fx);
      const y0 = fy < 0 ? 0 : fy > height - 1 ? height - 1 : Math.floor(fy);
      const x1 = x0 + 1 < width ? x0 + 1 : width - 1;
      const y1 = y0 + 1 < height ? y0 + 1 : height - 1;
      const tx = clamp(fx - x0, 0, 1);
      const ty = clamp(fy - y0, 0, 1);
      const i00 = (y0 * width + x0) * 4;
      const i10 = (y0 * width + x1) * 4;
      const i01 = (y1 * width + x0) * 4;
      const i11 = (y1 * width + x1) * 4;
      const w00 = (1 - tx) * (1 - ty);
      const w10 = tx * (1 - ty);
      const w01 = (1 - tx) * ty;
      const w11 = tx * ty;
      out[o] = data[i00] * w00 + data[i10] * w10 + data[i01] * w01 + data[i11] * w11;
      out[o + 1] = data[i00 + 1] * w00 + data[i10 + 1] * w10 + data[i01 + 1] * w01 + data[i11 + 1] * w11;
      out[o + 2] = data[i00 + 2] * w00 + data[i10 + 2] * w10 + data[i01 + 2] * w01 + data[i11 + 2] * w11;
      out[o + 3] = 255;
    }
  }
  return { data: out, width: outW, height: outH };
}

/** 亮度平面（Rec.601）。位移只在亮度上估：整体偏色不该影响对齐。 */
export function lumaPlane(data, width, height) {
  const plane = new Float32Array(width * height);
  for (let i = 0, o = 0; i < plane.length; i++, o += 4) {
    plane[i] = 0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2];
  }
  return plane;
}

/** 每列的平均亮度。全景的位移是水平的，一列一个数就够。 */
export function columnProfile(plane, width, height) {
  const out = new Float32Array(width);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) out[x] += plane[row + x];
  }
  for (let x = 0; x < width; x++) out[x] /= height;
  return out;
}

/** 每行的平均亮度。竖直方向的漂移用它估。 */
export function rowProfile(plane, width, height) {
  const out = new Float32Array(height);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let s = 0;
    for (let x = 0; x < width; x++) s += plane[row + x];
    out[y] = s / width;
  }
  return out;
}

/**
 * 剖面里「去掉直线之后还剩多少起伏」，归一化到 0–1。
 *
 * 单调渐变（天空、墙面）的二阶结构几乎是 0，而它**跟任何位移都完全相关** ——
 * 拿它估位移会一本正经地返回一个假数。所以先量一下有没有东西可比。
 */
export function structureScore(profile) {
  const n = profile.length;
  if (n < 4) return 0;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    sx += i;
    sy += profile[i];
    sxx += i * i;
    sxy += i * profile[i];
  }
  const den = n * sxx - sx * sx;
  const slope = den > 1e-9 ? (n * sxy - sx * sy) / den : 0;
  const intercept = (sy - slope * sx) / n;
  let resid = 0;
  let total = 0;
  for (let i = 0; i < n; i++) {
    const fit = intercept + slope * i;
    const d = profile[i] - fit;
    resid += d * d;
    total += (profile[i] - sy / n) ** 2;
  }
  if (total < 1e-6) return 0;
  return Math.sqrt(resid / total);
}

/**
 * 一维归一化互相关，找 b 相对 a 的整数位移。
 * 约定：**b[i] ≈ a[i + shift]**，即 shift > 0 表示 b 的内容是 a 的右半段、
 * 该摆在 a 右边 shift 像素处（相机往左转时就是这种情况）。这个符号直接
 * 决定落点，反了会把整条全景接成镜像。
 *
 * 用归一化相关而不是差：两张图的曝光、对比度都可能不一样，差会被整体亮度压过去。
 * 长度不足的窗口不参与：同样的内容在几列上当然完全一样，那是长度带来的假象。
 */
export function profileShift(a, b, minOverlap) {
  const n = a.length;
  const minLen = Math.max(8, Math.ceil(n * minOverlap));
  const span = n - minLen;
  let best = { shift: 0, score: -2, overlap: 0 };
  if (span < 1) return best;
  const scores = new Float32Array(2 * span + 1);
  for (let s = -span; s <= span; s++) {
    const lo = Math.max(0, -s);
    const hi = Math.min(n, n - s);
    const len = hi - lo;
    scores[s + span] = len < minLen ? -2 : correlate(a, b, lo, hi, s);
    if (scores[s + span] > best.score) best = { shift: s, score: scores[s + span], overlap: len / n };
  }
  // 峰独占：减去整条曲线的中位数。找到实景纹理时这数值接近 1，
  // 两张不相干的图是 0 上下。
  const sorted = Array.from(scores).sort((x, y) => x - y);
  const med = sorted[sorted.length >> 1];
  best.pnr = best.score - med;
  return best;
}

/** 指定位移处的相关系数：比 a[i + s] 与 b[i]，i 落在两段的重叠区里。 */
function correlate(a, b, lo, hi, s) {
  const len = hi - lo;
  let sa = 0;
  let sb = 0;
  for (let i = lo; i < hi; i++) {
    sa += a[i + s];
    sb += b[i];
  }
  const ma = sa / len;
  const mb = sb / len;
  let num0 = 0;
  let da = 0;
  let db = 0;
  for (let i = lo; i < hi; i++) {
    const u = a[i + s] - ma;
    const v = b[i] - mb;
    num0 += u * v;
    da += u * u;
    db += v * v;
  }
  const den = Math.sqrt(da * db);
  return den > 1e-6 ? num0 / den : 0;
}

/** 抛物线插值：把整数峰修到亚像素。三点在同一条抛物线上，顶点解析可求。 */
function subpixel(l, c, r) {
  const den = l - 2 * c + r;
  if (!(Math.abs(den) > 1e-9)) return 0;
  const d = (0.5 * (l - r)) / den;
  return Math.abs(d) > 1 ? 0 : d;
}

/**
 * 估两张柱面图之间的位移。
 * 先各自在列剖面 / 行剖面上做一维相关（几百像素的位移也能一次搜到），
 * 再用峰值两侧的抛物线修到亚像素。
 *
 * 返回的 `score` 是水平方向的相关系数，`pnr` 是「峰比背景高多少」；
 * `dyReliable` 说的是「竖直方向有没有结构可比」—— 横平竖直的平滑渐变
 * （天空、墙面）估不出竖直漂移，那时候 dy 一律按 0 处理，不假装知道。
 */
export function estimateShift(planeA, planeB, width, height) {
  const colsA = columnProfile(planeA, width, height);
  const colsB = columnProfile(planeB, width, height);
  const structure = Math.min(structureScore(colsA), structureScore(colsB));
  if (!(structure >= MIN_STRUCTURE)) {
    return { dx: 0, dy: 0, score: 0, pnr: 0, overlap: 0, structure, dyReliable: false };
  }
  const hz = profileShift(colsA, colsB, MIN_OVERLAP);
  if (!hz || !(hz.score > 0)) {
    return { dx: 0, dy: 0, score: hz ? hz.score : 0, pnr: hz ? hz.pnr : 0, overlap: hz ? hz.overlap : 0, structure, dyReliable: false };
  }
  let frac = 0;
  const s = hz.shift;
  const n = colsA.length;
  if (s > -n + 2 && s < n - 2) {
    const lo = Math.max(0, 2 - s);
    const hi = Math.min(n - 1, n - s - 1);
    frac = subpixel(correlate(colsA, colsB, lo, hi, s - 1), hz.score, correlate(colsA, colsB, lo, hi, s + 1));
  }

  const rowsA = rowProfile(planeA, width, height);
  const rowsB = rowProfile(planeB, width, height);
  const rowStructure = Math.min(structureScore(rowsA), structureScore(rowsB));
  const vt = rowStructure >= MIN_STRUCTURE ? profileShift(rowsA, rowsB, MIN_OVERLAP) : null;
  const vertical = Boolean(vt && vt.score > 0 && vt.pnr >= MIN_PNR);
  return {
    dx: s + frac,
    dy: vertical ? vt.shift : 0,
    score: hz.score,
    pnr: hz.pnr,
    overlap: hz.overlap,
    structure,
    rowStructure,
    dyReliable: vertical,
  };
}

/**
 * 累积位移 → 输出画布与每帧的落点。
 * shifts[i] 是第 i+1 帧相对第 i 帧的位移。
 */
export function plan(width, height, shifts) {
  const offsets = [{ x: 0, y: 0 }];
  for (let i = 0; i < shifts.length; i++) {
    const s = shifts[i];
    const prev = offsets[offsets.length - 1];
    offsets.push({ x: prev.x + Math.round(s.dx), y: prev.y + Math.round(s.dy) });
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const o of offsets) {
    minX = Math.min(minX, o.x);
    minY = Math.min(minY, o.y);
    maxX = Math.max(maxX, o.x + width);
    maxY = Math.max(maxY, o.y + height);
  }
  for (const o of offsets) {
    o.x -= minX;
    o.y -= minY;
  }
  return { width: maxX - minX, height: maxY - minY, offsets };
}

/**
 * 把一帧融进累积图。acc 是 RGBA，filled 标记「这里已经有内容了」。
 *
 * 羽化只做在**先碰上已有内容的那条边**上：side = "left" 时新帧从自己的左边缘
 * 由 0 渐变到 1（后一张拍的是右半段），"right" 时镜像。这样每一对相邻帧之间
 * 只混一次，多帧累积也不会越来越糊。
 */
export function blendInto(acc, accW, accH, filled, frame, fw, fh, ox, oy, blend, gain, side) {
  const g = gain === undefined ? 1 : gain;
  const ramp = Math.max(1, blend);
  const left = side !== "right";
  for (let y = 0; y < fh; y++) {
    const ty = oy + y;
    if (ty < 0 || ty >= accH) continue;
    for (let x = 0; x < fw; x++) {
      const tx = ox + x;
      if (tx < 0 || tx >= accW) continue;
      const si = (y * fw + x) * 4;
      const di = (ty * accW + tx) * 4;
      let t = 1;
      if (filled[ty * accW + tx]) t = clamp((left ? x : fw - 1 - x) / ramp, 0, 1);
      if (t >= 1) {
        acc[di] = frame[si] * g;
        acc[di + 1] = frame[si + 1] * g;
        acc[di + 2] = frame[si + 2] * g;
        acc[di + 3] = 255;
        filled[ty * accW + tx] = 1;
      } else if (t > 0) {
        acc[di] = acc[di] * (1 - t) + frame[si] * g * t;
        acc[di + 1] = acc[di + 1] * (1 - t) + frame[si + 1] * g * t;
        acc[di + 2] = acc[di + 2] * (1 - t) + frame[si + 2] * g * t;
        acc[di + 3] = 255;
        filled[ty * accW + tx] = 1;
      }
    }
  }
}

/**
 * 重叠区的亮度增益：让新帧的均值跟已有内容对齐。
 * 只比重叠区 —— 全景里两张图的曝光差多数是「同一片墙在两边亮度不同」，
 * 拿整幅的均值去比会被天空、地面这些只出现一次的区域带偏。
 */
export function overlapGain(acc, accW, accH, filled, frame, fw, fh, ox, oy) {
  let sumNew = 0;
  let sumOld = 0;
  let n = 0;
  for (let y = 0; y < fh; y++) {
    const ty = oy + y;
    if (ty < 0 || ty >= accH) continue;
    for (let x = 0; x < fw; x++) {
      const tx = ox + x;
      if (tx < 0 || tx >= accW) continue;
      if (!filled[ty * accW + tx]) continue;
      const si = (y * fw + x) * 4;
      const di = (ty * accW + tx) * 4;
      sumNew += 0.299 * frame[si] + 0.587 * frame[si + 1] + 0.114 * frame[si + 2];
      sumOld += 0.299 * acc[di] + 0.587 * acc[di + 1] + 0.114 * acc[di + 2];
      n++;
    }
  }
  if (n < 64 || sumNew < 1e-3) return 1;
  return clamp(sumOld / sumNew, 0.5, 2);
}

/**
 * 端到端：把若干帧（同尺寸）接成一张。
 * 返回 null 表示参数不够；返回 { failed } 表示「接不上」（相邻两张对不上）。
 *
 * 分两趟走，不把每帧的柱面图和亮度平面都留在内存里：
 * 第一趟只算位移（手上只留上一帧的平面），`plan` 排好落点，
 * 第二趟重新投影一帧、混一帧。四张 4000×3000 的图如果全部留在内存，
 * 光是柱面图和亮度平面就要几百 MB，浏览器会先崩给用户看。
 */
export function stitchFrames(frames, opts) {
  const o = normalize(opts);
  if (!frames || frames.length < 2) return null;
  const { width, height } = frames[0];
  if (!(width > 1) || !(height > 1)) return null;

  const first = projectFrame(frames[0].data, width, height, o.fov);
  const pw = first.width;
  const ph = first.height;

  const shifts = [];
  let prevPlane = lumaPlane(first.data, pw, ph);
  for (let i = 1; i < frames.length; i++) {
    const p = projectFrame(frames[i].data, width, height, o.fov);
    const plane = lumaPlane(p.data, pw, ph);
    const s = estimateShift(prevPlane, plane, pw, ph);
    if (!(s.score >= MIN_SCORE) || !(s.pnr >= MIN_PNR) || !(s.overlap >= MIN_OVERLAP)) {
      return { failed: true, index: i, score: s.score, pnr: s.pnr, overlap: s.overlap, structure: s.structure };
    }
    shifts.push(s);
    prevPlane = plane;
  }

  const p = plan(pw, ph, shifts);
  const acc = new Uint8ClampedArray(p.width * p.height * 4);
  const filled = new Uint8Array(p.width * p.height);
  for (let i = 0; i < frames.length; i++) {
    const off = p.offsets[i];
    const frame = i === 0 ? first : projectFrame(frames[i].data, width, height, o.fov);
    let gain = 1;
    if (o.exposure && i > 0) {
      gain = overlapGain(acc, p.width, p.height, filled, frame.data, pw, ph, off.x, off.y);
    }
    const side = i > 0 && shifts[i - 1].dx < 0 ? "right" : "left";
    blendInto(acc, p.width, p.height, filled, frame.data, pw, ph, off.x, off.y, o.blend, gain, side);
  }
  return {
    data: acc,
    width: p.width,
    height: p.height,
    offsets: p.offsets,
    shifts,
    frameWidth: pw,
    frameHeight: ph,
  };
}
