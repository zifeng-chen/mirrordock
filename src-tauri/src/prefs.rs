use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// 用户偏好设置，持久化到应用数据目录的 prefs.json。
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Prefs {
    /// 主题：system | light | dark
    #[serde(default = "default_theme")]
    pub theme: String,
    /// 自动扫描间隔（秒），0 表示关闭
    #[serde(default = "default_scan")]
    pub scan_interval: u32,
    /// 关闭窗口时最小化到托盘
    #[serde(default = "default_true")]
    pub minimize_to_tray: bool,
    /// 投屏画质预设索引
    #[serde(default = "default_preset")]
    pub quality_preset: usize,
    /// 投屏时关闭手机屏幕
    #[serde(default)]
    pub turn_screen_off: bool,
    /// 保持手机唤醒
    #[serde(default)]
    pub stay_awake: bool,
}

fn default_theme() -> String {
    "system".into()
}

fn default_scan() -> u32 {
    5
}

fn default_true() -> bool {
    true
}

fn default_preset() -> usize {
    1
}

impl Default for Prefs {
    fn default() -> Self {
        Self {
            theme: default_theme(),
            scan_interval: default_scan(),
            minimize_to_tray: true,
            quality_preset: default_preset(),
            turn_screen_off: false,
            stay_awake: false,
        }
    }
}

fn prefs_path(data_dir: &Path) -> PathBuf {
    data_dir.join("prefs.json")
}

pub fn load(data_dir: &Path) -> Prefs {
    let p = prefs_path(data_dir);
    match std::fs::read_to_string(&p) {
        Ok(s) => serde_json::from_str(&s).unwrap_or_default(),
        Err(_) => Prefs::default(),
    }
}

pub fn save(data_dir: &Path, prefs: &Prefs) -> Result<(), String> {
    std::fs::create_dir_all(data_dir).map_err(|e| format!("创建目录失败: {e}"))?;
    let p = prefs_path(data_dir);
    let json = serde_json::to_string_pretty(prefs).map_err(|e| format!("序列化失败: {e}"))?;
    std::fs::write(&p, json).map_err(|e| format!("写入失败: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_theme_is_system() {
        assert_eq!(Prefs::default().theme, "system");
    }

    #[test]
    fn roundtrip_in_temp_dir() {
        let dir = std::env::temp_dir().join("mirrordock_prefs_test");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        let mut p = Prefs::default();
        p.theme = "light".into();
        p.scan_interval = 10;
        save(&dir, &p).unwrap();

        let loaded = load(&dir);
        assert_eq!(loaded.theme, "light");
        assert_eq!(loaded.scan_interval, 10);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn missing_file_returns_default() {
        let dir = std::env::temp_dir().join("mirrordock_prefs_missing");
        let _ = std::fs::remove_dir_all(&dir);
        let p = load(&dir);
        assert_eq!(p.theme, "system");
    }

    #[test]
    fn corrupt_file_returns_default() {
        let dir = std::env::temp_dir().join("mirrordock_prefs_corrupt");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("prefs.json"), "{not json").unwrap();
        assert_eq!(load(&dir).theme, "system");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
