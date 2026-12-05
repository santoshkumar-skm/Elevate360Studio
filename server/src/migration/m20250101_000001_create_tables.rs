use sea_orm_migration::prelude::*;

#[derive(DeriveMigrationName)]
pub struct Migration;

#[async_trait::async_trait]
impl MigrationTrait for Migration {
    async fn up(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        // Create assets table
        manager
            .create_table(
                Table::create()
                    .table(Assets::Table)
                    .if_not_exists()
                    .col(ColumnDef::new(Assets::Id).string().not_null().primary_key())
                    .col(ColumnDef::new(Assets::Name).string().not_null())
                    .col(ColumnDef::new(Assets::AssetType).string().not_null())
                    .col(ColumnDef::new(Assets::StorageKey).string().not_null())
                    .col(ColumnDef::new(Assets::ContentType).string())
                    .col(ColumnDef::new(Assets::Size).big_integer())
                    .col(ColumnDef::new(Assets::ThumbnailKey).string())
                    .col(ColumnDef::new(Assets::Metadata).text())
                    .col(ColumnDef::new(Assets::CreatedAt).string().not_null())
                    .col(ColumnDef::new(Assets::UpdatedAt).string().not_null())
                    .to_owned(),
            )
            .await?;

        // Index on asset_type for filtered queries
        manager
            .create_index(
                Index::create()
                    .name("idx_assets_type")
                    .table(Assets::Table)
                    .col(Assets::AssetType)
                    .to_owned(),
            )
            .await?;

        // Create workspaces table
        manager
            .create_table(
                Table::create()
                    .table(Workspaces::Table)
                    .if_not_exists()
                    .col(
                        ColumnDef::new(Workspaces::Id)
                            .string()
                            .not_null()
                            .primary_key(),
                    )
                    .col(ColumnDef::new(Workspaces::Name).string().not_null())
                    .col(ColumnDef::new(Workspaces::Description).text())
                    .col(ColumnDef::new(Workspaces::StorageKey).string().not_null())
                    .col(ColumnDef::new(Workspaces::Version).string())
                    .col(ColumnDef::new(Workspaces::StartSceneId).string())
                    .col(ColumnDef::new(Workspaces::SceneCount).integer())
                    .col(ColumnDef::new(Workspaces::ThumbnailKey).string())
                    .col(ColumnDef::new(Workspaces::CreatedAt).string().not_null())
                    .col(ColumnDef::new(Workspaces::UpdatedAt).string().not_null())
                    .to_owned(),
            )
            .await?;

        Ok(())
    }

    async fn down(&self, manager: &SchemaManager) -> Result<(), DbErr> {
        manager
            .drop_table(Table::drop().table(Workspaces::Table).to_owned())
            .await?;
        manager
            .drop_table(Table::drop().table(Assets::Table).to_owned())
            .await?;
        Ok(())
    }
}

#[derive(Iden)]
enum Assets {
    Table,
    Id,
    Name,
    AssetType,
    StorageKey,
    ContentType,
    Size,
    ThumbnailKey,
    Metadata,
    CreatedAt,
    UpdatedAt,
}

#[derive(Iden)]
enum Workspaces {
    Table,
    Id,
    Name,
    Description,
    StorageKey,
    Version,
    StartSceneId,
    SceneCount,
    ThumbnailKey,
    CreatedAt,
    UpdatedAt,
}
