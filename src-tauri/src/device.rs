use serde::{Deserialize, Serialize};
use std::path::Path;
use std::process::Command;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AndroidDevice {
    pub serial: String,
    pub state: String,
    pub model: Option<String>,
    pub wireless: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AdbResult {
    pub ok: bool,
    pub stdout: String,
    pub stderr: String,
}

fn run_adb(adb: &Path, args: &[&str]) -> AdbResult {
    let mut cmd = Command::new(adb);
    cmd.args(args);
    match crate::noconsole::quiet(&mut cmd).output() {
        Ok(out) => AdbResult {
            ok: out.status.success(),
            stdout: String::from_utf8_lossy(&out.stdout).to_string(),
            stderr: String::from_utf8_lossy(&out.stderr).to_string(),
        },
        Err(e) => AdbResult {
            ok: false,
            stdout: String::new(),
            stderr: format!("无法执行 adb: {e}"),
        },
    }
}

/// 解析 `adb devices -l` 输出。
/// 跳过 daemon 启动提示行、空行；识别 unauthorized / offline / device 状态。
pub fn parse_devices(output: &str) -> Vec<AndroidDevice> {
    let mut list = Vec::new();
    for line in output.lines() {
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        if line.starts_with("List of devices")
            || line.starts_with("* daemon")
            || line.starts_with("adb server")
        {
            continue;
        }

        let mut parts = line.split_whitespace();
        let Some(serial) = parts.next() else { continue };
        let Some(state) = parts.next() else { continue };

        // 过滤 mDNS TLS 序列号噪声（Android 11+ 无线调试会额外产生）
        if serial.contains("._adb-tls-connect._tcp") || serial.contains("._adb._tcp") {
            continue;
        }

        let model = line
            .split_whitespace()
            .find_map(|t| t.strip_prefix("model:"))
            .map(|s| s.replace('_', " "));

        list.push(AndroidDevice {
            serial: serial.to_string(),
            state: state.to_string(),
            model,
            wireless: serial.contains(':') && !serial.starts_with("emulator"),
        });
    }
    list
}

pub fn list_devices(adb: &Path) -> Result<Vec<AndroidDevice>, String> {
    let r = run_adb(adb, &["devices", "-l"]);
    if !r.ok && r.stdout.is_empty() {
        return Err(format!("adb 执行失败: {}", r.stderr.trim()));
    }
    Ok(parse_devices(&r.stdout))
}

pub fn connect_wireless(adb: &Path, endpoint: &str) -> AdbResult {
    run_adb(adb, &["connect", endpoint])
}

pub fn disconnect_wireless(adb: &Path, endpoint: &str) -> AdbResult {
    run_adb(adb, &["disconnect", endpoint])
}

/// 从 `adb shell ip route` 提取手机当前 Wi-Fi IPv4，用于 USB 一键转无线
pub fn detect_device_ip(adb: &Path, serial: &str) -> Option<String> {
    let r = run_adb(adb, &["-s", serial, "shell", "ip", "route"]);
    if !r.ok {
        return None;
    }
    parse_ip_from_route(&r.stdout)
}

pub fn parse_ip_from_route(output: &str) -> Option<String> {
    for line in output.lines() {
        // 形如: 192.168.1.0/24 dev wlan0 proto kernel scope link src 192.168.1.23
        if !line.contains("wlan") {
            continue;
        }
        if let Some(idx) = line.find(" src ") {
            let rest = &line[idx + 5..];
            if let Some(ip) = rest.split_whitespace().next() {
                if is_ipv4(ip) {
                    return Some(ip.to_string());
                }
            }
        }
    }
    None
}

fn is_ipv4(s: &str) -> bool {
    let parts: Vec<&str> = s.split('.').collect();
    parts.len() == 4 && parts.iter().all(|p| p.parse::<u8>().is_ok())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_basic_devices() {
        let out = "List of devices attached\nABC123\tdevice usb:1-1 product:x model:Pixel_7 device:x\n\n";
        let d = parse_devices(out);
        assert_eq!(d.len(), 1);
        assert_eq!(d[0].serial, "ABC123");
        assert_eq!(d[0].state, "device");
        assert_eq!(d[0].model.as_deref(), Some("Pixel 7"));
        assert!(!d[0].wireless);
    }

    #[test]
    fn marks_wireless_device() {
        let out = "List of devices attached\n192.168.1.5:5555\tdevice\n";
        let d = parse_devices(out);
        assert_eq!(d.len(), 1);
        assert!(d[0].wireless);
    }

    #[test]
    fn keeps_unauthorized() {
        let out = "List of devices attached\nXYZ\tunauthorized\n";
        let d = parse_devices(out);
        assert_eq!(d[0].state, "unauthorized");
    }

    #[test]
    fn skips_daemon_lines() {
        let out = "* daemon not running; starting now at tcp:5037\n* daemon started successfully\nList of devices attached\n";
        assert!(parse_devices(out).is_empty());
    }

    #[test]
    fn extracts_wifi_ip() {
        let route = "192.168.1.0/24 dev wlan0 proto kernel scope link src 192.168.1.23\n10.0.0.0/8 dev rmnet0 scope link src 10.1.2.3\n";
        assert_eq!(parse_ip_from_route(route).as_deref(), Some("192.168.1.23"));
    }

    #[test]
    fn returns_none_without_wlan() {
        let route = "10.0.0.0/8 dev rmnet0 scope link src 10.1.2.3\n";
        assert!(parse_ip_from_route(route).is_none());
    }
}
