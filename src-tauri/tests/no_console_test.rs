//! 防止回归：Windows 上任何裸 `Command::new` 都会弹控制台窗口。
//! 扫描是定时轮询，弹窗会连续闪黑框，必须在源码层面堵死。

use std::fs;
use std::path::Path;

fn rust_sources(dir: &Path, out: &mut Vec<std::path::PathBuf>) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        let p = e.path();
        if p.is_dir() {
            rust_sources(&p, out);
        } else if p.extension().is_some_and(|x| x == "rs") {
            out.push(p);
        }
    }
}

#[test]
fn every_command_is_wrapped_by_noconsole() {
    let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let mut files = Vec::new();
    rust_sources(&src, &mut files);
    assert!(!files.is_empty(), "没有读到任何源文件");

    let mut offenders = Vec::new();
    for f in files {
        let name = f.file_name().unwrap().to_string_lossy().to_string();
        if name == "noconsole.rs" {
            continue;
        }
        let text = fs::read_to_string(&f).unwrap();
        let lines: Vec<&str> = text.lines().collect();
        for (i, line) in lines.iter().enumerate() {
            if !line.contains("Command::new") || line.trim_start().starts_with("//") {
                continue;
            }
            // 向后找到函数体结束（同级或更浅缩进的 `}`），窗口内必须有静默调用
            let indent = line.len() - line.trim_start().len();
            let mut end = lines.len();
            for (j, l) in lines.iter().enumerate().skip(i + 1) {
                let t = l.trim();
                let ind = l.len() - l.trim_start().len();
                if t == "}" && ind <= indent {
                    end = j + 1;
                    break;
                }
            }
            let window = lines[i..end].join("\n");
            if !window.contains("noconsole::quiet") {
                offenders.push(format!("{}:{}", f.display(), i + 1));
            }
        }
    }
    assert!(
        offenders.is_empty(),
        "以下 Command::new 未包裹 noconsole::quiet，Windows 上会弹控制台窗口:\n{}",
        offenders.join("\n")
    );
}
