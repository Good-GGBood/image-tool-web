// 查重：把每张图压成一个「块均值哈希」，按汉明距离把同一张图归到一组。
//
// 哈希算法搬自 blockhash（MIT，Commons Machinery / Linus Unnebäck，
// npm `blockhash-core@0.1.0`，173 行纯 JS、零依赖、输入就是 ImageData 的形状）。
// 上游那套「按块累加 → 拿同一横条内的中位数当基准 → 出 1 bit」整个照搬，
// 只改了三处：
//   1. 拆成 `toGrid()`（自己做的面积平均降采样）+ `blockHash()` 两段 ——
//      上游要求调用方先自己把图缩到「bits 的整数倍」，这一步在浏览器里靠
//      `drawImage` 完成，不同浏览器的重采样结果不一样，同一张图会算出不同哈希。
//      现在缩图也在 core 里做，Node 里能测，跨浏览器稳定。
//   2. 半透明按「合成到白底」处理（`v = (R+G+B)·a + 765·(1−a)`）。
//      上游是 `alpha === 0 ? 765 : R+G+B` —— 一个硬台阶，alpha 1 和 254 算得一样。
//   3. 返回定长十六进制串，距离用位运算数，不转成二进制字符串再逐字符比。
//
// 它和已有的「图像差异」分工不同：那个比两张图的逐像素差别（要同尺寸、给你一张差异图），
// 这个只回答「是不是同一张」，尺寸可以不同、亮度可以不同、有没有重新压过都不影响。

/** 算哈希用的固定网格边长。跟上游一样取 32：再小分不清细节，再大对缩放太敏感。 */
export const EDGE = 32;

/** 分块数。BITS² = 64 位，也就是 16 个十六进制字符。 */
export const BITS = 8;

export const DEFAULT = { tolerance: 8 };

/** 容差上限。64 位里差一半以上就不是「同一张」了。 */
export const MAX_TOLERANCE = 32;

const clampInt = (v, lo, hi, fallback) => {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(hi, Math.max(lo, n));
};

export function normalize(opts = {}) {
  return { tolerance: clampInt(opts.tolerance, 0, MAX_TOLERANCE, DEFAULT.tolerance) };
}

/**
 * 面积平均降采样到 `edge × edge` 的 RGBA 网格。
 *
 * 用面积平均而不是最近邻/双线性：块均值哈希的前提是「每个块代表一片区域的亮度」，
 * 抽点抽样会让一格的值取决于恰好抽中哪个像素，同一张图缩放一次就变哈希。
 * 面积平均下「先缩到 96 再缩到 32」和「直接缩到 32」结果一样（见测试）。
 *
 * 源图比目标还小时退化成最近邻 —— 那时没有可平均的东西。
 */
export function toGrid(data, width, height, edge = EDGE) {
  const n = Math.max(1, Math.round(edge));
  const out = new Uint8ClampedArray(n * n * 4);
  if (!data || !width || !height) return out;

  if (width < n || height < n) {
    for (let ty = 0; ty < n; ty++) {
      const sy = Math.min(height - 1, Math.floor(((ty + 0.5) * height) / n));
      for (let tx = 0; tx < n; tx++) {
        const sx = Math.min(width - 1, Math.floor(((tx + 0.5) * width) / n));
        const si = (sy * width + sx) * 4;
        const di = (ty * n + tx) * 4;
        out[di] = data[si];
        out[di + 1] = data[si + 1];
        out[di + 2] = data[si + 2];
        out[di + 3] = data[si + 3];
      }
    }
    return out;
  }

  const sxStep = width / n;
  const syStep = height / n;
  for (let ty = 0; ty < n; ty++) {
    const y0 = ty * syStep;
    const y1 = y0 + syStep;
    const iy0 = Math.floor(y0);
    const iy1 = Math.min(height, Math.ceil(y1));
    for (let tx = 0; tx < n; tx++) {
      const x0 = tx * sxStep;
      const x1 = x0 + sxStep;
      const ix0 = Math.floor(x0);
      const ix1 = Math.min(width, Math.ceil(x1));
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let wsum = 0;
      for (let y = iy0; y < iy1; y++) {
        const wy = Math.min(y + 1, y1) - Math.max(y, y0);
        if (wy <= 0) continue;
        const row = y * width;
        for (let x = ix0; x < ix1; x++) {
          const wx = Math.min(x + 1, x1) - Math.max(x, x0);
          if (wx <= 0) continue;
          const w = wx * wy;
          const si = (row + x) * 4;
          r += data[si] * w;
          g += data[si + 1] * w;
          b += data[si + 2] * w;
          a += data[si + 3] * w;
          wsum += w;
        }
      }
      const di = (ty * n + tx) * 4;
      if (wsum > 0) {
        out[di] = r / wsum;
        out[di + 1] = g / wsum;
        out[di + 2] = b / wsum;
        out[di + 3] = a / wsum;
      }
    }
  }
  return out;
}

/** 网格里某格「合成到白底后的 RGB 和」：不透明 0…765，全透明固定 765。 */
function cellValue(grid, i) {
  const a = grid[i + 3] / 255;
  if (a <= 0) return 765;
  return (grid[i] + grid[i + 1] + grid[i + 2]) * a + 765 * (1 - a);
}

function median(list) {
  const sorted = list.slice().sort((p, q) => p - q);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * 块均值哈希（BMvB）。返回 `BITS² / 4` 个十六进制字符。
 *
 * 算法：把网格切成 `bits × bits` 块，每块累加「合成到白底后的 RGB 和」；
 * 然后**按横条**（4 条）各取中位数当基准，块值高于本横条中位数的记 1。
 *
 * 为什么是「同一横条的中位数」而不是全图中位数：全图中位数在「上亮下暗」的图上
 * 会把整片下半部判成 0、上半部判成 1，哈希退化成「这张图是不是上亮下暗」；
 * 分横条等于先扣掉纵向的整体明暗梯度，只留横向的相对结构。
 *
 * 为什么是「高于中位数」而不是「高于均值」：中位数抗局部过曝 —— 一个角烧成纯白
 * 会把均值拉高一截，中位数不动。
 */
export function blockHash(grid, edge = EDGE, bits = BITS) {
  const n = Math.max(1, Math.round(edge));
  const k = Math.max(1, Math.round(bits));
  const per = n / k;
  const blocks = new Float64Array(k * k);

  for (let by = 0; by < k; by++) {
    const y0 = by * per;
    const y1 = y0 + per;
    const iy0 = Math.floor(y0);
    const iy1 = Math.min(n, Math.ceil(y1));
    for (let bx = 0; bx < k; bx++) {
      const x0 = bx * per;
      const x1 = x0 + per;
      const ix0 = Math.floor(x0);
      const ix1 = Math.min(n, Math.ceil(x1));
      let sum = 0;
      for (let y = iy0; y < iy1; y++) {
        const wy = Math.min(y + 1, y1) - Math.max(y, y0);
        if (wy <= 0) continue;
        for (let x = ix0; x < ix1; x++) {
          const wx = Math.min(x + 1, x1) - Math.max(x, x0);
          if (wx <= 0) continue;
          sum += cellValue(grid, (y * n + x) * 4) * wx * wy;
        }
      }
      blocks[by * k + bx] = sum;
    }
  }

  // 整幅纯色时块值全等于中位数，`v > m` 一律为假，哈希会退化成全 0 ——
  // 上游用「中位数本来就在亮半边时记 1」把这个补上，否则纯白图和纯黑图哈希相同。
  // 这里照搬，阈值取块上限（块内像素数 × 765）的一半。
  const half = per * per * 765 * 0.5;

  // 四条横条各取一次中位数。按块数组的四等分切，跟上游一致；
  // k 是 8 时每条正好两行块。
  const bandSize = (k * k) / 4;
  const medians = new Float64Array(4);
  for (let bd = 0; bd < 4; bd++) {
    const from = Math.floor(bd * bandSize);
    const to = Math.floor((bd + 1) * bandSize);
    const slice = [];
    for (let i = from; i < to; i++) slice.push(blocks[i]);
    medians[bd] = slice.length ? median(slice) : 0;
  }

  const out = new Array(k * k);
  for (let i = 0; i < out.length; i++) {
    const m = medians[Math.min(3, Math.floor(i / bandSize))];
    const v = blocks[i];
    out[i] = v > m || (Math.abs(v - m) < 1 && m > half) ? 1 : 0;
  }

  let hex = "";
  for (let i = 0; i < out.length; i += 4) {
    let nibble = 0;
    for (let j = 0; j < 4; j++) nibble = (nibble << 1) | (out[i + j] ?? 0);
    hex += nibble.toString(16);
  }
  return hex;
}

// -1 = 不是十六进制字符。不能用 0 当默认值：那样 'z' 会被算成 0，距离凭空变小。
const HEX_BITS = new Int8Array(128).fill(-1);
for (let i = 0; i < 10; i++) HEX_BITS[48 + i] = i;
for (let i = 0; i < 6; i++) {
  HEX_BITS[97 + i] = 10 + i;
  HEX_BITS[65 + i] = 10 + i;
}

/** 汉明距离（按位）。长度不一致或含非法字符返回 `Infinity`。 */
export function distance(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length || !a.length) return Infinity;
  let d = 0;
  for (let i = 0; i < a.length; i++) {
    const ca = a.charCodeAt(i);
    const cb = b.charCodeAt(i);
    const ba = ca < 128 ? HEX_BITS[ca] : -1;
    const bb = cb < 128 ? HEX_BITS[cb] : -1;
    if (ba < 0 || bb < 0) return Infinity;
    const x = ba ^ bb;
    d += (x & 1) + ((x >> 1) & 1) + ((x >> 2) & 1) + ((x >> 3) & 1);
  }
  return d;
}

/** 两个网格的平均亮度差（0…1）。哈希只说结构，这个补一句「颜色差多少」。 */
export function similarity(ga, gb) {
  if (!ga || !gb || ga.length !== gb.length || !ga.length) return null;
  let sum = 0;
  let n = 0;
  for (let i = 0; i < ga.length; i += 4) {
    const va = (ga[i] + ga[i + 1] + ga[i + 2]) / 3;
    const vb = (gb[i] + gb[i + 1] + gb[i + 2]) / 3;
    sum += Math.abs(va - vb);
    n++;
  }
  return n ? sum / n / 255 : null;
}

// 纯色图没有明暗结构。即使容差为 0，纯红、纯蓝也可能得到相同的 64 位结果。
// 额外比较量化后的颜色和透明度，避免通过第三张非纯色图片间接合并。
function solidColor(grid) {
  if (!grid || grid.length < 4) return null;
  const first = Array.from(grid.slice(0, 4), Math.round);
  for (let i = 4; i < grid.length; i += 4) {
    if (Math.round(grid[i + 3]) !== first[3]) return null;
    if (first[3] && (Math.round(grid[i]) !== first[0] || Math.round(grid[i + 1]) !== first[1] ||
        Math.round(grid[i + 2]) !== first[2])) return null;
  }
  return first[3] ? first.join("/") : "transparent";
}

/**
 * 把一批哈希分成相似候选组。
 *
 * `items` 是 `[{ i, name, width, height, hash, grid? }]`，`i` 是它在列表里的下标。
 * 用并查集：A≈B、B≈C 会把三张并成一组（哪怕 A 和 C 差得远），
 * 所以每组额外报 `worst`（组内最远的一对差几位）—— 连坐是看得见的。
 */
export function inspect(items, opts = {}) {
  const o = normalize(opts);
  const list = (items ?? []).filter((it) => it && typeof it.hash === "string" && it.hash.length);
  const parent = list.map((_, i) => i);
  const solids = list.map(item => solidColor(item.grid));
  const find = (i) => {
    let r = i;
    while (parent[r] !== r) {
      parent[r] = parent[parent[r]];
      r = parent[r];
    }
    return r;
  };
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  let pairs = 0;
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      if (solids[i] === solids[j] && distance(list[i].hash, list[j].hash) <= o.tolerance) {
        union(i, j);
        pairs++;
      }
    }
  }

  const buckets = new Map();
  for (let i = 0; i < list.length; i++) {
    const r = find(i);
    if (!buckets.has(r)) buckets.set(r, []);
    buckets.get(r).push(i);
  }

  const groups = [];
  for (const idx of buckets.values()) {
    if (idx.length < 2) continue;
    const members = idx.map((i) => {
      const lead = list[idx[0]];
      const sim =
        lead.grid && list[i].grid && i !== idx[0] ? similarity(lead.grid, list[i].grid) : null;
      return {
        i: list[i].i,
        name: list[i].name,
        width: list[i].width,
        height: list[i].height,
        distance: i === idx[0] ? 0 : distance(lead.hash, list[i].hash),
        similarity: sim,
      };
    });
    let worst = 0;
    for (let a = 0; a < idx.length; a++) {
      for (let b = a + 1; b < idx.length; b++) {
        const d = distance(list[idx[a]].hash, list[idx[b]].hash);
        if (d > worst) worst = d;
      }
    }
    groups.push({
      lead: list[idx[0]].i,
      members,
      worst,
      keep: list[idx[0]].i,
    });
  }
  groups.sort((a, b) => b.members.length - a.members.length || a.lead - b.lead);

  const flagged = groups.reduce((s, g) => s + g.members.length - 1, 0);
  const notes = [];
  if (o.tolerance > 0) notes.push(`容差 ${o.tolerance} 位，相邻的会连坐成一串`);
  if (groups.some((g) => g.worst > o.tolerance)) notes.push("组里有隔着一张才像的，看「最远差」那一列");

  return { tolerance: o.tolerance, count: list.length, groups, flagged, pairs, notes };
}

/** 状态栏一句话。 */
export function describe(opts = {}) {
  const o = normalize(opts);
  if (!o.tolerance) return "查重：只认同一个哈希";
  return `查重：容差 ${o.tolerance} 位（共 64 位）`;
}
