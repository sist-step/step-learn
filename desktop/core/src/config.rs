use std::fs::File;
use std::io::{Read, Seek, SeekFrom};

/// STEP Learn がダウンロードのときに実行ファイルの末尾へ足す印（src/features/lockdown/handlers.tsx の SERVER_MARK と同じ文字列）
const SERVER_MARK: &str = "STEP-LEARN-SERVER=";
const TAIL_LENGTH: u64 = 512;

pub struct Config {
    /// STEP Learn の URL の起点（末尾の / なし）
    pub server: String,
}

fn server_url(text: &str) -> Option<String> {
    let url = text.trim().trim_end_matches('/');
    let rest = url.strip_prefix("https://").or_else(|| url.strip_prefix("http://"))?;
    (!rest.is_empty() && !rest.contains(char::is_whitespace)).then(|| url.to_string())
}

fn server_in_tail(tail: &[u8]) -> Option<String> {
    let text = String::from_utf8_lossy(tail);
    let start = text.rfind(SERVER_MARK)? + SERVER_MARK.len();
    server_url(text[start..].lines().next()?)
}

fn server_in_exe() -> Option<String> {
    let mut file = File::open(std::env::current_exe().ok()?).ok()?;
    let length = file.metadata().ok()?.len();
    file.seek(SeekFrom::Start(length.saturating_sub(TAIL_LENGTH))).ok()?;
    let mut tail = Vec::new();
    file.read_to_end(&mut tail).ok()?;
    server_in_tail(&tail)
}

fn parse_args(args: &[String]) -> Result<Option<String>, String> {
    let mut server = None;
    let mut rest = args.iter();
    while let Some(arg) = rest.next() {
        let value = rest.next().ok_or_else(|| format!("{arg} のあとに値を書いてください。"))?;
        match arg.as_str() {
            "--server" => server = Some(server_url(value).ok_or("--server には STEP Learn の URL を書いてください。")?),
            _ => return Err(format!("{arg} は使えません。使えるのは --server です。")),
        }
    }
    Ok(server)
}

pub fn load() -> Result<Config, String> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let server = parse_args(&args)?
        .or_else(server_in_exe)
        .ok_or("接続先の STEP Learn がわかりません。STEP Learn のログイン画面からアプリをダウンロードし直してください。")?;
    Ok(Config { server })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_server_after_binary() {
        let mut exe = vec![0x4d, 0x5a, 0xff, 0x00, 0x90];
        exe.extend_from_slice(b"\nSTEP-LEARN-SERVER=https://learn.example.jp\n");
        assert_eq!(server_in_tail(&exe).as_deref(), Some("https://learn.example.jp"));
    }

    #[test]
    fn uses_last_mark() {
        let tail = b"STEP-LEARN-SERVER=https://old.example\nSTEP-LEARN-SERVER=http://localhost:5173/\n";
        assert_eq!(server_in_tail(tail).as_deref(), Some("http://localhost:5173"));
    }

    #[test]
    fn ignores_exe_without_mark() {
        assert_eq!(server_in_tail(b"MZ\x00\x01plain"), None);
        assert_eq!(server_in_tail(b"STEP-LEARN-SERVER=ftp://x\n"), None);
    }

    #[test]
    fn parses_arguments() {
        let args = ["--server", "https://learn.example.jp/"].map(String::from);
        assert_eq!(parse_args(&args), Ok(Some("https://learn.example.jp".to_string())));
        assert_eq!(parse_args(&[]), Ok(None));
        assert!(parse_args(&["--server".to_string()]).is_err());
        assert!(parse_args(&["--other".to_string(), "1".to_string()]).is_err());
    }
}
