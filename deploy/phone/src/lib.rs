//! Issueyard on a phone: the web client, with its own reactor, in a native
//! window. The shell adds one thing the page can't do, opening Renown's page
//! in the person's browser.

// The desktop shell's command, with its check of what a page may open.
#[path = "../../../hosts/desktop/shell/src/external.rs"]
mod external;

/// The part of the desktop shell's bridge (desktop-bridge.js) a phone has.
/// Its sign-in waits for the browser instead of leaving the page.
const BRIDGE: &str = r#"
window.phDesktop = {
  openExternal: (url) =>
    window.__TAURI_INTERNALS__.invoke("open_external", { url }),
};
"#;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .invoke_handler(tauri::generate_handler![external::open_external])
        .setup(|app| {
            let window = tauri::WebviewWindowBuilder::new(
                app,
                "main",
                tauri::WebviewUrl::default(),
            )
            // The camera and the reactor's crypto need a secure page. The
            // Switchboard admits this origin (origin-check.js).
            .use_https_scheme(true)
            .initialization_script(BRIDGE);
            #[cfg(desktop)]
            let window = window.title("Issueyard phone").inner_size(390.0, 844.0);
            window.build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Issueyard could not start");
}
