// 包装盒展开图：把一张设计稿铺到纸盒的展开模板上，再加上刀线与折线。
//
// 三个要点：
//   1) 展开图不是「一张图外面加几个框」。纸盒是「一张纸折起来的」，所以每个面都必须
//      和邻居共享一条边 —— 那条边是折线；只属于一个面的边才是刀线。先算面、再从面
//      推出线；顺序反过来（先画一个大外框，再往里填面）会漏掉折翼之间的切缝，折起来会撕。
//   2) 尺寸按毫米算，最后一步才乘 dpi 变成像素。相邻面的边界取同一个累积值再取整，
//      不各自转换 —— 各自 round 会在面与面之间留一条一像素的白缝，印出来就是断线。
//   3) 粘口只出现在主体那一圈、不占折翼的高度：折翼区没有粘口，所以外轮廓是阶梯形的。
//
// 它不进像素管线，也不进撤销栈：它改的是画布尺寸，和装裱、等距投影同一类。

export const KINDS = [
  ["tube", "立式管盒"],
  ["tray", "浅盘（无盖）"],
  ["mailer", "邮寄盒（底 + 盖）"],
];

export const MODES = [
  ["wrap", "整幅铺满（像包装纸）"],
  ["repeat", "每面放一张"],
];

export const PRESETS = [
  { key: "slim", label: "口红盒", width: 45, depth: 45, height: 120 },
  { key: "box", label: "通用方盒", width: 60, depth: 40, height: 120 },
  { key: "flat", label: "扁盒", width: 120, depth: 80, height: 30 },
  { key: "tall", label: "长条瓶盒", width: 50, depth: 50, height: 200 },
];

export const DEFAULT = {
  kind: "tube",
  mode: "wrap",
  width: 60, // 盒宽，毫米
  depth: 40, // 盒深，毫米
  height: 120, // 管盒是盒高，盘是壁高
  glue: 12, // 粘口宽，毫米
  flap: 20, // 折翼深，毫米
  clearance: 2, // 邮寄盒的盖子每边放大，毫米
  dpi: 150,
  line: "#20242c",
  fold: "#9aa2ad",
  paper: "#ffffff",
  mark: 1, // 底部写尺寸
};

export const MIN_SIZE = 20;
export const MAX_SIZE = 320;
export const MIN_GLUE = 6;
export const MAX_GLUE = 30;
export const MIN_FLAP = 8;
export const MAX_FLAP = 60;
export const MIN_CLEARANCE = 0;
export const MAX_CLEARANCE = 6;
export const MIN_DPI = 72;
export const MAX_DPI = 300;

/** 底部标注条的高度，像素 */
export const BAND = 30;

const MM_PER_INCH = 25.4;

const int = (v, fallback, lo, hi) => {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(hi, Math.max(lo, Math.round(n)));
};

export const normalize = (input) => {
  const o = input && typeof input === "object" ? input : {};
  const kind = KINDS.some(([k]) => k === o.kind) ? o.kind : DEFAULT.kind;
  const mode = MODES.some(([k]) => k === o.mode) ? o.mode : DEFAULT.mode;
  return {
    kind,
    mode,
    width: int(o.width, DEFAULT.width, MIN_SIZE, MAX_SIZE),
    depth: int(o.depth, DEFAULT.depth, MIN_SIZE, MAX_SIZE),
    height: int(o.height, DEFAULT.height, MIN_SIZE, MAX_SIZE),
    glue: int(o.glue, DEFAULT.glue, MIN_GLUE, MAX_GLUE),
    flap: int(o.flap, DEFAULT.flap, MIN_FLAP, MAX_FLAP),
    clearance: int(o.clearance, DEFAULT.clearance, MIN_CLEARANCE, MAX_CLEARANCE),
    dpi: int(o.dpi, DEFAULT.dpi, MIN_DPI, MAX_DPI),
    line: typeof o.line === "string" && /^#[0-9a-fA-F]{6}$/.test(o.line) ? o.line : DEFAULT.line,
    fold: typeof o.fold === "string" && /^#[0-9a-fA-F]{6}$/.test(o.fold) ? o.fold : DEFAULT.fold,
    paper: typeof o.paper === "string" && /^#[0-9a-fA-F]{6}$/.test(o.paper) ? o.paper : DEFAULT.paper,
    mark: o.mark === undefined || o.mark === null ? DEFAULT.mark : o.mark ? 1 : 0,
  };
};

export const presetOf = (key) => {
  const hit = PRESETS.find((p) => p.key === key);
  return hit ? { ...DEFAULT, ...hit } : { ...DEFAULT };
};

/** 毫米 → 像素，只在这里换算一次 */
export const pxOf = (mm, dpi) => Math.round((mm / MM_PER_INCH) * dpi);

/**
 * 算展开图。返回的坐标全是像素，左上角是原点。
 * panels 里每一块都是一个「面」，role 分三种：face（主体面）、flap（折翼）、glue（粘口）。
 */
export const layoutBox = (input) => {
  const o = normalize(input);
  const p = (mm) => pxOf(mm, o.dpi);
  const panels = [];
  let width = 0;
  let bodyTop = 0;
  let bodyH = 0;

  if (o.kind === "tube") {
    const { width: w, depth: d, height: h } = o;
    const xs = [0, p(o.glue), p(o.glue + w), p(o.glue + w + d), p(o.glue + 2 * w + d), p(o.glue + 2 * w + 2 * d)];
    const ys = [0, p(o.flap), p(o.flap + h), p(o.flap + h + o.flap)];
    const labels = ["正面", "右侧", "背面", "左侧"];
    panels.push({ key: "glue", label: "粘口", role: "glue", x: xs[0], y: ys[1], w: xs[1] - xs[0], h: ys[2] - ys[1] });
    for (let i = 0; i < 4; i += 1) {
      panels.push({
        key: `face${i + 1}`,
        label: labels[i],
        role: "face",
        x: xs[i + 1],
        y: ys[1],
        w: xs[i + 2] - xs[i + 1],
        h: ys[2] - ys[1],
      });
    }
    for (let i = 0; i < 4; i += 1) {
      const x = xs[i + 1];
      const fw = xs[i + 2] - xs[i + 1];
      const who = labels[i];
      panels.push({ key: `top${i + 1}`, label: `${who}顶折翼`, role: "flap", x, y: ys[0], w: fw, h: ys[1] - ys[0] });
      panels.push({ key: `bot${i + 1}`, label: `${who}底折翼`, role: "flap", x, y: ys[2], w: fw, h: ys[3] - ys[2] });
    }
    width = xs[5];
    bodyTop = ys[1];
    bodyH = ys[2] - ys[1];
  } else {
    // 盘类：底 + 四面壁。壁高就是 height。
    const single = (ox, label, w, d, h) => {
      const xs = [ox, ox + p(h), ox + p(h) + p(w), ox + p(h) + p(w) + p(h)];
      const ys = [0, p(h), p(h) + p(d), p(h) + p(d) + p(h)];
      return {
        xs,
        ys,
        panels: [
          { key: "left", label: `${label}左壁`, role: "face", x: xs[0], y: ys[1], w: xs[1] - xs[0], h: ys[2] - ys[1] },
          { key: "top", label: `${label}后壁`, role: "face", x: xs[1], y: ys[0], w: xs[2] - xs[1], h: ys[1] - ys[0] },
          { key: "bottom", label: `${label}底`, role: "face", x: xs[1], y: ys[1], w: xs[2] - xs[1], h: ys[2] - ys[1] },
          { key: "right", label: `${label}右壁`, role: "face", x: xs[2], y: ys[1], w: xs[3] - xs[2], h: ys[2] - ys[1] },
          { key: "foot", label: `${label}前壁`, role: "face", x: xs[1], y: ys[2], w: xs[2] - xs[1], h: ys[3] - ys[2] },
        ],
        right: xs[3],
        bottom: ys[3],
      };
    };

    if (o.kind === "tray") {
      const one = single(0, "", o.width, o.depth, o.height);
      panels.push(...one.panels);
      width = one.right;
      bodyTop = one.ys[1];
      bodyH = one.ys[2] - one.ys[1];
    } else {
      // 邮寄盒：底一份 + 盖一份并排，盖每边放大 clearance 才盖得进去。
      const gap = p(6);
      const base = single(0, "底", o.width, o.depth, o.height);
      const lid = single(base.right + gap, "盖", o.width + 2 * o.clearance, o.depth + 2 * o.clearance, o.height);
      panels.push(...base.panels, ...lid.panels);
      width = lid.right;
      bodyTop = base.ys[1];
      bodyH = base.ys[2] - base.ys[1];
    }
  }

  const band = o.mark ? BAND : 0;
  const sheetH = (o.kind === "tube" ? p(o.flap + o.height + o.flap) : p(o.height * 2 + o.depth)) + band;

  const edges = edgeIndex(panels);
  const cuts = [];
  const folds = [];
  for (const [key, count] of edges) {
    const seg = segOf(key);
    if (count >= 2) folds.push(seg);
    else cuts.push(seg);
  }

  return {
    opts: o,
    kind: o.kind,
    width,
    height: sheetH,
    bodyTop,
    bodyH,
    band,
    panels,
    cuts,
    folds,
    faces: panels.filter((x) => x.role === "face"),
    glues: panels.filter((x) => x.role === "glue"),
    mm: { width: o.width, depth: o.depth, height: o.height },
  };
};

const edgeKey = (orient, coord, lo, hi) => `${orient}:${coord}:${lo}:${hi}`;

const segOf = (key) => {
  const [orient, coord, lo, hi] = key.split(":");
  const c = Number(coord);
  const a = Number(lo);
  const b = Number(hi);
  return orient === "h" ? [a, c, b, c] : [c, a, c, b];
};

/** 数每条边被几个面共用：共用的是折线，只有一个面用的是刀线 */
const edgeIndex = (panels) => {
  const map = new Map();
  const add = (orient, coord, lo, hi) => {
    const k = edgeKey(orient, coord, lo, hi);
    map.set(k, (map.get(k) ?? 0) + 1);
  };
  for (const p of panels) {
    if (p.w <= 0 || p.h <= 0) continue;
    add("h", p.y, p.x, p.x + p.w);
    add("h", p.y + p.h, p.x, p.x + p.w);
    add("v", p.x, p.y, p.y + p.h);
    add("v", p.x + p.w, p.y, p.y + p.h);
  }
  return map;
};

/** 把图按 cover 铺进一个矩形 */
const coverInto = (ctx, source, box) => {
  const sw = source.width || 1;
  const sh = source.height || 1;
  if (box.w <= 0 || box.h <= 0) return;
  const k = Math.max(box.w / sw, box.h / sh);
  const dw = sw * k;
  const dh = sh * k;
  ctx.save();
  ctx.beginPath();
  ctx.rect(box.x, box.y, box.w, box.h);
  ctx.clip();
  ctx.drawImage(source, box.x + (box.w - dw) / 2, box.y + (box.h - dh) / 2, dw, dh);
  ctx.restore();
};

/**
 * 画到 ctx 上。source 是已经画好的源画布（可以是预览尺寸，也可以是全尺寸）。
 * 返回 { cuts, folds } 便于测试与面板统计。
 */
export const drawDieline = (ctx, layout, source) => {
  const o = layout.opts;
  const lw = Math.max(1, Math.round(o.dpi / 150));

  ctx.setLineDash?.([]);
  ctx.fillStyle = o.paper;
  ctx.fillRect(0, 0, layout.width, layout.height);

  if (source) {
    if (o.mode === "wrap") {
      coverInto(ctx, source, { x: 0, y: 0, w: layout.width, h: layout.height - layout.band });
    } else {
      for (const face of layout.faces) coverInto(ctx, source, face);
    }
  }

  // 粘口画斜纹，一眼看出那块是要涂胶、不印内容。先按粘口矩形裁一刀再划斜线，
  // 否则斜线会顺着矩形一路画到成品面上。
  if (layout.glues.length > 0) {
    ctx.save();
    ctx.beginPath();
    for (const g of layout.glues) ctx.rect(g.x, g.y, g.w, g.h);
    ctx.clip?.();
    ctx.strokeStyle = o.fold;
    ctx.lineWidth = lw;
    ctx.beginPath();
    for (const g of layout.glues) {
      const step = Math.max(6, Math.round(g.w / 5));
      for (let i = -g.h; i < g.w + g.h; i += step) {
        ctx.moveTo(g.x + i, g.y + g.h);
        ctx.lineTo(g.x + i + g.h, g.y);
      }
    }
    ctx.stroke();
    ctx.restore();

    ctx.save();
    ctx.strokeStyle = o.line;
    ctx.lineWidth = lw;
    ctx.beginPath();
    for (const g of layout.glues) ctx.rect(g.x, g.y, g.w, g.h);
    ctx.stroke();
    ctx.restore();
  }

  ctx.save();
  ctx.strokeStyle = o.fold;
  ctx.lineWidth = lw;
  ctx.setLineDash?.([Math.round(lw * 3), Math.round(lw * 3)]);
  ctx.beginPath();
  for (const [x1, y1, x2, y2] of layout.folds) {
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
  }
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = o.line;
  ctx.lineWidth = lw;
  ctx.setLineDash?.([]);
  ctx.beginPath();
  for (const [x1, y1, x2, y2] of layout.cuts) {
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
  }
  ctx.stroke();
  ctx.restore();

  if (layout.band > 0 && typeof ctx.fillText === "function") {
    const y = layout.height - layout.band;
    ctx.save();
    ctx.fillStyle = o.paper;
    ctx.fillRect(0, y, layout.width, layout.band);
    ctx.fillStyle = o.fold;
    ctx.font = `500 ${Math.round(layout.band * 0.42)}px ui-monospace, Menlo, Consolas, monospace`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    const m = layout.mm;
    const label =
      layout.kind === "tube"
        ? `${m.width} × ${m.depth} × ${m.height} mm　展开 ${layout.width} × ${layout.height - layout.band} px`
        : `${m.width} × ${m.depth} × ${m.height} mm　展开 ${layout.width} × ${layout.height - layout.band} px`;
    ctx.fillText(label, Math.round(lw * 6), y + layout.band / 2);
    ctx.restore();
  }

  return { cuts: layout.cuts.length, folds: layout.folds.length };
};
