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

**当前未内置 uxplay。**

原因：UxPlay 官方（FDH2/UxPlay）**只发布源码和打包配置，从不提供预编译二进制**。
`mirror_dock.exe` 这类现成二进制是第三方自行编译的产物，无法从官方渠道获取。

如果需要 iPhone 投屏，可选方案：

1. **自行编译 uxplay** 后放入 `src-tauri/resources/tools/<platform>/`
   - macOS 需 Homebrew 安装 `libplist openssl@3` + GStreamer
   - Windows 需 GStreamer runtime，编译链复杂
2. **接入第三方预编译版本**（需确认来源可靠性与许可证合规）
3. 程序检测到 `uxplay` 或 `mirror_dock` 二进制时，iPhone 投屏自动可用

检测逻辑在 `tools.rs::find_uxplay()`，同时支持 `uxplay` 和 `mirror_dock` 两种命名。

## 组件许可

| 组件 | 许可 | 集成方式 |
|---|---|---|
| scrcpy | Apache-2.0 | 随包分发，独立进程调用 |
| adb | Apache-2.0 | scrcpy 包内自带 |
| uxplay | GPL-3.0 | 未内置；如引入需遵守 GPL |

主程序自身为独立进程调度 scrcpy，不链接其代码。

## 已知限制

1. **无法交叉编译** — Window/macOS 包需在对应系统构建
2. **macOS 首次运行** — 未签名可能被 Gatekeeper 拦截，需右键打开
3. **Windows SmartScreen** — 未签名安装包会提示，点"仍要运行"
4. **安装包体积** — 含 scrcpy 后约 8-10 MB（压缩后）

## 测试

```bash
cd src-tauri && cargo test
cd .. && npx tsc --noEmit && npm run build
```
