// 撕纸拼贴：把画面撕成几条、歪着贴上，做成手工剪贴簿的样子。
// 零 DOM，只吃 canvas。与「圆角卡片」的分工：那边是规规矩矩的整张卡片，
// 这里刻意做成歪的、有毛边的、贴了胶带的。

export const PAPERS = [
  ["kraft", "牛皮纸", [198, 176, 140]],
  ["white", "白卡纸", [244, 242, 238]],
  ["navy", "深蓝布纹", [32, 42, 62]],
  ["cork", "软木板", [186, 148, 104]],
];

export const DEFAULT = {
  paper: "kraft",
  margin: 6, // 纸边，相对短边的百分比
  tear: 2.2, // 撕口粗糙度，相对短边的千分比
  pieces: 3, // 撕成几条
  spread: 45, // 每条错开多少（按纸边为基准的百分比）
  tilt: 2.2, // 每条歪多少度
  tape: true,
  tapeColor: "#f2e8c4",
  tapeAlpha: 0.75,
  shadow: 16,
  seed: 19,
};

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, Number(v) || 0));

/** 可复现的伪随机：同一个 seed 每次撕出来的边一样 */
function rng(seed) {
  let s = Math.imul(Math.round(seed) | 0, 2654435761) >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function paperColor(key) {
  const hit = PAPERS.find((p) => p[0] === key);
  return hit ? hit[2] : PAPERS[0][2];
}

/** 输出尺寸 = 原图 + 四边纸边。撕口会往外翘一点，纸边要够宽才兜得住。 */
export function collageSize(width, height, opts = {}) {
  const o = { ...DEFAULT, ...(opts ?? {}) };
  const base = Math.min(width, height);
  const margin = Math.round((base * clamp(o.margin, 0, 20)) / 100);
  return { width: width + margin * 2, height: height + margin * 2, margin };
}

/**
 * 切条：每条给出源区域（原图坐标）、落点（输出坐标）、旋转角与撕口偏移。
 * 落点的 dx 是「这条左上角在输出画布上的位置」，撕口的偏移一律相对它。
 */
export function tearPieces(width, height, outW, outH, opts = {}) {
  const o = { ...DEFAULT, ...(opts ?? {}) };
  const margin = Math.max(0, Math.round((outW - width) / 2));
  const count = Math.max(1, Math.min(8, Math.round(clamp(o.pieces, 1, 8))));
  const rand = rng(o.seed);
  const short = Math.min(outW, outH);
  // 撕口按短边的千分比 ×5.5 换算成像素：默认 2.2 在 448px 的画布上约 5 像素，
  // 正好是「一眼看出是手撕的」那个量级；再小就只是根抖动的线，看不出撕。
  const rough = (short * clamp(o.tear, 0, 8) * 5.5) / 1000;
  const spread = (clamp(o.spread, 0, 100) / 100) * margin * 1.6;
  const tiltMax = (clamp(o.tilt, 0, 12) * Math.PI) / 180;

  const pieces = [];
  for (let k = 0; k < count; k += 1) {
    const x0 = Math.round((k * width) / count);
    const x1 = Math.round(((k + 1) * width) / count);
    const w = x1 - x0;
    // 撕口：上下两端点必须落在 0，否则块与块之间会开天窗
    const n = 12;
    const edge = new Float32Array(n + 1);
    for (let i = 1; i < n; i += 1) edge[i] = (rand() - 0.5) * 2;
    pieces.push({
      sx: x0,
      sy: 0,
      sw: w,
      sh: height,
      dx: margin + x0 + (rand() - 0.5) * spread * 0.5,
      dy: (rand() - 0.5) * spread,
      rot: (rand() - 0.5) * 2 * tiltMax,
      edge,
    });
  }
  return { pieces, margin, rough };
}

/** 一条的轮廓：左边一路抖下来，右边一路抖上去，首尾严格落在四角 */
function piecePath(ctx, p, rough) {
  const n = p.edge.length - 1;
  const w = p.sw;
  const h = p.sh;
  ctx.beginPath();
  ctx.moveTo(p.dx, p.dy);
  for (let i = 1; i < n; i += 1) {
    ctx.lineTo(p.dx + p.edge[i] * rough, p.dy + (h * i) / n);
  }
  ctx.lineTo(p.dx, p.dy + h);
  // 右边从下往上，用同一串抖动的倒序读数：两侧各自独立乱抖会抖成一把锯条，
  // 镜像之后一条的两边才像同一次撕扯留下的
  for (let i = 1; i < n; i += 1) {
    ctx.lineTo(p.dx + w - p.edge[n - i] * rough, p.dy + h - (h * i) / n);
  }
  ctx.lineTo(p.dx + w, p.dy);
  ctx.closePath();
}

/** 主绘制：纸底 + 撕开的条 + 胶带 */
export function paintCollage(ctx, source, sw, sh, outW, outH, opts = {}) {
  const o = { ...DEFAULT, ...(opts ?? {}) };
  const { pieces, margin, rough } = tearPieces(sw, sh, outW, outH, o);

  const paper = paperColor(o.paper);
  ctx.save();
  ctx.fillStyle = `rgb(${paper[0]},${paper[1]},${paper[2]})`;
  ctx.fillRect(0, 0, outW, outH);

  const shadow = clamp(o.shadow, 0, 60);
  for (const p of pieces) {
    const cx = p.dx + p.sw / 2;
    const cy = p.dy + p.sh / 2;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(p.rot);
    ctx.translate(-cx, -cy);

    if (shadow > 0) {
      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,0.32)";
      ctx.shadowBlur = shadow;
      ctx.shadowOffsetY = Math.round(shadow * 0.4);
      ctx.fillStyle = "#000000";
      piecePath(ctx, p, rough);
      ctx.fill();
      ctx.restore();
    }

    ctx.save();
    piecePath(ctx, p, rough);
    ctx.clip();
    ctx.drawImage(source, p.sx, p.sy, p.sw, p.sh, p.dx, p.dy, p.sw, p.sh);
    ctx.restore();
    ctx.restore();
  }

  if (o.tape) {
    const tw = Math.max(26, Math.round(Math.min(outW, outH) * 0.17));
    const th = Math.max(13, Math.round(tw * 0.32));
    const spots = [
      [margin * 0.55, margin * 0.4, -0.2],
      [outW - margin * 0.55 - tw, margin * 0.25, 0.16],
      [margin * 0.35, outH - margin * 0.5 - th, 0.13],
      [outW * 0.46, margin * 0.2, -0.09],
    ];
    ctx.save();
    ctx.globalAlpha = clamp(o.tapeAlpha, 0, 1);
    ctx.fillStyle = o.tapeColor;
    for (const [x, y, rot] of spots) {
      ctx.save();
      ctx.translate(x + tw / 2, y + th / 2);
      ctx.rotate(rot);
      ctx.fillRect(-tw / 2, -th / 2, tw, th);
      ctx.restore();
    }
    ctx.restore();
  }

  ctx.restore();
}
