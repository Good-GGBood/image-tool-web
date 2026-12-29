// scripts/pinyin-table.py 由工具名和侧栏别名离线生成。名称变化后请重建。
// 表外汉字跳过，拉丁字母与数字保留。整词读音优先，用来区分「调色」和「色调」等。
const TABLE = "一yi 丁ding 万wan 专zhuan 丝si 中zhong 二er 交jiao 件jian 仿fang 伪wei 低di 体ti 信xin 修xiu 倒dao 做zuo 像xiang 元yuan 充chong 光guang 克ke 全quan 内nei 写xie 冰bing 冲chong 减jian 出chu 分fen 切qie 划hua 列lie 别bie 刮gua 到dao 制zhi 刷shua 刻ke 剪jian 割ge 加jia 动dong 包bao 化hua 匹pi 区qu 半ban 卡ka 印yin 卷juan 压ya 去qu 参can 叉cha 双shuang 反fan 取qu 变bian 叠die 可ke 台tai 合he 向xiang 告gao 呢ne 噪zao 回hui 图tu 圆yuan 地di 坐zuo 块kuai 域yu 堆dui 填tian 增zeng 墨mo 处chu 复fu 多duo 大da 天tian 头tou 套tao 奥ao 始shi 子zi 孔kong 字zi 容rong 寸cun 对dui 射she 尔er 尺chi 局ju 展zhan 属shu 嵌qian 工gong 差cha 布bu 带dai 帧zhen 常chang 幅fu 干gan 平ping 序xu 应ying 度du 开kai 异yi 式shi 引yin 强qiang 形xing 彩cai 影ying 径jing 恢hui 息xi 感gan 成cheng 截jie 打da 扫sao 批pi 投tou 抖dou 抠kou 拆chai 拉la 拓ta 拟ni 拼pin 振zhen 换huan 据ju 排pai 接jie 揉rou 描miao 撕si 放fang 故gu 效xiao 散san 数shu 整zheng 文wen 断duan 方fang 旋xuan 无wu 旧jiu 时shi 明ming 星xing 映ying 晒shai 晕yun 景jing 智zhi 暗an 曝bao 曲qu 替ti 木mu 术shu 机ji 束shu 条tiao 极ji 果guo 查cha 标biao 栈zhan 校jiao 样yang 格ge 案an 梯ti 检jian 模mo 正zheng 比bi 气qi 水shui 污wu 油you 法fa 波bo 注zhu 洗xi 浮fu 液ye 深shen 混hun 清qing 渍zi 渐jian 渗shen 溢yi 滤lv 漆qi 漏lou 火huo 点dian 烫tang 照zhao 片pian 版ban 状zhuang 率lv 玻bo 理li 璃li 用yong 画hua 留liu 畸ji 痕hen 瘦shou 白bai 皮pi 盒he 盖gai 盲mang 直zhi 相xiang 看kan 眼yan 矢shi 石shi 码ma 碎sui 碧bi 磨mo 离li 私si 移yi 稿gao 空kong 窗chuang 立li 章zhang 笔bi 符fu 等deng 筒tong 粒li 糊hu 系xi 素su 索suo 紫zi 红hong 级ji 纸zhi 纹wen 线xian 织zhi 绘hui 维wei 编bian 缘yuan 缝feng 缩suo 网wang 置zhi 老lao 联lian 胶jiao 能neng 脏zang 自zi 致zhi 色se 艺yi 芒mang 花hua 蒙meng 蓝lan 虚xu 蚀shi 蜡la 血xie 衡heng 补bu 表biao 裁cai 裂lie 装zhuang 裱biao 视shi 览lan 觉jue 角jiao 警jing 订ding 记ji 设she 证zheng 识shi 诊zhen 误wu 调diao 豆dou 负fu 质zhi 贴tie 赛sai 距ju 身shen 转zhuan 轴zhou 边bian 达da 迷mi 选xuan 透tou 通tong 速su 道dao 遮zhe 部bu 配pei 重zhong 量liang 金jin 铃ling 铺pu 锈xiu 锐rui 键jian 镜jing 长chang 间jian 阴yin 阶jie 降jiang 陷xian 隐yin 障zhang 雕diao 雨yu 雪xue 雾wu 面mian 革ge 顿dun 预yu 频pin 颗ke 题ti 颜yan 马ma 高gao 鬼gui 黑hei 齐qi 龟jun";
const MAP = new Map(TABLE.split(" ").map(pair => [pair[0], pair.slice(1)]));
const OVERRIDES = new Map([
  ["JPEG重编码", ["jpegchongbianma", "jpegzbm"]],
  ["一级调色", ["yijitiaose", "yjts"]],
  ["分色调整", ["fensetiaozheng", "fstz"]],
  ["双重曝光", ["shuangchongbaoguang", "scbg"]],
  ["色彩调整", ["secaitiaozheng", "sctz"]],
  ["调整尺寸", ["tiaozhengchicun", "tzcc"]],
  ["调色", ["tiaose", "ts"]]
]);

function spell(text, short) {
  const flat = String(text ?? "").replace(/\s+/g, "");
  const hit = OVERRIDES.get(flat);
  if (hit) return hit[short ? 1 : 0];
  let out = "";
  for (const ch of flat) {
    if (ch >= "\u4e00" && ch <= "\u9fff") {
      const word = MAP.get(ch);
      if (word) out += short ? word[0] : word;
    } else {
      out += ch.toLowerCase();
    }
  }
  return out;
}

export function initials(text) {
  return spell(text, true);
}

export function fullPinyin(text) {
  return spell(text, false);
}

export function hasLetter(ch) {
  return MAP.has(ch);
}
