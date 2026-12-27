// 配色方案：从一个底色推出一套五个颜色的调子。
// 规则是 Itten《色彩的艺术》里那套经典关系（互补 / 邻近 / 三角 / 分裂互补 / 矩形 / 正方形 / 单色），
// 这类实现满天飞（Adobe Color、coolors、color-harmony），这里照搬的是"规则"本身，
// 计算放在 OKLCH 里做 —— 在 HSL 里转色相会让黄色和蓝色"看起来不一样亮"，OKLCH 不会。
//
// 每条规则都凑满 5 个颜色：规则本身只给 2–4 个色相，缺的位置用同一个色相的明度变化补，
// 这样无论选哪条规则，导出的配色板都是同样的五格。

import { hexToOklch, oklchToHex, parseHex, rotateHue } from "./oklch.js";

/**
 * 规则表。`hues` 是相对底色的色相偏移（0 表示底色自己），`mono` 表示只改明度。
 * 顺序按"从最常用到最不常用"排，面板上的按钮就是这个顺序。
 */
export const RULES = [
  { key: "complement", label: "互补", hues: [0, 180], note: "正对着的两个色相，对比最强" },
  { key: "analogous", label: "邻近", hues: [-30, 0, 30], note: "挨着的三个色相，最稳、最不容易脏" },
  { key: "triad", label: "三角", hues: [0, 120, 240], note: "均分三份，鲜艳又平衡" },
  { key: "split", label: "分裂互补", hues: [0, 150, 210], note: "互补色往两边让开一点，比正互补好伺候" },
  { key: "tetrad", label: "矩形", hues: [0, 60, 180, 240], note: "两对互补，色多但成组" },
  { key: "square", label: "正方形", hues: [0, 90, 180, 270], note: "四等分，硬朗、海报感强" },
  { key: "mono", label: "单色", hues: [0], mono: true, note: "同一个色相只改明度，最不容易翻车" },
];

export const RULE_KEYS = RULES.map((r) => r.key);

/** 色相格的叫法：第一格是主色，后面轮流辅色 / 强调 */
const HUE_ROLES = ["主色", "辅色", "强调", "辅色 2", "强调 2"];
/** 明度格按"比底色浅还是深"叫 */
const MONO_ROLES = ["最深", "深", "中", "浅", "最浅"];

/** 两端都够宽时，一浅一深各补两格；一端贴边就只往另一头走四步 */
const EDGE_ROOM = 0.12;

/**
 * 近灰的底色（C < 0.04）推出来的色相伙伴会全是"不同色相的同一个黑"，
 * 看上去像没算出来。转色相时给一个最低彩度，保证伙伴色确实带颜色。
 * 只对近灰生效 —— 本来就是低饱和配色的底色不该被强行拉艳。
 */
const GRAY_MIN_C = 0.05;

/**
 * 给规则不满五格时补的明暗格。
 * @param {{L:number, C:number, h:number}} base
 * @returns {Array<{L:number, C:number, role:string}>}
 */
function fillStops(base) {
  const up = 1 - base.L;
  const down = base.L;
  const clampL = (L) => Math.min(0.97, Math.max(0.03, L));
  const make = (L, k, role) => ({ L: clampL(L), C: base.C * k, role });

  if (up < EDGE_ROOM || down < EDGE_ROOM) {
    const towardTop = down < EDGE_ROOM; // 底色极暗 → 只能往上走
    const span = towardTop ? up : down;
    const names = towardTop ? ["浅调", "浅调 2", "浅调 3", "浅调 4"] : ["深调", "深调 2", "深调 3", "深调 4"];
    return [0.28, 0.5, 0.7, 0.88].map((f, i) =>
      make(towardTop ? base.L + span * f : base.L * (1 - f), 0.86 - i * 0.07, names[i]));
  }

  return [
    make(base.L + up * 0.5, 0.72, "浅调"),
    make(base.L * 0.62, 0.92, "深调"),
    make(base.L + up * 0.82, 0.55, "浅调 2"),
    make(base.L * 0.36, 0.8, "深调 2"),
  ];
}

function ruleOf(key) {
  return RULES.find((r) => r.key === key) ?? RULES[0];
}

/**
 * @param {string} baseHex 底色
 * @param {string} ruleKey RULES 里的 key
 * @returns {Array<{hex:string, role:string, oklch:{L:number,C:number,h:number}, deltaH:number}>} 正好 5 个，第 0 个是底色
 */
export function harmony(baseHex, ruleKey = "complement") {
  const rule = ruleOf(ruleKey);
  const base = hexToOklch(baseHex);
  const out = [];

  if (rule.mono) {
    // 五个明度档次：0.92 → 0.28 之间取，彩度按明度缩一点，不然浅色会灰、深色会脏
    const levels = [0.30, 0.44, 0.58, 0.72, 0.88];
    levels.forEach((L, i) => {
      const C = base.C * (0.55 + 0.45 * Math.sin(Math.PI * Math.min(1, Math.max(0, (L - 0.2) / 0.7))));
      out.push({
        hex: oklchToHex({ L, C, h: base.h }),
        role: MONO_ROLES[i],
        oklch: { L, C, h: base.h },
        deltaH: 0,
      });
    });
    return out;
  }

  // 先把规则给的色相铺出来，**底色自己一定排第一**：
  // 邻近是 [-30, 0, 30]、分裂互补是 [0, 150, 210]，规则表怎么写由它，这里统一把 0 提到最前，
  // 剩下的保持原有顺序 —— 不然「第一格是底色」这条就不成立了。
  const ordered = [...rule.hues].sort((a, b) => (a === 0 ? -1 : b === 0 ? 1 : 0));
  const hueC = base.C < GRAY_MIN_C ? GRAY_MIN_C : base.C;
  // 底色那一格（deltaH 0）必须原样保留自己的彩度：给它抬到最低彩度的话，
  // 用户输入 #f7f3e8 会拿回 #fff3d0 —— 第一格就是我选的那个色，不能变。
  const stops = ordered.map((deg) => ({
    h: rotateHue(base.h, deg),
    deltaH: deg,
    L: base.L,
    C: deg === 0 ? base.C : hueC,
  }));

  // 不够五格：用底色的明暗变体补齐。
  // 明度不能固定加减 0.16 —— 底色本来就亮（#f7f3e8 的 L 是 0.96）时，加 0.16 会被夹顶，
  // 四个补格全落在一片白里，看着像"根本没配出来"。所以按"还剩多少空间"走：
  // 两头都还有余地就一浅一深各补两格；某一头已经贴边，就只往另一头走四步。
  const fills = fillStops(base);
  let f = 0;
  while (stops.length < 5) {
    const fill = fills[f % fills.length];
    stops.push({ h: base.h, deltaH: 0, L: fill.L, C: fill.C, role: fill.role });
    f += 1;
  }

  // 底色必须留在第一格，人得能对上"我选的这个色在哪"
  let hueIndex = 0;
  stops.forEach((s) => {
    const color = { L: s.L, C: s.C, h: s.h };
    const role = s.role ?? (HUE_ROLES[hueIndex++] ?? `色 ${hueIndex}`);
    out.push({
      hex: oklchToHex(color),
      role,
      oklch: color,
      deltaH: s.deltaH,
    });
  });
  return out;
}

/**
 * 把一套配色变成渐变映射的色标（`[[0-255, [r,g,b]], …]`，暗→亮）。
 * 渐变映射读的是亮度轴，所以顺序必须按 L 排，而不是按面板上"主色 / 辅色"的顺序 ——
 * 主色往往是最亮的那格，直接照抄会出现"暗部是浅色、亮部是深色"的负片效果。
 *
 * @param {Array<{hex:string, oklch:{L:number}}>} colors harmony() 的返回值
 * @param {"all"|"duo"} mode all = 五格全用；duo = 只取最暗和最亮两格（经典双色调）
 * @returns {Array<[number, number[]]>} 升序色标；输入不够两个颜色时返回空数组
 */
export function toGradientStops(colors, mode = "all") {
  if (!Array.isArray(colors) || colors.length < 2) return [];
  // 按"画出来之后真正有多亮"排：同一套里同色相偏移的几格在 OKLCH 里 L 完全相同（0.5733），
  // 但压回色域 + 取 8 bit 之后会各差千分之几 —— 照理论 L 排，色带上会出现"往回暗一点"的台阶。
  const lit = colors.map((c) => ({ c, L: hexToOklch(c.hex).L }));
  const sorted = lit.sort((a, b) => a.L - b.L || (a.c.hex < b.c.hex ? -1 : 1)).map((it) => it.c);
  const picked = mode === "duo" ? [sorted[0], sorted[sorted.length - 1]] : sorted;
  const last = picked.length - 1;
  return picked.map((c, i) => {
    const rgb = parseHex(c.hex) ?? [0, 0, 0];
    // 位置均分到 0–255：两头必须正好压在 0 和 255 上，否则暗部/亮部会留一段原色
    return [Math.round((i / last) * 255), rgb];
  });
}

/** 一套方案导成 CSS 变量文本：`--brand-1: #xxxxxx;` */
export function toCssVars(colors, prefix = "brand") {
  return colors.map((c, i) => `--${prefix}-${i + 1}: ${c.hex};`).join("\n");
}

/** 一套方案导成 JSON（带色相偏移，方便再算回去） */
export function toJson(colors, meta = {}) {
  return JSON.stringify({ ...meta, colors: colors.map((c) => ({ hex: c.hex, role: c.role, deltaH: c.deltaH })) }, null, 2);
}
