// 功能区图标：home（11 个）。
// 从 icons.js 拆出来的 —— 主包只装「开始」那 10 个，其余两个分区第一次切过去时才拉。
// 每个值都是一段完整的 <svg>，跟原来一字不差。

const ICONS = {
  applyall: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="2.6" y="4.4" width="7.4" height="7.4" rx="1.3"/><rect x="2.6" y="13.8" width="7.4" height="5.8" rx="1.3" opacity=".55"/><path d="M13 5.4h7.6a1.4 1.4 0 0 1 1.4 1.4v2.2" opacity=".75"/><path d="M13 10.6h6.2" opacity=".45"/><path d="M14.2 20.4c1.1-1.4 2.3-2.6 3.6-3.6l3.4 3.4" opacity=".9"/><path d="M17.8 12.6l3.4 3.4-2.2 2.2-3.4-3.4z"/></svg>`,
  batch: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="12" height="12" rx="2"/><path d="M9 21h10a2 2 0 0 0 2-2V9"/></svg>`,
  copyedit: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3.2" width="9" height="7" rx="1.5" opacity=".55"/><rect x="12" y="13.8" width="9" height="7" rx="1.5"/><path d="M7.5 10.2v2.4a2 2 0 0 0 2 2h4.4"/><path d="m12.4 12.6 1.6 1.5-1.6 1.5"/></svg>`,
  compress: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/></svg>`,
  convert: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h13l-3-3"/><path d="M20 16H7l3 3"/></svg>`,
  dupe: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="12" height="12" rx="2" opacity=".55"/><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M12.4 13.6h5.2M12.4 16.6h5.2"/></svg>`,
  info: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 11v6"/><circle cx="12" cy="7.6" r="0.9" fill="currentColor" stroke="none"/></svg>`,
  mozjpeg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M7 15.5V9.6a1.5 1.5 0 0 1 3 0v5.9"/><circle cx="15" cy="10.6" r="1.5"/><path d="M15 12.6v2.9"/></svg>`,
  open: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7h6l2 2h10v10H3z"/></svg>`,
  remove: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>`,
  shrink: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3H4v5M15 3h5v5M9 21H4v-5M15 21h5v-5"/><path d="M9.5 9.5 14.5 14.5"/></svg>`,
};

export default ICONS;
