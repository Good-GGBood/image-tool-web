/**
 * 「套用到全部」的纯计算部分：决定哪些参数能跨图复用、每张图的 state 怎么重建。
 *
 * 面板负责画界面、跑循环，这里只做判断 —— 因为这两件事都是**有规则可测**的：
 *
 * 1. 有些参数存的是「这一张图上的像素坐标或手绘路径」（打码框、标注、仿制图章、
 *    液化、局部蒙版、网格变形、局部放大、径向滤镜、形状裁切、排版文字）。
 *    换一张尺寸或构图不同的图，它们会落到别的地方 —— 与其套错，不如不套。
 *
 * 2. 几何变换（旋转/翻转/缩放）可以跨图复用，但 crop 不行：
 *    crop 是「在这张图的哪个矩形里」，换图必须重建成本图的全幅，
 *    否则一张 4000×3000 的图按 800×600 的 crop 会被切掉一大块。
 *
 * 零 DOM。
 */

/** 存的是像素坐标或手绘路径，换图就错位。键名与工作区状态一致。 */
export const POSITION_BOUND = [
  "regions",
  "annotate",
  "clone",
  "inpaint",
  "liquify",
  "mask",
  "meshwarp",
  "loupe",
  "radialfilter",
  "shape",
  "typeset",
];

/** 使用独立画布的工具不经过批量导出管线。 */
export const CUSTOM_ONLY = ["prepress", "kaleido", "outline", "lens"];

/** 面板上那句「不套哪些」跟这张表一一对应，测试会核对。 */
export const POSITION_LABELS = [
  "打码框",
  "标注",
  "仿制图章",
  "修补",
  "液化",
  "局部蒙版",
  "网格变形",
  "局部放大",
  "径向滤镜",
  "形状裁切",
  "排版文字",
];

/**
 * 按某张图自己的尺寸重建几何状态。
 *
 * @param {{width:number,height:number}} doc 目标图
 * @param {object|null} cur 当前工作区的 state（可为空）
 * @returns {{crop:object, rotate:number, flipH:boolean, flipV:boolean, resize:object|null}}
 */
export function stateFor(doc, cur) {
  const w = Math.max(1, Math.round(Number(doc?.width) || 1));
  const h = Math.max(1, Math.round(Number(doc?.height) || 1));
  const s = cur ?? {};
  // 缩放只给了宽度时，高度必须留空：留着上一张的绝对高度，所有图会被拉成同一比例
  let resize = null;
  if (s.resize?.maxEdge > 0) {
    resize = { maxEdge: s.resize.maxEdge };
  } else if (s.resize && Number(s.resize.w) > 0) {
    resize =
      Number(s.resize.h) > 0
        ? { w: Math.round(Number(s.resize.w)), h: Math.round(Number(s.resize.h)) }
        : { w: Math.round(Number(s.resize.w)) };
  }
  return {
    crop: { x: 0, y: 0, w, h },
    rotate: ((Math.round(Number(s.rotate) || 0) % 360) + 360) % 360,
    flipH: s.flipH === true,
    flipV: s.flipV === true,
    resize,
  };
}

/**
 * 给 exportImage 的强制覆盖表：位置类一律 null。
 * 其余的键原样不动（走工作区状态）。
 */
export function overridesForAll() {
  const over = {};
  for (const k of POSITION_BOUND) over[k] = null;
  return over;
}

/**
 * 深度比较「跟默认值一不一样」。
 *
 * 为什么不能只看 `amount > 0`：`channel` 的默认 amount 是 **1**（它的恒等值是 1 而不是 0），
 * `stainedglass` 的默认 amount 是 **100**。按 `amount > 0` 判断的话，
 * 一张什么都没调的图会被认成「调了两个效果」，用户点下去等于套了个空气。
 *
 * @returns {boolean}
 */
export function differsFromDefault(value, def) {
  if (value === def) return false;
  if (value == null || def == null) return value != null && def == null ? true : value !== def;
  if (typeof value !== typeof def) return true;
  if (typeof value !== "object") return value !== def;
  if (Array.isArray(value) || Array.isArray(def)) {
    if (!Array.isArray(value) || !Array.isArray(def)) return true;
    if (value.length !== def.length) return true;
    for (let i = 0; i < value.length; i++) if (differsFromDefault(value[i], def[i])) return true;
    return false;
  }
  const keys = new Set([...Object.keys(value), ...Object.keys(def)]);
  for (const k of keys) if (differsFromDefault(value[k], def[k])) return true;
  return false;
}

/**
 * 判断当前工作区里「到底调过什么」，给面板显示用。
 *
 * 之所以要判断，是因为「什么都没调」时套用到全部等于只转格式 ——
 * 那就该直接告诉用户去用「批量」面板，而不是让他等一遍才发现。
 *
 * 全部判断都走「跟真实默认值比」，不用 `amount > 0` 这类启发式：
 * `channel` 的默认 amount 是 1（恒等值是 1 不是 0），`adjust` 根本没有 amount 字段
 * （它是 brightness/contrast/saturation/warmth/vignette）。按字段名猜必然猜错。
 *
 * @param {object} ws
 * @param {Record<string, object>} defaults 每个效果键对应的默认参数（`ws` 上同名）
 * @returns {{labels:string[], effectCount:number, changed:string[]}}
 */
export function describeActive(ws, defaults, { forCopy = false } = {}) {
  const labels = [];
  const changed = [];
  const def = defaults ?? {};

  const st = ws?.state ?? {};
  if (st.rotate || st.flipH || st.flipV || st.resize) labels.push("旋转/翻转/缩放");
  if (ws?.watermark && String(ws.watermark.text ?? "").trim()) labels.push("水印");
  if (!forCopy && ws?.stamp?.src && ws.stamp.opacity > 0) labels.push("图片水印");
  if (!forCopy && ws?.double?.src && ws.double.opacity > 0.5) labels.push("双重曝光");

  // 这几项有专门的标签，先识别；循环里跳过，避免「调色」和「效果 1 项」同时出现
  const NAMED = [
    ["adjust", "调色"],
    ["wb", "白平衡"],
    ["hue", "色相"],
    ["sharpen", "锐化"],
    ["clahe", "局部对比"],
  ];
  const namedKeys = new Set(["watermark", "stamp", "double", "curves", ...NAMED.map(([k]) => k)]);
  for (const [k, label] of NAMED) {
    // ws 上没有这个键说明这一项根本没初始化（或不属于这个工作区），跳过而不是当成「调过了」
    if (!def[k] || ws?.[k] == null) continue;
    if (differsFromDefault(ws[k], def[k])) labels.push(label);
  }
  // 反相等预设也只有两个端点，必须比较端点位置。
  const points = ws?.curves?.points;
  if (Array.isArray(points) && (def.curves?.points
    ? differsFromDefault(points, def.curves.points)
    : points.length > 2 || points.some(p => p.x !== p.y))) labels.push("曲线");

  for (const [k, d] of Object.entries(def)) {
    if (POSITION_BOUND.includes(k)) continue; // 位置类显示在「不套」那一栏，不算进效果
    if (namedKeys.has(k) || (!forCopy && CUSTOM_ONLY.includes(k))) continue;
    const v = ws?.[k];
    if (v == null || d == null) continue;
    if (differsFromDefault(v, d)) changed.push(k);
  }
  if (changed.length) labels.push(`效果 ${changed.length} 项`);
  return { labels, effectCount: changed.length, changed };
}
