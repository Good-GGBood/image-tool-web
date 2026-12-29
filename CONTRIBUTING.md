# 参与图片工作台开发

小修复可以直接提交 PR。涉及工具架构、增加运行时依赖或修改存档格式，请先开 Issue，说明使用场景和兼容性影响。中文或 English 都可以。

## 从 Fork 开始

1. 在 GitHub 点 Fork，将自己的副本克隆到本地。
2. 新建分支，例如 `git switch -c fix/crop-rotation`。
3. 使用 Node.js 24，执行 `npm ci` 和 `npm run dev`。界面自带四张公开示例图。
4. 每个 PR 解决一个问题。说明复现步骤、改动原因、测试结果；涉及 UI 时附桌面和手机截图。不要上传含真实身份、定位或凭据的样本。
5. 推送到自己的 Fork，向本仓库的 `main` 发起 Pull Request。请勿提交构建目录或依赖目录。

## 代码地图

| 位置 | 职责 |
| --- | --- |
| `src/core/` | 图片算法和几何计算。尽可能保持纯函数，不依赖浏览器 DOM。 |
| `src/core/pipeline.js` | 像素管线和单图导出 |
| `src/studio/app.js` | 工具注册、分区、动态导入 |
| `src/studio/workspace.js` | 图片列表、预览、参数快照、撤销、导出 |
| `src/studio/editor.js` | 首次导图或打开工具时初始化的效果参数、预览管线、导出画布与参数还原 |
| `src/studio/panels/` | 工具参数面板。返回节点和清理函数。 |
| `src/studio/ribbon.js`、`src/studio/shell.js` | 侧栏、抽屉、快捷入口、导入区 |
| `src/ui/`、`styles/` | 浮层、通知、存储、主题和响应式样式 |
| `test/`、`scripts/` | Node 单元测试、Chrome 巡测和资源检查 |

## 验证改动

安装依赖并准备好 Chrome 或 Chromium 后，在项目目录执行以下命令即可串行验证。默认运行所有组。第二行只列出组名，第三行演示如何只检查多图排版和隐私体检。

```sh
npm run check:all
npm run check:all -- --list
npm run check:all -- layout metadata
```

检查程序使用本机回环地址和临时端口。每个部署路径单独构建和预览，同一构建下不同组各自启动无头浏览器。测试结束或某一组失败时，程序会关闭预览服务并移除临时目录，保留原有的 `dist/`。遇到失败时可以按输出中的组名重跑。可选环境变量 `IMAGE_TOOL_LOW_RESOURCE=1` 关闭浏览器 GPU 加速并限制渲染进程数量。此模式适合功能测试，性能数据请注明测试环境。

若要检查已生成的站点或手动选择服务器端口，仍可以单独运行各项。

```sh
npm test
npm run build
npm run preview -- --port 5261 --strictPort
```

保持预览服务运行，在另一个终端中执行：

```sh
npm run check:studio -- 5261
npm run check:clipboard -- 5261
npm run check:startup -- 5261
npm run check:storage -- 5261
npm run check:export -- 5261
npm run check:offline -- 5261
npm run check:codec -- 5261
npm run check:layout -- 5261
npm run check:metadata -- 5261
npm run check:import -- 5261
npm run sweep -- 5261
npm run memcheck -- 5261 --rounds 4
```

浏览器测试依赖已锁定的 playwright-core 和本机 Chrome / Chromium。若浏览器安装在非标准目录，请将环境变量 `CHROME_PATH` 设为其可执行文件路径，也可执行 `npx playwright-core install chromium`。测试使用临时浏览器上下文与合成数据，不需要上传个人图片。

- `check:studio`：真实下载、解码并检查 PNG 像素，覆盖打码、旋转、切图、历史和移动抽屉。还会在对比模式下模拟按键和拖动，检查两侧画布的绘制次数、退出后焦点与打码框。
- `check:clipboard` 在页面中替换剪贴板写入接口，检查 PNG 像素、取消和权限拒绝。测试不会读写系统剪贴板。
- `check:startup` 在生产构建下隔离离线缓存，检查首页脚本、按需创建的分区按钮及首次导入时的编辑模块加载。
- `check:storage` 在隔离的浏览器环境验证 IndexedDB 存档、刷新恢复、暂停、删除和损坏数据恢复，以及调色预设往返、配额不足、撤销删除、备份修复和多标签页同步。
- `check:codec` 核对实际 GIF、PNG、APNG、JPEG 下载像素及动画参数，并检查后台线程的释放、取消和兼容回退。
- `check:layout` 用合成图验证 PDF 页面和图像尺寸、JPEG 数据长度、混排顺序、联系表换页、装订输出、单像素宽长图缩放、极小图切片和透明拼接。
- `check:metadata` 生成带时区和大注释段的 JPEG，检验时间线重排、切图和分段读取，并逐字节核对移除 EXIF 的实际下载。
- `check:import` 用延时解码检查连续导入、取消、清空和关闭面板后的位图释放，也覆盖拖动、键盘重排、窄屏排序、文件查重、取消核对和移出副本后保留编辑。
- `check:export` 使用合成图，读取实际下载的 JPG、PNG 和 GIF，检查格式和目标体积提示。脚本会记录生成测试图时的编码次数，核对下载能否复用估算。还会延迟编码返回，检查单图连点、取消、切图、切换工具和进度提示复位。ZIP 测试覆盖连续取消后立即重试，以及原图和各自编辑的每张图片尺寸、像素。图像差异测试解码下载的黑白蒙版，验证半透明图片、仅透明度变化、列表对照图、旋转和编码中移出图片。
- `check:offline` 校验本次生产构建的缓存完整性和路径隔离，清除测试上下文的 HTTP 缓存后断网加载示例并用 mozjpeg 导出。子目录部署时在端口后追加路径，如 `npm run check:offline -- 5261 /image-tool-web/`。
- `sweep`：桌面空状态和窄屏双图逐项打开工具，检查面板、图标、报错与横向溢出。
- `memcheck`：在生产构建上重复打开工具，查看 JS 堆、DOM 和监听器增量。不宜用开发模式的数字作比较。

## 添加或修改工具

- 不把用户图片、文件名或元数据发往外部服务。不要添加远程字体、追踪脚本或未说明的网络请求。
- 先为计算逻辑写测试，覆盖默认参数、极小图片、透明像素和极值；默认效果不应改变图片。
- 同步编辑状态初始化、预览、快照及恢复、实际导出。验证多图独立性，以及撤销和重做。预览截图不能替代导出文件验证。
- 用已有控件构建面板，切换时解除监听和清理资源。新工具需注册加载器、标签和图标，并更新工具计数断言、文档与搜索。
- 改动工具名或侧栏别名后，在安装了 `pypinyin==0.55.0` 的开发环境中运行 `python scripts/pinyin-table.py`，一并提交生成的 `src/core/pinyin.js`。常用说法维护在 `src/core/tool-search.js`。用 `node --test test/pinyin.test.js test/tool-search.test.js` 检查所有工具。
- 检查键盘焦点、窄屏、明暗主题、空图状态。新增公共资源时更新 `vite.config.js` 中的离线清单，缓存版本由构建自动生成，策略见 `src/service-worker.js`。
- 引用第三方代码或素材时保留许可及作者信息，更新 [第三方声明](THIRD_PARTY_NOTICES.md)。提交前确认你有权按项目许可贡献这些内容。

更多背景见[手册中的面板示例](docs/MANUAL.md#面板怎么加)。
