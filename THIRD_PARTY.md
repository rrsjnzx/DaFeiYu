# 第三方来源与署名

## QQ 后台接入 · NapCatQQ

大肥鱼的普通 QQ 接入使用 **NapNeko 的 NapCatQQ**。适配版本为 **4.18.41**。NapCat 处理角色账号登录及 QQ 消息协议，向大肥鱼提供后台消息和发送接口。大肥鱼负责绑定主人、记录收发状态、按角色人格回复、选择贴纸，以及将工作结果送回原私聊。[NapCatQQ 项目](https://github.com/NapNeko/NapCatQQ) · [上游发行页](https://github.com/NapNeko/NapCatQQ/releases)

上游曾公布 *Limited Redistribution License for NapCat*（© 2024 Mlikiowa），对商用、修改版公开发布和转载署名有专门限制。本仓库只提供大肥鱼的适配源码，NapCat 程序单独取得。将其纳入其他安装包前，须核对所用版本、附带组件及对应授权。[上游许可证记录](https://github.com/NapNeko/NapCatQQ/blob/main/LICENSE) · [上游许可说明变更记录](https://github.com/NapNeko/NapCatQQ/commit/105f38e)

## Live2D 桌面角色 · DeepSeek-chan

**原画与 PSD 分层**由神宫凉子（Kamiya Ryoko）创作，**Live2D 绑定**由霓虹猫_NeonNeko 完成。项目适配的模型来自 **dsh-live2d-pet v0.6.5** 发行附件。原作者授权该上游仓库署名提供模型下载，未授予下游再次上传模型的权利。模型包、纹理及 PSD 由使用者从作者授权渠道取得。[模型发布页](https://github.com/hjw200775-ops/dsh-live2d-pet/releases/tag/v0.6.5) · [作者授权的具体范围](https://github.com/hjw200775-ops/dsh-live2d-pet/blob/main/docs/permission.md)

桌面渲染使用 PixiJS 和 pixi-live2d-display，并采用 dsh-live2d-pet 的乘色、屏幕色修正。三项上游代码采用 MIT 许可，复制相应代码时需保留版权与许可原文。Cubism Core 另受 Live2D 的 SDK 许可约束，由使用者按适用条款单独取得。[dsh-live2d-pet 代码许可](https://github.com/hjw200775-ops/dsh-live2d-pet/blob/main/LICENSE) · [PixiJS](https://github.com/pixijs/pixijs) · [pixi-live2d-display](https://github.com/guansss/pixi-live2d-display) · [Live2D SDK 下载](https://www.live2d.com/en/sdk/download/web/) · [Live2D 许可](https://www.live2d.com/en/sdk/license/)

## 其他主要依赖

| 用途 | 来源与许可 |
| --- | --- |
| 桌面宿主、后台运行时 | [Electron](https://github.com/electron/electron/blob/main/LICENSE) 和 [Node.js](https://github.com/nodejs/node/blob/main/LICENSE) 主体采用 MIT 许可，各自还包含按其他许可分发的组件。 |
| 编译与类型检查 | [TypeScript](https://github.com/microsoft/TypeScript/blob/main/LICENSE.txt) 采用 Apache-2.0，[Node.js 类型定义](https://github.com/DefinitelyTyped/DefinitelyTyped/blob/master/LICENSE) 采用 MIT。 |
| 网络地址解析、PDF 读取 | [ipaddr.js](https://github.com/whitequark/ipaddr.js) 采用 MIT，[Mozilla PDF.js](https://github.com/mozilla/pdf.js/blob/master/LICENSE)（npm 包 pdfjs-dist）采用 Apache-2.0。 |
| 视频取帧 | 程序调用外部 FFmpeg。适配过的 Gyan Windows essentials 构建采用 GPLv3，分发其他构建时以其实际配置和许可为准。[构建来源](https://www.gyan.dev/ffmpeg/builds/) · [FFmpeg 许可](https://ffmpeg.org/legal.html) |
