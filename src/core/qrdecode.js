// 扫图里的二维码：把一张图的像素交给 jsQR 读回来。
// jsQR 是纯 JS（Apache-2.0），不吃 DOM，所以这一层在 Node 里也能测。

import jsQR from "jsqr";

/**
 * 从 RGBA 像素里读一个二维码。
 * @param {Uint8ClampedArray|Uint8Array} data
 * @param {number} width
 * @param {number} height
 * @param {{invert?:boolean}} [opts] invert 为 true 时连反色码一起试（默认就试）
 * @returns {{text:string, bytes:number, version:number, corners:{x:number,y:number}[]}|null}
 */
export function decodeQr(data, width, height, opts = {}) {
  if (!data || !width || !height) return null;
  if (data.length < width * height * 4) return null;
  const o = opts ?? {};
  const got = jsQR(data, width, height, {
    // 白码黑底（反色）在贴纸、屏幕上很常见，两种都试
    inversionAttempts: o.invert === false ? "dontInvert" : "attemptBoth",
  });
  if (!got || typeof got.data !== "string") return null;
  const loc = got.location ?? {};
  const corners = ["topLeftCorner", "topRightCorner", "bottomRightCorner", "bottomLeftCorner"]
    .map((k) => loc[k])
    .filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y))
    .map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }));
  return {
    text: got.data,
    bytes: new TextEncoder().encode(got.data).length,
    version: Number.isFinite(got.version) ? got.version : 0,
    corners,
  };
}

/** 把结果里最长的一行折一下，够界面上显示即可 */
export function firstLine(text, max = 120) {
  const s = String(text ?? "").split("\n")[0] ?? "";
  return s.length > max ? `${s.slice(0, max)}…` : s;
}
