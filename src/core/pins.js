// 置顶工具：把最常用的几个命令钉在功能区最左边，跨会话记住。
//
// 为什么值得有：这个工作台有 225 个工具分在三个分区里，一个人真正常用的也就五六个 ——
// 每次都要先想"它在哪个分区"、再切过去、再找，摩擦很小但每次都发生。置顶把这几步压成一次点击。
//
// 零 DOM：这里只管"哪几个命令、什么顺序"，读写成字符串由调用方交给 localStorage。
// **认不出来的 id 一律丢掉**：工具改名或删掉之后，旧列表里留着的 id 会变成点不动的空按钮，
// 那种"看得见、按了没反应"的东西比没有更糟。

/** localStorage 的键 */
export const STORAGE_KEY = "image-tool.pins";
/** 存进去的格式版本；结构变了就 +1 */
export const VERSION = 1;
/** 最多钉几个。再多就不叫"常用"了，也不该把功能区最左边撑成一整排 */
export const MAX_PINS = 8;

/** 只留非空字符串、去重、限长。不改传入的数组。 */
function normalize(list, max = MAX_PINS) {
  const out = [];
  if (!Array.isArray(list)) return out;
  for (const v of list) {
    if (typeof v !== "string" || !v) continue;
    if (out.includes(v)) continue;
    out.push(v);
    if (out.length >= max) break;
  }
  return out;
}

/**
 * 把存下来的字符串读成列表。坏数据一律变成空表，从不抛。
 * @param {string|null|undefined} raw localStorage 里的值
 * @param {string[]|null} valid 认识的命令 id；给了就顺手过滤掉已经不存在的
 * @returns {string[]}
 */
export function parsePins(raw, valid = null) {
  if (!raw) return [];
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  // 认两种形状：`{v, pins}` 和裸数组（早期手写的存档）
  const list = Array.isArray(data) ? data : data?.pins;
  const allow = valid ? new Set(valid) : null;
  const kept = normalize(list);
  return allow ? kept.filter((cmd) => allow.has(cmd)) : kept;
}

/** 写回 localStorage 之前转成字符串 */
export function serializePins(list) {
  return JSON.stringify({ v: VERSION, pins: normalize(list) });
}

/** 这个命令钉着没有 */
export function isPinned(list, cmd) {
  return Array.isArray(list) && list.includes(cmd);
}

/**
 * 钉上或取消。新钉的排在最前面 —— 刚钉的那个一定是你现在最想点的。
 * @returns {{list:string[], pinned:boolean, full:boolean}} full 表示"已经钉满，这次没钉上"
 */
export function togglePin(list, cmd, max = MAX_PINS) {
  const cur = normalize(list, Math.max(max, 0));
  if (typeof cmd !== "string" || !cmd) return { list: cur, pinned: false, full: false };
  const at = cur.indexOf(cmd);
  if (at >= 0) {
    const next = cur.slice();
    next.splice(at, 1);
    return { list: next, pinned: false, full: false };
  }
  if (max <= 0 || cur.length >= max) return { list: cur, pinned: false, full: true };
  return { list: [cmd, ...cur], pinned: true, full: false };
}

/**
 * 在置顶列表里左右挪一格（键盘调整顺序用）。越界就原样返回。
 * @param {string[]} list
 * @param {string} cmd
 * @param {number} delta -1 往前，+1 往后
 */
export function movePin(list, cmd, delta = 0) {
  const cur = normalize(list);
  const at = cur.indexOf(cmd);
  if (at < 0 || !delta) return cur;
  const to = Math.min(cur.length - 1, Math.max(0, at + Math.trunc(delta)));
  if (to === at) return cur;
  const next = cur.slice();
  next.splice(at, 1);
  next.splice(to, 0, cmd);
  return next;
}
