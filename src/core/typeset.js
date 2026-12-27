// 标题卡：把几行字排成一块，压在照片上。
//
// 和「水印」不是一回事：水印是一行版权标记，要半透明、要铺满、要躲在角落不抢戏；
// 标题卡是**被读的那块字** —— 主标题 + 副标题、自动换行、可描边、可垫底板。
//
// 排版有三件事必须自己算，丢给 ctx 一律不对：
//   1. 换行按 measureText 的实测宽度贪心断，不按字数 —— 同样字数，中英混排宽度差一倍；
//   2. 字号按**短边**折算，不是按宽 —— 竖图上按宽算，字会小到读不出来；
//   3. y 是**整块字的视觉中心**，不是第一行基线 —— 否则加一行副标题，整块就往下坠。
//
// 零 DOM：只认传进来的 ctx。

export const DEFAULT = {
  title: "",
  sub: "",
  size: 0.085, // 标题字号 = 短边 × size
  subRatio: 0.46, // 副标题字号 = 标题字号 × subRatio
  lineGap: 1.28, // 行高 = 字号 × lineGap
  gap: 0.55, // 主副标题之间额外留白 = 标题字号 × gap
  align: "center",
  x: 0.5,
  y: 0.5,
  width: 0.82, // 文本框宽 = 画宽 × width
  color: "#ffffff",
  stroke: 0, // 描边宽度 = 字号 × stroke
  strokeColor: "#101318",
  shadow: 0, // 0–100
  bar: 0, // 底板不透明度 0–100，0 就是不垫
  barColor: "#0b0d12",
};

export const ALIGNS = [
  ["left", "左对齐"],
  ["center", "居中"],
  ["right", "右对齐"],
];

export const MIN_SIZE = 0.02;
export const MAX_SIZE = 0.3;
export const MIN_WIDTH = 0.2;
export const MAX_WIDTH = 1;
export const MAX_LINES = 8;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function num(value, fallback) {
  if (value === null || value === undefined || value === "") return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function text(value) {
  return typeof value === "string" ? value : value === null || value === undefined ? "" : String(value);
}

function color(value, fallback) {
  const s = text(value).trim();
  return s || fallback;
}

export function normalize(opts) {
  const o = opts ?? {};
  const d = DEFAULT;
  const align = ALIGNS.some(([k]) => k === o.align) ? o.align : d.align;
  return {
    title: text(o.title),
    sub: text(o.sub),
    size: clamp(num(o.size, d.size), MIN_SIZE, MAX_SIZE),
    subRatio: clamp(num(o.subRatio, d.subRatio), 0.2, 1.2),
    lineGap: clamp(num(o.lineGap, d.lineGap), 1, 2.4),
    gap: clamp(num(o.gap, d.gap), 0, 2),
    align,
    x: clamp(num(o.x, d.x), 0, 1),
    y: clamp(num(o.y, d.y), 0, 1),
    width: clamp(num(o.width, d.width), MIN_WIDTH, MAX_WIDTH),
    color: color(o.color, d.color),
    stroke: clamp(num(o.stroke, d.stroke), 0, 0.2),
    strokeColor: color(o.strokeColor, d.strokeColor),
    shadow: clamp(num(o.shadow, d.shadow), 0, 100),
    bar: clamp(num(o.bar, d.bar), 0, 100),
    barColor: color(o.barColor, d.barColor),
  };
}

/** 一个字都没写就是不生效 —— 这是它唯一能“关掉”的方式 */
export function isIdentity(opts) {
  const o = normalize(opts);
  return !o.title.trim() && !o.sub.trim();
}

/** 字号按短边折算：竖图横图同观感 */
export function fontOf(size, width, height) {
  return Math.max(7, Math.round(Math.min(width, height) * clamp(size, MIN_SIZE, MAX_SIZE)));
}

export function fontSpec(px, weight) {
  return `${weight} ${px}px system-ui, -apple-system, "Segoe UI", "Noto Sans SC", sans-serif`;
}

const CJK = /[\u2e80-\u303f\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/;

/**
 * 切成「不会再拆的原子」：一个汉字、一段连续的西文数字、一串空白。
 * 断行只能在这些原子之间下刀 —— 按字数切会把 "2026" 切成 "20" 和 "26"。
 */
export function tokens(textValue) {
  const out = [];
  let buf = "";
  let mode = "";
  const flush = () => {
    if (buf) out.push(buf);
    buf = "";
    mode = "";
  };
  for (const ch of text(textValue)) {
    const m = ch === "\n" ? "nl" : /\s/.test(ch) ? "sp" : CJK.test(ch) ? "cjk" : "word";
    if (m === "nl") {
      flush();
      out.push("\n");
      continue;
    }
    // 汉字每个字都是独立原子：中文可以在任意两字之间断行，
    // 把一串中文攒成一个原子，整行就没有断点了（一行到底）。
    if (m === "cjk") {
      flush();
      out.push(ch);
      continue;
    }
    if (m !== mode) {
      flush();
      mode = m;
    }
    buf += ch;
  }
  flush();
  return out;
}

/**
 * 贪心断行：一行一行往里塞原子，塞不下就换行。
 * 单个原子比整行还宽时（超长英文词）也让它独占一行，否则会死循环。
 * @returns {string[]}
 */
export function wrapLines(ctx, value, maxWidth) {
  const raw = text(value);
  if (!raw.trim()) return [];
  const lines = [];
  let cur = "";
  const push = () => {
    const s = cur.trim();
    if (s) lines.push(s);
    cur = "";
  };
  for (const tk of tokens(raw)) {
    if (tk === "\n") {
      push();
      continue;
    }
    if (/^\s+$/.test(tk)) {
      // 空白只在行内有用，行首行尾都不要
      if (cur) cur += tk;
      continue;
    }
    const next = cur + tk;
    if (cur && ctx.measureText(next).width > maxWidth) {
      push();
      cur = tk;
    } else {
      cur = next;
    }
  }
  push();
  return lines.slice(0, MAX_LINES);
}

/**
 * 算出每一行画在哪。返回 null 表示没东西可画。
 * 块坐标是**整块**的左上角与高度，对齐在块内做。
 */
export function layoutTypeset(ctx, opts, width, height) {
  const o = normalize(opts);
  if (!o.title.trim() && !o.sub.trim()) return null;
  const maxWidth = Math.max(1, o.width * width);
  const titlePx = fontOf(o.size, width, height);
  const subPx = Math.max(7, Math.round(titlePx * o.subRatio));
  // 量宽度必须先换上这一档的字号：measureText 读的是 ctx.font，
  // 拿默认字号量出来的行宽是错的，换行位置会整体偏一边。
  ctx.font = fontSpec(titlePx, 800);
  const titleLines = wrapLines(ctx, o.title, maxWidth);
  let subLines = [];
  if (o.sub) {
    ctx.font = fontSpec(subPx, 500);
    subLines = wrapLines(ctx, o.sub, maxWidth);
  }
  if (!titleLines.length && !subLines.length) return null;

  const titleLH = titlePx * o.lineGap;
  const subLH = subPx * o.lineGap;
  const gapPx = subLines.length ? titlePx * o.gap : 0;
  const blockH = titleLines.length * titleLH + gapPx + subLines.length * subLH;
  const cx = o.x * width;
  const top = o.y * height - blockH / 2;
  const left = cx - maxWidth / 2;

  const rows = [];
  titleLines.forEach((line, i) => {
    rows.push({ kind: "title", text: line, px: titlePx, y: top + titleLH * (i + 0.5) });
  });
  subLines.forEach((line, i) => {
    rows.push({
      kind: "sub",
      text: line,
      px: subPx,
      y: top + titleLines.length * titleLH + gapPx + subLH * (i + 0.5),
    });
  });

  const pad = titlePx * 0.45;
  return {
    rows,
    titlePx,
    subPx,
    lineHeight: titleLH,
    maxWidth,
    left,
    top,
    width: maxWidth,
    height: blockH,
    align: o.align,
    bar: { x: left - pad, y: top - pad, w: maxWidth + pad * 2, h: blockH + pad * 2, r: pad * 0.8 },
  };
}

/**
 * 把标题卡画到 ctx。ctx 必须已经画好底图，坐标系左上原点、尺寸 W×H。
 * @returns {number} 画了几行，0 表示什么都没画
 */
export function drawTypeset(ctx, opts, width, height) {
  const o = normalize(opts);
  const box = layoutTypeset(ctx, o, width, height);
  if (!box) return 0;

  ctx.save();
  ctx.textBaseline = "middle";

  if (o.bar > 0) {
    ctx.globalAlpha = clamp(o.bar / 100, 0, 1);
    ctx.fillStyle = o.barColor;
    ctx.beginPath();
    rounded(ctx, box.bar.x, box.bar.y, box.bar.w, box.bar.h, box.bar.r);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  const anchorX = o.align === "left" ? box.left : o.align === "right" ? box.left + box.maxWidth : box.left + box.maxWidth / 2;
  ctx.textAlign = o.align;

  for (const row of box.rows) {
    ctx.font = fontSpec(row.px, row.kind === "title" ? 800 : 500);
    if (o.shadow > 0) {
      const k = o.shadow / 100;
      ctx.shadowColor = `rgba(0, 0, 0, ${(0.62 * k).toFixed(3)})`;
      ctx.shadowBlur = row.px * 0.42 * k;
      ctx.shadowOffsetY = row.px * 0.055 * k;
    } else {
      ctx.shadowColor = "rgba(0, 0, 0, 0)";
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;
    }
    // 描边先画：填充盖在它上面，笔画只有外半边露出来，字不会变瘦
    if (o.stroke > 0) {
      ctx.lineJoin = "round";
      ctx.lineWidth = Math.max(1, row.px * o.stroke * 2);
      ctx.strokeStyle = o.strokeColor;
      ctx.strokeText(row.text, anchorX, row.y);
    }
    ctx.fillStyle = row.kind === "title" ? o.color : o.color;
    ctx.fillText(row.text, anchorX, row.y);
  }

  ctx.restore();
  return box.rows.length;
}

function rounded(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}
