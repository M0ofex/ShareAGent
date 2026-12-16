use crate::types::{
    mask_api_key, PeerRole, ProviderSlot, ProviderSlotInput, ProviderSlotView, ProviderType,
    SlotStatus,
};
use crate::workspace::now_millis;
use std::time::Duration;
use uuid::Uuid;

pub const OPENROUTER_DEFAULT_BASE_URL: &str = "https://openrouter.ai/api/v1";
pub const DEFAULT_RATE_LIMIT_COOLDOWN_MS: u64 = 60_000;

#[derive(Debug, Clone, Default)]
pub struct ProviderPool {
    slots: Vec<ProviderSlot>,
    active_slot_id: Option<String>,
}

impl ProviderPool {
    pub fn new() -> Self {
        Self {
            slots: Vec::new(),
            active_slot_id: None,
        }
    }

    pub fn from_restored(slots: Vec<ProviderSlot>, active_slot_id: Option<String>) -> Self {
        let mut pool = Self {
            slots,
            active_slot_id,
        };
        pool.normalize_active_slot(now_millis());
        pool
    }

    pub fn slots(&self) -> &[ProviderSlot] {
        &self.slots
    }

    pub fn active_slot_id(&self) -> Option<String> {
        self.active_slot_id.clone()
    }

    pub fn get_slot(&self, slot_id: &str) -> Option<&ProviderSlot> {
        self.slots.iter().find(|s| s.id == slot_id)
    }

    pub fn views(&mut self) -> Vec<ProviderSlotView> {
        self.views_at(now_millis())
    }

    pub fn views_at(&mut self, now_ms: u64) -> Vec<ProviderSlotView> {
        self.recover_expired_cooldowns(now_ms);
        self.slots.iter().map(ProviderSlot::to_view).collect()
    }

    pub fn recover_expired_cooldowns(&mut self, now_ms: u64) {
        for slot in &mut self.slots {
            if slot.status == SlotStatus::RateLimited {
                if slot.cooldown_until.unwrap_or(0) <= now_ms {
                    slot.status = SlotStatus::Standby;
                    slot.cooldown_until = None;
                }
            }
        }
        self.normalize_active_slot(now_ms);
    }

    fn is_slot_usable(slot: &ProviderSlot) -> bool {
        !slot.api_key.trim().is_empty()
            && matches!(slot.status, SlotStatus::Active | SlotStatus::Standby)
    }

    fn normalize_active_slot(&mut self, _now_ms: u64) {
        let current_valid = self
            .active_slot_id
            .as_ref()
            .and_then(|id| self.slots.iter().find(|s| &s.id == id))
            .map(Self::is_slot_usable)
            .unwrap_or(false);

        if current_valid {
            let active_id = self.active_slot_id.clone().unwrap_or_default();
            for slot in &mut self.slots {
                if slot.id == active_id {
                    slot.status = SlotStatus::Active;
                } else if slot.status == SlotStatus::Active {
                    slot.status = SlotStatus::Standby;
                }
            }
            return;
        }

        for slot in &mut self.slots {
            if slot.status == SlotStatus::Active {
                slot.status = SlotStatus::Standby;
            }
        }

        if let Some(next) = self.slots.iter_mut().find(|s| Self::is_slot_usable(s)) {
            next.status = SlotStatus::Active;
            self.active_slot_id = Some(next.id.clone());
        } else {
            self.active_slot_id = None;
        }
    }

    pub fn active_slot(&mut self) -> Option<ProviderSlot> {
        self.active_slot_at(now_millis())
    }

    pub fn active_slot_at(&mut self, now_ms: u64) -> Option<ProviderSlot> {
        self.recover_expired_cooldowns(now_ms);
        let active_id = self.active_slot_id.as_ref()?;
        self.slots.iter().find(|s| &s.id == active_id).cloned()
    }

    pub fn upsert_slot(&mut self, input: ProviderSlotInput) -> Result<ProviderSlotView, String> {
        let model = input.model.trim().to_string();
        if model.is_empty() {
            return Err("Model identifier is required".to_string());
        }

        let raw_base = input.base_url.trim().trim_end_matches('/').to_string();
        let base_url = if raw_base.is_empty() {
            match input.provider_type {
                ProviderType::Openrouter => OPENROUTER_DEFAULT_BASE_URL.to_string(),
                ProviderType::OpenaiCompatible => {
                    return Err("Base URL is required for OpenAI-compatible providers".to_string());
                }
            }
        } else {
            raw_base
        };

        let label = {
            let trimmed = input.label.trim();
            if trimmed.is_empty() {
                match (input.owner, input.provider_type) {
                    (PeerRole::Host, ProviderType::Openrouter) => "Host OpenRouter".to_string(),
                    (PeerRole::Guest, ProviderType::Openrouter) => "Guest OpenRouter".to_string(),
                    (PeerRole::Host, ProviderType::OpenaiCompatible) => "Host OpenAI".to_string(),
                    (PeerRole::Guest, ProviderType::OpenaiCompatible) => "Guest OpenAI".to_string(),
                }
            } else {
                trimmed.to_string()
            }
        };

        let incoming_key = input
            .api_key
            .map(|k| k.trim().to_string())
            .filter(|k| !k.is_empty());

        let now_ms = now_millis();
        self.recover_expired_cooldowns(now_ms);

        if let Some(existing_id) = input.id.as_ref().map(|s| s.trim()).filter(|s| !s.is_empty()) {
            if let Some(slot) = self.slots.iter_mut().find(|s| s.id == existing_id) {
                slot.label = label;
                slot.owner = input.owner;
                slot.provider_type = input.provider_type;
                slot.base_url = base_url;
                slot.model = model;
                slot.persist_encrypted = input.persist_encrypted;
                if let Some(new_key) = incoming_key {
                    slot.api_key = new_key;
                    if matches!(slot.status, SlotStatus::Error | SlotStatus::RateLimited) {
                        slot.status = SlotStatus::Standby;
                        slot.cooldown_until = None;
                    }
                }
                let updated_id = slot.id.clone();
                self.normalize_active_slot(now_ms);
                let view = self
                    .slots
                    .iter()
                    .find(|s| s.id == updated_id)
                    .map(ProviderSlot::to_view)
                    .ok_or_else(|| "Failed reading updated slot".to_string())?;
                return Ok(view);
            }
        }

        let new_id = input
            .id
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| format!("slot-{}", Uuid::new_v4()));

        let api_key = incoming_key.unwrap_or_default();
        let slot = ProviderSlot {
            id: new_id.clone(),
            label,
            owner: input.owner,
            provider_type: input.provider_type,
            base_url,
            api_key,
            model,
            status: SlotStatus::Standby,
            cooldown_until: None,
            requests_count: 0,
            tokens_used: 0,
            persist_encrypted: input.persist_encrypted,
        };
        self.slots.push(slot);
        self.normalize_active_slot(now_ms);

        self.slots
            .iter()
            .find(|s| s.id == new_id)
            .map(ProviderSlot::to_view)
            .ok_or_else(|| "Failed locating inserted slot".to_string())
    }

    pub fn remove_slot(&mut self, slot_id: &str) -> Result<(), String> {
        let before = self.slots.len();
        self.slots.retain(|s| s.id != slot_id);
        if self.slots.len() == before {
            return Err(format!("Provider slot '{slot_id}' not found"));
        }
        if self.active_slot_id.as_deref() == Some(slot_id) {
            self.active_slot_id = None;
        }
        self.normalize_active_slot(now_millis());
        Ok(())
    }

    pub fn switch_slot(&mut self, query: &str) -> Result<ProviderSlotView, String> {
        self.switch_slot_at(query, now_millis())
    }

    pub fn switch_slot_at(&mut self, query: &str, now_ms: u64) -> Result<ProviderSlotView, String> {
        let needle = query.trim();
        if needle.is_empty() {
            return Err("Slot ID or label is required".to_string());
        }
        self.recover_expired_cooldowns(now_ms);

        let needle_lower = needle.to_ascii_lowercase();
        let target_idx = self
            .slots
            .iter()
            .position(|s| s.id == needle)
            .or_else(|| {
                self.slots
                    .iter()
                    .position(|s| s.label.to_ascii_lowercase() == needle_lower)
            })
            .or_else(|| {
                self.slots.iter().position(|s| {
                    s.label.to_ascii_lowercase().contains(&needle_lower)
                        || s.model.to_ascii_lowercase().contains(&needle_lower)
                })
            })
            .ok_or_else(|| format!("No provider slot matching '{needle}'"))?;

        if self.slots[target_idx].status == SlotStatus::Disabled {
            return Err(format!(
                "Slot '{}' is disabled",
                self.slots[target_idx].label
            ));
        }
        if self.slots[target_idx].api_key.trim().is_empty() {
            return Err(format!(
                "Slot '{}' has no API key in this session. Enter its API key first.",
                self.slots[target_idx].label
            ));
        }

        for (idx, slot) in self.slots.iter_mut().enumerate() {
            if idx == target_idx {
                slot.status = SlotStatus::Active;
                slot.cooldown_until = None;
            } else if slot.status == SlotStatus::Active {
                slot.status = SlotStatus::Standby;
            }
        }
        let target = &self.slots[target_idx];
        self.active_slot_id = Some(target.id.clone());
        Ok(target.to_view())
    }

    pub fn record_usage(&mut self, slot_id: &str, tokens: u64) {
        if let Some(slot) = self.slots.iter_mut().find(|s| s.id == slot_id) {
            slot.requests_count = slot.requests_count.saturating_add(1);
            slot.tokens_used = slot.tokens_used.saturating_add(tokens);
        }
    }

    pub fn mark_rate_limited_and_failover(
        &mut self,
        slot_id: &str,
        reason: &str,
        cooldown_ms: u64,
    ) -> Option<ProviderSlot> {
        self.mark_rate_limited_and_failover_at(slot_id, reason, cooldown_ms, now_millis())
    }

    pub fn mark_rate_limited_and_failover_at(
        &mut self,
        slot_id: &str,
        reason: &str,
        cooldown_ms: u64,
        now_ms: u64,
    ) -> Option<ProviderSlot> {
        let lower_reason = reason.to_ascii_lowercase();
        let is_auth_error = cooldown_ms == 0
            || lower_reason.contains("401")
            || lower_reason.contains("403")
            || lower_reason.contains("invalid api key")
            || lower_reason.contains("unauthorized");

        let mut failed_idx = 0usize;
        for (idx, slot) in self.slots.iter_mut().enumerate() {
            if slot.id == slot_id {
                failed_idx = idx;
                if is_auth_error {
                    slot.status = SlotStatus::Error;
                    slot.cooldown_until = None;
                } else {
                    slot.status = SlotStatus::RateLimited;
                    slot.cooldown_until = Some(now_ms.saturating_add(cooldown_ms));
                }
            } else if slot.status == SlotStatus::RateLimited
                && slot.cooldown_until.unwrap_or(0) <= now_ms
            {
                slot.status = SlotStatus::Standby;
                slot.cooldown_until = None;
            } else if slot.status == SlotStatus::Active {
                slot.status = SlotStatus::Standby;
            }
        }

        let total = self.slots.len();
        if total == 0 {
            self.active_slot_id = None;
            return None;
        }

        for offset in 1..=total {
            let idx = (failed_idx + offset) % total;
            if self.slots[idx].id != slot_id && Self::is_slot_usable(&self.slots[idx]) {
                self.slots[idx].status = SlotStatus::Active;
                self.active_slot_id = Some(self.slots[idx].id.clone());
                return Some(self.slots[idx].clone());
            }
        }

        self.active_slot_id = None;
        None
    }
}

fn scrub_secret(text: &str, secret: &str) -> String {
    let trimmed = secret.trim();
    if trimmed.is_empty() {
        return text.to_string();
    }
    text.replace(trimmed, &mask_api_key(trimmed))
}

pub async fn test_slot_connectivity(
    client: &reqwest::Client,
    slot: &ProviderSlot,
) -> Result<String, String> {
    let key = slot.api_key.trim();
    if key.is_empty() {
        return Err(format!(
            "Slot '{}' has no API key loaded in memory for this session.",
            slot.label
        ));
    }

    let base = slot.base_url.trim().trim_end_matches('/');
    let models_url = format!("{base}/models");

    let mut req = client
        .get(&models_url)
        .bearer_auth(key)
        .timeout(Duration::from_secs(10));
    if slot.provider_type == ProviderType::Openrouter || base.contains("openrouter.ai") {
        req = req
            .header("HTTP-Referer", "https://shareagent.app")
            .header("X-Title", "ShareAGent");
    }

    let resp = req
        .send()
        .await
        .map_err(|e| format!("Connection failed: {}", scrub_secret(&e.to_string(), key)))?;

    let status = resp.status();
    if status.is_success() {
        return Ok(format!(
            "Verified '{}' ({}) via /models [{}]",
            slot.label,
            slot.model,
            mask_api_key(key)
        ));
    }

    if matches!(status.as_u16(), 404 | 405) {
        let chat_url = format!("{base}/chat/completions");
        let mut fallback = client
            .post(&chat_url)
            .bearer_auth(key)
            .timeout(Duration::from_secs(12))
            .json(&serde_json::json!({
                "model": slot.model,
                "messages": [{ "role": "user", "content": "ping" }],
                "max_tokens": 1
            }));
        if slot.provider_type == ProviderType::Openrouter || base.contains("openrouter.ai") {
            fallback = fallback
                .header("HTTP-Referer", "https://shareagent.app")
                .header("X-Title", "ShareAGent");
        }
        let chat_resp = fallback.send().await.map_err(|e| {
            format!(
                "Fallback probe failed: {}",
                scrub_secret(&e.to_string(), key)
            )
        })?;
        if chat_resp.status().is_success() {
            return Ok(format!(
                "Verified '{}' ({}) via chat probe [{}]",
                slot.label,
                slot.model,
                mask_api_key(key)
            ));
        }
        let code = chat_resp.status().as_u16();
        let body = chat_resp.text().await.unwrap_or_default();
        let clean_body: String = scrub_secret(&body, key).chars().take(200).collect();
        return Err(format!("Provider returned HTTP {code}: {clean_body}"));
    }

    let code = status.as_u16();
    let body = resp.text().await.unwrap_or_default();
    let clean_body: String = scrub_secret(&body, key).chars().take(200).collect();
    Err(format!("Provider returned HTTP {code}: {clean_body}"))
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct RemoteModelOption {
    pub id: String,
    pub label: String,
    pub is_free: bool,
}

fn is_zero_price(val: Option<&serde_json::Value>) -> bool {
    match val.and_then(|v| v.as_str()).map(str::trim) {
        Some("0" | "0.0" | "0.00") => true,
        _ => val.and_then(|v| v.as_f64()).is_some_and(|n| n == 0.0),
    }
}

/// Parses OpenAI `/models` (`{ data: [...] }`) and Gemini (`{ models: [...] }`) responses.
pub fn parse_models_payload(val: &serde_json::Value) -> Vec<RemoteModelOption> {
    let mut out = Vec::new();
    let mut seen = std::collections::HashSet::new();

    if let Some(arr) = val.get("data").and_then(|v| v.as_array()) {
        for item in arr {
            let Some(id) = item.get("id").and_then(|v| v.as_str()).map(str::trim) else {
                continue;
            };
            if id.is_empty() || !seen.insert(id.to_string()) {
                continue;
            }
            let clean_id = id.strip_prefix("models/").unwrap_or(id).to_string();
            let name = item
                .get("name")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(&clean_id)
                .to_string();
            let pricing = item.get("pricing");
            let free_pricing = pricing.is_some_and(|p| {
                is_zero_price(p.get("prompt")) && is_zero_price(p.get("completion"))
            });
            let is_free = clean_id.ends_with(":free") || free_pricing;
            out.push(RemoteModelOption {
                id: clean_id,
                label: name,
                is_free,
            });
        }
    } else if let Some(arr) = val.get("models").and_then(|v| v.as_array()) {
        for item in arr {
            let Some(raw_id) = item.get("name").and_then(|v| v.as_str()).map(str::trim) else {
                continue;
            };
            let clean_id = raw_id.strip_prefix("models/").unwrap_or(raw_id).to_string();
            if clean_id.is_empty() || !seen.insert(clean_id.clone()) {
                continue;
            }
            let label = item
                .get("displayName")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(&clean_id)
                .to_string();
            out.push(RemoteModelOption {
                id: clean_id,
                label,
                is_free: false,
            });
        }
    }

    out.sort_by(|a, b| b.is_free.cmp(&a.is_free).then_with(|| a.id.cmp(&b.id)));
    out
}

pub async fn fetch_available_models(
    client: &reqwest::Client,
    base_url: &str,
    api_key: &str,
    provider_type: ProviderType,
) -> Result<Vec<RemoteModelOption>, String> {
    let trimmed = base_url.trim().trim_end_matches('/');
    let base = if trimmed.is_empty() && provider_type == ProviderType::Openrouter {
        "https://openrouter.ai/api/v1"
    } else {
        trimmed
    };
    if base.is_empty() {
        return Err("Base URL is required to fetch models.".to_string());
    }
    let models_url = format!("{base}/models");
    let key = api_key.trim();

    let mut req = client.get(&models_url).timeout(Duration::from_secs(12));
    if !key.is_empty() {
        req = req.bearer_auth(key);
    }
    if provider_type == ProviderType::Openrouter || base.contains("openrouter.ai") {
        req = req
            .header("HTTP-Referer", "https://shareagent.app")
            .header("X-Title", "ShareAGent");
    }

    let resp = req
        .send()
        .await
        .map_err(|e| format!("Failed to fetch models: {}", scrub_secret(&e.to_string(), key)))?;
    let status = resp.status();
    let body = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        let clean_body: String = scrub_secret(&body, key).chars().take(200).collect();
        return Err(format!("HTTP {}: {}", status.as_u16(), clean_body));
    }

    let parsed: serde_json::Value = serde_json::from_str(&body)
        .map_err(|e| format!("Invalid JSON from /models: {e}"))?;
    let models = parse_models_payload(&parsed);
    if models.is_empty() {
        return Err("No models returned by endpoint.".to_string());
    }
    Ok(models)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn masks_key_edge_cases_and_never_exposes_raw_key_in_views() {
        assert_eq!(mask_api_key(""), "");
        assert_eq!(mask_api_key("   "), "");
        assert_eq!(mask_api_key("a"), "****");
        assert_eq!(mask_api_key("abcd"), "****");
        assert_eq!(mask_api_key("12345"), "12...45");
        assert_eq!(mask_api_key("12345678"), "12...78");
        assert_eq!(mask_api_key("123456789"), "12345...6789");
        assert_eq!(
            mask_api_key("  sk-or-v1-99887766554433229a12  "),
            "sk-or-...9a12"
        );

        let mut pool = ProviderPool::new();
        let raw_key = "sk-or-v1-ultra-secret-session-token-9a12";
        let view = pool
            .upsert_slot(ProviderSlotInput {
                id: Some("host-1".to_string()),
                label: "Host OpenRouter".to_string(),
                owner: PeerRole::Host,
                provider_type: ProviderType::Openrouter,
                base_url: String::new(),
                api_key: Some(raw_key.to_string()),
                model: "anthropic/claude-3.7-sonnet".to_string(),
                persist_encrypted: false,
            })
            .unwrap();

        assert_eq!(view.base_url, OPENROUTER_DEFAULT_BASE_URL);
        assert_eq!(view.masked_key, "sk-or-...9a12");
        assert!(view.has_key);
        assert_eq!(view.status, SlotStatus::Active);
        assert!(!serde_json::to_string(&view)
            .unwrap()
            .contains("ultra-secret"));
    }

    #[test]
    fn fails_over_on_429_from_host_to_guest_and_recovers_after_cooldown() {
        let mut pool = ProviderPool::new();
        pool.upsert_slot(ProviderSlotInput {
            id: Some("host-slot".to_string()),
            label: "Host Primary".to_string(),
            owner: PeerRole::Host,
            provider_type: ProviderType::Openrouter,
            base_url: OPENROUTER_DEFAULT_BASE_URL.to_string(),
            api_key: Some("sk-or-v1-hostkey11111111".to_string()),
            model: "anthropic/claude-3.7-sonnet".to_string(),
            persist_encrypted: false,
        })
        .unwrap();

        pool.upsert_slot(ProviderSlotInput {
            id: Some("guest-slot".to_string()),
            label: "Guest Backup".to_string(),
            owner: PeerRole::Guest,
            provider_type: ProviderType::Openrouter,
            base_url: OPENROUTER_DEFAULT_BASE_URL.to_string(),
            api_key: Some("sk-or-v1-guestkey22222222".to_string()),
            model: "google/gemini-2.5-pro".to_string(),
            persist_encrypted: false,
        })
        .unwrap();

        assert_eq!(pool.active_slot_id().as_deref(), Some("host-slot"));

        let t0 = 1_000_000u64;
        let next = pool
            .mark_rate_limited_and_failover_at("host-slot", "HTTP 429 rate limit", 60_000, t0)
            .expect("should failover to guest slot");

        assert_eq!(next.id, "guest-slot");
        assert_eq!(next.owner, PeerRole::Guest);
        assert_eq!(pool.active_slot_id().as_deref(), Some("guest-slot"));

        let host_view = pool
            .views_at(t0 + 10_000)
            .into_iter()
            .find(|v| v.id == "host-slot")
            .unwrap();
        assert_eq!(host_view.status, SlotStatus::RateLimited);
        assert_eq!(host_view.cooldown_until, Some(t0 + 60_000));

        // After cooldown expires, host-slot recovers to Standby automatically
        // and becomes eligible if guest-slot subsequently hits 429!
        let recovered_views = pool.views_at(t0 + 60_000);
        let recovered_host = recovered_views
            .into_iter()
            .find(|v| v.id == "host-slot")
            .unwrap();
        assert_eq!(recovered_host.status, SlotStatus::Standby);
        assert_eq!(recovered_host.cooldown_until, None);

        let back_to_host = pool
            .mark_rate_limited_and_failover_at("guest-slot", "HTTP 429", 60_000, t0 + 61_000)
            .expect("should failover back to recovered host slot");
        assert_eq!(back_to_host.id, "host-slot");
    }

    #[test]
    fn handles_zero_available_slots_and_permanent_auth_errors() {
        let mut pool = ProviderPool::new();
        assert!(pool.active_slot().is_none());
        assert!(pool
            .mark_rate_limited_and_failover_at("missing", "429", 60_000, 100)
            .is_none());

        pool.upsert_slot(ProviderSlotInput {
            id: Some("solo-slot".to_string()),
            label: "Solo Key".to_string(),
            owner: PeerRole::Host,
            provider_type: ProviderType::Openrouter,
            base_url: OPENROUTER_DEFAULT_BASE_URL.to_string(),
            api_key: Some("sk-or-v1-solokey99999999".to_string()),
            model: "openai/gpt-4.1".to_string(),
            persist_encrypted: false,
        })
        .unwrap();

        let none_left =
            pool.mark_rate_limited_and_failover_at("solo-slot", "HTTP 429 Too Many Requests", 30_000, 500);
        assert!(none_left.is_none());
        assert!(pool.active_slot_at(600).is_none());

        // Cooldown expires at t = 30_500 -> slot recovers automatically!
        let recovered = pool
            .active_slot_at(30_500)
            .expect("solo slot should recover once cooldown elapses");
        assert_eq!(recovered.id, "solo-slot");
        assert_eq!(recovered.status, SlotStatus::Active);

        // Permanent 401 unauthorized marks Error without auto-cooldown recovery
        let auth_fail =
            pool.mark_rate_limited_and_failover_at("solo-slot", "HTTP 401 Unauthorized", 0, 31_000);
        assert!(auth_fail.is_none());
        let err_view = &pool.views_at(100_000)[0];
        assert_eq!(err_view.status, SlotStatus::Error);
        assert!(pool.active_slot_at(100_000).is_none());
    }

    #[test]
    fn parses_openrouter_and_openai_models_payloads() {
        let payload = serde_json::json!({
            "data": [
                {
                    "id": "openai/gpt-4.1-mini",
                    "name": "GPT-4.1 Mini",
                    "pricing": { "prompt": "0.0000004", "completion": "0.0000016" }
                },
                {
                    "id": "deepseek/deepseek-chat:free",
                    "name": "DeepSeek Chat Free",
                    "pricing": { "prompt": "0", "completion": "0" }
                },
                {
                    "id": "models/gemini-3.8-flash"
                }
            ]
        });
        let parsed = parse_models_payload(&payload);
        assert_eq!(parsed.len(), 3);
        assert_eq!(parsed[0].id, "deepseek/deepseek-chat:free");
        assert!(parsed[0].is_free);
        assert_eq!(parsed[1].id, "gemini-3.8-flash");
        assert!(!parsed[1].is_free);
        assert_eq!(parsed[2].id, "openai/gpt-4.1-mini");
    }
}
