// コンソールのウィンドウを出さない
#![cfg_attr(windows, windows_subsystem = "windows")]

mod browser;
mod lock;
mod session;
// Windows のほかでも起動できるようにするのは、ブラウザと STEP Learn との通信を、開発に使う PC（Mac）で確かめるため
#[cfg(not(windows))]
#[path = "other.rs"]
mod win;
#[cfg(windows)]
mod win;

use std::sync::Arc;

use step_learn_desktop_core::config;
use tauri::{RunEvent, WindowEvent};

use session::Shared;

fn main() {
    let config = match config::load() {
        Ok(config) => config,
        Err(message) => return win::fail(&message),
    };
    let Some(shared) = Shared::new(&config.server) else {
        return win::fail("接続先の STEP Learn がわかりません。STEP Learn のログイン画面からアプリをダウンロードし直してください。");
    };
    if !win::claim_single_instance() {
        return win::fail("STEP Learn はすでに起動しています。");
    }
    let shared = Arc::new(shared);
    let for_setup = shared.clone();
    let built = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(move |app| {
            browser::open(app.handle(), &for_setup)?;
            session::start(app.handle(), &for_setup);
            Ok(())
        })
        .build(tauri::generate_context!());
    let Ok(app) = built else {
        return win::fail(
            "STEP Learn のウィンドウを開けませんでした。この PC に Microsoft Edge WebView2 が入っていない可能性があります。先生に知らせてください。",
        );
    };
    app.run(move |app, event| match event {
        RunEvent::WindowEvent {
            label,
            event: WindowEvent::CloseRequested { api, .. },
            ..
        } => {
            let policy = shared.policy();
            // ロックの間は確かめずに断るのは、確かめる窓がロックの画面の後ろに出て、答えられないため
            // 終了を確かめるのは最後のウィンドウだけ。ほかのウィンドウを閉じても、アプリは終わらない
            let quits = browser::is_last(&label);
            let keep = label == lock::LABEL || policy.locked || (quits && policy.restricts_apps() && !win::confirm_quit());
            if keep {
                api.prevent_close();
            }
        }
        RunEvent::WindowEvent {
            label,
            event: WindowEvent::Destroyed,
            ..
        } if browser::closed(&label) => app.exit(0),
        RunEvent::Exit => session::leave(&shared),
        _ => {}
    });
}
