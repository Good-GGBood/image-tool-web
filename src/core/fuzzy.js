// 工具搜索的匹配与排序。纯函数，不碰 DOM —— 好在 Node 里单测。
//
// 规则很简单：查询的每个字符要按顺序在文本里出现（子序列），连续出现、落在开头、
// 落在分隔符后面都加分；跳过的字符扣一点。中文按字符算，所以「景深」能命中「景深线索图」，
// 「裁剪」能命中「智能裁剪」，英文命令名也照样能打（`gamut` 命中 `gamutmap`）。
//
// 打分只在「同一个字段里」比较，跨字段权重由调用方给：名字 > 命令名 > 「分区 / 分组」。

const SEPARATORS = new Set([" ", "-", "_", "/", "·", "|", ",", "，"]);

/** 两个字符合成计分单位：中文一个字一个码点，英文一个字母一个码点，都能用。 */
function chars(s) {
  return Array.from(String(s ?? ""));
}

/**
 * 在一个字段里给查询打分。
 * 不匹配返回 null；匹配返回 { score, hits }，hits 是命中的字符下标（给高亮用）。
 *
 * 计分全按同一套规则累加，没有「整段包含」的特例 —— 连续命中本身就会拿到
 * 连续加成，天然比跳字高，多一条特例只会让权重打架。
 */
export function scoreField(query, text) {
  const q = chars(query).filter((c) => c.trim() !== "");
  if (!q.length) return { score: 0, hits: [] };
  const t = chars(text);
  if (!t.length) return null;

  const lower = t.map((c) => c.toLowerCase());
  const ql = q.map((c) => c.toLowerCase());

  const hits = [];
  let ti = 0;
  let score = 0;
  let prev = -2;
  for (let qi = 0; qi < ql.length; qi += 1) {
    let found = -1;
    for (let k = ti; k < lower.length; k += 1) {
      if (lower[k] === ql[qi]) {
        found = k;
        break;
      }
    }
    if (found < 0) return null;
    score += 1;
    if (found === 0) score += 3;
    else if (SEPARATORS.has(lower[found - 1])) score += 0.6;
    if (found === prev + 1) score += 2;
    hits.push(found);
    prev = found;
    ti = found + 1;
  }
  // 跳过的字符扣分（第一次命中之前的不算，那是"名字开头不同"）
  const skipped = hits[hits.length - 1] - hits[0] + 1 - ql.length;
  score -= Math.min(2, skipped * 0.15);
  // 越短的字段越可能是用户想找的那个
  score -= Math.min(1.5, (t.length - ql.length) * 0.05);
  return { score, hits };
}

/**
 * 给一组条目排序。
 * @param {string} query
 * @param {any[]} items
 * @param {{fields?: (item:any)=>[string, number][], limit?: number}} opts
 *   fields 返回若干 [文本, 权重]；同一字段的分数乘权重，取最高的那个字段作为该条目的分数。
 */
export function rank(query, items, opts = {}) {
  const limit = opts.limit ?? 50;
  const fields = opts.fields ?? ((item) => [[item.label ?? "", 1]]);
  const q = String(query ?? "").trim();
  if (!q) return items.slice(0, limit).map((item) => ({ item, score: 0, hits: [], field: "" }));

  const out = [];
  for (const item of items) {
    let best = null;
    for (const [text, weight] of fields(item)) {
      const r = scoreField(q, text);
      if (!r) continue;
      const s = r.score * weight;
      if (!best || s > best.score) best = { item, score: s, hits: r.hits, field: text };
    }
    if (best) out.push(best);
  }
  out.sort((a, b) => b.score - a.score || String(a.item.label).localeCompare(String(b.item.label)));
  return out.slice(0, limit);
}
