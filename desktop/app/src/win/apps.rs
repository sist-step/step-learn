//! 許可されていないアプリを閉じる。止められるのは、同じ利用者が通常の権限で動かしているアプリだけ

use std::collections::{HashMap, HashSet};
use std::ffi::c_void;
use std::time::{Duration, Instant};

use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM, WPARAM};
use windows::Win32::Graphics::Dwm::{DWMWA_CLOAKED, DwmGetWindowAttribute};
use windows::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS,
};
use windows::Win32::System::RemoteDesktop::ProcessIdToSessionId;
use windows::Win32::System::Threading::{GetCurrentProcessId, OpenProcess, PROCESS_TERMINATE, TerminateProcess};
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, FindWindowExW, GWL_EXSTYLE, GetWindowLongPtrW, GetWindowTextLengthW, GetWindowThreadProcessId, IsWindowVisible,
    PostMessageW, WM_CLOSE, WS_EX_TOOLWINDOW,
};
use windows::core::{BOOL, PCWSTR, w};

use step_learn_desktop_core::policy::Policy;

/// ウィンドウを閉じるよう頼んでから、強制的に終了させるまでの長さ。保存するかを聞かれた生徒が答えられる長さにする
const GRACE: Duration = Duration::from_secs(15);

struct Process {
    id: u32,
    /// 実行ファイルの名前（小文字）
    name: String,
}

fn session_of(process: u32) -> Option<u32> {
    let mut session = 0;
    unsafe { ProcessIdToSessionId(process, &mut session) }.ok().map(|()| session)
}

/// ログインしている利用者の画面で動いているプロセス
fn processes() -> Vec<Process> {
    let mut found = Vec::new();
    let own_session = session_of(unsafe { GetCurrentProcessId() });
    let Ok(snapshot) = (unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) }) else {
        return found;
    };
    let mut entry = PROCESSENTRY32W {
        dwSize: size_of::<PROCESSENTRY32W>() as u32,
        ..Default::default()
    };
    let mut more = unsafe { Process32FirstW(snapshot, &mut entry) }.is_ok();
    while more {
        let length = entry.szExeFile.iter().position(|&unit| unit == 0).unwrap_or(entry.szExeFile.len());
        let name = String::from_utf16_lossy(&entry.szExeFile[..length]).to_lowercase();
        if session_of(entry.th32ProcessID) == own_session {
            found.push(Process {
                id: entry.th32ProcessID,
                name,
            });
        }
        more = unsafe { Process32NextW(snapshot, &mut entry) }.is_ok();
    }
    let _ = unsafe { CloseHandle(snapshot) };
    found
}

fn process_of(window: HWND) -> u32 {
    let mut process = 0;
    unsafe { GetWindowThreadProcessId(window, Some(&mut process)) };
    process
}

/// 利用者に見えているウィンドウか（タスクバーに出ない補助のウィンドウや、裏で待機しているストアアプリを除く）
fn is_app_window(window: HWND) -> bool {
    unsafe {
        if !IsWindowVisible(window).as_bool() || GetWindowTextLengthW(window) == 0 {
            return false;
        }
        if GetWindowLongPtrW(window, GWL_EXSTYLE) as u32 & WS_EX_TOOLWINDOW.0 != 0 {
            return false;
        }
        let mut cloaked = 0u32;
        let read = DwmGetWindowAttribute(window, DWMWA_CLOAKED, (&raw mut cloaked).cast::<c_void>(), size_of::<u32>() as u32);
        read.is_err() || cloaked == 0
    }
}

unsafe extern "system" fn collect_window(window: HWND, param: LPARAM) -> BOOL {
    let windows = unsafe { &mut *(param.0 as *mut Vec<(HWND, u32)>) };
    if is_app_window(window) {
        windows.push((window, process_of(window)));
        // ストアアプリは、枠（ApplicationFrameHost）の中の子ウィンドウを持つプロセスが本体
        if let Ok(core) = unsafe { FindWindowExW(Some(window), None, w!("Windows.UI.Core.CoreWindow"), PCWSTR::null()) } {
            windows.push((window, process_of(core)));
        }
    }
    true.into()
}

/// 見えているウィンドウと、その持ち主のプロセス
fn app_windows() -> Vec<(HWND, u32)> {
    let mut windows: Vec<(HWND, u32)> = Vec::new();
    let _ = unsafe { EnumWindows(Some(collect_window), LPARAM(&raw mut windows as isize)) };
    windows
}

fn terminate(process: u32) {
    unsafe {
        if let Ok(handle) = OpenProcess(PROCESS_TERMINATE, false, process) {
            let _ = TerminateProcess(handle, 1);
            let _ = CloseHandle(handle);
        }
    }
}

#[derive(Default)]
pub struct Enforcer {
    /// 閉じるよう頼んだプロセスと、頼んだ時刻
    asked: HashMap<u32, Instant>,
}

impl Enforcer {
    /// 制限に合わないアプリを閉じる
    pub fn run(&mut self, policy: &Policy) {
        if !policy.restricts_apps() {
            self.asked.clear();
            return;
        }
        let own = unsafe { GetCurrentProcessId() };
        let windows = app_windows();
        let windowed: HashSet<u32> = windows.iter().map(|&(_, process)| process).collect();
        let targets: Vec<Process> = processes()
            .into_iter()
            .filter(|process| process.id != own && policy.stops_app(&process.name, windowed.contains(&process.id)))
            .collect();

        let now = Instant::now();
        for target in &targets {
            let own_windows: Vec<HWND> = windows
                .iter()
                .filter(|&&(_, process)| process == target.id)
                .map(|&(window, _)| window)
                .collect();
            match self.asked.get(&target.id) {
                // すぐに強制終了しないのは、保存していない作業を、確認なしに失わせないため
                None if !own_windows.is_empty() => {
                    for window in own_windows {
                        let _ = unsafe { PostMessageW(Some(window), WM_CLOSE, WPARAM(0), LPARAM(0)) };
                    }
                    self.asked.insert(target.id, now);
                }
                None => {
                    terminate(target.id);
                }
                Some(asked) if now.duration_since(*asked) >= GRACE => {
                    terminate(target.id);
                }
                Some(_) => {}
            }
        }
        self.asked.retain(|process, _| targets.iter().any(|target| target.id == *process));
    }
}
