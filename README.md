# Elevate360Studio

A full-stack WebXR platform for creating immersive VR/AR training experiences - built with React, TypeScript, Babylon.js, and a Rust backend.

## Features

- ?? **WebXR VR & AR** - Immersive sessions with hand tracking, controllers, AR passthrough, hit testing, plane detection, and light estimation
- ?? **Multi-Scene Navigation** - Interconnected scenes with navigation panels for branching tours, quizzes, and guided experiences
- ??? **Rich Media Objects** - Images, videos (with controls), text panels, 3D models (glTF/glB), 3D Gaussian Splats, and 360� photo/video domes
- ?? **Asset Browser** - Modal picker for all asset types with search, filtering, lazy thumbnails, and video preview on hover
- ?? **Scene Serialization** - Save and load complete multi-scene workspaces as JSON
- ??? **Rust Backend** - Axum-based API server with SQLite persistence, S3-compatible storage, and content streaming with range requests
- ?? **Frosted Glass UI** - Shader-based frosted glass panels with dark/light/transparent themes
- ?? **Properties Panel** - Dynamic editor with sliders, color pickers, text inputs, booleans, and navigation option editors
- ?? **Transform Lock** - Lock objects to prevent accidental modifications during editing
- ? **Performance Optimized** - Lazy loading, efficient rendering, video autoplay policy handling, and configurable performance optimizer

## Quick Start

### Prerequisites

- [Node.js](https://nodejs.org/) (v18+)
- [pnpm](https://pnpm.io/)
- [Rust](https://rustup.rs/) (for the backend server)

### Frontend

```bash
# Install dependencies
pnpm install

# Run development server (port 8000)
pnpm dev

# Build for production
pnpm build
```

### Backend Server

```bash
cd server

# Create a .env file (see Configuration below)
cp .env.example .env

# Run the server (port 3001)
cargo run
```

The Vite dev server proxies `/api` and `/content` requests to the Rust backend automatically.

## Architecture

```
���������������������������������������������������������Ŀ
�  Browser (React + Babylon.js)                           �
�  �������������Ŀ  ��������������Ŀ  ���������������Ŀ  �
�  � React UI    �  � Babylon.js   �  � WebXR Runtime �  �
�  � Components  �  � Scene Engine �  � VR / AR       �  �
�  ���������������  ����������������  �����������������  �
�         �                �                              �
�  ��������������������������������������������������Ŀ   �
�  �  API Client  (src/api/client.ts)                 �   �
�  ����������������������������������������������������   �
�����������������������������������������������������������
                          �  /api/*  /content/*
���������������������������������������������������������Ŀ
�  Rust Server (Axum)                                    �
�  ����������Ŀ  ��������������Ŀ  �������������������Ŀ  �
�  � Routes   �  � SQLite (ORM) �  � Storage Backend   �  �
�  � REST API �  � SeaORM       �  � Local / S3        �  �
�  ������������  ����������������  ���������������������  �
�����������������������������������������������������������
```

## Project Structure

```
src/
��� api/             # API client for backend communication
��� assets/          # Asset provider system & workspace loader
��� components/      # React components
�   ��� SceneComponent.tsx    # Babylon.js engine wrapper
�   ��� SplashScreen.tsx      # App startup branding
�   ��� WorkspaceSelector.tsx # Workspace selection screen
�   ��� WorkspaceBrowser.tsx  # Browse server workspaces
�   ��� AssetBrowser.tsx      # Modal asset picker
�   ��� AssetPicker.tsx       # Asset picker container
��� scenes/          # Scene setup and initialization
��� tools/           # Content creation tools
�   ��� Create3DModel.ts          # glTF/glB model import
�   ��� CreateDome.ts             # 360� photo/video domes
�   ��� CreateImage.ts            # 2D image planes
�   ��� CreateVideo.ts            # Video planes with controls
�   ��� CreateText.ts             # Editable text panels
�   ��� CreateSplat.ts            # 3D Gaussian Splats
�   ��� CreateNavigationPanel.ts  # Multi-scene navigation
�   ��� SceneManager.ts           # Multi-scene workspace orchestrator
�   ��� SceneSerializer.ts        # Save/load scene JSON
�   ��� VideoControls.ts          # Play/pause/seek/volume UI
�   ��� VideoAutoplayManager.ts   # Browser autoplay policy handling
�   ��� ARPassthroughController.ts # AR passthrough toggling
�   ��� PerformanceOptimizer.ts   # Rendering optimizations
�   ��� VRWorkspacePicker.ts      # In-VR workspace selection
�   ��� RoundedPlane.ts           # Rounded corner plane meshes
��� ui/              # Babylon GUI system
    ��� UIManager.ts              # Central UI orchestrator
    ��� PropertiesPanel.ts        # Dynamic property editor
    ��� PropertyMetadata.ts       # Editable property definitions
    ��� FrostedGlassPanel.ts      # Shader-based glass panels
    ��� UIPanelTheme.ts           # Dark/Light/Transparent themes
    ��� DraggableButton.ts        # Drag-to-spawn tool buttons
    ��� TransformLock.ts          # Lock object transforms
    ��� VirtualKeyboardManager.ts # On-screen keyboard for VR

server/
��� src/
�   ��� main.rs       # Server entry point
�   ��� config.rs     # Environment configuration
�   ��� error.rs      # Structured error handling
�   ��� proxy.rs      # Content streaming proxy
�   ��� state.rs      # Shared application state
�   ��� db/           # SeaORM entities (assets, workspaces)
�   ��� migration/    # Database migrations
�   ��� routes/       # API endpoints (assets, workspaces, content)
�   ��� storage/      # Storage backends (local filesystem, S3)
��� Cargo.toml

public/
��� data/
�   ��� multi-scene-workspace.json   # Example multi-scene workspace
�   ��� workspace-templates/         # Pre-configured templates
��� workspaces/                      # Saved workspace files
��� 3d-models/                       # glTF/glB assets
��� splats/                          # Gaussian Splat files
��� images/                          # Image assets
��� videos/                          # Video assets
��� env/                             # 360� environment media
��� gui/                             # GUI configuration JSON
```

## Technology Stack

| Layer | Technology | Version |
|-------|-----------|---------|
| UI Framework | React | 19 |
| Language | TypeScript | ~5.9 |
| 3D Engine | Babylon.js | 8 |
| Bundler | Vite | 7 |
| XR | WebXR Device API | - |
| Backend | Axum (Rust) | 0.8 |
| Database | SQLite via SeaORM | - |
| Storage | Local / S3-compatible | - |
| Reverse Proxy | Caddy | - |
| Package Manager | pnpm | - |

## Content Creation Tools

### 3D Models
Import glTF/glB models with animation playback, bounding box controls, and 6DOF drag behavior for repositioning in XR.

### 360� Domes
Photo domes and video domes for immersive panoramic backdrops. Auto-detects media type with configurable resolution and rotation.

### Images & Videos
Add 2D media planes with rounded corners, autoplay handling, and full video controls (play/pause, seek, volume, auto-hide).

### 3D Gaussian Splats
Import modern 3D capture files with transform gizmos and full serialization support.

### Text Panels
Editable text with virtual keyboard support for VR, frosted glass styling, and adaptive text color for readability.

### Navigation Panels
Interactive multi-choice panels that link scenes together - ideal for tours, quizzes, and branching stories.

## Multi-Scene Navigation

Create multi-scene workspaces where each scene has its own 360� dome and objects. Navigation panels let users move between scenes.

```json
{
  "version": "2.0.0",
  "name": "My Interactive Tour",
  "startSceneId": "welcome",
  "scenes": [
    {
      "id": "welcome",
      "name": "Welcome Scene",
      "dome": { "type": "photo", "url": "env/lobby.jpg" },
      "objects": [
        {
          "type": "navigation",
          "navigationTitle": "Welcome!",
          "navigationQuestion": "Where would you like to go?",
          "navigationOptions": [
            { "label": "Gallery", "targetSceneId": "gallery" },
            { "label": "Video Room", "targetSceneId": "video-room" }
          ]
        }
      ]
    }
  ]
}
```

**Supported patterns:** linear progression, hub-and-spoke, branching stories, circular navigation, free exploration.

**Learn more:**
- [Multi-Scene Navigation Guide](docs/MultiSceneNavigation.md)
- [Quick Reference](docs/MultiSceneNavigation-QuickRef.md)
- [Example Workspace](public/data/multi-scene-workspace.json)

## Asset Browser

The integrated asset browser supports images, videos, environments, 3D models, Gaussian splats, and workspaces.

```typescript
(scene as any).openAssetPicker({
    assetType: 'image',  // 'image' | 'video' | 'environment' | '3dmodel' | 'splat' | 'workspace' | 'all'
    title: 'Select an Image',
    onSelect: (asset) => console.log('Selected:', asset.url),
});
```

The asset system uses an `IAssetProvider` plugin architecture - implement the interface to add your own cloud storage backend.

For detailed documentation, see [docs/AssetBrowser.md](docs/AssetBrowser.md).

## Workspace Management

The app provides a complete workspace lifecycle:

1. **Splash Screen** - Animated branding on launch
2. **Workspace Selector** - Browse server workspaces, load templates, create new, or pick local files
3. **Scene Editing** - Add/position objects, configure properties, switch scenes
4. **Save & Export** - Persist to server via the API or export as JSON

XR devices auto-detect and skip the desktop selector, launching directly into VR/AR workspace selection.

## Server API

The Rust backend exposes a REST API:

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/assets` | List assets (optional `?type=` filter) |
| `POST` | `/api/assets` | Create asset |
| `GET` | `/api/assets/{id}` | Get asset by ID |
| `PUT` | `/api/assets/{id}` | Update asset |
| `DELETE` | `/api/assets/{id}` | Delete asset |
| `GET` | `/api/workspaces` | List workspaces |
| `POST` | `/api/workspaces` | Create workspace |
| `GET` | `/api/workspaces/{id}` | Get workspace by ID |
| `PUT` | `/api/workspaces/{id}` | Update workspace |
| `DELETE` | `/api/workspaces/{id}` | Delete workspace |
| `GET` | `/content/*` | Stream files (supports range requests) |

### Server Configuration

Configure via environment variables or `.env` file in `server/`:

| Variable | Default | Description |
|----------|---------|-------------|
| `HOST` | `0.0.0.0` | Bind address |
| `PORT` | `3001` | Bind port |
| `DATABASE_URL` | - | SQLite connection string |
| `STATIC_DIR` | - | Frontend build output directory |
| `CONTENT_DIR` | - | User content root directory |
| `S3_BUCKET` | - | S3 bucket name |
| `S3_REGION` | - | S3 region |
| `S3_ENDPOINT` | - | S3 endpoint URL |
| `AWS_ACCESS_KEY_ID` | - | AWS access key |
| `AWS_SECRET_ACCESS_KEY` | - | AWS secret key |

## Deployment

A production Caddyfile is included for HTTPS deployment:

```
studio.example.com {
    encode gzip

    handle /api/* {
        reverse_proxy localhost:3001
    }

    handle /content/* {
        reverse_proxy localhost:3001
    }

    handle {
        root * /path/to/dist
        try_files {path} /index.html
        file_server
    }
}
```

## Utilities

Useful development and content preparation tools:

- [Utilities Guide](docs/Utilities.md) - Video conversion, optimization, and development tools
  - Converting 360� video formats with FFmpeg
  - Optimizing videos for web delivery
  - Using Cloudflare Tunnel for XR device testing

## Documentation

| Guide | Description |
|-------|-------------|
| [Asset Browser](docs/AssetBrowser.md) | Asset system architecture and usage |
| [Multi-Scene Navigation](docs/MultiSceneNavigation.md) | Multi-scene workspace guide |
| [Workspace Loading](docs/WorkspaceLoading.md) | Workspace lifecycle and loading |
| [VR Workspace Selection](docs/VRWorkspaceSelection.md) | In-VR workspace picker |
| [Initial UX](docs/InitialUX.md) | App startup flow and UX design |
| [Server](docs/Server.md) | Backend API and storage docs |
| [Utilities](docs/Utilities.md) | Dev tools and media conversion |

## Offline desktop use (Windows)

After installing dependencies and building once with `pnpm build`, start the
compiled Rust server from the repository root:

```powershell
.\target\debug\xrserver.exe --env server/offline.env
```

If the executable is absent, build it once with `cargo build --locked`.
Open http://127.0.0.1:3001. Choose **Load Workspace** and then **Choose from
Computer** to open a JSON workspace. The asset picker can also open individual
media files. Use the same browser profile, hostname and port when reopening
a workspace that references locally selected media. Those media files live in
the browser's site storage. Clearing site data removes them. A workspace JSON
export contains references, so transfer the media separately for another device.
Remote media and cloud AI need a network connection.

## Production with Supabase Storage

The Docker image serves the Vite build and the Rust API from one origin.
SQLite metadata lives on a persistent volume. Supabase stores the uploaded files.

1. Apply `supabase/migrations/202612050001_xr_training.sql` to the intended
   Supabase project. It provisions the private `xr-training` bucket and restricts
   direct client access. The server uses server-only S3 credentials.
2. Copy `server/supabase.env.example` to `server/production.env` on the host.
   Set the endpoint, region, and keys from the project's Storage S3 settings.
   Leave `PUBLIC_URL` unset to sign uploads against the Supabase endpoint.
3. Point the deployment hostname at a Docker host with ports 80 and 443 available.
   Set `XR_DOMAIN`, `XR_USER`, and `XR_PASSWORD_HASH` for Compose. Generate
   the hash interactively with `caddy hash-password`. The HTTPS gateway requires
   these editor credentials for both the frontend and API.
4. Start it with `docker compose -f compose.production.yml up --build -d`.
   Back up the `xr-data` volume along with the Storage bucket.

## GitHub Pages frontend

Run `pnpm build:pages` to generate `dist-pages/` with the public base path
`/elevate360studio-webxr/`. The offline Rust server uses the separate
`dist/` output from `pnpm build`.

The source repository is `santoshkumar-skm/Elevate360Studio`. The workflow
template in `deploy/pages/deploy.yml` belongs in the publishing repository
`santoshkumar-skm/elevate360studio-webxr`. It builds a selected source
commit and publishes the static frontend under the requested project path.
The Pages build uses Supabase Auth and Storage directly. Choose **Cloud sign in**
with an email/password account provisioned in the Elevate360Studio Supabase
project. The private `elevate360` bucket stores each user's files under their
own ID. The service worker obtains short-lived signed reads for media playback.
The Rust server and SQLite remain available for offline desktop use.
