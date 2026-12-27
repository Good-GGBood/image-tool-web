// 降噪：中值滤波（median filter）。零 DOM，只吃 RGBA 数组。
// 高 ISO 拍的照片、微信转存过几轮的图，满屏都是孤立亮点。锐化会把它们一起放大，
// 所以去噪必须排在锐化前面 —— 先去灰、再谈细节。
//
// 为什么用中值而不是均值：均值会把孤立噪点摊开成一片糊，中值直接把它当离群值扔掉，
// 边缘也不会被拉软（硬边一侧的像素永远占多数）。
//
// 越界用镜像补齐（reflect101），不用复制边缘。复制边缘等于承认"图外面还有一圈和边框一样
// 的像素"，硬边落在画面边上时中值会被那圈假像素推向一侧，边缘整体平移 r 个像素；
// 镜像不改变两侧的计数，边就留在原处，比窗口还小的图也不会被算成一整块。

export const DEFAULT = {
  // 默认必须是不动：这个对象是工作区的初始状态，写非零值等于给每张图偷偷糊一遍
  radius: 0, // 0 = 关闭；1 = 3×3，2 = 5×5，3 = 7×7
};

/** 半径上限。7×7 已经糊到看不清毛孔，再大就不是去噪是抹平。 */
export const MAX_RADIUS = 3;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** 镜像下标：-1 → 1、n → n-2，反复折叠直到落进 [0, n)。n = 1 时恒为 0。 */
function mirror(i, n) {
  if (n === 1) return 0;
  const period = n * 2 - 2;
  let k = i % period;
  if (k < 0) k += period;
  return k < n ? k : period - k;
}

// 单通道平面：每通道拷一份连续字节再算。
// 直接在 RGBA 上跑，每读一个采样要跨 4 字节跳，缓存命中率差一半以上；
// 平面化之后一个像素就是相邻字节，同样的算法快三倍左右。
let plane = null;
function planeBuffer(len) {
  if (!plane || plane.length < len) plane = new Uint8Array(len);
  return plane.subarray(0, len);
}

/**
 * 中值滤波。返回是否真的动过像素。
 *
 * 实现用滑动直方图：整行窗口每右移一格只出、入各一列（O(1)），
 * 中值指针只跟着挪几步，而不是每个像素都把 9/25/49 个值重新排序。
 * 三个通道分开跑 —— 中值不是线性运算，混着算会把颜色搬到别的像素头上。
 *
 * 读写必须分离：就地写的话，左边刚算完的像素会被当成右边的邻居，
 * 结果会一路累积成一条拖影。平面天然分离，算完再整块写回。
 *
 * @param {Uint8ClampedArray} data
 * @param {number} width
 * @param {number} height
 * @param {{radius?:number}} [opts]
 * @returns {boolean}
 */
export function medianDenoise(data, width, height, opts = {}) {
  const w = width | 0;
  const h = height | 0;
  const r = clamp(Math.round(opts.radius ?? DEFAULT.radius) || 0, 0, MAX_RADIUS);
  if (!r || w < 1 || h < 1) return false;

  const n = w * h;
  const src = planeBuffer(n); // 读
  const out = new Uint8Array(n); // 写：src 里还要读右邻居，不能就地
  const hist = new Uint32Array(256);
  const half = ((r * 2 + 1) ** 2) >> 1; // 窗口恒为 (2r+1)² 个采样（镜像补齐，不丢不漏）

  // 每一行窗口覆盖的起始下标只跟 y 有关，先算好，内层循环里只剩加法
  const rowStart = new Int32Array(h * (r * 2 + 1));
  for (let y = 0; y < h; y++) {
    const at = y * (r * 2 + 1);
    for (let dy = -r; dy <= r; dy++) rowStart[at + dy + r] = mirror(y + dy, h) * w;
  }
  // 横向每列的镜像下标同理
  const cols = new Int32Array(w + r * 2 + 1);
  for (let x = -r; x < w + r; x++) cols[x + r] = mirror(x, w);

  for (let c = 0; c < 3; c++) {
    const off = c;
    for (let i = 0, j = off; i < n; i++, j += 4) src[i] = data[j];

    for (let y = 0; y < h; y++) {
      hist.fill(0);
      const at = y * (r * 2 + 1);

      // 第一格窗口：x ∈ [-r, r]
      for (let dy = 0; dy <= r * 2; dy++) {
        const base = rowStart[at + dy];
        for (let dx = -r; dx <= r; dx++) hist[src[base + cols[dx + r]]]++;
      }

      let median = 0;
      let acc = hist[0];
      while (acc <= half && median < 255) acc += hist[++median];
      let below = acc - hist[median]; // 严格小于 median 的采样数
      out[y * w] = median;

      for (let x = 1; x < w; x++) {
        const drop = cols[x - 1 - r + r];
        const add = cols[x + r + r];
        for (let dy = 0; dy <= r * 2; dy++) {
          const base = rowStart[at + dy];
          const old = src[base + drop];
          const now = src[base + add];
          if (old !== now) {
            hist[old]--;
            hist[now]++;
            if (old < median) below--;
            if (now < median) below++;
          }
        }
        // 中值指针跟着窗口挪，多数时候一步都不用走
        while (below > half && median > 0) below -= hist[--median];
        while (below + hist[median] <= half && median < 255) below += hist[median++];
        out[y * w + x] = median;
      }
    }

    for (let i = 0, j = off; i < n; i++, j += 4) data[j] = out[i];
  }
  return true;
}
