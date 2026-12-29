import { rank } from "./fuzzy.js";
import { fullPinyin, initials } from "./pinyin.js";

// 用用户要做的事补充菜单里的工具名。只给对应工具加词，避免「去定位」跳到查看信息。
const KEYWORDS = {
  compress: ["减小体积", "压缩到指定大小", "缩小文件"],
  convert: ["转 JPG", "转 JPEG", "转 PNG", "转 WebP", "转 AVIF", "转换格式", ...["JPG", "JPEG", "PNG", "WebP", "AVIF", "GIF"].flatMap(f => ["转成" + f, "转换成" + f])],
  batch: ["批量压缩", "批量转换", "批量改名", "批量缩放", "打包 ZIP"],
  dupe: ["找重复图", "重复照片", "相同文件", "相似图片", "图片去重", "chachong"],
  imgdiff: ["对比图片", "图片对比", "比较两张图", "找不同", "差异图"],
  info: ["查看图片信息", "查看 EXIF", "查看元数据", "查看尺寸", "打印尺寸", "查看 DPI", "冲印尺寸"],
  crop: ["图片裁剪", "裁剪图片", "剪裁", "裁图", "旋转图片", "水平翻转", "垂直翻转"],
  resize: ["改大小", "调整大小", "改尺寸", "修改宽高", "改分辨率", "缩小图片", "放大图片"],
  redact: ["遮挡", "隐私打码", "马赛克", "遮住人脸"],
  cutout: ["删除背景", "去除背景", "去背景", "去底色", "扣图"],
  watermark: ["图片加水印", "加文字", "加水印"],
  stamp: ["加 Logo"],
  palette: ["吸管", "拾色器"],
  preset: ["调色配方", "保存调色", "备份预设", "导入预设", "导出预设"],
  copyedit: ["同步调色", "批量调色", "批量套用预设", "复制参数"],
  qrscan: ["识别二维码", "读取二维码"],
  metastrip: ["去定位", "清除 GPS", "删除 EXIF", "清理元数据", "清除元数据", "删除元数据", "删除拍摄信息"],
  split: ["九宫格", "四宫格", "长图分段", "切片"],
  stitch: ["拼图", "合并图片", "横向拼接", "竖向拼接"],
  longshot: ["滚动截图", "截图去重"],
  contactsheet: ["缩略图排版", "照片索引"],
  topdf: ["转成 PDF", "转换成 PDF", "合并 PDF", "生成 PDF", "照片转 PDF"],
  anim: ["制作 GIF", "合成动图"],
  gifsplit: ["GIF 分解", "GIF 提取帧"],
  apngsplit: ["APNG 分解", "APNG 提取帧"],
  idphoto: ["一寸照", "二寸照"],
  icon: ["网站图标", "应用图标", "转 ICO", "标签页图标"],
  socialsize: ["头像", "公众号封面", "手机壁纸", "桌面壁纸", "小红书竖版", "视频封面"],
};

function normalize(text) {
  return text.normalize("NFKC").toLowerCase().replace(/\s+/g, "")
    .replace(/[üǖǘǚǜ]/g, "v").normalize("NFD").replace(/\p{M}/gu, "");
}

function fieldsFor(item) {
  const names = [...new Set([item.label, item.alias].filter(Boolean))];
  const fields = [
    [item.cmd, 2, 6],
    [item.label, 3, 5],
    [item.alias, 2.5, 5],
    [item.tab + " / " + item.group, 1.2, 1.2],
    ...names.map(name => [initials(name), 1.8, 4]),
    ...names.map(name => [fullPinyin(name), 1.6, 4, true]),
    ...(KEYWORDS[item.cmd] || []).map(name => [name, 2, 4.5, true]),
  ];
  const seen = new Set();
  return fields.filter(([text]) => {
    if (!text || seen.has(text)) return false;
    seen.add(text);
    return true;
  }).map(([text, weight, exact, contiguous]) => ({
    text, key: normalize(text), weight, exact, contiguous,
  }));
}

/** 第一次键入时建立索引。全拼和日常说法只匹配连续片段，短命令不会淹没在跳字结果里。 */
export function createToolSearch(entries) {
  let index;
  return (query, limit = 12) => {
    const q = normalize(query);
    if (!q) return [];
    index ??= new Map(entries.map(item => [item, fieldsFor(item)]));
    const fields = item => index.get(item)
      .filter(f => f.contiguous ? f.key.includes(q) : f.key.length >= q.length)
      .map(f => [f.text, f.key === q ? f.exact : f.weight]);
    return rank(q, entries, { fields, limit }).map(({ item, field, hits }) => ({
      item,
      // 命令、拼音和别名的下标与可见标题不同。
      hits: field === item.label ? hits : [],
      keyword: KEYWORDS[item.cmd]?.includes(field) ? field : "",
    }));
  };
}
