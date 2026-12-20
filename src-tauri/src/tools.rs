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
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ToolPaths {
    pub scrcpy: Option<PathBuf>,
    pub adb: Option<PathBuf>,
    pub uxplay: Option<PathBuf>,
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
/// `resource_dir` 由 Tauri 的 `app.path().resource_dir()` 提供。
pub fn locate_tools(resource_dir: &Path) -> ToolPaths {
    let p = Platform::detect();
    let sfx = p.exe_suffix();
    let tools_root = resource_dir.join(RESOURCE_TOOLS_DIR).join(p.resource_subdir());

    ToolPaths {
        scrcpy: find_exe(&tools_root, &format!("scrcpy{sfx}")),
        adb: find_exe(&tools_root, &format!("adb{sfx}")),
        uxplay: find_uxplay(&tools_root),
        bin_dir: tools_root,
    }
}

fn find_uxplay(dir: &Path) -> Option<PathBuf> {
    let sfx = Platform::detect().exe_suffix();
    // uxplay 在不同构建产物中可能命名为 uxplay 或 mirror_dock
    find_exe(dir, &format!("uxplay{sfx}"))
        .or_else(|| find_exe(dir, &format!("mirror_dock{sfx}")))
}

fn find_exe(root: &Path, name: &str) -> Option<PathBuf> {
    if !root.is_dir() {
        return None;
    }
    find_recursive(root, name, 2)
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
