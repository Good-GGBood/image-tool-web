// 色彩空间转换：把一张图从「它自己的 RGB」搬到「目标 RGB」。
//
// 为什么要有这个工具：上一项（色彩配置体检）能告诉你「这张是 Display P3」，
// 但知道了没用 —— 得能把它转成 sRGB 才发得出去。没有色彩管理的软件（多数网页、多数聊天工具）
// 一律按 sRGB 解释像素，P3 的图在那种地方就是过饱和的。
//
// 做法是标准的矩阵 + 传输函数路线（matrix/TRC profile）：
//   源：8 位值 → 查表去掉传输函数 → 线性光 → 乘 3×3 矩阵 → XYZ(D50)
//   目标：XYZ(D50) → 乘逆矩阵 → 线性光 → 查表套上传输函数 → 8 位值
// 三个空间（sRGB / Display P3 / Adobe RGB）都是 matrix/TRC 型，不需要解析 A2B/B2A 查找表。
//
// 两个容易做错的地方：
//   1. ICC 里的基色矩阵是**已经适配到 D50** 的，不能直接拿色度坐标算出来的 D65 矩阵比。
//      这里用 Bradford 变换从 D65 适配到 D50，再用它反过来验算 sRGB 的标准表（用例锁住）。
//   2. 转换不是逐通道的：矩阵会把三个通道混在一起，所以不能只做一条曲线了事。
//
// 零 DOM。

/** 色度坐标（CIE 1931 xy）与白点 */
export const SPACES = {
  srgb: {
    key: "srgb",
    label: "sRGB",
    primaries: { r: [0.64, 0.33], g: [0.3, 0.6], b: [0.15, 0.06] },
    white: [0.3127, 0.329],
    trc: { type: "srgb" },
  },
  p3: {
    key: "p3",
    label: "Display P3",
    primaries: { r: [0.68, 0.32], g: [0.265, 0.69], b: [0.15, 0.06] },
    white: [0.3127, 0.329],
    trc: { type: "srgb" },
  },
  adobe: {
    key: "adobe",
    label: "Adobe RGB (1998)",
    primaries: { r: [0.64, 0.33], g: [0.21, 0.71], b: [0.15, 0.06] },
    white: [0.3127, 0.329],
    // Adobe RGB 是纯 gamma，563/256 这个奇怪的数不是凑的，是规范里写死的
    trc: { type: "gamma", gamma: 563 / 256 },
  },
};

/** D50 / D65 白点（XYZ） */
export const D50 = [0.9642, 1, 0.8249];
export const D65 = [0.95047, 1, 1.08883];

/** Bradford 色适应矩阵 */
const BRADFORD = [
  [0.8951, 0.2664, -0.1614],
  [-0.7502, 1.7135, 0.0367],
  [0.0389, -0.0685, 1.0296],
];

/** 3×3 乘 3 维向量 */
function mulVec(m, v) {
  return [
    m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
    m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
    m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
  ];
}

/** 3×3 乘 3×3 */
function mulMat(a, b) {
  const out = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < 3; i += 1) {
    for (let j = 0; j < 3; j += 1) {
      out[i][j] = a[i][0] * b[0][j] + a[i][1] * b[1][j] + a[i][2] * b[2][j];
    }
  }
  return out;
}

/** 3×3 求逆（行列式法） */
export function invert3(m) {
  const [[a, b, c], [d, e, f], [g, h, i]] = m;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (!det) throw new Error("矩阵不可逆");
  const k = 1 / det;
  return [
    [(e * i - f * h) * k, (c * h - b * i) * k, (b * f - c * e) * k],
    [(f * g - d * i) * k, (a * i - c * g) * k, (c * d - a * f) * k],
    [(d * h - e * g) * k, (b * g - a * h) * k, (a * e - b * d) * k],
  ];
}

/** xy 色度 → XYZ（Y=1） */
function xyToXyz([x, y]) {
  if (!y) return [0, 0, 0];
  return [x / y, 1, (1 - x - y) / y];
}

/**
 * 由色度坐标与白点算出 RGB→XYZ 矩阵（白点在 Y=1 处）。
 * 三列分别是红/绿/蓝基色乘上各自的缩放因子，缩放因子由"三基色加起来必须是白点"定出来。
 */
export function matrixFromPrimaries(primaries, white) {
  const w = xyToXyz(white);
  const r = xyToXyz(primaries.r);
  const g = xyToXyz(primaries.g);
  const b = xyToXyz(primaries.b);
  const base = [
    [r[0], g[0], b[0]],
    [r[1], g[1], b[1]],
    [r[2], g[2], b[2]],
  ];
  const s = mulVec(invert3(base), w);
  return [
    [base[0][0] * s[0], base[0][1] * s[1], base[0][2] * s[2]],
    [base[1][0] * s[0], base[1][1] * s[1], base[1][2] * s[2]],
    [base[2][0] * s[0], base[2][1] * s[1], base[2][2] * s[2]],
  ];
}

/** Bradford 色适应：把「在某白点下」的矩阵换到另一个白点下 */
export function adaptBradford(m, fromWhite, toWhite) {
  const src = mulVec(BRADFORD, fromWhite);
  const dst = mulVec(BRADFORD, toWhite);
  const scale = [
    [dst[0] / src[0], 0, 0],
    [0, dst[1] / src[1], 0],
    [0, 0, dst[2] / src[2]],
  ];
  return mulMat(mulMat(invert3(BRADFORD), mulMat(scale, BRADFORD)), m);
}

/** 空间的 RGB→XYZ(D50) 矩阵（跟 ICC 里 rXYZ/gXYZ/bXYZ 那三个 tag 同一个坐标系） */
export function matrixD50(space) {
  const d65 = matrixFromPrimaries(space.primaries, space.white);
  if (Math.abs(space.white[1] - 0.329) < 1e-9 && Math.abs(space.white[0] - 0.3127) < 1e-9) {
    return adaptBradford(d65, D65, D50);
  }
  // 白点不是 D65 的话，先按它自己的白点算，再适配到 D50
  const own = xyToXyz(space.white);
  return adaptBradford(d65, own, D50);
}

/** 空间的描述（矩阵 + 传输函数），可直接喂给 transform */
export function profileOf(key) {
  const space = SPACES[key];
  if (!space) throw new Error(`不认识的空间：${key}`);
  return { key, label: space.label, matrix: matrixD50(space), trc: space.trc };
}

/** sRGB 传输函数与它的逆 */
export function srgbDecode(v) {
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

export function srgbEncode(v) {
  return v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
}

/** 按传输函数描述造一条解码表（256 项，输入是 8 位值） */
function decodeTable(trc) {
  const out = new Float32Array(256);
  for (let i = 0; i < 256; i += 1) {
    const x = i / 255;
    if (trc.type === "srgb") out[i] = srgbDecode(x);
    else if (trc.type === "gamma") out[i] = x ** (trc.gamma || 2.2);
    else if (trc.type === "linear") out[i] = x;
    else if (trc.type === "table" && trc.values?.length) out[i] = sampleTable(trc.values, x);
    else out[i] = srgbDecode(x);
  }
  return out;
}

/** 在查找表上按比例取样（表是 0..1 等距的） */
function sampleTable(values, x) {
  const n = values.length;
  if (n === 1) return values[0];
  const at = x * (n - 1);
  const i = Math.min(n - 2, Math.floor(at));
  const f = at - i;
  return values[i] * (1 - f) + values[i + 1] * f;
}

/** 造编码函数：gamma / sRGB 直接算，查找表用二分反查 */
function encoderOf(trc) {
  if (trc.type === "linear") return (v) => v;
  if (trc.type === "gamma") {
    const g = trc.gamma || 2.2;
    return (v) => v ** (1 / g);
  }
  if (trc.type === "table" && trc.values?.length) {
    const vals = trc.values;
    return (v) => {
      // 表是单调的，二分找位置再线性插值
      let lo = 0;
      let hi = vals.length - 1;
      if (v <= vals[lo]) return 0;
      if (v >= vals[hi]) return 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (vals[mid] <= v) lo = mid;
        else hi = mid;
      }
      const span = vals[hi] - vals[lo] || 1;
      return (lo + (v - vals[lo]) / span) / (vals.length - 1);
    };
  }
  return srgbEncode;
}

/**
 * 造一份转换方案。
 * @param {{matrix:number[][], trc:object}} src
 * @param {{matrix:number[][], trc:object}} dst
 */
export function transform(src, dst) {
  const decode = [0, 1, 2].map(() => decodeTable(src.trc));
  const toXyz = src.matrix;
  const fromXyz = invert3(dst.matrix);
  const encode = encoderOf(dst.trc);
  // 编码是"线性光 → 8 位"，做成 1024 项表 + 线性插值，比每像素三次幂快得多
  const STEPS = 1024;
  const lut = new Uint8ClampedArray(STEPS + 1);
  for (let i = 0; i <= STEPS; i += 1) {
    lut[i] = Math.round(Math.min(1, Math.max(0, encode(i / STEPS))) * 255);
  }
  const encodeFast = (v) => {
    const x = v <= 0 ? 0 : v >= 1 ? 1 : v;
    const at = x * STEPS;
    const i = Math.min(STEPS - 1, Math.floor(at));
    const f = at - i;
    return lut[i] * (1 - f) + lut[i + 1] * f;
  };
  return { decode, toXyz, fromXyz, encodeFast, src: src.label, dst: dst.label };
}

/**
 * 就地转换像素。透明像素跳过（它们的颜色没有意义）。
 * @param {Uint8ClampedArray|Uint8Array} data RGBA
 */
export function applyTransform(data, t) {
  if (!data) return data;
  const [dr, dg, db] = t.decode;
  const m = t.toXyz;
  const n = t.fromXyz;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const lr = dr[data[i]];
    const lg = dg[data[i + 1]];
    const lb = db[data[i + 2]];
    const X = m[0][0] * lr + m[0][1] * lg + m[0][2] * lb;
    const Y = m[1][0] * lr + m[1][1] * lg + m[1][2] * lb;
    const Z = m[2][0] * lr + m[2][1] * lg + m[2][2] * lb;
    data[i] = t.encodeFast(n[0][0] * X + n[0][1] * Y + n[0][2] * Z);
    data[i + 1] = t.encodeFast(n[1][0] * X + n[1][1] * Y + n[1][2] * Z);
    data[i + 2] = t.encodeFast(n[2][0] * X + n[2][1] * Y + n[2][2] * Z);
  }
  return data;
}

/**
 * 色域检查：把源的三基色搬到目标空间里看坐标。
 * 任一分量 < 0 或 > 1 说明这个基色超出了目标能表示的范围。
 */
export function gamutCheck(src, dst) {
  const inv = invert3(dst.matrix);
  const out = [];
  for (const [key, label] of [["r", "红"], ["g", "绿"], ["b", "蓝"]]) {
    // 纯基色：线性光 (1,0,0) 之类
    const lin = [key === "r" ? 1 : 0, key === "g" ? 1 : 0, key === "b" ? 1 : 0];
    const xyz = mulVec(src.matrix, lin);
    const dstLin = mulVec(inv, xyz);
    const worst = Math.min(...dstLin);
    out.push({ key, label, values: dstLin, outside: worst < -0.001, overshoot: Math.max(0, -worst) });
  }
  return out;
}

/** 一句话说清色域关系 */
export function gamutVerdict(checks) {
  const outside = checks.filter((c) => c.outside);
  if (!outside.length) return "源的三基色都在目标色域内：转换不会裁掉颜色。";
  const names = outside.map((c) => c.label).join("、");
  return `${names}基色超出目标色域（最多 ${(Math.max(...outside.map((c) => c.overshoot)) * 100).toFixed(0)}%）：这些颜色会被压到边界上，转换是有损的。`;
}
