// 首页只载入常用工具，其余图标在首次打开分区或查看收藏时补齐。
import { editShortcuts, layoutShortcuts } from "./shortcuts.js";
import HOME from "./home.js";

/** 开始分区的图标（主包自带） */
export const ICONS = HOME;
export const SHORTCUTS = { ...editShortcuts, ...layoutShortcuts };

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
