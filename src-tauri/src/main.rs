use mirrordock_lib::{bonjour, device, discovery, mirror, prefs, tools};
use mirror::SessionStore;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager, State};

struct AppState {
    sessions: SessionStore,
}

fn data_dir(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    app.path()
        .app_data_dir()
        .map_err(|e| format!("无法定位数据目录: {e}"))
}

fn resource_dir(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    app.path()
        .resource_dir()
        .map_err(|e| format!("无法定位资源目录: {e}"))
}

fn locate(app: &tauri::AppHandle) -> Result<tools::ToolPaths, String> {
    let res = resource_dir(app)?;
    Ok(tools::locate_tools(&res))
}

fn need<T>(opt: Option<T>, msg: &str) -> Result<T, String> {
    opt.ok_or_else(|| msg.to_string())
}

/// 显示并聚焦主窗口（托盘点击 / 菜单唤醒共用）
fn show_main_window(app: &tauri::AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

#[tauri::command]
fn tool_status(app: tauri::AppHandle) -> Result<tools::ToolStatus, String> {
    let p = locate(&app)?;
    Ok(tools::ToolStatus {
        scrcpy: p.scrcpy.is_some(),
        adb: p.adb.is_some(),
        uxplay: p.uxplay.is_some(),
        hdc: p.hdc.is_some(),
    })
}

#[tauri::command]
fn tool_paths(app: tauri::AppHandle) -> Result<tools::ToolPaths, String> {
    locate(&app)
}

/// 诊断用：返回资源目录与实际探测结果，便于排查"工具缺失"问题
#[tauri::command]
fn diagnose(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    let res = resource_dir(&app)?;
    let p = locate(&app)?;
    let mut listing: Vec<String> = Vec::new();
    if let Ok(entries) = std::fs::read_dir(&res) {
        for e in entries.flatten() {
            listing.push(e.file_name().to_string_lossy().to_string());
        }
    }
    listing.sort();

    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|e| e.parent().map(|d| d.to_string_lossy().to_string()))
        .unwrap_or_default();

    Ok(serde_json::json!({
        "resource_dir": res.to_string_lossy(),
        "resource_dir_children": listing,
        "exe_dir": exe_dir,
        "platform_subdir": tools::Platform::detect().resource_subdir(),
        "found": {
            "scrcpy": p.scrcpy.as_ref().map(|x| x.to_string_lossy().to_string()),
            "adb": p.adb.as_ref().map(|x| x.to_string_lossy().to_string()),
            "uxplay": p.uxplay.as_ref().map(|x| x.to_string_lossy().to_string()),
            "hdc": p.hdc.as_ref().map(|x| x.to_string_lossy().to_string()),
        }
    }))
}

/// 局域网自动发现：聚合 adb（安卓无线调试）、Bonjour（iOS AirPlay）、hdc（鸿蒙）。
/// iOS 的 AirPlay 是手机主动发起连接，因此这里只列出"可被接收"的设备信息，
/// 由用户在 iPhone 控制中心选择本机作为接收端。
#[tauri::command]
fn scan_devices(app: tauri::AppHandle) -> Result<Vec<discovery::Device>, String> {
    let p = locate(&app)?;
    let mut out: Vec<discovery::Device> = Vec::new();

    if let Some(adb) = p.adb.as_ref() {
        // 自动连上 mDNS 发现的无线设备，连接失败的直接跳过
        for addr in discovery::adb_mdns_services(adb) {
            discovery::connect_wireless_quiet(adb, &addr);
        }
        if let Ok(list) = device::list_devices(adb) {
            for d in list {
                let wireless = d.serial.contains(':');
                // 只有无线设备才有真实 IP 地址
                let addr = if wireless { Some(d.serial.clone()) } else { None };
                out.push(discovery::Device {
                    id: format!("android:{}", d.serial),
                    name: d.model.clone().unwrap_or_else(|| {
                        if wireless { "安卓设备（无线）".into() } else { "安卓设备（USB）".into() }
                    }),
                    platform: "android".into(),
                    state: match d.state.as_str() {
                        "device" => "ready".into(),
                        other => other.into(),
                    },
                    source: if wireless { "mdns".into() } else { "usb".into() },
                    address: addr,
                    model: d.model,
                    can_start: d.state == "device",
                });
            }
        }
    }

    // 鸿蒙：只能拿到已通过 USB 或历史 tconn 登记的设备
    if let Some(hdc) = p.hdc.as_ref() {
        for target in discovery::hdc_list_targets(hdc) {
            if out.iter().any(|d| d.id == format!("harmony:{target}")) {
                continue;
            }
            out.push(discovery::Device::harmony(&target, None));
        }
    }

    // AirPlay 的发现方向与安卓相反：接收端广播、手机查找。
    // 因此不可能「扫描出 iPhone」，能扫描出的是本机接收端。
    // 把接收端当作一个可操作设备呈现，用户才不会以为功能坏了。
    if p.uxplay.is_some() {
        out.push(discovery::Device::ios_receiver(bonjour::local_ipv4().as_deref()));
    }

    Ok(out)
}

/// 手动连接：安卓 adb connect / 鸿蒙 hdc tconn
#[tauri::command]
fn manual_connect(
    app: tauri::AppHandle,
    platform: String,
    address: String,
) -> Result<discovery::Device, String> {
    let p = locate(&app)?;
    let addr = address.trim().to_string();
    if addr.is_empty() {
        return Err("请填写 IP 地址".into());
    }

    match platform.as_str() {
        "android" => {
            let adb = need(p.adb, "内置 adb 缺失")?;
            let endpoint = if addr.contains(':') { addr.clone() } else { format!("{addr}:5555") };
            let r = device::connect_wireless(&adb, &endpoint);
            if !r.ok {
                return Err(format!("连接失败: {}", r.stderr.trim()));
            }
            Ok(discovery::Device {
                id: format!("android:{endpoint}"),
                name: "安卓设备（手动）".into(),
                platform: "android".into(),
                state: "ready".into(),
                source: "manual".into(),
                address: Some(endpoint),
                model: None,
                can_start: true,
            })
        }
        "harmony" => {
            let hdc = need(p.hdc, "内置 hdc 缺失，鸿蒙投屏不可用")?;
            let endpoint = if addr.contains(':') { addr.clone() } else { format!("{addr}:8710") };
            if !discovery::hdc_connect(&hdc, &endpoint) {
                return Err("hdc 连接失败，请确认设备已开启无线调试".into());
            }
            Ok(discovery::Device {
                id: format!("harmony:{endpoint}"),
                name: "鸿蒙设备（手动）".into(),
                platform: "harmony".into(),
                state: "ready".into(),
                source: "manual".into(),
                address: Some(endpoint),
                model: None,
                can_start: true,
            })
        }
        other => Err(format!("不支持的平台: {other}")),
    }
}

#[tauri::command]
fn list_android_devices(app: tauri::AppHandle) -> Result<Vec<device::AndroidDevice>, String> {
    let p = locate(&app)?;
    let adb = need(p.adb, "内置 adb 缺失，安装包可能不完整")?;
    device::list_devices(&adb)
}

#[tauri::command]
fn adb_connect(app: tauri::AppHandle, endpoint: String) -> Result<device::AdbResult, String> {
    let p = locate(&app)?;
    let adb = need(p.adb, "内置 adb 缺失")?;
    Ok(device::connect_wireless(&adb, &endpoint))
}

#[tauri::command]
fn adb_disconnect(app: tauri::AppHandle, endpoint: String) -> Result<device::AdbResult, String> {
    let p = locate(&app)?;
    let adb = need(p.adb, "内置 adb 缺失")?;
    Ok(device::disconnect_wireless(&adb, &endpoint))
}

#[tauri::command]
fn device_wifi_ip(app: tauri::AppHandle, serial: String) -> Result<Option<String>, String> {
    let p = locate(&app)?;
    let adb = need(p.adb, "内置 adb 缺失")?;
    Ok(device::detect_device_ip(&adb, &serial))
}

#[tauri::command]
fn start_android_mirror(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    serial: String,
    bitrate: String,
    max_fps: u32,
    max_size: u32,
    turn_screen_off: bool,
    stay_awake: bool,
) -> Result<String, String> {
    let p = locate(&app)?;
    let scrcpy = need(p.scrcpy, "内置 scrcpy 缺失，安装包可能不完整")?;
    let adb = need(p.adb, "内置 adb 缺失，安装包可能不完整")?;

    let args = mirror::build_scrcpy_args(
        &serial,
        &bitrate,
        max_fps,
        max_size,
        turn_screen_off,
        stay_awake,
    );

    let child = mirror::spawn_scrcpy(&scrcpy, &adb, &args)?;
    let id = format!("android:{serial}");
    state.sessions.add(id.clone(), child);
    Ok(id)
}

#[tauri::command]
fn start_ios_mirror(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    name: String,
) -> Result<String, String> {
    let p = locate(&app)?;
    let uxplay = need(
        p.uxplay,
        "当前平台暂未内置 AirPlay 接收端，iPhone 投屏不可用",
    )?;

    let args = mirror::default_uxplay_args(&name);
    let child = mirror::spawn_uxplay(&uxplay, &args)?;
    let id = format!("ios:{name}");
    state.sessions.add(id.clone(), child);
    Ok(id)
}

#[tauri::command]
fn stop_mirror(state: State<'_, AppState>, id: String) -> bool {
    state.sessions.stop(&id)
}

#[tauri::command]
fn stop_all_mirrors(state: State<'_, AppState>) {
    state.sessions.stop_all();
}

#[tauri::command]
fn running_mirrors(state: State<'_, AppState>) -> Vec<String> {
    state.sessions.running()
}

#[tauri::command]
fn quality_options() -> Vec<mirror::QualityPreset> {
    mirror::quality_presets()
}

#[tauri::command]
fn load_prefs(app: tauri::AppHandle) -> Result<prefs::Prefs, String> {
    Ok(prefs::load(&data_dir(&app)?))
}

#[tauri::command]
fn save_prefs(app: tauri::AppHandle, prefs: prefs::Prefs) -> Result<(), String> {
    prefs::save(&data_dir(&app)?, &prefs)
}

/// 前端渲染完首帧后调用，避免窗口先白屏再显示
#[tauri::command]
fn ready_to_show(app: tauri::AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            app.manage(AppState {
                sessions: SessionStore::new(),
            });

            let show = MenuItem::with_id(app, "show", "打开 MirrorDock", true, None::<&str>)?;
            let stop = MenuItem::with_id(app, "stop_all", "停止所有投屏", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show, &stop, &quit])?;

            let _tray = TrayIconBuilder::with_id("main-tray")
                .icon(app.default_window_icon().cloned().ok_or("缺少应用图标")?)
                .tooltip("MirrorDock")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "show" => show_main_window(app),
                    "stop_all" => {
                        app.state::<AppState>().sessions.stop_all();
                        let _ = app.emit_to("main", "mirrors-stopped", ());
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main_window(tray.app_handle());
                    }
                })
                .build(app)?;

            // 首次启动直接显示；若前端稍后会调 ready_to_show 也不冲突
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.show();
            }

            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let app = window.app_handle();
                let minimize = prefs::load(&app.path().app_data_dir().unwrap_or_default())
                    .minimize_to_tray;
                if minimize {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            tool_status,
            tool_paths,
            diagnose,
            scan_devices,
            manual_connect,
            list_android_devices,
            adb_connect,
            adb_disconnect,
            device_wifi_ip,
            start_android_mirror,
            start_ios_mirror,
            stop_mirror,
            stop_all_mirrors,
            running_mirrors,
            quality_options,
            load_prefs,
            save_prefs,
            ready_to_show
        ])
        .run(tauri::generate_context!())
        .expect("启动 MirrorDock 失败");
}

fn main() {
    run();
}
