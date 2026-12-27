/**
 * 梯形校正：把拍歪的矩形拉正。
 *
 * 拍建筑、翻拍文件、拍屏幕时相机没端平，画面里的矩形就变成了梯形 —— 竖线往一边倒，
 * 或者上下不等宽。修的办法是**反过来**：指定画面里那个梯形的四个角，
 * 把它映射成一个规规矩矩的矩形。
 *
 * 跟已有几项的边界（这是它存在的理由）：
 *   meshwarp    网格控制点，任意局部变形。它不保证直线还是直线 —— 把四个角掰到
 *               矩形的形状，边中间会弯。透视校正必须是**整幅一个射影变换**，
 *               直线变换后仍然是直线，这才是「校正」而不是「掰弯」。
 *   shape       裁成圆/星/心这些轮廓，是裁剪不是校正。
 *   fill        换长宽比，画面内容跟着拉伸，不改变透视关系。
 *   tilt        景深模糊，跟几何无关。
 *   liquify     局部推挤。
 *
 * 数学：把「源图里的四边形」映射到「输出矩形」，用**双线性逆映射**而不是
 * 求单应矩阵。原因：
 *   1) 单应矩阵要解 8×8 线性方程组，浮点误差会让直线微微弯；
 *   2) 双线性逆映射在四边形内是精确的 —— 对每个输出像素 (u,v)∈[0,1]²，
 *      源坐标就是四角按 (1-u)(1-v)、u(1-v)、(1-u)v、uv 加权求和。
 *      这个映射把矩形的四条边映到四边形的四条边，边是直线，够用。
 *   真正的射影变换（远处压缩更厉害）需要除以 w 分量，视觉上差别在极端梯形才看得出来。
 *
 * 反向映射的意义：遍历**输出**像素去源图取色，输出不会有空洞；
 * 反过来遍历源像素写输出，拉伸的地方会出现没写过的空隙。
 */

export const CORNERS = ["tl", "tr", "br", "bl"];

export const DEFAULT = {
  tl: 0, // 左上往内收多少（0–100，按画面短边折算）
  tr: 0,
  br: 0,
  bl: 0,
  top: 0, // 上边整体往内收（0–100）
  bottom: 0,
  left: 0,
  right: 0,
  rotate: 0, // 微调旋转（-15–15 度），手持拍摄常常还带一点歪
  keep: "stretch", // 输出尺寸策略：stretch 拉满 / crop 保比例
  edge: "clamp", // 采样越界怎么办：clamp 钳边 / transparent 透明
};

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const num = (v, fb) => {
  if (v === "" || v === null || v === undefined) return fb;
  const n = Number(v);
  return Number.isFinite(n) ? n : fb;
};

export function normalize(opts) {
  const o = opts ?? {};
  const out = {};
  for (const k of ["tl", "tr", "br", "bl", "top", "bottom", "left", "right"]) {
    out[k] = clamp(num(o[k], DEFAULT[k]), -50, 50);
  }
  out.rotate = clamp(num(o.rotate, DEFAULT.rotate), -15, 15);
  out.keep = o.keep === "crop" ? "crop" : "stretch";
  out.edge = o.edge === "transparent" ? "transparent" : "clamp";
  return out;
}

export function isIdentity(opts) {
  const o = normalize(opts);
  for (const k of ["tl", "tr", "br", "bl", "top", "bottom", "left", "right", "rotate"]) {
    if (o[k] !== 0) return false;
  }
  return true;
}

/**
 * 四角点在源图里的坐标（像素）。
 *
 * 八个滑杆的语义分开：
 *   角滑杆（tl/tr/br/bl）  只动那一个角，用来修「一个角塌下去」的情况
 *   边滑杆（top/bottom/left/right）动整条边，用来修「上窄下宽」这种
 *
 * 收进去的量按**短边**折算 —— 按长边算的话，横图和竖图的手感会差一倍。
 */
export function cornersOf(width, height, opts) {
  const o = normalize(opts);
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const unit = Math.min(w, h) * 0.01; // 1% 短边

  // 边滑杆：整条边往内收，两个角一起动
  const insT = o.top * unit;
  const insB = o.bottom * unit;
  const insL = o.left * unit;
  const insR = o.right * unit;

  // 角滑杆：只动那一个角，x 和 y 各收一份。
  // 跟边滑杆**相加**，不是各算一半 —— 第一版把角的量摊进边里再补一次，
  // 结果同一份位移被算了两次，滑杆拖 10 会走出 15 的效果。
  const tlX = insL + o.tl * unit;
  const tlY = insT + o.tl * unit;
  const trX = w - insR - o.tr * unit;
  const trY = insT + o.tr * unit;
  const brX = w - insR - o.br * unit;
  const brY = h - insB - o.br * unit;
  const blX = insL + o.bl * unit;
  const blY = h - insB - o.bl * unit;

  return {
    tl: { x: tlX, y: tlY },
    tr: { x: trX, y: trY },
    br: { x: brX, y: brY },
    bl: { x: blX, y: blY },
  };
}

/** 四边形是否还是个正经四边形（没有自交、没有退化成线）。 */
export function isDegenerate(c) {
  const area = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (r.x - p.x) * (q.y - p.y);
  const a1 = area(c.tl, c.tr, c.br);
  const a2 = area(c.tl, c.br, c.bl);
  const a3 = area(c.tl, c.tr, c.bl);
  const a4 = area(c.tr, c.br, c.bl);
  // 对角线两侧符号必须一致，否则自交
  if (Math.sign(a1) !== Math.sign(a2) || a1 === 0 || a2 === 0) return true;
  if (Math.sign(a3) !== Math.sign(a4) || a3 === 0 || a4 === 0) return true;
  return false;
}

/**
 * 输出尺寸。
 *
 * stretch：按校正后四边形的平均边长给，画面铺满，比例可能变
 * crop   ：保持原图比例，宁可裁掉一点
 */
/**
 * 输出尺寸 —— **恒等于输入尺寸**。
 *
 * 第一版让输出跟着校正后的四边形变（上边收 30% 高度就从 60 变成 42），
 * 结果接不进管线：`pipeline.js` 的 `px` 链是 `(d, w, h) => 原地改 d`，
 * 尺寸是固定的，所有 100 多个效果都不改画布大小。
 * 想改尺寸要走 `state.resize`，那是另一套东西。
 *
 * 所以这里保持原尺寸，靠 `keep` 决定内容怎么铺：
 *   stretch  校正后的四边形铺满整个画布，比例可能变
 *   crop     按原比例铺，多出来的边被裁掉（内容居中）
 */
export function outputSize(width, height) {
  return { width: Math.max(1, Math.floor(width)), height: Math.max(1, Math.floor(height)) };
}

/** 双线性采样，越界按 edge 策略处理。 */
function sampleAt(data, w, h, fx, fy, edge, out) {
  // 越界的判据是「出了画面」，不是「出了最后一个像素的中心」。
  //
  // 双线性采样在 w-1 和 w 之间是合法的：x0 = w-1，x1 会被钳到 w-1，
  // 等于只取最后一个像素。所以 fx 落在 [w-1, w) 这段是正常的边缘，不是越界。
  // 第一版写成 fx > w - 1 就算越界，结果最右一列（sx = 79.5，w = 80）整列变透明。
  const EPS = 1e-3;
  if (fx < -EPS || fy < -EPS || fx > w - 1 + 1 - EPS || fy > h - 1 + 1 - EPS) {
    if (edge === "transparent") {
      out[0] = 0;
      out[1] = 0;
      out[2] = 0;
      out[3] = 0;
      return;
    }
    fx = clamp(fx, 0, w - 1);
    fy = clamp(fy, 0, h - 1);
  }
  const x0 = clamp(Math.floor(fx), 0, w - 1);
  const y0 = clamp(Math.floor(fy), 0, h - 1);
  const x1 = clamp(x0 + 1, 0, w - 1);
  const y1 = clamp(y0 + 1, 0, h - 1);
  const tx = fx - x0;
  const ty = fy - y0;
  const i00 = (y0 * w + x0) * 4;
  const i10 = (y0 * w + x1) * 4;
  const i01 = (y1 * w + x0) * 4;
  const i11 = (y1 * w + x1) * 4;
  for (let k = 0; k < 4; k++) {
    const a = data[i00 + k] * (1 - tx) + data[i10 + k] * tx;
    const b = data[i01 + k] * (1 - tx) + data[i11 + k] * tx;
    out[k] = a * (1 - ty) + b * ty;
  }
}

/**
 * 一次算完，返回新数组。
 *
 * @param {Uint8ClampedArray} data 源像素
 * @param {number} width 源宽
 * @param {number} height 源高
 * @param {object} opts
 * @param {{width:number,height:number}} [outSize] 输出尺寸，不给就按 outputSize 算
 */
export function keystone(data, width, height, opts, outSize) {
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const o = normalize(opts);
  const size = outSize ?? outputSize(w, h);
  const ow = Math.max(1, Math.round(size.width));
  const oh = Math.max(1, Math.round(size.height));

  const out = new Uint8ClampedArray(ow * oh * 4);
  if (!data || data.length < w * h * 4) return out;

  // 不动就复制一份，保持「返回新数组」的一致行为
  if (isIdentity(o) && ow === w && oh === h) {
    out.set(data);
    return out;
  }

  const c = cornersOf(w, h, o);
  const degenerate = isDegenerate(c);
  // 退化（用户把角拖交叉了）就退化成原图，别输出一片黑
  if (degenerate) {
    out.set(data.subarray(0, Math.min(data.length, out.length)));
    return out;
  }

  // crop：按校正后四边形的宽高比铺，不够的地方钳边（内容居中，边上被拉一点）
  // stretch：直接铺满，比例变了但内容全在
  const sk = skewOf(w, h, o);
  let scaleU = 1;
  let scaleV = 1;
  if (o.keep === "crop" && sk.avgW > 0 && sk.avgH > 0) {
    const outAspect = ow / oh;
    const quadAspect = sk.avgW / sk.avgH;
    // 四边形比画布更宽 → 横向只取中间一段；更窄 → 纵向只取中间一段
    if (quadAspect > outAspect) scaleU = outAspect / quadAspect;
    else if (quadAspect < outAspect) scaleV = quadAspect / outAspect;
  }

  const rad = (o.rotate * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  // 旋转绕输出中心
  const cx = (ow - 1) / 2;
  const cy = (oh - 1) / 2;
  const halfW = Math.max(1, ow / 2);
  const halfH = Math.max(1, oh / 2);

  const px = [0, 0, 0, 0];
  for (let y = 0; y < oh; y++) {
    // 先把输出坐标归一到 [-1,1]，转完再回到 [0,1] 做双线性
    const ny = (y - cy) / halfH;
    for (let x = 0; x < ow; x++) {
      const nx = (x - cx) / halfW;

      // 反向旋转：输出要转 +rotate，取源时就转 -rotate
      let u = nx * cos + ny * sin;
      let v = -nx * sin + ny * cos;

      u = (u * scaleU + 1) / 2;
      v = (v * scaleV + 1) / 2;

      // 四角双线性
      const w00 = (1 - u) * (1 - v);
      const w10 = u * (1 - v);
      const w01 = (1 - u) * v;
      const w11 = u * v;
      const sx = c.tl.x * w00 + c.tr.x * w10 + c.bl.x * w01 + c.br.x * w11;
      const sy = c.tl.y * w00 + c.tr.y * w10 + c.bl.y * w01 + c.br.y * w11;

      sampleAt(data, w, h, sx, sy, o.edge, px);
      const j = (y * ow + x) * 4;
      out[j] = px[0];
      out[j + 1] = px[1];
      out[j + 2] = px[2];
      out[j + 3] = px[3];
    }
  }
  return out;
}

/**
 * 量一下校正后的形状。
 *
 * 第一版报了 `vRatio = leftLen / rightLen` 和 `hRatio = topLen / botLen`，
 * 然后拿它们说「歪了多少」—— 这是错的：
 *   - 收 top 的时候，上下边长度都没变（还是原宽），左右边一起变短，
 *     所以 vRatio 恒等于 1，看起来像没歪，实际上画面已经被切掉一条了；
 *   - 真正的梯形是「上边比下边短」，那要让左右两条边**不等长**才出现。
 *
 * 所以这里只报**事实**：四条边各多长、平均宽高比是多少。要不要说「歪了」
 * 由面板决定，别在核心里编一个语义可疑的百分比。
 */
export function skewOf(width, height, opts) {
  const c = cornersOf(width, height, opts);
  const topLen = Math.hypot(c.tr.x - c.tl.x, c.tr.y - c.tl.y);
  const botLen = Math.hypot(c.br.x - c.bl.x, c.br.y - c.bl.y);
  const leftLen = Math.hypot(c.bl.x - c.tl.x, c.bl.y - c.tl.y);
  const rightLen = Math.hypot(c.br.x - c.tr.x, c.br.y - c.tr.y);
  const avgW = (topLen + botLen) / 2;
  const avgH = (leftLen + rightLen) / 2;
  return {
    topLen,
    botLen,
    leftLen,
    rightLen,
    // 上下两条边不等长 = 左右两侧往里倒（常见的「仰拍」
    sideSkew: Math.abs(topLen - botLen),
    // 左右两条边不等长 = 上下往里倒
    topSkew: Math.abs(leftLen - rightLen),
    aspect: avgH > 0 ? avgW / avgH : 0,
    avgW,
    avgH,
  };
}

export function describe(opts) {
  const o = normalize(opts);
  if (isIdentity(o)) return "还没校正 —— 画面保持原样";
  const parts = [];
  if (o.top) parts.push(`上边收 ${o.top}%`);
  if (o.bottom) parts.push(`下边收 ${o.bottom}%`);
  if (o.left) parts.push(`左边收 ${o.left}%`);
  if (o.right) parts.push(`右边收 ${o.right}%`);
  for (const k of CORNERS) {
    if (o[k]) parts.push(`${k.toUpperCase()} 角 ${o[k]}%`);
  }
  if (o.rotate) parts.push(`旋转 ${o.rotate}°`);
  return parts.length ? `已校正：${parts.join("、")}` : "还没校正 —— 画面保持原样";
}
