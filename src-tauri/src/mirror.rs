use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MirrorSession {
    pub id: String,
    pub kind: String,
    pub serial: String,
    pub started_at: u64,
}

pub struct SessionStore {
    children: Mutex<Vec<(String, Child)>>,
}

impl SessionStore {
    pub fn new() -> Self {
        Self {
            children: Mutex::new(Vec::new()),
        }
    }

    pub fn add(&self, id: String, child: Child) {
        if let Ok(mut list) = self.children.lock() {
            list.push((id, child));
        }
    }

    pub fn stop(&self, id: &str) -> bool {
        if let Ok(mut list) = self.children.lock() {
            if let Some(pos) = list.iter().position(|(sid, _)| sid == id) {
                let (_, mut child) = list.remove(pos);
                let _ = child.kill();
                let _ = child.wait();
                return true;
            }
        }
        false
    }

    pub fn stop_all(&self) {
        if let Ok(mut list) = self.children.lock() {
            for (_, mut child) in list.drain(..) {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }

    pub fn running(&self) -> Vec<String> {
        match self.children.lock() {
            Ok(list) => list.iter().map(|(id, _)| id.clone()).collect(),
            Err(_) => Vec::new(),
        }
    }
}

impl Drop for SessionStore {
    fn drop(&mut self) {
        self.stop_all();
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct QualityPreset {
    pub label: String,
    pub bitrate: String,
    pub max_fps: u32,
    pub max_size: u32,
}

pub fn quality_presets() -> Vec<QualityPreset> {
    vec![
        QualityPreset {
            label: "流畅".into(),
            bitrate: "4M".into(),
            max_fps: 30,
            max_size: 1280,
        },
        QualityPreset {
            label: "标准".into(),
            bitrate: "8M".into(),
            max_fps: 60,
            max_size: 1920,
        },
        QualityPreset {
            label: "高清".into(),
            bitrate: "16M".into(),
            max_fps: 120,
            max_size: 0,
        },
    ]
}

/// 构建 scrcpy 命令行参数（不含可执行文件本身）
pub fn build_scrcpy_args(
    serial: &str,
    bitrate: &str,
    max_fps: u32,
    max_size: u32,
    turn_screen_off: bool,
    stay_awake: bool,
) -> Vec<String> {
    let mut args = vec![
        "-s".to_string(),
        serial.to_string(),
        format!("--video-bit-rate={bitrate}"),
        format!("--max-fps={max_fps}"),
        "--window-title=MirrorDock".to_string(),
    ];

    if max_size > 0 {
        args.push(format!("--max-size={max_size}"));
    }
    if turn_screen_off {
        args.push("--turn-screen-off".into());
    }
    if stay_awake {
        args.push("--stay-awake".into());
    }
    args
}

pub fn spawn_scrcpy(
    scrcpy: &Path,
    adb: &Path,
    args: &[String],
) -> Result<Child, String> {
    let work_dir = scrcpy.parent().unwrap_or(Path::new("."));

    let mut cmd = Command::new(scrcpy);
    cmd.args(args)
        .current_dir(work_dir)
        // 强制使用内置 adb，避免系统里旧版 adb server 冲突
        .env("ADB", adb)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .stdin(Stdio::null());

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }

    cmd.spawn().map_err(|e| format!("启动 scrcpy 失败: {e}"))
}

pub fn spawn_uxplay(uxplay: &Path, args: &[String]) -> Result<Child, String> {
    let work_dir = uxplay.parent().unwrap_or(Path::new("."));
    let mut cmd = Command::new(uxplay);
    cmd.args(args)
        .current_dir(work_dir)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .stdin(Stdio::null());

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }

    cmd.spawn().map_err(|e| format!("启动 uxplay 失败: {e}"))
}

/// AirPlay 接收端启动参数。
///
/// `-n` 是 iPhone 控制中心「屏幕镜像」里显示的名字，`-nh` 表示不加 @电脑名后缀，
/// 否则在列表里会出现一长串机器名，用户很难选。
/// `-fs` 让接收窗口直接全屏，`-crop auto` 自动裁掉 iPhone 的上下黑边。
pub fn default_uxplay_args(name: &str) -> Vec<String> {
    vec![
        "-n".to_string(),
        name.to_string(),
        "-nh".to_string(),
        "-fs".to_string(),
        "-crop".to_string(),
        "auto".to_string(),
        "-ui".to_string(),
        "zh".to_string(),
    ]
}

pub fn glue_path(dir: &Path) -> PathBuf {
    dir.join("sessions.json")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scrcpy_args_include_serial_and_quality() {
        let a = build_scrcpy_args("ABC123", "8M", 60, 1920, false, false);
        assert!(a.contains(&"-s".to_string()));
        assert!(a.contains(&"ABC123".to_string()));
        assert!(a.contains(&"--video-bit-rate=8M".to_string()));
        assert!(a.contains(&"--max-fps=60".to_string()));
        assert!(a.contains(&"--max-size=1920".to_string()));
    }

    #[test]
    fn zero_max_size_omits_flag() {
        let a = build_scrcpy_args("X", "16M", 120, 0, false, false);
        assert!(!a.iter().any(|s| s.starts_with("--max-size")));
    }

    #[test]
    fn toggle_flags_present_when_enabled() {
        let a = build_scrcpy_args("X", "8M", 60, 1920, true, true);
        assert!(a.contains(&"--turn-screen-off".to_string()));
        assert!(a.contains(&"--stay-awake".to_string()));
    }

    #[test]
    fn presets_are_three() {
        assert_eq!(quality_presets().len(), 3);
    }

    #[test]
    fn stop_unknown_returns_false() {
        let s = SessionStore::new();
        assert!(!s.stop("nope"));
    }

    #[test]
    fn uxplay_args_name_without_host_suffix() {
        let a = default_uxplay_args("我的电脑");
        let n = a.iter().position(|s| s == "-n").expect("缺少 -n");
        assert_eq!(a[n + 1], "我的电脑");
        // -nh 必须存在，否则 iPhone 列表里会显示 "名称@主机名"
        assert!(a.contains(&"-nh".to_string()));
    }

    #[test]
    fn uxplay_args_fullscreen_and_crop() {
        let a = default_uxplay_args("X");
        assert!(a.contains(&"-fs".to_string()), "缺少全屏参数");
        assert!(a.contains(&"auto".to_string()), "缺少自动裁剪");
    }

    #[test]
    fn uxplay_args_are_paired() {
        // 每个以 - 开头的参数（-nh/-fs 除外）后面都应跟一个值，
        // 防止将来加参数时漏掉值导致启动失败
        let a = default_uxplay_args("X");
        let flag_only = ["-nh", "-fs"];
        let mut i = 0;
        while i < a.len() {
            if a[i].starts_with('-') && !flag_only.contains(&a[i].as_str()) {
                assert!(i + 1 < a.len(), "参数 {} 缺少取值", a[i]);
                assert!(!a[i + 1].starts_with('-'), "参数 {} 的取值不能是另一个参数", a[i]);
                i += 2;
            } else {
                i += 1;
            }
        }
    }
}
