# 大肥鱼 · 桌面角色伴侣

大肥鱼是一位共用同一份人格和记忆的桌面伙伴。她可以在桌面或 QQ 接着聊，在小屋里安排活动，也可以把工作交给 DSH 的工具执行，再回到原来的对话里告诉你结果。此仓库是 **0.20.0 r1 的源码版**。新设备从空白角色档开始。

## 从源码运行

以下入口适用于 Windows x64。使用 Node.js 24（已验证 24.22）和支持 v9 锁文件的 pnpm。在解压后的仓库根目录打开终端。

```powershell
pnpm install --frozen-lockfile
pnpm run typecheck
pnpm run build
pnpm test
.\Start-Source.ps1 status
```

`status` 可离线运行。首次运行会创建独立的空白记忆库。之后打开设置，填写自己的 DeepSeek API Key。想先体验陪聊，可以把 QQ 号和 DSH 留空。

```powershell
.\Start-Source.ps1 settings
.\Start-Source.ps1 chat
```

终端输入 `/退出` 结束聊天。桌面入口是 `.\Start-Source.ps1 desktop`，需要安装本项目指定版本的 Electron 桌面运行时。若 pnpm 提示依赖构建脚本未运行，可按其交互提示单独允许 Electron 的安装脚本，再运行 `pnpm rebuild electron`。桌面连接卡提供 B 站和同花顺的官方登录入口，同花顺交易功能使用模拟账户。

## 账号和可选组件

| 功能 | 准备方式 |
| --- | --- |
| 模型 | 在设置窗口输入自己的密钥，使用 Windows 当前用户的 DPAPI 加密保存。也可通过当前进程的 `DAFEIYU_DEEPSEEK_API_KEY` 提供。模型请求会向服务商发送当前对话及本轮取用的记忆。 |
| QQ 私聊 | 需要角色号和接收私聊的主人号。先自行取得匹配的 NapCatQQ 4.18.41 上游组件，在源码目录下放到 `components/NapCatQQ-4.18.41/NapCat.Shell.Windows.Node.zip`，再到设置中绑定两个账号，并在桌面连接卡完成腾讯验证。 |
| DSH 工作 | 在设置中选择自己已安装的兼容 DSH 目录。后台使用该安装的插件。要显示 DSH 原生工作窗口，还需已有的 DSH 桌面宿主，将环境变量 `DAFEIYU_DSH_DESKTOP_HOST` 指向包含 `service.cjs` 的宿主目录。 |
| 桌面外观、小屋、游戏 | 提供界面和交互源码。基础桌面表情可用文字呈现。原版场景、动作图集、贴纸、Live2D 模型及渲染库需要另行取得或替换；只有角色模型还不足以还原完整画面。游戏桥需要用户自己安装对应游戏并准备兼容模组。 |

## 项目结构

| 目录 | 职责 |
| --- | --- |
| `src/chat`、`src/character` | 主人格、情绪与生活精力、四区记忆、约定、活动与行动回执 |
| `src/work`、`src/runtime` | 工作执行、插件发现、账本、后台与中断恢复 |
| `src/connections`、`app/connections` | 账号连接、QQ 消息通道、B 站和同花顺的连接入口 |
| `app/emotion-dialog`、`life-room-fixed-v3.2` | 桌面对话和情绪展示、小屋移动与互动 |
| `native`、`scripts`、`test` | Windows 和游戏桥、连接配置及离线回归测试 |

## 数据与署名

应用默认把个人资料放在当前 Windows 用户的 `%LOCALAPPDATA%\DaFeiYuSource\profile`。可用 `DAFEIYU_HOME` 指定另一个独立目录。请将自己生成的角色资料、登录态及备份保存在仓库外。源码中的两份初始人格模板用于创建新角色。

**QQ 协议接入使用 NapNeko 的 NapCatQQ。Live2D 形象采用 DeepSeek-chan，原画与分层为神宫凉子，模型绑定为霓虹猫_NeonNeko。** 仓库提供第一方适配代码；上述程序、模型和 SDK 的获取渠道与许可分别列在[第三方来源与署名](./THIRD_PARTY.md)。

本次整理未对项目自有代码指定开源许可证。各第三方组件按各自条款使用。
