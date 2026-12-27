// 锐化与柔化：反锐化掩模（unsharp mask）。零 DOM，只吃 RGBA 数组。
// 调色面板只管明暗与色彩曲线，管不到"细节"——这里补的就是细节。

export const DEFAULT = {
  // 默认必须是不动：这个对象是工作区的初始状态，写非零值等于给每张图偷偷加锐化
  amount: 0, // 强度百分比：正数锐化，负数柔化
  radius: 1, // 模糊半径（像素），越大影响的边缘越宽
  threshold: 0, // 差值小于这个数就不动，用来避免把噪点也锐化出来
};

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/**
 * 沿一个方向做滑动窗口均值模糊。src/dst 都是完整 RGBA 缓冲（长度 4×w×h）。
 * 横竖两条路径分开写：走一个 line×i→下标 的闭包，每次访问都要多一次函数调用，
 * 300 万像素要走两千万次 —— 实测展开后快一倍。
 * 越界按最近的边缘像素补齐 —— 否则图片边界会被当成一条"边"去锐化。
 * alpha 不参与：反锐化只读 RGB，算第四通道是白干 25% 的活。
 */
function blurAxis(src, dst, width, height, radius, horizontal) {
  const win = radius * 2 + 1;

  if (horizontal) {
    for (let y = 0; y < height; y++) {
      const row = y * width;
      for (let ch = 0; ch < 3; ch++) {
        let sum = 0;
        for (let i = -radius; i <= radius; i++) sum += src[(row + clamp(i, 0, width - 1)) * 4 + ch];
        for (let x = 0; x < width; x++) {
          dst[(row + x) * 4 + ch] = sum / win;
          const add = clamp(x + radius + 1, 0, width - 1);
          const sub = clamp(x - radius, 0, width - 1);
          sum += src[(row + add) * 4 + ch] - src[(row + sub) * 4 + ch];
        }
      }
    }
    return;
  }

  const stride = width * 4;
  for (let x = 0; x < width; x++) {
    const col = x * 4;
    for (let ch = 0; ch < 3; ch++) {
      let sum = 0;
      for (let i = -radius; i <= radius; i++) sum += src[clamp(i, 0, height - 1) * stride + col + ch];
      for (let y = 0; y < height; y++) {
        dst[y * stride + col + ch] = sum / win;
        const add = clamp(y + radius + 1, 0, height - 1);
        const sub = clamp(y - radius, 0, height - 1);
        sum += src[add * stride + col + ch] - src[sub * stride + col + ch];
      }
    }
  }
}

// 两块中间缓冲按需扩、用完留着下次用：300 万像素各要 48MB。
// 预览拖一次滑杆就重算一遍，每次新建等于让 GC 追着跑。
// 缓冲是模块级共享的，所以 blurTo 的返回值只能当场用完 —— 要长期持有就走 boxBlur，它负责拷一份。
let scratch = null;
let scratchOut = null;

function buffer(current, len) {
  if (!current || current.length < len) return new Float32Array(len);
  return current;
}

function blurTo(data, width, height, radius) {
  const r = Math.max(1, Math.round(radius));
  scratch = buffer(scratch, data.length);
  scratchOut = buffer(scratchOut, data.length);
  const tmp = scratch.subarray(0, data.length);
  const out = scratchOut.subarray(0, data.length);
  blurAxis(data, tmp, width, height, r, true);
  blurAxis(tmp, out, width, height, r, false);
  return out;
}

/**
 * 两趟可分离盒式模糊：线性耗时，与半径无关地稳定（300 万像素约 0.2 秒）。
 * 返回的数组每次新建，可以直接持有；alpha 通道不参与计算，值为 0。
 */
export function boxBlur(data, width, height, radius = 1) {
  return new Float32Array(blurTo(data, width, height, radius));
}

/**
 * 就地反锐化：out = src + amount × (src - blur(src))。
 * amount 为负时这个式子自动变成柔化，不用另写一条路径。
 * @param {Uint8ClampedArray} data RGBA
 * @returns {boolean} 是否真的改了像素
 */
export function unsharp(data, width, height, opts = {}) {
  const o = { ...DEFAULT, ...opts };
  const amount = Number(o.amount) || 0;
  if (!amount || width < 1 || height < 1) return false;

  const k = amount / 100;
  const threshold = Math.max(0, Number(o.threshold) || 0);
  const blurred = blurTo(data, width, height, o.radius);

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    for (let ch = 0; ch < 3; ch++) {
      const diff = data[i + ch] - blurred[i + ch];
      // 差值太小的是平坦区和噪点，动了只会更脏
      if (Math.abs(diff) < threshold) continue;
      data[i + ch] = clamp(data[i + ch] + diff * k, 0, 255);
    }
  }
  return true;
}
