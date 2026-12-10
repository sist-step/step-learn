use std::time::Duration;

use serde::{Deserialize, Serialize};
use ureq::tls::{RootCerts, TlsConfig, TlsProvider};
use ureq::{Agent, Proxy};

use crate::policy::Policy;

#[derive(Debug, Clone, Deserialize)]
pub struct Poll {
    /// 次に読みに行くまでの秒数
    pub interval: u64,
    pub policy: Policy,
}

#[derive(Serialize)]
struct Report<'a> {
    device: &'a str,
    name: &'a str,
    version: &'a str,
}

#[derive(Serialize)]
struct Leave<'a> {
    device: &'a str,
}

#[derive(Debug, PartialEq, Eq)]
pub enum PollError {
    /// このアプリで、まだだれも STEP Learn にログインしていない（ログアウトした）
    SignedOut,
    Offline,
}

fn split_host_port(authority: &str, default_port: u16) -> Option<(String, u16)> {
    let authority = authority.rsplit('@').next()?;
    let (host, port) = if let Some(rest) = authority.strip_prefix('[') {
        let (host, after) = rest.split_once(']')?;
        (host, after.strip_prefix(':'))
    } else {
        match authority.rsplit_once(':') {
            Some((host, port)) => (host, Some(port)),
            None => (authority, None),
        }
    };
    let port = match port {
        Some(port) => port.parse().ok()?,
        None => default_port,
    };
    (!host.is_empty()).then(|| (host.to_ascii_lowercase(), port))
}

/// Windows のプロキシの設定（「host:port」か「http=host:port;https=host:port」）から、STEP Learn への通信を通すプロキシを選ぶ
pub fn proxy_address(setting: &str) -> Option<String> {
    let entries: Vec<&str> = setting.split(';').map(str::trim).filter(|entry| !entry.is_empty()).collect();
    let of_scheme = |scheme: &str| entries.iter().find_map(|entry| entry.strip_prefix(scheme)?.strip_prefix('='));
    let address = of_scheme("https")
        .or_else(|| of_scheme("http"))
        .or_else(|| entries.iter().copied().find(|entry| !entry.contains('=')))?;
    let address = address.split_once("://").map_or(address, |(_, rest)| rest).trim_end_matches('/');
    let (host, port) = split_host_port(address, 80)?;
    Some(if host.contains(':') {
        format!("[{host}]:{port}")
    } else {
        format!("{host}:{port}")
    })
}

pub struct Api {
    agent: Agent,
    server: String,
}

impl Api {
    /// proxy は、この PC に設定されているプロキシ（host:port）。
    /// アプリの中のブラウザと同じ通信に載せないのは、ほかのサイトを開いている間も、STEP Learn から制限を読み続けるため
    pub fn new(server: &str, proxy: Option<&str>) -> Self {
        let proxy = proxy.and_then(|address| Proxy::new(&format!("http://{address}")).ok());
        let agent = Agent::config_builder()
            .timeout_global(Some(Duration::from_secs(10)))
            .http_status_as_error(false)
            .proxy(proxy)
            .tls_config(
                TlsConfig::builder()
                    .provider(TlsProvider::NativeTls)
                    .root_certs(RootCerts::PlatformVerifier)
                    .build(),
            )
            .build()
            .new_agent();
        Self {
            agent,
            server: server.to_string(),
        }
    }

    /// cookies は、アプリの中のブラウザが STEP Learn に送っている Cookie（ログインのセッション）
    pub fn poll(&self, cookies: &str, device: &str, name: &str) -> Result<Poll, PollError> {
        if cookies.is_empty() {
            return Err(PollError::SignedOut);
        }
        let report = Report {
            device,
            name,
            version: env!("CARGO_PKG_VERSION"),
        };
        let mut response = self
            .agent
            .post(format!("{}/api/lockdown/poll", self.server))
            .header("Cookie", cookies)
            .send_json(&report)
            .map_err(|_| PollError::Offline)?;
        match response.status().as_u16() {
            200 => response.body_mut().read_json::<Poll>().map_err(|_| PollError::Offline),
            401 => Err(PollError::SignedOut),
            _ => Err(PollError::Offline),
        }
    }

    /// 撮った画面（JPEG）を送る。先生が見るのをやめたあとや、つながらないときは false
    pub fn screen(&self, cookies: &str, device: &str, jpeg: &[u8]) -> bool {
        self.agent
            .post(format!("{}/api/lockdown/screen?device={device}", self.server))
            .header("Cookie", cookies)
            .header("Content-Type", "image/jpeg")
            .send(jpeg)
            .is_ok_and(|response| response.status().is_success())
    }

    pub fn leave(&self, cookies: &str, device: &str) {
        // ほかの要求より短く待つのは、つながらないときに、閉じようとしたウィンドウが長く残るため
        let _ = self
            .agent
            .post(format!("{}/api/lockdown/leave", self.server))
            .header("Cookie", cookies)
            .config()
            .timeout_global(Some(Duration::from_secs(3)))
            .build()
            .send_json(&Leave { device });
    }
}

#[cfg(test)]
mod tests {
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::thread;

    use super::*;
    use crate::policy::ListMode;

    const DEVICE: &str = "0123456789abcdef0123456789abcdef";

    /// 1 回だけ要求を受けて、決まった応答を返すサーバー。届いた要求の全文を返す
    fn server(status: &'static str, body: &'static str) -> (String, thread::JoinHandle<String>) {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let url = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
        let handle = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut request = Vec::new();
            let mut chunk = [0u8; 4096];
            loop {
                let read = stream.read(&mut chunk).unwrap();
                request.extend_from_slice(&chunk[..read]);
                let text = String::from_utf8_lossy(&request);
                let Some(head_end) = text.find("\r\n\r\n") else { continue };
                let length = text
                    .lines()
                    .find_map(|line| {
                        line.to_ascii_lowercase()
                            .strip_prefix("content-length:")
                            .map(|v| v.trim().parse::<usize>().unwrap())
                    })
                    .unwrap_or(0);
                if request.len() >= head_end + 4 + length {
                    break;
                }
            }
            let response = format!(
                "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            stream.write_all(response.as_bytes()).unwrap();
            // 文字として読めない本文（画像）でも止めない
            String::from_utf8_lossy(&request).into_owned()
        });
        (url, handle)
    }

    #[test]
    fn poll_reports_this_pc_as_the_signed_in_user_and_reads_policy() {
        let body = r#"{"interval":3,"policy":{"rules":[{"appMode":"block","apps":["game.exe"],"siteMode":"off","sites":[]}],"always":[],"locked":false,"lockMessage":"","watching":true}}"#;
        let (url, handle) = server("200 OK", body);
        let poll = Api::new(&url, None).poll("sid=abc.def", DEVICE, "PC-01").unwrap();
        assert_eq!(poll.interval, 3);
        assert_eq!(poll.policy.rules[0].app_mode, ListMode::Block);
        assert_eq!(poll.policy.rules[0].apps, ["game.exe"]);
        assert!(poll.policy.watching);
        let request = handle.join().unwrap();
        assert!(request.starts_with("POST /api/lockdown/poll "), "{request}");
        assert!(request.to_ascii_lowercase().contains("cookie: sid=abc.def\r\n"), "{request}");
        let sent: serde_json::Value = serde_json::from_str(request.split("\r\n\r\n").nth(1).unwrap()).unwrap();
        assert_eq!(sent["device"], DEVICE);
        assert_eq!(sent["name"], "PC-01");
        assert_eq!(sent["version"], env!("CARGO_PKG_VERSION"));
    }

    #[test]
    fn poll_does_not_ask_before_anyone_signs_in() {
        assert_eq!(
            Api::new("http://127.0.0.1:9", None).poll("", DEVICE, "PC").unwrap_err(),
            PollError::SignedOut
        );
    }

    #[test]
    fn poll_tells_signed_out_from_network_trouble() {
        let (url, handle) = server("401 Unauthorized", r#"{"error":"x"}"#);
        assert_eq!(
            Api::new(&url, None).poll("sid=old", DEVICE, "PC").unwrap_err(),
            PollError::SignedOut
        );
        handle.join().unwrap();
        let (url, handle) = server("429 Too Many Requests", r#"{"error":"x"}"#);
        assert_eq!(Api::new(&url, None).poll("sid=a", DEVICE, "PC").unwrap_err(), PollError::Offline);
        handle.join().unwrap();
        assert_eq!(
            Api::new("http://127.0.0.1:9", None).poll("sid=a", DEVICE, "PC").unwrap_err(),
            PollError::Offline
        );
    }

    #[test]
    fn screen_sends_jpeg_for_this_pc() {
        let jpeg = [0xff, 0xd8, 0xff, 0xe0, 1, 2, 3];
        let (url, handle) = server("204 No Content", "");
        assert!(Api::new(&url, None).screen("sid=a", DEVICE, &jpeg));
        let request = handle.join().unwrap().to_ascii_lowercase();
        assert!(
            request.starts_with(&format!("post /api/lockdown/screen?device={DEVICE} ")),
            "{request}"
        );
        assert!(request.contains("content-type: image/jpeg"), "{request}");
        assert!(request.contains("content-length: 7"), "{request}");
        assert!(request.contains("cookie: sid=a\r\n"), "{request}");
    }

    #[test]
    fn screen_reports_when_teacher_stopped_watching() {
        let (url, handle) = server("404 Not Found", r#"{"error":"x"}"#);
        assert!(!Api::new(&url, None).screen("sid=a", DEVICE, &[0xff, 0xd8, 0xff]));
        handle.join().unwrap();
        assert!(!Api::new("http://127.0.0.1:9", None).screen("sid=a", DEVICE, &[0xff, 0xd8, 0xff]));
    }

    #[test]
    fn picks_proxy_from_windows_proxy_setting() {
        assert_eq!(
            proxy_address("proxy.school.example:8080").as_deref(),
            Some("proxy.school.example:8080")
        );
        assert_eq!(
            proxy_address("http=a.example:80;https=b.example:3128;ftp=c.example:21").as_deref(),
            Some("b.example:3128")
        );
        assert_eq!(proxy_address("http=a.example:8080").as_deref(), Some("a.example:8080"));
        assert_eq!(proxy_address("http://proxy.example:8080/").as_deref(), Some("proxy.example:8080"));
        assert_eq!(proxy_address("proxy.example").as_deref(), Some("proxy.example:80"));
        assert_eq!(proxy_address("[::1]:3128").as_deref(), Some("[::1]:3128"));
        assert_eq!(proxy_address(""), None);
        assert_eq!(proxy_address("socks=s.example:1080"), None);
    }
}
