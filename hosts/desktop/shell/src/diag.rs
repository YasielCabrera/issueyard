// A release build sets `windows_subsystem = "windows"`, so it has no console and
// every `println!` goes nowhere. Anything worth knowing after the fact has to go
// to a file. This is also brief §9.6 — "the first thing support will need".
//
// The webview logs through here too (`log_from_webview`), because the alternative
// is asking someone to open devtools on a page that may already have failed.
use std::fs::{create_dir_all, File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

/// A stack that repeats an error for days once wrote a log of 1.9 GB.
const MAX_BYTES: u64 = 50 * 1024 * 1024;
/// The start of a run (paths, ports, settings) is what support asks for first,
/// so each new file repeats it.
const HEAD_BYTES: u64 = 64 * 1024;

struct Sink {
    file: Mutex<LogFile>,
    started: Instant,
}

/// The log on disk. At `limit` it moves to `.earlier`, replacing the one
/// before, and a new file starts with the first lines of the run.
struct LogFile {
    path: PathBuf,
    file: File,
    written: u64,
    limit: u64,
}

impl LogFile {
    fn create(path: PathBuf, limit: u64) -> io::Result<Self> {
        let file = open_empty(&path)?;
        Ok(Self {
            path,
            file,
            written: 0,
            limit,
        })
    }

    fn write(&mut self, line: &str) -> io::Result<()> {
        if self.written > 0 && self.written + line.len() as u64 > self.limit {
            self.written = 0;
            // On an error, keep the open file and try again a `limit` later.
            let _ = self.start_over();
        }
        self.append(line.as_bytes())
    }

    fn start_over(&mut self) -> io::Result<()> {
        let head = head_of(&self.path, HEAD_BYTES.min(self.limit / 4))?;
        std::fs::rename(&self.path, with_suffix(&self.path, ".earlier"))?;
        self.file = open_empty(&self.path)?;
        self.append(&head)?;
        self.append(
            b"=== the log reached its size limit; the lines before these are in .earlier ===\n",
        )
    }

    fn append(&mut self, bytes: &[u8]) -> io::Result<()> {
        self.file.write_all(bytes)?;
        self.written += bytes.len() as u64;
        self.file.flush()
    }
}

fn open_empty(path: &Path) -> io::Result<File> {
    OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(true)
        .open(path)
}

/// The whole lines in the first `limit` bytes of a file.
fn head_of(path: &Path, limit: u64) -> io::Result<Vec<u8>> {
    let mut head = Vec::new();
    File::open(path)?.take(limit).read_to_end(&mut head)?;
    let end = head
        .iter()
        .rposition(|byte| *byte == b'\n')
        .map_or(0, |at| at + 1);
    head.truncate(end);
    Ok(head)
}

fn with_suffix(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(suffix);
    PathBuf::from(name)
}

static SINK: OnceLock<Sink> = OnceLock::new();

/// Opens (truncating) the log for this run. A fresh file per launch keeps a
/// support copy readable; the previous run is kept alongside as `.1`. A run
/// that outgrows the file keeps its earlier part as `.earlier`.
pub fn init(dir: &Path) -> PathBuf {
    let path = dir.join("ph-win.log");
    let _ = create_dir_all(dir);
    let _ = std::fs::rename(&path, with_suffix(&path, ".1"));

    if let Ok(file) = LogFile::create(path.clone(), MAX_BYTES) {
        let _ = SINK.set(Sink {
            file: Mutex::new(file),
            started: Instant::now(),
        });
    }

    let epoch = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    log(format!("=== ph-win started (unix {epoch}) ==="));
    path
}

/// Appends one timestamped line. Silently does nothing before `init`, so callers
/// never have to care about ordering.
pub fn log(message: impl AsRef<str>) {
    let message = message.as_ref().trim_end();
    let Some(sink) = SINK.get() else {
        println!("[ph-win] {message}");
        return;
    };

    let line = format!(
        "[{:>8.3}s] {message}\n",
        sink.started.elapsed().as_secs_f64()
    );
    println!("[ph-win] {message}");
    if let Ok(mut file) = sink.file.lock() {
        let _ = file.write(&line);
    }
}

/// Lets the page report what it is doing into the same timeline as the shell.
#[tauri::command]
pub fn log_from_webview(level: String, message: String) {
    log(format!("[webview:{level}] {message}"));
}

/// Reads the page's own state back into the log.
///
/// `eval_with_callback` returns a JS value straight to Rust without going
/// through the IPC ACL, so it still reports when `invoke` itself is what is
/// broken — which is exactly the case worth diagnosing. Sampled twice because
/// Connect registers its launch consumer on mount, well after page load.
pub fn probe_webview<R: tauri::Runtime>(window: tauri::WebviewWindow<R>) {
    const SNAPSHOT_JS: &str = r#"JSON.stringify({
        url: location.href,
        launchQueue: typeof window.launchQueue,
        internals: typeof window.__TAURI_INTERNALS__,
        shimLog: window.__phLog ?? null
    })"#;

    for (index, delay) in [(1u8, 4u64), (2, 20)] {
        let window = window.clone();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_secs(delay));
            let result = window.eval_with_callback(SNAPSHOT_JS, move |value| {
                log(format!("webview probe {index}: {value}"));
            });
            if let Err(error) = result {
                log(format!("webview probe {index} failed: {error}"));
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn log_file(name: &str, limit: u64) -> LogFile {
        let dir =
            std::env::temp_dir().join(format!("issueyard-diag-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        create_dir_all(&dir).unwrap();
        LogFile::create(dir.join("ph-win.log"), limit).unwrap()
    }

    fn read(path: &Path) -> String {
        std::fs::read_to_string(path).unwrap()
    }

    #[test]
    fn a_log_under_the_limit_stays_in_one_file() {
        let mut log = log_file("small", 1000);
        for line in ["started\n", "ready\n"] {
            log.write(line).unwrap();
        }
        assert_eq!(read(&log.path), "started\nready\n");
        assert!(!with_suffix(&log.path, ".earlier").exists());
    }

    #[test]
    fn a_long_run_stays_under_the_limit_and_keeps_its_start_and_its_end() {
        let mut log = log_file("long", 1000);
        log.write("started on port 6879\n").unwrap();
        for index in 0..5000 {
            log.write(&format!("line {index}\n")).unwrap();
        }
        let now = read(&log.path);
        let earlier = read(&with_suffix(&log.path, ".earlier"));
        assert!(now.len() <= 1000 && earlier.len() <= 1000);
        assert!(now.starts_with("started on port 6879\n"));
        assert!(now.ends_with("line 4999\n"));

        // No line is lost between the two files.
        let first = now.split(".earlier ===\n").last().unwrap();
        let first: u32 = first.lines().next().unwrap()[5..].parse().unwrap();
        assert!(earlier.ends_with(&format!("line {}\n", first - 1)));
    }
}
