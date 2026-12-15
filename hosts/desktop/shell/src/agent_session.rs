//! Reopens an agent's session in the tool it runs in (Issueyard's patch). The
//! page shows a session's host, and offers the button only when it matches
//! `this_host`. `open_agent_session` checks everything again, because the page
//! is not trusted: the link, the tool, the session id, the folder and the host.
//! It opens an `https` link from any computer, and an app link (`vetra://` or
//! `t3code://`, bound to its tool) only on the session's computer. Otherwise it
//! runs a resume command it builds from a fixed table, in a new terminal window
//! in the session's folder on the session's computer. It never runs a command
//! it was given.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, SystemTime};

use tauri::{AppHandle, Manager};
use tauri_plugin_shell::ShellExt;

use crate::{diag, plain_path};

/// The app-link schemes, each with the one tool whose links it opens.
const APP_SCHEMES: [(&str, &str); 4] = [
    ("vetra", "vetra-code"),
    ("vetra-dev", "vetra-code"),
    ("t3code", "t3-code"),
    ("t3code-dev", "t3-code"),
];
const URL_MAX: usize = 2048;
const CWD_MAX: usize = 1024;
const SESSION_ID_MAX: usize = 128;
/// A macOS script deletes itself when Terminal runs it; one older than this
/// never ran.
const SCRIPT_TTL: Duration = Duration::from_secs(10 * 60);

/// The OS host name, as Node's `os.hostname()` answers it on this computer.
#[tauri::command]
pub fn this_host() -> String {
    sysinfo::System::host_name().unwrap_or_default()
}

/// Whether `host` names this computer: the first DNS labels agree, ignoring
/// case, so `Name.local` and `name.lan` match. No name matches nothing.
fn same_host(host: Option<&str>, here: &str) -> bool {
    let label = |name: &str| {
        name.trim()
            .split('.')
            .next()
            .unwrap_or_default()
            .trim()
            .to_lowercase()
    };
    let Some(host) = host.map(label).filter(|host| !host.is_empty()) else {
        return false;
    };
    host == label(here)
}

#[derive(Debug, PartialEq)]
struct Resume {
    program: &'static str,
    args: Vec<String>,
    cwd: PathBuf,
}

#[derive(Debug, PartialEq)]
enum Target {
    Url(String),
    Resume(Resume),
}

/// What the page asks to open.
#[derive(Default)]
struct Session<'a> {
    tool: Option<&'a str>,
    session_id: Option<&'a str>,
    cwd: Option<&'a str>,
    url: Option<&'a str>,
    host: Option<&'a str>,
}

#[derive(Debug, PartialEq)]
enum Link {
    /// An `https` link, which opens from any computer.
    Web,
    /// A tool's app link, which opens only on the session's computer.
    App,
}

/// `https://` and a host.
fn web_link_ok(url: &str) -> bool {
    let Some(rest) = url.strip_prefix("https://") else {
        return false;
    };
    let authority = rest.split(['/', '\\', '?', '#']).next().unwrap_or_default();
    let host = authority.rsplit('@').next().unwrap_or_default();
    !host.is_empty() && !host.starts_with(':')
}

/// `<scheme>://threads/<a>/<b>`, with an optional trailing `/`.
fn app_link_ok(url: &str, tool: Option<&str>) -> bool {
    let word = |part: &str| {
        !part.is_empty()
            && part
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'~' | b'-'))
    };
    APP_SCHEMES.iter().any(|(scheme, scheme_tool)| {
        let Some(path) = url
            .strip_prefix(scheme)
            .and_then(|rest| rest.strip_prefix("://threads/"))
        else {
            return false;
        };
        let path = path.strip_suffix('/').unwrap_or(path);
        let mut parts = path.split('/');
        tool == Some(*scheme_tool)
            && parts.next().is_some_and(word)
            && parts.next().is_some_and(word)
            && parts.next().is_none()
    })
}

fn check_url(url: &str, tool: Option<&str>) -> Result<Link, String> {
    if url.len() > URL_MAX {
        return Err("That link is too long to open.".to_string());
    }
    if url.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("Issueyard can't open that link.".to_string());
    }
    if web_link_ok(url) {
        Ok(Link::Web)
    } else if app_link_ok(url, tool) {
        Ok(Link::App)
    } else {
        Err("Issueyard can't open that link.".to_string())
    }
}

fn session_id_ok(id: &str) -> bool {
    let bytes = id.as_bytes();
    (1..=SESSION_ID_MAX).contains(&bytes.len())
        && bytes[0].is_ascii_alphanumeric()
        && bytes
            .iter()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

/// The resume command of a tool that has one. Nothing from the page but the
/// checked session id reaches it.
fn resume_command(tool: &str, session_id: &str) -> Result<(&'static str, Vec<String>), String> {
    let (program, verb): (&'static str, &str) = match tool {
        "claude-code" => ("claude", "--resume"),
        "codex" => ("codex", "resume"),
        _ => {
            return Err(format!(
                "Issueyard can't reopen a {tool} session in a terminal."
            ))
        }
    };
    if !session_id_ok(session_id) {
        return Err("That isn't a session id.".to_string());
    }
    Ok((program, vec![verb.to_string(), session_id.to_string()]))
}

/// A network share (`//host/share`, `\\host\share`, `\\?\…`, `/net/host/…`):
/// even asking whether one is a folder reaches another computer.
fn network_path(path: &str) -> bool {
    path.starts_with("//") || path.starts_with("\\\\") || path.starts_with("/net/")
}

/// The session's folder on this computer: absolute, or under the home folder
/// as `~/…`, not on a network share, and there.
fn session_dir(cwd: &str, home: Option<&Path>) -> Result<PathBuf, String> {
    if cwd.len() > CWD_MAX {
        return Err("This session's folder path is too long.".to_string());
    }
    if cwd.chars().any(char::is_control) || network_path(cwd) {
        return Err("This session's folder path isn't valid.".to_string());
    }
    let dir = match cwd.strip_prefix("~/") {
        // `join` would take an absolute `rest` whole: `~//host/share`.
        Some(rest) if rest.starts_with(['/', '\\']) => {
            return Err("This session's folder path isn't valid.".to_string())
        }
        Some(rest) => home
            .ok_or("Issueyard can't find your home folder.")?
            .join(rest),
        None => PathBuf::from(cwd),
    };
    if !dir.is_absolute() {
        return Err(format!("This session's folder isn't a full path: {cwd}"));
    }
    if !dir.is_dir() {
        return Err(format!(
            "This session's folder doesn't exist on this computer: {cwd}"
        ));
    }
    Ok(dir)
}

/// What to open for `session` on the computer named `here`. Only an `https`
/// link skips the host check, which comes before the folder is looked at.
fn target(session: &Session, here: &str, home: Option<&Path>) -> Result<Target, String> {
    let elsewhere = || Err("This session runs on another computer.".to_string());
    if let Some(url) = session.url {
        if check_url(url, session.tool)? == Link::App && !same_host(session.host, here) {
            return elsewhere();
        }
        return Ok(Target::Url(url.to_string()));
    }
    let tool = session.tool.ok_or("This session names no tool.")?;
    let (program, args) = resume_command(tool, session.session_id.unwrap_or_default())?;
    let cwd = session.cwd.ok_or("This session has no folder.")?;
    if !same_host(session.host, here) {
        return elsewhere();
    }
    let cwd = session_dir(cwd, home)?;
    Ok(Target::Resume(Resume { program, args, cwd }))
}

/// One word for a POSIX shell: single quotes, each `'` closed, escaped and
/// reopened.
fn sh_quote(word: &str) -> String {
    format!("'{}'", word.replace('\'', r"'\''"))
}

/// What the terminal runs: the tool in the session's folder, or, when the
/// tool isn't on PATH, a login shell there.
fn script_body(resume: &Resume) -> String {
    let command = std::iter::once(resume.program.to_string())
        .chain(resume.args.iter().cloned())
        .map(|word| sh_quote(&word))
        .collect::<Vec<_>>()
        .join(" ");
    let missing = sh_quote(&format!(
        "{} isn't on this computer's PATH. Here is a shell in the session's folder.",
        resume.program
    ));
    format!(
        "cd {cwd} || exit 1\n\
         if command -v {program} >/dev/null 2>&1; then\n  exec {command}\nfi\n\
         echo {missing}\n\
         exec \"${{SHELL:-/bin/sh}}\" -l\n",
        cwd = sh_quote(&plain_path(&resume.cwd)),
        program = sh_quote(resume.program),
    )
}

/// The `.command` file Terminal runs; it deletes itself first.
fn macos_script(path: &Path, resume: &Resume) -> String {
    format!(
        "#!/bin/sh\nrm -f {}\n{}",
        sh_quote(&plain_path(path)),
        script_body(resume)
    )
}

/// `cmd.exe` in `SystemRoot`, by full path: `cmd` looks in the current folder,
/// which is the session's, before PATH.
#[cfg_attr(not(windows), allow(dead_code))]
fn windows_cmd(system_root: Option<&str>) -> String {
    let root = system_root
        .filter(|root| {
            let bytes = root.as_bytes();
            bytes.len() >= 3
                && bytes[0].is_ascii_alphabetic()
                && bytes[1] == b':'
                && matches!(bytes[2], b'\\' | b'/')
                && bytes.iter().all(|b| {
                    b.is_ascii_alphanumeric()
                        || matches!(b, b' ' | b'\\' | b'/' | b':' | b'.' | b'_' | b'-')
                })
        })
        .unwrap_or(r"C:\Windows");
    format!(r"{}\System32\cmd.exe", root.trim_end_matches(['\\', '/']))
}

/// How Windows opens a console: the program, its arguments written as is, and
/// the environment it adds. `start` takes its first quoted word as the window
/// title, which Rust's quoting would escape. The folder is the process's
/// current directory, so it never enters a command line, and
/// `NoDefaultCurrentDirectoryInExePath` keeps the inner `cmd` from finding the
/// tool there instead of on PATH.
#[cfg_attr(not(windows), allow(dead_code))]
#[derive(Debug, PartialEq)]
struct WindowsLaunch {
    program: String,
    args: String,
    env: [(&'static str, &'static str); 1],
}

#[cfg_attr(not(windows), allow(dead_code))]
fn windows_launch(resume: &Resume, system_root: Option<&str>) -> WindowsLaunch {
    let cmd = windows_cmd(system_root);
    let mut args = format!("/c start \"\" \"{cmd}\" /k {}", resume.program);
    for arg in &resume.args {
        args.push(' ');
        args.push_str(arg);
    }
    WindowsLaunch {
        program: cmd,
        args,
        env: [("NoDefaultCurrentDirectoryInExePath", "1")],
    }
}

/// Each Linux terminal with the flag that runs a command after it.
/// `x-terminal-emulator` comes last: some of the terminals it stands for take
/// a single string after `-e`, not a program and its arguments.
const LINUX_TERMINALS: [(&str, &str); 4] = [
    ("gnome-terminal", "--"),
    ("konsole", "-e"),
    ("xterm", "-e"),
    ("x-terminal-emulator", "-e"),
];

fn sweep_scripts(dir: &Path) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let old = entry
            .metadata()
            .and_then(|meta| meta.modified())
            .ok()
            .and_then(|modified| SystemTime::now().duration_since(modified).ok())
            .is_some_and(|age| age > SCRIPT_TTL);
        if old && path.extension().is_some_and(|ext| ext == "command") {
            let _ = std::fs::remove_file(path);
        }
    }
}

/// Opens Terminal on a `.command` script in `dir`. `open` needs no AppleEvents
/// permission, which telling Terminal to `do script` would.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn open_in_macos_terminal(dir: &Path, resume: &Resume) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|error| error.to_string())?;
    sweep_scripts(dir);
    let mut nonce = [0u8; 8];
    getrandom::fill(&mut nonce).map_err(|error| error.to_string())?;
    let name: String = nonce.iter().map(|b| format!("{b:02x}")).collect();
    let path = dir.join(format!("resume-{name}.command"));
    std::fs::write(&path, macos_script(&path, resume)).map_err(|error| error.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o700))
            .map_err(|error| error.to_string())?;
    }
    let status = Command::new("open")
        .args(["-a", "Terminal"])
        .arg(&path)
        .status()
        .map_err(|error| error.to_string())?;
    if !status.success() {
        let _ = std::fs::remove_file(&path);
        return Err("Issueyard couldn't open Terminal.".to_string());
    }
    Ok(())
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn open_in_linux_terminal(resume: &Resume) -> Result<(), String> {
    let body = script_body(resume);
    for (terminal, flag) in LINUX_TERMINALS {
        let spawned = Command::new(terminal)
            .args([flag, "sh", "-c", &body, "issueyard-resume"])
            .current_dir(&resume.cwd)
            .spawn();
        match spawned {
            Ok(mut child) => {
                std::thread::spawn(move || child.wait());
                return Ok(());
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
            Err(error) => return Err(error.to_string()),
        }
    }
    Err("Issueyard couldn't find a terminal to open.".to_string())
}

#[cfg(windows)]
fn open_in_windows_terminal(resume: &Resume) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let launch = windows_launch(resume, std::env::var("SystemRoot").ok().as_deref());
    let status = Command::new(&launch.program)
        .raw_arg(&launch.args)
        .envs(launch.env)
        .current_dir(&resume.cwd)
        .creation_flags(CREATE_NO_WINDOW)
        .status()
        .map_err(|error| error.to_string())?;
    if !status.success() {
        return Err("Issueyard couldn't open a terminal.".to_string());
    }
    Ok(())
}

fn open_in_terminal(app: &AppHandle, resume: &Resume) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let dir = app
            .path()
            .app_cache_dir()
            .map_err(|error| error.to_string())?
            .join("agent-sessions");
        open_in_macos_terminal(&dir, resume)
    }
    #[cfg(target_os = "linux")]
    {
        let _ = app;
        open_in_linux_terminal(resume)
    }
    #[cfg(windows)]
    {
        let _ = app;
        open_in_windows_terminal(resume)
    }
}

// `Shell::open` is deprecated for tauri-plugin-opener; see external.rs.
#[allow(deprecated)]
#[tauri::command]
pub async fn open_agent_session(
    app: AppHandle,
    tool: Option<String>,
    session_id: Option<String>,
    cwd: Option<String>,
    url: Option<String>,
    host: Option<String>,
) -> Result<(), String> {
    let home = app.path().home_dir().ok();
    let url = url.filter(|url| !url.is_empty());
    let session = Session {
        tool: tool.as_deref(),
        session_id: session_id.as_deref(),
        cwd: cwd.as_deref(),
        url: url.as_deref(),
        host: host.as_deref(),
    };
    let result = target(&session, &this_host(), home.as_deref()).and_then(|target| match target {
        Target::Url(url) => app
            .shell()
            .open(url, None)
            .map_err(|error| error.to_string()),
        Target::Resume(resume) => open_in_terminal(&app, &resume),
    });
    let tool = tool.as_deref().unwrap_or("?");
    match &result {
        Ok(()) => diag::log(format!("agent session: opened a {tool} session")),
        Err(error) => diag::log(format!("agent session: {tool}: {error}")),
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("ph-session-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn opens_links_of_known_forms() {
        for (url, tool) in [
            ("https://cursor.com/agents?id=bc-1", Some("cursor")),
            ("https://example.com", None),
            ("https://example.com/a#b", Some("codex")),
            ("https://user@example.com:8080/x", Some("claude-code")),
        ] {
            assert_eq!(check_url(url, tool), Ok(Link::Web), "{url}");
        }
        for (url, tool) in [
            ("vetra://threads/env-1/thread.2", "vetra-code"),
            ("vetra-dev://threads/a/b/", "vetra-code"),
            ("t3code://threads/a~1/B_2", "t3-code"),
            ("t3code-dev://threads/a/b", "t3-code"),
        ] {
            assert_eq!(check_url(url, Some(tool)), Ok(Link::App), "{url}");
        }
    }

    #[test]
    fn refuses_other_links() {
        for (url, tool) in [
            ("http://example.com", None),
            ("file:///etc/passwd", None),
            ("javascript:alert(1)", None),
            ("ms-settings:", None),
            ("vetra:", Some("vetra-code")),
            ("https:example.com", None),
            ("https:/\\x", None),
            ("https://", None),
            ("https:///x", None),
            ("https://@/x", None),
            ("https://:443/x", None),
            ("HTTPS://example.com", None),
            ("Https://example.com", None),
            ("vscode://file/etc", None),
            ("vetra-devx://threads/a/b", Some("vetra-code")),
            ("no-scheme", None),
            ("https://example.com/a b", None),
            ("https://example.com/\n", None),
            ("https://example.com/\u{85}", None),
            (
                "cursor://anysphere.cursor-deeplink/background-agent?bcId=bc-1",
                Some("cursor"),
            ),
            ("vetra://threads/a/b", Some("t3-code")),
            ("vetra://threads/a/b", None),
            ("vetra-dev://threads/a/b", Some("claude-code")),
            ("t3code://threads/a/b", Some("vetra-code")),
            ("t3code-dev://threads/a/b", None),
            ("vetra://threads/a/b?x=1", Some("vetra-code")),
            ("vetra://threads/a/b#x", Some("vetra-code")),
            ("vetra://threads/a/b/?x", Some("vetra-code")),
            ("vetra://threads/a", Some("vetra-code")),
            ("vetra://threads/a/b/c", Some("vetra-code")),
            ("vetra://threads//b", Some("vetra-code")),
            ("vetra://threads/a/b//", Some("vetra-code")),
            ("vetra://thread/a/b", Some("vetra-code")),
            ("vetra://threads/a/%2e", Some("vetra-code")),
            ("VETRA://threads/a/b", Some("vetra-code")),
            ("t3code:threads/a/b", Some("t3-code")),
        ] {
            assert_eq!(
                check_url(url, tool),
                Err("Issueyard can't open that link.".to_string()),
                "{url}"
            );
        }
        let long = format!("https://example.com/{}", "a".repeat(URL_MAX));
        assert_eq!(
            check_url(&long, None),
            Err("That link is too long to open.".to_string())
        );
        assert_eq!(check_url(&long[..URL_MAX], None), Ok(Link::Web));
    }

    #[test]
    fn hosts_match_on_their_first_label() {
        for (host, here) in [
            ("Name.local", "name.lan"),
            ("name", "NAME.local"),
            (" mac-mini.local ", "mac-mini"),
        ] {
            assert!(same_host(Some(host), here), "{host} {here}");
        }
        for (host, here) in [
            (Some("a.local"), "b.local"),
            (Some("name2"), "name"),
            (Some(""), ""),
            (Some(" "), ""),
            (Some(".local"), ".lan"),
            (None, ""),
            (None, "name"),
        ] {
            assert!(!same_host(host, here), "{host:?} {here}");
        }
    }

    #[test]
    fn session_ids_are_words() {
        for id in ["a", "issueyard-proof-check", "0c9e.1_2-3", &"a".repeat(128)] {
            assert!(session_id_ok(id), "{id}");
        }
        for id in [
            "",
            "-rf",
            ".hidden",
            "_x",
            "a b",
            "a;b",
            "a'b",
            "a$(b)",
            "a/b",
            "é",
            &"a".repeat(129),
        ] {
            assert!(!session_id_ok(id), "{id}");
        }
    }

    #[test]
    fn resume_commands_come_from_the_table() {
        assert_eq!(
            resume_command("claude-code", "abc").unwrap(),
            ("claude", vec!["--resume".to_string(), "abc".to_string()])
        );
        assert_eq!(
            resume_command("codex", "abc").unwrap(),
            ("codex", vec!["resume".to_string(), "abc".to_string()])
        );
        for tool in [
            "cursor",
            "vetra-code",
            "t3-code",
            "Claude-Code",
            "claude",
            "sh",
        ] {
            assert!(resume_command(tool, "abc").is_err(), "{tool}");
        }
        assert!(resume_command("claude-code", "--dangerously-skip-permissions").is_err());
    }

    #[test]
    fn network_folders_are_refused_unlooked_at() {
        let home = temp_dir("net-home");
        for cwd in [
            "//host/share",
            "//host/share/x",
            "\\\\host\\share",
            "\\\\?\\C:\\x",
            "\\\\?\\UNC\\host\\share",
            "/net/host/x",
            "~//host/share",
            "~/\\\\host\\share",
            "~//net/host/x",
        ] {
            assert_eq!(
                session_dir(cwd, Some(&home)),
                Err("This session's folder path isn't valid.".to_string()),
                "{cwd}"
            );
        }
        let _ = std::fs::remove_dir_all(home);
    }

    #[test]
    fn folders_must_be_full_short_clean_and_there() {
        let dir = temp_dir("cwd");
        let path = plain_path(&dir);
        assert_eq!(session_dir(&path, None), Ok(dir.clone()));
        assert!(session_dir("code/x", None)
            .unwrap_err()
            .contains("isn't a full path"));
        assert!(session_dir("./x", None).is_err());
        assert!(session_dir("~x/y", None).is_err());
        let long = format!("{path}/{}", "a".repeat(CWD_MAX));
        assert_eq!(
            session_dir(&long, None),
            Err("This session's folder path is too long.".to_string())
        );
        assert_eq!(
            session_dir(&format!("{path}\n"), None),
            Err("This session's folder path isn't valid.".to_string())
        );
        let missing = format!("{path}/missing");
        assert_eq!(
            session_dir(&missing, None),
            Err(format!(
                "This session's folder doesn't exist on this computer: {missing}"
            ))
        );
        let file = dir.join("file");
        std::fs::write(&file, "").unwrap();
        assert!(session_dir(&plain_path(&file), None).is_err());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_tilde_folder_is_under_home() {
        let home = temp_dir("home");
        std::fs::create_dir_all(home.join("code/x")).unwrap();
        assert_eq!(
            session_dir("~/code/x", Some(&home)),
            Ok(home.join("code/x"))
        );
        assert_eq!(
            session_dir("~/code/y", Some(&home)),
            Err("This session's folder doesn't exist on this computer: ~/code/y".to_string())
        );
        assert!(session_dir("~/code/x", None).is_err());
        let _ = std::fs::remove_dir_all(home);
    }

    #[test]
    fn a_link_wins_and_a_resume_needs_tool_id_and_folder() {
        let dir = temp_dir("target");
        let path = plain_path(&dir);
        let here = "mac.local";
        let link = |tool, url, host| Session {
            tool: Some(tool),
            url: Some(url),
            host,
            ..Session::default()
        };
        assert_eq!(
            target(
                &link("vetra-code", "vetra://threads/a/b", Some("Mac.lan")),
                here,
                None
            ),
            Ok(Target::Url("vetra://threads/a/b".to_string()))
        );
        let resume = |tool, id, cwd, host| Session {
            tool,
            session_id: id,
            cwd,
            host,
            ..Session::default()
        };
        let mut with_link = resume(Some("codex"), Some("abc"), Some(path.as_str()), Some("mac"));
        with_link.url = Some("file:///x");
        assert!(target(&with_link, here, None).is_err());
        assert_eq!(
            target(
                &resume(Some("codex"), Some("abc"), Some(&path), Some("mac")),
                here,
                None
            ),
            Ok(Target::Resume(Resume {
                program: "codex",
                args: vec!["resume".to_string(), "abc".to_string()],
                cwd: dir.clone(),
            }))
        );
        assert!(target(
            &resume(Some("cursor"), Some("abc"), Some(&path), Some("mac")),
            here,
            None
        )
        .is_err());
        assert!(target(
            &resume(None, Some("abc"), Some(&path), Some("mac")),
            here,
            None
        )
        .is_err());
        assert!(target(
            &resume(Some("codex"), None, Some(&path), Some("mac")),
            here,
            None
        )
        .is_err());
        assert!(target(
            &resume(Some("codex"), Some("abc"), None, Some("mac")),
            here,
            None
        )
        .is_err());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn only_a_web_link_opens_from_another_computer() {
        let dir = temp_dir("host");
        let path = plain_path(&dir);
        let elsewhere = Err("This session runs on another computer.".to_string());
        let here = "mac.local";
        for host in [Some("pc.local"), Some(""), None] {
            let web = Session {
                tool: Some("cursor"),
                url: Some("https://cursor.com/agents"),
                host,
                ..Session::default()
            };
            assert_eq!(
                target(&web, here, None),
                Ok(Target::Url("https://cursor.com/agents".to_string()))
            );
            let app = Session {
                tool: Some("t3-code"),
                url: Some("t3code://threads/a/b"),
                host,
                ..Session::default()
            };
            assert_eq!(target(&app, here, None), elsewhere);
            let resume = Session {
                tool: Some("claude-code"),
                session_id: Some("abc"),
                cwd: Some(&path),
                host,
                ..Session::default()
            };
            assert_eq!(target(&resume, here, None), elsewhere);
            // The host is checked before the folder is looked at.
            let share = Session {
                cwd: Some("/missing/x"),
                ..resume
            };
            assert_eq!(target(&share, here, None), elsewhere);
        }
        let _ = std::fs::remove_dir_all(dir);
    }

    fn resume_in(cwd: &str) -> Resume {
        Resume {
            program: "claude",
            args: vec!["--resume".to_string(), "abc".to_string()],
            cwd: PathBuf::from(cwd),
        }
    }

    #[test]
    fn scripts_quote_every_word() {
        assert_eq!(sh_quote("it's"), r"'it'\''s'");
        let body = script_body(&resume_in("/Users/me/my \"code\" it's $(x)"));
        assert_eq!(
            body,
            "cd '/Users/me/my \"code\" it'\\''s $(x)' || exit 1\n\
             if command -v 'claude' >/dev/null 2>&1; then\n  exec 'claude' '--resume' 'abc'\nfi\n\
             echo 'claude isn'\\''t on this computer'\\''s PATH. Here is a shell in the session'\\''s folder.'\n\
             exec \"${SHELL:-/bin/sh}\" -l\n"
        );
        let script = macos_script(Path::new("/tmp/a b/resume-1.command"), &resume_in("/tmp"));
        assert!(script
            .starts_with("#!/bin/sh\nrm -f '/tmp/a b/resume-1.command'\ncd '/tmp' || exit 1\n"));
    }

    // Runs the script's `cd` line in a real shell, so the quoting is the
    // shell's reading, not ours.
    #[cfg(unix)]
    #[test]
    fn the_shell_reads_the_folder_back_whole() {
        let dir = temp_dir("it's a \"dir\" $(x) `y`");
        let resume = Resume {
            program: "claude",
            args: vec![],
            cwd: dir.clone(),
        };
        let cd = script_body(&resume).lines().next().unwrap().to_string();
        let output = Command::new("sh")
            .arg("-c")
            .arg(format!("{cd}\npwd -P"))
            .output()
            .unwrap();
        let printed = String::from_utf8(output.stdout).unwrap();
        assert_eq!(
            PathBuf::from(printed.trim_end()),
            dir.canonicalize().unwrap()
        );
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn windows_runs_cmd_by_full_path_and_the_tool_from_path() {
        let resume = resume_in("C:\\x");
        assert_eq!(
            windows_launch(&resume, Some(r"D:\Win")),
            WindowsLaunch {
                program: r"D:\Win\System32\cmd.exe".to_string(),
                args: r#"/c start "" "D:\Win\System32\cmd.exe" /k claude --resume abc"#.to_string(),
                env: [("NoDefaultCurrentDirectoryInExePath", "1")],
            }
        );
        for root in [
            None,
            Some(""),
            Some("Windows"),
            Some(r"\\host\share"),
            Some(r"C:\a&b"),
            Some("C:\"x"),
        ] {
            assert_eq!(
                windows_cmd(root),
                r"C:\Windows\System32\cmd.exe",
                "{root:?}"
            );
        }
        assert_eq!(
            windows_cmd(Some(r"C:\WINDOWS\")),
            r"C:\WINDOWS\System32\cmd.exe"
        );
    }

    #[test]
    fn old_scripts_are_swept() {
        let dir = temp_dir("sweep");
        let old = dir.join("resume-old.command");
        let new = dir.join("resume-new.command");
        let other = dir.join("keep.txt");
        for file in [&old, &new, &other] {
            std::fs::write(file, "").unwrap();
        }
        let long_ago = SystemTime::now() - SCRIPT_TTL - Duration::from_secs(60);
        for file in [&old, &other] {
            std::fs::File::options()
                .write(true)
                .open(file)
                .unwrap()
                .set_modified(long_ago)
                .unwrap();
        }
        sweep_scripts(&dir);
        assert!(!old.exists());
        assert!(new.exists());
        assert!(other.exists());
        let _ = std::fs::remove_dir_all(dir);
    }
}
