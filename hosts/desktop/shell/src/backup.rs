//! What the desktop backup asks of the shell (Issueyard's patch, spec 15
//! "Desktop backup"): a folder dialog, and a restart of the stack. The
//! Switchboard copies its stores at the start after a backup request, before
//! they open, so the restart is what makes the copy consistent.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use tauri::{AppHandle, Manager};
use tauri_plugin_shell::process::CommandEvent;

use crate::{diag, plain_path, stack_command, wait_for_port_while, Sidecar};

/// How the shell started the stack, so it can start it again. Managed only
/// when the shell supervises `ph run desktop` without a sign-in gate.
pub(crate) struct Restartable {
    pub(crate) project: PathBuf,
    pub(crate) cli: PathBuf,
    pub(crate) port: u16,
    pub(crate) ready_timeout: Duration,
    pub(crate) restarting: AtomicBool,
}

/// The folder the person picks, or nothing when they cancel.
#[tauri::command]
pub async fn pick_backup_folder() -> Option<String> {
    rfd::AsyncFileDialog::new()
        .pick_folder()
        .await
        .map(|picked| plain_path(picked.path()))
}

/// A path on Connect's own origin, such as `/acme/settings/about`.
fn may_return_to(path: &str) -> bool {
    path.starts_with('/') && !path.starts_with("//") && !path.contains('\\')
}

/// Stops the stack as at quit, so its stores close, starts it again, and
/// opens `return_to` once Connect answers. `message` covers the page
/// meanwhile. Returns at once; the work runs on a thread of its own.
#[tauri::command]
pub fn restart_stack(app: AppHandle, return_to: String, message: String) -> Result<(), String> {
    if !may_return_to(&return_to) {
        return Err("The page to return to must be a path.".to_string());
    }
    let Some(stack) = app.try_state::<Arc<Restartable>>().map(|state| state.inner().clone())
    else {
        return Err("This app can't restart its server.".to_string());
    };
    if stack.restarting.swap(true, Ordering::SeqCst) {
        return Err("The server is already restarting.".to_string());
    }
    cover(&app, &message);
    let handle = app.clone();
    std::thread::spawn(move || {
        diag::log("restarting the stack for a backup");
        handle.state::<Sidecar>().stop();
        let started = start(&handle, &stack);
        let up = started && wait_for_port_while(stack.port, stack.ready_timeout, &AtomicBool::new(true));
        stack.restarting.store(false, Ordering::SeqCst);
        let Some(window) = handle.get_webview_window("main") else {
            return;
        };
        if up {
            let url = format!("http://127.0.0.1:{}{}", stack.port, return_to);
            diag::log(format!("stack restarted, navigating to {url}"));
            if let Ok(url) = url.parse() {
                let _ = window.navigate(url);
            }
        } else {
            diag::log("the restarted stack did not become ready in time");
        }
    });
    Ok(())
}

/// Spawns the stack and holds it, as the first start does.
fn start(app: &AppHandle, stack: &Restartable) -> bool {
    let spawned = stack_command(app, &stack.cli, &stack.project)
        .map_err(|error| error.to_string())
        .and_then(|command| command.spawn().map_err(|error| error.to_string()));
    let (mut events, child) = match spawned {
        Ok(spawned) => spawned,
        Err(error) => {
            diag::log(format!("the stack didn't start again: {error}"));
            return false;
        }
    };
    let exited = app.state::<Sidecar>().hold_stack(child);
    tauri::async_runtime::spawn(async move {
        while let Some(event) = events.recv().await {
            match event {
                CommandEvent::Stdout(line) => {
                    diag::log(format!("[sidecar] {}", String::from_utf8_lossy(&line)))
                }
                CommandEvent::Stderr(line) => {
                    diag::log(format!("[sidecar:err] {}", String::from_utf8_lossy(&line)))
                }
                CommandEvent::Terminated(payload) => {
                    diag::log(format!("sidecar exited: {:?}", payload.code));
                    exited.mark();
                }
                _ => {}
            }
        }
    });
    true
}

/// Covers the page while the stack it talks to is away.
fn cover(app: &AppHandle, message: &str) {
    if let Some(window) = app.get_webview_window("main") {
        let text = serde_json::json!(message);
        let _ = window.eval(format!(
            "{{const cover=document.createElement('div');\
             cover.setAttribute('role','status');\
             cover.textContent={text};\
             cover.style.cssText='position:fixed;inset:0;z-index:2147483647;\
             display:flex;align-items:center;justify-content:center;padding:24px;\
             text-align:center;background:Canvas;color:CanvasText;\
             font:15px system-ui,sans-serif';\
             document.body.append(cover);}}"
        ));
    }
}

#[cfg(test)]
mod tests {
    use super::may_return_to;

    #[test]
    fn returns_to_a_path_on_connect() {
        assert!(may_return_to("/acme/settings/about"));
        assert!(may_return_to("/"));
    }

    #[test]
    fn refuses_anything_else() {
        assert!(!may_return_to("https://evil.test/"));
        assert!(!may_return_to("//evil.test/"));
        assert!(!may_return_to("/\\evil.test"));
        assert!(!may_return_to("settings"));
        assert!(!may_return_to(""));
    }
}
