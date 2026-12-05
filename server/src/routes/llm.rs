//! Cloud LLM proxy.
//!
//! Exposes a single endpoint `POST /api/llm/chat` that accepts an Ollama-shaped
//! request from the browser and forwards it to either Anthropic Claude or
//! OpenAI (configurable via env), then translates the response back into the
//! Ollama shape that `LLMIntentParser` already consumes.
//!
//! Required env (one of):
//!   ANTHROPIC_API_KEY=...      (provider auto-detected as anthropic)
//!   OPENAI_API_KEY=...         (provider auto-detected as openai)
//! Optional:
//!   LLM_PROVIDER=anthropic|openai       (override auto-detection)
//!   LLM_MODEL_DEFAULT=claude-3-5-sonnet-latest | gpt-4o-mini | ...
//!
//! Keys never leave the server; the browser never sees them.

use crate::error::{AppError, AppResult};
use crate::state::AppState;
use axum::{extract::State, routing::post, Json, Router};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub fn router() -> Router<AppState> {
    Router::new().route("/chat", post(chat))
}

// ── Request shape from the browser (mirrors Ollama /api/chat) ───────────────

#[derive(Debug, Deserialize)]
pub struct ChatRequest {
    pub model: Option<String>,
    pub messages: Vec<ChatMessage>,
    #[serde(default)]
    pub tools: Option<Vec<Value>>,
    #[serde(default)]
    pub options: Option<ChatOptions>,
    #[serde(default)]
    pub stream: Option<bool>,
    #[serde(default)]
    pub format: Option<String>,
}

#[derive(Debug, Deserialize, Clone)]
pub struct ChatMessage {
    pub role: String,
    #[serde(default)]
    pub content: Option<String>,
    #[serde(default)]
    pub tool_calls: Option<Vec<Value>>,
    #[serde(default)]
    pub tool_call_id: Option<String>,
    #[serde(default)]
    pub name: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct ChatOptions {
    #[serde(default)]
    pub temperature: Option<f32>,
    #[serde(default)]
    pub num_predict: Option<u32>,
}

// ── Response shape sent back to the browser (Ollama-compatible) ─────────────

#[derive(Debug, Serialize)]
struct ChatResponse {
    message: ResponseMessage,
}

#[derive(Debug, Serialize)]
struct ResponseMessage {
    role: String,
    content: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    tool_calls: Vec<ResponseToolCall>,
}

#[derive(Debug, Serialize)]
struct ResponseToolCall {
    id: String,
    function: ResponseFunctionCall,
}

#[derive(Debug, Serialize)]
struct ResponseFunctionCall {
    name: String,
    arguments: Value,
}

// ── Handler ─────────────────────────────────────────────────────────────────

async fn chat(
    State(state): State<AppState>,
    Json(req): Json<ChatRequest>,
) -> AppResult<Json<ChatResponse>> {
    let provider = std::env::var("LLM_PROVIDER").unwrap_or_else(|_| {
        if std::env::var("ANTHROPIC_API_KEY").is_ok() {
            "anthropic".into()
        } else if std::env::var("OPENAI_API_KEY").is_ok() {
            "openai".into()
        } else {
            "anthropic".into()
        }
    });

    match provider.as_str() {
        "anthropic" => call_anthropic(&state, req).await,
        "openai" => call_openai(&state, req).await,
        other => Err(AppError::BadRequest(format!(
            "Unsupported LLM_PROVIDER: {}",
            other
        ))),
    }
}

// ── Anthropic Claude ────────────────────────────────────────────────────────

async fn call_anthropic(state: &AppState, req: ChatRequest) -> AppResult<Json<ChatResponse>> {
    let api_key = std::env::var("ANTHROPIC_API_KEY")
        .map_err(|_| AppError::BadRequest("ANTHROPIC_API_KEY not set on server".into()))?;
    let default_model = std::env::var("LLM_MODEL_DEFAULT")
        .unwrap_or_else(|_| "claude-3-5-sonnet-latest".into());
    let model = req.model.unwrap_or(default_model);

    // Anthropic separates the system prompt; pull it out of messages.
    let mut system_prompt = String::new();
    let mut anth_messages: Vec<Value> = Vec::new();

    for m in &req.messages {
        match m.role.as_str() {
            "system" => {
                if !system_prompt.is_empty() {
                    system_prompt.push_str("\n\n");
                }
                if let Some(c) = &m.content {
                    system_prompt.push_str(c);
                }
            }
            "user" => {
                anth_messages.push(json!({
                    "role": "user",
                    "content": m.content.clone().unwrap_or_default(),
                }));
            }
            "assistant" => {
                let mut blocks: Vec<Value> = Vec::new();
                if let Some(c) = &m.content {
                    if !c.is_empty() {
                        blocks.push(json!({ "type": "text", "text": c }));
                    }
                }
                if let Some(calls) = &m.tool_calls {
                    for tc in calls {
                        let func = tc.get("function").cloned().unwrap_or(Value::Null);
                        let name = func
                            .get("name")
                            .and_then(|n| n.as_str())
                            .unwrap_or("")
                            .to_string();
                        let args = func.get("arguments").cloned().unwrap_or(json!({}));
                        let id = tc
                            .get("id")
                            .and_then(|v| v.as_str())
                            .map(|s| s.to_string())
                            .unwrap_or_else(|| format!("toolu_{}", rand_id()));
                        blocks.push(json!({
                            "type": "tool_use",
                            "id": id,
                            "name": name,
                            "input": args,
                        }));
                    }
                }
                if !blocks.is_empty() {
                    anth_messages.push(json!({ "role": "assistant", "content": blocks }));
                }
            }
            "tool" => {
                let id = m.tool_call_id.clone().unwrap_or_default();
                anth_messages.push(json!({
                    "role": "user",
                    "content": [{
                        "type": "tool_result",
                        "tool_use_id": id,
                        "content": m.content.clone().unwrap_or_default(),
                    }],
                }));
            }
            _ => {}
        }
    }

    let mut body = json!({
        "model": model,
        "max_tokens": req.options.as_ref().and_then(|o| o.num_predict).unwrap_or(1024),
        "system": system_prompt,
        "messages": anth_messages,
    });
    if let Some(opts) = &req.options {
        if let Some(t) = opts.temperature {
            body["temperature"] = json!(t);
        }
    }
    // Convert OpenAI-shaped tools → Anthropic shape.
    if let Some(tools) = &req.tools {
        let anth_tools: Vec<Value> = tools
            .iter()
            .filter_map(|t| {
                let f = t.get("function")?;
                Some(json!({
                    "name": f.get("name")?.clone(),
                    "description": f.get("description").cloned().unwrap_or(Value::Null),
                    "input_schema": f.get("parameters").cloned().unwrap_or(json!({"type":"object","properties":{}})),
                }))
            })
            .collect();
        if !anth_tools.is_empty() {
            body["tools"] = json!(anth_tools);
        }
    }

    let resp = state
        .http_client
        .post("https://api.anthropic.com/v1/messages")
        .header("x-api-key", api_key)
        .header("anthropic-version", "2023-06-01")
        .header("content-type", "application/json")
        .json(&body)
        .send()
        .await
        .map_err(|e| AppError::Internal(format!("anthropic request failed: {}", e)))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        return Err(AppError::Internal(format!(
            "anthropic {}: {}",
            status, text
        )));
    }

    let payload: Value = resp
        .json()
        .await
        .map_err(|e| AppError::Internal(format!("anthropic decode failed: {}", e)))?;

    let mut text = String::new();
    let mut tool_calls: Vec<ResponseToolCall> = Vec::new();
    if let Some(content) = payload.get("content").and_then(|c| c.as_array()) {
        for block in content {
            match block.get("type").and_then(|t| t.as_str()) {
                Some("text") => {
                    if let Some(t) = block.get("text").and_then(|v| v.as_str()) {
                        text.push_str(t);
                    }
                }
                Some("tool_use") => {
                    let id = block
                        .get("id")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    let name = block
                        .get("name")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    let arguments = block.get("input").cloned().unwrap_or(json!({}));
                    tool_calls.push(ResponseToolCall {
                        id,
                        function: ResponseFunctionCall { name, arguments },
                    });
                }
                _ => {}
            }
        }
    }

    Ok(Json(ChatResponse {
        message: ResponseMessage {
            role: "assistant".into(),
            content: text,
            tool_calls,
        },
    }))
}

// ── OpenAI ──────────────────────────────────────────────────────────────────

async fn call_openai(state: &AppState, req: ChatRequest) -> AppResult<Json<ChatResponse>> {
    let api_key = std::env::var("OPENAI_API_KEY")
        .map_err(|_| AppError::BadRequest("OPENAI_API_KEY not set on server".into()))?;
    let default_model =
        std::env::var("LLM_MODEL_DEFAULT").unwrap_or_else(|_| "gpt-4o-mini".into());
    let model = req.model.unwrap_or(default_model);

    let mut messages: Vec<Value> = Vec::new();
    for m in &req.messages {
        let mut entry = json!({ "role": m.role });
        if let Some(c) = &m.content {
            entry["content"] = json!(c);
        }
        if let Some(calls) = &m.tool_calls {
            entry["tool_calls"] = json!(calls
                .iter()
                .map(|c| {
                    let func = c.get("function").cloned().unwrap_or(Value::Null);
                    let args = func.get("arguments").cloned().unwrap_or(json!({}));
                    let args_str = if args.is_string() {
                        args.as_str().unwrap_or("").to_string()
                    } else {
                        serde_json::to_string(&args).unwrap_or_default()
                    };
                    json!({
                        "id": c.get("id").cloned().unwrap_or(json!(format!("call_{}", rand_id()))),
                        "type": "function",
                        "function": {
                            "name": func.get("name").cloned().unwrap_or(Value::Null),
                            "arguments": args_str,
                        }
                    })
                })
                .collect::<Vec<_>>());
        }
        if let Some(id) = &m.tool_call_id {
            entry["tool_call_id"] = json!(id);
        }
        if let Some(name) = &m.name {
            entry["name"] = json!(name);
        }
        messages.push(entry);
    }

    let mut body = json!({
        "model": model,
        "messages": messages,
    });
    if let Some(opts) = &req.options {
        if let Some(t) = opts.temperature {
            body["temperature"] = json!(t);
        }
        if let Some(n) = opts.num_predict {
            body["max_tokens"] = json!(n);
        }
    }
    if let Some(tools) = &req.tools {
        body["tools"] = json!(tools);
    }
    if req.format.as_deref() == Some("json") {
        body["response_format"] = json!({ "type": "json_object" });
    }

    let resp = state
        .http_client
        .post("https://api.openai.com/v1/chat/completions")
        .bearer_auth(api_key)
        .json(&body)
        .send()
        .await
        .map_err(|e| AppError::Internal(format!("openai request failed: {}", e)))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let text = resp.text().await.unwrap_or_default();
        return Err(AppError::Internal(format!("openai {}: {}", status, text)));
    }

    let payload: Value = resp
        .json()
        .await
        .map_err(|e| AppError::Internal(format!("openai decode failed: {}", e)))?;

    let choice = payload
        .get("choices")
        .and_then(|c| c.get(0))
        .and_then(|c| c.get("message"))
        .cloned()
        .unwrap_or(Value::Null);

    let content = choice
        .get("content")
        .and_then(|c| c.as_str())
        .unwrap_or("")
        .to_string();

    let mut tool_calls: Vec<ResponseToolCall> = Vec::new();
    if let Some(calls) = choice.get("tool_calls").and_then(|c| c.as_array()) {
        for c in calls {
            let id = c
                .get("id")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let func = c.get("function").cloned().unwrap_or(Value::Null);
            let name = func
                .get("name")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            // OpenAI returns arguments as a JSON-encoded string.
            let arguments = match func.get("arguments") {
                Some(Value::String(s)) => {
                    serde_json::from_str::<Value>(s.as_str()).unwrap_or(Value::Object(Default::default()))
                }
                Some(other) => other.clone(),
                None => json!({}),
            };
            tool_calls.push(ResponseToolCall {
                id,
                function: ResponseFunctionCall { name, arguments },
            });
        }
    }

    Ok(Json(ChatResponse {
        message: ResponseMessage {
            role: "assistant".into(),
            content,
            tool_calls,
        },
    }))
}

fn rand_id() -> String {
    use std::time::{SystemTime, UNIX_EPOCH};
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!("{:x}", nanos)
}
