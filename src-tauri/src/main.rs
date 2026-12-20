use mirrordock_lib::{device, mirror, tools};
use mirror::SessionStore;
use tauri::{Manager, State};

struct AppState {
    sessions: SessionStore,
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

#[tauri::command]
fn tool_status(app: tauri::AppHandle) -> Result<tools::ToolStatus, String> {
    let p = locate(&app)?;
    Ok(tools::ToolStatus {
        scrcpy: p.scrcpy.is_some(),
        adb: p.adb.is_some(),
        uxplay: p.uxplay.is_some(),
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
        }
    }))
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            app.manage(AppState {
                sessions: SessionStore::new(),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            tool_status,
            tool_paths,
            diagnose,
            list_android_devices,
            adb_connect,
            adb_disconnect,
            device_wifi_ip,
            start_android_mirror,
            start_ios_mirror,
            stop_mirror,
            stop_all_mirrors,
            running_mirrors,
            quality_options
        ])
        .run(tauri::generate_context!())
        .expect("启动 MirrorDock 失败");
}

fn main() {
    run();
}
