#!/usr/bin/env python
# 生成工具搜索的全拼与首字母表。改完工具名，重新运行一次。
# 只有生成步骤需要 pypinyin，前端没有这项依赖。
#
#     python -m pip install pypinyin==0.55.0
#     python scripts/pinyin-table.py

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

RIBBON = os.path.join(ROOT, "src", "studio", "ribbon.js")
# 长截图、长阴影都读 chang。少数工具保留之前的首字母快捷输入。
CHAR_FIX = {"长": "chang"}
MANUAL = {"JPEG重编码": ("jpegchongbianma", "jpegzbm")}

app = io.open(APP, encoding="utf-8").read()
ribbon = io.open(RIBBON, encoding="utf-8").read()
labels = re.findall(r'(?:label|name|title):\s*"([^"]*)"', app)
aliases = re.search(r"const labels = \{(.*?)\};", ribbon, re.S).group(1)
labels += re.findall(r':\s*"([^"]*)"', aliases)
texts = sorted({re.sub(r"\s+", "", s) for s in labels if re.search(r"[\u4e00-\u9fff]", s)})

votes = {}
readings = {}
for s in texts:
    parts = lazy_pinyin(s, style=Style.NORMAL, errors=lambda x: list(x))
    if len(parts) != len(s):
        sys.exit("无法逐字对齐拼音 " + s)
    words = [CHAR_FIX.get(ch, word.lower()) for ch, word in zip(s, parts)]
    for ch, word in zip(s, words):
        if "\u4e00" <= ch <= "\u9fff":
            votes.setdefault(ch, Counter())[word] += 1
    readings[s] = MANUAL.get(s, ("".join(words), "".join(w[0] for w in words)))

# 以最常见的读音建表，只输出和逐字转换不同的整词。
table = {ch: cnt.most_common(1)[0][0] for ch, cnt in votes.items()}
overrides = {}
for s, (full, short) in readings.items():
    if not re.fullmatch(r"[a-z0-9]+", full) or not re.fullmatch(r"[a-z0-9]+", short):
        sys.exit("标签拼音不合法 " + s)
    words = [table.get(ch, ch.lower()) for ch in s]
    if full != "".join(words) or short != "".join(w[0] for w in words):
        overrides[s] = (full, short)

print("标签 %d 条 / 表 %d 字 / 覆盖 %d 条" % (len(texts), len(table), len(overrides)))
pairs = " ".join(ch + table[ch] for ch in sorted(table))
ovr = ",\n".join('  ["%s", ["%s", "%s"]]' % (s, full, short)
                 for s, (full, short) in sorted(overrides.items()))

src = r'''// scripts/pinyin-table.py 由工具名和侧栏别名离线生成。名称变化后请重建。
// 表外汉字跳过，拉丁字母与数字保留。整词读音优先，用来区分「调色」和「色调」等。
const TABLE = "%s";
const MAP = new Map(TABLE.split(" ").map(pair => [pair[0], pair.slice(1)]));
const OVERRIDES = new Map([
%s
]);

function spell(text, short) {
  const flat = String(text ?? "").replace(/\s+/g, "");
  const hit = OVERRIDES.get(flat);
  if (hit) return hit[short ? 1 : 0];
  let out = "";
  for (const ch of flat) {
    if (ch >= "\u4e00" && ch <= "\u9fff") {
      const word = MAP.get(ch);
      if (word) out += short ? word[0] : word;
    } else {
      out += ch.toLowerCase();
    }
  }
  return out;
}

export function initials(text) {
  return spell(text, true);
}

export function fullPinyin(text) {
  return spell(text, false);
}

export function hasLetter(ch) {
  return MAP.has(ch);
}
''' % (pairs, ovr)

io.open(OUT, "w", encoding="utf-8", newline="").write(src)
print("已写 %s" % os.path.relpath(OUT, ROOT))
