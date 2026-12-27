// 最近用过的工具：跨分区记着刚才点过哪几个，把它们摆到命令带最左边的一条「最近」里。
//
// 为什么值得有：这个工作台有 225 个工具、三个分区。置顶解决的是"我天天用它"，
// 但真实情况更常见的是"我刚才还在用那个，切了个分区就找不回来了"——
// 尤其批量干活时在两三个工具之间来回横跳。最近用过的那条把它压成一次点击，
// 而且不用用户提前想"我以后会常用它"，点过就有。
//
// 零 DOM：只管"哪几个、什么顺序"，读写成字符串交给调用方塞 localStorage。
// 认不出来的 id 一律丢掉 —— 工具改名或删掉后，旧 id 会变成点不动的空按钮。

/** localStorage 的键 */
export const STORAGE_KEY = "image-tool.recent";
/** 存进去的格式版本；结构变了就 +1 */
export const VERSION = 1;
/** 最多记几个。比置顶少：这是"刚才那几个"，不是第二个收藏夹 */
export const MAX_RECENT = 6;

/** 只留非空字符串、去重、限长。不改传入的数组。 */
function normalize(list, max = MAX_RECENT) {
  const out = [];
  if (!Array.isArray(list) || max <= 0) return out;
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
export function parseRecent(raw, valid = null) {
  if (!raw) return [];
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  // 认两种形状：`{v, recent}` 和裸数组（早期手写的存档）
  const list = Array.isArray(data) ? data : data?.recent;
  const allow = valid ? new Set(valid) : null;
  const kept = normalize(list);
  return allow ? kept.filter((cmd) => allow.has(cmd)) : kept;
}

/** 写回 localStorage 之前转成字符串 */
export function serializeRecent(list) {
  return JSON.stringify({ v: VERSION, recent: normalize(list) });
}

/**
 * 用过一次：挪到最前面，已经在表里就顺手去重，超出长度从尾巴掉出去。
 * @param {string[]} list 旧列表
 * @param {string} cmd 刚打开的命令
 * @param {number} max 最多留几个
 * @returns {string[]} 新列表（旧列表不动）
 */
export function pushRecent(list, cmd, max = MAX_RECENT) {
  const cur = normalize(list, Math.max(max, 0));
  if (typeof cmd !== "string" || !cmd || max <= 0) return cur;
  return normalize([cmd, ...cur.filter((v) => v !== cmd)], max);
}

/**
 * 「最近」里不再画已经置顶的那几个：置顶就在它左边，同一个按钮画两遍是噪音。
 * @param {string[]} recent
 * @param {string[]} pins
 */
export function withoutPins(recent, pins) {
  const pinned = new Set(Array.isArray(pins) ? pins : []);
  return normalize(recent).filter((cmd) => !pinned.has(cmd));
}
