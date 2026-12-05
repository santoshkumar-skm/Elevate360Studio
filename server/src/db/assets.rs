use sea_orm::entity::prelude::*;
use serde::{Deserialize, Serialize};

/// Database entity for tracked assets (images, videos, splats, 3d-models, environments).
#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel, Serialize, Deserialize)]
#[sea_orm(table_name = "assets")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: String,

    /// Asset display name
    pub name: String,

    /// Asset type: image | video | environment | 3dmodel | splat
    pub asset_type: String,

    /// Storage key (relative path), e.g. "images/photo.jpg"
    pub storage_key: String,

    /// MIME content type
    pub content_type: Option<String>,

    /// Size in bytes
    pub size: Option<i64>,

    /// Optional thumbnail storage key
    pub thumbnail_key: Option<String>,

    /// Arbitrary JSON metadata
    pub metadata: Option<String>,

    pub created_at: String,
    pub updated_at: String,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
