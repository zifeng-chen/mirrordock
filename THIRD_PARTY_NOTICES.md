# 第三方组件与许可声明

MirrorDock 自身以 MIT 许可发布。安装包中内置的第三方可执行程序遵循各自的许可，
本节列出全部内置组件、其许可类型，以及对应的获取方式。

内置的第三方引擎均以**独立进程**方式调用（`Command::spawn`），
不与 MirrorDock 主程序链接或合并，属于许可意义上的"单纯聚合"。

---

## 1. scrcpy — 安卓投屏引擎

- **许可**：Apache License 2.0
- **来源**：https://github.com/Genymobile/scrcpy
- **内置版本**：3.1
- **分发内容**：`scrcpy`、`adb`、`scrcpy-server` 及相关动态库
- **许可全文**：随附于工具目录的 `LICENSE.txt`

## 2. Android Platform Tools（adb）

- **许可**：Apache License 2.0
- **来源**：随 scrcpy 官方发布包分发

## 3. UxPlay — iPhone AirPlay 接收端

- **许可**：**GNU General Public License v3.0**
- **上游项目**：https://github.com/FDH2/UxPlay
- **Windows 构建来源**：https://github.com/bestkakkoii/MirrorDock
  （`windows-native-ios26` 分支，release tag `win-native-1.12`）
- **分发内容**：
  - Windows：`mirror_dock.exe`
  - macOS：`uxplay`（构建时从上游源码编译）
- **许可全文**：`licenses/uxplay_gpl-3.0.txt`（Windows）或工具目录下 `UXPLAY-GPL-3.0.txt`（macOS）

### GPL-3.0 源码提供义务

GPL-3.0 要求分发二进制时提供对应源代码。本项目已履行该义务：

- **Windows**：随安装包附带 `source/` 目录，内含 `mirror_dock.exe` 的完整构建源码。
- **macOS**：`uxplay` 由本仓库 CI 从上游 `FDH2/UxPlay` 的 `v1.73.7` 标签直接编译，
  该版本源码公开可获取；构建脚本见 `.github/workflows/build.yml`。

如需获取源码，也可通过上述项目地址自行下载。

## 4. hdc — 鸿蒙设备调试工具

- **许可**：Apache License 2.0
- **来源**：华为 DevEco Studio SDK
- **说明**：hdc 无官方独立分发包，本项目**未内置**。
  如需鸿蒙投屏，请自行从 DevEco Studio 提取后放入工具目录。

---

## 依赖运行库（Windows 版 UxPlay）

`mirror_dock.exe` 静态或动态依赖以下库，许可全文见 `licenses/` 目录：

| 组件 | 许可 | 文件 |
|---|---|---|
| FFmpeg | LGPL-2.1 | `ffmpeg_lgpl-2.1.txt` |
| libplist | LGPL-2.1 | `libplist_lgpl-2.1.txt` |
| OpenSSL | Apache-2.0 | `openssl_apache-2.0.txt` |
| llhttp | MIT | `llhttp_mit.txt` |
| winpthreads | MIT | `winpthreads_mit.txt` |
| LLVM libc++ | Apache-2.0 with LLVM Exception | `llvm_libcxx_apache-2.0-with-llvm-exception.txt` |

---

## 商标声明

Apple、AirPlay、iPhone 是 Apple Inc. 的商标。
Android 是 Google LLC 的商标。
HarmonyOS、鸿蒙是华为技术有限公司的商标。
本项目与上述公司无关联，也未获其背书。
