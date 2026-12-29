// 平台尺寸包：一张图按各平台要的像素尺寸各出一份，打包下载。
//
// 为什么尺寸写死在表里、不让用户填：这些数字是平台自己定的，改版了要跟着改；
// 让人记「900×383」只会记错一个数，然后发上去被裁掉半张脸。
//
// 为什么默认是「填满裁剪」而不是「等比留白」：公众号封面、B 站封面这类横图，
// 竖版原图留白之后主体只剩中间一条，看着像截图；填满裁剪至少主体是满的，
// 切到哪一段由取景滑杆决定。要留白就切成「完整留白」，底色可换。

export const FITS = [
  ["cover", "填满裁剪"],
  ["contain", "完整留白"],
];

export const PLATFORMS = [
  { key: "wechatCover", label: "公众号封面", group: "封面", width: 900, height: 383 },
  { key: "wechatHead", label: "公众号首图", group: "封面", width: 1080, height: 608 },
  { key: "xhs", label: "小红书竖版", group: "竖版", width: 1080, height: 1440 },
  { key: "xhsNote", label: "小红书笔记", group: "竖版", width: 1242, height: 1660 },
  { key: "douyin", label: "抖音竖屏", group: "竖版", width: 1080, height: 1920 },
  { key: "square", label: "方图", group: "方图", width: 1080, height: 1080 },
  { key: "avatar", label: "头像", group: "方图", width: 400, height: 400 },
  { key: "bili", label: "B 站封面", group: "横版", width: 1146, height: 717 },
  { key: "weibo", label: "微博配图", group: "横版", width: 940, height: 500 },
  { key: "yt", label: "视频封面 16:9", group: "横版", width: 1280, height: 720 },
  { key: "wallphone", label: "手机壁纸", group: "壁纸", width: 1170, height: 2532 },
  { key: "walldesk", label: "桌面壁纸", group: "壁纸", width: 1920, height: 1080 },
];

export const GROUPS = ["封面", "竖版", "方图", "横版", "壁纸"];

export const DEFAULT = {
  keys: ["wechatCover", "xhs", "square", "yt"],
  fit: "cover",
  anchor: 50,
  anchorX: 50,
  transparent: false,
  bg: "#ffffff",
  guides: true,
};

/** 竖图（高明显大于宽）在底部有字幕和按钮，安全区要多让一些 */
const TALL_RATIO = 1.3;
const TALL_BOTTOM = 0.16;
const EDGE = 0.06;

function num(v, fallback) {
  if (v === null || v === undefined || v === "") return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function platformOf(key) {
  return PLATFORMS.find((p) => p.key === key) ?? null;
}

export function groupList() {
  return GROUPS.map((name) => ({ name, items: PLATFORMS.filter((p) => p.group === name) }));
}

/** 把任意输入理成合法的选项：未知平台丢掉，顺序按表来。明确取消全部时保留空列表 */
export function normalize(opts = {}) {
  const o = opts ?? {};
  const raw = Array.isArray(o.keys) ? o.keys : DEFAULT.keys;
  const wanted = new Set(raw.filter((k) => typeof k === "string"));
  const keys = PLATFORMS.filter((p) => wanted.has(p.key)).map((p) => p.key);
  const anchor = clamp(Math.round(num(o.anchor, DEFAULT.anchor)), 0, 100);
  const fit = FITS.some(([k]) => k === o.fit) ? o.fit : DEFAULT.fit;
  const bg = typeof o.bg === "string" && /^#[0-9a-f]{6}$/i.test(o.bg) ? o.bg : DEFAULT.bg;
  return {
    keys: keys.length || !raw.length ? keys : [DEFAULT.keys[0]],
    fit,
    anchor,
    anchorX: clamp(Math.round(num(o.anchorX, DEFAULT.anchorX)), 0, 100),
    transparent: o.transparent === true,
    bg,
    guides: o.guides !== false,
  };
}

export function pickedOf(opts = {}) {
  const keys = new Set(normalize(opts).keys);
  return PLATFORMS.filter((p) => keys.has(p.key));
}

/**
 * 一张源图放进某个平台尺寸里，返回取源区域与落点（都是目标画布坐标）。
 * cover：先按「填满」算缩放，再裁掉多出来的那一条，横向位置由 anchorX 定，纵向位置由 anchor 定；
 * contain：先按「放得下」算缩放，居中放，四周留白。
 */
export function planOf(sourceWidth, sourceHeight, spec, { fit = "cover", anchor = 50, anchorX = 50 } = {}) {
  const sw0 = Math.max(1, Math.floor(num(sourceWidth, 1)));
  const sh0 = Math.max(1, Math.floor(num(sourceHeight, 1)));
  const tw = Math.max(1, Math.round(num(spec?.width, 1)));
  const th = Math.max(1, Math.round(num(spec?.height, 1)));
  const a = clamp(num(anchor, 50), 0, 100) / 100;

  if (fit === "contain") {
    const k = Math.min(tw / sw0, th / sh0);
    const dw = Math.max(1, Math.round(sw0 * k));
    const dh = Math.max(1, Math.round(sh0 * k));
    return {
      width: tw, height: th,
      sx: 0, sy: 0, sw: sw0, sh: sh0,
      dx: Math.round((tw - dw) / 2), dy: Math.round((th - dh) / 2), dw, dh,
      scale: k,
    };
  }

  const k = Math.max(tw / sw0, th / sh0);
  const cw = Math.min(sw0, Math.max(1, Math.round(tw / k)));
  const ch = Math.min(sh0, Math.max(1, Math.round(th / k)));
  const sx = Math.round((sw0 - cw) * (clamp(num(anchorX, 50), 0, 100) / 100));
  const sy = clamp(Math.round((sh0 - ch) * a), 0, sh0 - ch);
  return {
    width: tw, height: th,
    sx, sy, sw: cw, sh: ch,
    dx: 0, dy: 0, dw: tw, dh: th,
    scale: k,
  };
}

/** 安全区（相对坐标 0–1）：竖图底部留给字幕和按钮，其余四边各让一点 */
export function safeArea(spec) {
  const w = Math.max(1, num(spec?.width, 1));
  const h = Math.max(1, num(spec?.height, 1));
  const bottom = h / w > TALL_RATIO ? TALL_BOTTOM : EDGE;
  return { x: EDGE, y: EDGE, w: 1 - EDGE * 2, h: 1 - EDGE - bottom };
}

/** 汇总：几张、总共多少像素（决定导出要等多久）、最大一张多少像素 */
export function summaryOf(opts = {}) {
  const list = pickedOf(opts);
  let total = 0;
  let largest = null;
  for (const p of list) {
    const px = p.width * p.height;
    total += px;
    if (!largest || px > largest.width * largest.height) largest = p;
  }
  return { count: list.length, totalPixels: total, largest };
}

/** 导出文件名：主体名 + 平台键 + 宽高，重名的可能性降到零又看得出是谁 */
export function fileNameOf(base, spec, ext) {
  const name = String(base || "image").trim() || "image";
  return `${name}-${spec.key}-${spec.width}x${spec.height}.${ext}`;
}
