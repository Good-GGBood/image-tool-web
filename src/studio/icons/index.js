// 功能区图标：按分区拆开，主包只装「开始」那 11 个。
//
// 为什么拆：228 个内联 SVG 一共 76 KB，全塞进主包 —— 而首屏只画「开始」那 11 个按钮，
// 另外 217 个要等用户点「修图 / 版式」才看得见。拆完主包少 71 KB（gzip 少 10 KB），
// 两个懒模块在首屏画完之后空闲时预取，用户真去切分区时早就在了。
//
// 图标值本身没动，只是搬了家：icons/home.js · icons/edit.js · icons/layout.js。

import HOME from "./home.js";

/** 开始分区的图标（主包自带） */
export const ICONS = HOME;

const LOADERS = {
  home: () => Promise.resolve(HOME),
  edit: () => import("./edit.js").then((m) => m.default),
  layout: () => import("./layout.js").then((m) => m.default),
};

const loaded = new Map([["home", HOME]]);

/** 这个分区的图标到了没有 */
export function hasIcons(tab) {
  return loaded.has(tab);
}

/** 取一个分区的图标（已加载就直接给，否则拉一次） */
export async function loadIcons(tab) {
  const hit = loaded.get(tab);
  if (hit) return hit;
  const load = LOADERS[tab];
  if (!load) return ICONS;
  const map = await load();
  loaded.set(tab, map);
  return map;
}
