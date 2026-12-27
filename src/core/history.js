// 撤销栈：只存"能序列化的编辑状态"，不存图片本身。
// 零 DOM 依赖，纯数据进出，Node 可测。
//
// 每步可以带一张缩略图（data URL，几十像素见方），只给历史列表看。
// 它不进 value、也不参与"这一步是否和上一步重复"的判断 —— 缩略图是标注，不是状态。

/** 栈深上限。40 步够回退到"我刚试了半天的那个效果之前"。 */
export const LIMIT = 40;

/** 一步没带名字时的兜底标签 */
export const UNNAMED = "编辑";

/**
 * @param {number} limit
 * @returns {{push(value:any, label?:string, thumb?:string|null|(()=>string|null)):boolean, undo():{value:any}|null, redo():{value:any}|null,
 *            goto(index:number):{value:any}|null,
 *            entries():{index:number,label:string,current:boolean,thumb:string|null}[],
 *            canUndo():boolean, canRedo():boolean, size():number, index():number,
 *            reset(value:any):void, current():any}}
 */
export function createHistory(limit = LIMIT) {
  /** 栈里每格是 `{ value, label, thumb }`；label 和 thumb 都只给人看，不参与"这一步是否重复"的判断 */
  let stack = [];
  let at = -1;

  const key = (v) => {
    try {
      return JSON.stringify(v);
    } catch {
      // BigInt / 循环引用之类：当成"每次都不一样"，宁可多存一步也不要静默丢失撤销
      return `#${Math.random()}`;
    }
  };

  /**
   * 压一步。与当前状态相同则不压（拖滑杆会连发几十次，全压进去栈就废了）。
   * @param {any} value
   * @param {string} [label] 这一步叫什么（面板标题），只用于历史列表显示
   * @param {string|null|(()=>string|null)} [thumb] 缩略图 data URL，或仅新增历史时调用的生成函数
   */
  function push(value, label = UNNAMED, thumb = null) {
    const k = key(value);
    if (at >= 0 && key(stack[at].value) === k) return false;
    if (typeof thumb === "function") thumb = thumb();
    // 撤销到中间再改：把"未来"砍掉，否则新状态会接在旧分支后面
    stack = stack.slice(0, at + 1);
    stack.push({ value, label: label || UNNAMED, thumb: thumb || null });
    if (stack.length > limit) stack = stack.slice(stack.length - limit);
    at = stack.length - 1;
    return true;
  }

  function undo() {
    if (at <= 0) return null;
    at -= 1;
    return { value: stack[at].value };
  }

  function redo() {
    if (at >= stack.length - 1) return null;
    at += 1;
    return { value: stack[at].value };
  }

  /** 直接跳到第 index 步（历史列表点一下就走这条）。越界或原地不动返回 null。 */
  function goto(index) {
    if (!Number.isInteger(index) || index < 0 || index >= stack.length || index === at) return null;
    at = index;
    return { value: stack[at].value };
  }

  return {
    push,
    undo,
    redo,
    goto,
    canUndo: () => at > 0,
    canRedo: () => at < stack.length - 1,
    size: () => stack.length,
    index: () => at,
    current: () => (at >= 0 ? stack[at].value : null),
    /** 历史列表用：从老到新，`current` 标出当前停在哪一步 */
    entries: () => stack.map((s, i) => ({ index: i, label: s.label, current: i === at, thumb: s.thumb ?? null })),
    /** 换图时清空：撤销不能跨图，否则会把上一张的裁剪框套到新图上 */
    reset(value, label = UNNAMED, thumb = null) {
      stack = [];
      at = -1;
      if (value !== undefined) push(value, label, thumb);
    },
  };
}
