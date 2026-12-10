//! Windows のほかの OS で、win/ の代わりに使う。PC にかける制限（アプリを閉じる・キーを止める・画面を撮る）は何もしない

use step_learn_desktop_core::policy::Policy;
use step_learn_desktop_core::screen::Shot;

pub fn fail(message: &str) {
    eprintln!("{message}");
}

pub fn claim_single_instance() -> bool {
    true
}

pub fn confirm_quit() -> bool {
    true
}

pub fn system_proxy() -> Option<String> {
    None
}

pub fn block_keys(_blocked: bool) {}

/// 2 本指の左右のスワイプで、前後のページへ移れるようにする
#[cfg(target_os = "macos")]
pub fn allow_swipe(webview: &tauri::Webview) {
    let _ = webview.with_webview(|platform| {
        let view = platform.inner().cast::<objc2::runtime::AnyObject>();
        // Tauri に設定がないので、WKWebView の allowsBackForwardNavigationGestures を直接変える
        let _: () = unsafe { objc2::msg_send![view, setAllowsBackForwardNavigationGestures: true] };
    });
}

#[cfg(not(target_os = "macos"))]
pub fn allow_swipe(_webview: &tauri::Webview) {}

/// ウィンドウの中の画面の位置と大きさに含まれてしまう、タイトルバーの高さ。
/// macOS では、ウィンドウの中の大きさがタイトルバーを含んで届き、中の画面の位置もタイトルバーの上の端から数える（Tauri 2.13）
#[cfg(target_os = "macos")]
pub fn title_bar_height(window: &tauri::Window) -> f64 {
    let Ok(ns_window) = window.ns_window() else { return 0.0 };
    // メインのスレッドから呼ぶ（browser.rs の arrange）。ほかのスレッドからは、ウィンドウの大きさを読めない
    let ns_window = unsafe { &*ns_window.cast::<objc2_app_kit::NSWindow>() };
    (ns_window.frame().size.height - ns_window.contentLayoutRect().size.height).max(0.0)
}

#[cfg(not(target_os = "macos"))]
pub fn title_bar_height(_window: &tauri::Window) -> f64 {
    0.0
}

pub fn capture() -> Option<Shot> {
    None
}

// 中かっこを付けるのは、Windows の Enforcer と同じく Default で作るコードが、フィールドのない型として lint に引っかかるため
#[derive(Default)]
pub struct Enforcer {}

impl Enforcer {
    pub fn run(&mut self, _policy: &Policy) {}
}
