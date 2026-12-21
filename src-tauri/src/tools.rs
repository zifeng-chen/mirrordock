use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// 内置工具相对应用资源目录的位置。
/// 构建时由 build-tools 脚本下载解压到 `src-tauri/resources/tools/<platform>/`，
/// Tauri 打包后位于 `<安装目录>/resources/tools/<platform>/`。
pub const RESOURCE_TOOLS_DIR: &str = "tools";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ToolStatus {
    pub scrcpy: bool,
    pub adb: bool,
    pub uxplay: bool,
    pub hdc: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ToolPaths {
    pub scrcpy: Option<PathBuf>,
    pub adb: Option<PathBuf>,
    pub uxplay: Option<PathBuf>,
    pub hdc: Option<PathBuf>,
    pub bin_dir: PathBuf,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Platform {
    Windows,
    MacOS,
    Linux,
}

impl Platform {
    pub fn detect() -> Self {
        match std::env::consts::OS {
            "windows" => Platform::Windows,
            "macos" => Platform::MacOS,
            _ => Platform::Linux,
        }
    }

    pub fn exe_suffix(&self) -> &'static str {
        match self {
            Platform::Windows => ".exe",
            _ => "",
        }
    }

    /// 资源目录下的平台子目录名，需与 build-tools 脚本一致
    pub fn resource_subdir(&self) -> &'static str {
        match self {
            Platform::Windows => "windows",
            Platform::MacOS => "macos",
            Platform::Linux => "linux",
        }
    }
}

/// 从应用资源目录解析内置工具。
///
/// 不同平台/打包方式下，`resource_dir()` 的返回值与实际落盘位置可能不同：
///   - 有的平台返回 `<安装目录>/resources`，资源在其下
///   - 有的平台返回 `<安装目录>`，而 resources 内容被平铺进来
///   - 开发模式下返回 `target/debug`，资源在 `resources/` 子目录
///
/// 因此这里做多重探测，按可能性依次尝试，避免因单一假设导致找不到工具。
pub fn locate_tools(resource_dir: &Path) -> ToolPaths {
    let p = Platform::detect();
    let sfx = p.exe_suffix();
    let sub = p.resource_subdir();
    let scrcpy_name = format!("scrcpy{sfx}");
    let adb_name = format!("adb{sfx}");

    // 候选根目录，按优先级排列，去重
    let mut roots: Vec<PathBuf> = Vec::new();
    let mut push = |c: PathBuf| {
        if !roots.contains(&c) {
            roots.push(c);
        }
    };

    push(resource_dir.to_path_buf());
    push(resource_dir.join(RESOURCE_TOOLS_DIR).join(sub));
    push(resource_dir.join(RESOURCE_TOOLS_DIR));
    // 开发模式：可执行文件在 target/debug，资源在 src-tauri/resources
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            push(dir.join(RESOURCE_TOOLS_DIR).join(sub));
            push(dir.join("resources").join(RESOURCE_TOOLS_DIR).join(sub));
            push(dir.join("resources").join(RESOURCE_TOOLS_DIR));
        }
    }
    // macOS 打包后资源会多套一层 resources：Contents/Resources/resources/tools/<sub>
    push(resource_dir.join("resources").join(RESOURCE_TOOLS_DIR).join(sub));
    push(resource_dir.join("resources").join(RESOURCE_TOOLS_DIR));

    // 兜底：当前平台子目录没命中时，再逐个试其它平台子目录。
    // 这样即便 Platform::detect() 判断与包结构不一致（例如非主流构建方式），
    // 也不会出现"装了工具却全部显示缺失"的情况。
    for other in ["windows", "macos", "linux"] {
        if other == sub {
            continue;
        }
        push(resource_dir.join(RESOURCE_TOOLS_DIR).join(other));
        push(resource_dir.join("resources").join(RESOURCE_TOOLS_DIR).join(other));
    }

    let mut scrcpy = None;
    let mut adb = None;
    let mut uxplay = None;
    let mut hdc = None;
    let hdc_name = format!("hdc{sfx}");

    for root in &roots {
        if scrcpy.is_none() {
            scrcpy = find_exe(root, &scrcpy_name);
        }
        if adb.is_none() {
            adb = find_exe(root, &adb_name);
        }
        if uxplay.is_none() {
            uxplay = find_uxplay(root);
        }
        if hdc.is_none() {
            hdc = find_exe(root, &hdc_name);
        }
        if scrcpy.is_some() && adb.is_some() && hdc.is_some() {
            break;
        }
    }

    ToolPaths {
        scrcpy,
        adb,
        uxplay,
        hdc,
        bin_dir: roots.first().cloned().unwrap_or_else(|| resource_dir.to_path_buf()),
    }
}

fn find_uxplay(dir: &Path) -> Option<PathBuf> {
    let sfx = Platform::detect().exe_suffix();
    // AirPlay 接收端在不同构建里文件名不同：
    //   - Windows：MacDock 版 UxPlay 移植，名为 mirror_dock.exe
    //   - macOS/Linux：上游 UxPlay，名为 uxplay
    find_exe(dir, &format!("mirror_dock{sfx}"))
        .or_else(|| find_exe(dir, &format!("uxplay{sfx}")))
        // 兜底：安装目录里若混入了另一平台的产物，也认出来，
        // 避免因后缀不符而误报"引擎缺失"。启动时会因平台不符自然失败，
        // 但这比让界面显示"缺失"更容易排查。
        .or_else(|| find_exe(dir, "mirror_dock.exe"))
        .or_else(|| find_exe(dir, "uxplay"))
}

fn find_exe(root: &Path, name: &str) -> Option<PathBuf> {
    if !root.is_dir() {
        return None;
    }
    // 直接命中优先
    let direct = root.join(name);
    if direct.is_file() {
        return Some(direct);
    }
    find_recursive(root, name, 3)
}

fn find_recursive(dir: &Path, name: &str, depth: u8) -> Option<PathBuf> {
    if depth == 0 {
        return None;
    }
    let entries = std::fs::read_dir(dir).ok()?;
    let mut subdirs = Vec::new();

    for e in entries.flatten() {
        let path = e.path();
        if path.is_file() {
            if path.file_name().and_then(|s| s.to_str()) == Some(name) {
                return Some(path);
            }
        } else if path.is_dir() {
            subdirs.push(path);
        }
    }

    for d in subdirs {
        if let Some(found) = find_recursive(&d, name, depth - 1) {
            return Some(found);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn tmpdir(name: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("mirrordock_test_{name}"));
        let _ = fs::remove_dir_all(&p);
        fs::create_dir_all(&p).unwrap();
        p
    }

    #[test]
    fn platform_suffix() {
        assert_eq!(Platform::Windows.exe_suffix(), ".exe");
        assert_eq!(Platform::MacOS.exe_suffix(), "");
    }

    #[test]
    fn platform_subdir_nonempty() {
        for p in [Platform::Windows, Platform::MacOS, Platform::Linux] {
            assert!(!p.resource_subdir().is_empty());
        }
    }

    #[test]
    fn finds_exe_in_subdir() {
        let root = tmpdir("findsub");
        let sub = root.join("windows").join("scrcpy-win64");
        fs::create_dir_all(&sub).unwrap();
        fs::write(sub.join("scrcpy.exe"), b"x").unwrap();

        let found = find_recursive(&root, "scrcpy.exe", 3);
        assert!(found.is_some());
    }

    #[test]
    fn returns_none_when_missing() {
        let root = tmpdir("missing");
        assert!(find_recursive(&root, "nope.exe", 3).is_none());
    }

    #[test]
    fn locate_tools_empty_when_no_resources() {
        let root = tmpdir("empty");
        let t = locate_tools(&root);
        assert!(t.scrcpy.is_none());
        assert!(t.adb.is_none());
    }

    /// Windows 包的 AirPlay 引擎文件名是 mirror_dock.exe
    #[test]
    fn finds_mirror_dock_as_airplay_engine() {
        let root = tmpdir("iosexe");
        let sfx = Platform::detect().exe_suffix();
        fs::write(root.join(format!("mirror_dock{sfx}")), b"x").unwrap();

        let found = find_uxplay(&root);
        assert!(found.is_some(), "应识别 mirror_dock 为 AirPlay 引擎");
        assert!(found.unwrap().file_name().unwrap().to_string_lossy().contains("mirror_dock"));
    }

    /// macOS 上编译出的上游 UxPlay 文件名是 uxplay
    #[test]
    fn finds_uxplay_named_engine() {
        let root = tmpdir("iosuxplay");
        let sfx = Platform::detect().exe_suffix();
        fs::write(root.join(format!("uxplay{sfx}")), b"x").unwrap();

        assert!(find_uxplay(&root).is_some(), "应识别 uxplay 为 AirPlay 引擎");
    }

    /// mirror_dock 优先于 uxplay，两者同时存在时不应歧义
    #[test]
    fn airplay_engine_prefers_mirror_dock() {
        let root = tmpdir("iosprefer");
        let sfx = Platform::detect().exe_suffix();
        fs::write(root.join(format!("mirror_dock{sfx}")), b"x").unwrap();
        fs::write(root.join(format!("uxplay{sfx}")), b"x").unwrap();

        let name = find_uxplay(&root).unwrap().file_name().unwrap().to_string_lossy().to_string();
        assert!(name.starts_with("mirror_dock"));
    }

    #[test]
    fn no_airplay_engine_returns_none() {
        let root = tmpdir("iosnone");
        assert!(find_uxplay(&root).is_none());
    }
}

#[cfg(test)]
mod e2e_tests {
    use super::*;

    /// 仅在真实放置了 Windows 工具时验证定位逻辑。
    /// 未执行 prepare-tools 时自动跳过，不视为失败。
    #[test]
    fn locates_real_bundled_windows_tools() {
        let res = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("resources");
        let tools_root = res.join(RESOURCE_TOOLS_DIR).join("windows");

        let scrcpy = find_recursive(&tools_root, "scrcpy.exe", 2);
        let adb = find_recursive(&tools_root, "adb.exe", 2);

        if scrcpy.is_none() && adb.is_none() {
            return; // 工具未准备，跳过
        }
        assert!(scrcpy.is_some(), "有 adb 但缺 scrcpy，包结构异常");
        assert!(adb.is_some(), "有 scrcpy 但缺 adb，包结构异常");
    }
}

#[cfg(test)]
mod path_probe_tests {
    use super::*;
    use std::fs;

    /// 验证资源被平铺到根目录时也能找到（对应 Windows MSI 的常见落盘方式）
    #[test]
    fn finds_tools_when_flattened_at_resource_root() {
        let root = std::env::temp_dir().join("mirrordock_probe_flat");
        let _ = fs::remove_dir_all(&root);
        let sub = root.join(Platform::detect().resource_subdir());
        fs::create_dir_all(&sub).unwrap();

        let sfx = Platform::detect().exe_suffix();
        fs::write(sub.join(format!("scrcpy{sfx}")), b"x").unwrap();
        fs::write(sub.join(format!("adb{sfx}")), b"x").unwrap();

        let found = locate_tools(&root);
        assert!(found.scrcpy.is_some(), "平铺结构下应找到 scrcpy");
        assert!(found.adb.is_some(), "平铺结构下应找到 adb");
    }

    /// 验证嵌套在 resources/ 下也能找到
    #[test]
    fn finds_tools_under_nested_resources() {
        let root = std::env::temp_dir().join("mirrordock_probe_nested");
        let _ = fs::remove_dir_all(&root);
        let sub = root
            .join("resources")
            .join(RESOURCE_TOOLS_DIR)
            .join(Platform::detect().resource_subdir());
        fs::create_dir_all(&sub).unwrap();

        let sfx = Platform::detect().exe_suffix();
        fs::write(sub.join(format!("scrcpy{sfx}")), b"x").unwrap();
        fs::write(sub.join(format!("adb{sfx}")), b"x").unwrap();

        let found = locate_tools(&root);
        assert!(found.scrcpy.is_some(), "嵌套结构下应找到 scrcpy");
        assert!(found.adb.is_some(), "嵌套结构下应找到 adb");
    }
}

#[cfg(test)]
mod real_layout_tests {
    use super::*;

    /// 用仓库里实际放入的 iOS 引擎验证探测链路（未放置时跳过）
    #[test]
    fn detects_airplay_engine_in_real_resource_dir() {
        let res = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("resources");
        let win = res.join(RESOURCE_TOOLS_DIR).join("windows");
        let exe = win.join("mirror_dock.exe");
        if !exe.is_file() {
            return; // 未准备 iOS 引擎，跳过
        }
        let found = locate_tools(&res);
        assert!(found.uxplay.is_some(), "资源目录中存在 mirror_dock.exe 但未探测到");
        let p = found.uxplay.unwrap();
        assert!(p.to_string_lossy().contains("mirror_dock"), "探测到错误的文件: {}", p.display());
        assert!(p.is_file(), "探测到的路径不是文件: {}", p.display());
    }
}

#[cfg(test)]
mod packaged_macos_tests {
    use super::*;
    use std::fs;

    /// 复刻 macOS .app 的真实落盘结构：
    ///   Contents/Resources/resources/tools/macos/{scrcpy,adb,uxplay}
    /// Tauri 的 resource_dir() 返回 Contents/Resources，而资源被多套了一层 resources。
    /// 这里把三个平台子目录都写上内容，使验证不依赖测试机自身的平台判定。
    fn build_fake_app(tag: &str) -> std::path::PathBuf {
        let base = std::env::temp_dir().join(format!("mirrordock_app_{tag}"));
        let _ = fs::remove_dir_all(&base);
        let res = base.join("Contents").join("Resources");
        for plat in ["macos", "windows", "linux"] {
            let tools = res.join("resources").join(RESOURCE_TOOLS_DIR).join(plat);
            fs::create_dir_all(&tools).unwrap();
            for name in ["scrcpy", "adb", "uxplay"] {
                fs::write(tools.join(name), b"x").unwrap();
            }
        }
        res
    }

    #[test]
    fn finds_all_engines_in_nested_macos_app() {
        let res = build_fake_app("nested");
        let found = locate_tools(&res);
        assert!(found.scrcpy.is_some(), "未找到 scrcpy: {}", found.bin_dir.display());
        assert!(found.adb.is_some(), "未找到 adb");
        assert!(found.uxplay.is_some(), "未找到 uxplay（iPhone 投屏会不可用）");
    }

    /// 即使包里只有非当前平台的子目录，也要能找到工具，
    /// 避免平台判定与包结构不一致时全部显示缺失。
    #[test]
    fn falls_back_to_other_platform_subdirs() {
        let base = std::env::temp_dir().join("mirrordock_app_otherplat");
        let _ = fs::remove_dir_all(&base);
        let res = base.join("Contents").join("Resources");
        // 只放一个与测试机平台无关的子目录
        let only = res.join("resources").join(RESOURCE_TOOLS_DIR).join("macos");
        fs::create_dir_all(&only).unwrap();
        fs::write(only.join("scrcpy"), b"x").unwrap();

        let found = locate_tools(&res);
        assert!(found.scrcpy.is_some(), "仅存在 macos 子目录时也应找到 scrcpy");
    }
}
