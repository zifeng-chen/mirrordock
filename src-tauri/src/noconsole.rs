//! 静默启动子进程。
//!
//! Windows 上 `Command::new` 默认会为新进程分配一个控制台窗口，
//! GUI 程序里表现为反复闪黑框。所有 adb / hdc / scrcpy / uxplay 调用
//! 都必须经由这里，统一带上 `CREATE_NO_WINDOW`。

use std::process::Command;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// 就地给命令加上「不弹窗」标志，返回同一个命令以便链式调用。
pub fn quiet(cmd: &mut Command) -> &mut Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}
