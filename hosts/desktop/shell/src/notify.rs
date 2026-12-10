//! Native desktop notifications for the page. The webview answers `denied` to
//! the Web Notification API without a prompt (wry grants no notification
//! permission on macOS), so the page shows them through `show_notification`.
//! A click brings the window forward and calls
//! `window.phDesktop.notificationClicked(id)`, which runs the page's handler.

use tauri::{AppHandle, Manager};

#[tauri::command]
pub fn show_notification(
    app: AppHandle,
    id: u32,
    title: String,
    body: String,
) -> Result<(), String> {
    let identifier = app.config().identifier.clone();
    let mut notification = notify_rust::Notification::new();
    notification.summary(&title).body(&body);
    #[cfg(target_os = "macos")]
    {
        // Posts as the app, so macOS shows its name and icon and lists it in
        // System Settings → Notifications. A dev build has no installed bundle.
        static APPLICATION: std::sync::Once = std::sync::Once::new();
        if !tauri::is_dev() {
            APPLICATION.call_once(|| {
                let _ = notify_rust::set_application(&identifier);
            });
        }
    }
    #[cfg(windows)]
    {
        // The installer registers the identifier as the app's user model id;
        // a binary run from `target/` has none.
        let exe = tauri::utils::platform::current_exe().map_err(|error| error.to_string())?;
        let from_target = exe
            .parent()
            .is_some_and(|dir| dir.ends_with("target/debug") || dir.ends_with("target/release"));
        if !from_target {
            notification.app_id(&identifier);
        }
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    // The notification server reports a click only on a notification that
    // offers the `default` action.
    notification.action("default", "");

    let handle = notification.show().map_err(|error| error.to_string())?;
    let clicked = move || {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
            let _ = window.eval(format!("window.phDesktop?.notificationClicked?.({id})"));
        }
    };
    // Each notification waits on a thread of its own: macOS delivers the
    // click on the main run loop, which Tauri keeps running.
    std::thread::Builder::new()
        .name("notification".into())
        .spawn(move || {
            #[cfg(any(windows, target_os = "macos"))]
            let _ = handle.wait_for_response(|response: &notify_rust::NotificationResponse| {
                if matches!(response, notify_rust::NotificationResponse::Default) {
                    clicked();
                }
            });
            #[cfg(all(unix, not(target_os = "macos")))]
            handle.wait_for_action(|action| {
                if action == "default" {
                    clicked();
                }
            });
        })
        .map_err(|error| error.to_string())?;
    Ok(())
}
