/**
 * 样机：把画面放进一台设备的屏幕里 —— 手机、平板、浏览器窗口、笔记本。
 *
 * 和「装裱」「圆角卡片」不是一回事：那两个加的是纸与框，画面是「被装进去的照片」；
 * 这里画面就是屏幕本身，外壳、刘海、地址栏、底座全是围着它长出来的。
 * 和「等距投影」也不是一回事：那边是把整幅画面斜放到台面上，这边设备永远正对着看。
 *
 * 三条必须成立：
 * 1. 屏幕的长宽比就是这张图的长宽比 —— 不裁剪、不拉伸。所以塞一张横图会得到一台
 *    横着的手机，这是对的；真按手机的固定比例去装，横图就得裁掉两端，那等于偷偷
 *    帮你重新构图了。
 * 2. 外壳、刘海、底座的高度全部由「边框粗细」派生，不写死像素 —— 边框拉到 0
 *    就什么都不剩，拉到很粗整个设备等比例变厚（跟装裱「留白按短边」同一个道理）。
 * 3. 刘海、指示灯、地址栏都画在屏幕之上（后画），跟卷角一样属于「盖在上面」的东西。
 *
 * 零 DOM 依赖：只用 Canvas2D 接口。
 */

export const DEVICES = [
  ["phone", "手机"],
  ["tablet", "平板"],
  ["browser", "浏览器窗口"],
  ["laptop", "笔记本"],
];

export const DEFAULT = {
  device: "phone",
  bezel: 22,
  radius: 34,
  pad: 8,
  body: "#1c1f26",
  glare: 30,
  shadow: 44,
};

export const MIN_BEZEL = 0;
export const MAX_BEZEL = 60;
export const MIN_RADIUS = 0;
export const MAX_RADIUS = 100;
export const MIN_PAD = 0;
export const MAX_PAD = 30;
export const MAX_GLARE = 100;
export const MAX_SHADOW = 100;

/** 屏幕玻璃的反光最多压到这么白 —— 再高就看不见画面了 */
const GLARE_MAX = 0.26;

/** 投影浓度上限，跟圆角卡片、拼贴保持同一档手感 */
const SHADOW_MAX = 0.5;

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function round1(v) {
  return Math.round(v * 10) / 10;
}

export function normalize(opts) {
  const src = opts && typeof opts === "object" ? opts : {};
  const device = DEVICES.some(([key]) => key === src.device) ? src.device : DEFAULT.device;
  return {
    device,
    bezel: round1(clamp(num(src.bezel, DEFAULT.bezel), MIN_BEZEL, MAX_BEZEL)),
    radius: round1(clamp(num(src.radius, DEFAULT.radius), MIN_RADIUS, MAX_RADIUS)),
    pad: round1(clamp(num(src.pad, DEFAULT.pad), MIN_PAD, MAX_PAD)),
    body: typeof src.body === "string" && src.body ? src.body : DEFAULT.body,
    glare: Math.round(clamp(num(src.glare, DEFAULT.glare), 0, MAX_GLARE)),
    shadow: Math.round(clamp(num(src.shadow, DEFAULT.shadow), 0, MAX_SHADOW)),
  };
}

/** 什么都没画的时候（边框、留白、反光、投影全关）输出就是原图 */
export function isIdentity(opts) {
  const o = normalize(opts);
  return o.bezel <= 0 && o.pad <= 0 && o.glare <= 0 && o.shadow <= 0;
}

/**
 * 算输出多大、屏幕在哪。
 *
 * 所有尺寸都从「短边 × 比例」派生：同一个边框数字，横图和竖图看到的壳一样厚。
 * 浏览器多一条标题栏，笔记本多一截底座 —— 这两样也按边框派生，边框拉到 0 时
 * 它们跟着消失，不会留下一条光秃秃的横杠。
 */
export function geomOf(width, height, opts) {
  const o = normalize(opts);
  const base = Math.min(width, height);
  const bezel = Math.round((base * o.bezel) / 100);
  const radius = Math.round((base * o.radius) / 100);
  const bar = o.device === "browser" ? Math.round(bezel * 2.6) : 0;
  const baseH = o.device === "laptop" ? Math.round(bezel * 2) : 0;
  const baseSide = o.device === "laptop" ? Math.round(bezel * 1.7) : 0;
  const pad = Math.max(Math.round((base * o.pad) / 100), baseSide);

  const lidW = width + bezel * 2;
  const lidH = height + bezel * 2 + bar;
  const x = pad + baseSide;
  const y = pad;

  return {
    device: o.device,
    bezel,
    radius,
    pad,
    bar,
    baseH,
    baseSide,
    width: lidW + pad * 2,
    height: lidH + baseH + pad * 2,
    /** 外壳（含标题栏，不含底座） */
    shell: { x, y, w: lidW, h: lidH },
    /** 屏幕 —— 就是这张图本身，长宽比一比一 */
    screen: { x: x + bezel, y: y + bezel + bar, w: width, h: height },
    /** 笔记本的底座，别的设备是空的 */
    base: baseH > 0 ? { x: pad, y: y + lidH, w: lidW + baseSide * 2, h: baseH } : null,
  };
}

export function mockupSize(width, height, opts) {
  const g = geomOf(width, height, opts);
  return { width: g.width, height: g.height };
}

/* ---------- 画图 ---------- */

function roundRectPath(ctx, x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, Math.min(w, h) / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/** 屏幕那一块也要圆角，但半径比外壳小 —— 否则大圆角手机会把画面四角咬掉一大块 */
function screenRadius(radius, bezel) {
  return Math.max(0, radius - bezel * 0.55);
}

function paintShell(ctx, g, k, o) {
  roundRectPath(ctx, g.shell.x * k, g.shell.y * k, g.shell.w * k, g.shell.h * k, g.radius * k);
  ctx.fillStyle = o.body;
  ctx.fill();
}

function paintGlare(ctx, g, k, o) {
  if (o.glare <= 0) return;
  const s = g.screen;
  const x = s.x * k;
  const y = s.y * k;
  const w = s.w * k;
  const h = s.h * k;
  const grad = ctx.createLinearGradient(x, y, x + w * 0.75, y + h);
  const peak = (o.glare / 100) * GLARE_MAX;
  grad.addColorStop(0, `rgba(255,255,255,${peak})`);
  grad.addColorStop(0.42, `rgba(255,255,255,${peak * 0.35})`);
  grad.addColorStop(1, "rgba(255,255,255,0)");
  ctx.save();
  roundRectPath(ctx, x, y, w, h, screenRadius(g.radius, g.bezel) * k);
  ctx.clip();
  ctx.fillStyle = grad;
  ctx.fillRect(x, y, w, h);
  ctx.restore();
}

function paintPhoneMarks(ctx, g, k) {
  const b = g.bezel * k;
  if (b < 3) return;
  // 灵动岛：屏幕正上方一块圆角黑条
  const islandW = Math.min(g.screen.w * k * 0.42, b * 2.4);
  const islandH = Math.max(2, b * 0.62);
  const cx = (g.screen.x + g.screen.w / 2) * k;
  const top = g.screen.y * k + b * 0.5;
  roundRectPath(ctx, cx - islandW / 2, top, islandW, islandH, islandH / 2);
  ctx.fillStyle = "#05070a";
  ctx.fill();

  // 底部手势条
  const barW = Math.min(g.screen.w * k * 0.34, b * 3.2);
  const barH = Math.max(1.5, b * 0.18);
  const barY = (g.screen.y + g.screen.h) * k - b * 0.42 - barH;
  roundRectPath(ctx, cx - barW / 2, barY, barW, barH, barH / 2);
  ctx.fillStyle = "rgba(255,255,255,0.62)";
  ctx.fill();
}

function paintTabletMarks(ctx, g, k) {
  const b = g.bezel * k;
  if (b < 3) return;
  // 平板的摄像头：一个贴在上边框里的小圆
  const r = Math.max(1, b * 0.1);
  const cx = (g.screen.x + g.screen.w / 2) * k;
  const cy = g.shell.y * k + b * 0.5;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = "#0a0d12";
  ctx.fill();
}

function paintBrowserChrome(ctx, g, k, o) {
  const b = g.bezel * k;
  if (b < 3 || g.bar <= 0) return;
  const sh = g.shell;
  const barTop = (sh.y + g.bezel * 0.22) * k;
  const barH = g.bar * k - b * 0.3;
  // 三条「红绿灯」
  const dotR = Math.max(1.2, b * 0.13);
  const gap = dotR * 3.1;
  const dotY = barTop + barH / 2;
  const colors = ["#ff5f57", "#febc2e", "#28c840"];
  for (let i = 0; i < 3; i++) {
    ctx.beginPath();
    ctx.arc((sh.x + g.bezel * 0.7) * k + i * gap, dotY, dotR, 0, Math.PI * 2);
    ctx.fillStyle = colors[i];
    ctx.fill();
  }
  // 地址栏
  const addrX = (sh.x + g.bezel * 0.7) * k + gap * 3;
  const addrW = Math.max(8, sh.w * k - (addrX - sh.x * k) - b * 1.4);
  const addrH = Math.max(3, barH * 0.66);
  roundRectPath(ctx, addrX, dotY - addrH / 2, addrW, addrH, addrH / 2);
  ctx.fillStyle = "rgba(255,255,255,0.14)";
  ctx.fill();
  ctx.fillStyle = o.body;
}

function paintLaptopBase(ctx, g, k, o) {
  if (!g.base) return;
  const base = g.base;
  const x = base.x * k;
  const y = base.y * k;
  const w = base.w * k;
  const h = base.h * k;
  // 底座：上宽下窄的一圈，靠两个圆角做出「合盖时的厚度」
  roundRectPath(ctx, x, y, w, h, h * 0.42);
  ctx.fillStyle = o.body;
  ctx.fill();
  // 正中间一道浅槽（开合用的凹口）
  const notchW = Math.min(w * 0.18, h * 1.6);
  const notchH = h * 0.26;
  roundRectPath(ctx, x + w / 2 - notchW / 2, y, notchW, notchH, notchH / 2);
  ctx.fillStyle = "rgba(0,0,0,0.28)";
  ctx.fill();
}

/**
 * 画一台样机。
 *
 * `outW/outH` 是已经在 use 的画布尺寸（预览时会按舞台缩放），画的时候一律
 * 按 `outW / g.width` 换算 —— 只用一个比例，保证屏幕与外壳不会错位。
 */
export function paintMockup(ctx, source, sourceWidth, sourceHeight, outW, outH, opts) {
  const o = normalize(opts);
  const g = geomOf(sourceWidth, sourceHeight, o);
  const k = outW / g.width;

  ctx.clearRect(0, 0, outW, outH);

  // 1. 投影：先画一遍外壳当影子，错开一点，用 shadowBlur 糊开
  if (o.shadow > 0) {
    ctx.save();
    ctx.shadowColor = `rgba(0,0,0,${(o.shadow / 100) * SHADOW_MAX})`;
    ctx.shadowBlur = Math.max(1, g.bezel * k * 0.9) * (o.shadow / 100);
    ctx.shadowOffsetY = Math.max(1, g.bezel * k * 0.42) * (o.shadow / 100);
    paintShell(ctx, g, k, o);
    ctx.restore();
  }

  // 2. 底座先画，让外壳压在它上面（否则底座会盖住屏幕下沿）
  paintLaptopBase(ctx, g, k, o);

  // 3. 外壳
  paintShell(ctx, g, k, o);

  // 4. 屏幕内容：整幅画面按 1:1 铺满，不缩放不裁剪
  const s = g.screen;
  const sx = s.x * k;
  const sy = s.y * k;
  const sw2 = s.w * k;
  const sh2 = s.h * k;
  ctx.save();
  roundRectPath(ctx, sx, sy, sw2, sh2, screenRadius(g.radius, g.bezel) * k);
  ctx.clip();
  ctx.drawImage(source, 0, 0, sourceWidth, sourceHeight, sx, sy, sw2, sh2);
  ctx.restore();

  // 5. 玻璃反光压在画面之上
  paintGlare(ctx, g, k, o);

  // 6. 各个设备的专属记号
  if (o.device === "phone") paintPhoneMarks(ctx, g, k);
  else if (o.device === "tablet") paintTabletMarks(ctx, g, k);
  else if (o.device === "browser") paintBrowserChrome(ctx, g, k, o);

  return g;
}
