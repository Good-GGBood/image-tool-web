// 把「这一张调好的参数」搬到列表里别的图上 —— 几十张照片不可能一张张重调，但可以先调好一张再套。
//
// 参数分三类，搬运规则不一样：
//   ① 跟位置无关的（调色、曲线、各种效果的强度、水印的不透明度…）：原样搬，尺寸变了也照样成立。
//   ② 绑在像素坐标上的（裁剪框、打码框）：**按比例缩放**。这正是「套用到全部」(core/applyall.js)
//      当初绕着走的那部分 —— 它只在导出时用，位置类一律不套；这里要把它留下来，因为
//      "4K 上裁出的 3:2 构图" 到 "800×600" 上仍然是同一块构图，缩放就对了。
//   ③ 抄的是具体像素的（图章笔触，坐标是源图上的点）：尺寸不同就没意义，**丢掉并如实报告**，
//      不能让用户以为搬过去了。
//
// 零 DOM：纯数据进出，Node 可测。快照结构见 `workspace.js` 的 `snapshot()`。

/** 快照里属于「第 ③ 类」的字段，人话名字给面板显示用 */
export const SIZE_BOUND_LABELS = { clone: "图章笔触" };

function isSize(s) {
  return s && Number.isFinite(s.width) && Number.isFinite(s.height) && s.width > 0 && s.height > 0;
}

/**
 * 把一个像素矩形按比例从 from 尺寸搬到 to 尺寸，并钳进目标范围。
 * 缩放后宽高至少 1 像素：零面积的框在上层会变成点不中、也画不出来的东西。
 * @param {{x:number,y:number,w:number,h:number}|null|undefined} rect
 * @param {{width:number,height:number}} from
 * @param {{width:number,height:number}} to
 * @returns {{x:number,y:number,w:number,h:number}|null}
 */
export function scaleRect(rect, from, to) {
  if (!rect || typeof rect !== "object" || !isSize(from) || !isSize(to)) return null;
  const sx = to.width / from.width;
  const sy = to.height / from.height;
  let w = Math.max(1, Math.round(Number(rect.w) * sx || 0));
  let h = Math.max(1, Math.round(Number(rect.h) * sy || 0));
  w = Math.min(w, to.width);
  h = Math.min(h, to.height);
  const x = Math.min(Math.max(0, Math.round(Number(rect.x) * sx || 0)), to.width - w);
  const y = Math.min(Math.max(0, Math.round(Number(rect.y) * sy || 0)), to.height - h);
  return { x, y, w, h };
}

/**
 * 把一份快照搬到另一个尺寸的图上。
 *
 * @param {any} snap 来源图的快照（`snapshot()` 的返回值）
 * @param {{width:number,height:number}} from 来源图尺寸
 * @param {{width:number,height:number}} to 目标图尺寸
 * @param {{geometry?:boolean}} [opts] geometry=false 表示"只要调色和效果，不要裁剪/打码框"
 * @returns {{snap:any, dropped:string[]}} dropped 是被丢掉的第 ③ 类参数（人话名字）
 */
export function remapSnapshot(snap, from, to, { geometry = true } = {}) {
  if (!snap || typeof snap !== "object") return { snap, dropped: [] };
  if (!isSize(from) || !isSize(to)) return { snap, dropped: [] };
  const same = from.width === to.width && from.height === to.height;
  const dropped = [];

  const prev = snap.state && typeof snap.state === "object" ? snap.state : null;
  const state = prev
    ? {
        ...prev,
        // 不套几何时给整幅：目标图原样全留着，只是把颜色/效果套上去
        crop: geometry ? (scaleRect(prev.crop, from, to) ?? { x: 0, y: 0, w: to.width, h: to.height }) : { x: 0, y: 0, w: to.width, h: to.height },
        // resize 是"产物要多大"，跟哪张图无关，照搬
        resize: prev.resize ? { ...prev.resize } : null,
      }
    : null;

  const regions = geometry
    ? (Array.isArray(snap.regions) ? snap.regions : [])
        .map((r) => {
          const box = scaleRect(r, from, to);
          return box ? { ...box, mode: r.mode, strength: r.strength } : null;
        })
        .filter(Boolean)
    : [];

  const cloneIn = snap.clone && Array.isArray(snap.clone.strokes) ? snap.clone.strokes : [];
  const keepClone = same && geometry && cloneIn.length > 0;
  if (cloneIn.length && !keepClone) dropped.push(SIZE_BOUND_LABELS.clone);

  return {
    snap: {
      ...snap,
      state,
      regions,
      clone: snap.clone ? { ...snap.clone, strokes: keepClone ? cloneIn.map((s) => ({ ...s })) : [] } : snap.clone,
    },
    dropped,
  };
}
