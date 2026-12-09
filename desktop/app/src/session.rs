//! STEP Learn から制限を読み続けて、この PC にかける

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, RwLock};
use std::thread;
use std::time::{Duration, Instant};

use step_learn_desktop_core::api::{Api, PollError};
use step_learn_desktop_core::policy::Policy;
use step_learn_desktop_core::screen;
use tauri::{AppHandle, Url};

use crate::win::{self, Enforcer};
use crate::{browser, lock};

/// STEP Learn から制限を読めないまま、画面のロック（ログアウトしたときは、すべての制限）を続ける長さ。解除の知らせが届かなくなった PC を、制限したままにしないため
const RELEASE_AFTER: Duration = Duration::from_secs(5 * 60);
const ENFORCE_INTERVAL: Duration = Duration::from_secs(2);
/// ロックの画面を前に出し直す間隔。ほかのウィンドウが前に出てきても、すぐに覆い直す
const LOCK_INTERVAL: Duration = Duration::from_millis(500);
/// 先生が見ている間、画面を送る間隔（src/features/lockdown/lockdown.ts の LOCKDOWN_SCREEN_INTERVAL）
const SCREEN_INTERVAL: Duration = Duration::from_secs(2);
/// 画面が変わっていなくても送り直すまでの長さ。サーバーは、しばらく届かない画面を古いものとして見せなくなる（lockdown-devices.ts の SCREEN_FRESH_FOR）
const SCREEN_RESEND: Duration = Duration::from_secs(8);

pub struct Shared {
    /// STEP Learn の URL の起点
    pub server: Url,
    api: Api,
    device: String,
    name: String,
    policy: RwLock<Policy>,
    /// 最後に制限を読めたか
    online: AtomicBool,
    /// アプリの中のブラウザが STEP Learn に送っている Cookie。
    /// 使うたびにブラウザから読まないのは、終了のときにメインのスレッドから読むと、Windows では止まってしまうため
    cookies: Mutex<String>,
}

// 毒されたロックで止めないのは、1 つのスレッドの失敗で、制限を外す処理まで動かなくなるため
fn lock_of<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn device_id() -> String {
    let mut bytes = [0u8; 16];
    // 乱数を読めないときに止めないのは、ID は先生の一覧で PC を見分けるためだけのもので、時刻からでも作れるため
    if getrandom::fill(&mut bytes).is_err() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos());
        bytes = (nanos ^ (u128::from(std::process::id()) << 64)).to_le_bytes();
    }
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn pc_name() -> String {
    ["COMPUTERNAME", "HOSTNAME"]
        .iter()
        .find_map(|key| std::env::var(key).ok().filter(|name| !name.is_empty()))
        .unwrap_or_else(|| "名前のない PC".to_string())
}

impl Shared {
    /// server が URL として読めなければ None
    pub fn new(server: &str) -> Option<Self> {
        let url = Url::parse(server).ok().filter(|url| url.host_str().is_some())?;
        Some(Self {
            api: Api::new(server, win::system_proxy().as_deref()),
            server: url,
            device: device_id(),
            name: pc_name(),
            policy: RwLock::new(Policy::default()),
            online: AtomicBool::new(false),
            cookies: Mutex::new(String::new()),
        })
    }

    pub fn policy(&self) -> Policy {
        self.policy.read().unwrap_or_else(|poisoned| poisoned.into_inner()).clone()
    }

    fn change_policy(&self, change: impl FnOnce(&mut Policy)) {
        change(&mut self.policy.write().unwrap_or_else(|poisoned| poisoned.into_inner()));
    }
}

fn poll_loop(app: &AppHandle, shared: &Shared) {
    let mut last_contact = Instant::now();
    let mut interval = 3;
    loop {
        let cookies = browser::cookies(app, &shared.server);
        lock_of(&shared.cookies).clone_from(&cookies);
        match shared.api.poll(&cookies, &shared.device, &shared.name) {
            Ok(poll) => {
                last_contact = Instant::now();
                interval = poll.interval.clamp(1, 60);
                shared.online.store(true, Ordering::SeqCst);
                shared.change_policy(|policy| *policy = poll.policy);
            }
            // ログアウトしてすぐに制限を外さないのは、ブロックの間にログアウトするだけで、制限から抜けられてしまうため。
            // しばらくして外すのは、ログアウトしたままの PC が、先生がブロックを解除したことを知る手段がないため
            Err(PollError::SignedOut) => {
                shared.online.store(false, Ordering::SeqCst);
                if last_contact.elapsed() > RELEASE_AFTER {
                    shared.change_policy(|policy| *policy = Policy::default());
                }
            }
            Err(PollError::Offline) => {
                shared.online.store(false, Ordering::SeqCst);
                if last_contact.elapsed() > RELEASE_AFTER {
                    shared.change_policy(|policy| policy.locked = false);
                }
            }
        }
        browser::refresh(app, shared);
        thread::sleep(Duration::from_secs(interval));
    }
}

fn enforce_loop(shared: &Shared) {
    let mut enforcer = Enforcer::default();
    loop {
        enforcer.run(&shared.policy());
        thread::sleep(ENFORCE_INTERVAL);
    }
}

fn lock_loop(app: &AppHandle, shared: &Shared) {
    loop {
        lock::sync(app, &shared.policy());
        thread::sleep(LOCK_INTERVAL);
    }
}

fn screen_loop(shared: &Shared) {
    // 最後に送った画面の値と、送った時刻
    let mut sent: Option<(u64, Instant)> = None;
    loop {
        let started = Instant::now();
        let watching = shared.online.load(Ordering::SeqCst) && shared.policy().watching;
        if !watching {
            sent = None;
        } else if let Some(shot) = win::capture() {
            let digest = screen::digest(&shot.bgra);
            // 変わっていない画面を毎回送らないのは、教室の全部の PC が送るので、回線を使いすぎるため
            let unchanged = sent.is_some_and(|(last, at)| last == digest && at.elapsed() < SCREEN_RESEND);
            if !unchanged {
                let cookies = lock_of(&shared.cookies).clone();
                let delivered = screen::encode(&shot.bgra, shot.width, shot.height)
                    .is_some_and(|jpeg| shared.api.screen(&cookies, &shared.device, &jpeg));
                sent = delivered.then(|| (digest, Instant::now()));
            }
        }
        thread::sleep(SCREEN_INTERVAL.saturating_sub(started.elapsed()));
    }
}

pub fn start(app: &AppHandle, shared: &Arc<Shared>) {
    let (handle, state) = (app.clone(), shared.clone());
    thread::spawn(move || poll_loop(&handle, &state));
    let (handle, state) = (app.clone(), shared.clone());
    thread::spawn(move || lock_loop(&handle, &state));
    let state = shared.clone();
    thread::spawn(move || enforce_loop(&state));
    let state = shared.clone();
    thread::spawn(move || screen_loop(&state));
}

/// アプリを終えるとき。先生の画面に「終了しました」と出るように知らせる
pub fn leave(shared: &Shared) {
    let cookies = lock_of(&shared.cookies).clone();
    if !cookies.is_empty() {
        shared.api.leave(&cookies, &shared.device);
    }
}
