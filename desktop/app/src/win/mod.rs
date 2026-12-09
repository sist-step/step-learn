//! Windows の API を呼ぶ部分。ほかの OS では other.rs が代わりになる

mod apps;
mod capture;
mod keys;
mod sysproxy;

use windows::Win32::Foundation::{ERROR_ALREADY_EXISTS, GetLastError};
use windows::Win32::System::Threading::CreateMutexW;
use windows::Win32::UI::WindowsAndMessaging::{IDYES, MB_ICONERROR, MB_ICONQUESTION, MB_OK, MB_SETFOREGROUND, MB_YESNO, MessageBoxW};
use windows::core::{HSTRING, PCWSTR, w};

pub use apps::Enforcer;
pub use capture::capture;
pub use keys::block as block_keys;
pub use sysproxy::address as system_proxy;

const TITLE: PCWSTR = w!("STEP Learn");

/// タッチパッドや画面の左右のスワイプで、前後のページへ移れるようにする
pub fn allow_swipe(webview: &tauri::Webview) {
    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings6;
    use windows_core_webview2::Interface;
    // Tauri に設定がないので、WebView2 の IsSwipeNavigationEnabled を直接変える
    let _ = webview.with_webview(|platform| unsafe {
        let settings = platform
            .controller()
            .CoreWebView2()
            .and_then(|core| core.Settings())
            .and_then(|settings| settings.cast::<ICoreWebView2Settings6>());
        if let Ok(settings) = settings {
            let _ = settings.SetIsSwipeNavigationEnabled(true);
        }
    });
}

/// ウィンドウの中の画面の位置と大きさに含まれてしまう、タイトルバーの高さ。Windows では含まれない
pub fn title_bar_height(_window: &tauri::Window) -> f64 {
    0.0
}

/// 起動を続けられないときに、理由を出す
pub fn fail(message: &str) {
    unsafe { MessageBoxW(None, &HSTRING::from(message), TITLE, MB_OK | MB_ICONERROR) };
}

/// 同じ PC で 2 つ目を起動していなければ true
pub fn claim_single_instance() -> bool {
    unsafe {
        // ハンドルを閉じないのは、アプリが終わるまで持ち続けて、あとから起動したほうに気づかせるため
        let claimed = CreateMutexW(None, true, w!("Local\\StepLearnDesktop")).is_ok();
        claimed && GetLastError() != ERROR_ALREADY_EXISTS
    }
}

/// 制限がかかっている間にウィンドウを閉じようとしたとき。終了してよければ true
pub fn confirm_quit() -> bool {
    let question = w!("STEP Learn を終了しますか？\n終了したことは先生の画面に表示されます。");
    unsafe { MessageBoxW(None, question, TITLE, MB_YESNO | MB_ICONQUESTION | MB_SETFOREGROUND) == IDYES }
}
