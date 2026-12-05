export type TechCategory = 'frontend' | 'backend' | 'infrastructure' | 'dev-tools';

export type ScriptImportance = 'High' | 'Medium' | 'Low';

export interface TechScriptReference {
  scriptName: string;
}

export interface TechItem {
  name: string;
  version?: string;
  usageArea: string;
  importance: ScriptImportance;
  details?: string[];
  keyScripts?: TechScriptReference[];
  category: TechCategory;
}

export const techStackData: TechItem[] = [
  {
    name: 'React',
    version: 'v19.2.0',
    usageArea: 'Component-based user interface and state-driven screen rendering',
    importance: 'High',
    details: [
      'Owns the top-level component tree and page composition for XR workflows.',
      'Drives UI state transitions for selectors, browsers, and scene-adjacent controls.',
    ],
    keyScripts: [
      { scriptName: 'src/App.tsx' },
      { scriptName: 'src/main.tsx' },
      { scriptName: 'src/components/SceneComponent.tsx' },
    ],
    category: 'frontend',
  },
  {
    name: 'TypeScript',
    version: 'v5.9.3',
    usageArea: 'Type-safe client application development',
    importance: 'High',
    details: [
      'Adds static typing for shared data contracts, component props, and tool modules.',
      'Improves editor-time validation for XR scene and API integration logic.',
    ],
    keyScripts: [
      { scriptName: 'tsconfig.json' },
      { scriptName: 'tsconfig.app.json' },
      { scriptName: 'src/data/techStackData.ts' },
    ],
    category: 'frontend',
  },
  {
    name: 'Babylon.js',
    version: 'v8.36.1',
    usageArea: 'WebXR scene rendering, interaction, and 3D asset loading',
    importance: 'High',
    details: [
      'Powers scene graph creation, rendering, and immersive input handling.',
      'Integrated via @babylonjs/core, @babylonjs/gui, @babylonjs/inspector, and @babylonjs/loaders.',
    ],
    keyScripts: [
      { scriptName: 'src/scenes/basicScene.ts' },
      { scriptName: 'src/tools/SceneManager.ts' },
      { scriptName: 'src/components/SceneComponent.tsx' },
    ],
    category: 'frontend',
  },
  {
    name: 'Vite',
    version: 'v7.2.2',
    usageArea: 'Frontend dev server, bundling, and production builds',
    importance: 'High',
    details: [
      'Runs local development server with fast HMR for UI and XR-facing code.',
      'Produces production bundles used by the static hosting and reverse proxy layers.',
    ],
    keyScripts: [
      { scriptName: 'vite.config.ts' },
      { scriptName: 'package.json' },
      { scriptName: 'index.html' },
    ],
    category: 'frontend',
  },
  {
    name: 'SWC',
    usageArea: 'Fast TS/JSX transforms in Vite pipeline',
    importance: 'Medium',
    details: [
      'Accelerates React + TypeScript transpilation during local development and builds.',
      'Enabled through the @vitejs/plugin-react-swc Vite plugin integration.',
    ],
    keyScripts: [
      { scriptName: 'vite.config.ts' },
      { scriptName: 'package.json' },
      { scriptName: 'pnpm-lock.yaml' },
    ],
    category: 'frontend',
  },
  {
    name: 'hash-wasm',
    version: 'v4.12.0',
    usageArea: 'Client-side hashing utilities for asset workflows',
    importance: 'Medium',
    details: [
      'Supports deterministic hashing for client-managed asset identifiers and validation.',
      'Useful for deduplication or integrity checks before upload/persistence operations.',
    ],
    keyScripts: [
      { scriptName: 'src/assets/WorkspaceAssetLoader.ts' },
      { scriptName: 'src/tools/SceneSerializer.ts' },
      { scriptName: 'package.json' },
    ],
    category: 'frontend',
  },
  {
    name: 'Rust',
    usageArea: 'Backend API/server implementation',
    importance: 'High',
    details: [
      'Implements backend services, data handling, and storage orchestration logic.',
      'Workspace and server crates are configured for Rust edition 2024.',
    ],
    keyScripts: [
      { scriptName: 'server/src/main.rs' },
      { scriptName: 'server/src/state.rs' },
      { scriptName: 'server/Cargo.toml' },
    ],
    category: 'backend',
  },
  {
    name: 'Axum',
    version: 'v0.8',
    usageArea: 'HTTP routing and request handling',
    importance: 'High',
    details: [
      'Defines route composition, handlers, and middleware wiring for API endpoints.',
      'Coordinates request/response flow used by workspace and asset operations.',
    ],
    keyScripts: [
      { scriptName: 'server/src/main.rs' },
      { scriptName: 'server/src/routes/' },
      { scriptName: 'server/src/proxy.rs' },
    ],
    category: 'backend',
  },
  {
    name: 'Tokio',
    version: 'v1',
    usageArea: 'Async runtime for server concurrency and IO',
    importance: 'High',
    details: [
      'Provides async execution model for HTTP serving, file IO, and external service calls.',
      'Required for stable concurrent processing under XR asset and metadata workloads.',
    ],
    keyScripts: [
      { scriptName: 'server/src/main.rs' },
      { scriptName: 'server/src/thumbnail.rs' },
      { scriptName: 'server/src/proxy.rs' },
    ],
    category: 'backend',
  },
  {
    name: 'Tower + Tower-HTTP',
    version: 'v0.5 + v0.6',
    usageArea: 'Server middleware and transport features',
    importance: 'Medium',
    details: [
      'Adds middleware for CORS, static files, and request observability.',
      'Enables transport-level features like gzip, br, and zstd response compression.',
    ],
    keyScripts: [
      { scriptName: 'server/src/main.rs' },
      { scriptName: 'server/src/proxy.rs' },
      { scriptName: 'Caddyfile' },
    ],
    category: 'backend',
  },
  {
    name: 'Hyper + Hyper-Util',
    version: 'v1 + v0.1',
    usageArea: 'Low-level HTTP primitives and server/client utilities',
    importance: 'Medium',
    details: [
      'Handles lower-level HTTP mechanics used under higher-level routing abstractions.',
      'Supports efficient transport behavior for proxying and streaming workloads.',
    ],
    keyScripts: [
      { scriptName: 'server/src/proxy.rs' },
      { scriptName: 'server/src/main.rs' },
      { scriptName: 'server/Cargo.toml' },
    ],
    category: 'backend',
  },
  {
    name: 'Reqwest',
    version: 'v0.12',
    usageArea: 'Outbound HTTP calls from backend services',
    importance: 'Medium',
    details: [
      'Performs outbound HTTP requests to external/internal services from backend flows.',
      'Configured with rustls TLS and stream support for secure, efficient transfers.',
    ],
    keyScripts: [
      { scriptName: 'server/src/proxy.rs' },
      { scriptName: 'server/src/thumbnail.rs' },
      { scriptName: 'server/Cargo.toml' },
    ],
    category: 'backend',
  },
  {
    name: 'Sea-ORM + Sea-ORM Migration',
    version: 'v1',
    usageArea: 'Persistence layer and DB migrations',
    importance: 'High',
    details: [
      'Implements database access patterns and model persistence for backend resources.',
      'Migration tooling manages schema evolution with SQLite + Tokio runtime support.',
    ],
    keyScripts: [
      { scriptName: 'server/src/db/' },
      { scriptName: 'server/src/migration/' },
      { scriptName: 'server/src/state.rs' },
    ],
    category: 'backend',
  },
  {
    name: 'SQLite',
    usageArea: 'Embedded relational database storage',
    importance: 'High',
    details: [
      'Stores structured application data locally with minimal operational overhead.',
      'Acts as the base persistence engine behind ORM-backed backend entities.',
    ],
    keyScripts: [
      { scriptName: 'server/src/config.rs' },
      { scriptName: 'server/src/db/' },
      { scriptName: 'server/src/migration/' },
    ],
    category: 'backend',
  },
  {
    name: 'AWS SDK for S3 + AWS Config',
    version: 'v1',
    usageArea: 'Cloud object storage integration for uploaded assets',
    importance: 'High',
    details: [
      'Enables backend-managed uploads/downloads and metadata-linked object persistence.',
      'Configuration controls credentials, region, and bucket selection across environments.',
    ],
    keyScripts: [
      { scriptName: 'server/src/storage/' },
      { scriptName: 'server/src/config.rs' },
      { scriptName: 'server/src/thumbnail.rs' },
    ],
    category: 'backend',
  },
  {
    name: 'Serde + Serde JSON',
    version: 'v1',
    usageArea: 'Serialization/deserialization for API payloads and metadata',
    importance: 'High',
    details: [
      'Converts Rust models to/from JSON payloads for API communication.',
      'Used in config parsing and metadata transport between services and client layers.',
    ],
    keyScripts: [
      { scriptName: 'server/src/config.rs' },
      { scriptName: 'server/src/state.rs' },
      { scriptName: 'server/src/routes/' },
    ],
    category: 'backend',
  },
  {
    name: 'UUID',
    version: 'v1',
    usageArea: 'Unique identifiers for entities and assets',
    importance: 'Medium',
    details: [
      'Provides globally unique IDs for records, assets, and backend-tracked objects.',
      'Reduces collision risk in distributed or concurrent content workflows.',
    ],
    keyScripts: [
      { scriptName: 'server/src/state.rs' },
      { scriptName: 'server/src/storage/' },
      { scriptName: 'src/tools/SceneSerializer.ts' },
    ],
    category: 'backend',
  },
  {
    name: 'Chrono',
    version: 'v0.4',
    usageArea: 'Date/time handling across backend models',
    importance: 'Medium',
    details: [
      'Handles timestamp creation and formatting for persisted entities and logs.',
      'Supports temporal sorting and lifecycle metadata in backend records.',
    ],
    keyScripts: [
      { scriptName: 'server/src/state.rs' },
      { scriptName: 'server/src/db/' },
      { scriptName: 'server/src/routes/' },
    ],
    category: 'backend',
  },
  {
    name: 'Clap',
    version: 'v4',
    usageArea: 'Server CLI and environment-driven configuration',
    importance: 'Low',
    details: [
      'Parses CLI options used when launching backend services in different environments.',
      'Simplifies operational controls for local development and deployment startup.',
    ],
    keyScripts: [
      { scriptName: 'server/src/main.rs' },
      { scriptName: 'server/src/config.rs' },
      { scriptName: 'justfile' },
    ],
    category: 'backend',
  },
  {
    name: 'dotenvy',
    version: 'v0.15',
    usageArea: 'Loading environment variables from local env files',
    importance: 'Medium',
    details: [
      'Loads local environment variables for backend startup and service credentials.',
      'Keeps local configuration consistent with expected runtime flags and secrets.',
    ],
    keyScripts: [
      { scriptName: 'server/src/main.rs' },
      { scriptName: 'server/src/config.rs' },
      { scriptName: 'Caddyfile.dev' },
    ],
    category: 'backend',
  },
  {
    name: 'Tracing + Tracing Subscriber',
    version: 'v0.1 + v0.3',
    usageArea: 'Backend observability and structured logging',
    importance: 'Medium',
    details: [
      'Captures structured events and spans to aid debugging and production diagnostics.',
      'Makes distributed operation flow easier to inspect across HTTP and storage paths.',
    ],
    keyScripts: [
      { scriptName: 'server/src/main.rs' },
      { scriptName: 'server/src/error.rs' },
      { scriptName: 'server/src/proxy.rs' },
    ],
    category: 'backend',
  },
  {
    name: 'thiserror',
    version: 'v2',
    usageArea: 'Custom backend error types and propagation',
    importance: 'Medium',
    details: [
      'Defines ergonomic custom error enums for API/storage failures.',
      'Standardizes error mapping before responses are returned to callers.',
    ],
    keyScripts: [
      { scriptName: 'server/src/error.rs' },
      { scriptName: 'server/src/main.rs' },
      { scriptName: 'server/src/routes/' },
    ],
    category: 'backend',
  },
  {
    name: 'Caddy',
    usageArea: 'Reverse proxy and static frontend hosting in deployment setup',
    importance: 'High',
    details: [
      'Routes incoming traffic to frontend assets and backend services.',
      'Centralizes host, TLS, and reverse proxy behavior for deployment and local parity.',
    ],
    keyScripts: [
      { scriptName: 'Caddyfile' },
      { scriptName: 'Caddyfile.dev' },
      { scriptName: 'mprocs.yaml' },
    ],
    category: 'infrastructure',
  },
  {
    name: 'SeaweedFS',
    usageArea: 'Local object/file storage in development orchestration',
    importance: 'Medium',
    details: [
      'Provides local object storage behavior similar to cloud-style blob backends.',
      'Supports end-to-end testing of upload and retrieval flows during development.',
    ],
    keyScripts: [
      { scriptName: 'mprocs.yaml' },
      { scriptName: 'justfile' },
      { scriptName: 'server/src/storage/' },
    ],
    category: 'infrastructure',
  },
  {
    name: 'AWS S3',
    usageArea: 'Remote object storage for production-like asset persistence',
    importance: 'High',
    details: [
      'Backs durable remote storage for uploaded assets and derived media outputs.',
      'Used for production-like validation of cloud persistence and retrieval behavior.',
    ],
    keyScripts: [
      { scriptName: 'server/src/storage/' },
      { scriptName: 'server/src/config.rs' },
      { scriptName: 'docs/Server.md' },
    ],
    category: 'infrastructure',
  },
  {
    name: 'WebXR Browser APIs',
    usageArea: 'Browser XR device/session integration for immersive mode',
    importance: 'High',
    details: [
      'Enables headset/controller session lifecycle and immersive rendering transitions.',
      'Coordinates browser XR capabilities with scene and interaction management layers.',
    ],
    keyScripts: [
      { scriptName: 'src/components/SceneComponent.tsx' },
      { scriptName: 'src/tools/VRWorkspacePicker.ts' },
      { scriptName: 'src/tools/ARPassthroughController.ts' },
    ],
    category: 'infrastructure',
  },
  {
    name: 'pnpm',
    usageArea: 'Node dependency management and script execution',
    importance: 'High',
    details: [
      'Installs and locks frontend/runtime dependencies for reproducible builds.',
      'Executes project scripts for build, lint, and local development tasks.',
    ],
    keyScripts: [
      { scriptName: 'package.json' },
      { scriptName: 'pnpm-lock.yaml' },
      { scriptName: 'pnpm-workspace.yaml' },
    ],
    category: 'dev-tools',
  },
  {
    name: 'Cargo',
    usageArea: 'Rust dependency/build management',
    importance: 'High',
    details: [
      'Resolves Rust crate dependencies and compiles backend workspace crates.',
      'Supports deterministic backend builds for local and CI workflows.',
    ],
    keyScripts: [
      { scriptName: 'Cargo.toml' },
      { scriptName: 'server/Cargo.toml' },
      { scriptName: 'server/src/main.rs' },
    ],
    category: 'dev-tools',
  },
  {
    name: 'Just',
    usageArea: 'Convenient command orchestration for local workflows',
    importance: 'Medium',
    details: [
      'Defines shorthand automation commands for frequent local project operations.',
      'Reduces command complexity for multi-service development startup tasks.',
    ],
    keyScripts: [
      { scriptName: 'justfile' },
      { scriptName: 'README.md' },
      { scriptName: 'mprocs.yaml' },
    ],
    category: 'dev-tools',
  },
  {
    name: 'mprocs',
    usageArea: 'Multi-process local dev runtime (frontend, backend, caddy, seaweedfs)',
    importance: 'Medium',
    details: [
      'Runs multiple local services in parallel from a single terminal dashboard.',
      'Improves day-to-day developer feedback loop for full-stack integration checks.',
    ],
    keyScripts: [
      { scriptName: 'mprocs.yaml' },
      { scriptName: 'justfile' },
      { scriptName: 'README.md' },
    ],
    category: 'dev-tools',
  },
  {
    name: 'ESLint + TypeScript ESLint',
    version: 'v9 + v8',
    usageArea: 'Code quality and static linting rules for TS/React',
    importance: 'Medium',
    details: [
      'Enforces style and correctness checks for TypeScript and React code paths.',
      'Catches quality issues early before runtime, build, or review stages.',
    ],
    keyScripts: [
      { scriptName: 'eslint.config.js' },
      { scriptName: 'package.json' },
      { scriptName: 'src/components/TechStackPage.tsx' },
    ],
    category: 'dev-tools',
  },
];

export const categoryOrder: TechCategory[] = ['frontend', 'backend', 'infrastructure', 'dev-tools'];

export const categoryLabels: Record<TechCategory, string> = {
  frontend: 'Frontend',
  backend: 'Backend',
  infrastructure: 'Infrastructure & Services',
  'dev-tools': 'Development Tools',
};

export const categoryDescriptions: Record<TechCategory, string> = {
  frontend: 'UI rendering, XR client logic, and browser-side runtime dependencies.',
  backend: 'Server runtime, APIs, storage access, and backend support libraries.',
  infrastructure: 'Serving/proxy layers and external platform services used by the project.',
  'dev-tools': 'Build, lint, and local orchestration tools used by contributors.',
};

