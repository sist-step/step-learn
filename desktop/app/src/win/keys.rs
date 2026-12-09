//! 画面のロックの間、キー入力を止める

use std::ffi::c_void;
use std::sync::atomic::{AtomicIsize, Ordering};

use windows::Win32::Foundation::{HINSTANCE, LPARAM, LRESULT, WPARAM};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::WindowsAndMessaging::{
    CallNextHookEx, HC_ACTION, HHOOK, SetWindowsHookExW, UnhookWindowsHookEx, WH_KEYBOARD_LL, WM_KEYDOWN, WM_SYSKEYDOWN,
};

// フックのハンドルを数値で持つのは、HHOOK はスレッドをまたいで置けない型で、static に置けないため
static HOOK: AtomicIsize = AtomicIsize::new(0);

// Ctrl+Alt+Del は OS が先に受け取るので、ここでは止められない
unsafe extern "system" fn key_proc(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    let pressed = wparam.0 as u32 == WM_KEYDOWN || wparam.0 as u32 == WM_SYSKEYDOWN;
    // 離す操作まで止めないのは、ロックの前から押していた Shift などが、押されたままの扱いで残るため
    if code == HC_ACTION as i32 && pressed && HOOK.load(Ordering::SeqCst) != 0 {
        return LRESULT(1);
    }
    unsafe { CallNextHookEx(None, code, wparam, lparam) }
}

/// メッセージを処理しているスレッド（メインのスレッド）から呼ぶ
pub fn block(blocked: bool) {
    unsafe {
        if !blocked {
            let hook = HOOK.swap(0, Ordering::SeqCst);
            if hook != 0 {
                let _ = UnhookWindowsHookEx(HHOOK(hook as *mut c_void));
            }
            return;
        }
        if HOOK.load(Ordering::SeqCst) != 0 {
            return;
        }
        let instance: HINSTANCE = GetModuleHandleW(None).map(Into::into).unwrap_or_default();
        // ロックの間だけ入れるのは、キー入力をのぞくフックを常に入れておくプログラムは、ウイルス対策ソフトに止められやすいため
        if let Ok(hook) = SetWindowsHookExW(WH_KEYBOARD_LL, Some(key_proc), Some(instance), 0) {
            HOOK.store(hook.0 as isize, Ordering::SeqCst);
        }
    }
}
