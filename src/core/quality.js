/**
 * 画质体检：不给分数，只报能验证的读数。
 *
 * 这是**只读诊断**，不改一个像素 —— 跟「直方图」「裁切警告」「隐私体检」同类。
 * 面板不上 `ws` 状态，因为它们不参与渲染管线。
 *
 * 业界有现成方案，都试过，都不合适：
 *
 *   NIQE（HelloQinglin/JSN-NIQE ★1 MIT，浏览器端有实现）
 *     需要 MVG_model.mat —— 36 维特征的多元高斯，训练集是 LIVE 库。
 *     塞一个 37KB 的二进制模型进来、再维护一套 .mat 解析，不划算；
 *     而且它输出一个「分数」，用户看完不知道该干什么。
 *
 *   BRISQUE（同上，要 SVM 模型）
 *     同病。而且它的分数是相对训练集标的，换一类图就失准。
 *
 *   所以这里只算**四个有物理含义、能自己验证**的量：
 *
 *   锐度（Laplacian 方差）
 *     二阶差分在边缘处响应大、在平坦处接近 0。方差小 = 整幅图都平 = 糊。
 *     绝对数值跟画面内容强相关（拍树叶和拍天空差一个数量级），
 *     所以只跟「同一张图的不同版本」比才有意义 —— 面板上会写清楚这点。
 *
 *   噪点（Immerkær 快速估计）
 *     用 [[1,-2,1],[-2,4,-2],[1,-2,1]] 这个核卷一遍，取绝对值的均值再乘系数。
 *     这个核的四个权重和是 0，所以**平滑区域的响应只来自噪点**，
 *     结构（边缘、纹理）基本被抵掉。系数 sqrt(pi/2)/(6(w-2)(h-2)) 是原文的推导。
 *
 *   块效应（JPEG 8×8 边界能量）
 *     压缩块边界上的梯度比块内部大 —— 高压缩比 JPEG 最典型的表现。
 *     算「跨 8 边界的平均差」除以「块内平均差」，比值 1 附近说明没块效应。
 *
 *   有效分辨率（边缘宽度）
 *     实测边缘从 10% 爬到 90% 要走几个像素。1–2 px 是锐的，
 *     超过 3 px 说明这张图是从更小的图放大来的，或者镜头/对焦有问题。
 *     用梯度最大值那一行的水平剖面去量，够用。
 *
 * 判据全部给区间不给分数：用户要的是「这张能不能用」，不是「7.3 分」。
 */

export const METRICS = [
  ["sharpness", "锐度"],
  ["noise", "噪点"],
  ["blockiness", "块效应"],
  ["edgeWidth", "边缘宽度"],
];

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * 亮度平面。单独算一遍比每处重复读 4 个通道省事，
 * 而且后面四个指标全在亮度域上做。
 */
export function lumaPlane(data, width, height, stride = 1) {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  // 大图先抽稀：这些指标都是统计量，抽样不影响结论，但能省掉几十倍时间
  const sw = Math.max(2, Math.floor(w / stride));
  const sh = Math.max(2, Math.floor(h / stride));
  const out = new Float32Array(sw * sh);
  for (let y = 0; y < sh; y++) {
    const sy = Math.min(h - 1, y * stride);
    for (let x = 0; x < sw; x++) {
      const sx = Math.min(w - 1, x * stride);
      const i = (sy * w + sx) * 4;
      // Rec.709 亮度，跟项目里其它模块一致
      out[y * sw + x] = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    }
  }
  return { plane: out, width: sw, height: sh };
}

/**
 * 锐度：Laplacian 响应的方差。
 *
 * 用 4 邻域核 [[0,1,0],[1,-4,1],[0,1,0]]。
 * 边缘处响应大、平坦处接近 0，所以「方差」反映的是「这幅图有多少锐利结构」。
 * 全糊的图响应处处接近 0，方差就掉下去。
 */
export function laplacianVariance(plane, width, height) {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  if (w < 3 || h < 3) return { variance: 0, mean: 0, samples: 0 };

  let sum = 0;
  let sumSq = 0;
  let n = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const v = -4 * plane[i] + plane[i - 1] + plane[i + 1] + plane[i - w] + plane[i + w];
      sum += v;
      sumSq += v * v;
      n += 1;
    }
  }
  const mean = sum / n;
  // E[X²] - E[X]²，可能因为浮点误差出现极小负数
  const variance = Math.max(0, sumSq / n - mean * mean);
  return { variance, mean, samples: n };
}

/**
 * 噪点：Immerkær 1996 的快速估计。
 *
 * 卷积核 [[1,-2,1],[-2,4,-2],[1,-2,1]] 的系数和为 0，
 * 所以在**平滑区域**上响应只来自噪声，结构分量被抵消掉。
 * 取绝对值平均后乘 sqrt(pi/2)/6 ≈ 0.2087 —— 这是原文对高斯白噪声的推导。
 *
 * 返回的是 0–255 尺度上的标准差估计。
 *
 * **局限**：核的系数和是 0，能抵掉线性渐变，但**抵不掉角点**。
 * 一张全是锐角的图（棋盘格、细密文字）会被估成 3–4，那不是噪点。
 * 所以这个数要跟锐度一起看：锐度也很高的时候，噪点读数偏高多半是纹理。
 * 自然照片里结构是稀疏的，这个前提基本成立。
 */
export function noiseEstimate(plane, width, height) {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  if (w < 3 || h < 3) return 0;

  let sum = 0;
  let n = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const v =
        plane[i - w - 1] -
        2 * plane[i - w] +
        plane[i - w + 1] -
        2 * plane[i - 1] +
        4 * plane[i] -
        2 * plane[i + 1] +
        plane[i + w - 1] -
        2 * plane[i + w] +
        plane[i + w + 1];
      sum += Math.abs(v);
      n += 1;
    }
  }
  // sqrt(pi/2) / (6 * (w-2) * (h-2)) 平均后还原成标准差
  return (sum / n) * 0.2087019901;
}

/**
 * 块效应：JPEG 8×8 网格的能量比。
 *
 * **按相位统计**，不是简单拿「x%8==0 的差」比「其余所有的差」。
 *
 * 第一版就是后者，结果一张周期 40 像素的竖条纹被判成「块效应明显」——
 * 因为 40 % 8 == 0，条纹的边恰好每 5 个块边界就落上去一次，
 * 那几列的梯度当然大。这不是压缩造成的，是画面内容本身。
 *
 * 现在这么算：
 *   1. 把每个像素按 x % 8 分成 8 个相位，各算平均相邻差；
 *   2. 相位 0（也就是 8 的倍数）跟其余 7 个相位的**中位数**比 —— 用中位数
 *      而不是均值，是因为画面里可能有一两个相位天生就陡（周期纹理），
 *      均值会被它们拉高，中位数不会；
 *   3. 同时报 `unique`：相位 0 是不是**严格最大**的。
 *
 * 真正的 JPEG 块效应会让相位 0 在所有相位里独占鳌头；
 * 周期纹理只会让某几个相位一起高，相位 0 不是唯一的。
 * 判档的时候两个条件都要看。
 */
export function blockiness(plane, width, height) {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const empty = { ratio: 1, hRatio: 1, vRatio: 1, unique: false, phases: [], vPhases: [], edgeDiff: 0, innerDiff: 0 };
  if (w < 32 || h < 32) return empty;

  /** 按相位求平均相邻差。axis='x' 沿横向，'y' 沿纵向。 */
  const phaseProfile = (axis) => {
    const sums = new Array(8).fill(0);
    const counts = new Array(8).fill(0);
    if (axis === "x") {
      for (let y = 0; y < h; y++) {
        for (let x = 1; x < w; x++) {
          const p = x % 8;
          sums[p] += Math.abs(plane[y * w + x] - plane[y * w + x - 1]);
          counts[p] += 1;
        }
      }
    } else {
      for (let y = 1; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const p = y % 8;
          sums[p] += Math.abs(plane[y * w + x] - plane[(y - 1) * w + x]);
          counts[p] += 1;
        }
      }
    }
    return sums.map((v, i) => (counts[i] ? v / counts[i] : 0));
  };

  const median = (arr) => {
    const s = [...arr].sort((a, b) => a - b);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  };

  const ratioOf = (phases) => {
    const others = phases.slice(1);
    const med = median(others);

    // 其余相位几乎没有梯度 → 这个方向没有可比的对象，比值为 1、也不认「唯一」。
    //
    // 这一条是被竖条纹逼出来的：周期 40 的条纹让相位 0 和相位 4 都有边，
    // 两者本该相等，但相位 0 从 x=8 才开始计（x=0 没有左邻），只有 31 列，
    // 相位 4 有 32 列 —— 于是相位 0 平均下来高 3.2%，越过 2% 门槛被认成「唯一」。
    // 那 3.2% 是采样数不对称，不是信号。
    if (!(med > 1e-6)) return { ratio: 1, unique: false };

    const ratio = phases[0] / med;
    // 相位 0 要「独占鳌头」：比其余每一个都大 2% 以上。
    // 平滑渐变那张实测相位 0 比其余大 1.6%，那是噪声涨落，不是块效应。
    const unique = phases[0] > 1e-6 && others.every((v) => phases[0] > v * 1.02);
    return { ratio, unique };
  };

  const hp = phaseProfile("x");
  const vp = phaseProfile("y");
  const hr = ratioOf(hp);
  const vr = ratioOf(vp);

  // 取横向纵向里更明显的那个方向
  const useH = hr.ratio >= vr.ratio;
  const phases = useH ? hp : vp;
  const ratio = useH ? hr.ratio : vr.ratio;
  const unique = useH ? hr.unique : vr.unique;

  return {
    ratio,
    hRatio: hr.ratio,
    vRatio: vr.ratio,
    unique,
    phases,
    vPhases: vp,
    edgeDiff: phases[0],
    innerDiff: median(phases.slice(1)),
  };
}

/**
 * 边缘宽度：找最陡的那几条边，量它从 10% 爬到 90% 走了几个像素。
 *
 * 这是判断「这张图是不是从小图放大来的」最直接的办法。
 * 放大过的图边缘是插值出来的，过渡一定比真实拍摄宽。
 *
 * 做法：扫每一行找水平梯度绝对值最大的位置，取那里的相邻亮度当 10%/90% 端点，
 * 在垂直方向（沿边缘走）累加求平均，减小单行噪声的影响。
 */
export function edgeWidth(plane, width, height, samples = 40) {
  const w = Math.max(3, Math.floor(width));
  const h = Math.max(3, Math.floor(height));

  // 每行的最大梯度位置
  const picks = [];
  for (let y = 1; y < h - 1; y++) {
    let best = 0;
    let bestX = -1;
    for (let x = 1; x < w - 1; x++) {
      const g = Math.abs(plane[y * w + x + 1] - plane[y * w + x - 1]);
      if (g > best) {
        best = g;
        bestX = x;
      }
    }
    if (bestX > 0 && best > 6) picks.push({ y, x: bestX, g: best });
  }
  if (!picks.length) return { width: 0, count: 0, note: "画面里找不到明显的边" };

  picks.sort((a, b) => b.g - a.g);
  const take = picks.slice(0, Math.min(samples, picks.length));

  let total = 0;
  let n = 0;
  for (const p of take) {
    // 沿这一列往两边各取 6 像素，看亮度从低平台爬到高平台要走多远
    const lo = Math.max(0, p.x - 6);
    const hi = Math.min(w - 1, p.x + 6);
    let vLo = Infinity;
    let vHi = -Infinity;
    for (let x = lo; x <= hi; x++) {
      const v = plane[p.y * w + x];
      if (v < vLo) vLo = v;
      if (v > vHi) vHi = v;
    }
    const span = vHi - vLo;
    if (span < 12) continue; // 对比太小的边量不准，跳过
    const t10 = vLo + span * 0.1;
    const t90 = vLo + span * 0.9;

    // 从左往右找第一次越过 t10 和 t90 的位置，线性插值到亚像素
    const cross = (thr) => {
      for (let x = lo; x < hi; x++) {
        const a = plane[p.y * w + x];
        const b = plane[p.y * w + x + 1];
        if ((a < thr && b >= thr) || (a >= thr && b < thr)) {
          const d = b - a;
          if (Math.abs(d) < 1e-6) return x;
          return x + (thr - a) / d;
        }
      }
      return -1;
    };
    // 上升边和下降边各量一次，取较窄的那个（真正的过渡宽度）
    const a10 = cross(t10);
    const a90 = cross(t90);
    if (a10 < 0 || a90 < 0) continue;
    const wpx = Math.abs(a90 - a10);
    if (wpx > 0 && wpx < 20) {
      total += wpx;
      n += 1;
    }
  }
  if (!n) return { width: 0, count: 0, note: "找到的边对比都太小" };
  return { width: total / n, count: n, note: "" };
}

/**
 * 全量体检。
 *
 * @param {Uint8ClampedArray} data
 * @param {number} width
 * @param {number} height
 * @param {{stride?: number, samples?: number}} [opts]
 */
export function inspect(data, width, height, opts = {}) {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const pixels = w * h;

  // 大图抽稀：超过 1200 就跳到整数倍，这些指标都对抽样不敏感
  const longest = Math.max(w, h);
  const stride = Math.max(1, Math.floor(opts.stride ?? Math.max(1, Math.round(longest / 900))));

  if (!data || data.length < pixels * 4) {
    return {
      ok: false,
      width: w,
      height: h,
      pixels,
      megapixels: pixels / 1e6,
      stride,
      sharpness: 0,
      noise: 0,
      blockiness: { ratio: 1, hRatio: 1, vRatio: 1, unique: false, phases: [], vPhases: [], edgeDiff: 0, innerDiff: 0 },
      edgeWidth: { width: 0, count: 0, note: "没有像素数据" },
      notes: ["没读到像素"],
    };
  }

  const { plane, width: pw, height: ph } = lumaPlane(data, w, h, stride);
  const lap = laplacianVariance(plane, pw, ph);
  const noise = noiseEstimate(plane, pw, ph);
  const block = blockiness(plane, pw, ph);
  const edge = edgeWidth(plane, pw, ph, opts.samples ?? 40);

  return {
    ok: true,
    width: w,
    height: h,
    pixels,
    megapixels: pixels / 1e6,
    stride,
    sharpness: lap.variance,
    laplacianMean: lap.mean,
    samples: lap.samples,
    noise,
    blockiness: block,
    edgeWidth: edge,
    notes: [],
  };
}

/** 锐度给个粗略档位。绝对值只对同一画面有效，所以措辞要留余地。 */
export function sharpnessBand(v) {
  if (!Number.isFinite(v)) return "读不到";
  if (v < 40) return "很糊";
  if (v < 150) return "偏软";
  if (v < 600) return "正常";
  if (v < 2500) return "锐利";
  return "非常锐（也可能是噪点撑起来的）";
}

export function noiseBand(v) {
  if (!Number.isFinite(v)) return "读不到";
  if (v < 1.2) return "很干净";
  if (v < 3) return "正常";
  if (v < 6) return "看得出来";
  if (v < 12) return "明显";
  return "很脏";
}

/**
 * 块效应档位。第二个参数是「相位 0 是否严格最大」——
 * 只有它独占鳌头时，高比值才真的是压缩痕迹；否则更可能是周期纹理。
 */
export function blockBand(r, unique = true) {
  if (!Number.isFinite(r)) return "读不到";
  if (r < 1.03) return "没有";
  if (!unique) return "读不准（画面本身有周期性纹理）";
  if (r < 1.08) return "轻微";
  if (r < 1.18) return "看得出来";
  return "明显";
}

export function edgeBand(w) {
  if (!Number.isFinite(w) || w === 0) return "量不到边";
  if (w < 1.5) return "锐（原生分辨率或更高）";
  if (w < 2.2) return "正常";
  if (w < 3) return "偏软";
  if (w < 4.5) return "像放大过的";
  return "明显放大过";
}

/** 综合判断。不吹「分数」，只说「这张图哪里有问题」。 */
export function verdict(r) {
  if (!r || !r.ok) return "读不到像素，先选一张图。";
  const problems = [];
  if (r.sharpness > 0 && r.sharpness < 40) problems.push("整体很平，几乎找不到锐利结构 —— 对焦可能偏了，或者用了很强的降噪");
  if (r.noise > 6) problems.push("噪点偏多，暗部会先崩");
  if (r.blockiness.ratio > 1.08 && r.blockiness.unique) problems.push("有 JPEG 块效应，放大看会看到 8×8 的格子");
  if (r.edgeWidth.width > 3) problems.push("边缘过渡很宽，像是从小图放大来的");
  if (r.megapixels < 0.5) problems.push(`只有 ${(r.megapixels * 100).toFixed(0)} 万像素，印大图会不够`);

  if (!problems.length) return "没查出明显问题：锐度、噪点、压缩痕迹都在正常范围。";
  if (problems.length === 1) return problems[0] + "。";
  return problems.join("；") + "。";
}

export function describe(r) {
  if (!r || !r.ok) return "还没体检";
  return `${r.width}×${r.height}（${r.megapixels.toFixed(2)} MP）· 锐度 ${Math.round(r.sharpness)} · 噪点 ${r.noise.toFixed(2)}`;
}
