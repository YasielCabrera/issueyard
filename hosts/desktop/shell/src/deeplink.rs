//! `issueyard://pair?…` links (Issueyard's patch, spec 10 "Pairing"): the
//! bridge's `pair` opens one so the member approves the pairing in the app.
//! The bundle registers the scheme (`plugins.deep-link.desktop.schemes` in
//! `tauri.<os>.conf.json`). macOS hands the app the URL as an event, Windows
//! and Linux as an argument: of this process on a cold start, or of a second
//! one, which single-instance forwards. The shell queues each link until the
//! page takes it through `window.phDesktop.onDeepLink`.

use std::ffi::OsStr;
use std::sync::Mutex;

use tauri::{AppHandle, Manager, State, Url};

use crate::diag;

/// Asks the page to take the queued links; a page without a handler leaves them.
const PULL_JS: &str = "window.phDesktop?.deepLinkArrived?.()";

/// Links kept for a page that hasn't taken them yet.
const KEPT: usize = 10;

/// The link, as the page gets it, when it is one this app answers.
pub fn accepted(raw: &str) -> Option<String> {
    if raw.len() > 2048 {
        return None;
    }
    let url = Url::parse(raw).ok()?;
    let pair = url.scheme() == "issueyard"
        && url.host_str() == Some("pair")
        && matches!(url.path(), "" | "/")
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none();
    pair.then(|| url.to_string())
}

pub fn from_args<I, S>(args: I) -> Vec<String>
where
    I: IntoIterator<Item = S>,
    S: AsRef<OsStr>,
{
    args.into_iter()
        .skip(1)
        .filter_map(|arg| accepted(&arg.as_ref().to_string_lossy()))
        .collect()
}

#[derive(Default)]
pub struct DeepLinks(Mutex<Vec<String>>);

impl DeepLinks {
    fn push(&self, links: Vec<String>) {
        let mut queued = self.0.lock().expect("deep links lock");
        queued.extend(links);
        let over = queued.len().saturating_sub(KEPT);
        queued.drain(..over);
    }
}

/// Queues the links the app was started with; the page takes them later.
pub fn launched(app: &AppHandle, links: Vec<String>) {
    for link in &links {
        diag::log(format!("deep link      : {link}"));
    }
    app.state::<DeepLinks>().push(links);
}

/// Queues links that arrived while the app runs, brings the window forward
/// and tells the page.
pub fn arrived(app: &AppHandle, links: Vec<String>) {
    if links.is_empty() {
        return;
    }
    launched(app, links);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        let _ = window.eval(PULL_JS);
    }
}

#[tauri::command]
pub fn take_deep_links(links: State<'_, DeepLinks>) -> Vec<String> {
    std::mem::take(&mut *links.0.lock().expect("deep links lock"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_pairing_links() {
        let link = "issueyard://pair?server=http%3A%2F%2F127.0.0.1%3A7879&code=ABCDEFGH23&label=Claude%20Code";
        assert_eq!(accepted(link).as_deref(), Some(link));
        assert!(accepted("issueyard://pair/?code=ABCDEFGH23").is_some());
        assert!(accepted("ISSUEYARD://pair?code=ABCDEFGH23").is_some());
    }

    #[test]
    fn refuses_anything_else() {
        for raw in [
            "issueyard://settings?x=1",
            "issueyard://pair/other?code=A",
            "issueyard://user@pair?code=A",
            "issueyard://pair:80?code=A",
            "https://pair?code=A",
            "file:///tmp/a.phd",
            "/tmp/a.phd",
            "--flag",
            "issueyard:pair?code=A",
        ] {
            assert_eq!(accepted(raw), None, "{raw}");
        }
        assert_eq!(
            accepted(&format!("issueyard://pair?label={}", "a".repeat(2048))),
            None
        );
    }

    #[test]
    fn takes_links_from_an_argv_and_skips_the_executable() {
        let link = "issueyard://pair?code=ABCDEFGH23";
        assert_eq!(
            from_args([link, "--flag", link, "/tmp/a.phd"]),
            vec![link.to_string()]
        );
    }

    #[test]
    fn keeps_the_newest_links() {
        let links = DeepLinks::default();
        links.push(
            (0..15)
                .map(|i| format!("issueyard://pair?code={i}"))
                .collect(),
        );
        let kept = std::mem::take(&mut *links.0.lock().unwrap());
        assert_eq!(kept.len(), KEPT);
        assert_eq!(kept[0], "issueyard://pair?code=5");
    }
}
