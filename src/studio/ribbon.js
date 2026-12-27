// 工具侧栏。切分类只浏览，不切走用户正在编辑的面板。
import { el } from "../ui/dom.js";
import { withoutPins } from "../core/recent.js";
import { icon, iconButton } from "./shell.js";

const pinSvg = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="m15 3 6 6-3 1-4 4-.8 4L6 10.8l4-.8 4-4zM10 14l-7 7"/></svg>';
const handy = ["compress", "convert", "crop", "resize", "adjust", "redact", "watermark", "stitch", "split", "topdf"];
const labels = { compress: "图片压缩", crop: "裁剪旋转", resize: "调整尺寸", adjust: "色彩调整", redact: "图片打码", watermark: "文字水印", stitch: "图片拼接", split: "图片切割", topdf: "图片转 PDF" };

// 原色调分组有上百个工具，按用途细分；分类索引与搜索共用这些名字。
export function groupTabs(tabs) {
  const sections = {
    denoise: "基础调整", chromakey: "抠像与修复", double: "多图合成", curves: "颜色调整",
    tilt: "虚化与绘画", weather: "场景与人像", aberration: "镜头与校正", ripple: "风格化",
    rust: "纹理与材质", duotonecurve: "创意特效", dehaze: "光影效果", emboss: "印刷效果",
    qr: "条码与数据", asciiart: "创意版式", anim: "动图与排版",
  };
  return tabs.map(tab => {
    const groups = [];
    for (const g of tab.groups) {
      let group;
      for (const c of g.commands) {
        if (!group || sections[c.cmd]) {
          group = { name: sections[c.cmd] || g.name, commands: [] };
          groups.push(group);
        }
        group.commands.push({ ...c, alias: labels[c.cmd] });
      }
    }
    return { ...tab, groups };
  });
}

export function createRibbon(host, { tabs, onTab, onCommand, actions, icons, pinned, recent, onTogglePin, onMovePin }) {
  const app = host.parentElement;
  const narrow = matchMedia("(max-width: 960px)");
  const tabRow = el("div.rb-tabs", { role: "tablist", "aria-label": "工具分类" });
  const band = el("div#ribbon-band.office-band");
  const index = el("select.group-index", { "aria-label": "跳转到工具分组" });
  const start = el("button.nav-home", { type: "button", html: icon("home") + "工作台",
    onclick: () => choose("start") });
  const library = el("button.nav-library", { type: "button", html: icon("recent") + "置顶与最近" + icon("next") });
  const nav = el("nav.tool-nav", { id: "tool-nav", "aria-label": "图片工具" }, tabRow, start, index, band, library);
  const collapse = iconButton("panel", "收起工具栏", () => setVisible(!isVisible()));
  collapse.classList.add("rb-collapse");
  collapse.setAttribute("aria-controls", "tool-nav");
  const shade = el("div.nav-shade", { onclick: () => setVisible(false) });
  const brand = el("button.brand", { type: "button", title: "返回工作台", onclick: () => choose("start") },
    el("img", { src: import.meta.env.BASE_URL + "favicon.svg", alt: "" }), "图片工作台");
  const [search, ...others] = actions;
  host.replaceChildren(el("div.brand-box", {}, brand, collapse), search, el("div.top-actions", {}, others));
  app.append(shade, nav);

  const entries = tabs.flatMap(t => t.groups.flatMap(g => g.commands));
  const meta = new Map(entries.map(c => [c.cmd, c]));
  const strips = new Map();
  const pins = new Set(pinned);
  const recentTools = el("div.office-groups.is-recent");
  const pinnedTools = el("div.office-groups.is-pinned");
  const mine = el("div.my-tools", {}, pinnedTools, recentTools);
  const positions = new Map();
  let active = "start";
  let current = "";
  let recents = recent;
  const iconMap = { ...icons };

  function isVisible() { return app.classList.contains("nav-open"); }
  function setVisible(show) {
    app.classList.toggle("nav-open", show);
    nav.inert = !show;
    collapse.setAttribute("aria-expanded", String(show));
    collapse.title = show ? "收起工具栏" : "展开工具栏";
    collapse.setAttribute("aria-label", collapse.title);
    app.querySelector(".workspace").inert = show && narrow.matches;
    if (narrow.matches && show) tabRow.querySelector(".active")?.focus();
    if (!show && nav.contains(document.activeElement)) collapse.focus();
  }
  setVisible(!narrow.matches);
  narrow.addEventListener("change", () => setVisible(!narrow.matches));
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && isVisible() && narrow.matches && !document.body.classList.contains("is-searching")) {
      setVisible(false);
    }
  });
  function choose(cmd) {
    if (narrow.matches) setVisible(false);
    if (cmd === "start") onTab("home");
    onCommand(cmd);
  }
  function syncPin(pin) {
    const cmd = pin.dataset.pin;
    pin.setAttribute("aria-pressed", String(pins.has(cmd)));
    pin.title = (pins.has(cmd) ? "取消置顶" : "置顶") + "「" + meta.get(cmd).label + "」";
    pin.setAttribute("aria-label", pin.title);
  }
  function syncActive(tool) {
    const on = tool.dataset.cmd === active;
    tool.classList.toggle("active", on);
    tool.setAttribute("aria-pressed", String(on));
  }
  function makeTool(c) {
    const { cmd } = c;
    const label = c.alias || c.label;
    const btn = el("button.tool.big", {
      type: "button", title: label, dataset: { cmd }, html: iconMap[c.icon] || "",
      onclick: () => choose(cmd),
    }, el("span", { text: label }));
    syncActive(btn);
    const pin = el("button.pin-btn", { type: "button", dataset: { pin: cmd }, html: pinSvg });
    syncPin(pin);
    return el("div.tool-wrap", {}, btn, pin);
  }
  function section(name, commands) {
    return el("section.office-group", { "aria-label": name },
      el("h3.office-group-name", { text: name }),
      el("div.office-group-tools", {}, commands.map(makeTool)));
  }
  function renderMine() {
    const show = withoutPins(recents, [...pins]).filter(cmd => meta.has(cmd));
    pinnedTools.replaceChildren(pins.size ? section("置顶工具", [...pins].map(id => meta.get(id))) :
      el("p.nav-note", { text: "点击工具旁的图钉，常用工具就会出现在这里。" }));
    recentTools.replaceChildren(...(show.length ? [section("最近使用", show.map(id => meta.get(id)))] : []));
  }
  band.addEventListener("click", e => {
    const pin = e.target.closest(".pin-btn");
    if (pin) onTogglePin(pin.dataset.pin);
  });
  band.addEventListener("contextmenu", e => {
    const tool = e.target.closest(".tool");
    if (!tool) return;
    e.preventDefault();
    onTogglePin(tool.dataset.cmd);
  });
  band.addEventListener("keydown", e => {
    const pin = e.target.closest(".pin-btn");
    if (!pin || !e.altKey || !["ArrowLeft", "ArrowRight"].includes(e.key)) return;
    e.preventDefault();
    onMovePin(pin.dataset.pin, e.key === "ArrowLeft" ? -1 : 1);
    pinnedTools.querySelector('[data-pin="' + pin.dataset.pin + '"]')?.focus();
  });

  for (const t of tabs) {
    const b = el("button.rb-tab", { type: "button", role: "tab", text: t.key === "home" ? "常用" : t.label,
      dataset: { tab: t.key }, "aria-controls": "tools-" + t.key, onclick: () => onTab(t.key) });
    tabRow.append(b);
    const strip = el("div.office-groups", { id: "tools-" + t.key, dataset: { ribbonTab: t.key },
      role: "tabpanel", "aria-label": b.textContent });
    if (t.key === "home") {
      strip.append(section("常用工具", handy.map(id => meta.get(id))),
        section("批量操作", t.groups.find(g => g.name === "整批").commands),
        section("文件工具", ["png", "jpeg", "info", "open", "clear"].map(id => meta.get(id))));
    }
    strips.set(t.key, strip);
    band.append(strip);
  }
  strips.set("mine", mine);
  band.append(mine);
  let previous = "home";
  library.addEventListener("click", () => onTab(current === "mine" ? previous : "mine"));
  tabRow.addEventListener("keydown", e => {
    const i = [...tabRow.children].indexOf(e.target);
    const n = tabs.length;
    const to = { ArrowLeft: (i + n - 1) % n, ArrowRight: (i + 1) % n, Home: 0, End: n - 1 }[e.key];
    if (to == null) return;
    e.preventDefault();
    tabRow.children[to].focus();
    onTab(tabs[to].key);
  });
  index.addEventListener("change", () => {
    if (index.value === "") return;
    const group = strips.get(current).children[Number(index.value)];
    band.scrollTop = group.offsetTop;
    group.querySelector(".tool")?.focus({ preventScroll: true });
    index.value = "";
  });
  function setTab(key) {
    if (current === key) return;
    const target = strips.get(key);
    if (!target) return;
    // 切到分区时再创建每个工具和图钉的节点，回访保留焦点与滚动状态。
    if (key === "mine") {
      renderMine();
    } else if (!target.childElementCount) {
      const tab = tabs.find(t => t.key === key);
      target.append(...tab.groups.map(g => section(g.name, g.commands)));
    }
    positions.set(current, band.scrollTop);
    if (current !== "mine" && current) previous = current;
    current = key;
    for (const b of tabRow.children) {
      const on = b.dataset.tab === key;
      b.classList.toggle("active", on);
      b.setAttribute("aria-selected", String(on));
      b.tabIndex = on || (key === "mine" && b.dataset.tab === previous) ? 0 : -1;
    }
    for (const [k, strip] of strips) {
      strip.hidden = k !== key;
      strip.classList.toggle("active", k === key);
    }
    start.hidden = key !== "home";
    library.setAttribute("aria-pressed", String(key === "mine"));
    index.hidden = key === "home" || key === "mine";
    if (!index.hidden) index.replaceChildren(new Option("跳转到分组", ""),
      ...[...strips.get(key).children].map((g, i) => new Option(g.getAttribute("aria-label"), String(i))));
    band.scrollTop = positions.get(key) || 0;
  }
  return {
    setTab,
    setIcons(map) {
      Object.assign(iconMap, map);
      for (const btn of band.querySelectorAll(".tool")) {
        const svg = iconMap[meta.get(btn.dataset.cmd).icon];
        if (svg && !btn.querySelector("svg")) btn.insertAdjacentHTML("afterbegin", svg);
      }
    },
    setActive(cmd, tab) {
      active = cmd;
      start.setAttribute("aria-pressed", String(cmd === "start"));
      if (tab) {
        setTab(tab);
        strips.get(tab).querySelector('[data-cmd="' + cmd + '"]')?.scrollIntoView({ block: "nearest" });
      }
      for (const b of band.querySelectorAll(".tool")) syncActive(b);
      if (narrow.matches) setVisible(false);
    },
    setPinned(list) {
      pins.clear();
      list.forEach(id => pins.add(id));
      if (current === "mine") renderMine();
      band.querySelectorAll(".pin-btn").forEach(syncPin);
    },
    setRecent(list) { recents = list; if (current === "mine") renderMine(); },
  };
}
