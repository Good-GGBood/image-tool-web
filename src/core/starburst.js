// 星芒：镜头前的十字滤镜（cross screen）那种效果 —— 画面里每一个亮点都甩出几道细线。
//
// 它的成因和光圈叶片有关：滤镜玻璃上刻了一圈细槽，光线过槽时被衍射成一条条垂直的射线；
// 叶片是偶数就成对抵消、留下与叶片数相同的芒，是奇数就翻倍。所以芒的数量、方向、
// 长短都是可以调的参数，不是随便画的装饰。
//
// 和光晕（glow）不一样：光晕是把亮部揉开叠回去，出来是一团圆晕，没有方向；
// 星芒是沿固定角度射出去的细长线，长度跟画面比例走，不是模糊半径。
//
// 零 DOM：只吃 {data,width,height}。做法是把亮点先挑成一张稀疏的点表，
// 再从每个点沿 N 个方向甩线累加到一张亮度平面上 —— 只算真正亮的地方，不逐像素扫全图。

export const DEFAULT = {
  // amount 0 表示不动：这个对象会进工作区初始状态，写非零等于每张图都被甩一遍
  amount: 0, // 芒的强度（0–100）
  spikes: 6, // 芒的条数（3–12）
  length: 42, // 芒有多长（0–100，按短边折算）
  threshold: 80, // 多亮才算亮点（0–100）
  rotate: 0, // 整体转多少度（0–179）
};

export const MIN_SPIKES = 3;
export const MAX_SPIKES = 12;
export const MIN_THRESHOLD = 40;
export const MAX_THRESHOLD = 99;
// 沿芒走的步长（像素）。必须小于 1：步子迈 2 像素时，沿轴向的芒会漏掉一半像素，
// 出来是虚线（0°/90° 最明显，斜着的时候反而看不出来）。
const STEP_PX = 0.5;
// 亮点表最多留这么多个点，超了按亮度高的优先（一张星空图会有几万个亮点）
const MAX_SOURCES = 4000;
// 一块同亮平台最多占画面这么多。超过就不是高光而是天空/白墙，
// 那种大块面上甩一条贯穿画面的芒非常假；真高光在画面里总是很小一块。
const MAX_FACE_RATIO = 0.02;

export const PRESETS = [
  { key: "none", label: "不甩", amount: 0, spikes: 6, length: 42, threshold: 80, rotate: 0 },
  { key: "cross", label: "十字滤镜", amount: 55, spikes: 4, length: 48, threshold: 82, rotate: 0 },
  { key: "star", label: "六芒", amount: 62, spikes: 6, length: 56, threshold: 80, rotate: 0 },
  { key: "sun", label: "太阳星芒", amount: 74, spikes: 8, length: 74, threshold: 74, rotate: 22 },
  { key: "subtle", label: "轻轻一点", amount: 34, spikes: 4, length: 26, threshold: 90, rotate: 0 },
];

function num(v, fallback) {
  // null / undefined / "" 都算"没给"：Number(null) 与 Number("") 都是 0，
  // 不挡住的话"字段缺了"会被当成"给了 0"，强度直接被关掉
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

export function normalize(opts) {
  const o = opts ?? {};
  const raw = Math.round(num(o.rotate, DEFAULT.rotate));
  return {
    amount: clamp(Math.round(num(o.amount, DEFAULT.amount)), 0, 100),
    spikes: clamp(Math.round(num(o.spikes, DEFAULT.spikes)), MIN_SPIKES, MAX_SPIKES),
    length: clamp(Math.round(num(o.length, DEFAULT.length)), 0, 100),
    threshold: clamp(Math.round(num(o.threshold, DEFAULT.threshold)), MIN_THRESHOLD, MAX_THRESHOLD),
    rotate: ((raw % 180) + 180) % 180,
  };
}

export function isIdentity(opts) {
  if (!opts) return true;
  const o = normalize(opts);
  // 长度归零等于不出芒：光点自己还在，但没有射线，看不出区别
  return o.amount <= 0 || o.length <= 0;
}

export function presetOf(key) {
  const p = PRESETS.find((x) => x.key === key);
  return p ? { ...p } : null;
}

/** 芒有多长（像素）：按短边折算，横图竖图看起来一样长 */
export function reachOf(length, width, height) {
  return (normalize({ length }).length / 100) * Math.min(width, height) * 0.62;
}

/** 每道芒的方向（弧度），从 rotate 起均匀铺开 */
export function anglesOf(spikes, rotate) {
  const n = clamp(Math.round(spikes), MIN_SPIKES, MAX_SPIKES);
  const base = (rotate * Math.PI) / 180;
  const out = [];
  for (let i = 0; i < n; i++) out.push(base + (i * Math.PI * 2) / n);
  return out;
}

/**
 * 挑亮点：把图缩到工作尺寸，按亮度阈值找局部亮点，按亮度排序截断。
 * 只留点表（x/y/亮度/颜色），后面甩线只走这些点。
 */
function collectSources(data, width, height, threshold, stride) {
  // stride 是「一格几个像素」，不是「缩成几分之一」。写反了整幅只剩一个格，
  // 亮点表里最多 1 个点 —— 表现是四个分散亮点只甩出一处芒，还不报错。
  const sw = Math.max(1, Math.round(stride));
  const sh = sw;
  const ww = Math.max(1, Math.ceil(width / sw));
  const wh = Math.max(1, Math.ceil(height / sh));
  // 缩图时取格内最大值而不是平均：一个 1 像素的高光平均下去就没了，
  // 而现实里正是这种小高光才会甩芒。同时记住最亮那颗的实际像素位置，
  // 甩线要从真像素出发，不能从格中心出发，否则 2 倍降采样时芒会跳到奇数/偶数格上。
  const luma = new Float32Array(ww * wh);
  const at = new Int32Array(ww * wh);
  const cols = new Float32Array(ww * wh * 3);
  for (let y = 0; y < wh; y++) {
    for (let x = 0; x < ww; x++) {
      let best = -1;
      let bi = -1;
      for (let sy = 0; sy < sh; sy++) {
        const py = y * sh + sy;
        if (py >= height) break;
        for (let sx = 0; sx < sw; sx++) {
          const px = x * sw + sx;
          if (px >= width) break;
          const i = (py * width + px) * 4;
          if (data[i + 3] === 0) continue;
          const l = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
          if (l > best) {
            best = l;
            bi = i;
          }
        }
      }
      const idx = y * ww + x;
      luma[idx] = best < 0 ? 0 : best;
      at[idx] = bi;
      if (bi >= 0) {
        cols[idx * 3] = data[bi];
        cols[idx * 3 + 1] = data[bi + 1];
        cols[idx * 3 + 2] = data[bi + 2];
      }
    }
  }

  const cut = (threshold / 100) * 255;
  const span = Math.max(1, 255 - cut);
  const out = [];
  const queue = new Int32Array(ww * wh);
  // 走平台时必须记「这一格来过了」。不记的话相邻两格会互相把对方塞回队列，
  // 一路把整幅网格都算进来 —— 重心被拉到画面正中，横竖两道芒全糊在中间。
  const stamp = new Int32Array(ww * wh);
  let round = 0;
  for (let y = 0; y < wh; y++) {
    for (let x = 0; x < ww; x++) {
      const idx = y * ww + x;
      const l = luma[idx];
      if (l < cut) continue;
      // 局部极大值才算亮点：一片亮天空不该每条都甩芒，只甩最亮的那些点。
      // 相等也算极大 —— 一个高光在缩图里往往是一小片同样亮的平台，
      // 按「必须比四邻都亮」判，平台内部整片被排除，一颗亮点都选不上，一条芒也甩不出来。
      const lx = x > 0 ? luma[idx - 1] : -1;
      const rx = x < ww - 1 ? luma[idx + 1] : -1;
      const uy = y > 0 ? luma[idx - ww] : -1;
      const dy = y < wh - 1 ? luma[idx + ww] : -1;
      if (l < lx || l < rx || l < uy || l < dy) continue;
      // 平台上只留最左上那一格，不然一片 3×3 高光会甩出九条芒。
      if ((y > 0 && luma[idx - ww] === l) || (x > 0 && luma[idx - 1] === l)) continue;
      // 从这一格出发把整块同亮的平台走一遍：
      // ① 量它有没有更暗的邻格 —— 整片同亮的天空没有，不该甩芒；真实高光一定有暗边围着。
      // ② 顺便求平台重心 —— 芒要从高光的中心往外射，不能从平台最左上那格射，
      //    否则一条横芒会整体偏出高光半径那么多，看着像贴歪了。
      let head = 0;
      let tail = 0;
      let edge = false;
      let sumX = 0;
      let sumY = 0;
      let cnt = 0;
      const mark = ++round;
      stamp[idx] = mark;
      queue[tail++] = idx;
      while (head < tail) {
        const cur = queue[head++];
        // 重心按「格内最亮那颗真像素」算，不按格子中点算：
        // 格子中点在 stride=2 时是 x+0.5，四舍五入后整条芒平移一像素，对着光点看就是歪的；
        // 而格内最亮那颗本身就是高光的一部分，平摊下来正好落在高光中心。
        const bi2 = at[cur];
        if (bi2 >= 0) {
          sumX += (bi2 >> 2) % width;
          sumY += ((bi2 >> 2) / width) | 0;
          cnt++;
        }
        const cx = cur % ww;
        const cy = (cur / ww) | 0;
        for (let k2 = 0; k2 < 4; k2++) {
          const n = k2 === 0 ? (cx > 0 ? cur - 1 : -1) : k2 === 1 ? (cx < ww - 1 ? cur + 1 : -1) : k2 === 2 ? (cy > 0 ? cur - ww : -1) : cy < wh - 1 ? cur + ww : -1;
          if (n < 0) continue;
          if (luma[n] < l) edge = true;
          else if (stamp[n] !== mark && tail < queue.length) {
            stamp[n] = mark;
            queue[tail++] = n;
          }
        }
      }
      // 一片同亮的平台整块参与（高光在缩图里本来就是一小块）；
      // 但占画面太大的不算高光 —— 亮天空压着暗地面时天空也是一整块，
      // 它「有更暗的邻格」，不挡住的话会从画面正中甩出一条巨大的芒。
      if (!edge || cnt < 1) continue;
      if (cnt * sw * sh > width * height * MAX_FACE_RATIO) continue;
      const k = clamp((l - cut) / span, 0, 1);
      out.push({
        // 重心取最近像素：平台重心是小数，直接取整会在平台边缘落半像素外，
        // 芒的起点就偏出高光本身。
        x: Math.round(sumX / cnt),
        y: Math.round(sumY / cnt),
        k: k * k, // 平方收一下：勉强过线的点几乎不出芒
        r: cols[idx * 3],
        g: cols[idx * 3 + 1],
        b: cols[idx * 3 + 2],
      });
    }
  }
  out.sort((a, b) => b.k - a.k);
  if (out.length > MAX_SOURCES) out.length = MAX_SOURCES;
  return out;
}

/**
 * 整幅甩芒。
 * @returns {{touched:boolean, sources:number, reach:number}}
 */
export function starburst(data, width, height, opts) {
  const o = normalize(opts);
  if (isIdentity(o) || width < 1 || height < 1) {
    return { touched: false, sources: 0, reach: 0 };
  }
  const short = Math.min(width, height);
  const reach = reachOf(o.length, width, height);
  // 工作尺寸：芒本身是长而软的线，在半分辨率上算完放大回来没人看得出来，
  // 但点表与甩线的代价直接降到四分之一
  const work = reach > short * 0.35 ? 2 : 1;
  const sources = collectSources(data, width, height, o.threshold, work);
  if (!sources.length) return { touched: false, sources: 0, reach: 0 };

  const angles = anglesOf(o.spikes, o.rotate);
  // 沿芒走多少步：每步走 STEP_PX 个像素。步子必须小于 1 像素，
  // 否则沿轴向的芒会漏掉一半像素，成一条虚线（0°/90° 时最明显）。
  const total = Math.max(1, reach);
  const steps = Math.max(2, Math.round(total / STEP_PX));
  const kAmount = o.amount / 100;
  // 每道芒的峰值亮度：强度拉满时白点的芒应该是白的，所以按 255 折算
  const peak = 255 * kAmount * 0.85;

  for (const s of sources) {
    const strength = peak * s.k;
    if (strength < 1) continue;
    for (const a of angles) {
      const ux = Math.cos(a);
      const uy = Math.sin(a);
      for (let dir = -1; dir <= 1; dir += 2) {
        // 沿芒走的是整数像素距离，方向单独乘 ±1：
        // 先算偏离再定方向，两头才能严格对称（否则 +0.5 与 −0.5 四舍五入到不同格，
        // 实测左右两侧差一个像素，对称性测试直接红）。
        let lastPx = -1e9;
        let lastPy = -1e9;
        for (let i = 1; i <= steps; i++) {
          const step = Math.round(i * STEP_PX);
          const px = s.x + Math.round(step * ux) * dir;
          const py = s.y + Math.round(step * uy) * dir;
          if (px < 0 || py < 0 || px >= width || py >= height) break;
          if (px === lastPx && py === lastPy) continue;
          lastPx = px;
          lastPy = py;
          const t = (step * STEP_PX) / total;
          // 衰减用 (1-t)² 再乘一个前段压低：芒根最亮，越远越散
          const w = strength * (1 - t) * (1 - t) * (0.35 + 0.65 * (1 - t));
          if (w < 0.5) continue;
          const idx = (py * width + px) * 4;
          if (data[idx + 3] === 0) continue;
          // 加到 255 就停：芒是光，不是颜料，不该把亮点周围烧成一片死白
          data[idx] = Math.min(255, data[idx] + w * (0.55 + (s.r / 255) * 0.45));
          data[idx + 1] = Math.min(255, data[idx + 1] + w * (0.55 + (s.g / 255) * 0.45));
          data[idx + 2] = Math.min(255, data[idx + 2] + w * (0.55 + (s.b / 255) * 0.45));
        }
      }
    }
  }
  return { touched: true, sources: sources.length, reach: Math.round(reach) };
}
