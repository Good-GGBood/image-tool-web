// 编辑存档：把"这张图 + 这些参数"写成一个能存、能读回来的小对象。
// 零 DOM 依赖，纯数据进出，Node 可测。
//
// 为什么不直接存快照：快照是给撤销栈用的，里面没有"这是哪张图"。存档要能跨会话认回来，
// 所以带上文件名、类型、尺寸和时间，并且有一个版本号 —— 参数结构以后变了，旧存档要能被
// 认出来并丢掉，而不是把半截参数套到新图上。
//
// 「改过没有」不在这里判断：撤销栈里第 0 步就是刚打开那张图的样子，
// `history.size() > 1` 就是"动过"。少一个需要维护的默认值表。

/** 存档格式版本。参数结构变了就 +1，旧存档会被当成"不认识的版本"丢掉。 */
export const VERSION = 1;

/**
 * @typedef {{v:number, at:number, doc:{name:string,type:string,width:number,height:number,size:number}, state:any}} Recipe
 */

/**
 * 把快照包装成存档。
 * @param {any} state 撤销栈里的那份快照
 * @param {{name:string,type?:string,width:number,height:number,size:number}} doc
 * @param {number} [at] 时间戳（毫秒），默认取现在
 * @returns {Recipe}
 */
export function toRecipe(state, doc, at = Date.now()) {
  return {
    v: VERSION,
    at,
    doc: {
      name: String(doc?.name ?? "image"),
      type: String(doc?.type ?? "image/png"),
      width: Math.round(Number(doc?.width) || 0),
      height: Math.round(Number(doc?.height) || 0),
      size: Math.round(Number(doc?.size) || 0),
    },
    state,
  };
}

/**
 * 读存档。坏掉的、版本不对的、缺字段的一律返回 `{ ok: false }`，
 * 调用方据此决定"当作没有存档"，不用 try/catch 包一层。
 * @param {unknown} raw
 * @returns {{ok:true, recipe:Recipe}|{ok:false, reason:string}}
 */
export function parseRecipe(raw) {
  if (!raw || typeof raw !== "object") return { ok: false, reason: "empty" };
  const r = /** @type {any} */ (raw);
  if (r.v !== VERSION) return { ok: false, reason: r.v == null ? "no-version" : "version" };
  if (!r.state || typeof r.state !== "object") return { ok: false, reason: "no-state" };
  if (!r.doc || typeof r.doc.name !== "string") return { ok: false, reason: "no-doc" };
  if (!Number.isFinite(r.at)) return { ok: false, reason: "no-time" };
  return { ok: true, recipe: r };
}

/**
 * 存档的人话摘要，给恢复提示条用。
 * @param {Recipe} recipe
 * @returns {string}
 */
export function describeRecipe(recipe) {
  const { name, width, height } = recipe.doc;
  return `${name} · ${width} × ${height}`;
}
