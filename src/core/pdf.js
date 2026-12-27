// 图片转 PDF：手写一个最小的 PDF 1.4 写入器，零依赖。
// 每页塞一张 JPEG，走 DCTDecode（PDF 原生支持 JPEG，不用重新压缩）。
// 零 DOM 依赖：只吃字节数组，Node 里能直接单测。

const PAGE_SIZES = {
  a4: [595.28, 841.89],
  letter: [612, 792],
  a5: [419.53, 595.28],
};

export const SIZES = [
  { key: "auto", label: "跟随图片" },
  { key: "a4", label: "A4" },
  { key: "a5", label: "A5" },
  { key: "letter", label: "Letter" },
];

const enc = new TextEncoder();

const ascii = (s) => enc.encode(s);

/** 把多段 Uint8Array 拼成一个，同时记录每段起点，用来算 xref 偏移 */
function build(parts) {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/**
 * 算出图片在页面里的绘制矩形。
 * @returns {{pageW:number, pageH:number, x:number, y:number, w:number, h:number}}
 */
export function layout(imgW, imgH, size = "auto", margin = 0, orientation = "portrait") {
  const box = Object.hasOwn(PAGE_SIZES, size) && PAGE_SIZES[size];
  if (!box) {
    // 跟随图片：72dpi 直接把像素当点用
    return { pageW: imgW, pageH: imgH, x: 0, y: 0, w: imgW, h: imgH };
  }
  const landscape = orientation === "landscape" || (orientation === "auto" && imgW > imgH);
  const [pw, ph] = landscape ? [box[1], box[0]] : box;
  const m = Math.max(0, Math.min(margin, Math.min(pw, ph) / 3));
  const availW = pw - m * 2;
  const availH = ph - m * 2;
  const k = Math.min(availW / imgW, availH / imgH);
  const w = imgW * k;
  const h = imgH * k;
  return { pageW: pw, pageH: ph, x: (pw - w) / 2, y: (ph - h) / 2, w, h };
}

const n = (v) => (Math.round(v * 100) / 100).toString();

/**
 * @param {{jpeg: Uint8Array, width: number, height: number}[]} pages
 * @param {{size?: string, margin?: number, title?: string, orientation?: string, sheet?: {w:number,h:number}}} opts
 * @returns {Uint8Array}
 */
export function createPdf(pages, opts = {}) {
  return build(pdfParts(pages, opts));
}

/** 浏览器保留每页 JPEG 的 Blob，不再为全部图片创建字节数组和等大的合并缓冲。 */
export function createPdfBlob(pages, opts = {}) {
  return new Blob(pdfParts(pages, opts), { type: "application/pdf" });
}

function pdfParts(pages, opts) {
  const { size = "auto", margin = 0, title = "images", orientation = "portrait" } = opts;
  if (!pages.length) throw new Error("没有可导出的图片");

  // 联系表和印张已经在图内排好页边距。用纸张毫米尺寸决定 PDF 点数，DPI 只改变嵌图分辨率。
  let sheetBox;
  if (opts.sheet) {
    const { w, h } = opts.sheet;
    if (![w, h].every(v => Number.isFinite(v) && v > 0)) throw new Error("纸张宽高必须为正数");
    const pageW = w * 72 / 25.4;
    const pageH = h * 72 / 25.4;
    sheetBox = { pageW, pageH, x: 0, y: 0, w: pageW, h: pageH };
  }

  const parts = [];
  const offsets = []; // offsets[objNum] = 字节偏移
  let cursor = 0;

  const push = (part) => {
    parts.push(part);
    cursor += part.size ?? part.length;
    if (cursor > 9999999999) throw new Error("PDF 超出交叉引用表的大小上限，请分批导出");
  };

  // 对象号：1 目录，2 页面树，之后每页 3 个（页面 / 内容 / 图像）
  const objCount = 2 + pages.length * 3;

  const startObj = (num) => {
    offsets[num] = cursor;
    push(ascii(`${num} 0 obj\n`));
  };
  const endObj = () => push(ascii("endobj\n"));

  // 文件头（带一个高位字节，告诉工具这是二进制文件）
  push(ascii("%PDF-1.4\n"));
  push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  startObj(1);
  push(ascii("<< /Type /Catalog /Pages 2 0 R >>\n"));
  endObj();

  const kids = pages.map((_, i) => `${3 + i * 3} 0 R`).join(" ");
  startObj(2);
  push(ascii(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>\n`));
  endObj();

  pages.forEach((page, i) => {
    const pageNum = 3 + i * 3;
    const contentNum = pageNum + 1;
    const imageNum = pageNum + 2;
    const box = sheetBox ?? layout(page.width, page.height, size, margin, orientation);

    startObj(pageNum);
    push(
      ascii(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${n(box.pageW)} ${n(box.pageH)}] ` +
          `/Resources << /XObject << /Im0 ${imageNum} 0 R >> >> /Contents ${contentNum} 0 R >>\n`,
      ),
    );
    endObj();

    // PDF 原点在左下角，图片要往上抬一个高度
    const content = `q\n${n(box.w)} 0 0 ${n(box.h)} ${n(box.x)} ${n(box.pageH - box.y - box.h)} cm\n/Im0 Do\nQ\n`;
    startObj(contentNum);
    push(ascii(`<< /Length ${content.length} >>\nstream\n`));
    push(ascii(content));
    push(ascii("endstream\n"));
    endObj();

    startObj(imageNum);
    push(
      ascii(
        `<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} ` +
          `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpeg.size ?? page.jpeg.length} >>\nstream\n`,
      ),
    );
    push(page.jpeg);
    push(ascii("\nendstream\n"));
    endObj();
  });

  // xref：每个对象一行 20 字节（含行尾空格）
  const xrefAt = cursor;
  push(ascii(`xref\n0 ${objCount + 1}\n`));
  push(ascii("0000000000 65535 f \n"));
  for (let i = 1; i <= objCount; i++) {
    push(ascii(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`));
  }

  // ID 必须是十六进制串，随便给个稳定值即可（不做加密用途）
  const id = (title.length * 7919 + pages.length * 104729 + cursor).toString(16).padStart(16, "0").slice(-16);
  push(
    ascii(
      `trailer
<< /Size ${objCount + 1} /Root 1 0 R /ID [<${id}> <${id}>] >>
` +
        `startxref
${xrefAt}
%%EOF
`,
    ),
  );

  return parts;
}

/** 把字节按 ASCII 摊平成文本（非可打印字节换成空格），供测试与界面校验用 */
function toAscii(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i++) {
    const c = bytes[i];
    s += c >= 32 && c < 127 ? String.fromCharCode(c) : c === 10 ? "\n" : " ";
  }
  return s;
}

/** 从导出的 PDF 里读回页数 */
export function countPdfPages(bytes) {
  return (toAscii(bytes).match(/\/Type \/Page[^s]/g) || []).length;
}

/** 读回 trailer 里的 startxref，测试用它确认 xref 偏移确实指到 xref 关键字 */
export function readStartXref(bytes) {
  const m = toAscii(bytes).match(/startxref\s+(\d+)/);
  return m ? Number(m[1]) : -1;
}
