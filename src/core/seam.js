// 内容识别缩放：不把整张图等比压扁，而是沿着「最不心疼的那条缝」一列一列抽掉。
//
// 缝（seam）是自上而下每行取一个像素、左右相邻两行最多差一格的路径。它的能量是路径
// 上所有像素的梯度之和，找能量最低的那条就是一次最省事的删列。删掉之后再找下一条，
// 反复到目标宽度为止。这样天空、墙面、水面会被抽走，人脸的边缘留在原处。
//
// 能量图取「亮度梯度的模」。梯度大代表这里有边、有细节，删掉就会看出来；梯度小代表
// 这一片本来就平滑，抽走一列没人发现。取亮度而不是取三通道，是为了让红绿两块同样
// 亮的色块之间不被当成「没边」—— 那确实是没边，但那种地方删了会出现色带，所以
// 下面还按「颜色差」补了一份色度梯度。

// 规划用的工作图很小：找缝是 O(像素 × 条数)，一条 30 万像素的图抽 200 条只要半秒多，
// 40 万以上就开始卡手了。缝的路径本来就平缓，缩到这个尺度落回原图仍然贴着内容走。
const PLAN_PIXELS = 280000;

/** 亮度 + 色度梯度合成能量图 */
export function energyOf(data, w, h) {
  const out = new Float32Array(w * h);
  const lum = new Float32Array(w * h);
  for (let i = 0, p = 0; i < lum.length; i += 1, p += 4) {
    lum[i] = data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114;
  }
  for (let y = 0; y < h; y += 1) {
    const yy = y * w;
    const up = (y > 0 ? y - 1 : 0) * w;
    const dn = (y < h - 1 ? y + 1 : h - 1) * w;
    for (let x = 0; x < w; x += 1) {
      const xl = x > 0 ? x - 1 : 0;
      const xr = x < w - 1 ? x + 1 : w - 1;
      // 亮度梯度：中心差分
      const gx = lum[yy + xr] - lum[yy + xl];
      const gy = lum[dn + x] - lum[up + x];
      // 颜色梯度：同位置三通道各自的中心差分，取最大分量
      const p = (yy + x) * 4;
      const pl = (yy + xl) * 4;
      const pr = (yy + xr) * 4;
      const pu = (up + x) * 4;
      const pd = (dn + x) * 4;
      let cg = 0;
      for (let c = 0; c < 3; c += 1) {
        const dx = data[pr + c] - data[pl + c];
        const dy = data[pd + c] - data[pu + c];
        const m = Math.sqrt(dx * dx + dy * dy);
        if (m > cg) cg = m;
      }
      out[yy + x] = Math.sqrt(gx * gx + gy * gy) + cg * 0.5;
    }
  }
  return out;
}

/** 转置像素：交换宽高，用来把「横向抽行」变成「纵向抽列」 */
function transpose(data, w, h) {
  const out = new Uint8ClampedArray(data.length);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const s = (y * w + x) * 4;
      const d = (x * h + y) * 4;
      out[d] = data[s];
      out[d + 1] = data[s + 1];
      out[d + 2] = data[s + 2];
      out[d + 3] = data[s + 3];
    }
  }
  return out;
}

/**
 * 一次算出「要删哪几条缝」，全部在原图坐标里，且两两不重叠。
 *
 * 做法不是「删一条、重算一次」—— 那样每条缝都要重扫全图，200 条就是 200 遍，
 * 一条 6 毫秒也要一秒多。这里改成：找一条缝，把这条缝上的像素「加一笔很重的罚款」，
 * 再找下一条；下一遍的 DP 自己就会绕开这些格子。找完 200 条再一次性删。
 * 代价是每次多趟 DP 共用同一张能量图，换来的是不用反复重算能量、不用反复拷像素。
 */
export function seamPlan(data, w, h, targetWidth, { maxPixels = PLAN_PIXELS } = {}) {
  const scale = Math.min(1, Math.sqrt(maxPixels / (w * h)));
  const ww = Math.max(1, Math.round(w * scale));
  const wh = Math.max(1, Math.round(h * scale));
  // 小图按「面积平均」取样：直接抽点会让小图满是锯齿，能量图全是假边
  const small = new Uint8ClampedArray(ww * wh * 4);
  for (let y = 0; y < wh; y += 1) {
    const y0 = Math.floor((y * h) / wh);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * h) / wh));
    for (let x = 0; x < ww; x += 1) {
      const x0 = Math.floor((x * w) / ww);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * w) / ww));
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let n = 0;
      for (let sy = y0; sy < y1; sy += 1) {
        for (let sx = x0; sx < x1; sx += 1) {
          const p = (sy * w + sx) * 4;
          r += data[p];
          g += data[p + 1];
          b += data[p + 2];
          a += data[p + 3];
          n += 1;
        }
      }
      const q = (y * ww + x) * 4;
      small[q] = r / n;
      small[q + 1] = g / n;
      small[q + 2] = b / n;
      small[q + 3] = a / n;
    }
  }

  const want = Math.max(1, Math.min(ww, Math.round((targetWidth / w) * ww)));
  const count = ww - want;
  const energy = energyOf(small, ww, wh);

  // 罚款要压过「走完整条缝」的总能量，才能保证下一遍一定绕开
  let maxE = 0;
  for (let i = 0; i < energy.length; i += 1) if (energy[i] > maxE) maxE = energy[i];
  const fine = (maxE + 1) * wh * 4;

  const work = Float64Array.from(energy);
  const seams = [];
  const cost = new Float64Array(ww * wh);
  const from = new Int8Array(ww * wh);
  for (let k = 0; k < count; k += 1) {
    for (let x = 0; x < ww; x += 1) cost[x] = work[x];
    for (let y = 1; y < wh; y += 1) {
      const row = y * ww;
      const prev = row - ww;
      for (let x = 0; x < ww; x += 1) {
        let best = cost[prev + x];
        let dir = 0;
        if (x > 0 && cost[prev + x - 1] < best) { best = cost[prev + x - 1]; dir = -1; }
        if (x < ww - 1 && cost[prev + x + 1] < best) { best = cost[prev + x + 1]; dir = 1; }
        cost[row + x] = work[row + x] + best;
        from[row + x] = dir;
      }
    }
    const last = (wh - 1) * ww;
    let bx = 0;
    let bv = cost[last];
    for (let x = 1; x < ww; x += 1) {
      if (cost[last + x] < bv) { bv = cost[last + x]; bx = x; }
    }
    const seam = new Int32Array(wh);
    let x = bx;
    for (let y = wh - 1; y >= 0; y -= 1) {
      seam[y] = x;
      work[y * ww + x] += fine;
      x += from[y * ww + x];
      if (x < 0) x = 0;
      if (x > ww - 1) x = ww - 1;
    }
    seams.push(seam);
  }

  return { seams, workWidth: ww, workHeight: wh, width: w, height: h, targetWidth, fine };
}

/**
 * 把 plan 里的缝按比例落回原图，逐行删掉那些列。
 * plan 里所有缝都在同一张工作图上，落回原图时第 i 条要按「已经删掉 i 列」之后的宽度缩放。
 */
export function applyPlan(data, w, h, plan) {
  const seams = plan?.seams ?? [];
  const count = seams.length;
  const total = Math.max(0, w - Math.round(plan?.targetWidth ?? w - count));
  const nw = Math.max(1, w - total);
  const out = new Uint8ClampedArray(nw * h * 4);
  if (!count || total <= 0) {
    out.set(data.subarray(0, nw * h * 4));
    return { data: out, width: nw, height: h };
  }

  // 每条工作图上的缝负责删掉原图上的一小段（大约 w/ww 列）。
  // 各段的宽度按比例摊开，加起来正好是 total，所以最终宽度精确等于目标宽度。
  const band = new Int32Array(count);
  let prev = 0;
  for (let k = 0; k < count; k += 1) {
    const upto = Math.round(((k + 1) * total) / count);
    band[k] = upto - prev;
    prev = upto;
  }

  const marks = new Int32Array(w);
  for (let y = 0; y < h; y += 1) {
    const wy = Math.min(plan.workHeight - 1, Math.floor((y * plan.workHeight) / h));
    marks.fill(-1);
    let cursor = 0;
    for (let k = 0; k < count; k += 1) {
      const center = Math.round(((seams[k][wy] + 0.5) * w) / plan.workWidth);
      let from = center - (band[k] >> 1);
      if (from < cursor) from = cursor;
      const to = Math.min(w - 1, from + band[k] - 1);
      for (let x = from; x <= to; x += 1) marks[x] = k;
      cursor = to + 1;
      from = to;
      // 段被挤到行尾时，剩下的列只能留在右边不删（宁可少删也不重复删）
      if (cursor >= w) break;
    }

    const rowSrc = y * w * 4;
    let write = y * nw * 4;
    for (let x = 0; x < w; x += 1) {
      if (marks[x] >= 0) continue;
      const read = rowSrc + x * 4;
      out[write] = data[read];
      out[write + 1] = data[read + 1];
      out[write + 2] = data[read + 2];
      out[write + 3] = data[read + 3];
      write += 4;
      if (write >= (y + 1) * nw * 4) break;
    }
  }
  return { data: out, width: nw, height: h };
}

/**
 * 把图缩到目标宽高：先抽列，再转置着抽行。
 *
 * 两个方向都缩的时候不能「同时」算 —— 转置之后能量图要重算，所以只能一件一件来。
 * 先抽列再抽行，是因为横图的列更密（缝更短），先做便宜的那一半。
 */
export function seamResize(data, w, h, targetW, targetH, opts = {}) {
  let cur = data;
  let cw = w;
  let ch = h;
  const tw = Math.max(1, Math.min(w, Math.round(targetW || w)));
  const th = Math.max(1, Math.min(h, Math.round(targetH || h)));
  let plans = 0;

  if (tw < cw) {
    const plan = seamPlan(cur, cw, ch, tw, opts);
    const r = applyPlan(cur, cw, ch, plan);
    cur = r.data;
    cw = r.width;
    plans += 1;
  }
  if (th < ch) {
    const t = transpose(cur, cw, ch);
    const plan = seamPlan(t, ch, cw, th, opts);
    const r = applyPlan(t, ch, cw, plan);
    const back = transpose(r.data, r.width, r.height);
    cur = back;
    ch = r.width;
    plans += 1;
  }
  return { data: cur, width: cw, height: ch, plans };
}
