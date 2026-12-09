use serde::Deserialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ListMode {
    Off,
    Allow,
    Block,
}

/// 「許可したものだけ」でも閉じない、Windows の画面そのものを作っているプログラム
const SHELL_APPS: [&str; 14] = [
    "explorer.exe",
    "applicationframehost.exe",
    "shellexperiencehost.exe",
    "shellhost.exe",
    "startmenuexperiencehost.exe",
    "searchhost.exe",
    "searchapp.exe",
    "searchui.exe",
    "textinputhost.exe",
    "systemsettings.exe",
    "lockapp.exe",
    "taskmgr.exe",
    "ctfmon.exe",
    "dwm.exe",
];

/// このアプリが Web ページを描くのに使っている Windows の部品（WebView2）。閉じると、このアプリの画面が出なくなる
const WEB_ENGINE: &str = "msedgewebview2.exe";

/// Web サイトを制限している間に閉じるブラウザ。このアプリの外でサイトを開かれると、制限をかけられないため
const BROWSERS: [&str; 20] = [
    "msedge.exe",
    "chrome.exe",
    "firefox.exe",
    "brave.exe",
    "opera.exe",
    "opera_gx.exe",
    "vivaldi.exe",
    "iexplore.exe",
    "chromium.exe",
    "arc.exe",
    "waterfox.exe",
    "librewolf.exe",
    "floorp.exe",
    "zen.exe",
    "thorium.exe",
    "whale.exe",
    "sidekick.exe",
    "duckduckgo.exe",
    "maxthon.exe",
    "sleipnir.exe",
];

/// コース 1 つが、いまかけているアプリと Web サイトの制限
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Rules {
    pub app_mode: ListMode,
    /// 実行ファイルの名前（小文字、.exe 付き）
    pub apps: Vec<String>,
    pub site_mode: ListMode,
    /// ドメイン。example.com は sub.example.com も含む
    pub sites: Vec<String>,
}

fn covers(domain: &str, host: &str) -> bool {
    host == domain || host.strip_suffix(domain).is_some_and(|sub| sub.ends_with('.'))
}

fn listed_site(list: &[String], host: &str) -> bool {
    list.iter().any(|domain| covers(domain, host))
}

impl Rules {
    fn allows_site(&self, host: &str) -> bool {
        match self.site_mode {
            ListMode::Off => true,
            ListMode::Allow => listed_site(&self.sites, host),
            ListMode::Block => !listed_site(&self.sites, host),
        }
    }

    fn stops_app(&self, name: &str, windowed: bool) -> bool {
        let listed = self.apps.iter().any(|app| app == name);
        match self.app_mode {
            ListMode::Off => false,
            ListMode::Block => listed,
            // ウィンドウのないプロセスを閉じないのは、裏で動く Windows の部品や常駐のプログラムまで止めてしまうため
            ListMode::Allow => windowed && !listed && !SHELL_APPS.contains(&name),
        }
    }
}

/// ログインしている人にかかる制限（src/features/lockdown/lockdown.ts の policyOf が返す形）
#[derive(Debug, Clone, PartialEq, Eq, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Policy {
    /// ブロックしているコースごとの制限。1 つにまとめないのは、「許可したものだけ」と「禁止したものを止める」は 1 つの一覧に直せないため
    pub rules: Vec<Rules>,
    /// 制限にかかわらず開けるホスト（ログインに使うサイトなど）
    pub always: Vec<String>,
    pub locked: bool,
    pub lock_message: String,
    /// 先生が、この PC の画面を見ているか。見ている間だけ画面を送る
    pub watching: bool,
}

impl Policy {
    pub fn restricts_sites(&self) -> bool {
        self.rules.iter().any(|rules| rules.site_mode != ListMode::Off)
    }

    pub fn restricts_apps(&self) -> bool {
        self.restricts_sites() || self.rules.iter().any(|rules| rules.app_mode != ListMode::Off)
    }

    /// host のサイトを開いてよいか。ブロックしているコースのすべてが許しているときだけ開ける
    pub fn allows_site(&self, host: &str) -> bool {
        let host = host.trim_end_matches('.').to_ascii_lowercase();
        listed_site(&self.always, &host) || self.rules.iter().all(|rules| rules.allows_site(&host))
    }

    /// name（小文字の実行ファイルの名前）のアプリを閉じるか。windowed は、見えているウィンドウを持っているか
    pub fn stops_app(&self, name: &str, windowed: bool) -> bool {
        if name == WEB_ENGINE {
            return false;
        }
        (self.restricts_sites() && BROWSERS.contains(&name)) || self.rules.iter().any(|rules| rules.stops_app(name, windowed))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rules(app_mode: ListMode, apps: &[&str], site_mode: ListMode, sites: &[&str]) -> Rules {
        Rules {
            app_mode,
            apps: apps.iter().map(ToString::to_string).collect(),
            site_mode,
            sites: sites.iter().map(ToString::to_string).collect(),
        }
    }

    fn sites(mode: ListMode) -> Policy {
        Policy {
            rules: vec![rules(ListMode::Off, &[], mode, &["example.com", "docs.python.org"])],
            always: vec!["learn.example.jp".into()],
            ..Policy::default()
        }
    }

    #[test]
    fn nothing_is_restricted_without_rules() {
        let policy = Policy::default();
        assert!(policy.allows_site("game.example"));
        assert!(!policy.stops_app("chrome.exe", true));
        assert!(!policy.restricts_sites() && !policy.restricts_apps());
    }

    #[test]
    fn allow_mode_opens_only_listed_sites_and_their_subdomains() {
        let policy = sites(ListMode::Allow);
        assert!(policy.allows_site("example.com"));
        assert!(policy.allows_site("www.example.com"));
        assert!(policy.allows_site("DOCS.python.org."));
        assert!(!policy.allows_site("python.org"));
        assert!(!policy.allows_site("notexample.com"));
        assert!(!policy.allows_site("example.com.evil.test"));
    }

    #[test]
    fn block_mode_stops_only_listed_sites() {
        let policy = sites(ListMode::Block);
        assert!(!policy.allows_site("example.com"));
        assert!(!policy.allows_site("a.b.example.com"));
        assert!(policy.allows_site("python.org"));
    }

    #[test]
    fn always_hosts_stay_open() {
        assert!(sites(ListMode::Allow).allows_site("learn.example.jp"));
        let mut block = sites(ListMode::Block);
        block.rules[0].sites.push("learn.example.jp".into());
        assert!(block.allows_site("learn.example.jp"));
    }

    #[test]
    fn every_blocking_course_must_allow_a_site() {
        let policy = Policy {
            rules: vec![
                rules(ListMode::Off, &[], ListMode::Allow, &["example.com", "python.org"]),
                rules(ListMode::Off, &[], ListMode::Block, &["python.org"]),
            ],
            ..Policy::default()
        };
        assert!(policy.allows_site("example.com"));
        assert!(!policy.allows_site("python.org"));
        assert!(!policy.allows_site("other.test"));
    }

    #[test]
    fn site_restriction_closes_other_browsers_but_not_the_web_engine() {
        let policy = sites(ListMode::Block);
        assert!(policy.stops_app("msedge.exe", true));
        assert!(policy.stops_app("chrome.exe", false));
        assert!(!policy.stops_app("msedgewebview2.exe", true));
        assert!(!policy.stops_app("code.exe", true));
        assert!(policy.restricts_apps());
    }

    #[test]
    fn browsers_stay_open_while_sites_are_not_restricted() {
        let policy = Policy {
            rules: vec![rules(ListMode::Block, &["game.exe"], ListMode::Off, &[])],
            ..Policy::default()
        };
        assert!(!policy.stops_app("chrome.exe", true));
        assert!(policy.stops_app("game.exe", false));
    }

    #[test]
    fn allow_mode_closes_unlisted_windows_only() {
        let policy = Policy {
            rules: vec![rules(ListMode::Allow, &["code.exe"], ListMode::Off, &[])],
            ..Policy::default()
        };
        assert!(!policy.stops_app("code.exe", true));
        assert!(policy.stops_app("game.exe", true));
        assert!(!policy.stops_app("game.exe", false));
        assert!(!policy.stops_app("explorer.exe", true));
        assert!(!policy.stops_app("msedgewebview2.exe", true));
    }

    #[test]
    fn reads_policy_from_step_learn() {
        let json = r#"{"rules":[{"appMode":"block","apps":["game.exe"],"siteMode":"allow","sites":["example.com"]}],"always":["login.example"],"locked":true,"lockMessage":"前を向きましょう","watching":false}"#;
        let policy: Policy = serde_json::from_str(json).unwrap();
        assert_eq!(policy.rules[0].app_mode, ListMode::Block);
        assert_eq!(policy.rules[0].sites, ["example.com"]);
        assert_eq!(policy.always, ["login.example"]);
        assert!(policy.locked);
        assert_eq!(policy.lock_message, "前を向きましょう");
    }
}
