use sea_orm::entity::prelude::*;
use serde::{Deserialize, Serialize};

/// Database entity for saved workspaces.
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel, Serialize, Deserialize)]
#[sea_orm(table_name = "workspaces")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: String,

    /// Workspace display name
    pub name: String,

    /// Optional description
    pub description: Option<String>,

    /// Storage key for the workspace JSON, e.g. "workspaces/my-ws.json"
    pub storage_key: String,

    /// Version string from workspace data (e.g. "2.0.0")
    pub version: Option<String>,

    /// The starting scene id
    pub start_scene_id: Option<String>,

    /// Number of scenes
    pub scene_count: Option<i32>,

    /// Optional thumbnail storage key
    pub thumbnail_key: Option<String>,

    pub created_at: String,
    pub updated_at: String,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
