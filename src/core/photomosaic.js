// 照片马赛克：用列表里的一堆图当色块，拼出当前这张。
//
// 跟已有几个多图工具的分工（这是它存在的理由）：
//   stitch       无缝拼成一张大图，图与图之间没有格子，也不挑位置
//   collage      撕纸拼贴，图是「撕下来的纸片」，位置随撕法走
//   contactsheet 把一批图缩成小格标名字，为的是挑片
//   photomosaic  先给目标图切格，再**按每格的颜色挑最像的那张素材**填进去 —— 只有它做「按颜色配对」
//
// 配色距离用 redmean 加权（Thiadmer Riemersma 的「Colour metric」）：
// 人眼对绿最敏感、对蓝最不敏感，直接算 RGB 欧氏距离会把蓝天和白云判得差不多近。

export const MIN_COLS = 4;
export const MAX_COLS = 200;
export const MIN_TILE = 4;
export const MAX_TILE = 96;
export const MIN_REUSE = 1;
export const MAX_REUSE = 99;
/** 格子数上限：40,000 格 × 上千张素材的暴力配对会明显卡顿 */
export const MAX_CELLS = 200 * 200;

// reuse 默认给到上限：配对质量优先。调小是「强制轮换」的意思 —— 素材会铺得更均匀，
// 但格子被迫用不像的图，颜色会偏。
export const DEFAULT = { cols: 48, tile: 24, reuse: MAX_REUSE, blend: 30, algo: "closest", seed: 1 };

export const ALGOS = [
  ["closest", "最接近"],
  ["random", "随机"],
];

const clampInt = (v, lo, hi, fallback) => {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(hi, Math.max(lo, n));
};

export function normalize(opts = {}) {
  const o = { ...DEFAULT, ...opts };
  const algo = ALGOS.some(([k]) => k === o.algo) ? o.algo : DEFAULT.algo;
  return {
    cols: clampInt(o.cols, MIN_COLS, MAX_COLS, DEFAULT.cols),
    tile: clampInt(o.tile, MIN_TILE, MAX_TILE, DEFAULT.tile),
    reuse: clampInt(o.reuse, MIN_REUSE, MAX_REUSE, DEFAULT.reuse),
    blend: clampInt(o.blend, 0, 100, DEFAULT.blend),
    algo,
    seed: clampInt(o.seed, 1, 1e9, DEFAULT.seed),
  };
}

/** 把一条边切成 count 段整数区间，正好铺满、不重不漏 */
export function cellRanges(size, count) {
  const out = [];
  for (let i = 0; i < count; i += 1) {
    out.push([Math.floor((i * size) / count), Math.floor(((i + 1) * size) / count)]);
  }
  return out;
}

/** 目标图切格后的每格平均色 → Float32Array(cols*rows*3) */
export function cellAverages(data, width, height, cols, rows) {
  const xs = cellRanges(width, cols);
  const ys = cellRanges(height, rows);
  const out = new Float32Array(cols * rows * 3);
  for (let ry = 0; ry < rows; ry += 1) {
    const [y0, y1] = ys[ry];
    for (let cx = 0; cx < cols; cx += 1) {
      const [x0, x1] = xs[cx];
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let y = y0; y < y1; y += 1) {
        let i = (y * width + x0) * 4;
        for (let x = x0; x < x1; x += 1) {
          r += data[i];
          g += data[i + 1];
          b += data[i + 2];
          i += 4;
          n += 1;
        }
      }
      const o = (ry * cols + cx) * 3;
      if (n) {
        out[o] = r / n;
        out[o + 1] = g / n;
        out[o + 2] = b / n;
      }
    }
  }
  return out;
}

/** 一张素材的平均色 → [r,g,b] */
export function tileSignature(data, width, height) {
  let r = 0;
  let g = 0;
  let b = 0;
  const n = width * height;
  for (let i = 0; i < n * 4; i += 4) {
    r += data[i];
    g += data[i + 1];
    b += data[i + 2];
  }
  return n ? [r / n, g / n, b / n] : [0, 0, 0];
}

/**
 * redmean 加权色差：绿权重最大，蓝最小；同色为 0，对称。
 * 返回的是平方量（不取根），比大小足够，也省一次开方。
 */
export function distance(r1, g1, b1, r2, g2, b2) {
  const rmean = (r1 + r2) / 2;
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return (2 + rmean / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rmean) / 256) * db * db;
}

/** 配对依据：只比平均色，还是连 4×4 块的结构一起比 */
export const METRICS = [
  ["color", "平均色"],
  ["structure", "结构"],
];

/**
 * 结构签名用几 × 几块。4×4 = 16 块，够看出「上亮下暗」「左右分界」「中间亮四周暗」，
 * 再多就变成纹理频率了 —— 那是另一个量级的活（要算多尺度直方图）。
 */
export const BLOCK_GRID = 4;
export const BLOCK_STRIDE = BLOCK_GRID * BLOCK_GRID * 3;

/**
 * 一块区域按 grid × grid 切成小块，取每块平均色 → Float32Array(grid*grid*3)。
 * 为什么需要它：整体平均色一样的两张图，结构可以完全相反 ——
 * 「左黑右白」和「左白右黑」的平均色都是中灰，只比平均色永远分不出来。
 */
export function blocksOf(data, width, height, grid = BLOCK_GRID) {
  const xs = cellRanges(width, grid);
  const ys = cellRanges(height, grid);
  const out = new Float32Array(grid * grid * 3);
  for (let by = 0; by < grid; by += 1) {
    const [y0, y1] = ys[by];
    for (let bx = 0; bx < grid; bx += 1) {
      const [x0, x1] = xs[bx];
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let y = y0; y < y1; y += 1) {
        let i = (y * width + x0) * 4;
        for (let x = x0; x < x1; x += 1) {
          r += data[i];
          g += data[i + 1];
          b += data[i + 2];
          i += 4;
          n += 1;
        }
      }
      const o = (by * grid + bx) * 3;
      if (n) {
        out[o] = r / n;
        out[o + 1] = g / n;
        out[o + 2] = b / n;
      }
    }
  }
  return out;
}

/** 目标图切格后，每格再切 grid×grid 块的平均色 → Float32Array(cols*rows*grid*grid*3) */
export function cellBlocks(data, width, height, cols, rows, grid = BLOCK_GRID) {
  const xs = cellRanges(width, cols);
  const ys = cellRanges(height, rows);
  const per = grid * grid * 3;
  const out = new Float32Array(cols * rows * per);
  for (let ry = 0; ry < rows; ry += 1) {
    const [y0, y1] = ys[ry];
    const subY = cellRanges(y1 - y0, grid);
    for (let cx = 0; cx < cols; cx += 1) {
      const [x0, x1] = xs[cx];
      const subX = cellRanges(x1 - x0, grid);
      const base = (ry * cols + cx) * per;
      for (let by = 0; by < grid; by += 1) {
        const sy0 = y0 + subY[by][0];
        const sy1 = y0 + subY[by][1];
        for (let bx = 0; bx < grid; bx += 1) {
          const sx0 = x0 + subX[bx][0];
          const sx1 = x0 + subX[bx][1];
          let r = 0;
          let g = 0;
          let b = 0;
          let n = 0;
          for (let y = sy0; y < sy1; y += 1) {
            let i = (y * width + sx0) * 4;
            for (let x = sx0; x < sx1; x += 1) {
              r += data[i];
              g += data[i + 1];
              b += data[i + 2];
              i += 4;
              n += 1;
            }
          }
          const o = base + (by * grid + bx) * 3;
          if (n) {
            out[o] = r / n;
            out[o + 1] = g / n;
            out[o + 2] = b / n;
          }
        }
      }
    }
  }
  return out;
}

/**
 * 结构差：逐块 redmean 色差求平均。和平均色差同一个量纲（都是平方量），
 * 所以可以直接相加、也可以用同一个权重调。
 */
export function blockDistance(a, ao, b, bo, n = BLOCK_STRIDE) {
  let sum = 0;
  for (let k = 0; k < n; k += 3) {
    sum += distance(a[ao + k], a[ao + k + 1], a[ao + k + 2], b[bo + k], b[bo + k + 1], b[bo + k + 2]);
  }
  return n ? sum / (n / 3) : 0;
}

/** 线性同余：随机配对要可复现，不能每次点都变 */
function lcg(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * 给每一格挑一张素材。
 * @param {Float32Array} cells 每格平均色（cols*rows*3）
 * @param {Array<[number,number,number]>} tiles 每张素材的平均色
 * @param {{reuse?:number, algo?:string, seed?:number,
 *          cellBlocks?:Float32Array, tileBlocks?:Float32Array, blockWeight?:number}} opts
 *        cellBlocks/tileBlocks 给了就按结构配对：总差 = 平均色差 + blockWeight × 结构差
 * @returns {Int32Array} 每格一张素材的下标
 */
export function matchTiles(cells, tiles, opts = {}) {
  const { reuse, algo, seed } = normalize(opts);
  const cellBlocks = opts.cellBlocks ?? null;
  const tileBlocks = opts.tileBlocks ?? null;
  const blockWeight = Number.isFinite(opts.blockWeight) ? opts.blockWeight : 1;
  const useBlocks = !!(cellBlocks && tileBlocks) && blockWeight > 0;
  const count = cells.length / 3;
  const out = new Int32Array(count);
  if (!tiles.length) return out;
  const used = new Int32Array(tiles.length);
  const rand = lcg(seed);

  for (let i = 0; i < count; i += 1) {
    const r = cells[i * 3];
    const g = cells[i * 3 + 1];
    const b = cells[i * 3 + 2];
    let pick = -1;
    if (algo === "random") {
      // 在还没用满的素材里随机挑一张
      const pool = [];
      for (let t = 0; t < tiles.length; t += 1) if (used[t] < reuse) pool.push(t);
      if (pool.length) pick = pool[Math.min(pool.length - 1, Math.floor(rand() * pool.length))];
    } else {
      let best = Infinity;
      for (let t = 0; t < tiles.length; t += 1) {
        if (used[t] >= reuse) continue;
        let d = distance(r, g, b, tiles[t][0], tiles[t][1], tiles[t][2]);
        if (useBlocks) {
          d += blockWeight * blockDistance(cellBlocks, i * BLOCK_STRIDE, tileBlocks, t * BLOCK_STRIDE, BLOCK_STRIDE);
        }
        if (d < best) {
          best = d;
          pick = t;
        }
      }
    }
    if (pick < 0) {
      // 全用满了：挑用得最少的那张（并列取下标小的），保证每格都有图
      let least = Infinity;
      for (let t = 0; t < tiles.length; t += 1) {
        if (used[t] < least) {
          least = used[t];
          pick = t;
        }
      }
    }
    out[i] = pick;
    used[pick] += 1;
  }
  return out;
}

/** 每张素材实际用了几次 */
export function usageCount(assignment, tileCount) {
  const used = new Int32Array(tileCount);
  for (let i = 0; i < assignment.length; i += 1) used[assignment[i]] += 1;
  return used;
}

/** 最差那一格的色差（平方量取根，方便当「Δ」读） */
export function worstDelta(cells, tiles, assignment) {
  let worst = 0;
  for (let i = 0; i < assignment.length; i += 1) {
    const t = tiles[assignment[i]];
    if (!t) continue;
    const d = distance(cells[i * 3], cells[i * 3 + 1], cells[i * 3 + 2], t[0], t[1], t[2]);
    if (d > worst) worst = d;
  }
  return Math.sqrt(worst);
}

export function mosaicSize(cols, rows, tile) {
  return { width: cols * tile, height: rows * tile };
}

/**
 * 素材要铺满一格就得裁：取「按较大比例缩放」后的居中区域。
 * 返回源图上的矩形，交给 drawImage 的九参数版。
 */
export function coverRect(srcW, srcH, cellW, cellH) {
  const k = Math.max(cellW / srcW, cellH / srcH);
  const sw = Math.min(srcW, cellW / k);
  const sh = Math.min(srcH, cellH / k);
  return { sx: (srcW - sw) / 2, sy: (srcH - sh) / 2, sw, sh };
}

/**
 * 把马赛克画到 ctx 上。
 * @param {object} ctx 2D 上下文（测试里用假对象）
 * @param {{cols:number,rows:number,tile:number,width:number,height:number,assignment:Int32Array}} plan
 * @param {{blend:number}} opts
 * @param {{tiles:Array, target?:object, drawImage:Function}} env
 */
export function paintMosaic(ctx, plan, opts, env) {
  const { cols, rows, tile, width, height, assignment } = plan;
  for (let ry = 0; ry < rows; ry += 1) {
    for (let cx = 0; cx < cols; cx += 1) {
      const x = cx * tile;
      const y = ry * tile;
      const w = Math.min(tile, width - x);
      const h = Math.min(tile, height - y);
      if (w <= 0 || h <= 0) continue;
      const src = env.tiles[assignment[ry * cols + cx]];
      if (!src) continue;
      const r = coverRect(src.width, src.height, w, h);
      env.drawImage(ctx, src, r.sx, r.sy, r.sw, r.sh, x, y, w, h);
    }
  }
  if (opts.blend > 0 && env.target) {
    ctx.save();
    ctx.globalAlpha = opts.blend / 100;
    env.drawImage(ctx, env.target, 0, 0, env.target.width, env.target.height, 0, 0, width, height);
    ctx.restore();
  }
  return { width, height, cells: cols * rows };
}
