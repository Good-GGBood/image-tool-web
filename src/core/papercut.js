/**
 * 剪纸 —— 把画面剪成几层纸、一层压一层地叠起来。
 *
 * 先说来源：这个效果在 GitHub 上没找到能直接搬的实现。搜过 papercut / paper cutout /
 * layered paper 这几个词，命中的都是三维纸雕动画（leoxool/papercut-to-animation）和
 * 圆形网格的拼图生成器（proceduraljigsaw/Fractalpuzzlejs、OrganicPuzzleJs），
 * 没有一个是「按亮度分层 + 每层投影」的二维实现。所以模型是推出来的，判据在下面。
 *
 * 它跟「色调分离」只差一件事，而这件事是全部：分离出来的色块是**平的色**，剪出来的
 * 每一层是**一张纸** —— 纸有厚度、会挡住下面那层的光、自己的切口会反光。
 *
 * 五条判据：
 *
 *   1. 层是**嵌套**的：第 k 层盖住第 k+1 层，所以「亮的地方一定在暗的地方上面」。
 *      叠纸不能悬空 —— 一层纸的四边必须落在下面那层纸上，落在画面外就是穿帮。
 *
 *   2. 影子只落在**更低**的那层上。同层内部没有影子：一张纸不会投到自己身上。
 *      这一条是它跟「加个投影图层」的分界 —— 投影图层会给整幅描一圈，剪纸不会。
 *
 *   3. 影子**沿一个方向、有长度上限**。纸很薄，影子短而软，离切口越远越淡；
 *      不是一圈均匀的黑色描边。方向由光决定，长度由层厚决定。
 *
 *   4. 切口是**硬边**：纸不透明，边就是一刀切下去，没有渐变。切口侧面有一条厚度色 ——
 *      迎光那一侧亮一线，背光那一侧暗一线。没有这两条线，平色块看着像色阶断带。
 *
 *   5. **孤岛也投影**。一块亮纸贴在大块暗纸上（比如窗户贴在墙上），四周背光侧要有影子。
 *      这一条是「按连通块剪」和「按亮度阈值填色」的分界：阈值填色不会给孤岛投影。
 *
 * 每层是一整张纸，所以每层的颜色取**这一层的平均色**，不是逐像素保留原色 ——
 * 保留原色就成了色调分离，纸上不该有渐变。
 *
 * 排序：排在卷角之前、印刷打样之后。它剪的是印好的成品，前面所有效果（网点、颗粒、
 * 打样）都是这张纸上印的东西；剪完只剩几层平色的纸。卷角是把这张纸折起来，折痕要
 * 连剪开的缝一起折，所以卷角必须在它后面。
 */

export const MIN_LAYERS = 2;
export const MAX_LAYERS = 8;
export const MIN_DEPTH = 0;
export const MAX_DEPTH = 100;
export const MIN_LIGHT = 0;
export const MAX_LIGHT = 360;
export const MIN_SOFT = 0;
export const MAX_SOFT = 100;
export const MIN_FIBER = 0;
export const MAX_FIBER = 100;

/** 两种纸：彩纸按每层平均色，白卡只用明暗（像纸雕照片）。 */
export const KINDS = [
  ["color", "彩纸（每层一个色）"],
  ["white", "白卡（只靠影子）"],
];

export const PRESETS = [
  { key: "poster", label: "海报剪纸", amount: 80, kind: "color", layers: 4, depth: 55, light: 315, soft: 30, fiber: 25, seed: 11 },
  { key: "card", label: "卡纸层叠", amount: 75, kind: "color", layers: 6, depth: 45, light: 300, soft: 55, fiber: 50, seed: 7 },
  { key: "kirie", label: "切绘", amount: 90, kind: "white", layers: 3, depth: 70, light: 330, soft: 15, fiber: 10, seed: 23 },
  { key: "softlight", label: "柔光纸", amount: 65, kind: "color", layers: 7, depth: 35, light: 340, soft: 75, fiber: 65, seed: 41 },
];

export const DEFAULT = {
  amount: 0,
  kind: "color",
  layers: 5,
  depth: 45,
  light: 315,
  soft: 40,
  fiber: 35,
  seed: 11,
};

/** 影子最长多少（占短边的比例上限）：纸薄，影子不会拖出去很远。 */
const MAX_SHADOW = 0.045;
/** 切口那两条线占的亮度比例。 */
const RIM_LIT = 0.12;
const RIM_DARK = 0.1;
/** 影子最深压掉多少。 */
const SHADOW_MAX = 0.62;
/** 白卡的纸色：不是纯白，纸总有底色。 */
const WHITE_SHEET = [236, 232, 222];

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function int(v, fallback, lo, hi) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return clamp(Math.round(n), lo, hi);
}

export function normalize(input) {
  const o = input ?? {};
  return {
    amount: int(o.amount, DEFAULT.amount, 0, 100),
    kind: KINDS.some(([k]) => k === o.kind) ? o.kind : DEFAULT.kind,
    layers: int(o.layers, DEFAULT.layers, MIN_LAYERS, MAX_LAYERS),
    depth: int(o.depth, DEFAULT.depth, MIN_DEPTH, MAX_DEPTH),
    light: int(o.light, DEFAULT.light, MIN_LIGHT, MAX_LIGHT),
    soft: int(o.soft, DEFAULT.soft, MIN_SOFT, MAX_SOFT),
    fiber: int(o.fiber, DEFAULT.fiber, MIN_FIBER, MAX_FIBER),
    seed: ((int(o.seed, DEFAULT.seed, -100000, 100000) % 100000) + 100000) % 100000,
  };
}

export function presetOf(key) {
  const hit = PRESETS.find((p) => p.key === key);
  if (!hit) return {};
  const { key: _k, label: _l, ...rest } = hit;
  return { ...rest };
}

export function isIdentity(input) {
  const o = input ?? {};
  return Number(o.amount ?? 0) <= 0.5;
}

/** 影子有多长（像素）：按短边折算，跟层厚走。 */
export function shadowLength(depth, width, height) {
  const short = Math.max(1, Math.min(width, height));
  const d = int(depth, DEFAULT.depth, MIN_DEPTH, MAX_DEPTH) / MAX_DEPTH;
  return Math.max(2, Math.round(short * (0.006 + (MAX_SHADOW - 0.006) * d)));
}

function hash2(x, y, seed) {
  let h = Math.imul(x | 0, 668265263) ^ Math.imul(y | 0, 374761393) ^ Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

let LV = new Uint8Array(0);
let SUM = new Float64Array(0);

/**
 * 剪成几层纸。
 * @returns {{touched:number, sheets:number, shadowed:number, edges:number}}
 */
export function papercut(data, width, height, opts) {
  const o = normalize(opts);
  const out = { touched: 0, sheets: 0, shadowed: 0, edges: 0 };
  if (width <= 0 || height <= 0 || !data || data.length < width * height * 4) return out;
  if (isIdentity(o)) return out;

  const n = width * height;
  const layers = o.layers;
  if (LV.length !== n) LV = new Uint8Array(n);
  if (SUM.length !== layers * 4) SUM = new Float64Array(layers * 4);
  else SUM.fill(0);

  // 1. 亮度 → 层号。0 是最底下的那张（最暗），layers-1 是最上面那张。
  for (let i = 0; i < n; i += 1) {
    const j = i * 4;
    const l = 0.299 * data[j] + 0.587 * data[j + 1] + 0.114 * data[j + 2];
    const k = Math.floor((l / 255) * layers);
    const kk = k < 0 ? 0 : k >= layers ? layers - 1 : k;
    LV[i] = kk;
    SUM[kk * 4] += data[j];
    SUM[kk * 4 + 1] += data[j + 1];
    SUM[kk * 4 + 2] += data[j + 2];
    SUM[kk * 4 + 3] += 1;
  }

  // 2. 每层一张纸：颜色取这一层的平均色，空的层借最近的非空层
  const sheet = new Float64Array(layers * 3);
  const count = new Float64Array(layers);
  for (let k = 0; k < layers; k += 1) count[k] = SUM[k * 4 + 3];
  for (let k = 0; k < layers; k += 1) {
    if (count[k] > 0) {
      sheet[k * 3] = SUM[k * 4] / count[k];
      sheet[k * 3 + 1] = SUM[k * 4 + 1] / count[k];
      sheet[k * 3 + 2] = SUM[k * 4 + 2] / count[k];
    } else {
      let src = -1;
      for (let d = 1; d < layers && src < 0; d += 1) {
        if (k - d >= 0 && count[k - d] > 0) src = k - d;
        else if (k + d < layers && count[k + d] > 0) src = k + d;
      }
      const t = src < 0 ? 0 : src;
      sheet[k * 3] = sheet[t * 3];
      sheet[k * 3 + 1] = sheet[t * 3 + 1];
      sheet[k * 3 + 2] = sheet[t * 3 + 2];
    }
  }
  if (o.kind === "white") {
    // 白卡：每层只差一点点灰，明暗全靠影子撑
    for (let k = 0; k < layers; k += 1) {
      const t = layers > 1 ? k / (layers - 1) : 0;
      const g = 0.86 + t * 0.14;
      sheet[k * 3] = WHITE_SHEET[0] * g;
      sheet[k * 3 + 1] = WHITE_SHEET[1] * g;
      sheet[k * 3 + 2] = WHITE_SHEET[2] * g;
    }
  }
  let nonEmpty = 0;
  let top = -1;
  for (let k = 0; k < layers; k += 1) {
    if (count[k] > 0) {
      nonEmpty += 1;
      top = k;
    }
  }
  out.sheets = nonEmpty;

  // 3. 光向：0 = 光从正上方来，顺时针转。影子朝光的反方向走。
  const th = (o.light * Math.PI) / 180;
  const lx = Math.sin(th);
  const ly = -Math.cos(th);
  const D = shadowLength(o.depth, width, height);
  const softK = 1 + (o.soft / 100) * 2.5;
  const fiberK = o.fiber / 100;
  const amountK = o.amount / 100;

  // 影子采样按 1 像素步进；步长再大就会在平色块上留下条纹
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      const j = i * 4;
      if (data[j + 3] === 0) continue;
      const k = LV[i];
      const sc = k * 3;

      // 4. 朝着光走，撞到更高的层就是被它挡住。
      // 强度只跟「第一次撞上时走了多远」有关（越远越淡），所以撞上就能停 ——
      // 第一次撞上一定是最深的那一下，后面的只会更淡。
      let shade = 0;
      for (let t = 1; t <= D && k < top; t += 1) {
        // 朝着光看：光从左上来，影子就落在右下 —— 右下那个像素往左上找，
        // 找到挡住它的那张纸。方向写反的话影子会落在物体的迎光侧，看着像光源在背面。
        const sx = Math.round(x + lx * t);
        const sy = Math.round(y + ly * t);
        if (sx < 0 || sy < 0 || sx >= width || sy >= height) break;
        const q = sy * width + sx;
        if (LV[q] > k) {
          // 贴着切口那一下最深（t=1 时满值），越远越淡；soft 决定淡得多快
          const f = 1 - (t - 1) / (D + 1);
          shade = f > 0 ? Math.pow(f, softK) : 0;
          break;
        }
      }
      if (shade > 0) out.shadowed += 1;

      // 5. 切口：朝光那一侧亮一线，背光那一侧暗一线
      const ax = Math.round(x + lx * 1.5);
      const ay = Math.round(y + ly * 1.5);
      const bx = Math.round(x - lx * 1.5);
      const by = Math.round(y - ly * 1.5);
      const litEdge =
        ax >= 0 && ay >= 0 && ax < width && ay < height && LV[ay * width + ax] < k;
      const darkEdge =
        bx >= 0 && by >= 0 && bx < width && by < height && LV[by * width + bx] < k;
      if (litEdge || darkEdge) out.edges += 1;

      // 6. 纸纤维：极细的噪声，只压在纸面上
      let fib = 0;
      if (fiberK > 0) {
        const fx = x * 0.9;
        const fy = y * 1.7;
        const nz = hash2(Math.floor(fx), Math.floor(fy), o.seed + 5) * 0.6 + hash2(Math.floor(fx * 2.1), Math.floor(fy * 2.1), o.seed + 11) * 0.4;
        fib = (nz - 0.5) * 0.14 * fiberK;
      }

      const mul = (1 - SHADOW_MAX * shade) * (1 + (litEdge ? RIM_LIT : 0) - (darkEdge ? RIM_DARK : 0)) * (1 + fib);
      const r = sheet[sc] * mul;
      const g = sheet[sc + 1] * mul;
      const b = sheet[sc + 2] * mul;
      data[j] += (r - data[j]) * amountK;
      data[j + 1] += (g - data[j + 1]) * amountK;
      data[j + 2] += (b - data[j + 2]) * amountK;
      out.touched += 1;
    }
  }

  return out;
}
