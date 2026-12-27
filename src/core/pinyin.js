// 汉字 → 拼音首字母。搜索框里打 "qt" 就能找到「切图」，不必切输入法。
//
// 表由 scripts/pinyin-table.py 离线生成（pypinyin 逐标签按上下文算，再逐字投票），
// 运行时只是一张定长字符串：没有依赖、没有运行时转换开销。
// **只覆盖现有工具名与分组名里出现的 361 个字** —— 表外的字退化成它自己
// （搜不到首字母，但原文照样搜得到）。
//
// 多音字：4 条标签的读音跟"逐字投票"的结果不同（都是多音字），单独列在 OVERRIDES 里。
// 改标签名之后跑一遍 scripts/pinyin-table.py 重新生成，别手改这张表。

const TABLE = "一y丁d万w专z丝s中z二e交j件j仿f伪w低d体t信x修x倒d做z像x元y充c光g克k全q内n写x冰b冲c减j出c分f切q划h列l别b刮g到d制z刷s刻k剪j加j动d包b化h匹p区q半b卡k印y卷j压y去q叉c双s反f取q变b叠d可k台t合h向x告g呢n噪z回h图t圆y地d坐z块k域y堆d填t增z墨m处c复f多d大d天t头t套t奥a始s子z孔k字z容r寸c对d射s尔e尺c局j展z属s嵌q工g差c布b带d帧z常c幅f干g平p序x应y度d开k异y式s引y强q形x彩c影y径j恢h息x感g成c截j打d扫s批p投t抖d抠k拆c拉l拓t拟n拼p振z换h据j排p接j揉r描m撕s放f故g效x散s数s整z文w断d方f旋x无w旧j时s明m星x映y晒s晕y景j智z暗a曝b曲q替t木m术s机j束s条t极j果g查c标b栈z校j样y格g梯t检j模m正z比b气q水s污w油y法f波b注z洗x浮f液y深s混h清q渍z渐j渗s溢y滤l漆q漏l火h点d烫t照z片p版b状z率l玻b理l璃l用y画h留l畸j痕h瘦s白b皮p盒h盖g盲m直z相x看k眼y矢s石s码m碎s碧b磨m离l私s移y稿g空k窗c立l章z笔b符f等d筒t粒l糊h系x素s索s紫z红h级j纸z纹w线x织z绘h维w编b缘y缝f缩s网w置z老l联l胶j能n脏z自z致z色s艺y芒m花h蒙m蓝l虚x蚀s蜡l血x衡h补b表b裁c裂l装z裱b视s览l觉j角j警j订d记j设s证z识s诊z误w调d豆d负f质z贴t赛s距j身s转z轴z边b达d迷m选x透t通t速s道d遮z部b配p重z量l金j铃l铺p锈x锐r键j镜j长c间j阴y阶j降j陷x隐y障z雕d雨y雪x雾w面m革g顿d预y频p颗k题t颜y马m高g鬼g黑h齐q龟j";

const MAP = new Map();
for (let i = 0; i < TABLE.length; i += 2) MAP.set(TABLE[i], TABLE[i + 1]);

const OVERRIDES = new Map([
  ["一级调色", "yjts"],
  ["分色调整", "fstz"],
  ["双重曝光", "scbg"],
  ["调色", "ts"]
]);

/**
 * 一段文本的拼音首字母（小写、去掉空白；拉丁字母与数字原样保留，表外的字丢掉）。
 * 同一段文本在 OVERRIDES 里有专门写法时以它为准。
 */
export function initials(text) {
  const flat = String(text ?? "").replace(/\s+/g, "");
  const hit = OVERRIDES.get(flat);
  if (hit) return hit;
  let out = "";
  for (const ch of flat) {
    if (ch >= "\u4e00" && ch <= "\u9fff") {
      const letter = MAP.get(ch);
      if (letter) out += letter;
    } else {
      out += ch.toLowerCase();
    }
  }
  return out;
}

/** 表里有没有这个字 —— 给「补表」用的自检，不参与搜索 */
export function hasLetter(ch) {
  return MAP.has(ch);
}
