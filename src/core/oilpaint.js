// 油画（Kuwahara 滤波）：把邻域切成四块，挑最"平"的那块取平均色填进去。
// 跟普通模糊的区别在于它不磨边：模糊把边磨糊，它把块内抹平、把边留下来 ——
// 因为跨过边界的那个窗口方差大，永远选不上，于是边缘反而更硬，画面像一笔一笔刷上去。
// 零 DOM：只吃 {data,width,height}。

export const DEFAULT = {
  // radius 0 表示不动：这个对象会进工作区初始状态，写非零等于每张图都被刷一遍
  radius: 0, // 笔触半径（像素）
  strength: 100, // 0–100，和原样混合的比例
};

export const MIN_RADIUS = 1;
export const MAX_RADIUS = 8;

const f64 = (n) => new Float64Array(n);

function num(v, fallback) {
  // null / undefined / "" 都算"没给"：Number(null) 与 Number("") 都是 0，
  // 不挡住的话"字段缺了"会被当成"给了 0"，笔触半径直接被夹成关闭
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

export function normalize(opts) {
  const o = opts ?? {};
  return {
    radius: clamp(Math.round(num(o.radius, DEFAULT.radius)), 0, MAX_RADIUS),
    strength: clamp(num(o.strength, DEFAULT.strength), 0, 100),
  };
}

export function isIdentity(opts) {
  if (!opts) return true;
  const o = normalize(opts);
  return o.radius < MIN_RADIUS || o.strength <= 0;
}

/**
 * 逐行滑动的列和：加一行、减一行，每行摊还 O(W)。
 * 不用整张积分图是因为内存：三个通道的和加亮度平方根共四张 (W+1)(H+1) 的 float64，
 * 2400×1600 要 180MB，光分配就能把移动端 Safari 顶掉。这里只要十六个长度 W 的数组。
 * @returns {{touched:boolean, radius:number, meanVar:number}}
 */
export function kuwahara(data, width, height, opts = {}) {
  const o = normalize(opts);
  const r = o.radius;
  const k = o.strength / 100;
  if (r < MIN_RADIUS || k <= 0 || width < 1 || height < 1) {
    return { touched: false, radius: 0, meanVar: 0 };
  }

  const W = width;
  const H = height;
  // 读写必须分离：列和是一行一行加上去的，原地改会让下面几行读到已经刷过的像素
  const src = new Uint8ClampedArray(data);

  // 上行窗口（y-r..y）与下行窗口（y..y+r）各一套
  const uR = f64(W), uG = f64(W), uB = f64(W), uQ = f64(W);
  const lR = f64(W), lG = f64(W), lB = f64(W), lQ = f64(W);
  const pUR = f64(W + 1), pUG = f64(W + 1), pUB = f64(W + 1), pUQ = f64(W + 1);
  const pLR = f64(W + 1), pLG = f64(W + 1), pLB = f64(W + 1), pLQ = f64(W + 1);

  const addRow = (rA, gA, bA, qA, y, sign) => {
    if (y < 0 || y >= H) return;
    let p = y * W * 4;
    for (let x = 0; x < W; x++, p += 4) {
      const cr = src[p], cg = src[p + 1], cb = src[p + 2];
      const lum = 0.299 * cr + 0.587 * cg + 0.114 * cb;
      rA[x] += sign * cr;
      gA[x] += sign * cg;
      bA[x] += sign * cb;
      qA[x] += sign * lum * lum;
    }
  };

  const buildPrefix = (aR, aG, aB, aQ, pR, pG, pB, pQ) => {
    pR[0] = 0; pG[0] = 0; pB[0] = 0; pQ[0] = 0;
    for (let x = 0; x < W; x++) {
      pR[x + 1] = pR[x] + aR[x];
      pG[x + 1] = pG[x] + aG[x];
      pB[x + 1] = pB[x] + aB[x];
      pQ[x + 1] = pQ[x] + aQ[x];
    }
  };

  let varSum = 0;
  let varCount = 0;

  // 下行窗口（y..y+r）在第 0 行时就已经是 0..r 这 r+1 行，没法从空窗口"加上去"得到，
  // 所以先预铺一遍；上行窗口（y-r..y）在第 0 行只有第 0 行，从空窗口加一行正好。
  for (let y = 0; y <= r && y < H; y++) addRow(lR, lG, lB, lQ, y, 1);

  for (let y = 0; y < H; y++) {
    addRow(uR, uG, uB, uQ, y, 1);
    addRow(uR, uG, uB, uQ, y - r - 1, -1);
    buildPrefix(uR, uG, uB, uQ, pUR, pUG, pUB, pUQ);
    buildPrefix(lR, lG, lB, lQ, pLR, pLG, pLB, pLQ);

    // 上下两半的行数各自按画面边界截断：边缘处窗口变小，不是补零
    const nU = Math.min(H - 1, y) - Math.max(0, y - r) + 1;
    const nL = Math.min(H - 1, y + r) - y + 1;

    let p = y * W * 4;
    for (let x = 0; x < W; x++, p += 4) {
      if (src[p + 3] === 0) continue;

      const xL = x - r < 0 ? 0 : x - r;
      const xR = x + r > W - 1 ? W - 1 : x + r;
      const wL = x - xL + 1;
      const wR = xR - x + 1;

      // 四个窗的亮度均值与方差；跟经典 Kuwahara 一样用方差挑最平的一块
      // （右窗是 [x..xR]、左窗是 [xL..x]，两者都含当前列，所以四个窗互相重叠）
      const uLsum = (pUR[x + 1] - pUR[xL]) * 0.299 + (pUG[x + 1] - pUG[xL]) * 0.587 + (pUB[x + 1] - pUB[xL]) * 0.114;
      const uRsum = (pUR[xR + 1] - pUR[x]) * 0.299 + (pUG[xR + 1] - pUG[x]) * 0.587 + (pUB[xR + 1] - pUB[x]) * 0.114;
      const lLsum = (pLR[x + 1] - pLR[xL]) * 0.299 + (pLG[x + 1] - pLG[xL]) * 0.587 + (pLB[x + 1] - pLB[xL]) * 0.114;
      const lRsum = (pLR[xR + 1] - pLR[x]) * 0.299 + (pLG[xR + 1] - pLG[x]) * 0.587 + (pLB[xR + 1] - pLB[x]) * 0.114;

      const uLq = pUQ[x + 1] - pUQ[xL];
      const uRq = pUQ[xR + 1] - pUQ[x];
      const lLq = pLQ[x + 1] - pLQ[xL];
      const lRq = pLQ[xR + 1] - pLQ[x];

      const nUL = nU * wL, nUR = nU * wR, nLL = nL * wL, nLR = nL * wR;
      const vUL = uLq / nUL - (uLsum / nUL) ** 2;
      const vUR = uRq / nUR - (uRsum / nUR) ** 2;
      const vLL = lLq / nLL - (lLsum / nLL) ** 2;
      const vLR = lRq / nLR - (lRsum / nLR) ** 2;

      // 选方差最小的那块。相等时按 上左→上右→下左→下右 的顺序取第一个，
      // 这样同一张图跑多少次都是同一张
      let best = vUL, pick = 0;
      if (vUR < best) { best = vUR; pick = 1; }
      if (vLL < best) { best = vLL; pick = 2; }
      if (vLR < best) { best = vLR; pick = 3; }

      let mR, mG, mB;
      if (pick === 0) {
        mR = (pUR[x + 1] - pUR[xL]) / nUL;
        mG = (pUG[x + 1] - pUG[xL]) / nUL;
        mB = (pUB[x + 1] - pUB[xL]) / nUL;
      } else if (pick === 1) {
        mR = (pUR[xR + 1] - pUR[x]) / nUR;
        mG = (pUG[xR + 1] - pUG[x]) / nUR;
        mB = (pUB[xR + 1] - pUB[x]) / nUR;
      } else if (pick === 2) {
        mR = (pLR[x + 1] - pLR[xL]) / nLL;
        mG = (pLG[x + 1] - pLG[xL]) / nLL;
        mB = (pLB[x + 1] - pLB[xL]) / nLL;
      } else {
        mR = (pLR[xR + 1] - pLR[x]) / nLR;
        mG = (pLG[xR + 1] - pLG[x]) / nLR;
        mB = (pLB[xR + 1] - pLB[x]) / nLR;
      }

      varSum += best;
      varCount++;
      // 强度是混合不是替换：留一部分原来的颜色，笔触才不会像贴上去的
      data[p] = src[p] + (mR - src[p]) * k;
      data[p + 1] = src[p + 1] + (mG - src[p + 1]) * k;
      data[p + 2] = src[p + 2] + (mB - src[p + 2]) * k;
    }

    // 下行窗口跟着往下挪一格：+新的一行、−刚过去的那一行
    addRow(lR, lG, lB, lQ, y + r + 1, 1);
    addRow(lR, lG, lB, lQ, y, -1);
  }

  return {
    touched: true,
    radius: r,
    meanVar: varCount ? varSum / varCount : 0,
  };
}
