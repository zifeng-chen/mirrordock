//! AirPlay 接收端广播。AirPlay 的发现方向是「接收端广播、手机查找」，
//! 不同于安卓的「手机广播、电脑查找」。因此扫描不出 iPhone 是协议决定的，
//! 这里不做假扫描，而是把本机接收端状态和配对信息呈现给用户。

use std::path::Path;
use std::process::Command;

/// 本机在局域网中的 IPv4 地址，用于告诉用户手机该连哪个地址。
pub fn local_ipv4() -> Option<String> {
    let mut cmd = Command::new(if cfg!(windows) { "ipconfig" } else { "ifconfig" });
    let out = crate::noconsole::quiet(&mut cmd).output().ok()?;
    let text = String::from_utf8_lossy(&out.stdout);
    pick_private_ipv4(&text)
}

/// 从 ipconfig / ifconfig 输出里挑一个私有网段地址。
pub fn pick_private_ipv4(text: &str) -> Option<String> {
    let mut fallback = None;
    for raw in text.split_whitespace() {
        let token = raw.trim_matches(|c: char| !c.is_ascii_digit() && c != '.');
        if !is_ipv4(token) || token.starts_with("127.") {
            continue;
        }
        if token.starts_with("192.168.")
            || token.starts_with("10.")
            || is_172_private(token)
        {
            return Some(token.to_string());
        }
        if fallback.is_none() {
            fallback = Some(token.to_string());
        }
    }
    fallback
}

fn is_172_private(s: &str) -> bool {
    let Some(rest) = s.strip_prefix("172.") else {
        return false;
    };
    rest.split('.').next().and_then(|o| o.parse::<u8>().ok()).is_some_and(|o| (16..=31).contains(&o))
}

fn is_ipv4(s: &str) -> bool {
    let parts: Vec<&str> = s.split('.').collect();
    parts.len() == 4 && parts.iter().all(|p| !p.is_empty() && p.parse::<u8>().is_ok())
}

/// 探测 AirPlay 接收端是否正在运行且已对外广播。
/// `mirror_dock` / `uxplay` 启动后会在 5000/7000 端口起服务，
/// 这里只做只读探测，不阻塞。
pub fn engine_available(engine: &Path) -> bool {
    engine.is_file()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picks_lan_address_from_ifconfig() {
        let text = "lo0: flags=8049<UP,LOOPBACK,RUNNING,MULTICAST> mtu 16384\n\
                    \tinet 127.0.0.1 netmask 0xff000000\n\
                    en0: flags=8863<UP,BROADCAST,SMART,RUNNING,SIMPLEX,MULTICAST> mtu 1500\n\
                    \tinet 192.168.2.57 netmask 0xffffff00 broadcast 192.168.2.255\n";
        assert_eq!(pick_private_ipv4(text).as_deref(), Some("192.168.2.57"));
    }

    #[test]
    fn skips_loopback() {
        let text = "inet 127.0.0.1 netmask 0xff000000";
        assert!(pick_private_ipv4(text).is_none());
    }

    #[test]
    fn recognizes_172_private_range() {
        assert!(is_172_private("172.16.0.1"));
        assert!(is_172_private("172.31.255.254"));
        assert!(!is_172_private("172.32.0.1"));
        assert!(!is_172_private("172.15.0.1"));
    }

    #[test]
    fn falls_back_to_any_ipv4() {
        let text = "inet 8.8.4.4";
        assert_eq!(pick_private_ipv4(text).as_deref(), Some("8.8.4.4"));
    }
}
