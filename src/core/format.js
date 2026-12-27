// 单位换算与显示辅助，不碰 DOM。

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  const digits = v >= 100 ? 0 : v >= 10 ? 1 : 2;
  return `${v.toFixed(digits)} ${units[i]}`;
}

/** "1.5mb" / "800k" / "512000" -> bytes；无法解析返回 null */
export function parseBytes(input) {
  const m = String(input).trim().toLowerCase().match(/^(\d+(?:\.\d+)?|\.\d+)\s*(?:b|([kmg])(?:i?b)?)?$/);
  if (!m) return null;
  const mult = { k: 1024, m: 1024 ** 2, g: 1024 ** 3 };
  const bytes = Math.floor(Number(m[1]) * (mult[m[2]] ?? 1));
  return Number.isSafeInteger(bytes) && bytes > 0 ? bytes : null;
}

export function formatPct(ratio, digits = 1) {
  if (!Number.isFinite(ratio)) return "—";
  return `${(ratio * 100).toFixed(digits)}%`;
}

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/** 去掉扩展名，保留目录/点号语义安全 */
export function stripExt(name) {
  const i = name.lastIndexOf(".");
  return i > 0 ? name.slice(0, i) : name;
}

export function baseName(name) {
  const s = String(name).replace(/\\/g, "/");
  const i = s.lastIndexOf("/");
  return i >= 0 ? s.slice(i + 1) : s;
}
