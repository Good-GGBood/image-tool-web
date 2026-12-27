// JPEG 结构体检：不解像素，只走文件里的段 —— 量化表、采样因子、扫描段、重启间隔、附加数据。
//
// 跟「画质体检」的分工：那个量的是像素（锐度、噪点、块效应、边缘宽度），
// 这个读的是**文件怎么存下来的**。两者互补：
//   画质体检说「这张看起来有多糊」，JPEG 体检说「它是按 q72、4:2:0 存的」。
// 好处是它极快（一张 4000×3000 也只是走几 KB 的段头），而且能回答像素指标答不出的问题。
//
// 三个必须说清的事：
//   1. 「估计质量」是按 IJG 标准量化表反推的。相机、Photoshop、mozjpeg、各家手机都会改表，
//      自定义表只能给「最接近的 q」加一个残差，残差大就说明表不是标准表。
//   2. 文件里没有「被存过几次」这个字段。表能看出「最后一次是按什么质量存的」，看不出历史。
//   3. 量化表按 zigzag 顺序存，要显示成 8×8 方块必须先摆回栅格顺序。
//
// 零 DOM：段解析与反推都在这里，面板只负责画。

/** JPEG 段标记名（只列常见的，其余显示十六进制） */
export const MARKERS = {
  0xc0: "SOF0 基线",
  0xc1: "SOF1 扩展顺序",
  0xc2: "SOF2 渐进",
  0xc3: "SOF3 无损",
  0xc5: "SOF5",
  0xc6: "SOF6",
  0xc7: "SOF7",
  0xc9: "SOF9 算术",
  0xca: "SOF10 渐进算术",
  0xcb: "SOF11",
  0xcd: "SOF13",
  0xce: "SOF14",
  0xcf: "SOF15",
  0xc4: "DHT 霍夫曼表",
  0xdb: "DQT 量化表",
  0xdd: "DRI 重启间隔",
  0xda: "SOS 扫描开始",
  0xd9: "EOI 结束",
  0xfe: "COM 注释",
};

export const APP_NAMES = {
  0xe0: "JFIF",
  0xe1: "Exif / XMP",
  0xe2: "ICC 色彩配置",
  0xec: "Ducky",
  0xed: "Photoshop (IPTC)",
  0xee: "Adobe",
  0xef: "Adobe",
};

/** zigzag 序号 → 栅格序号。DQT 里 64 个数是按 zigzag 顺序排的。 */
export const ZIGZAG = [
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5,
  12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51,
  58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
];

/** IJG 标准亮度量化表（栅格顺序，质量 50） */
export const STD_LUMA = [
  16, 11, 10, 16, 24, 40, 51, 61,
  12, 12, 14, 19, 26, 58, 60, 55,
  14, 13, 16, 24, 40, 57, 69, 56,
  14, 17, 22, 29, 51, 87, 80, 62,
  18, 22, 37, 56, 68, 109, 103, 77,
  24, 35, 55, 64, 81, 104, 113, 92,
  49, 64, 78, 87, 103, 121, 120, 101,
  72, 92, 95, 98, 112, 100, 103, 99,
];

/** IJG 标准色度量化表（栅格顺序，质量 50） */
export const STD_CHROMA = [
  17, 18, 24, 47, 99, 99, 99, 99,
  18, 21, 26, 66, 99, 99, 99, 99,
  24, 26, 56, 99, 99, 99, 99, 99,
  47, 66, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99,
];

const STD = [STD_LUMA, STD_CHROMA];

/** IJG 缩放：质量 q 对应的百分比因子（libjpeg 的 jpeg_quality_scaling 逆运算） */
export function scaleOf(quality) {
  const q = Math.min(100, Math.max(1, Math.round(quality)));
  return q < 50 ? Math.floor(5000 / q) : 200 - 2 * q;
}

/** 按质量生成一张标准表（栅格顺序）。给对照用，也给测试当夹具。 */
export function tableFor(quality, kind = "luma") {
  const std = STD[kind === "chroma" ? 1 : 0];
  const scale = scaleOf(quality);
  return std.map((v) => Math.min(255, Math.max(1, Math.floor((v * scale + 50) / 100))));
}

/**
 * 按 IJG 标准表反推质量：把 q 从 1 到 100 都生成一遍，取残差最小的那个。
 * @param {ArrayLike<number>} raster 栅格顺序的 64 个数
 * @returns {{quality:number, error:number, kind:"luma"|"chroma"}}
 */
export function estimateQuality(raster) {
  let best = { quality: 100, error: Infinity, kind: "luma" };
  for (const kind of ["luma", "chroma"]) {
    for (let q = 1; q <= 100; q += 1) {
      const std = tableFor(q, kind);
      let err = 0;
      for (let i = 0; i < 64; i += 1) err += Math.abs((raster[i] ?? 0) - std[i]);
      // 色度表满量程差距大，除以 64 归一后统一比
      const norm = err / 64;
      if (norm < best.error) best = { quality: q, error: norm, kind };
    }
  }
  return best;
}

/** 组件采样因子 → 人话 */
export function subsampling(components) {
  if (!components || !components.length) return "未知";
  const y = components[0];
  const c = components.find((x) => x.id !== y.id) ?? null;
  if (!c) return "单通道";
  const h = y.h;
  const v = y.v;
  if (h === 1 && v === 1) return "4:4:4（不降采样）";
  if (h === 2 && v === 1) return "4:2:2（横向减半）";
  if (h === 1 && v === 2) return "4:4:0（纵向减半）";
  if (h === 2 && v === 2) return "4:2:0（横竖都减半，最常见）";
  if (h === 4 && v === 1) return "4:1:1（横向四分之一）";
  if (h === 4 && v === 2) return "4:1:0";
  return `${h}×${v} 采样`;
}

/**
 * 走一遍 JPEG 段。不解像素，只读段头。
 * @param {Uint8Array} bytes
 */
export function parseJpeg(bytes) {
  const out = {
    isJpeg: false,
    width: 0,
    height: 0,
    progressive: false,
    components: [],
    tables: [],
    scans: 0,
    restartInterval: 0,
    apps: [],
    comments: [],
    markers: [],
    hasExif: false,
    hasIcc: false,
    hasAdobe: false,
    eoiAt: -1,
    trailing: 0,
    truncated: false,
  };
  if (!bytes || bytes.length < 4) return out;
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return out;
  out.isJpeg = true;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 2;
  let guard = 0;
  while (p + 1 < bytes.length) {
    if ((guard += 1) > 100000) break;
    if (bytes[p] !== 0xff) {
      // 段外有杂字节：跳过，不当致命错误
      p += 1;
      continue;
    }
    let marker = bytes[p + 1];
    // 填充的 0xFF
    while (marker === 0xff && p + 2 < bytes.length) {
      p += 1;
      marker = bytes[p + 1];
    }
    p += 2;
    if (marker === 0xd9) {
      out.eoiAt = p - 2;
      out.trailing = Math.max(0, bytes.length - p);
      out.markers.push(0xd9);
      break;
    }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      out.markers.push(marker);
      continue;
    }
    if (p + 2 > bytes.length) {
      out.truncated = true;
      break;
    }
    const len = view.getUint16(p);
    if (len < 2 || p + len > bytes.length) {
      out.truncated = true;
      break;
    }
    const body = p + 2;
    const end = p + len;
    out.markers.push(marker);

    if (marker === 0xdb) {
      let q = body;
      while (q < end) {
        const pq = bytes[q] >> 4;
        const tq = bytes[q] & 0x0f;
        q += 1;
        const values = new Array(64);
        const raster = new Array(64).fill(0);
        for (let k = 0; k < 64; k += 1) {
          const v = pq ? view.getUint16(q + k * 2) : bytes[q + k];
          values[k] = v;
          raster[ZIGZAG[k]] = v;
        }
        q += pq ? 128 : 64;
        out.tables.push({ id: tq, precision: pq ? 16 : 8, values, raster });
      }
    } else if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      out.height = view.getUint16(body + 1);
      out.width = view.getUint16(body + 3);
      out.progressive = marker === 0xc2 || marker === 0xca;
      out.frameMarker = marker;
      const n = bytes[body + 5];
      for (let i = 0; i < n; i += 1) {
        const o = body + 6 + i * 3;
        if (o + 2 >= end) break;
        out.components.push({ id: bytes[o], h: bytes[o + 1] >> 4, v: bytes[o + 1] & 0x0f, tq: bytes[o + 2] });
      }
    } else if (marker === 0xdd) {
      out.restartInterval = view.getUint16(body);
    } else if (marker === 0xda) {
      out.scans += 1;
      // 跳过熵编码数据：找下一个真正的段标记（0xFF 后面不是 0x00 也不是 RSTn）
      let s = end;
      while (s + 1 < bytes.length) {
        if (bytes[s] === 0xff) {
          const m = bytes[s + 1];
          if (m !== 0x00 && !(m >= 0xd0 && m <= 0xd7) && m !== 0xff) break;
        }
        s += 1;
      }
      p = s;
      continue;
    } else if (marker >= 0xe0 && marker <= 0xef) {
      const name = APP_NAMES[marker] ?? `APP${marker - 0xe0}`;
      out.apps.push({ marker, name, size: len });
      if (marker === 0xe1) {
        const tag = String.fromCharCode(bytes[body] ?? 0, bytes[body + 1] ?? 0, bytes[body + 2] ?? 0, bytes[body + 3] ?? 0);
        if (tag === "Exif") out.hasExif = true;
      }
      if (marker === 0xe2) out.hasIcc = true;
      if (marker === 0xee) out.hasAdobe = true;
    } else if (marker === 0xfe) {
      let s = "";
      for (let i = body; i < Math.min(end, body + 200); i += 1) s += String.fromCharCode(bytes[i]);
      out.comments.push(s);
    }
    p = end;
  }
  if (out.eoiAt < 0) out.trailing = 0;
  return out;
}

/**
 * 体检汇总：解析 + 反推质量 + 人话结论。
 * @param {Uint8Array} bytes
 */
export function summary(bytes) {
  const info = parseJpeg(bytes);
  if (!info.isJpeg) {
    return { ...info, quality: null, sampling: "未知", verdict: ["这不是 JPEG：没有量化表，也没有色度采样。"] };
  }
  const luma = info.tables[0] ? estimateQuality(info.tables[0].raster) : null;
  const chroma = info.tables[1] ? estimateQuality(info.tables[1].raster) : null;
  const sampling = subsampling(info.components);
  const verdict = [];
  if (luma) {
    const tag = luma.error <= 1.5 ? "标准表" : luma.error <= 6 ? "接近标准表" : "自定义表";
    verdict.push(`亮度量化表最接近 IJG q${luma.quality}（残差 ${luma.error.toFixed(1)}，${tag}）`);
  }
  if (info.progressive) verdict.push("渐进式（progressive）：先存整体轮廓再补细节，同样质量通常比基线小几个百分点");
  if (sampling.startsWith("4:2:0")) verdict.push("4:2:0 色度减半：彩色边缘会发灰，红色/蓝色交界最容易看出来");
  if (info.restartInterval) verdict.push(`每 ${info.restartInterval} 个 MCU 插一次重启标记：抗损坏，但略增体积`);
  if (info.scans > 1) verdict.push(`共 ${info.scans} 个扫描段`);
  if (info.trailing > 0) verdict.push(`EOI 之后还有 ${info.trailing} 字节附加数据（动图封面、厂商私有数据或被追加的内容）`);
  if (info.truncated) verdict.push("文件在段中间就结束了：可能被截断");
  return { ...info, quality: { luma, chroma }, sampling, verdict };
}
