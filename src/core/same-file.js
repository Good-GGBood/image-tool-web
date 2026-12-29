// 仅在用户切换到「相同文件」后读取原文件。先分大小与首尾，最终核对所有剩余字节。
const SAMPLE = 512;
const CHUNK = 256 * 1024;

async function bytes(file, from, to, signal) {
  signal?.throwIfAborted();
  const buffer = await file.slice(from, to).arrayBuffer();
  signal?.throwIfAborted();
  if (buffer.byteLength !== to - from) throw new Error("读取文件时长度发生变化，请重新导入");
  return new Uint8Array(buffer);
}

async function sample(file, from, to, signal) {
  if (from >= to) return "";
  return String.fromCharCode(...await bytes(file, from, to, signal));
}

async function sameBody(a, b, until, signal) {
  if (a === b) return true;
  for (let offset = SAMPLE; offset < until; offset += CHUNK) {
    const end = Math.min(until, offset + CHUNK);
    const left = await bytes(a, offset, end, signal);
    const right = await bytes(b, offset, end, signal);
    for (let i = 0; i < left.length; i++) if (left[i] !== right[i]) return false;
  }
  return true;
}

/** 按输入顺序返回字节相同的文件下标组。没有原文件的项目单独计数。 */
export async function sameFiles(files, { signal, onProgress } = {}) {
  signal?.throwIfAborted();
  const sizes = new Map();
  let skipped = 0;
  files.forEach((file, i) => {
    if (!file?.size || typeof file.slice !== "function") {
      skipped++;
      return;
    }
    if (!sizes.has(file.size)) sizes.set(file.size, []);
    sizes.get(file.size).push(i);
  });
  const duplicates = [];
  let done = 0;
  const candidates = [...sizes.values()].filter(batch => batch.length > 1);
  const total = candidates.reduce((n, batch) => n + batch.length, 0);
  for (const batch of candidates) {
    const size = files[batch[0]].size;
    const byHead = new Map();
    for (const i of batch) {
      const head = await sample(files[i], 0, Math.min(SAMPLE, size), signal);
      if (!byHead.has(head)) byHead.set(head, []);
      byHead.get(head).push(i);
    }
    for (const indices of byHead.values()) {
      // 仅在多个同头文件可能两两反复读取时加读尾部。已比较的首尾不再读取。
      const until = indices.length > 2 ? Math.max(SAMPLE, size - SAMPLE) : size;
      const byTail = new Map();
      for (const i of indices) {
        const tail = await sample(files[i], until, size, signal);
        if (!byTail.has(tail)) byTail.set(tail, []);
        const groups = byTail.get(tail);
        let match;
        for (const group of groups) {
          if (await sameBody(files[group[0]], files[i], until, signal)) {
            match = group;
            break;
          }
        }
        if (match) {
          if (match.length === 1) duplicates.push(match);
          match.push(i);
        } else {
          groups.push([i]);
        }
        onProgress?.(++done, total);
        signal?.throwIfAborted();
      }
    }
  }
  duplicates.sort((a, b) => b.length - a.length || a[0] - b[0]);
  return { groups: duplicates, skipped };
}

/** 仅为已逐字节核对的组提供快捷勾选。优先留有编辑的版本，否则留列表第一张。 */
export function uneditedCopies(groups, docs) {
  const picks = [];
  for (const group of groups) {
    const keep = group.find(i => docs[i]?.edited) ?? group[0];
    for (const i of group) {
      if (i !== keep && docs[i] && !docs[i].edited) picks.push(i);
    }
  }
  return picks;
}
