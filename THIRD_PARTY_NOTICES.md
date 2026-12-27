# 第三方声明 · Third-party notices

[项目 MIT 许可](LICENSE)适用于本项目的原创代码，不替代第三方许可。以下列出移植和参考的主要实现、运行时依赖及示例素材。各模块开头的注释说明了具体采用的部分和修改。

## 照片与截图

四张示例照片来自 Unsplash，原始链接：[山间湖泊](https://images.unsplash.com/photo-1470770841072-f978cf4d019e)、[鲜橙](https://images.unsplash.com/photo-1611080626919-7cf5a9dbab5b)、[霓虹街道](https://images.unsplash.com/photo-1519608487953-e999c86e7455)、[小金毛](https://images.unsplash.com/photo-1507146426996-ef05306b995a)。[Unsplash 许可说明](https://unsplash.com/license)。

照片保存在 `public/samples/`。`docs/` 中展示这些照片的界面截图也包含第三方素材。照片不作为 MIT 代码授权。

## 算法与移植

以下 MIT 项目的版权声明共用表后的许可正文。

| 本地模块 | 上游 | 版权声明 |
| --- | --- | --- |
| [anamorphic.js](src/core/anamorphic.js) | [keijiro/KinoStreak](https://github.com/keijiro/KinoStreak) | Copyright (c) 2017 Keijiro Takahashi |
| [brushedmetal.js](src/core/brushedmetal.js) | [stegu/webgl-noise](https://github.com/stegu/webgl-noise) | Copyright (C) 2011 by Ashima Arts (Simplex noise)<br>Copyright (C) 2011-2016 by Stefan Gustavson (Classic noise and others) |
| [camouflage.js](src/core/camouflage.js) | [jwagner/simplex-noise.js](https://github.com/jwagner/simplex-noise.js) | Copyright (c) 2018 Jonas Wagner |
| [colortoalpha.js](src/core/colortoalpha.js) | [matmen/ImageScript](https://github.com/matmen/ImageScript) | Copyright (c) 2020-2026 Mathis Mensing |
| [crackle.js](src/core/crackle.js) | [darkfrei/brittle-craquelure-lua](https://github.com/darkfrei/brittle-craquelure-lua) | Copyright (c) 2026 darkfrei |
| [drybrush.js](src/core/drybrush.js) | [acamposuribe/p5.brush](https://github.com/acamposuribe/p5.brush) | Copyright (c) 2023-2026 Alejandro Campos Uribe |
| [duotonecurve.js](src/core/duotonecurve.js) | [duotone](https://www.npmjs.com/package/duotone) | Copyright (c) mosa-platform |
| [dupe.js](src/core/dupe.js) | [blockhash-core](https://www.npmjs.com/package/blockhash-core) / [commonsmachinery/blockhash-js](https://github.com/commonsmachinery/blockhash-js) | Copyright (c) 2019 Linus Unnebäck<br>Copyright (c) 2014 Commons Machinery |
| [imposition.js](src/core/imposition.js) | [@lp-labs/document-print-layout](https://www.npmjs.com/package/@lp-labs/document-print-layout) | Copyright (c) 2026 Libin Prasanth |
| [indexed.js](src/core/indexed.js) | [ibezkrovnyi/image-quantization](https://github.com/ibezkrovnyi/image-quantization) | Copyright (c) 2015 Igor Bezkrovny |
| [jigsaw.js](src/core/jigsaw.js) | [ygongdev/jigsaw-canvas](https://github.com/ygongdev/jigsaw-canvas) | Copyright (c) 2021 Yicheng (Jerry) Gong |
| [leather.js](src/core/leather.js) | [Erkaman/glsl-worley](https://github.com/Erkaman/glsl-worley) | Copyright (c) 2016 Erkaman |
| [stereogram.js](src/core/stereogram.js) | [piellardj/stereogram-webgl](https://github.com/piellardj/stereogram-webgl) | Copyright (c) 2021 Jérémie Piellard |
| [stipple.js](src/core/stipple.js) | [kchapelier/poisson-disk-sampling](https://github.com/kchapelier/poisson-disk-sampling) | Copyright (c) 2015 Kevin Chapelier |
| [tartan.js](src/core/tartan.js) | [thetartan/tartan](https://github.com/thetartan/tartan) | Copyright (c) 2016 Levko Kravets |
| [twirl.js](src/core/twirl.js) | [evanw/glfx.js](https://github.com/evanw/glfx.js) | Copyright (C) 2011 by Evan Wallace |

```text
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

其他参考：[engrave.js](src/core/engrave.js) 参考 [KinoHatch](https://github.com/keijiro/KinoHatch)（Keijiro Takahashi，Unlicense），[palette.js](src/core/palette.js) 参考 [Color Thief](https://github.com/lokesh/color-thief)（Lokesh Dhakar，MIT）的颜色采样思路。

## npm 运行时依赖

下表依据 [package-lock.json](package-lock.json) 记录直接及间接运行时依赖。安装后可在对应 npm 包内查阅许可及版权声明。分发打包产物时也请保留相关声明，并检查包含的编解码器及 WebAssembly 模块各自的许可文件。

| 包 | 版本 | 许可 |
| --- | --- | --- |
| [@jsquash/avif](https://www.npmjs.com/package/@jsquash/avif) | 2.1.1 | Apache-2.0 |
| [@jsquash/jpeg](https://www.npmjs.com/package/@jsquash/jpeg) | 1.6.0 | Apache-2.0 |
| [@jsquash/oxipng](https://www.npmjs.com/package/@jsquash/oxipng) | 2.3.0 | Apache-2.0 |
| [@jsquash/resize](https://www.npmjs.com/package/@jsquash/resize) | 2.1.1 | Apache-2.0 |
| [gifenc](https://www.npmjs.com/package/gifenc) | 1.0.3 | MIT |
| [imagetracerjs](https://www.npmjs.com/package/imagetracerjs) | 1.2.6 | Unlicense |
| [jsqr](https://www.npmjs.com/package/jsqr) | 1.4.0 | Apache-2.0 |
| [magic-wand-tool](https://www.npmjs.com/package/magic-wand-tool) | 1.1.7 | MIT |
| [omggif](https://www.npmjs.com/package/omggif) | 1.0.10 | MIT |
| [pako](https://www.npmjs.com/package/pako) | 1.0.11 | (MIT AND Zlib) |
| [upng-js](https://www.npmjs.com/package/upng-js) | 2.1.0 | MIT |
| [wasm-feature-detect](https://www.npmjs.com/package/wasm-feature-detect) | 1.10.1 | Apache-2.0 |
