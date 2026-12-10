//! Pairs an agent on this computer with Issueyard (Issueyard's patch, spec 10
//! "Pairing"). The app carries the `issueyard-mcp` bridge in its stack, run
//! by its own Node. `bridge_command` names both, for a command the person
//! copies. `connect_agent` runs the bridge's `pair --code … --install …`
//! and answers the fingerprint the bridge printed, which the page then checks
//! against the pairing before the member approves it; `connect_agent_result`
//! answers once the bridge has stored the key and set up the agent.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::async_runtime::{channel, Receiver, Sender};
use tauri::{AppHandle, Manager};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

use crate::{diag, plain_path};

/// A pairing code lives 10 minutes; the bridge gets a minute more to finish.
const RUN_LIMIT: Duration = Duration::from_secs(11 * 60);

const CODE_ALPHABET: &str = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const CLIENTS: [&str; 3] = ["claude", "codex", "cursor"];

#[derive(Serialize, Debug, PartialEq)]
pub struct BridgeCommand {
    node: String,
    script: String,
    hostname: String,
}

/// The app's Node, next to its binary, as the shell's sidecar is.
fn node_path() -> Option<PathBuf> {
    let exe = tauri::utils::platform::current_exe().ok()?;
    Some(
        exe.parent()?
            .join(format!("node{}", std::env::consts::EXE_SUFFIX)),
    )
}

/// The bridge: the project's sources under `ph run desktop dev`, else the
/// bundle `pnpm bridge:build` put in the staged stack.
fn script_path(dev_project: Option<&Path>, resource_dir: Option<&Path>) -> Option<PathBuf> {
    match dev_project {
        Some(project) => Some(project.join("packages/mcp-bridge/bin.mjs")),
        None => Some(resource_dir?.join("stack/hosts/desktop/bridge/issueyard-mcp.mjs")),
    }
}

fn dev_project() -> Option<PathBuf> {
    std::env::var_os("PH_RUN_PROJECT")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
}

fn bridge(app: &AppHandle) -> Option<(PathBuf, PathBuf)> {
    let resource_dir = app.path().resource_dir().ok();
    let script = script_path(dev_project().as_deref(), resource_dir.as_deref())
        .filter(|script| script.is_file())?;
    Some((node_path()?, script))
}

#[tauri::command]
pub fn bridge_command(app: AppHandle) -> Option<BridgeCommand> {
    let (node, script) = bridge(&app)?;
    Some(BridgeCommand {
        node: plain_path(&node),
        script: plain_path(&script),
        hostname: sysinfo::System::host_name().unwrap_or_default(),
    })
}

/// The arguments of `pair`, from what the page sends, or why they're refused.
/// Nothing reaches the bridge that could name another server or another flag.
fn pair_args(
    server: &str,
    code: &str,
    client: &str,
    workspace: Option<&str>,
) -> Result<Vec<String>, String> {
    let port = server
        .strip_prefix("http://127.0.0.1:")
        .filter(|port| {
            !port.is_empty() && port.len() <= 5 && port.bytes().all(|b| b.is_ascii_digit())
        })
        .and_then(|port| port.parse::<u16>().ok())
        .filter(|port| *port > 0);
    if port.is_none() {
        return Err("The server must be http://127.0.0.1:<port>.".to_string());
    }
    if code.len() != 10 || !code.chars().all(|c| CODE_ALPHABET.contains(c)) {
        return Err("That isn't a pairing code.".to_string());
    }
    if !CLIENTS.contains(&client) {
        return Err(format!("Issueyard can't set up {client}."));
    }
    let mut args = [
        "pair",
        server,
        "--code",
        code,
        "--install",
        client,
        "--scope",
        "user",
    ]
    .map(String::from)
    .to_vec();
    if let Some(slug) = workspace {
        let valid = (1..=63).contains(&slug.len())
            && slug
                .bytes()
                .enumerate()
                .all(|(i, b)| b.is_ascii_lowercase() || b.is_ascii_digit() || (i > 0 && b == b'-'));
        if !valid {
            return Err("That isn't a workspace.".to_string());
        }
        args.extend(["--workspace".to_string(), slug.to_string()]);
    }
    args.push("--json".to_string());
    Ok(args)
}

/// How a bridge run ended, as `connectAgentResult` answers it.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Outcome {
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    installed: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    message: Option<String>,
}

impl Outcome {
    fn done(installed: bool) -> Self {
        Self {
            ok: true,
            installed: Some(installed),
            message: None,
        }
    }

    fn failed(message: impl Into<String>) -> Self {
        Self {
            ok: false,
            installed: None,
            message: Some(message.into()),
        }
    }
}

/// What the bridge has said on stdout so far (`--json`: one event a line).
#[derive(Default)]
struct Progress {
    installed: bool,
    install_failed: Option<String>,
    failed: Option<String>,
    last_error_line: Option<String>,
}

impl Progress {
    /// Takes one stdout line and answers the fingerprint when it names one.
    fn stdout(&mut self, line: &str) -> Option<String> {
        let event: serde_json::Value = serde_json::from_str(line.trim()).ok()?;
        let text = |key: &str| event.get(key).and_then(|v| v.as_str()).map(str::to_string);
        match event.get("event").and_then(|v| v.as_str())? {
            "fingerprint" => return text("fingerprint"),
            "installed" => self.installed = true,
            "install_failed" => self.install_failed = text("message"),
            "failed" => self.failed = text("message"),
            _ => {}
        }
        None
    }

    fn stderr(&mut self, line: &str) {
        let line = line.trim();
        if !line.is_empty() {
            self.last_error_line = Some(line.to_string());
        }
    }

    fn outcome(&self, code: Option<i32>) -> Outcome {
        if code == Some(0) {
            return Outcome::done(self.installed);
        }
        // A bridge that was ended said nothing about it; its last line is
        // whatever it was doing.
        let said = match code {
            Some(_) => self.last_error_line.clone(),
            None => None,
        };
        Outcome::failed(
            self.install_failed
                .clone()
                .or_else(|| self.failed.clone())
                .or(said)
                .unwrap_or_else(|| match code {
                    Some(code) => format!("The bridge stopped with code {code}."),
                    None => "The bridge was stopped.".to_string(),
                }),
        )
    }
}

/// Reads a run's events to its end. Sends `first` the fingerprint, or why the
/// bridge ended without one, and answers how the run ended.
async fn follow(
    mut events: Receiver<CommandEvent>,
    first: Sender<Result<String, String>>,
) -> Outcome {
    let mut progress = Progress::default();
    let mut first = Some(first);
    let mut code = None;
    while let Some(event) = events.recv().await {
        match event {
            CommandEvent::Stdout(line) => {
                if let Some(fingerprint) = progress.stdout(&String::from_utf8_lossy(&line)) {
                    if let Some(first) = first.take() {
                        let _ = first.send(Ok(fingerprint)).await;
                    }
                }
            }
            CommandEvent::Stderr(line) => {
                let line = String::from_utf8_lossy(&line);
                diag::log(format!("[bridge] {}", line.trim_end()));
                progress.stderr(&line);
            }
            CommandEvent::Error(error) => progress.stderr(&error),
            CommandEvent::Terminated(payload) => {
                code = payload.code;
                break;
            }
            _ => {}
        }
    }
    let outcome = progress.outcome(code);
    if let Some(first) = first.take() {
        let message = outcome
            .message
            .clone()
            .unwrap_or_else(|| "The bridge ended before it showed a fingerprint.".to_string());
        let _ = first.send(Err(message)).await;
    }
    outcome
}

#[derive(Default)]
struct Run {
    child: Option<CommandChild>,
    outcome: Option<Outcome>,
    waiters: Vec<Sender<Outcome>>,
}

/// The bridge runs `connect_agent` started, by id.
#[derive(Default)]
pub struct AgentRuns {
    next: AtomicU64,
    runs: Mutex<HashMap<String, Run>>,
}

impl AgentRuns {
    fn add(&self, child: Option<CommandChild>) -> String {
        let id = (self.next.fetch_add(1, Ordering::Relaxed) + 1).to_string();
        self.runs.lock().expect("agent runs lock").insert(
            id.clone(),
            Run {
                child,
                ..Run::default()
            },
        );
        id
    }

    /// Records how a run ended and answers whoever waits for it.
    fn finish(&self, id: &str, outcome: Outcome) {
        let waiters = {
            let mut runs = self.runs.lock().expect("agent runs lock");
            let Some(run) = runs.get_mut(id) else { return };
            run.child = None;
            if run.waiters.is_empty() {
                run.outcome = Some(outcome.clone());
                return;
            }
            runs.remove(id).map(|run| run.waiters).unwrap_or_default()
        };
        for waiter in waiters {
            let _ = waiter.try_send(outcome.clone());
        }
    }

    /// The outcome now, when the run has ended, or a receiver for it.
    fn result(&self, id: &str) -> Result<Result<Outcome, Receiver<Outcome>>, String> {
        let mut runs = self.runs.lock().expect("agent runs lock");
        let run = runs
            .get_mut(id)
            .ok_or_else(|| format!("No bridge run {id}."))?;
        if let Some(outcome) = run.outcome.take() {
            runs.remove(id);
            return Ok(Ok(outcome));
        }
        let (sender, receiver) = channel(1);
        run.waiters.push(sender);
        Ok(Err(receiver))
    }

    fn kill(&self, id: &str) {
        let child = self
            .runs
            .lock()
            .expect("agent runs lock")
            .get_mut(id)
            .and_then(|run| run.child.take());
        if let Some(child) = child {
            diag::log(format!("bridge run {id}: ending it"));
            let _ = child.kill();
        }
    }

    /// Ends every run, as the app quits.
    pub(crate) fn kill_all(&self) {
        let children: Vec<CommandChild> = self
            .runs
            .lock()
            .map(|mut runs| {
                runs.values_mut()
                    .filter_map(|run| run.child.take())
                    .collect()
            })
            .unwrap_or_default();
        for child in children {
            let _ = child.kill();
        }
    }
}

#[derive(Serialize)]
pub struct Connecting {
    id: String,
    fingerprint: String,
}

/// Starts `issueyard-mcp pair` for a pairing the page opened and answers the
/// fingerprint of the key the bridge claimed it with. The bridge keeps
/// running until the member approves, then sets up `client`.
#[tauri::command]
pub async fn connect_agent(
    app: AppHandle,
    server: String,
    code: String,
    client: String,
    workspace: Option<String>,
) -> Result<Connecting, String> {
    let args = pair_args(&server, &code, &client, workspace.as_deref())?;
    let (node, script) = bridge(&app).ok_or("This app has no agent bridge.")?;
    let mut command = app
        .shell()
        .command(plain_path(&node))
        .arg(plain_path(&script))
        .args(args)
        .set_process_group(true);
    if let Ok(home) = app.path().home_dir() {
        command = command.current_dir(home);
    }
    let (events, child) = command.spawn().map_err(|error| error.to_string())?;
    let runs = app.state::<AgentRuns>();
    let id = runs.add(Some(child));
    diag::log(format!("bridge run {id}: pairing {client} with {server}"));

    let (first, mut fingerprint) = channel(1);
    let handle = app.clone();
    let run = id.clone();
    tauri::async_runtime::spawn(async move {
        let outcome = follow(events, first).await;
        diag::log(format!("bridge run {run}: {outcome:?}"));
        handle.state::<AgentRuns>().finish(&run, outcome);
    });
    let handle = app.clone();
    let run = id.clone();
    std::thread::spawn(move || {
        std::thread::sleep(RUN_LIMIT);
        handle.state::<AgentRuns>().kill(&run);
    });

    let fingerprint = fingerprint
        .recv()
        .await
        .unwrap_or_else(|| Err("The bridge ended before it showed a fingerprint.".to_string()))?;
    Ok(Connecting { id, fingerprint })
}

/// Answers once the run `id` has ended: set up, or why not.
#[tauri::command]
pub async fn connect_agent_result(app: AppHandle, id: String) -> Result<Outcome, String> {
    let pending = app.state::<AgentRuns>().result(&id)?;
    match pending {
        Ok(outcome) => Ok(outcome),
        Err(mut receiver) => receiver
            .recv()
            .await
            .ok_or_else(|| format!("No bridge run {id}.")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri_plugin_shell::process::TerminatedPayload;

    const CODE: &str = "ABCDEFGH23";

    #[test]
    fn pair_args_carry_the_pairing_and_the_client() {
        assert_eq!(
            pair_args("http://127.0.0.1:7879", CODE, "claude", Some("acme")).unwrap(),
            [
                "pair",
                "http://127.0.0.1:7879",
                "--code",
                CODE,
                "--install",
                "claude",
                "--scope",
                "user",
                "--workspace",
                "acme",
                "--json"
            ]
        );
        let without = pair_args("http://127.0.0.1:1", CODE, "cursor", None).unwrap();
        assert!(!without.contains(&"--workspace".to_string()));
    }

    #[test]
    fn pair_args_refuse_another_server() {
        for server in [
            "https://127.0.0.1:7879",
            "http://localhost:7879",
            "http://127.0.0.1",
            "http://127.0.0.1:",
            "http://127.0.0.1:0",
            "http://127.0.0.1:65536",
            "http://127.0.0.1:7879/",
            "http://127.0.0.1:7879 --config-dir /tmp",
            "http://127.0.0.1:+7879",
            "http://127.0.0.1.evil.test:7879",
        ] {
            assert!(pair_args(server, CODE, "claude", None).is_err(), "{server}");
        }
    }

    #[test]
    fn pair_args_refuse_a_bad_code_client_or_workspace() {
        let server = "http://127.0.0.1:7879";
        for code in [
            "ABCDEFGH2",
            "ABCDEFGH234",
            "abcdefgh23",
            "ABCDEFGH01",
            "--json-ABC",
        ] {
            assert!(pair_args(server, code, "claude", None).is_err(), "{code}");
        }
        assert!(pair_args(server, CODE, "vscode", None).is_err());
        assert!(pair_args(server, CODE, "Claude", None).is_err());
        let long = "a".repeat(64);
        for slug in [
            "",
            "-acme",
            "Acme",
            "acme_corp",
            "acme corp",
            "--json",
            long.as_str(),
        ] {
            assert!(
                pair_args(server, CODE, "claude", Some(slug)).is_err(),
                "{slug:?}"
            );
        }
        assert!(pair_args(server, CODE, "claude", Some(&"a".repeat(63))).is_ok());
        assert!(pair_args(server, CODE, "claude", Some("acme-2")).is_ok());
    }

    #[test]
    fn the_script_is_the_project_bridge_in_dev_and_the_bundle_otherwise() {
        assert_eq!(
            script_path(Some(Path::new("/p")), Some(Path::new("/r"))).unwrap(),
            Path::new("/p/packages/mcp-bridge/bin.mjs")
        );
        assert_eq!(
            script_path(None, Some(Path::new("/r"))).unwrap(),
            Path::new("/r/stack/hosts/desktop/bridge/issueyard-mcp.mjs")
        );
        assert!(script_path(None, None).is_none());
    }

    fn line(text: &str) -> CommandEvent {
        CommandEvent::Stdout(format!("{text}\n").into_bytes())
    }

    fn exit(code: i32) -> CommandEvent {
        CommandEvent::Terminated(TerminatedPayload {
            code: Some(code),
            signal: None,
        })
    }

    /// Runs `follow` over `events`; answers the first message and the outcome.
    fn run(events: Vec<CommandEvent>) -> (Result<String, String>, Outcome) {
        tauri::async_runtime::block_on(async {
            let (tx, rx) = channel(events.len() + 1);
            for event in events {
                tx.send(event).await.unwrap();
            }
            drop(tx);
            let (first_tx, mut first_rx) = channel(1);
            let outcome = follow(rx, first_tx).await;
            (first_rx.recv().await.unwrap(), outcome)
        })
    }

    #[test]
    fn answers_the_fingerprint_then_the_installed_outcome() {
        let (first, outcome) = run(vec![
            CommandEvent::Stderr(b"Pairing with http://127.0.0.1:7879\n".to_vec()),
            line(r#"{"event":"fingerprint","fingerprint":"AB12CD34","pairingId":"p1"}"#),
            line(
                r#"{"event":"paired","agentId":"a1","workspaces":[],"keychain":false,"path":"/x","config":{}}"#,
            ),
            line(r#"{"event":"installed","client":"claude","scope":"user"}"#),
            exit(0),
        ]);
        assert_eq!(first, Ok("AB12CD34".to_string()));
        assert_eq!(outcome, Outcome::done(true));
        assert_eq!(
            serde_json::to_value(&outcome).unwrap(),
            serde_json::json!({ "ok": true, "installed": true })
        );
    }

    #[test]
    fn a_bridge_that_fails_before_the_fingerprint_rejects_with_its_message() {
        let (first, outcome) = run(vec![
            line(r#"{"event":"failed","message":"That code expired."}"#),
            exit(1),
        ]);
        assert_eq!(first, Err("That code expired.".to_string()));
        assert_eq!(
            serde_json::to_value(&outcome).unwrap(),
            serde_json::json!({ "ok": false, "message": "That code expired." })
        );
    }

    #[test]
    fn a_failed_install_ends_with_its_message() {
        let (_, outcome) = run(vec![
            line(r#"{"event":"fingerprint","fingerprint":"AB12CD34","pairingId":"p1"}"#),
            line(
                r#"{"event":"install_failed","client":"claude","message":"No claude command. Run: claude mcp add …"}"#,
            ),
            exit(1),
        ]);
        assert_eq!(
            outcome,
            Outcome::failed("No claude command. Run: claude mcp add …")
        );
    }

    #[test]
    fn a_bridge_without_events_ends_with_its_last_error_line_or_code() {
        let (first, outcome) = run(vec![
            CommandEvent::Stderr(b"node: bad option\n".to_vec()),
            line("not json"),
            exit(9),
        ]);
        assert_eq!(first, Err("node: bad option".to_string()));
        assert_eq!(outcome, Outcome::failed("node: bad option"));
        let (_, killed) = run(vec![
            CommandEvent::Stderr(b"Waiting for approval\n".to_vec()),
            CommandEvent::Terminated(TerminatedPayload {
                code: None,
                signal: Some(9),
            }),
        ]);
        assert_eq!(killed, Outcome::failed("The bridge was stopped."));
        let (_, coded) = run(vec![exit(3)]);
        assert_eq!(coded, Outcome::failed("The bridge stopped with code 3."));
    }

    #[test]
    fn a_result_asked_before_the_end_arrives_at_the_end() {
        let runs = AgentRuns::default();
        let id = runs.add(None);
        let Ok(Err(mut receiver)) = runs.result(&id) else {
            panic!("the run hasn't ended")
        };
        runs.finish(&id, Outcome::done(true));
        assert_eq!(
            tauri::async_runtime::block_on(receiver.recv()),
            Some(Outcome::done(true))
        );
        assert!(runs.result(&id).is_err());
    }

    #[test]
    fn a_result_asked_after_the_end_is_answered_once() {
        let runs = AgentRuns::default();
        let id = runs.add(None);
        runs.finish(&id, Outcome::failed("rejected"));
        assert!(
            matches!(runs.result(&id), Ok(Ok(outcome)) if outcome == Outcome::failed("rejected"))
        );
        assert!(runs.result(&id).is_err());
        assert!(runs.result("nope").is_err());
        assert_ne!(runs.add(None), id);
    }
}
