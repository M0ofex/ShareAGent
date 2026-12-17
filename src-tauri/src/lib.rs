pub mod agent;
pub mod logger;
pub mod persistence;
pub mod pool;
pub mod transport;
pub mod types;
pub mod workspace;

use crate::agent::AppState;
use crate::transport::WsHub;
use crate::types::{
    AgentMode, CheckpointView, ClientAction, FileNode, PeerRole, PreviewState, ProviderSlotInput,
    ProviderSlotView, RoomEvent, SessionSnapshot,
};
use crate::workspace::{PreviewProxyResult, ReadFileOutput};
use std::sync::Arc;
use tauri::{Emitter, Manager, State};

#[tauri::command]
async fn get_snapshot(state: State<'_, AppState>) -> Result<SessionSnapshot, String> {
    Ok(state.get_snapshot().await)
}

#[tauri::command]
async fn create_tab(
    state: State<'_, AppState>,
    title: Option<String>,
) -> Result<SessionSnapshot, String> {
    state.create_tab(title).await
}

#[tauri::command]
async fn switch_tab(
    state: State<'_, AppState>,
    tab_id: String,
) -> Result<SessionSnapshot, String> {
    state.switch_tab(tab_id).await
}

#[tauri::command]
async fn close_tab(
    state: State<'_, AppState>,
    tab_id: String,
) -> Result<SessionSnapshot, String> {
    state.close_tab(tab_id).await
}

#[tauri::command]
async fn set_workspace(
    state: State<'_, AppState>,
    path: String,
) -> Result<SessionSnapshot, String> {
    state.set_workspace(path).await
}

#[tauri::command]
async fn send_prompt(
    state: State<'_, AppState>,
    content: String,
    author_label: Option<String>,
    attachments: Option<Vec<String>>,
) -> Result<(), String> {
    let label = author_label
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Host".to_string());
    state
        .send_prompt(
            PeerRole::Host,
            label,
            content,
            attachments.unwrap_or_default(),
        )
        .await
}

#[tauri::command]
async fn run_quick_script(
    state: State<'_, AppState>,
    name: String,
    command: String,
) -> Result<(), String> {
    state.run_quick_script(name, command).await
}

#[tauri::command]
async fn set_mode(state: State<'_, AppState>, mode: AgentMode) -> Result<(), String> {
    state.set_mode(mode).await
}

#[tauri::command]
async fn stop_generation(state: State<'_, AppState>) -> Result<(), String> {
    state.stop_generation().await
}

#[tauri::command]
async fn retry_last_step(state: State<'_, AppState>) -> Result<(), String> {
    state.retry_last_step().await
}

#[tauri::command]
async fn compact_context(state: State<'_, AppState>) -> Result<(), String> {
    state.compact_context().await
}

#[tauri::command]
async fn undo_last_checkpoint(
    state: State<'_, AppState>,
) -> Result<Option<CheckpointView>, String> {
    state.undo_last_checkpoint().await
}

#[tauri::command]
async fn resolve_approval(
    state: State<'_, AppState>,
    approval_id: String,
    approved: bool,
) -> Result<(), String> {
    state.resolve_approval(approval_id, approved).await
}

#[tauri::command]
async fn upsert_provider_slot(
    state: State<'_, AppState>,
    input: ProviderSlotInput,
) -> Result<ProviderSlotView, String> {
    state.upsert_provider_slot(input).await
}

#[tauri::command]
async fn remove_provider_slot(
    state: State<'_, AppState>,
    slot_id: String,
) -> Result<(), String> {
    state.remove_provider_slot(slot_id).await
}

#[tauri::command]
async fn switch_provider_slot(
    state: State<'_, AppState>,
    slot_id: String,
) -> Result<(), String> {
    state.switch_provider_slot(slot_id).await
}

#[tauri::command]
async fn test_provider_slot(
    state: State<'_, AppState>,
    slot_id: String,
) -> Result<String, String> {
    state.test_provider_slot(slot_id).await
}

#[tauri::command]
async fn list_provider_models(
    state: State<'_, AppState>,
    base_url: String,
    api_key: String,
    provider_type: crate::types::ProviderType,
    slot_id: Option<String>,
) -> Result<Vec<crate::pool::RemoteModelOption>, String> {
    state
        .list_provider_models(base_url, api_key, provider_type, slot_id)
        .await
}

#[tauri::command]
async fn list_workspace_files(state: State<'_, AppState>) -> Result<Vec<FileNode>, String> {
    state.list_workspace_files().await
}

#[tauri::command]
async fn read_workspace_file(
    state: State<'_, AppState>,
    path: String,
) -> Result<ReadFileOutput, String> {
    state.read_workspace_file(path).await
}

#[tauri::command]
async fn configure_preview(
    state: State<'_, AppState>,
    local_port: Option<u16>,
    auto_verify_cmd: Option<String>,
) -> Result<PreviewState, String> {
    state.configure_preview(local_port, auto_verify_cmd).await
}

#[tauri::command]
async fn fetch_preview_proxy(
    state: State<'_, AppState>,
    path: Option<String>,
) -> Result<PreviewProxyResult, String> {
    state
        .fetch_preview_proxy(path.unwrap_or_else(|| "/".to_string()))
        .await
}

#[tauri::command]
async fn start_ws_host(
    state: State<'_, AppState>,
    ws_hub: State<'_, WsHub>,
    port: Option<u16>,
) -> Result<String, String> {
    ws_hub
        .start(state.inner().clone(), port.unwrap_or(4173))
        .await
}

#[tauri::command]
async fn stop_ws_host(
    state: State<'_, AppState>,
    ws_hub: State<'_, WsHub>,
) -> Result<(), String> {
    ws_hub.stop(state.inner()).await
}

#[tauri::command]
async fn handle_guest_action(
    state: State<'_, AppState>,
    action: ClientAction,
) -> Result<Option<RoomEvent>, String> {
    crate::transport::dispatch_client_action(state.inner(), action).await
}

#[tauri::command]
async fn get_app_logs() -> Result<Vec<crate::logger::LogEntry>, String> {
    Ok(crate::logger::get_entries())
}

#[tauri::command]
async fn clear_app_logs() -> Result<(), String> {
    crate::logger::clear_entries();
    Ok(())
}

#[tauri::command]
async fn get_log_file_path() -> Result<String, String> {
    Ok(crate::logger::log_file_path())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .setup(|app| {
            let handle = app.handle().clone();
            let sink: Arc<dyn Fn(RoomEvent) + Send + Sync> = Arc::new(move |event: RoomEvent| {
                let _ = handle.emit("room-event", &event);
            });
            let app_state = AppState::new(sink);
            let ws_hub = WsHub::new();
            app.manage(app_state);
            app.manage(ws_hub);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_snapshot,
            create_tab,
            switch_tab,
            close_tab,
            set_workspace,
            send_prompt,
            run_quick_script,
            set_mode,
            stop_generation,
            retry_last_step,
            compact_context,
            undo_last_checkpoint,
            resolve_approval,
            upsert_provider_slot,
            remove_provider_slot,
            switch_provider_slot,
            test_provider_slot,
            list_provider_models,
            list_workspace_files,
            read_workspace_file,
            configure_preview,
            fetch_preview_proxy,
            start_ws_host,
            stop_ws_host,
            handle_guest_action,
            get_app_logs,
            clear_app_logs,
            get_log_file_path
        ])
        .run(tauri::generate_context!())
        .expect("error while running ShareAGent Tauri application");
}
