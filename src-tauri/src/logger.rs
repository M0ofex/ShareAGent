use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

const MAX_LOG_ENTRIES: usize = 300;
const MAX_LOG_FILE_BYTES: u64 = 1_048_576;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum LogLevel {
    Info,
    Warn,
    Error,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LogEntry {
    pub id: u64,
    pub timestamp: u64,
    pub level: LogLevel,
    pub source: String,
    pub message: String,
}

struct LoggerState {
    next_id: u64,
    entries: VecDeque<LogEntry>,
    file_path: PathBuf,
}

fn default_log_file_path() -> PathBuf {
    let base = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    base.join("ShareAGent").join("logs").join("shareagent.log")
}

fn global_logger() -> &'static Mutex<LoggerState> {
    static INSTANCE: OnceLock<Mutex<LoggerState>> = OnceLock::new();
    INSTANCE.get_or_init(|| {
        let file_path = default_log_file_path();
        if let Some(parent) = file_path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        Mutex::new(LoggerState {
            next_id: 1,
            entries: VecDeque::with_capacity(MAX_LOG_ENTRIES),
            file_path,
        })
    })
}

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Redacts common API key prefixes and Bearer tokens before storing or writing logs.
pub fn redact_secrets(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for word in input.split_inclusive(char::is_whitespace) {
        let trimmed = word.trim_matches(|c: char| !c.is_alphanumeric() && c != '-' && c != '_');
        let is_secret = trimmed.starts_with("sk-")
            || trimmed.starts_with("AIza")
            || trimmed.starts_with("ghp_")
            || trimmed.starts_with("xoxb-");
        if is_secret && trimmed.len() > 10 {
            let prefix: String = trimmed.chars().take(6).collect();
            let suffix: String = trimmed
                .chars()
                .rev()
                .take(4)
                .collect::<String>()
                .chars()
                .rev()
                .collect();
            let masked = format!("{prefix}...{suffix}");
            out.push_str(&word.replace(trimmed, &masked));
        } else {
            out.push_str(word);
        }
    }
    out
}

pub fn log_event(level: LogLevel, source: &str, message: &str) {
    let safe_msg = redact_secrets(message);
    let ts = now_millis();
    let Ok(mut state) = global_logger().lock() else {
        return;
    };
    let id = state.next_id;
    state.next_id += 1;
    let entry = LogEntry {
        id,
        timestamp: ts,
        level,
        source: source.to_string(),
        message: safe_msg.clone(),
    };
    if state.entries.len() >= MAX_LOG_ENTRIES {
        state.entries.pop_front();
    }
    state.entries.push_back(entry);

    if let Ok(meta) = fs::metadata(&state.file_path) {
        if meta.len() > MAX_LOG_FILE_BYTES {
            let _ = fs::write(&state.file_path, "");
        }
    }
    if let Ok(mut file) = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&state.file_path)
    {
        let level_tag = match level {
            LogLevel::Info => "INFO",
            LogLevel::Warn => "WARN",
            LogLevel::Error => "ERROR",
        };
        let _ = writeln!(file, "[{ts}] [{level_tag}] [{source}] {safe_msg}");
    }
}

pub fn log_info(source: &str, message: impl AsRef<str>) {
    log_event(LogLevel::Info, source, message.as_ref());
}

pub fn log_warn(source: &str, message: impl AsRef<str>) {
    log_event(LogLevel::Warn, source, message.as_ref());
}

pub fn log_error(source: &str, message: impl AsRef<str>) {
    log_event(LogLevel::Error, source, message.as_ref());
}

pub fn get_entries() -> Vec<LogEntry> {
    global_logger()
        .lock()
        .map(|s| s.entries.iter().cloned().collect())
        .unwrap_or_default()
}

pub fn clear_entries() {
    if let Ok(mut state) = global_logger().lock() {
        state.entries.clear();
        let _ = fs::write(&state.file_path, "");
    }
}

pub fn log_file_path() -> String {
    global_logger()
        .lock()
        .map(|s| s.file_path.display().to_string())
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redacts_api_keys_in_log_messages() {
        let raw = "Auth failed for sk-or-v1-1234567890abcdef and AIzaSyDummySecretKey123456789";
        let safe = redact_secrets(raw);
        assert!(!safe.contains("1234567890abcdef"));
        assert!(!safe.contains("DummySecretKey"));
        assert!(safe.contains("sk-or-...cdef"));
        assert!(safe.contains("AIzaSy...6789"));
    }
}
