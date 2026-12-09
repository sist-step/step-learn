//! STEP Learn を開くウィンドウ。上にバー（戻る・進む・再読み込みとタブ）、下にタブのページを並べ、開いてよいサイトかを移動のたびに確かめる

use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;

use tauri::webview::{NewWindowResponse, PageLoadEvent, WebviewBuilder};
use tauri::window::WindowBuilder;
use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, Url, Webview, WebviewUrl, Window, WindowEvent, Wry};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_opener::OpenerExt;

use crate::session::Shared;
use crate::win;

const WINDOW_PREFIX: &str = "browser-";
const TOOLBAR_PREFIX: &str = "toolbar-";
const TAB_PREFIX: &str = "tab-";
const TITLE: &str = "STEP Learn";
const TITLE_SUFFIX: &str = " | STEP Learn";
const WIDTH: f64 = 1280.0;
const HEIGHT: f64 = 800.0;
/// 新しいウィンドウを、元のウィンドウからずらす幅
const CASCADE: f64 = 28.0;
/// 全部のウィンドウを合わせて開けるタブの数。タブごとにブラウザの画面を 1 つ持つので、学校の PC のメモリを使い切らないように止める
const MAX_TABS: usize = 20;
/// バーの高さ。ui/style.css の body.toolbar は、この高さいっぱいに並べる
const TOOLBAR_HEIGHT: f64 = 44.0;
const RESTRICTED_MARK: &str = "［制限中］";

/// アプリの中に持っているページ（ui/）を開く URL の起点。Windows では、WebView2 が独自のスキームを http のホストとして扱う
#[cfg(windows)]
const LOCAL_BASE: &str = "http://tauri.localhost/";
#[cfg(not(windows))]
const LOCAL_BASE: &str = "tauri://localhost/";

/// バーのボタン（ui/toolbar.html の data-command）とメニューが送る操作
const COMMAND_BACK: &str = "back";
const COMMAND_FORWARD: &str = "forward";
const COMMAND_RELOAD: &str = "reload";
const COMMAND_HOME: &str = "home";
const COMMAND_ADDRESS: &str = "address";
const COMMAND_NEW_TAB: &str = "new-tab";
const COMMAND_SELECT: &str = "select";
const COMMAND_CLOSE: &str = "close";
const COMMAND_NEW_WINDOW: &str = "new-window";
const COMMAND_DETACH: &str = "detach";

struct Tab {
    id: u32,
    title: String,
}

/// 1 つのウィンドウ。バーと、タブのページを持つ
struct Frame {
    id: u32,
    tabs: Vec<Tab>,
    /// 表示しているタブ
    active: u32,
}

struct Frames {
    /// ウィンドウとタブに、順に振る番号
    next: u32,
    list: Vec<Frame>,
    /// 最後に前に出ていたウィンドウ。メニューの操作の相手になる
    focused: u32,
}

impl Frames {
    fn take_id(&mut self) -> u32 {
        let id = self.next;
        self.next += 1;
        id
    }

    fn frame(&mut self, frame: u32) -> Option<&mut Frame> {
        self.list.iter_mut().find(|candidate| candidate.id == frame)
    }

    fn frame_of(&mut self, tab: u32) -> Option<&mut Frame> {
        self.list
            .iter_mut()
            .find(|frame| frame.tabs.iter().any(|candidate| candidate.id == tab))
    }

    fn tab_count(&self) -> usize {
        self.list.iter().map(|frame| frame.tabs.len()).sum()
    }
}

static FRAMES: Mutex<Frames> = Mutex::new(Frames {
    next: 1,
    list: Vec::new(),
    focused: 0,
});

// 受け取った鍵を持ったまま Tauri を呼ばない。メインのスレッドが同じ鍵を待っていると、Tauri の応答も返らず、どちらも進めなくなる
fn frames() -> MutexGuard<'static, Frames> {
    FRAMES.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// ある時点のウィンドウのタブ。鍵を放してから、バーやウィンドウに反映するために写す
struct View {
    frame: u32,
    /// タブの番号と題名
    tabs: Vec<(u32, String)>,
    active: u32,
    /// これ以上タブを開けない
    full: bool,
}

fn views() -> Vec<View> {
    let frames = frames();
    let full = frames.tab_count() >= MAX_TABS;
    frames
        .list
        .iter()
        .map(|frame| View {
            frame: frame.id,
            tabs: frame.tabs.iter().map(|tab| (tab.id, tab.title.clone())).collect(),
            active: frame.active,
            full,
        })
        .collect()
}

fn view(frame: u32) -> Option<View> {
    views().into_iter().find(|view| view.frame == frame)
}

fn window_label(frame: u32) -> String {
    format!("{WINDOW_PREFIX}{frame}")
}

fn toolbar_label(frame: u32) -> String {
    format!("{TOOLBAR_PREFIX}{frame}")
}

fn tab_label(tab: u32) -> String {
    format!("{TAB_PREFIX}{tab}")
}

fn frame_window(app: &AppHandle, frame: u32) -> Option<Window> {
    app.get_window(&window_label(frame))
}

fn tab_page(app: &AppHandle, tab: u32) -> Option<Webview> {
    app.get_webview(&tab_label(tab))
}

/// STEP Learn のリンクから開いてよい、ほかのアプリ
struct ExternalApp {
    scheme: &'static str,
    name: &'static str,
    /// 「PC の制限」のアプリの制限と照らす、実行ファイルの名前
    program: &'static str,
}

const EXTERNAL_APPS: &[ExternalApp] = &[
    ExternalApp {
        scheme: "vscode",
        name: "Visual Studio Code",
        program: "Code.exe",
    },
    ExternalApp {
        scheme: "vscode-insiders",
        name: "Visual Studio Code Insiders",
        program: "Code - Insiders.exe",
    },
];

enum Verdict {
    Open,
    /// ほかのアプリを開くリンク。開いてよいかを確かめてから、OS に渡す
    Launch(&'static ExternalApp),
    /// 何も出さずに断る
    Refuse,
    /// 開けないことを知らせるページを出す
    Blocked(String),
}

fn is_local(url: &Url) -> bool {
    url.as_str().starts_with(LOCAL_BASE)
}

fn judge(shared: &Shared, url: &Url) -> Verdict {
    match url.scheme() {
        "http" | "https" => {
            let host = url.host_str().unwrap_or_default();
            if is_local(url) || Some(host) == shared.server.host_str() || shared.policy().allows_site(host) {
                Verdict::Open
            } else {
                Verdict::Blocked(host.to_string())
            }
        }
        // file は PC の中のファイルを、microsoft-edge は Edge を開く入口になる
        "file" => Verdict::Refuse,
        scheme if scheme.starts_with("microsoft-edge") => Verdict::Refuse,
        // ほかを断らないのは、about: や blob: のように、ページが中で使うものがあるため
        scheme => match EXTERNAL_APPS.iter().find(|app| app.scheme == scheme) {
            Some(app) => Verdict::Launch(app),
            None => Verdict::Open,
        },
    }
}

fn local_page(page: &str, query: &[(&str, &str)]) -> Url {
    let mut url = Url::parse(LOCAL_BASE)
        .expect("アプリの中のページの URL")
        .join(page)
        .expect("アプリの中のページの名前");
    if !query.is_empty() {
        url.query_pairs_mut().extend_pairs(query);
    }
    url
}

/// STEP Learn につながるかを確かめてから開くページ。つながらなければ、やり直すボタンを出す
fn home_page(shared: &Shared) -> Url {
    local_page("loading.html", &[("to", shared.server.as_str())])
}

fn blocked_page(shared: &Shared, host: &str) -> Url {
    local_page("blocked.html", &[("host", host), ("home", shared.server.as_str())])
}

// 別のスレッドから移動させるのは、移動を確かめている最中（on_navigation の中）に同じページを移動させると、WebView2 が止まるため
fn go(app: &AppHandle, tab: u32, url: Url) {
    let app = app.clone();
    thread::spawn(move || {
        if let Some(page) = tab_page(&app, tab) {
            let _ = page.navigate(url);
        }
    });
}

fn tell(window: &Window, message: String) {
    window
        .dialog()
        .message(message)
        .title(TITLE)
        .kind(MessageDialogKind::Info)
        .parent(window)
        .show(|_| {});
}

// WebView に任せないのは、Windows と Mac で動きが違い（Mac では何も起きない）、どのページからでもほかのアプリを開けてしまうため
// 別のスレッドで出すのは、移動を確かめている最中（on_navigation の中）に窓を出すと、WebView2 が止まるため
fn launch(app: &AppHandle, shared: &Arc<Shared>, tab: u32, external: &'static ExternalApp, url: Url) {
    let (app, shared) = (app.clone(), shared.clone());
    thread::spawn(move || {
        let Some(page) = tab_page(&app, tab) else { return };
        let window = page.window();
        let policy = shared.policy();
        let from_server = page.url().is_ok_and(|url| url.origin() == shared.server.origin());
        if !from_server || policy.locked {
            return;
        }
        let name = external.name;
        if policy.stops_app(external.program, true) {
            return tell(&window, format!("いまは {name} を開けません。先生が制限しています。"));
        }
        let for_answer = window.clone();
        window
            .dialog()
            .message(format!("{name} を開きますか？"))
            .title(TITLE)
            .kind(MessageDialogKind::Info)
            .buttons(MessageDialogButtons::OkCancelCustom("開く".to_string(), "キャンセル".to_string()))
            .parent(&window)
            .show(move |confirmed| {
                if confirmed && app.opener().open_url(url.as_str(), None::<&str>).is_err() {
                    tell(
                        &for_answer,
                        format!("{name} を開けませんでした。この PC にインストールされているか確認してください。"),
                    );
                }
            });
    });
}

fn show_title(app: &AppHandle, shared: &Shared, view: &View) {
    let Some(window) = frame_window(app, view.frame) else { return };
    let page = view
        .tabs
        .iter()
        .find(|(tab, _)| *tab == view.active)
        .map_or("", |(_, title)| title.trim());
    let page = if page.is_empty() { TITLE } else { page };
    let mark = if shared.policy().restricts_apps() { RESTRICTED_MARK } else { "" };
    let _ = window.set_title(&format!("{mark}{page}"));
}

/// バーのタブとウィンドウの題名を、いまのタブに合わせる
fn show(app: &AppHandle, shared: &Shared, frame: u32) {
    let Some(view) = view(frame) else { return };
    show_title(app, shared, &view);
    let Some(toolbar) = app.get_webview(&toolbar_label(frame)) else {
        return;
    };
    let tabs: Vec<_> = view
        .tabs
        .iter()
        .map(|(tab, title)| {
            // STEP Learn のページの題名の終わり（src/renderer.tsx が付ける）は、狭いタブでは場所を取るだけなので外す
            let title = title.trim().trim_end_matches(TITLE_SUFFIX);
            let title = if title.is_empty() { TITLE } else { title };
            serde_json::json!({ "id": tab, "title": title, "active": *tab == view.active })
        })
        .collect();
    let state = serde_json::json!({ "tabs": tabs, "full": view.full });
    // 読み込み終える前は描く関数（ui/toolbar.js）がまだない。読み込み終えたときに、もう一度呼ぶ
    let _ = toolbar.eval(format!("window.render?.({state})"));
}

/// 表示しているタブだけを見せ、ウィンドウの大きさに合わせて、バーを上に、ページをその下いっぱいに置く
fn arrange(app: &AppHandle, frame: u32) {
    let for_main = app.clone();
    // メインのスレッドで行うのは、macOS のタイトルバーの高さを、ほかのスレッドからは読めないため
    let _ = app.run_on_main_thread(move || {
        let app = for_main;
        let (Some(window), Some(toolbar), Some(view)) = (frame_window(&app, frame), app.get_webview(&toolbar_label(frame)), view(frame))
        else {
            return;
        };
        let (Ok(size), Ok(scale)) = (window.inner_size(), window.scale_factor()) else {
            return;
        };
        let size = size.to_logical::<f64>(scale);
        // 最小化している間は大きさが 0 で届く
        if size.height <= TOOLBAR_HEIGHT * 2.0 {
            return;
        }
        let top = win::title_bar_height(&window);
        let _ = toolbar.set_position(LogicalPosition::new(0.0, top));
        let _ = toolbar.set_size(LogicalSize::new(size.width, TOOLBAR_HEIGHT));
        for (tab, _) in &view.tabs {
            let Some(page) = tab_page(&app, *tab) else { continue };
            let _ = page.set_position(LogicalPosition::new(0.0, top + TOOLBAR_HEIGHT));
            let _ = page.set_size(LogicalSize::new(size.width, size.height - top - TOOLBAR_HEIGHT));
            let _ = if *tab == view.active { page.show() } else { page.hide() };
        }
    });
}

fn select(app: &AppHandle, shared: &Shared, frame: u32, tab: u32) {
    {
        let mut frames = frames();
        let Some(frame) = frames.frame(frame) else { return };
        if !frame.tabs.iter().any(|candidate| candidate.id == tab) {
            return;
        }
        frame.active = tab;
    }
    arrange(app, frame);
    show(app, shared, frame);
    if let Some(page) = tab_page(app, tab) {
        let _ = page.set_focus();
    }
}

fn page_builder(app: &AppHandle, shared: &Arc<Shared>, tab: u32, url: Url) -> WebviewBuilder<Wry> {
    let (for_navigation, for_new_window, for_title) = (shared.clone(), shared.clone(), shared.clone());
    let (app_for_navigation, app_for_new_window, app_for_title) = (app.clone(), app.clone(), app.clone());
    // ほかのサイトには知らせないのは、アプリの中で開いていることを、関係のないページに教える理由がないため
    let mark = format!(
        "if (location.origin === {}) Object.defineProperty(window, 'stepLearnDesktop', {{ value: true }})",
        serde_json::Value::from(shared.server.origin().ascii_serialization())
    );
    WebviewBuilder::new(tab_label(tab), WebviewUrl::External(url))
        .initialization_script(mark)
        .zoom_hotkeys_enabled(true)
        // Tauri がファイルのドロップを受け取ると、STEP Learn の画面のドラッグ（ファイルのアップロード・アイテムの並べ替え）が動かなくなる
        .disable_drag_drop_handler()
        .on_navigation(move |url| match judge(&for_navigation, url) {
            Verdict::Open => true,
            Verdict::Refuse => false,
            Verdict::Launch(external) => {
                launch(&app_for_navigation, &for_navigation, tab, external, url.clone());
                false
            }
            Verdict::Blocked(host) => {
                go(&app_for_navigation, tab, blocked_page(&for_navigation, &host));
                false
            }
        })
        // ブラウザの画面に新しいウィンドウを作らせないのは、移動を確かめる仕組みもバーもないウィンドウができるため。新しいタブで開く
        .on_new_window(move |url, _| {
            match judge(&for_new_window, &url) {
                Verdict::Open => open_beside(&app_for_new_window, &for_new_window, tab, url),
                Verdict::Refuse => {}
                Verdict::Launch(external) => launch(&app_for_new_window, &for_new_window, tab, external, url),
                Verdict::Blocked(host) => {
                    let page = blocked_page(&for_new_window, &host);
                    open_beside(&app_for_new_window, &for_new_window, tab, page);
                }
            }
            NewWindowResponse::Deny
        })
        .on_document_title_changed(move |_, title| {
            let frame = {
                let mut frames = frames();
                frames.frame_of(tab).map(|frame| {
                    if let Some(tab) = frame.tabs.iter_mut().find(|candidate| candidate.id == tab) {
                        tab.title = title;
                    }
                    frame.id
                })
            };
            if let Some(frame) = frame {
                show(&app_for_title, &for_title, frame);
            }
        })
}

/// タブを足して表示する。開ける数を超えていて足さなかったら false。beside を渡すと、そのタブの右隣に足す
fn new_tab(app: &AppHandle, shared: &Arc<Shared>, frame: u32, url: Url, beside: Option<u32>) -> tauri::Result<bool> {
    let Some(window) = frame_window(app, frame) else { return Ok(false) };
    // ページを作る前に覚えるのは、作っている最中に届く題名を、取りこぼさないため
    let tab = {
        let mut frames = frames();
        if frames.tab_count() >= MAX_TABS {
            return Ok(false);
        }
        let tab = frames.take_id();
        let Some(frame) = frames.frame(frame) else { return Ok(false) };
        let index = beside
            .and_then(|beside| frame.tabs.iter().position(|candidate| candidate.id == beside))
            .map_or(frame.tabs.len(), |index| index + 1);
        frame.tabs.insert(
            index,
            Tab {
                id: tab,
                title: String::new(),
            },
        );
        tab
    };
    let added = window.add_child(
        page_builder(app, shared, tab, url),
        LogicalPosition::new(0.0, TOOLBAR_HEIGHT),
        LogicalSize::new(WIDTH, HEIGHT - TOOLBAR_HEIGHT),
    );
    match added {
        Ok(page) => {
            win::allow_swipe(&page);
            select(app, shared, frame, tab);
            Ok(true)
        }
        Err(error) => {
            if let Some(frame) = frames().frame(frame) {
                frame.tabs.retain(|candidate| candidate.id != tab);
            }
            Err(error)
        }
    }
}

// 別のスレッドで開くのは、新しいウィンドウを確かめている最中（on_new_window の中）にページを作ると、WebView2 が止まるため
fn open_beside(app: &AppHandle, shared: &Arc<Shared>, tab: u32, url: Url) {
    let (app, shared) = (app.clone(), shared.clone());
    thread::spawn(move || {
        let frame = frames().frame_of(tab).map(|frame| frame.id);
        let opened = frame.is_some_and(|frame| new_tab(&app, &shared, frame, url.clone(), Some(tab)).unwrap_or(false));
        // タブを足せなかったら、リンクを押しても何も起きないことにならないように、同じタブで開く
        if !opened && let Some(page) = tab_page(&app, tab) {
            let _ = page.navigate(url);
        }
    });
}

fn close_tab(app: &AppHandle, shared: &Shared, frame: u32, tab: u32) {
    let next = {
        let mut frames = frames();
        let Some(frame) = frames.frame(frame) else { return };
        let Some(index) = frame.tabs.iter().position(|candidate| candidate.id == tab) else {
            return;
        };
        if frame.tabs.len() == 1 {
            None
        } else {
            frame.tabs.remove(index);
            if frame.active == tab {
                frame.active = frame.tabs[index.min(frame.tabs.len() - 1)].id;
            }
            Some(frame.active)
        }
    };
    match next {
        // 最後のタブは、ウィンドウごと閉じる。先にタブを消さないのは、制限中は閉じるのを取りやめられるため
        None => {
            if let Some(window) = frame_window(app, frame) {
                let _ = window.close();
            }
        }
        Some(active) => {
            if let Some(page) = tab_page(app, tab) {
                let _ = page.close();
            }
            select(app, shared, frame, active);
        }
    }
}

fn forget(app: &AppHandle, frame: u32) {
    frames().list.retain(|candidate| candidate.id != frame);
    if let Some(window) = frame_window(app, frame) {
        let _ = window.destroy();
    }
}

/// タブのないウィンドウを作る。beside を渡すと、そのウィンドウから少しずらして出す
fn new_frame(app: &AppHandle, shared: &Arc<Shared>, beside: Option<u32>) -> tauri::Result<u32> {
    let frame = {
        let mut frames = frames();
        let frame = frames.take_id();
        frames.list.push(Frame {
            id: frame,
            tabs: Vec::new(),
            active: 0,
        });
        frames.focused = frame;
        frame
    };
    let mut builder = WindowBuilder::new(app, window_label(frame))
        .title(TITLE)
        .inner_size(WIDTH, HEIGHT)
        .min_inner_size(480.0, 360.0);
    // ずらすのは、元のウィンドウにぴったり重なると、ウィンドウが増えたことに気づけないため
    if let Some(origin) = beside.and_then(|beside| frame_window(app, beside))
        && let (Ok(position), Ok(scale)) = (origin.outer_position(), origin.scale_factor())
    {
        let position = position.to_logical::<f64>(scale);
        builder = builder.position(position.x + CASCADE, position.y + CASCADE);
    }
    let (for_command, for_load) = (shared.clone(), shared.clone());
    let (app_for_command, app_for_load, app_for_event) = (app.clone(), app.clone(), app.clone());
    let toolbar = WebviewBuilder::new(toolbar_label(frame), WebviewUrl::App("toolbar.html".into()))
        .on_navigation(move |url| {
            let Some(command) = toolbar_command(url).map(str::to_string) else {
                return is_local(url) && url.path() == "/toolbar.html";
            };
            // 別のスレッドで動かすのは、移動を確かめている最中にページを動かしたり作ったりすると、WebView2 が止まるため
            let (app, shared) = (app_for_command.clone(), for_command.clone());
            thread::spawn(move || run(&app, &shared, frame, &command));
            false
        })
        .on_page_load(move |_, payload| {
            if payload.event() == PageLoadEvent::Finished {
                show(&app_for_load, &for_load, frame);
            }
        });
    let built = builder.build().and_then(|window| {
        window.add_child(toolbar, LogicalPosition::new(0.0, 0.0), LogicalSize::new(WIDTH, TOOLBAR_HEIGHT))?;
        Ok(window)
    });
    let window = match built {
        Ok(window) => window,
        Err(error) => {
            forget(app, frame);
            return Err(error);
        }
    };
    // auto_resize に任せないのは、ウィンドウに合わせてバーの高さまで伸び縮みするため
    window.on_window_event(move |event| match event {
        WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. } => arrange(&app_for_event, frame),
        WindowEvent::Focused(true) => frames().focused = frame,
        _ => {}
    });
    Ok(frame)
}

fn open_window(app: &AppHandle, shared: &Arc<Shared>, beside: Option<u32>) -> tauri::Result<()> {
    let frame = new_frame(app, shared, beside)?;
    match new_tab(app, shared, frame, home_page(shared), None) {
        Ok(true) => Ok(()),
        // タブを足せなかったウィンドウは、バーだけが残るので閉じる
        Ok(false) => {
            forget(app, frame);
            Ok(())
        }
        Err(error) => {
            forget(app, frame);
            Err(error)
        }
    }
}

/// タブを、ページを開いたまま新しいウィンドウへ移す
fn detach(app: &AppHandle, shared: &Arc<Shared>, frame: u32, tab: u32) {
    let alone = frames().frame(frame).is_none_or(|frame| frame.tabs.len() < 2);
    // 1 つだけのタブを移しても、同じウィンドウができるだけになる
    if alone {
        return;
    }
    let Some(page) = tab_page(app, tab) else { return };
    let Ok(target) = new_frame(app, shared, Some(frame)) else { return };
    let moved = frame_window(app, target).is_some_and(|window| page.reparent(&window).is_ok());
    if !moved {
        return forget(app, target);
    }
    let remaining = {
        let mut frames = frames();
        let taken = frames.frame(frame).and_then(|frame| {
            let index = frame.tabs.iter().position(|candidate| candidate.id == tab)?;
            let taken = frame.tabs.remove(index);
            if frame.active == tab {
                frame.active = frame.tabs[index.min(frame.tabs.len() - 1)].id;
            }
            Some((taken, frame.active))
        });
        taken.and_then(|(taken, remaining)| {
            frames.frame(target)?.tabs.push(taken);
            Some(remaining)
        })
    };
    if let Some(remaining) = remaining {
        select(app, shared, frame, remaining);
    }
    select(app, shared, target, tab);
}

/// 制限を読み直したあとに呼ぶ。開いたままのサイトが、開けないサイトになっていたら閉じる
pub fn refresh(app: &AppHandle, shared: &Shared) {
    for view in views() {
        show_title(app, shared, &view);
        for (tab, _) in &view.tabs {
            if let Some(page) = tab_page(app, *tab)
                && let Ok(url) = page.url()
                && let Verdict::Blocked(host) = judge(shared, &url)
            {
                let _ = page.navigate(blocked_page(shared, &host));
            }
        }
    }
}

/// アプリの中のブラウザが、STEP Learn に送っている Cookie（Cookie ヘッダーの形）
pub fn cookies(app: &AppHandle, server: &Url) -> String {
    // どのタブに聞いても同じなのは、タブが Cookie の置き場を分け合っているため
    let tab = frames().list.iter().flat_map(|frame| &frame.tabs).map(|tab| tab.id).next();
    let cookies = tab
        .and_then(|tab| tab_page(app, tab))
        .and_then(|page| page.cookies_for_url(server.clone()).ok())
        .unwrap_or_default();
    cookies
        .iter()
        .map(|cookie| format!("{}={}", cookie.name(), cookie.value()))
        .collect::<Vec<_>>()
        .join("; ")
}

/// 閉じようとしているのが、STEP Learn を開く最後のウィンドウなら true
pub fn is_last(label: &str) -> bool {
    let frames = frames();
    frames.list.len() == 1 && window_label(frames.list[0].id) == label
}

/// ウィンドウが閉じたときに呼ぶ。STEP Learn を開くウィンドウが 1 つもなくなったら true
pub fn closed(label: &str) -> bool {
    let Some(frame) = label.strip_prefix(WINDOW_PREFIX).and_then(|id| id.parse::<u32>().ok()) else {
        return false;
    };
    let mut frames = frames();
    frames.list.retain(|candidate| candidate.id != frame);
    frames.list.is_empty()
}

// Windows でメニューを出さないのは、同じ操作がバーに並んでいて、ウィンドウの上に 2 段になるため。
// macOS は、「編集」がないとコピーと貼り付けのキーが効かないので、画面の上のメニューに出す
#[cfg(target_os = "macos")]
fn menu(app: &AppHandle) -> tauri::Result<tauri::menu::Menu<Wry>> {
    use tauri::menu::{Menu, MenuItem, SubmenuBuilder};
    let item = |id: &str, text: &str, key: Option<&str>| MenuItem::with_id(app, id, text, true, key);
    let new_tab = item(COMMAND_NEW_TAB, "新しいタブ", Some("CmdOrCtrl+T"))?;
    let new_window = item(COMMAND_NEW_WINDOW, "新しいウィンドウ", Some("CmdOrCtrl+N"))?;
    let detach = item(COMMAND_DETACH, "タブを新しいウィンドウに移す", None)?;
    let close = item(COMMAND_CLOSE, "タブを閉じる", Some("CmdOrCtrl+W"))?;
    let back = item(COMMAND_BACK, "← 戻る", None)?;
    let forward = item(COMMAND_FORWARD, "進む →", None)?;
    let reload = item(COMMAND_RELOAD, "再読み込み", None)?;
    let home = item(COMMAND_HOME, "ホーム", None)?;
    let address = item(COMMAND_ADDRESS, "アドレスを入力", None)?;
    let app_menu = SubmenuBuilder::new(app, TITLE).quit().build()?;
    let file = SubmenuBuilder::new(app, "ファイル")
        .items(&[&new_tab, &new_window, &detach])
        .separator()
        .item(&close)
        .build()?;
    let edit = SubmenuBuilder::new(app, "編集")
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .build()?;
    let moves = SubmenuBuilder::new(app, "移動")
        .items(&[&back, &forward, &reload, &home, &address])
        .build()?;
    Menu::with_items(app, &[&app_menu, &file, &edit, &moves])
}

/// バーのボタンとメニューの操作。タブの番号が付かない操作は、表示しているタブが相手になる
fn run(app: &AppHandle, shared: &Arc<Shared>, frame: u32, command: &str) {
    let (name, tab) = match command.split_once('/') {
        Some((name, tab)) => (name, tab.parse::<u32>().ok()),
        None => (command, None),
    };
    let Some(tab) = tab.or_else(|| frames().frame(frame).map(|frame| frame.active)) else {
        return;
    };
    let page = tab_page(app, tab);
    let on_page = |act: &dyn Fn(&Webview) -> tauri::Result<()>| {
        if let Some(page) = &page {
            let _ = act(page);
        }
    };
    match name {
        COMMAND_BACK => on_page(&|page| page.eval("history.back()")),
        COMMAND_FORWARD => on_page(&|page| page.eval("history.forward()")),
        COMMAND_RELOAD => on_page(&|page| page.reload()),
        COMMAND_HOME => on_page(&|page| page.navigate(home_page(shared))),
        COMMAND_ADDRESS => on_page(&|page| page.navigate(local_page("address.html", &[]))),
        COMMAND_NEW_TAB => {
            let _ = new_tab(app, shared, frame, home_page(shared), None);
        }
        COMMAND_SELECT => select(app, shared, frame, tab),
        COMMAND_CLOSE => close_tab(app, shared, frame, tab),
        COMMAND_NEW_WINDOW => {
            let _ = open_window(app, shared, Some(frame));
        }
        COMMAND_DETACH => detach(app, shared, frame, tab),
        _ => {}
    }
}

/// バーのボタンが押されたことを知らせる移動（ui/toolbar.js）なら、その操作の名前
fn toolbar_command(url: &Url) -> Option<&str> {
    if !is_local(url) {
        return None;
    }
    url.path().strip_prefix("/command/")
}

pub fn open(app: &AppHandle, shared: &Arc<Shared>) -> tauri::Result<()> {
    let for_menu = shared.clone();
    app.on_menu_event(move |app, event| {
        let command = event.id().as_ref().to_string();
        let frame = frames().focused;
        // 別のスレッドで動かすのは、メニューを受け取っている最中にウィンドウやページを作ると、WebView2 が止まるため
        let (app, shared) = (app.clone(), for_menu.clone());
        thread::spawn(move || run(&app, &shared, frame, &command));
    });
    #[cfg(target_os = "macos")]
    app.set_menu(menu(app)?)?;
    open_window(app, shared, None)
}
