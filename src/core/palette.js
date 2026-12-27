// 主色提取：中位切分（median cut）。零 DOM —— 只吃 ImageData 的 data/width/height。
// 思路取自 color-thief（Lokesh Dhakar, MIT）：先把像素按 N bit/通道归到色格里统计，
// 再把所有色格当成一个桶，反复切开「像素最多」的那个桶（沿跨度最大的通道、按像素中点分），
// 直到桶数等于要的颜色数，最后每个桶取平均色。
//
// 与 color-thief 的差别：色格只用来分桶，平均色由原始 8 bit 值累加，
// 所以输出是精确平均色，而不是被量化拉偏的格中心。

const SIGBITS = 5;
const MAX_CELLS = 256; // 色格超过这个数就降位（5→4→3 bit），不然切分太碎
const MIN_SIGBITS = 3;
const MAX_COLORS = 32;
const CH = ["meanR", "meanG", "meanB"];

/** 按 sigbits 统计色格；返回 [{count,sumR,sumG,sumB,meanR,meanG,meanB}] */
function histogram(data, sigbits, step) {
  const shift = 8 - sigbits;
  const cells = new Map();
  const pixels = data.length >> 2;
  for (let p = 0; p < pixels; p += step) {
    const i = p << 2;
    if (data[i + 3] < 125) continue; // 基本透明的像素不参与
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    // 排序键用格坐标，麻烦的是三通道要挤进一个整数，所以只取 sigbits ≤ 5（2^15 个格）
    const k = ((r >> shift) << (2 * sigbits)) | ((g >> shift) << sigbits) | (b >> shift);
    let cell = cells.get(k);
    if (!cell) {
      cell = { count: 0, sumR: 0, sumG: 0, sumB: 0, meanR: 0, meanG: 0, meanB: 0 };
      cells.set(k, cell);
    }
    cell.count++;
    cell.sumR += r;
    cell.sumG += g;
    cell.sumB += b;
  }
  return [...cells.values()];
}

function makeBucket(cells) {
  const b = {
    cells, count: 0, sumR: 0, sumG: 0, sumB: 0,
    minR: 255, maxR: 0, minG: 255, maxG: 0, minB: 255, maxB: 0,
  };
  for (const c of cells) {
    b.count += c.count;
    b.sumR += c.sumR;
    b.sumG += c.sumG;
    b.sumB += c.sumB;
    if (c.meanR < b.minR) b.minR = c.meanR;
    if (c.meanR > b.maxR) b.maxR = c.meanR;
    if (c.meanG < b.minG) b.minG = c.meanG;
    if (c.meanG > b.maxG) b.maxG = c.meanG;
    if (c.meanB < b.minB) b.minB = c.meanB;
    if (c.meanB > b.maxB) b.maxB = c.meanB;
  }
  return b;
}

/** 跨度最大的通道：0=R 1=G 2=B */
function channelOf(b) {
  const dr = b.maxR - b.minR;
  const dg = b.maxG - b.minG;
  const db = b.maxB - b.minB;
  if (dr >= dg && dr >= db) return 0;
  if (dg >= db) return 1;
  return 2;
}

/** 沿通道 c 按像素中点切开，返回 [前半, 后半]；切不动返回 null */
function split(bucket, c) {
  if (bucket.cells.length < 2) return null;
  const key = CH[c];
  const sorted = [...bucket.cells].sort((x, y) => x[key] - y[key]);
  const half = bucket.count / 2;
  let acc = 0;
  let cut = sorted.length - 2;
  for (let i = 0; i < sorted.length; i++) {
    acc += sorted[i].count;
    if (acc >= half) {
      cut = i;
      break;
    }
  }
  // 切在最后一格会让后半为空，往回让一格
  if (cut >= sorted.length - 1) cut = sorted.length - 2;
  if (cut < 0) return null;
  // 前半必须从排好序的数组里取：cells 的插入顺序跟切点没关系
  return [makeBucket(sorted.slice(0, cut + 1)), makeBucket(sorted.slice(cut + 1))];
}

/**
 * @param {Uint8ClampedArray|Uint8Array} data RGBA 像素
 * @param {number} count 想要几个颜色（1-32）
 * @returns {Array<{hex:string, rgb:[number,number,number], count:number, ratio:number}>} 占比降序
 */
export function extractPalette(data, count = 6) {
  const want = Math.max(1, Math.min(MAX_COLORS, Math.round(count) || 6));
  const pixels = data.length >> 2;
  if (!pixels) return [];

  // 200 万像素以上隔几个取一个：主色不变，快一个数量级
  const step = pixels > 2e6 ? Math.ceil(pixels / 2e6) : 1;

  // 色格太多就降位重来。不「把小格合并成一个桶」—— 那会把整片渐变糊成一坨灰。
  let sigbits = SIGBITS;
  let cells = histogram(data, sigbits, step);
  while (cells.length > MAX_CELLS && sigbits > MIN_SIGBITS) {
    sigbits--;
    cells = histogram(data, sigbits, step);
  }
  if (!cells.length) return [];

  const sampled = cells.reduce((s, c) => s + c.count, 0);
  if (!sampled) return [];

  // 全部色格当一个根桶，一路切下去：每个像素都有归属，不会有被丢掉的尾巴。
  // 只要一个颜色时也要先切几刀 —— 不切的话"最主色"就退化成整张图的平均色（灰）。
  const goal = want === 1 ? 8 : want;
  const buckets = [makeBucket(cells)];
  while (buckets.length < goal) {
    // 只切「还能切」的桶（格子 ≥2）。挑最大的那个，但最大的是单格就顺延 ——
    // 否则纯色条纹这种图会卡在第一刀切出来的单格上，直接 break 掉。
    let pick = -1;
    for (let i = 0; i < buckets.length; i++) {
      if (buckets[i].cells.length < 2) continue;
      if (pick < 0 || buckets[i].count > buckets[pick].count) pick = i;
    }
    if (pick < 0) break;
    const halves = split(buckets[pick], channelOf(buckets[pick]));
    if (!halves) break;
    buckets[pick] = halves[0];
    buckets.push(halves[1]);
  }

  return buckets
    .sort((a, b) => b.count - a.count)
    .slice(0, want)
    .map((b) => {
      const rgb = [
        Math.round(b.sumR / b.count),
        Math.round(b.sumG / b.count),
        Math.round(b.sumB / b.count),
      ];
      return {
        hex: "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join(""),
        rgb,
        count: b.count,
        ratio: b.count / sampled,
      };
    });
}

/** 占比最高的颜色；没有像素时回退白色 */
export function dominantColor(data) {
  const [first] = extractPalette(data, 1);
  return first ? first.hex : "#ffffff";
}

/** #rrggbb 相对亮度（WCAG），用来决定叠在上面的文字用黑还是白 */
export function luma(hex) {
  const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(String(hex));
  if (!m) return 0;
  const lin = (v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const [r, g, b] = [1, 2, 3].map((i) => lin(parseInt(m[i], 16) / 255));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** 给某个底色挑一个能看清的文字色 */
export function textOn(hex) {
  return luma(hex) > 0.45 ? "#000000" : "#ffffff";
}
