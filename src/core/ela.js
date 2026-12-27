// 误差水平分析（ELA，Error Level Analysis）：把图按已知质量重编码一次，再跟原图逐像素求差，
// 把差值放大后画出来。为什么能看出「改过」——同一张 JPEG 里，各处经历的压缩次数与质量越接近，
// 误差水平就越接近；拼贴进来的一块、重新保存过的选区、贴上去的文字，误差水平和周围不一样，
// 放大后就在画面上显成一块亮斑。
//
// 三条必须说清的事（面板里也会写）：
//   1. 它给的是**线索**，不是判决。整张图被社交平台重压过、或者被统一锐化过，
//      误差水平会整体变，热斑分布也跟着变。看到亮斑只能说「这块值得再看一眼」。
//   2. 对 PNG / 无损来源，重编码成 JPEG 后误差水平主要由内容本身决定（细节多的地方误差大），
//      所以它更适合「同一张图里横向比」而不是「两张图纵向比」。
//   3. 差值按通道取最大，不取平均：一块只动了蓝通道的选区，平均会被另外两个通道稀释掉。
//
// 这个文件只算像素，不碰 DOM —— 重编码与解码在面板里做，因为那要 Canvas 与 createImageBitmap。

export const MODES = [
  ["gray", "灰度"],
  ["heat", "热力"],
];

export const DEFAULT = { quality: 90, amplify: 15, mode: "gray" };

export const MIN_QUALITY = 40;
export const MAX_QUALITY = 98;
export const MIN_AMPLIFY = 1;
export const MAX_AMPLIFY = 60;

/** 热点格子数上限：再多就不是「看线索」而是「看噪声」了 */
export const MAX_HOTSPOTS = 8;
export const MIN_GRID = 2;
export const MAX_GRID = 24;

const clampInt = (v, lo, hi, fallback) => {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(hi, Math.max(lo, n));
};

export function normalize(opts = {}) {
  const o = { ...DEFAULT, ...opts };
  return {
    quality: clampInt(o.quality, MIN_QUALITY, MAX_QUALITY, DEFAULT.quality),
    amplify: clampInt(o.amplify, MIN_AMPLIFY, MAX_AMPLIFY, DEFAULT.amplify),
    mode: MODES.some(([k]) => k === o.mode) ? o.mode : DEFAULT.mode,
  };
}

/** 热力色阶：0 深蓝 → 0.35 青绿 → 0.65 黄 → 1 红。分四段线性插值，够看出层次又不用建表。 */
const HEAT = [
  [0, [10, 18, 62]],
  [0.35, [16, 170, 150]],
  [0.65, [240, 214, 60]],
  [1, [232, 52, 34]],
];

export function heatColor(v) {
  const t = Math.min(1, Math.max(0, v / 255));
  for (let i = 1; i < HEAT.length; i += 1) {
    const [t1, c1] = HEAT[i];
    const [t0, c0] = HEAT[i - 1];
    if (t <= t1) {
      const k = t1 === t0 ? 0 : (t - t0) / (t1 - t0);
      return [
        Math.round(c0[0] + (c1[0] - c0[0]) * k),
        Math.round(c0[1] + (c1[1] - c0[1]) * k),
        Math.round(c0[2] + (c1[2] - c0[2]) * k),
      ];
    }
  }
  return HEAT[HEAT.length - 1][1].slice();
}

/**
 * 逐像素求差、放大、着色。
 * @param {Uint8ClampedArray} a 原图 RGBA
 * @param {Uint8ClampedArray} b 重编码后解码回来的 RGBA（同尺寸）
 * @param {{amplify?:number, mode?:string}} opts
 * @returns {{data: Uint8ClampedArray, width:number, height:number, stats:{mean:number,max:number,hot:number}}}
 */
export function elaDiff(a, b, opts = {}) {
  const { amplify, mode } = normalize(opts);
  const width = opts.width ?? 0;
  const height = opts.height ?? 0;
  // 输出永远跟原图同长：短的那份只影响「比到哪为止」，不能让结果图缺一块。
  const n = a.length;
  const cmp = Math.min(a.length, b.length);
  const out = new Uint8ClampedArray(n);
  let sum = 0;
  let max = 0;
  let hot = 0;
  const total = n / 4;
  for (let i = 0; i < n; i += 4) {
    if (i >= cmp) {
      out[i + 3] = 255;
      continue;
    }
    const dr = Math.abs(a[i] - b[i]);
    const dg = Math.abs(a[i + 1] - b[i + 1]);
    const db = Math.abs(a[i + 2] - b[i + 2]);
    const d = dr > dg ? (dr > db ? dr : db) : dg > db ? dg : db;
    sum += d;
    if (d > max) max = d;
    if (d >= 12) hot += 1;
    const v = Math.min(255, d * amplify);
    out[i + 3] = 255;
    if (mode === "heat") {
      const [r, g, bl] = heatColor(v);
      out[i] = r;
      out[i + 1] = g;
      out[i + 2] = bl;
    } else {
      out[i] = v;
      out[i + 1] = v;
      out[i + 2] = v;
    }
  }
  return {
    data: out,
    width,
    height,
    stats: {
      mean: total ? sum / total : 0,
      max,
      hot: total ? hot / total : 0,
    },
  };
}

/**
 * 把画面切成 grid × grid 格，按平均误差排序，取最热（或最冷）的几格。
 * 用「平均」而不是「最大」：一块贴上去的文字边缘很锐，但整块的平均才反映它整体被重压过。
 *
 * order 给 "cold" 也是有用的：真正常见的痕迹是「一块平坦区域贴进一片纹理里」——
 * 平坦区几乎没有细节可丢，误差水平会明显**低于**周围，于是它显成冷斑而不是热斑。
 * @returns {Array<{x:number,y:number,w:number,h:number,mean:number,index:number}>}
 */
export function hotspots(diff, width, height, grid = 8, count = 3, order = "hot") {  const g = clampInt(grid, MIN_GRID, MAX_GRID, 8);
  const take = clampInt(count, 0, MAX_HOTSPOTS, 3);
  if (!width || !height || !diff || !diff.length) return [];
  const cells = [];
  for (let cy = 0; cy < g; cy += 1) {
    const y0 = Math.floor((cy * height) / g);
    const y1 = Math.floor(((cy + 1) * height) / g);
    for (let cx = 0; cx < g; cx += 1) {
      const x0 = Math.floor((cx * width) / g);
      const x1 = Math.floor(((cx + 1) * width) / g);
      if (x1 <= x0 || y1 <= y0) continue;
      let sum = 0;
      let n = 0;
      for (let y = y0; y < y1; y += 1) {
        let i = (y * width + x0) * 4;
        for (let x = x0; x < x1; x += 1) {
          sum += diff[i];
          i += 4;
          n += 1;
        }
      }
      cells.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0, mean: n ? sum / n : 0, index: cy * g + cx });
    }
  }
  const cold = order === "cold";
  cells.sort((p, q) => (cold ? p.mean - q.mean : q.mean - p.mean) || p.index - q.index);
  return cells.slice(0, take);
}

/** 整幅均值，用来做「这块比平均高多少倍」的对照 */
export function meanOf(diff) {
  let sum = 0;
  let n = 0;
  for (let i = 0; i < diff.length; i += 4) {
    sum += diff[i];
    n += 1;
  }
  return n ? sum / n : 0;
}

/**
 * 三档重存质量：低档看"扛不扛得住再压"，高档看"细节本身有多密"。
 * 一档的亮斑可能是内容（纹理、锐化），三档都亮的格子才更值得看。
 */
export const MULTI_QUALITIES = [70, 90, 98];

/**
 * 多档一致性：同一格在几次分析里都进过热榜，才算稳定线索。
 *
 * 为什么这么做：单档 ELA 的最大问题是"内容本身就会亮"——树叶、织物、文字边缘在任何质量下都热。
 * 换一档质量还热，说明它对压缩的响应跟周围不一样，那才是"这块来路不同"的样子。
 *
 * @param {Array<Array<{x:number,y:number,w:number,h:number,mean:number}>>} runs 每次的热榜
 * @param {number} minRuns 至少几次算一致
 */
export function agreement(runs, minRuns = 2) {
  const list = (runs || []).filter((r) => Array.isArray(r) && r.length);
  const need = clampInt(minRuns, 1, Math.max(1, list.length), 2);
  if (list.length < 2) return [];
  const by = new Map();
  for (let r = 0; r < list.length; r += 1) {
    for (const cell of list[r]) {
      const key = `${cell.x},${cell.y}`;
      const hit = by.get(key);
      if (hit) {
        hit.hits += 1;
        hit.means.push(cell.mean);
        hit.w = cell.w;
        hit.h = cell.h;
      } else {
        by.set(key, { x: cell.x, y: cell.y, w: cell.w, h: cell.h, hits: 1, means: [cell.mean] });
      }
    }
  }
  return [...by.values()]
    .filter((c) => c.hits >= need)
    .map((c) => ({ ...c, mean: c.means.reduce((s, v) => s + v, 0) / c.means.length }))
    .sort((a, b) => b.hits - a.hits || b.mean - a.mean);
}

/** 多档结论：说清"稳定线索有几块"，并且不许说成证据 */
export function agreementVerdict(cells, runs) {
  const n = (runs || []).length;
  if (n < 2) return "还没跑满两档，比不出一致性。";
  if (!cells.length) {
    return `${n} 档质量里没有一块格子同时进过热榜 —— 亮的地方跟着质量变，多半是内容本身（纹理、锐化），不是"来路不同"。`;
  }
  const all = cells.filter((c) => c.hits === n).length;
  const head = `${cells.length} 块格子在 ${n} 档里至少热了两次`;
  if (all) {
    return `${head}，其中 ${all} 块档档都热（最稳的是 ${cells[0].x},${cells[0].y} 起 ${cells[0].w}×${cells[0].h}）。` +
      "这种格子值得放大看，但仍然只是线索：局部调色、二次保存、拼贴都会这样。";
  }
  return `${head}，但没有一块档档都热 —— 说不上稳定，只能算"在某档质量下比较显眼"。`;
}

/**
 * 整张网格的均值表——不只是最热的几块。
 *
 * `hotspots()` 只给你前几名，用来"看哪儿亮"够了；但要比"这块在各档下相对整幅有多亮"，
 * 得拿到每一格、外加这一档的整幅均值。这个函数就是干这个的，判据与 hotspots 保持一致（取 R 通道）。
 */
export function gridMeans(diff, width, height, grid = 8) {
  const g = clampInt(grid, MIN_GRID, MAX_GRID, 8);
  if (!width || !height || !diff || !diff.length) return { cells: [], mean: 0 };
  const cells = [];
  let sum = 0;
  let weight = 0;
  for (let cy = 0; cy < g; cy += 1) {
    const y0 = Math.floor((cy * height) / g);
    const y1 = Math.floor(((cy + 1) * height) / g);
    for (let cx = 0; cx < g; cx += 1) {
      const x0 = Math.floor((cx * width) / g);
      const x1 = Math.floor(((cx + 1) * width) / g);
      if (x1 <= x0 || y1 <= y0) continue;
      let cellSum = 0;
      let n = 0;
      for (let y = y0; y < y1; y += 1) {
        let i = (y * width + x0) * 4;
        for (let x = x0; x < x1; x += 1) {
          cellSum += diff[i];
          i += 4;
          n += 1;
        }
      }
      cells.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0, sum: cellSum, n });
      sum += cellSum;
      weight += n;
    }
  }
  const mean = weight ? sum / weight : 0;
  return {
    cells: cells.map((c) => ({ x: c.x, y: c.y, w: c.w, h: c.h, mean: c.n ? c.sum / c.n : 0 })),
    mean,
  };
}

/**
 * 倍数表：每一格在各档下"相对整幅平均"是多少倍。
 *
 * 为什么用倍数而不是绝对误差：不同重存质量的误差根本不在一个量级（q70 的平均误差可能是 q98 的六七倍），
 * 直接比数值毫无意义。除以整幅均值之后就变成无量纲的量，同一块格子在不同档之间才可比。
 *
 * @param {Array<{cells:Array, mean:number}>} grids 每档一份 gridMeans 结果
 */
export function ratioTable(grids) {
  const list = (grids || []).filter((g) => g && Array.isArray(g.cells) && g.cells.length);
  if (!list.length) return [];
  const rows = [];
  for (let i = 0; i < list[0].cells.length; i += 1) {
    const base = list[0].cells[i];
    const ratios = list.map((g) => {
      const cell = g.cells[i];
      if (!cell || !g.mean) return 0;
      return cell.mean / g.mean;
    });
    rows.push({
      x: base.x,
      y: base.y,
      w: base.w,
      h: base.h,
      ratios,
      min: Math.min(...ratios),
      max: Math.max(...ratios),
    });
  }
  return rows;
}

/**
 * 档档都比整幅亮的地方：`min` 倍数都不低于门槛。
 *
 * 这是对"内容本身就会亮"最直接的反驳方式——同一块格子换三个质量都稳定地高于整幅平均，
 * 说明它的误差水平跟周围确实不是一个量级，而不是某一档的偶然。
 */
export function stableCells(table, minRatio = 1.5) {
  const need = Number.isFinite(minRatio) ? minRatio : 1.5;
  return (table || []).filter((c) => c.min >= need).sort((a, b) => b.min - a.min);
}

/**
 * 对重存质量特别敏感的地方：最亮那一档超过门槛，且档与档之间掉了不少。
 *
 * 倍数从高到低掉得快，说明这块对压缩质量的反应跟周围不一样——这正是"压缩历史不同"的样子
 * （网上存下来再拼进来的图、被单独压过的选区）。反过来，掉得慢的多半只是纹理密。
 */
export function volatileCells(table, minRatio = 1.5, minDrift = 0.8) {
  const need = Number.isFinite(minRatio) ? minRatio : 1.5;
  const drift = Number.isFinite(minDrift) ? minDrift : 0.8;
  return (table || [])
    .filter((c) => c.max >= need && c.max - c.min >= drift)
    .sort((a, b) => b.max - b.min - (a.max - a.min));
}

/** 倍数表的结论：说清"稳"和"敏"各是什么，仍然只给线索 */
export function profileVerdict(stable, volatile, table) {
  const n = (table || []).length;
  if (!n) return "这一档没有可比的格子。";
  if (!stable.length && !volatile.length) {
    return `${n} 块格子在各档下相对整幅的倍数都差不多，也没有一块明显高于整幅 —— 这说明误差水平很均匀，` +
      "没有值得单独放大看的地方（也可能只是这张图本来就没有拼接痕迹）。";
  }
  const parts = [];
  if (stable.length) {
    const top = stable[0];
    parts.push(
      `${stable.length} 块格子档档都高于整幅平均（最高 ${top.max.toFixed(1)} 倍，在 ${top.x},${top.y} 起 ${top.w}×${top.h}）`,
    );
  }
  if (volatile.length) {
    const v = volatile[0];
    const from = v.ratios[0].toFixed(1);
    const to = v.ratios[v.ratios.length - 1].toFixed(1);
    parts.push(`有一块对质量特别敏感：倍数从 ${from} 掉到 ${to}（${v.x},${v.y} 起 ${v.w}×${v.h}）`);
  }
  return `${parts.join("；")}。倍数稳定偏高说明这块跟周围不是一个量级，掉得快说明它的压缩反应跟周围不同 —— ` +
    "两种都值得放大看，但都只是线索：纹理密集、局部调色、二次保存都会这样。";
}
