# Junlira 触控板

把手机变成电脑的无线触控板 + 键盘，附带一个桌面控制台。基于开源项目 [Kaia-Alenia/Axon](https://github.com/Kaia-Alenia/Axon) 改造，许可证 **GPL-3.0**（沿用上游）。

## 功能

**手机 App**

- 同一 WiFi 自动发现电脑，不用输地址、不用手动配对
- 扫一扫：扫描电脑上控制台的二维码，直接连上 / 下载安装包
- 触控板：单指移动、轻点左键、双指轻点右键、双指滚动、长按拖拽、双指缩放
- 键盘：文字输入、语音输入、标点、方向键、回车/退格/空格/Tab/Esc
- 快捷键：F1–F12、区域截图/全屏截图/显示桌面/切换窗口、复制粘贴撤销全选、音量与媒体控制
- 外观三档：黑色 / 蓝色 / 跟系统
- 返回防误触：2 秒内连滑两次才会返回/退出，可调间隔
- 反馈与交流：系统分享 + 诊断信息 + QQ 群

**电脑控制台（Electron）**

- 一键启停服务，显示运行状态与局域网地址
- 二维码：手机扫码下载 App；秘钥二维码扫码直连
- 连接秘钥：显示、复制、一键换新
- 开机自启、托盘常驻
- 局域网下载页（端口 6971），手机直接下载安装包

## 使用

1. 电脑运行控制台，点「启动服务」
2. 手机连同一个 WiFi，扫描控制台上的「分享给手机」二维码下载安装
3. 打开 App，自动发现电脑，点连接即可

## 构建

**手机 App**（不需要 Gradle：aapt2 + javac + d8 + zipalign + apksigner）

```powershell
cd touchpad-apk
powershell -ExecutionPolicy Bypass -File build.ps1
```

需要 JDK 17 与 Android SDK build-tools 34。产物在 `touchpad-apk/build/AxonTouchpad.apk`，同时复制到 `server/web/axon.apk`。

**电脑控制台**

```powershell
cd desktop-console
npm install   # 或直接使用 Electron 运行时
npx electron .
```

或把 Electron 运行时放到 `desktop-console/runtime/`，创建快捷方式指向 `runtime/electron.exe` + 项目目录。

**服务端**（Go 1.21+）

```powershell
cd server
go build -o axon.exe .
```

## 目录

```
server/            Go 服务端（内嵌网页前端与 APK）
touchpad-apk/      手机端 APK 壳（WebView + UDP 发现 + 扫码）
desktop-console/   电脑控制台（Electron）
android/           上游原生 Android 客户端（未改动）
```

## 版本号

三段式 `major.minor.patch`：每次修复 patch +1（1.0.0 → 1.0.1 …），逢十进一（1.0.9 → 1.1.0）。

## 许可

GPL-3.0：基于本项目分发（原版或修改版）必须同样以 GPL-3.0 开源，并保留上游版权声明。
