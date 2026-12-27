#!/usr/bin/env python
# 生成 src/core/pinyin.js（汉字 → 拼音首字母表）。
#
# 表跟标签绑定：app.js 里加了新工具、或者改了工具名，就跑一遍这个脚本。
# 依赖 pypinyin（只在生成时用，不进前端）：
#
#     python -m venv _pvenv
#     _pvenv\Scripts\python -m pip install pypinyin
#     _pvenv\Scripts\python scripts\pinyin-table.py
#
# 流程：pypinyin 按**每个标签的上下文**算首字母 → 逐字投票出表 → 应用 CHAR_FIX（人工改过读音的字）
# 和 MANUAL（人工改过的整条标签）→ 校验表能把每个标签重建成「投票结果或人工结果」，
# 并把跟 pypinyin 上下文读音不一致的标签打印出来（提醒复核，不阻塞）。

import io
import os
import re
import sys
from collections import Counter

try:
    from pypinyin import lazy_pinyin, Style
except ImportError:
    sys.exit("需要 pypinyin：python -m pip install pypinyin")

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
APP = os.path.join(ROOT, "src", "studio", "app.js")
OUT = os.path.join(ROOT, "src", "core", "pinyin.js")

# 单个字的读音人工纠正（投票投出的读音在现有标签里明显不对）
CHAR_FIX = {
    "长": "c",  # 长截图 / 长阴影 都是 chang
}

# 整条标签的首字母人工指定（多音字在同一批标签里读音不一致）
MANUAL = {
    "调色": "ts",
    "一级调色": "yjts",
    "分色调整": "fstz",
    "双重曝光": "scbg",
}

app = io.open(APP, encoding="utf-8").read()
labels = re.findall(r'(?:label|name|title):\s*"([^"]*)"', app)
texts = sorted({s for s in labels if re.search(r"[\u4e00-\u9fff]", s)})

flat_of = {s: re.sub(r"\s+", "", s) for s in texts}
ctx = {s: "".join(lazy_pinyin(s, style=Style.FIRST_LETTER, errors=lambda x: list(x))).lower().replace(" ", "") for s in texts}

votes = {}
for s, ini in ctx.items():
    for ch, letter in zip(flat_of[s], ini):
        if "\u4e00" <= ch <= "\u9fff":
            votes.setdefault(ch, Counter())[letter] += 1

table = {ch: cnt.most_common(1)[0][0] for ch, cnt in votes.items()}
table.update(CHAR_FIX)

# 含 CHAR_FIX 字的标签：以改过的表为准，不把 pypinyin 的上下文读音写回覆盖表，
# 否则人工纠正会被自动结果盖掉。
auto = {}
for s, ini in ctx.items():
    got = "".join(table.get(ch, ch.lower()) for ch in flat_of[s])
    if got != ini and not any(ch in CHAR_FIX for ch in flat_of[s]):
        auto[s] = ini

overrides = dict(auto)
overrides.update(MANUAL)


def rebuild(s):
    return overrides.get(s) or "".join(table.get(ch, ch.lower()) for ch in flat_of[s])


bad = 0
for s in texts:
    got = rebuild(s)
    if not got or not re.fullmatch(r"[a-z0-9]+", got):
        bad += 1
        print("  BAD", s, got)
if bad:
    sys.exit("生成失败：%d 条标签的首字母不合法" % bad)

drift = [s for s in texts if rebuild(s) != ctx[s] and s not in MANUAL]
print("标签 %d 条 / 表 %d 字 / 覆盖 %d 条" % (len(texts), len(table), len(overrides)))
if drift:
    print("跟 pypinyin 上下文读音不同的标签（人工复核过就留着）：")
    for s in drift:
        print("  %s → %s（pypinyin: %s）" % (s, rebuild(s), ctx[s]))

pairs = "".join(ch + table[ch] for ch in sorted(table))
ovr = ",\n".join('  ["%s", "%s"]' % (s, w) for s, w in sorted(overrides.items()))

src = '''// 汉字 → 拼音首字母。搜索框里打 "qt" 就能找到「切图」，不必切输入法。
//
// 表由 scripts/pinyin-table.py 离线生成（pypinyin 逐标签按上下文算，再逐字投票），
// 运行时只是一张定长字符串：没有依赖、没有运行时转换开销。
// **只覆盖现有工具名与分组名里出现的 %d 个字** —— 表外的字退化成它自己
// （搜不到首字母，但原文照样搜得到）。
//
// 多音字：%d 条标签的读音跟"逐字投票"的结果不同（都是多音字），单独列在 OVERRIDES 里。
// 改标签名之后跑一遍 scripts/pinyin-table.py 重新生成，别手改这张表。

const TABLE = "%s";

const MAP = new Map();
for (let i = 0; i < TABLE.length; i += 2) MAP.set(TABLE[i], TABLE[i + 1]);

const OVERRIDES = new Map([
%s
]);

/**
 * 一段文本的拼音首字母（小写、去掉空白；拉丁字母与数字原样保留，表外的字丢掉）。
 * 同一段文本在 OVERRIDES 里有专门写法时以它为准。
 */
export function initials(text) {
  const flat = String(text ?? "").replace(/\\s+/g, "");
  const hit = OVERRIDES.get(flat);
  if (hit) return hit;
  let out = "";
  for (const ch of flat) {
    if (ch >= "\\u4e00" && ch <= "\\u9fff") {
      const letter = MAP.get(ch);
      if (letter) out += letter;
    } else {
      out += ch.toLowerCase();
    }
  }
  return out;
}

/** 表里有没有这个字 —— 给「补表」用的自检，不参与搜索 */
export function hasLetter(ch) {
  return MAP.has(ch);
}
''' % (len(table), len(overrides), pairs, ovr)

io.open(OUT, "w", encoding="utf-8", newline="").write(src)
print("已写 %s" % os.path.relpath(OUT, ROOT))
