# MirrorDock

跨平台手机投屏工具（Windows / macOS），Tauri + Rust 构建。

## 重要变更（v0.1.0 内置方案）

投屏引擎**已内置在安装包中**，用户安装后开箱即用，**无需联网下载任何组件**。

构建时会自动下载对应平台的 scrcpy 并打包进安装目录，运行时直接从资源目录调用。

## 快速开始

### 前置要求

| 平台 | 需要 |
|---|---|
| 通用 | Node.js 18+、Rust stable |
| Windows | Visual Studio Build Tools（C++ 工作负载）、WebView2 |
| macOS | Xcode Command Line Tools |

### 开发

```bash
npm install
npm run tauri dev
```

首次运行会自动执行 `prepare-tools` 下载 scrcpy 到 `src-tauri/resources/tools/<platform>/`。

### 构建

```bash
npm run tauri build
```

产物：
- Windows: `src-tauri/target/release/bundle/msi/*.msi` 或 `nsis/*.exe`
- macOS: `src-tauri/target/release/bundle/dmg/*.dmg`

**Tauri 必须分平台编译，Linux 上无法编出 Windows/macOS 包。**

## 项目结构

```
mirrordock/
├── scripts/
│   └── prepare-tools.mjs      构建前下载并解压 scrcpy 到 resources
├── src/                        前端（TypeScript，无框架）
│   ├── main.ts                 页面渲染与交互
│   └── styles.css              深色玻璃拟态样式
├── src-tauri/
│   ├── resources/tools/        内置工具（构建时填充，不入库）
│   │   ├── windows/
│   │   ├── macos/
│   │   └── linux/
│   └── src/
│       ├── main.rs             Tauri 命令注册
│       ├── tools.rs            资源目录解析、平台检测
│       ├── device.rs           adb 设备枚举、无线连接
│       └── mirror.rs           投屏进程管理
└── .github/workflows/build.yml CI 自动构建三平台
```

## 内置工具说明

### 是谁

`scrcpy` 官方发布包，Apache-2.0。包内**自带 adb**，不需要额外下载 platform-tools。

### 放在哪

构建时由 `scripts/prepare-tools.mjs` 下载到 `src-tauri/resources/tools/<platform>/`，
Tauri 打包后位于安装目录的 `resources/tools/<platform>/`。

运行时通过 `app.path().resource_dir()` 定位。

### 各平台包来源

| 平台 | 下载地址 |
|---|---|
| Windows | `scrcpy-win64-v3.1.zip`（6.6 MB） |
| macOS ARM | `scrcpy-macos-aarch64-v3.1.tar.gz`（8.4 MB） |
| macOS Intel | `scrcpy-macos-x86_64-v3.1.tar.gz`（9.1 MB） |

## 核心实现要点

### adb 版本隔离

启动 scrcpy 时**强制注入 `ADB` 环境变量**指向内置 adb。
避免用户机器上装了 Android Studio 时，旧版 adb server 冲突导致刚建立的连接被踢掉。

### mDNS 噪声过滤

Android 11+ 无线调试会额外产生 `._adb-tls-connect._tcp` 类序列号，`device.rs` 已过滤。

### 设备状态识别

区分 `device` / `unauthorized` / `offline`，待授权设备不允许启动投屏。

## 关于 iPhone 投屏

**已内置，开箱即用。**

UxPlay 上游（FDH2/UxPlay）只发布源码，但社区有现成的 Windows 原生移植：
[bestkakkoii/MirrorDock](https://github.com/bestkakkoii/MirrorDock) 重写了媒体引擎，
用 ffmpeg 替代 GStreamer，产出单文件 `mirror_dock.exe`（约 12 MB），
比上游方案体积小得多，也不需要用户装 GStreamer 运行时。

两个平台的获取方式：

| 平台 | 引擎文件 | 来源 |
|---|---|---|
| Windows | `mirror_dock.exe` | 构建时从 `win-native-1.12` release 下载 |
| macOS | `uxplay` | CI 从上游 `v1.73.7` 源码编译 |

macOS 是 UxPlay 的原生平台，依赖最少，所以直接编译更可控。

### 使用流程

1. 在设备列表点 iPhone 卡片的「启动接收端」
2. iPhone 上滑打开控制中心 →「屏幕镜像」
3. 选择列表里出现的本机名称

接收端名称用 `-n <名称> -nh` 传入，`-nh` 表示不加 `@主机名` 后缀，
否则 iPhone 列表里会显示一长串机器名，很难辨认。

## 关于鸿蒙投屏

**当前不支持。**

`hdc` 没有官方独立分发包，只随 DevEco Studio（数 GB）提供；
且 hdc 不支持 mDNS 发现，无法像安卓那样自动搜到设备。

本项目保留了 hdc 的完整探测与连接代码（`tools.rs`、`discovery.rs`），
只要把 `hdc` 可执行文件放入 `src-tauri/resources/tools/<platform>/`，
设备扫描和手动连接就会自动启用。

## 组件许可

| 组件 | 许可 | 集成方式 |
|---|---|---|
| scrcpy | Apache-2.0 | 随包分发，独立进程调用 |
| adb | Apache-2.0 | scrcpy 包内自带 |
| UxPlay | **GPL-3.0** | 随包分发，独立进程调用 |

主程序以独立进程方式调度各引擎（`Command::spawn`），不链接其代码，属许可意义上的单纯聚合。

GPL-3.0 要求分发二进制时提供源码，本项目已履行：
Windows 包内附 `source/` 目录（`mirror_dock.exe` 完整源码），
macOS 的 `uxplay` 由 CI 从公开上游源码编译。
完整声明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 已知限制

1. **无法交叉编译** — Windows/macOS 包需在对应系统构建
2. **macOS 首次运行** — 未签名可能被 Gatekeeper 拦截，需右键打开
3. **Windows SmartScreen** — 未签名安装包会提示，点"仍要运行"
4. **安装包体积** — 含 scrcpy + iOS 引擎后约 30 MB（压缩前）
5. **鸿蒙投屏不可用** — 见上节说明

## 测试

```bash
cd src-tauri && cargo test
cd .. && npx tsc --noEmit && npm run build
```
