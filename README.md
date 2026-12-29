# 图片工作台 · image-tool-web

在浏览器里压缩、裁剪、打码、调色和批量处理图片。**图片在设备上处理，不需要账号或后端服务。** 工作台包含 226 个工具，使用原生 JavaScript 和 Vite 构建。

A browser-based image editor with 226 local tools. No upload, no account, no backend.

[第二轮更新与验收](docs/ROUND-2.md) · [使用手册](docs/MANUAL.md) · [贡献指南](CONTRIBUTING.md) · [反馈问题](https://github.com/Good-GGBood/image-tool-web/issues/new/choose) · [参与开发](https://github.com/Good-GGBood/image-tool-web/pulls)

![深色模式下的图片工作台，左侧工具分类、中间画布、右侧调色参数、底部多图列表](docs/adjust.png)

## 在本地运行

推荐 Node.js 24 和 npm。在终端执行：

```sh
git clone https://github.com/Good-GGBood/image-tool-web.git
cd image-tool-web
npm ci
npm run dev
```

打开终端显示的地址（默认 [127.0.0.1:5173](http://127.0.0.1:5173/)）。可以先点一张示例图，再按 **Ctrl / ⌘ + K** 搜索工具，也可以把本地图片拖到工作台，或按 **Ctrl / ⌘ + V** 粘贴图片。

搜索支持工具名、常用说法、拼音和命令名。例如「九宫格」打开图片切割，「去定位」打开隐私体检，`ys` 和 `tupianyasuo` 都能找到图片压缩。用 ↑ ↓ 选择，按 Enter 打开。

## 试试这些操作

支持图片剪贴板的浏览器可点击画布下方的「复制」，直接粘贴当前单图成品。输出使用 PNG，保留实际输出尺寸和透明度。

| 想做什么 | 工具 |
| --- | --- |
| 把照片压到指定体积 | 图片压缩、PNG 瘦身、JPEG 重编码、格式转换 |
| 编辑一张图 | 裁剪旋转、色彩调整、图片打码、文字水印 |
| 同时处理多张图 | 批量处理、套用参数、图片拼接、按页码或奇偶顺序转 PDF |
| 给一组照片统一调色 | 预设、套用参数 → 仅调色预设，保留各图的裁剪、水印和打码 |
| 提取 GIF 或 APNG 静帧 | GIF 拆帧、APNG 拆帧，按帧号加入列表或下载 PNG 压缩包 |
| 制作头像、封面和壁纸 | 平台尺寸包，支持横纵取景与透明底 |
| 检查图片 | 图片信息、直方图、图像差异、隐私体检与 JPEG、PNG 批量元数据清理 |

[查看全部工具](docs/MANUAL.md#工具索引) · [导入界面](docs/workspace.png) · [手机裁剪界面](docs/mobile.png)

[更新说明与验收指南](docs/IMPROVEMENTS.md)介绍如何控制本机存档、[排列多张图片](docs/order-mobile.png)、为批量文件统一编号、设置动画播放次数，以及按纸张实际尺寸输出 PDF。

**处理敏感图片时**，可选择「图片打码 → 纯黑遮挡」，用「打码并下载」导出并打开文件检查。批量下载、转 PDF、拼接、雪碧图、联系表、装订排版和制作动图时选择「各自编辑」可以保留每张图的打码。切图默认使用「当前成品」。全景拼接等读原图的工具需要先导入已遮挡的成品。本机自动存档只保留一份最近的编辑。

## 测试和构建

安装依赖并准备好本机 Chrome 或 Chromium 后，运行 `npm run check:all` 可串行执行单元测试、生产版浏览器检查和两种部署路径的离线验证。它会自动关闭本地服务、清理临时构建，保留已有的 `dist/`。只检查相关功能时可用 `npm run check:all -- layout metadata`。详见[验证改动](CONTRIBUTING.md#验证改动)。

分别运行单元测试、生成部署文件和预览站点可用以下命令。

```sh
npm test
npm run build
npm run preview
```

构建产物位于 `dist/`，应通过 HTTP 服务提供。默认部署在站点根路径。要放到子目录，例如 GitHub Pages 的项目目录，执行 `npm run build -- --base=/image-tool-web/`，再将 `dist/` 里的内容部署到对应路径。首次联网访问并完成离线缓存后，可以断网重新打开工具。

## 一起开发

欢迎用 [Issue](https://github.com/Good-GGBood/image-tool-web/issues) 报告问题或提建议，或 Fork 后提交 Pull Request。适合入门的工作包括补充边界测试、改善键盘操作、优化窄屏排版和完善文档。添加图片算法、修改预览或导出时，请参阅[贡献指南](CONTRIBUTING.md)。

## 许可

项目原创代码采用 [MIT](LICENSE)。第三方依赖、算法移植及示例图片保留各自的许可，详见[第三方声明](THIRD_PARTY_NOTICES.md)。
