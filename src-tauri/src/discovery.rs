use serde::{Deserialize, Serialize};
use std::path::Path;
use std::process::Command;

/// 统一设备模型，供前端直接渲染。
/// 三个平台共用同一结构，用 platform 字段区分。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Device {
    /// 唯一标识。安卓用 adb serial，iOS 用 service 名，鸿蒙用 hdc connect key
    pub id: String,
    pub name: String,
    /// android | ios | harmony
    pub platform: String,
    /// ready | running | unauthorized | offline | waiting
    pub state: String,
    /// usb | wireless | mdns | bonjour | manual
    pub source: String,
    pub address: Option<String>,
    pub model: Option<String>,
    pub can_start: bool,
}

impl Device {
    pub fn android(serial: &str, state: &str, model: Option<String>, wireless: bool) -> Self {
        let ready = state == "device";
        let state_norm = match state {
            "device" => "ready",
            "unauthorized" => "unauthorized",
            "offline" => "offline",
            other => other,
        };
        Self {
            id: format!("android:{serial}"),
            name: model.clone().unwrap_or_else(|| "安卓设备".into()),
            platform: "android".into(),
            state: state_norm.into(),
            source: if wireless { "mdns" } else { "usb" }.into(),
            address: if wireless { Some(serial.to_string()) } else { None },
            model,
            can_start: ready,
        }
    }

    /// 本机 AirPlay 接收端。
    /// AirPlay 由手机主动发起连接，电脑侧发现的是「接收端」而非手机，
    /// 所以这张卡片代表的是本机，而不是某台具体的 iPhone。
    pub fn ios_receiver(addr: Option<&str>) -> Self {
        Self {
            id: "ios:receiver".into(),
            name: "AirPlay 接收端".into(),
            platform: "ios".into(),
            state: "ready".into(),
            source: "bonjour".into(),
            address: addr.map(|s| s.to_string()),
            model: Some("iPhone / iPad 屏幕镜像".into()),
            can_start: true,
        }
    }

    pub fn ios(name: &str, addr: &str) -> Self {
        Self {
            id: format!("ios:{addr}"),
            name: name.to_string(),
            platform: "ios".into(),
            state: "waiting".into(),
            source: "bonjour".into(),
            address: Some(addr.to_string()),
            model: None,
            can_start: false,
        }
    }

    pub fn harmony(conn: &str, name: Option<String>) -> Self {
        Self {
            id: format!("harmony:{conn}"),
            name: name.unwrap_or_else(|| "鸿蒙设备".into()),
            platform: "harmony".into(),
            state: "ready".into(),
            source: if conn.contains(':') { "manual" } else { "usb" }.into(),
            address: Some(conn.to_string()),
            model: None,
            can_start: true,
        }
    }
}

/// 解析 `adb mdns services` 输出，提取无线调试设备。
///
/// 典型输出：
/// ```text
/// List of discovered mdns services
/// adb-46021FDH2000AX-XXXXXX	_adb-tls-connect._tcp	192.168.1.5:41234
/// ```
pub fn parse_mdns_services(output: &str) -> Vec<String> {
    let mut found = Vec::new();
    for line in output.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with("List of") {
            continue;
        }
        // 取最后一个字段作为地址
        if let Some(addr) = line.split_whitespace().last() {
            if is_addr(addr) && !found.iter().any(|a: &String| a == addr) {
                found.push(addr.to_string());
            }
        }
    }
    found
}

fn is_addr(s: &str) -> bool {
    // 形如 192.168.1.5:41234
    let Some((host, port)) = s.rsplit_once(':') else {
        return false;
    };
    if port.parse::<u16>().is_err() {
        return false;
    }
    let parts: Vec<&str> = host.split('.').collect();
    parts.len() == 4 && parts.iter().all(|p| p.parse::<u8>().is_ok())
}

/// 解析 `hdc list targets` 输出。
pub fn parse_hdc_targets(output: &str) -> Vec<String> {
    let mut list = Vec::new();
    for line in output.lines() {
        let line = line.trim();
        if line.is_empty() || line == "[Empty]" || line.starts_with("Empty") {
            continue;
        }
        if line.starts_with("hdc") || line.starts_with('*') {
            continue;
        }
        // 只取第一列
        if let Some(t) = line.split_whitespace().next() {
            if !t.is_empty() && !list.iter().any(|x: &String| x == t) {
                list.push(t.to_string());
            }
        }
    }
    list
}

pub fn adb_mdns_services(adb: &Path) -> Vec<String> {
    let mut cmd = Command::new(adb);
    cmd.args(["mdns", "services"]);
    let out = crate::noconsole::quiet(&mut cmd).output();
    match out {
        Ok(o) if o.status.success() => {
            parse_mdns_services(&String::from_utf8_lossy(&o.stdout))
        }
        _ => Vec::new(),
    }
}

pub fn connect_wireless_quiet(adb: &Path, addr: &str) -> bool {
    let mut cmd = Command::new(adb);
    cmd.args(["connect", addr]);
    crate::noconsole::quiet(&mut cmd)
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

pub fn hdc_list_targets(hdc: &Path) -> Vec<String> {
    let mut cmd = Command::new(hdc);
    cmd.args(["list", "targets"]);
    let out = crate::noconsole::quiet(&mut cmd).output();
    match out {
        Ok(o) if o.status.success() => parse_hdc_targets(&String::from_utf8_lossy(&o.stdout)),
        _ => Vec::new(),
    }
}

pub fn hdc_connect(hdc: &Path, addr: &str) -> bool {
    let mut cmd = Command::new(hdc);
    cmd.args(["tconn", addr]);
    crate::noconsole::quiet(&mut cmd).output().map(|o| o.status.success()).unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn android_ready_device() {
        let d = Device::android("ABC", "device", Some("Pixel".into()), false);
        assert_eq!(d.platform, "android");
        assert_eq!(d.state, "ready");
        assert!(d.can_start);
        assert_eq!(d.source, "usb");
    }

    #[test]
    fn android_wireless_device() {
        let d = Device::android("192.168.1.5:41234", "device", None, true);
        assert_eq!(d.source, "mdns");
        assert!(d.address.is_some());
    }

    #[test]
    fn android_unauthorized_cannot_start() {
        let d = Device::android("X", "unauthorized", None, false);
        assert_eq!(d.state, "unauthorized");
        assert!(!d.can_start);
    }

    #[test]
    fn ios_cannot_start() {
        let d = Device::ios("iPhone", "192.168.1.9");
        assert_eq!(d.platform, "ios");
        assert_eq!(d.state, "waiting");
        assert!(!d.can_start);
    }

    #[test]
    fn harmony_usb_vs_manual() {
        let usb = Device::harmony("HDC-123", None);
        assert_eq!(usb.source, "usb");
        let net = Device::harmony("192.168.1.7:8710", None);
        assert_eq!(net.source, "manual");
    }

    #[test]
    fn parses_mdns_services() {
        let out = "List of discovered mdns services\n\
                   adb-46021FDH-abc\t_adb-tls-connect._tcp\t192.168.1.5:41234\n\
                   adb-xyz-def\t_adb._tcp\t192.168.1.6:5555\n";
        let r = parse_mdns_services(out);
        assert_eq!(r.len(), 2);
        assert!(r.contains(&"192.168.1.5:41234".to_string()));
    }

    #[test]
    fn ignores_mdns_noise() {
        let out = "List of discovered mdns services\n";
        assert!(parse_mdns_services(out).is_empty());
    }

    #[test]
    fn mdns_dedup() {
        let out = "a\t_tcp\t192.168.1.5:41234\nb\t_tcp\t192.168.1.5:41234\n";
        assert_eq!(parse_mdns_services(out).len(), 1);
    }

    #[test]
    fn parses_hdc_targets() {
        let out = "HDC-7001005458323933328\n192.168.1.7:8710\n";
        let r = parse_hdc_targets(out);
        assert_eq!(r.len(), 2);
    }

    #[test]
    fn hdc_empty_marker() {
        assert!(parse_hdc_targets("[Empty]").is_empty());
    }

    #[test]
    fn ios_receiver_is_actionable() {
        let d = Device::ios_receiver(Some("192.168.2.57"));
        assert_eq!(d.platform, "ios");
        assert!(d.can_start, "接收端必须可启动");
        assert_eq!(d.address.as_deref(), Some("192.168.2.57"));
        assert_eq!(d.source, "bonjour");
    }

    #[test]
    fn ios_receiver_without_address() {
        let d = Device::ios_receiver(None);
        assert!(d.can_start);
        assert!(d.address.is_none());
    }

    #[test]
    fn rejects_bad_addr() {
        assert!(!is_addr("not-an-addr"));
        assert!(!is_addr("1.2.3.4"));
        assert!(is_addr("10.0.0.1:5555"));
    }
}
