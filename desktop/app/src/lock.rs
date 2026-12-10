//! 画面のロック。すべてのモニターを覆うウィンドウを、いちばん前に出し続ける

use std::sync::Mutex;

use step_learn_desktop_core::policy::Policy;
use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::win;

pub const LABEL: &str = "lock";
const DEFAULT_MESSAGE: &str = "先生の話を聞きましょう";

/// ロックの画面に出している文
static MESSAGE: Mutex<String> = Mutex::new(String::new());

fn message() -> String {
    MESSAGE.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).clone()
}

fn show_message(window: &WebviewWindow) {
    // serde_json で JavaScript の文字列にするのは、先生が書いた文に引用符や改行があっても、スクリプトとして実行されないようにするため
    if let Ok(text) = serde_json::to_string(&message()) {
        let _ = window.eval(format!("location.hash = encodeURIComponent({text})"));
    }
}

/// すべてのモニターを囲む枠に合わせる
fn cover(window: &WebviewWindow) {
    let monitors = window.available_monitors().unwrap_or_default();
    let edges = monitors.iter().map(|monitor| {
        let (position, size) = (monitor.position(), monitor.size());
        (
            position.x,
            position.y,
            position.x + size.width as i32,
            position.y + size.height as i32,
        )
    });
    let Some((left, top, right, bottom)) = edges.reduce(|a, b| (a.0.min(b.0), a.1.min(b.1), a.2.max(b.2), a.3.max(b.3))) else {
        return;
    };
    let _ = window.set_position(PhysicalPosition::new(left, top));
    let _ = window.set_size(PhysicalSize::new((right - left).max(1) as u32, (bottom - top).max(1) as u32));
}

fn open(app: &AppHandle) -> Option<WebviewWindow> {
    WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("lock.html".into()))
        .title("STEP Learn")
        .decorations(false)
        .resizable(false)
        .minimizable(false)
        .closable(false)
        .skip_taskbar(true)
        .always_on_top(true)
        // 作ったときに文を渡さないのは、ページを読み込み終える前に渡した文は、ページに届かないため
        .on_page_load(|window, payload| {
            if payload.event() == PageLoadEvent::Finished {
                show_message(&window);
            }
        })
        .build()
        .ok()
}

fn block_keys(app: &AppHandle, blocked: bool) {
    // メインのスレッドで呼ぶのは、キー入力のフックが、入れたスレッドのメッセージの処理の中で呼ばれるため
    let _ = app.run_on_main_thread(move || win::block_keys(blocked));
}

/// 制限に合わせて、ロックの画面を出す・前に出し直す・消す
pub fn sync(app: &AppHandle, policy: &Policy) {
    let shown = app.get_webview_window(LABEL);
    if !policy.locked {
        if let Some(window) = shown {
            block_keys(app, false);
            let _ = window.destroy();
        }
        return;
    }
    let text = match policy.lock_message.trim() {
        "" => DEFAULT_MESSAGE,
        text => text,
    };
    let changed = {
        let mut message = MESSAGE.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let changed = *message != text;
        *message = text.to_string();
        changed
    };
    let window = match shown {
        Some(window) => {
            if changed {
                show_message(&window);
            }
            window
        }
        None => {
            let Some(window) = open(app) else { return };
            block_keys(app, true);
            window
        }
    };
    cover(&window);
    let _ = window.set_always_on_top(true);
    let _ = window.set_focus();
}
