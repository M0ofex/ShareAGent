use crate::types::{
    AgentMode, ChangeSource, CheckpointView, DiffCard, FileNode, GitStatusView, PreviewState,
    ProjectScript, TerminalCard,
};
use base64::Engine as _;
use notify::{Config as NotifyConfig, RecommendedWatcher, RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use similar::{ChangeTag, TextDiff};
use std::collections::HashMap;
use std::fs;
use std::net::TcpListener;
use std::path::{Component, Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex as StdMutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::io::AsyncReadExt;
use tokio::process::Command;
use tokio::sync::mpsc;
use uuid::Uuid;

const MAX_READ_BYTES: u64 = 512 * 1024;
const WATCHER_BASELINE_MAX_BYTES: u64 = 256 * 1024;
const WATCHER_BASELINE_MAX_FILES: usize = 600;
const AGENT_WRITE_SUPPRESS_MS: u64 = 2_500;

const IGNORED_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    "dist",
    ".next",
    ".shareagent",
    "__pycache__",
    ".turbo",
    ".cache",
    "build",
    "coverage",
];

pub type AgentWriteTracker = Arc<StdMutex<HashMap<String, u64>>>;

pub fn new_agent_write_tracker() -> AgentWriteTracker {
    Arc::new(StdMutex::new(HashMap::new()))
}

pub fn mark_agent_write(tracker: &AgentWriteTracker, rel_path: &str) {
    let normalized = rel_path.replace('\\', "/");
    let clean = normalized.trim_start_matches('/');
    if let Ok(mut map) = tracker.lock() {
        let now = now_millis();
        map.retain(|_, ts| now.saturating_sub(*ts) < 30_000);
        map.insert(clean.to_string(), now);
    }
}

pub fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ReadFileOutput {
    pub path: String,
    pub content: String,
    pub sensitive_warning: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PreviewProxyResult {
    pub status: u16,
    pub content_type: String,
    pub body_base64: String,
}

#[derive(Debug, Clone)]
pub struct WriteOutcome {
    pub diff: DiffCard,
    pub checkpoint: CheckpointView,
}

#[derive(Debug, Clone)]
pub struct AutoVerifyOutcome {
    pub passed: bool,
    pub exit_code: Option<i32>,
    pub output: String,
    pub terminal: TerminalCard,
}

#[derive(Debug, Clone)]
pub enum ToolApprovalNeed {
    None,
    Required {
        kind: String,
        title: String,
        detail: String,
        command_or_path: String,
        is_git_destructive: bool,
    },
}

#[derive(Debug, Clone)]
pub struct ToolExecutionOutput {
    pub content: String,
    pub diff: Option<DiffCard>,
    pub checkpoint: Option<CheckpointView>,
    pub terminal: Option<TerminalCard>,
    pub sensitive_warning: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct CheckpointFileEntry {
    rel_path: String,
    previous_content: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct CheckpointBackup {
    id: String,
    step_label: String,
    timestamp: u64,
    source: ChangeSource,
    entries: Vec<CheckpointFileEntry>,
}

pub fn resolve_sandboxed_path(workspace_root: &Path, input_path: &str) -> Result<PathBuf, String> {
    let canon_root = fs::canonicalize(workspace_root)
        .map_err(|e| format!("Workspace root is invalid ({}): {e}", workspace_root.display()))?;

    let trimmed = input_path.trim();
    if trimmed.is_empty() || trimmed == "." {
        return Ok(canon_root);
    }

    let candidate_raw = Path::new(trimmed);
    let joined = if candidate_raw.is_absolute() {
        candidate_raw.to_path_buf()
    } else {
        let stripped = trimmed.trim_start_matches(['/', '\\']);
        canon_root.join(stripped)
    };

    let mut normalized = PathBuf::new();
    for comp in joined.components() {
        match comp {
            Component::Prefix(p) => normalized.push(p.as_os_str()),
            Component::RootDir => normalized.push(comp.as_os_str()),
            Component::CurDir => {}
            Component::Normal(part) => normalized.push(part),
            Component::ParentDir => {
                if !normalized.pop() {
                    return Err("Path escapes workspace root".to_string());
                }
            }
        }
    }

    // Canonicalize the deepest existing ancestor so symlinks cannot escape workspace_root.
    let mut existing = normalized.as_path();
    let mut tail: Vec<std::ffi::OsString> = Vec::new();
    while !existing.exists() {
        if let Some(name) = existing.file_name() {
            tail.push(name.to_os_string());
        }
        existing = existing
            .parent()
            .ok_or_else(|| "Path escapes workspace root".to_string())?;
    }

    let mut resolved = fs::canonicalize(existing)
        .map_err(|e| format!("Failed to resolve path {}: {e}", input_path))?;
    for part in tail.into_iter().rev() {
        resolved.push(part);
    }

    if !resolved.starts_with(&canon_root) {
        return Err(format!(
            "Access denied: '{}' is outside workspace root",
            input_path
        ));
    }

    Ok(resolved)
}

pub fn rel_display_path(workspace_root: &Path, target: &Path) -> String {
    let base = fs::canonicalize(workspace_root).unwrap_or_else(|_| workspace_root.to_path_buf());
    let canon_target = fs::canonicalize(target).unwrap_or_else(|_| target.to_path_buf());
    let rel = canon_target
        .strip_prefix(&base)
        .or_else(|_| target.strip_prefix(workspace_root))
        .unwrap_or(target);
    rel.components()
        .filter_map(|c| match c {
            Component::Normal(s) => Some(s.to_string_lossy().into_owned()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("/")
}

pub fn is_sensitive_path(path: &Path) -> bool {
    let Some(name_os) = path.file_name() else {
        return false;
    };
    let name = name_os.to_string_lossy().to_ascii_lowercase();
    if matches!(
        name.as_str(),
        ".env.example" | ".env.sample" | ".env.template"
    ) {
        return false;
    }
    if name == ".env" || name.starts_with(".env.") {
        return true;
    }
    if name.ends_with(".pem")
        || name.ends_with(".key")
        || name.ends_with(".p12")
        || name.ends_with(".pfx")
    {
        return true;
    }
    matches!(
        name.as_str(),
        "id_rsa"
            | "id_ed25519"
            | "credentials.json"
            | "secrets.json"
            | ".npmrc"
            | ".pypirc"
    )
}

pub fn sensitive_warning_for(path: &Path) -> Option<String> {
    if is_sensitive_path(path) {
        let name = path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| "file".to_string());
        Some(format!(
            "Sensitive file '{name}' may contain secrets or credentials."
        ))
    } else {
        None
    }
}

pub fn is_destructive_git_command(command: &str) -> bool {
    let lower = command.to_ascii_lowercase();
    for segment in lower.split(&[';', '&', '|'][..]) {
        let tokens: Vec<&str> = segment.split_whitespace().collect();
        let Some(git_idx) = tokens.iter().position(|t| *t == "git") else {
            continue;
        };
        let Some(sub) = tokens.get(git_idx + 1) else {
            continue;
        };
        if matches!(
            *sub,
            "push" | "pull" | "reset" | "checkout" | "clean" | "rebase"
        ) {
            return true;
        }
        if tokens[git_idx + 1..]
            .iter()
            .any(|t| *t == "--force" || *t == "-f" || *t == "-d")
        {
            return true;
        }
    }
    false
}

pub fn list_files(workspace_root: &Path, max_depth: usize) -> Result<Vec<FileNode>, String> {
    let canon_root = fs::canonicalize(workspace_root)
        .map_err(|e| format!("Workspace root not accessible: {e}"))?;
    walk_dir(&canon_root, &canon_root, 0, max_depth)
}

fn walk_dir(
    canon_root: &Path,
    dir: &Path,
    depth: usize,
    max_depth: usize,
) -> Result<Vec<FileNode>, String> {
    if depth > max_depth {
        return Ok(Vec::new());
    }
    let entries = fs::read_dir(dir)
        .map_err(|e| format!("Failed reading directory {}: {e}", dir.display()))?;

    let mut nodes = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        let is_dir = ft.is_dir();
        if is_dir && IGNORED_DIRS.contains(&name.as_str()) {
            continue;
        }
        if ft.is_symlink() {
            continue;
        }
        let rel = rel_display_path(canon_root, &path);
        let sensitive = !is_dir && is_sensitive_path(&path);
        let children = if is_dir && depth < max_depth {
            Some(walk_dir(canon_root, &path, depth + 1, max_depth)?)
        } else if is_dir {
            Some(Vec::new())
        } else {
            None
        };
        nodes.push(FileNode {
            name,
            path: rel,
            is_dir,
            children,
            sensitive,
        });
    }

    nodes.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_ascii_lowercase().cmp(&b.name.to_ascii_lowercase()))
    });
    Ok(nodes)
}

pub fn read_file(workspace_root: &Path, rel_path: &str) -> Result<ReadFileOutput, String> {
    let resolved = resolve_sandboxed_path(workspace_root, rel_path)?;
    if !resolved.is_file() {
        return Err(format!("'{}' is not a file", rel_path));
    }
    let meta = fs::metadata(&resolved)
        .map_err(|e| format!("Failed reading metadata for '{}': {e}", rel_path))?;
    if meta.len() > MAX_READ_BYTES {
        return Err(format!(
            "File '{}' exceeds {} KB read limit",
            rel_path,
            MAX_READ_BYTES / 1024
        ));
    }
    let bytes =
        fs::read(&resolved).map_err(|e| format!("Failed reading '{}': {e}", rel_path))?;
    if bytes.contains(&0) {
        return Err(format!("File '{}' appears to be binary", rel_path));
    }
    let content = String::from_utf8_lossy(&bytes).into_owned();
    let display_path = rel_display_path(workspace_root, &resolved);
    let sensitive_warning = sensitive_warning_for(&resolved);
    Ok(ReadFileOutput {
        path: display_path,
        content,
        sensitive_warning,
    })
}

pub fn compute_unified_diff(
    rel_path: &str,
    old_content: &str,
    new_content: &str,
    source: ChangeSource,
) -> DiffCard {
    let diff = TextDiff::from_lines(old_content, new_content);
    let mut additions = 0usize;
    let mut deletions = 0usize;
    for change in diff.iter_all_changes() {
        match change.tag() {
            ChangeTag::Insert => additions += 1,
            ChangeTag::Delete => deletions += 1,
            ChangeTag::Equal => {}
        }
    }
    let unified_diff = diff
        .unified_diff()
        .context_radius(3)
        .header(&format!("a/{rel_path}"), &format!("b/{rel_path}"))
        .to_string();

    DiffCard {
        id: format!("diff-{}", Uuid::new_v4()),
        file_path: rel_path.to_string(),
        unified_diff,
        source,
        additions,
        deletions,
        timestamp: now_millis(),
    }
}

fn should_ignore_watched_rel_path(rel_path: &str) -> bool {
    if rel_path.is_empty() {
        return true;
    }
    let parts: Vec<&str> = rel_path.split('/').collect();
    for part in &parts {
        if IGNORED_DIRS.contains(part) {
            return true;
        }
    }
    let Some(file_name) = parts.last() else {
        return true;
    };
    let lower = file_name.to_ascii_lowercase();
    if lower.ends_with(".tmp")
        || lower.ends_with('~')
        || lower.ends_with(".swp")
        || lower.ends_with(".swo")
        || lower.starts_with(".session.")
        || matches!(lower.as_str(), ".ds_store" | "thumbs.db")
    {
        return true;
    }
    // Avoid broadcasting raw secret values in unified diffs when sensitive files change externally
    is_sensitive_path(Path::new(file_name))
}

fn read_text_for_watcher(path: &Path) -> Option<String> {
    let meta = fs::metadata(path).ok()?;
    if !meta.is_file() || meta.len() > WATCHER_BASELINE_MAX_BYTES {
        return None;
    }
    let bytes = fs::read(path).ok()?;
    if bytes.contains(&0) {
        return None;
    }
    Some(String::from_utf8_lossy(&bytes).into_owned())
}

fn seed_watcher_baseline(
    canon_root: &Path,
    dir: &Path,
    depth: usize,
    cache: &mut HashMap<String, String>,
) {
    if depth > 5 || cache.len() >= WATCHER_BASELINE_MAX_FILES {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        if cache.len() >= WATCHER_BASELINE_MAX_FILES {
            break;
        }
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        if ft.is_symlink() {
            continue;
        }
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();
        if ft.is_dir() {
            if !IGNORED_DIRS.contains(&name.as_str()) {
                seed_watcher_baseline(canon_root, &path, depth + 1, cache);
            }
        } else if ft.is_file() {
            let rel = rel_display_path(canon_root, &path);
            if !should_ignore_watched_rel_path(&rel) {
                if let Some(content) = read_text_for_watcher(&path) {
                    cache.insert(rel, content);
                }
            }
        }
    }
}

pub fn start_workspace_watcher(
    root: PathBuf,
    recent_agent_writes: AgentWriteTracker,
    on_external_change: Arc<dyn Fn(DiffCard, GitStatusView) + Send + Sync>,
) -> Result<RecommendedWatcher, String> {
    let canon_root = fs::canonicalize(&root)
        .map_err(|e| format!("Failed canonicalizing watched workspace {}: {e}", root.display()))?;

    let mut initial_cache = HashMap::new();
    seed_watcher_baseline(&canon_root, &canon_root, 0, &mut initial_cache);
    let baseline = Arc::new(StdMutex::new(initial_cache));

    let root_for_cb = canon_root.clone();
    let mut watcher = RecommendedWatcher::new(
        move |res: notify::Result<notify::Event>| {
            let Ok(event) = res else {
                return;
            };
            if !matches!(
                event.kind,
                notify::EventKind::Create(_)
                    | notify::EventKind::Modify(_)
                    | notify::EventKind::Remove(_)
            ) {
                return;
            }

            for path in &event.paths {
                if !path.starts_with(&root_for_cb) {
                    continue;
                }
                let rel = path
                    .strip_prefix(&root_for_cb)
                    .ok()
                    .map(|p| {
                        p.components()
                            .filter_map(|c| match c {
                                Component::Normal(s) => Some(s.to_string_lossy().into_owned()),
                                _ => None,
                            })
                            .collect::<Vec<_>>()
                            .join("/")
                    })
                    .unwrap_or_default();

                if should_ignore_watched_rel_path(&rel) {
                    continue;
                }

                let suppressed = recent_agent_writes
                    .lock()
                    .ok()
                    .and_then(|map| map.get(&rel).copied())
                    .map(|ts| now_millis().saturating_sub(ts) < AGENT_WRITE_SUPPRESS_MS)
                    .unwrap_or(false);

                let current_opt = if path.exists() {
                    if path.is_dir() {
                        continue;
                    }
                    let Some(txt) = read_text_for_watcher(path) else {
                        continue;
                    };
                    Some(txt)
                } else {
                    None
                };

                let Ok(mut cache_guard) = baseline.lock() else {
                    continue;
                };

                if suppressed {
                    match current_opt {
                        Some(txt) => {
                            cache_guard.insert(rel, txt);
                        }
                        None => {
                            cache_guard.remove(&rel);
                        }
                    }
                    continue;
                }

                let old_content = cache_guard.get(&rel).cloned().unwrap_or_default();
                let new_content = current_opt.clone().unwrap_or_default();
                if old_content == new_content {
                    continue;
                }

                match current_opt {
                    Some(txt) => {
                        cache_guard.insert(rel.clone(), txt);
                    }
                    None => {
                        cache_guard.remove(&rel);
                    }
                }
                drop(cache_guard);

                let diff = compute_unified_diff(
                    &rel,
                    &old_content,
                    &new_content,
                    ChangeSource::ExternalManualEdit,
                );
                let git_status = inspect_git_status(&root_for_cb);
                on_external_change(diff, git_status);
            }
        },
        NotifyConfig::default(),
    )
    .map_err(|e| format!("Failed creating workspace file watcher: {e}"))?;

    watcher
        .watch(&canon_root, RecursiveMode::Recursive)
        .map_err(|e| format!("Failed starting workspace file watcher: {e}"))?;

    Ok(watcher)
}

fn checkpoints_dir(workspace_root: &Path) -> PathBuf {
    workspace_root.join(".shareagent").join("checkpoints")
}

fn save_checkpoint_backup(workspace_root: &Path, backup: &CheckpointBackup) -> Result<(), String> {
    let dir = checkpoints_dir(workspace_root);
    fs::create_dir_all(&dir)
        .map_err(|e| format!("Failed to create checkpoints dir: {e}"))?;
    let file_path = dir.join(format!("{}.json", backup.id));
    let bytes = serde_json::to_vec_pretty(backup)
        .map_err(|e| format!("Failed to serialize checkpoint backup: {e}"))?;
    fs::write(file_path, bytes)
        .map_err(|e| format!("Failed to write checkpoint backup: {e}"))
}

pub fn write_file_with_checkpoint(
    workspace_root: &Path,
    rel_path: &str,
    new_content: &str,
    source: ChangeSource,
    step_label: &str,
) -> Result<WriteOutcome, String> {
    let resolved = resolve_sandboxed_path(workspace_root, rel_path)?;
    let clean_rel = rel_display_path(workspace_root, &resolved);
    let previous_content = if resolved.exists() {
        Some(
            fs::read_to_string(&resolved)
                .map_err(|e| format!("Failed reading existing '{}': {e}", clean_rel))?,
        )
    } else {
        None
    };

    let cp_id = format!("cp-{}", Uuid::new_v4());
    let ts = now_millis();
    let backup = CheckpointBackup {
        id: cp_id.clone(),
        step_label: step_label.to_string(),
        timestamp: ts,
        source,
        entries: vec![CheckpointFileEntry {
            rel_path: clean_rel.clone(),
            previous_content: previous_content.clone(),
        }],
    };
    save_checkpoint_backup(workspace_root, &backup)?;

    if let Some(parent) = resolved.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed creating parent directories for '{}': {e}", clean_rel))?;
    }
    fs::write(&resolved, new_content.as_bytes())
        .map_err(|e| format!("Failed writing '{}': {e}", clean_rel))?;

    let old_str = previous_content.as_deref().unwrap_or("");
    let diff = compute_unified_diff(&clean_rel, old_str, new_content, source);
    let checkpoint = CheckpointView {
        id: cp_id,
        step_label: step_label.to_string(),
        files_touched: vec![clean_rel],
        timestamp: ts,
        source,
    };

    Ok(WriteOutcome { diff, checkpoint })
}

pub fn patch_file_with_checkpoint(
    workspace_root: &Path,
    rel_path: &str,
    search: &str,
    replace: &str,
    source: ChangeSource,
    step_label: &str,
) -> Result<WriteOutcome, String> {
    if search.is_empty() {
        return Err("patch_file 'search' string must not be empty".to_string());
    }
    let resolved = resolve_sandboxed_path(workspace_root, rel_path)?;
    let existing = fs::read_to_string(&resolved)
        .map_err(|e| format!("Failed reading '{}' for patch: {e}", rel_path))?;
    if !existing.contains(search) {
        return Err(format!(
            "Target search block was not found in '{}'",
            rel_path
        ));
    }
    let updated = existing.replacen(search, replace, 1);
    write_file_with_checkpoint(workspace_root, rel_path, &updated, source, step_label)
}

pub fn undo_last_checkpoint(
    workspace_root: &Path,
    checkpoints: &mut Vec<CheckpointView>,
) -> Result<Option<(CheckpointView, Vec<DiffCard>)>, String> {
    let Some(last) = checkpoints.pop() else {
        return Ok(None);
    };
    let backup_path = checkpoints_dir(workspace_root).join(format!("{}.json", last.id));
    if !backup_path.exists() {
        return Err(format!(
            "Checkpoint backup '{}' is no longer available on disk",
            last.id
        ));
    }
    let bytes = fs::read(&backup_path)
        .map_err(|e| format!("Failed reading checkpoint backup: {e}"))?;
    let backup: CheckpointBackup = serde_json::from_slice(&bytes)
        .map_err(|e| format!("Failed parsing checkpoint backup: {e}"))?;

    let mut rollback_diffs = Vec::new();
    for entry in &backup.entries {
        let resolved = resolve_sandboxed_path(workspace_root, &entry.rel_path)?;
        let current = fs::read_to_string(&resolved).unwrap_or_default();
        match &entry.previous_content {
            Some(prev) => {
                if let Some(parent) = resolved.parent() {
                    let _ = fs::create_dir_all(parent);
                }
                fs::write(&resolved, prev.as_bytes())
                    .map_err(|e| format!("Failed restoring '{}': {e}", entry.rel_path))?;
                rollback_diffs.push(compute_unified_diff(
                    &entry.rel_path,
                    &current,
                    prev,
                    ChangeSource::AgentPrompt,
                ));
            }
            None => {
                if resolved.exists() {
                    fs::remove_file(&resolved)
                        .map_err(|e| format!("Failed removing '{}': {e}", entry.rel_path))?;
                }
                rollback_diffs.push(compute_unified_diff(
                    &entry.rel_path,
                    &current,
                    "",
                    ChangeSource::AgentPrompt,
                ));
            }
        }
    }

    let _ = fs::remove_file(&backup_path);
    Ok(Some((last, rollback_diffs)))
}

pub fn inspect_git_status(workspace_root: &Path) -> GitStatusView {
    let run_git = |args: &[&str]| -> Option<String> {
        let mut cmd = std::process::Command::new("git");
        cmd.args(args).current_dir(workspace_root);
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        let out = cmd.output().ok()?;
        if !out.status.success() {
            return None;
        }
        Some(String::from_utf8_lossy(&out.stdout).trim().to_string())
    };

    let Some(inside) = run_git(&["rev-parse", "--is-inside-work-tree"]) else {
        return GitStatusView::default();
    };
    if inside != "true" {
        return GitStatusView::default();
    }

    let branch = run_git(&["rev-parse", "--abbrev-ref", "HEAD"])
        .unwrap_or_else(|| "HEAD".to_string());
    let last_commit = run_git(&["log", "-1", "--oneline"]).unwrap_or_default();
    let porcelain = run_git(&["status", "--porcelain"]).unwrap_or_default();

    let mut dirty_files = 0usize;
    let mut has_untracked_secrets = false;
    for line in porcelain.lines() {
        if line.trim().is_empty() {
            continue;
        }
        dirty_files += 1;
        if line.len() > 3 {
            let file_part = line[3..].trim().trim_matches('"');
            if is_sensitive_path(Path::new(file_part)) {
                has_untracked_secrets = true;
            }
        }
    }

    GitStatusView {
        is_repo: true,
        branch,
        dirty_files,
        last_commit,
        has_untracked_secrets,
    }
}

pub fn pick_free_local_port() -> Option<u16> {
    TcpListener::bind("127.0.0.1:0")
        .ok()
        .and_then(|listener| listener.local_addr().ok())
        .map(|addr| addr.port())
}

pub fn list_project_scripts(workspace_root: &Path) -> Vec<ProjectScript> {
    let mut scripts = Vec::new();
    let pkg_path = workspace_root.join("package.json");
    if let Ok(raw) = fs::read_to_string(&pkg_path) {
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) {
            if let Some(obj) = val.get("scripts").and_then(|s| s.as_object()) {
                let mut npm_scripts: Vec<ProjectScript> = obj
                    .iter()
                    .filter(|(name, cmd)| !name.trim().is_empty() && cmd.as_str().is_some())
                    .map(|(name, _)| ProjectScript {
                        name: name.clone(),
                        command: format!("npm run {name}"),
                    })
                    .collect();
                npm_scripts.sort_by(|a, b| a.name.cmp(&b.name));
                scripts.extend(npm_scripts);
            }
        }
    }

    if workspace_root.join("Cargo.toml").is_file() {
        scripts.push(ProjectScript {
            name: "cargo check".to_string(),
            command: "cargo check".to_string(),
        });
        scripts.push(ProjectScript {
            name: "cargo test".to_string(),
            command: "cargo test".to_string(),
        });
    }

    scripts
}

pub fn configure_preview(
    local_port: Option<u16>,
    auto_verify_cmd: Option<String>,
) -> PreviewState {
    let clean_cmd = auto_verify_cmd
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    match local_port {
        Some(0) => PreviewState {
            running: false,
            local_port: None,
            url: None,
            auto_verify_cmd: clean_cmd,
        },
        Some(port) => PreviewState {
            running: true,
            local_port: Some(port),
            url: Some(format!("http://127.0.0.1:{port}")),
            auto_verify_cmd: clean_cmd,
        },
        None => match pick_free_local_port() {
            Some(port) => PreviewState {
                running: true,
                local_port: Some(port),
                url: Some(format!("http://127.0.0.1:{port}")),
                auto_verify_cmd: clean_cmd,
            },
            None => PreviewState {
                running: false,
                local_port: None,
                url: None,
                auto_verify_cmd: clean_cmd,
            },
        },
    }
}

pub async fn fetch_preview_proxy(
    port: u16,
    req_path: &str,
) -> Result<PreviewProxyResult, String> {
    if port == 0 {
        return Err("Preview port is not configured".to_string());
    }
    let clean_path = if req_path.trim().is_empty() {
        "/".to_string()
    } else if req_path.starts_with('/') {
        req_path.to_string()
    } else if req_path.contains("://") {
        return Err("Preview proxy only forwards relative paths on localhost".to_string());
    } else {
        format!("/{}", req_path)
    };

    let url = format!("http://127.0.0.1:{port}{clean_path}");
    static PREVIEW_CLIENT: std::sync::OnceLock<reqwest::Client> = std::sync::OnceLock::new();
    let client = PREVIEW_CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .timeout(Duration::from_secs(10))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new())
    });

    let resp = client
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("Failed connecting to local preview at {url}: {e}"))?;

    let status = resp.status().as_u16();
    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("text/html; charset=utf-8")
        .to_string();

    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("Failed reading preview body: {e}"))?;
    let body_base64 = base64::engine::general_purpose::STANDARD.encode(&bytes);

    Ok(PreviewProxyResult {
        status,
        content_type,
        body_base64,
    })
}

pub async fn run_command_streaming<F>(
    workspace_root: &Path,
    command_str: &str,
    terminal_id: Option<String>,
    mut on_chunk: F,
) -> Result<TerminalCard, String>
where
    F: FnMut(&str, Option<i32>, &str) + Send,
{
    let clean_cmd = command_str.trim();
    if clean_cmd.is_empty() {
        return Err("run_command cannot run an empty command".to_string());
    }

    let destructive = is_destructive_git_command(clean_cmd);
    let term_id = terminal_id.unwrap_or_else(|| format!("term-{}", Uuid::new_v4()));

    let mut cmd = if cfg!(target_os = "windows") {
        let mut c = Command::new("cmd");
        c.args(["/C", clean_cmd]);
        #[cfg(target_os = "windows")]
        c.creation_flags(0x08000000);
        c
    } else {
        let mut c = Command::new("sh");
        c.args(["-c", clean_cmd]);
        c
    };
    cmd.current_dir(workspace_root)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed launching command '{clean_cmd}': {e}"))?;

    let (tx, mut rx) = mpsc::unbounded_channel::<String>();

    if let Some(mut stdout) = child.stdout.take() {
        let tx_out = tx.clone();
        tokio::spawn(async move {
            let mut buf = [0u8; 2048];
            while let Ok(n) = stdout.read(&mut buf).await {
                if n == 0 {
                    break;
                }
                let text = String::from_utf8_lossy(&buf[..n]).into_owned();
                if tx_out.send(text).is_err() {
                    break;
                }
            }
        });
    }

    if let Some(mut stderr) = child.stderr.take() {
        let tx_err = tx.clone();
        tokio::spawn(async move {
            let mut buf = [0u8; 2048];
            while let Ok(n) = stderr.read(&mut buf).await {
                if n == 0 {
                    break;
                }
                let text = String::from_utf8_lossy(&buf[..n]).into_owned();
                if tx_err.send(text).is_err() {
                    break;
                }
            }
        });
    }
    drop(tx);

    let mut combined = String::new();
    let mut truncated = false;

    let stream_collect = async {
        while let Some(chunk) = rx.recv().await {
            if !truncated {
                if combined.len() + chunk.len() <= 16_000 {
                    combined.push_str(&chunk);
                    on_chunk(&chunk, None, "running");
                } else {
                    let remaining = 16_000usize.saturating_sub(combined.len());
                    if remaining > 0 {
                        let part: String = chunk
                            .char_indices()
                            .take_while(|(idx, _)| *idx < remaining)
                            .map(|(_, ch)| ch)
                            .collect();
                        combined.push_str(&part);
                    }
                    let suffix = "\n...[output truncated]";
                    combined.push_str(suffix);
                    truncated = true;
                    on_chunk(suffix, None, "running");
                }
            }
        }
        child.wait().await
    };

    let wait_status = tokio::time::timeout(Duration::from_secs(60), stream_collect)
        .await
        .map_err(|_| {
            on_chunk("\n[Command timed out after 60s]", None, "failed");
            "Command timed out after 60 seconds".to_string()
        })?
        .map_err(|e| format!("Failed awaiting command completion: {e}"))?;

    let code = wait_status.code();
    let status = if wait_status.success() {
        "completed".to_string()
    } else {
        "failed".to_string()
    };

    on_chunk("", code, &status);

    Ok(TerminalCard {
        id: term_id,
        command: clean_cmd.to_string(),
        output: combined,
        exit_code: code,
        status,
        is_git_destructive: destructive,
    })
}

pub async fn run_auto_verify(
    workspace_root: &Path,
    command_str: &str,
) -> Result<AutoVerifyOutcome, String> {
    let terminal = run_command_streaming(workspace_root, command_str, None, |_, _, _| {}).await?;
    let passed = terminal.exit_code == Some(0);
    let exit_code = terminal.exit_code;
    let output = terminal.output.clone();
    Ok(AutoVerifyOutcome {
        passed,
        exit_code,
        output,
        terminal,
    })
}

pub fn tool_definitions(mode: AgentMode) -> serde_json::Value {
    let mut tools = vec![
        serde_json::json!({
            "type": "function",
            "function": {
                "name": "list_files",
                "description": "List files and directories inside the workspace.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "max_depth": { "type": "integer", "description": "Optional directory depth (default 4)" }
                    }
                }
            }
        }),
        serde_json::json!({
            "type": "function",
            "function": {
                "name": "read_file",
                "description": "Read a UTF-8 text file inside the workspace.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": { "type": "string", "description": "Relative file path inside workspace" }
                    },
                    "required": ["path"]
                }
            }
        }),
    ];

    if mode == AgentMode::Build {
        tools.extend([
            serde_json::json!({
                "type": "function",
                "function": {
                    "name": "write_file",
                    "description": "Create or overwrite a file inside the workspace with automatic checkpointing.",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "path": { "type": "string" },
                            "content": { "type": "string" }
                        },
                        "required": ["path", "content"]
                    }
                }
            }),
            serde_json::json!({
                "type": "function",
                "function": {
                    "name": "patch_file",
                    "description": "Replace an exact search snippet in a workspace file with automatic checkpointing.",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "path": { "type": "string" },
                            "search": { "type": "string" },
                            "replace": { "type": "string" }
                        },
                        "required": ["path", "search", "replace"]
                    }
                }
            }),
            serde_json::json!({
                "type": "function",
                "function": {
                    "name": "run_command",
                    "description": "Execute a shell command in the workspace root (requires Host approval).",
                    "parameters": {
                        "type": "object",
                        "properties": {
                            "command": { "type": "string" }
                        },
                        "required": ["command"]
                    }
                }
            }),
        ]);
    }

    serde_json::Value::Array(tools)
}

pub fn check_tool_approval(
    mode: AgentMode,
    tool_name: &str,
    args: &serde_json::Value,
) -> Result<ToolApprovalNeed, String> {
    if mode == AgentMode::Plan && !matches!(tool_name, "list_files" | "read_file") {
        return Err(format!(
            "Tool '{tool_name}' is blocked in Plan mode. Switch to Build mode to modify files or run commands."
        ));
    }

    match tool_name {
        "run_command" => {
            let cmd = args
                .get("command")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            if cmd.is_empty() {
                return Err("run_command requires a non-empty 'command'".to_string());
            }
            let destructive = is_destructive_git_command(cmd);
            Ok(ToolApprovalNeed::Required {
                kind: if destructive {
                    "git_destructive".to_string()
                } else {
                    "run_command".to_string()
                },
                title: if destructive {
                    "Destructive Git Command Approval".to_string()
                } else {
                    "Terminal Command Approval".to_string()
                },
                detail: if destructive {
                    "This command performs a potentially destructive or remote Git action.".to_string()
                } else {
                    "Allow agent to run this command inside the workspace?".to_string()
                },
                command_or_path: cmd.to_string(),
                is_git_destructive: destructive,
            })
        }
        "write_file" | "patch_file" | "read_file" => {
            let path_str = args.get("path").and_then(|v| v.as_str()).unwrap_or("");
            if is_sensitive_path(Path::new(path_str)) {
                let verb = if tool_name == "read_file" { "read" } else { "modify" };
                Ok(ToolApprovalNeed::Required {
                    kind: "sensitive_file".to_string(),
                    title: if tool_name == "read_file" {
                        "Sensitive File Read".to_string()
                    } else {
                        "Sensitive File Modification".to_string()
                    },
                    detail: format!("Allow agent to {verb} sensitive file '{path_str}'?"),
                    command_or_path: path_str.to_string(),
                    is_git_destructive: false,
                })
            } else {
                Ok(ToolApprovalNeed::None)
            }
        }
        _ => Ok(ToolApprovalNeed::None),
    }
}

pub async fn execute_tool(
    workspace_root: &Path,
    mode: AgentMode,
    tool_name: &str,
    args: &serde_json::Value,
    source: ChangeSource,
) -> Result<ToolExecutionOutput, String> {
    if mode == AgentMode::Plan && !matches!(tool_name, "list_files" | "read_file") {
        return Err(format!("Tool '{tool_name}' is not permitted in Plan mode"));
    }

    match tool_name {
        "list_files" => {
            let depth = args
                .get("max_depth")
                .and_then(|v| v.as_u64())
                .map(|d| (d as usize).min(6))
                .unwrap_or(4);
            let tree = list_files(workspace_root, depth)?;
            let summary = serde_json::to_string_pretty(&tree)
                .map_err(|e| format!("Failed serializing file list: {e}"))?;
            Ok(ToolExecutionOutput {
                content: summary,
                diff: None,
                checkpoint: None,
                terminal: None,
                sensitive_warning: None,
            })
        }
        "read_file" => {
            let path = args
                .get("path")
                .and_then(|v| v.as_str())
                .ok_or_else(|| "read_file missing 'path' argument".to_string())?;
            let out = read_file(workspace_root, path)?;
            Ok(ToolExecutionOutput {
                content: out.content,
                diff: None,
                checkpoint: None,
                terminal: None,
                sensitive_warning: out.sensitive_warning,
            })
        }
        "write_file" => {
            let path = args
                .get("path")
                .and_then(|v| v.as_str())
                .ok_or_else(|| "write_file missing 'path' argument".to_string())?;
            let content = args
                .get("content")
                .and_then(|v| v.as_str())
                .ok_or_else(|| "write_file missing 'content' argument".to_string())?;
            let outcome = write_file_with_checkpoint(
                workspace_root,
                path,
                content,
                source,
                &format!("Write {path}"),
            )?;
            Ok(ToolExecutionOutput {
                content: format!(
                    "Wrote {} (+{} / -{})",
                    outcome.diff.file_path, outcome.diff.additions, outcome.diff.deletions
                ),
                sensitive_warning: sensitive_warning_for(Path::new(path)),
                diff: Some(outcome.diff),
                checkpoint: Some(outcome.checkpoint),
                terminal: None,
            })
        }
        "patch_file" => {
            let path = args
                .get("path")
                .and_then(|v| v.as_str())
                .ok_or_else(|| "patch_file missing 'path' argument".to_string())?;
            let search = args
                .get("search")
                .and_then(|v| v.as_str())
                .ok_or_else(|| "patch_file missing 'search' argument".to_string())?;
            let replace = args
                .get("replace")
                .and_then(|v| v.as_str())
                .ok_or_else(|| "patch_file missing 'replace' argument".to_string())?;
            let outcome = patch_file_with_checkpoint(
                workspace_root,
                path,
                search,
                replace,
                source,
                &format!("Patch {path}"),
            )?;
            Ok(ToolExecutionOutput {
                content: format!(
                    "Patched {} (+{} / -{})",
                    outcome.diff.file_path, outcome.diff.additions, outcome.diff.deletions
                ),
                sensitive_warning: sensitive_warning_for(Path::new(path)),
                diff: Some(outcome.diff),
                checkpoint: Some(outcome.checkpoint),
                terminal: None,
            })
        }
        "run_command" => {
            let command_str = args
                .get("command")
                .and_then(|v| v.as_str())
                .ok_or_else(|| "run_command missing 'command' argument".to_string())?;
            let term =
                run_command_streaming(workspace_root, command_str, None, |_, _, _| {}).await?;
            let content = format!(
                "Exit code: {}\n{}",
                term.exit_code
                    .map(|c| c.to_string())
                    .unwrap_or_else(|| "terminated".to_string()),
                term.output
            );
            Ok(ToolExecutionOutput {
                content,
                diff: None,
                checkpoint: None,
                terminal: Some(term),
                sensitive_warning: None,
            })
        }
        other => Err(format!("Unknown tool '{other}'")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_path_traversal_and_flags_sensitive_files() {
        let root = std::env::temp_dir().join(format!("shareagent_ws_test_{}", Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();

        assert!(resolve_sandboxed_path(&root, "../../outside.txt").is_err());
        assert!(resolve_sandboxed_path(&root, "src/main.ts").is_ok());

        assert!(is_sensitive_path(Path::new(".env")));
        assert!(is_sensitive_path(Path::new(".env.local")));
        assert!(!is_sensitive_path(Path::new(".env.example")));
        assert!(is_destructive_git_command("git push --force origin main"));
        assert!(!is_destructive_git_command("git status"));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn writes_checkpoints_and_undoes_cleanly() {
        let root = std::env::temp_dir().join(format!("shareagent_cp_test_{}", Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();

        let mut checkpoints = Vec::new();
        let w1 = write_file_with_checkpoint(
            &root,
            "src/hello.ts",
            "export const x = 1;\n",
            ChangeSource::AgentPrompt,
            "Create hello.ts",
        )
        .unwrap();
        checkpoints.push(w1.checkpoint);
        assert_eq!(w1.diff.additions, 1);
        assert!(root.join("src/hello.ts").exists());

        let w2 = patch_file_with_checkpoint(
            &root,
            "src/hello.ts",
            "const x = 1;",
            "const x = 42;",
            ChangeSource::AutoVerifyFix,
            "Update x",
        )
        .unwrap();
        checkpoints.push(w2.checkpoint);
        assert_eq!(
            fs::read_to_string(root.join("src/hello.ts")).unwrap(),
            "export const x = 42;\n"
        );

        undo_last_checkpoint(&root, &mut checkpoints).unwrap();
        assert_eq!(
            fs::read_to_string(root.join("src/hello.ts")).unwrap(),
            "export const x = 1;\n"
        );

        undo_last_checkpoint(&root, &mut checkpoints).unwrap();
        assert!(!root.join("src/hello.ts").exists());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn configure_preview_auto_selects_free_port_when_none() {
        let preview = configure_preview(None, Some("cargo check".to_string()));
        assert!(preview.running);
        let port = preview.local_port.expect("expected auto-selected port");
        assert!(port > 0);
        assert_eq!(preview.url, Some(format!("http://127.0.0.1:{port}")));
        assert_eq!(preview.auto_verify_cmd.as_deref(), Some("cargo check"));

        let stopped = configure_preview(Some(0), None);
        assert!(!stopped.running);
        assert!(stopped.local_port.is_none());
    }

    #[tokio::test]
    async fn streams_command_chunks_and_runs_auto_verify() {
        let root = std::env::temp_dir().join(format!("shareagent_cmd_test_{}", Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();

        let mut chunks = Vec::new();
        let term = run_command_streaming(
            &root,
            "echo shareagent_stream_ok",
            Some("term-test-1".to_string()),
            |chunk, _code, _status| {
                if !chunk.is_empty() {
                    chunks.push(chunk.to_string());
                }
            },
        )
        .await
        .unwrap();

        assert_eq!(term.id, "term-test-1");
        assert_eq!(term.exit_code, Some(0));
        assert!(term.output.contains("shareagent_stream_ok"));
        assert!(!chunks.is_empty());

        let ok_verify = run_auto_verify(&root, "echo verify_ok").await.unwrap();
        assert!(ok_verify.passed);

        let fail_verify = run_auto_verify(&root, "exit 2").await.unwrap();
        assert!(!fail_verify.passed);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn watcher_emits_external_manual_edit_and_suppresses_agent_writes() {
        let root = std::env::temp_dir().join(format!("shareagent_watch_test_{}", Uuid::new_v4()));
        fs::create_dir_all(root.join("src")).unwrap();
        fs::write(root.join("src/manual.ts"), "const a = 1;\n").unwrap();
        fs::write(root.join("src/agent.ts"), "const b = 1;\n").unwrap();

        let tracker = new_agent_write_tracker();
        let recorded: Arc<StdMutex<Vec<DiffCard>>> = Arc::new(StdMutex::new(Vec::new()));
        let recorded_cb = recorded.clone();

        let _watcher = start_workspace_watcher(
            root.clone(),
            tracker.clone(),
            Arc::new(move |diff, _git| {
                if let Ok(mut list) = recorded_cb.lock() {
                    list.push(diff);
                }
            }),
        )
        .unwrap();

        // Mark agent write before modifying src/agent.ts -> must be suppressed
        mark_agent_write(&tracker, "src/agent.ts");
        fs::write(root.join("src/agent.ts"), "const b = 2;\n").unwrap();

        // External edit on src/manual.ts -> must emit ExternalManualEdit
        fs::write(root.join("src/manual.ts"), "const a = 99;\n").unwrap();

        let mut found_manual = false;
        for _ in 0..30 {
            std::thread::sleep(Duration::from_millis(50));
            if let Ok(list) = recorded.lock() {
                if list.iter().any(|d| d.file_path == "src/manual.ts") {
                    found_manual = true;
                    assert!(
                        !list.iter().any(|d| d.file_path == "src/agent.ts"),
                        "Agent write should have been suppressed"
                    );
                    assert_eq!(list[0].source, ChangeSource::ExternalManualEdit);
                    break;
                }
            }
        }
        assert!(found_manual, "Expected watcher to capture src/manual.ts edit");

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn lists_project_scripts_from_package_json_and_cargo_toml() {
        let root = std::env::temp_dir().join(format!("shareagent_scripts_test_{}", Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap();
        fs::write(
            root.join("package.json"),
            r#"{"name":"demo","scripts":{"test":"vitest","dev":"vite"}}"#,
        )
        .unwrap();
        fs::write(root.join("Cargo.toml"), "[package]\nname=\"demo\"\n").unwrap();

        let scripts = list_project_scripts(&root);
        let names: Vec<&str> = scripts.iter().map(|s| s.name.as_str()).collect();
        assert_eq!(names, vec!["dev", "test", "cargo check", "cargo test"]);
        assert_eq!(scripts[0].command, "npm run dev");

        let _ = fs::remove_dir_all(&root);
    }
}
