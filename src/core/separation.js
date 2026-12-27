/**
 * 分色预览 —— 把一张图拆成印刷机上的几块版，一块一块看。
 *
 * 它跟 `cmyk` 打样不是一回事，这是这个功能存在的理由：
 *
 *   `cmyk`（印刷打样）问的是「**印出来什么样**」——RGB → CMYK → 受油墨总量限制 → 回 RGB，
 *   输出还是一张彩色图，只是变闷变脏。它回答「这批活能不能交」。
 *
 *   这里问的是「**每块版上有什么**」——青、品红、黄、黑各自的浓度图，还有专色版。
 *   它回答「第 3 块版那个位置为什么有脏点」「品红版是不是整体偏了」。
 *   印刷厂查版就是这么查的：把一块版单独拎出来看，而不是看合成结果。
 *
 * 跟 `channel`（通道混合）的区别：通道混合是把 R/G/B 三个输入**重新加权**成新的 R/G/B，
 * 输入输出都在 RGB 里；分色是先按油墨模型算出四块**独立的浓度版**，
 * 每块版的值是「这块版在这个位置要上多少墨」，跟屏幕上的颜色没有直接对应。
 *
 * 跟 `falsecolor`（伪彩色）/ `duotonecurve` 的区别：那两个是把亮度映射到一条色带；
 * 这里是四块版，每块各管一段颜色，且**可以单独关掉**（少一块版就是少一色印刷）。
 *
 * 零 DOM：只吃 ImageData 形状的对象。
 */

import { rgbToCmyk } from "./cmyk.js";

/** 四块标准版 + 常见专色。`angle` 是标准网角（度）。 */
export const PLATES = [
  { key: "c", label: "青 C", angle: 15, ink: [0, 174, 239] },
  { key: "m", label: "品红 M", angle: 75, ink: [236, 0, 140] },
  { key: "y", label: "黄 Y", angle: 0, ink: [255, 241, 0] },
  { key: "k", label: "黑 K", angle: 45, ink: [35, 31, 32] },
];

/** 专色：选一块版的位置换成这些墨之一。 */
export const SPOTS = [
  { key: "none", label: "无", rgb: [255, 255, 255] },
  { key: "pantone185", label: "正红 185", rgb: [228, 0, 43] },
  { key: "pantone300", label: "蓝 300", rgb: [0, 94, 184] },
  { key: "pantone348", label: "绿 348", rgb: [0, 132, 61] },
  { key: "gold", label: "金 871", rgb: [132, 119, 76] },
  { key: "silver", label: "银 877", rgb: [138, 141, 143] },
  { key: "fluorpink", label: "荧光粉 806", rgb: [255, 72, 176] },
];

export const VIEWS = [
  { key: "plate", label: "单版" },
  { key: "all", label: "四版并排" },
];

export const DEFAULT = {
  amount: 0, // 强度。0 = 不动；这个对象会进工作区初始状态，写非零等于每张图都被拆版
  plate: "k", // 看哪一块版
  gcr: 60, // 黑版替换量：越高黑墨替掉越多青品黄
  ink: 300, // 油墨总量上限，%
  density: 100, // 上墨浓度，%
  spot: "none", // 专色版
  dots: 0, // 网点：0 = 连续调（查版用），>0 = 加网点（看印出来什么密度）
  cell: 5, // 网点间距，像素
  view: "plate", // 单版 / 四版并排
  invert: false, // 反相显示（版上的「墨多」显示成黑还是白）
  paper: "#ffffff",
};

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function spotOf(key) {
  return SPOTS.find((s) => s.key === key) ?? SPOTS[0];
}

export function plateOf(key) {
  return PLATES.find((p) => p.key === key) ?? PLATES[3];
}

export function normalize(opts) {
  const o = opts ?? {};
  const plate = PLATES.some((p) => p.key === o.plate) ? o.plate : DEFAULT.plate;
  return {
    amount: clamp(num(o.amount, DEFAULT.amount), 0, 100),
    plate,
    gcr: clamp(num(o.gcr, DEFAULT.gcr), 0, 100),
    ink: clamp(num(o.ink, DEFAULT.ink), 100, 400),
    density: clamp(num(o.density, DEFAULT.density), 0, 200),
    spot: SPOTS.some((s) => s.key === o.spot) ? o.spot : DEFAULT.spot,
    dots: clamp(num(o.dots, DEFAULT.dots), 0, 100),
    cell: clamp(Math.round(num(o.cell, DEFAULT.cell)), 2, 40),
    view: VIEWS.some((v) => v.key === o.view) ? o.view : VIEWS[0].key,
    invert: o.invert === true,
    paper: /^#[0-9a-fA-F]{6}$/.test(String(o.paper ?? "")) ? String(o.paper) : DEFAULT.paper,
  };
}

export function isIdentity(opts) {
  return normalize(opts).amount <= 0.5;
}

/**
 * 把一张图分色成四块版 + 一块专色版。
 *
 * 返回的每块版是 **0–1 的浓度**（1 = 这块版满墨），不是颜色 ——
 * 因为「这块版要上多少墨」和「屏幕上那个像素是什么颜色」是两件事，
 * 混在一起就又会变成一张彩色图。
 *
 * @returns {{plates: Object<string, Float32Array>, width:number, height:number, coverage:Object, total:number}}
 */
export function separate(data, width, height, opts) {
  const o = normalize(opts);
  const out = { plates: {}, width, height, coverage: {}, total: 0 };
  if (width <= 0 || height <= 0 || !data || data.length < width * height * 4) return out;

  const pixels = width * height;
  const c = new Float32Array(pixels);
  const m = new Float32Array(pixels);
  const y = new Float32Array(pixels);
  const k = new Float32Array(pixels);
  const spot = spotOf(o.spot);
  const hasSpot = spot.key !== "none";
  const s = hasSpot ? new Float32Array(pixels) : null;

  // 油墨上限：超了就按比例一起减。跟 cmyk.js 的 limitInk 同一个意图，
  // 但这里不夹到 4 色上限上（分色看版时不希望被夹，夹了就看不出「这块版本来超了」）。
  const inkCap = o.ink / 100;
  const dens = o.density / 100;

  let cSum = 0;
  let mSum = 0;
  let ySum = 0;
  let kSum = 0;
  let sSum = 0;
  let live = 0;

  for (let i = 0; i < pixels; i += 1) {
    const j = i * 4;
    const a = data[j + 3];
    if (a === 0) continue;
    live += 1;
    const [cc, mm, yy, kk] = rgbToCmyk(data[j], data[j + 1], data[j + 2], o.gcr);

    let vc = cc;
    let vm = mm;
    let vy = yy;
    let vk = kk;
    const sum = vc + vm + vy + vk;
    if (sum > inkCap && sum > 0) {
      // 按比例压到上限。黑版尽量留住（它是结构），所以只压青品黄。
      const cmySum = vc + vm + vy;
      const room = Math.max(0, inkCap - vk);
      if (cmySum > room && cmySum > 0) {
        const f = room / cmySum;
        vc *= f;
        vm *= f;
        vy *= f;
      }
      // 黑自己就超了上限：只能减黑
      if (vk > inkCap) vk = inkCap;
    }

    vc = clamp01(vc * dens);
    vm = clamp01(vm * dens);
    vy = clamp01(vy * dens);
    vk = clamp01(vk * dens);

    c[i] = vc;
    m[i] = vm;
    y[i] = vy;
    k[i] = vk;
    cSum += vc;
    mSum += vm;
    ySum += vy;
    kSum += vk;

    if (s) {
      // 专色版：取「这个像素离专色有多近」当浓度。
      // 用 1 − 归一化距离，专色附近浓度高 —— 这块版就是给那一片上专色。
      const dr = data[j] - spot.rgb[0];
      const dg = data[j + 1] - spot.rgb[1];
      const db = data[j + 2] - spot.rgb[2];
      const dist = Math.sqrt(dr * dr + dg * dg + db * db) / 441.673; // √(3·255²)
      const v = clamp01((1 - dist) * dens);
      s[i] = v;
      sSum += v;
    }
  }

  out.plates.c = c;
  out.plates.m = m;
  out.plates.y = y;
  out.plates.k = k;
  if (s) out.plates.spot = s;
  if (live > 0) {
    out.coverage = {
      c: cSum / live,
      m: mSum / live,
      y: ySum / live,
      k: kSum / live,
      spot: s ? sSum / live : 0,
    };
  }
  // 总墨量（四色平均之和 × 100）= 这张图平均要上多少墨。
  // 必须走 out.coverage 的**默认值**：全透明的图 live === 0，coverage 是空对象，
  // `undefined + undefined` 是 NaN，NaN 会一路传到面板和测试里。
  const cov = out.coverage;
  out.total = ((cov.c ?? 0) + (cov.m ?? 0) + (cov.y ?? 0) + (cov.k ?? 0)) * 100;
  return out;
}

/**
 * 直接把画面换成「某一块版」的样子，就地改 `data`。
 *
 * pipeline 里跑的就是这一个 —— 分色本身是只读的（`separate()` 不改 data），
 * 所以写回这一步必须单独有一层，不然接进像素链会出现「参数变了但画面没动」。
 * `view === "all"` 时四版并排（并按画布宽度缩回去，保证输出尺寸不变）。
 *
 * @returns {{touched:number, total:number, coverage:object}}
 */
export function applySeparation(data, width, height, opts) {
  const o = normalize(opts);
  const out = { touched: 0, total: 0, coverage: {} };
  if (width <= 0 || height <= 0 || !data || data.length < width * height * 4) return out;
  if (o.amount <= 0.5) return out;

  const sep = separate(data, width, height, o);
  out.total = sep.total;
  out.coverage = sep.coverage;

  if (o.view === "all") {
    // 四版并排：先画到 cellW×4 宽，再按最近邻拉回原宽
    const all = paintAll(sep.plates, width, height, o);
    const cellW = Math.max(1, Math.floor(width / 4));
    const total = cellW * 4;
    for (let y = 0; y < height; y += 1) {
      const rowOut = y * width;
      const rowIn = y * total;
      for (let x = 0; x < width; x += 1) {
        const sx = Math.min(total - 1, Math.floor((x * total) / width));
        const si = (rowIn + sx) * 4;
        const di = (rowOut + x) * 4;
        data[di] = all[si];
        data[di + 1] = all[si + 1];
        data[di + 2] = all[si + 2];
        data[di + 3] = 255;
      }
    }
    out.touched = width * height;
    return out;
  }

  // 单版：直接画这一块版
  const one = paintPlate(sep.plates[o.plate], width, height, o);
  data.set(one);
  out.touched = width * height;
  return out;
}

/** 把某一块版的浓度画成可看的灰度/墨色。网点在 `dots > 0` 时加。 */
export function paintPlate(plate, width, height, opts, out) {
  const o = normalize(opts);
  const dst = out ?? new Uint8ClampedArray(width * height * 4);
  if (!plate || plate.length < width * height) return dst;

  const ink = plateOf(o.plate);
  const spot = spotOf(o.spot);
  const inkRgb = o.plate === "spot" && spot.key !== "none" ? spot.rgb : ink.ink;
  const [IR, IG, IB] = inkRgb;
  const paperRgb = hexToRgb(o.paper);
  const dark = o.invert;

  const dotsOn = o.dots > 0.5;
  const cell = o.cell;
  // 网点角度按标准网角算，避免四块版同角叠出龟纹
  const ang = (ink.angle * Math.PI) / 180;
  const ca = Math.cos(ang);
  const sa = Math.sin(ang);
  const dotK = o.dots / 100;

  for (let yy = 0; yy < height; yy += 1) {
    for (let xx = 0; xx < width; xx += 1) {
      const i = yy * width + xx;
      let v = plate[i];

      if (dotsOn) {
        // 调幅网点：把坐标转到网角方向，在格子里画一个面积跟浓度成正比的圆。
        // 用「到格心的距离 vs 半径」判断，半径 = 格宽的一半 × √浓度。
        const u = (xx * ca + yy * sa) / cell;
        const w = (-xx * sa + yy * ca) / cell;
        const fu = u - Math.floor(u) - 0.5;
        const fw = w - Math.floor(w) - 0.5;
        const dist = Math.sqrt(fu * fu + fw * fw);
        const radius = 0.5 * Math.sqrt(v);
        const cover = dist <= radius ? 1 : 0;
        // 网点开得越大，网点本身越主导；dots=100 时完全按网点走
        v = v * (1 - dotK) + cover * dotK;
      }

      const j = i * 4;
      // 正相：纸色 → 墨色，墨多就暗。
      // 反相：墨色 → 纸色，墨多就亮（暗背景上看负片查版更清楚）。
      //
      // 两个坑，都是这里踩的：
      //   · 原先写 `255 - (255 - paper) * t`，纸色是白（255）时系数正好是 0，
      //     输出恒等于 255 —— 整块版变成一张纯白，看着像「没生效」。
      //   · 改完又写成「把浓度取反 n 后仍从纸色到墨色」，方向正好反了：
      //     墨多的地方反相后还是墨色，等于没反。端点要跟着一起换。
      if (dark) {
        // 反相端点：墨色 → 纸色，浓度直接当插值系数。
        // 墨满（v=1）走到纸色，就是「墨多的地方亮」。
        const t = clamp01(v);
        dst[j] = IR + (paperRgb[0] - IR) * t;
        dst[j + 1] = IG + (paperRgb[1] - IG) * t;
        dst[j + 2] = IB + (paperRgb[2] - IB) * t;
      } else {
        const t = clamp01(v);
        dst[j] = paperRgb[0] + (IR - paperRgb[0]) * t;
        dst[j + 1] = paperRgb[1] + (IG - paperRgb[1]) * t;
        dst[j + 2] = paperRgb[2] + (IB - paperRgb[2]) * t;
      }
      dst[j + 3] = 255;
    }
  }
  return dst;
}

function hexToRgb(hex) {
  const v = parseInt(hex.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

/** 四版并排：每版缩到 width/4 宽，横着拼成一张。 */
export function paintAll(plates, width, height, opts, out) {
  const o = normalize(opts);
  const keys = ["c", "m", "y", "k"];
  const cellW = Math.max(1, Math.floor(width / 4));
  const dst = out ?? new Uint8ClampedArray(cellW * 4 * height * 4);
  const one = new Uint8ClampedArray(width * height * 4);

  for (let pi = 0; pi < 4; pi += 1) {
    const key = keys[pi];
    paintPlate(plates[key], width, height, { ...o, plate: key, invert: false }, one);
    // 最近邻缩到 cellW 宽，横着贴
    for (let yy = 0; yy < height; yy += 1) {
      for (let xx = 0; xx < cellW; xx += 1) {
        const sx = Math.min(width - 1, Math.floor((xx * width) / cellW));
        const si = (yy * width + sx) * 4;
        const di = (yy * cellW * 4 + pi * cellW + xx) * 4;
        dst[di] = one[si];
        dst[di + 1] = one[si + 1];
        dst[di + 2] = one[si + 2];
        dst[di + 3] = 255;
      }
    }
  }
  return dst;
}
