// 色觉模拟：把画面换成红绿色盲、蓝黄色盲、全色盲看到的样子。
//
// 这不是滤镜，是一副"别人的眼睛"。做设计的人用它检查一件事：这张图如果只靠颜色传达信息，
// 那部分信息对百分之八的男人来说是不是直接消失了 —— 红底白字变成一片土黄、红绿两条线
// 变成同一条线、折线图的四种颜色剩下两种。
//
// 算法走 LMS 视锥空间，不在 RGB 里拧色相：三种色盲各缺一种视锥（红盲缺 L、绿盲缺 M、
// 蓝盲缺 S），缺了以后大脑只能拿剩下两种去猜，猜的结果一定落在原来那两种视锥张成的平面上。
// 所以做法就是把缺掉的那一维替换成另两维的线性组合，再换回 RGB。
//
// 关键约束：替换行的系数**和必须是 1**。中性灰 R=G=B 在 LMS 里也满足 L=M=S，
// 只有和是 1 才能让灰映射回自己 —— 色盲看白纸还是白纸，任何"整体偏色"都是算错了。
//
// 零 DOM：只吃 {data,width,height}。

export const DEFAULT = {
  // normal 表示不动：这个对象会进工作区初始状态，写别的等于每张图都被模拟一遍
  mode: "normal",
  severity: 100, // 0–100。低于 100 是"色弱"，不是全盲 —— 多数人落在这段
};

export const MODES = [
  ["normal", "正常"],
  ["protan", "红盲"],
  ["deutan", "绿盲"],
  ["tritan", "蓝盲"],
  ["achroma", "全色盲"],
];

// 线性 sRGB → LMS（Hunt-Pointer-Estevez 变换，Viénot 1999 那套系数）。
// 三行的和都约等于 1，所以白色 (1,1,1) 映到 L=M=S=1。
const RGB_TO_LMS = [
  [0.31399022, 0.63951294, 0.04649755],
  [0.15537241, 0.75789446, 0.08670142],
  [0.01775239, 0.10944209, 0.87256922],
];

const LMS_TO_RGB = [
  [5.47221206, -4.6419601, 0.16963708],
  [-1.1252419, 2.29317094, -0.1678952],
  [0.02980165, -0.19318073, 1.16364789],
];

// 缺哪一种锥体，就用另两种的线性组合顶上。系数和都等于 1（见文件头）。
// 红盲：L' = 1.05118294 M − 0.05116099 S（L 与 M 的吸收曲线挨得最近，所以几乎全用 M）
// 绿盲：M' = 0.9513092 L + 0.04866992 S
// 蓝盲：S' = −0.86744736 L + 1.86727089 M（S 曲线孤立，只能大幅借用 M，于是蓝与绿混成一片）
const REPLACE = {
  protan: { row: 0, a: [0, 1.05118294, -0.05116099] },
  deutan: { row: 1, a: [0.9513092, 0, 0.04866992] },
  tritan: { row: 2, a: [-0.86744736, 1.86727089, 0] },
};

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function num(v, fallback) {
  // null / undefined / "" 都算"没给"：Number(null) 与 Number("") 都是 0
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function normalize(opts) {
  const o = opts ?? {};
  const mode = MODES.some(([key]) => key === o.mode) ? o.mode : DEFAULT.mode;
  return { mode, severity: clamp(Math.round(num(o.severity, DEFAULT.severity)), 0, 100) };
}

export function isIdentity(opts) {
  if (!opts) return true;
  const o = normalize(opts);
  return o.mode === "normal" || o.severity <= 0;
}

export function modeLabel(mode) {
  return MODES.find(([key]) => key === mode)?.[1] ?? "正常";
}

// sRGB 编解码查表：逐像素做 pow 太慢，先把 256 级编码值换成线性光，
// 反向再用 4096 级线性值换回编码值（色阶 0–255，4096 段足够无台阶）。
const TO_LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  TO_LINEAR[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}
const GAMMA_STEPS = 4096;
const TO_SRGB = new Uint8Array(GAMMA_STEPS + 1);
for (let i = 0; i <= GAMMA_STEPS; i++) {
  const v = i / GAMMA_STEPS;
  const c = v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
  TO_SRGB[i] = Math.round(clamp(c, 0, 1) * 255);
}

/**
 * 把一组线性 RGB 系数叠成一个 3×3 矩阵：LMS 里换掉一行，再换回 RGB。
 * @returns {number[][]}
 */
function matrixFor(mode) {
  const r = REPLACE[mode];
  if (!r) return [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  // S' = A_LMS，其中第 r.row 行被替换成 r.a
  const sim = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  sim[r.row] = r.a;
  // M = LMS_TO_RGB · sim · RGB_TO_LMS
  const tmp = sim.map((row) => [0, 1, 2].map((j) => row[0] * RGB_TO_LMS[0][j] + row[1] * RGB_TO_LMS[1][j] + row[2] * RGB_TO_LMS[2][j]));
  return [0, 1, 2].map((i) => [0, 1, 2].map((j) => LMS_TO_RGB[i][0] * tmp[0][j] + LMS_TO_RGB[i][1] * tmp[1][j] + LMS_TO_RGB[i][2] * tmp[2][j]));
}

/**
 * 单个颜色的模拟结果，供面板画色卡用（和像素路径共用同一套矩阵，不会两边不一致）。
 * @returns {[number,number,number]} 0–255
 */
export function sampleColor(mode, severity, r, g, b) {
  const m = normalize({ mode, severity });
  if (m.mode === "normal" || m.severity <= 0) return [r, g, b];
  const k = m.severity / 100;
  const lr = TO_LINEAR[clamp(r, 0, 255) | 0];
  const lg = TO_LINEAR[clamp(g, 0, 255) | 0];
  const lb = TO_LINEAR[clamp(b, 0, 255) | 0];
  if (m.mode === "achroma") {
    // 全色盲只剩亮度：三通道同一个数，用的是线性光的亮度权重。
    // 强度同样按 k 混 —— 半强度的全色盲是"颜色很淡"，不是"全灰"。
    const y = lr * 0.2126 + lg * 0.7152 + lb * 0.0722;
    return [encode(mix(lr, y, k)), encode(mix(lg, y, k)), encode(mix(lb, y, k))];
  }
  const M = matrixFor(m.mode);
  return [
    encode(mix(lr, M[0][0] * lr + M[0][1] * lg + M[0][2] * lb, k)),
    encode(mix(lg, M[1][0] * lr + M[1][1] * lg + M[1][2] * lb, k)),
    encode(mix(lb, M[2][0] * lr + M[2][1] * lg + M[2][2] * lb, k)),
  ];
}

// 线性值按 k 在"原样"与"模拟"之间插值：色弱不是全盲，还剩一部分分辨力
function mix(a, b, k) {
  return a + (b - a) * k;
}

function encode(linear) {
  return TO_SRGB[Math.round(clamp(linear, 0, 1) * GAMMA_STEPS)];
}

/**
 * 整幅模拟。
 * @returns {{touched:boolean, changed:number, total:number}} changed = 明显变了的像素数（任一通道差 > threshold）
 */
export function colorblind(data, width, height, opts) {
  const m = normalize(opts);
  if (m.mode === "normal" || m.severity <= 0 || width < 1 || height < 1) {
    return { touched: false, changed: 0, total: width * height };
  }
  const total = width * height;
  const k = m.severity / 100;
  const achroma = m.mode === "achroma";
  const M = achroma ? null : matrixFor(m.mode);
  // 红盲/绿盲下把红绿压成一条线，是"分不清"的根源；面板要报这个比例
  let changed = 0;
  const THRESHOLD = 24;

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    const r0 = TO_LINEAR[data[i]];
    const g0 = TO_LINEAR[data[i + 1]];
    const b0 = TO_LINEAR[data[i + 2]];
    let lr;
    let lg;
    let lb;
    if (achroma) {
      // 线性光的亮度权重压成一份灰，再按 k 混回原色
      const y = r0 * 0.2126 + g0 * 0.7152 + b0 * 0.0722;
      lr = mix(r0, y, k);
      lg = mix(g0, y, k);
      lb = mix(b0, y, k);
    } else {
      lr = mix(r0, M[0][0] * r0 + M[0][1] * g0 + M[0][2] * b0, k);
      lg = mix(g0, M[1][0] * r0 + M[1][1] * g0 + M[1][2] * b0, k);
      lb = mix(b0, M[2][0] * r0 + M[2][1] * g0 + M[2][2] * b0, k);
    }
    const nr = TO_SRGB[Math.round(clamp(lr, 0, 1) * GAMMA_STEPS)];
    const ng = TO_SRGB[Math.round(clamp(lg, 0, 1) * GAMMA_STEPS)];
    const nb = TO_SRGB[Math.round(clamp(lb, 0, 1) * GAMMA_STEPS)];
    const d = Math.max(Math.abs(nr - data[i]), Math.abs(ng - data[i + 1]), Math.abs(nb - data[i + 2]));
    if (d > THRESHOLD) changed++;
    data[i] = nr;
    data[i + 1] = ng;
    data[i + 2] = nb;
  }
  return { touched: true, changed, total };
}
