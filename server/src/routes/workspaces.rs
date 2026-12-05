use crate::db::workspaces::{self as ws_entity, ActiveModel, Column, Entity as WorkspaceEntity};
use crate::error::{AppError, AppResult};
use crate::state::AppState;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::routing::get;
use axum::{Json, Router};
use sea_orm::*;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", get(list_workspaces).post(create_workspace))
        // Static routes MUST come before parameterised ones so /manifest is not
        // mistakenly captured as /{id}.
        .route("/manifest", get(get_manifest))
        .route(
            "/{id}",
            get(get_workspace)
                .put(update_workspace)
                .delete(delete_workspace),
        )
        .route("/{id}/data", get(get_workspace_data))
}

// ── DTOs ────────────────────────────────────────────────────────────────────

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceDto {
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    pub url: String,
    pub version: Option<String>,
    pub start_scene_id: Option<String>,
    pub scene_count: Option<i32>,
    pub thumbnail_url: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

impl WorkspaceDto {
    fn from_model(m: ws_entity::Model, state: &AppState) -> Self {
        let url = state.storage.public_url(&m.storage_key);
        let thumbnail_url = m
            .thumbnail_key
            .as_deref()
            .map(|k| state.storage.public_url(k));
        Self {
            id: m.id,
            name: m.name,
            description: m.description,
            url,
            version: m.version,
            start_scene_id: m.start_scene_id,
            scene_count: m.scene_count,
            thumbnail_url,
            created_at: m.created_at,
            updated_at: m.updated_at,
        }
    }
}

/// Manifest format expected by VRWorkspacePicker
#[derive(Serialize)]
pub struct ManifestDto {
    pub workspaces: Vec<ManifestEntry>,
}

#[derive(Serialize)]
pub struct ManifestEntry {
    pub name: String,
    pub url: String,
}

/// Request body for creating/updating a workspace.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceInput {
    pub name: String,
    pub description: Option<String>,
    /// Full workspace JSON data (WorkspaceData from frontend)
    pub data: serde_json::Value,
}

// ── Handlers ────────────────────────────────────────────────────────────────

/// GET /api/workspaces
async fn list_workspaces(
    State(state): State<AppState>,
) -> AppResult<Json<Vec<WorkspaceDto>>> {
    let models = WorkspaceEntity::find()
        .order_by_desc(Column::UpdatedAt)
        .all(&state.db)
        .await?;
    let dtos: Vec<_> = models
        .into_iter()
        .map(|m| WorkspaceDto::from_model(m, &state))
        .collect();
    Ok(Json(dtos))
}

/// GET /api/workspaces/manifest
/// Returns the workspace manifest in the format the VR picker expects.
async fn get_manifest(State(state): State<AppState>) -> AppResult<Json<ManifestDto>> {
    let models = WorkspaceEntity::find().all(&state.db).await?;
    let entries = models
        .into_iter()
        .map(|m| ManifestEntry {
            name: m.name,
            url: state.storage.public_url(&m.storage_key),
        })
        .collect();
    Ok(Json(ManifestDto {
        workspaces: entries,
    }))
}

/// GET /api/workspaces/:id
async fn get_workspace(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> AppResult<Json<WorkspaceDto>> {
    let model = WorkspaceEntity::find_by_id(&id)
        .one(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Workspace {id} not found")))?;
    Ok(Json(WorkspaceDto::from_model(model, &state)))
}

/// GET /api/workspaces/:id/data
/// Returns the raw workspace JSON (WorkspaceData) for loading into the scene.
async fn get_workspace_data(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> AppResult<Json<serde_json::Value>> {
    let model = WorkspaceEntity::find_by_id(&id)
        .one(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Workspace {id} not found")))?;

    let (_meta, data) = state.storage.get_bytes(&model.storage_key).await?;
    let json: serde_json::Value = serde_json::from_slice(&data)?;
    Ok(Json(json))
}

/// POST /api/workspaces
async fn create_workspace(
    State(state): State<AppState>,
    Json(input): Json<WorkspaceInput>,
) -> AppResult<(StatusCode, Json<WorkspaceDto>)> {
    let id = Uuid::new_v4().to_string();
    let slug = slugify(&input.name);
    let storage_key = format!("workspaces/{slug}-{id}.json");

    // Extract metadata from workspace data
    let version = input.data.get("version").and_then(|v| v.as_str()).map(String::from);
    let start_scene_id = input
        .data
        .get("startSceneId")
        .and_then(|v| v.as_str())
        .map(String::from);
    let scene_count = input
        .data
        .get("scenes")
        .and_then(|v| v.as_array())
        .map(|a| a.len() as i32);

    // Store JSON in storage backend
    let json_bytes = serde_json::to_vec_pretty(&input.data)?;
    state
        .storage
        .put(
            &storage_key,
            bytes::Bytes::from(json_bytes),
            "application/json",
        )
        .await?;

    let now = chrono::Utc::now().to_rfc3339();
    let active = ActiveModel {
        id: Set(id),
        name: Set(input.name),
        description: Set(input.description),
        storage_key: Set(storage_key),
        version: Set(version),
        start_scene_id: Set(start_scene_id),
        scene_count: Set(scene_count),
        thumbnail_key: Set(None),
        created_at: Set(now.clone()),
        updated_at: Set(now),
    };
    let model = active.insert(&state.db).await?;

    Ok((
        StatusCode::CREATED,
        Json(WorkspaceDto::from_model(model, &state)),
    ))
}

/// PUT /api/workspaces/:id
async fn update_workspace(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(input): Json<WorkspaceInput>,
) -> AppResult<Json<WorkspaceDto>> {
    let existing = WorkspaceEntity::find_by_id(&id)
        .one(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Workspace {id} not found")))?;

    // Update stored JSON
    let json_bytes = serde_json::to_vec_pretty(&input.data)?;
    state
        .storage
        .put(
            &existing.storage_key,
            bytes::Bytes::from(json_bytes),
            "application/json",
        )
        .await?;

    let version = input.data.get("version").and_then(|v| v.as_str()).map(String::from);
    let start_scene_id = input
        .data
        .get("startSceneId")
        .and_then(|v| v.as_str())
        .map(String::from);
    let scene_count = input
        .data
        .get("scenes")
        .and_then(|v| v.as_array())
        .map(|a| a.len() as i32);

    let now = chrono::Utc::now().to_rfc3339();
    let mut active: ActiveModel = existing.into();
    active.name = Set(input.name);
    active.description = Set(input.description);
    active.version = Set(version);
    active.start_scene_id = Set(start_scene_id);
    active.scene_count = Set(scene_count);
    active.updated_at = Set(now);

    let model = active.update(&state.db).await?;
    Ok(Json(WorkspaceDto::from_model(model, &state)))
}

/// DELETE /api/workspaces/:id
async fn delete_workspace(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> AppResult<StatusCode> {
    let model = WorkspaceEntity::find_by_id(&id)
        .one(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound(format!("Workspace {id} not found")))?;

    // Remove JSON from storage
    let _ = state.storage.delete(&model.storage_key).await;
    if let Some(tk) = &model.thumbnail_key {
        let _ = state.storage.delete(tk).await;
    }

    WorkspaceEntity::delete_by_id(&id).exec(&state.db).await?;
    Ok(StatusCode::NO_CONTENT)
}

// ── Helpers ─────────────────────────────────────────────────────────────────

fn slugify(s: &str) -> String {
    s.to_lowercase()
        .chars()
        .map(|c| if c.is_alphanumeric() { c } else { '-' })
        .collect::<String>()
        .trim_matches('-')
        .to_string()
}
