// 手持多帧对齐：估出两张图之间差了多少像素，再把第二张挪回来。
//
// 只做平移的理由：手持拍摄的错位绝大多数就是手抖，几十像素之内基本都是平移。旋转和透视
// 得先找特征点再 RANSAC 求单应，是另一个量级的活，收益却只在「同一张脸拍歪了两度」这种
// 场合才看得出来。
//
// 为什么需要它：多帧合成和景深合成都写着「不做对齐」，因为它们都知道错开几十像素平均
// 出来就是拖影，而拖影比噪声难看得多。这一环补上，那两个工具才真正能用在手持拍的图上。
//
// 怎么估：图像金字塔。最粗的一层搜一个大范围，每往下一层把上一层的估计翻倍、只在 ±2
// 内精修，到原分辨率再做一次抛物线亚像素拟合。分数用「重叠区里亮度差的平均值」——
// 亮度而不是 RGB，这样整体偏色不影响判断；平均值而不是平方和，这样一小块高光不会压过
// 全画面的对齐质量。

export const DEFAULT = { maxShift: 40 };

/** 搜索上限夹在 60：再大就没有重叠区可比，估出来的数纯属瞎猜。 */
export const MIN_SHIFT = 1;
export const MAX_SHIFT = 60;

/** 金字塔最多 4 层：长边 4000 的图第 4 层只剩 250，再往下就没结构了。 */
export const MAX_LEVELS = 4;

/** 短边缩到这个数以下就不再分层。 */
export const MIN_EDGE = 64;

/** 重叠区小于这个比例就没法比 —— 谁也不愿意拿两条边去猜整幅的位移。 */
export const MIN_OVERLAP = 0.25;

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
  const src = opts ?? {};
  return {
    maxShift: Math.round(clamp(num(src.maxShift, DEFAULT.maxShift), MIN_SHIFT, MAX_SHIFT)),
  };
}

/** 亮度场：对齐只看结构，不看颜色。透明像素记 0，免得被当成「内容是黑的」。 */
function lumaOf(data, w, h) {
  const out = new Float32Array(w * h);
  for (let i = 0, p = 0; i < out.length; i += 1, p += 4) {
    out[i] = data[p + 3] === 0 ? 0 : data[p] * KR + data[p + 1] * KG + data[p + 2] * KB;
  }
  return out;
}

/** 2×2 盒式降采样：平均而不是抽点，抽点会让细密纹理在粗层变成假的高频。 */
function half(src, w, h) {
  const nw = Math.max(1, w >> 1);
  const nh = Math.max(1, h >> 1);
  const out = new Float32Array(nw * nh);
  for (let y = 0; y < nh; y += 1) {
    const y0 = Math.min(h - 1, y * 2);
    const y1 = Math.min(h - 1, y0 + 1);
    for (let x = 0; x < nw; x += 1) {
      const x0 = Math.min(w - 1, x * 2);
      const x1 = Math.min(w - 1, x0 + 1);
      out[y * nw + x] = (src[y0 * w + x0] + src[y0 * w + x1] + src[y1 * w + x0] + src[y1 * w + x1]) * 0.25;
    }
  }
  return { data: out, w: nw, h: nh };
}

/**
 * 3×3 高斯（1-2-1 可分离）轻糊一遍，只在最细一层用。
 *
 * 为什么：像素级的亮度里噪声和纹理是同一量级的东西，逐像素比相似度时噪声会把代价地形
 * 搅乱 —— 实测 2400 宽、噪声幅度 ±40 的一对图，真值 25 只估出 22；幅度 ±120 时直接卡在
 * 差三像素的坑里。糊一遍之后单像素噪声被摊平，而三像素以上的结构（边缘、色块、渐变）
 * 一点没丢，代价地形重新变成单峰。
 *
 * 顺带的好处是亚像素：曲线在最优附近变得光滑，三点抛物线插值才敢给 0.1 像素的精度。
 */
function soften(src, w, h) {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      const l = src[row + (x > 0 ? x - 1 : 0)];
      const c = src[row + x];
      const r = src[row + (x < w - 1 ? x + 1 : w - 1)];
      tmp[row + x] = (l + c * 2 + r) * 0.25;
    }
  }
  for (let x = 0; x < w; x += 1) {
    for (let y = 0; y < h; y += 1) {
      const u = tmp[(y > 0 ? y - 1 : 0) * w + x];
      const c = tmp[y * w + x];
      const d = tmp[(y < h - 1 ? y + 1 : h - 1) * w + x];
      out[y * w + x] = (u + c * 2 + d) * 0.25;
    }
  }
  return out;
}

/**
 * 把 b 挪 (dx,dy) 之后和 a 有多像：重叠区里的**零均值归一化互相关**，返回 1 - ncc。
 *
 * 为什么不是「亮度差的绝对值」：真实照片一定带整体明暗起伏（天空渐变、暗角），两张错开
 * dy 之后那条斜坡就整体差了 dy×斜率，平均绝对差会把它算成「不像」—— 结果估计被拽向 0，
 * 实测 1200 宽、斜坡 0.225/像素的图，真值 25 只估出 17。互相关先减去各自均值，常数差被
 * 完全消掉；再各自除以标准差，曝光差（整体增益）也一起消掉。
 *
 * 采样点取 `b[y - dy][x - dx]` —— 也就是「a 的这一点，来自 b 的哪一点」。注意这里传的
 * dx,dy 是**搜索变量**（挪量），跟 `estimateShift` 返回的「偏移量」差一个负号，符号统一
 * 在 `estimateShift` 的出口翻一次，别在两处各翻一半。
 *
 * 重叠太小时返回 Infinity，让搜索自动放弃这一档 —— 只重叠一条边时怎么挪都「挺像」。
 */
function costOf(a, b, w, h, dx, dy, step) {
  const x0 = Math.max(0, dx);
  const x1 = Math.min(w, w + dx);
  const y0 = Math.max(0, dy);
  const y1 = Math.min(h, h + dy);
  if (x1 - x0 < w * MIN_OVERLAP || y1 - y0 < h * MIN_OVERLAP) return Infinity;
  let sa = 0;
  let sb = 0;
  let saa = 0;
  let sbb = 0;
  let sab = 0;
  let n = 0;
  for (let y = y0; y < y1; y += step) {
    const row = y * w;
    const back = row - dy * w;
    for (let x = x0; x < x1; x += step) {
      const va = a[row + x];
      const vb = b[back + x - dx];
      sa += va;
      sb += vb;
      saa += va * va;
      sbb += vb * vb;
      sab += va * vb;
      n += 1;
    }
  }
  if (!n) return Infinity;
  const cov = sab - (sa * sb) / n;
  const va = saa - (sa * sa) / n;
  const vb = sbb - (sb * sb) / n;
  const ma = sa / n;
  const mb = sb / n;
  // 两边都是纯色：没有任何结构可比。亮度一样就是同一块，差得多就没对上 —— 这里必须比
  // 均值，不然一张 30 灰和一张 210 灰会被判成「完全一致」，面板上会显示 100% 匹配
  // va/vb 是离差平方和。随样本量缩放阈值，避免大面积同色区的浮点误差被当成纹理。
  const flat = n * 1e-6;
  if (va < flat && vb < flat) return Math.abs(mb - ma) <= 4 ? 0 : 1;
  // 只有一边是纯色：没有可比的纹理，当作最不像
  if (va < flat || vb < flat) return 1;
  const ncc = cov / Math.sqrt(va * vb);
  return 1 - clamp(ncc, -1, 1);
}

/** 三点抛物线顶点：把整数像素的估计细化到 0.1 像素，平均值才不会一边偏。 */
function vertex(cMinus, cMid, cPlus) {
  if (!Number.isFinite(cMinus) || !Number.isFinite(cPlus) || cMid > Math.min(cMinus, cPlus)) return 0;
  const den = cMinus - 2 * cMid + cPlus;
  if (!(Math.abs(den) > 1e-6)) return 0;
  return clamp((0.5 * (cMinus - cPlus)) / den, -0.5, 0.5);
}

/**
 * 估计 frame 相对 base 的平移。
 *
 * 返回 `{ dx, dy, score, ok, overlap }`：dx/dy 是「frame 的内容比 base 往右下多偏了多少」，
 * 带小数（亚像素），可以直接喂给 `shiftFrame` 把图挪回来；score 是重叠区的互相关系数
 * （1 = 完全一样，0.9 以上算很稳，0.5 以下基本是没对上）；ok 为 false 表示压根没比成
 * （尺寸不合法、重叠太少）。
 */
export function estimateShift(base, frame, width, height, opts) {
  const o = normalize(opts);
  const w = Math.max(1, Math.floor(num(width, 0)));
  const h = Math.max(1, Math.floor(num(height, 0)));
  const size = w * h * 4;
  if (!base || !frame || base.length < size || frame.length < size) {
    return { dx: 0, dy: 0, score: 0, ok: false, overlap: 0 };
  }

  // 金字塔：最粗一层用来搜「差了几十像素」，往下每层只管把估计坐实
  const pa = [{ data: lumaOf(base, w, h), w, h }];
  const pb = [{ data: lumaOf(frame, w, h), w, h }];
  while (pa.length < MAX_LEVELS) {
    const la = pa[pa.length - 1];
    if (Math.min(la.w, la.h) <= MIN_EDGE) break;
    pa.push(half(la.data, la.w, la.h));
    const lb = pb[pb.length - 1];
    pb.push(half(lb.data, lb.w, lb.h));
  }

  // 最细一层换成轻糊版：像素级噪声不该参与「像不像」的判断
  pa[0] = { data: soften(pa[0].data, w, h), w, h };
  pb[0] = { data: soften(pb[0].data, w, h), w, h };

  const top = pa.length - 1;
  let best = { dx: 0, dy: 0, cost: costOf(pa[top].data, pb[top].data, pa[top].w, pa[top].h, 0, 0, 1) };

  for (let l = top; l >= 0; l -= 1) {
    // 从粗层往下走，位移要翻倍才对得上新的分辨率
    if (l < top) best = { dx: best.dx * 2, dy: best.dy * 2, cost: Infinity };
    const s = 1 << l;
    // 中间层给 ±4 而不是 ±2：粗层估出来的整数位移翻倍之后可能偏一格，而细一层的像素
    // 又只有前一层的一半大，误差会被放大 —— ±2 很容易卡在邻域边界上，层数越多偏得越远
    //（实测 4 层的 2400 宽图会偏 2 像素）。
    const radius = l === top ? Math.max(1, Math.ceil(o.maxShift / s)) : 4;
    const A = pa[l];
    const B = pb[l];
    const step = l === 0 ? Math.max(1, Math.round(Math.min(w, h) / 400)) : 1;
    // 搜索索引必须为整数。奇数上限除以金字塔倍率可能得到小数，粗层向上取整。
    const limit = Math.ceil(o.maxShift / s);
    const cx = clamp(best.dx, -limit, limit);
    const cy = clamp(best.dy, -limit, limit);
    let here = { dx: cx, dy: cy, cost: costOf(A.data, B.data, A.w, A.h, cx, cy, step) };
    for (let dy = Math.max(-limit, cy - radius); dy <= Math.min(limit, cy + radius); dy += 1) {
      for (let dx = Math.max(-limit, cx - radius); dx <= Math.min(limit, cx + radius); dx += 1) {
        if (dx === cx && dy === cy) continue;
        const c = costOf(A.data, B.data, A.w, A.h, dx, dy, step);
        if (c < here.cost) here = { dx, dy, cost: c };
      }
    }
    best = here;
  }

  const A0 = pa[0];
  const B0 = pb[0];
  const step0 = Math.max(1, Math.round(Math.min(w, h) / 400));
  const cMid = costOf(A0.data, B0.data, w, h, best.dx, best.dy, step0);
  const cMinusX = costOf(A0.data, B0.data, w, h, best.dx - 1, best.dy, step0);
  const cPlusX = costOf(A0.data, B0.data, w, h, best.dx + 1, best.dy, step0);
  const cMinusY = costOf(A0.data, B0.data, w, h, best.dx, best.dy - 1, step0);
  const cPlusY = costOf(A0.data, B0.data, w, h, best.dx, best.dy + 1, step0);

  const ok = Number.isFinite(cMid);
  const dx = clamp(best.dx + (ok && cMid > 0 ? vertex(cMinusX, cMid, cPlusX) : 0), -o.maxShift, o.maxShift);
  const dy = clamp(best.dy + (ok && cMid > 0 ? vertex(cMinusY, cMid, cPlusY) : 0), -o.maxShift, o.maxShift);

  // 重叠区面积：挪完之后两边还剩多少能对上，面板拿它提示「这张错开太多了」
  const ow = Math.max(0, w - Math.abs(dx));
  const oh = Math.max(0, h - Math.abs(dy));

  // 出口统一翻一次符号：搜索变量是「挪量」，对外给「frame 相对 base 偏了多少」，这样
  // dx 直接就是「frame 的内容在 base 右边 dx 像素」，也就能原样喂给 shiftFrame
  return {
    // `|| 0` 把 -0 收成 0：Math.round(-0.001 * 100) 会得到 -0，深比较和面板上都会露出来
    dx: Math.round(-dx * 100) / 100 || 0,
    dy: Math.round(-dy * 100) / 100 || 0,
    score: ok ? Math.round((1 - cMid) * 1000) / 1000 : 0,
    ok,
    overlap: Math.round((ow * oh) / (w * h) * 1000) / 1000,
  };
}

/**
 * 把偏了 (dx,dy) 的画面挪回来：采样点在 `(x + dx, y + dy)`，双线性插值，越界取最近一列/行。
 *
 * 参数语义跟 `estimateShift` 的返回值一致（frame 的内容比 base 往右下多偏了多少），所以
 * `shiftFrame(frame, ..., est.dx, est.dy)` 就是「挪回原位」，不用自己加负号。
 *
 * 越界不补黑 —— 补黑会在边上留一道硬边，多帧平均时那道边会被当成「明显不同的内容」，
 * 反而把对齐分数拉低。取最近像素等于让边缘延伸出去，视觉上最不打扰。
 */
export function shiftFrame(data, width, height, dx, dy) {
  const w = Math.max(1, Math.floor(num(width, 0)));
  const h = Math.max(1, Math.floor(num(height, 0)));
  const size = w * h * 4;
  const out = new Uint8ClampedArray(size);
  if (!data || data.length < size) return out;
  const ox = num(dx, 0);
  const oy = num(dy, 0);
  if (Math.abs(ox) < 1e-4 && Math.abs(oy) < 1e-4) {
    out.set(data.subarray(0, size));
    return out;
  }
  for (let y = 0; y < h; y += 1) {
    const sy = clamp(y + oy, 0, h - 1);
    const y0 = Math.floor(sy);
    const y1 = Math.min(h - 1, y0 + 1);
    const fy = sy - y0;
    const rowA = y0 * w;
    const rowB = y1 * w;
    const rowOut = y * w;
    for (let x = 0; x < w; x += 1) {
      const sx = clamp(x + ox, 0, w - 1);
      const x0 = Math.floor(sx);
      const x1 = Math.min(w - 1, x0 + 1);
      const fx = sx - x0;
      const pA = (rowA + x0) * 4;
      const pB = (rowA + x1) * 4;
      const pC = (rowB + x0) * 4;
      const pD = (rowB + x1) * 4;
      const o = (rowOut + x) * 4;
      const wA = (1 - fx) * (1 - fy);
      const wB = fx * (1 - fy);
      const wC = (1 - fx) * fy;
      const wD = fx * fy;
      for (let c = 0; c < 4; c += 1) {
        out[o + c] = data[pA + c] * wA + data[pB + c] * wB + data[pC + c] * wC + data[pD + c] * wD;
      }
    }
  }
  return out;
}

/**
 * 一次把一组帧对齐到 base 上。
 *
 * 返回 `{ count, shifts, frames }`：`shifts[i]` 是估出来的位移，`frames[i].data` 是挪好的
 * 像素（尺寸与 base 一致，可以直接喂给 `mergeFrames`）。估不出来的帧 data 为 null。
 */
export function alignFrames(base, frames, opts) {
  const list = Array.isArray(frames) ? frames : [];
  const w = Math.max(1, Math.floor(num(base?.width, 0)));
  const h = Math.max(1, Math.floor(num(base?.height, 0)));
  const out = [];
  const shifts = [];
  for (const f of list) {
    const est = estimateShift(base?.data, f?.data, w, h, opts);
    shifts.push(est);
    out.push(est.ok ? { data: shiftFrame(f.data, w, h, est.dx, est.dy), width: w, height: h } : null);
  }
  return { count: out.filter(Boolean).length, shifts, frames: out };
}
