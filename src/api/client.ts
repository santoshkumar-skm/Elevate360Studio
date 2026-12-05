import {cloudEnabled,removeCloud,saveCloud} from './cloud';
/**
 * API Client — centralised helpers for talking to the backend.
 *
 * In development, Vite proxies `/api/*` and content paths to the Rust server.
 * In production the Rust server serves everything itself.
 */
import { createSHA256 } from 'hash-wasm';

// ── Types matching backend DTOs ────────────────────────────────────────────

export interface AssetDto {
    id: string;
    name: string;
    url: string;
    type: string;
    thumbnailUrl: string | null;
    contentType: string | null;
    size: number | null;
    metadata: Record<string, unknown> | null;
    createdAt: string;
    updatedAt: string;
}

export interface WorkspaceDto {
    id: string;
    name: string;
    description: string | null;
    url: string;
    version: string | null;
    startSceneId: string | null;
    sceneCount: number | null;
    thumbnailUrl: string | null;
    createdAt: string;
    updatedAt: string;
}

export interface WorkspaceManifestDto {
    workspaces: { name: string; url: string }[];
}

export interface ScanResult {
    added: number;
    skipped: number;
}

// ── Base URL ───────────────────────────────────────────────────────────────

/**
 * Returns the API base URL.
 * Falls back to empty string (same origin) unless overridden.
 */
function apiBase(): string {
    return (window as any).__XR_API_BASE ?? '';
}

// ── Assets ─────────────────────────────────────────────────────────────────

/**
 * List assets, optionally filtered by type.
 */
export async function fetchAssets(type?: string): Promise<AssetDto[]> {
    const params = type && type !== 'all' ? `?type=${encodeURIComponent(type)}` : '';
    const resp = await fetch(`${apiBase()}/api/assets${params}`);
    if (!resp.ok) throw new Error(`Failed to fetch assets: ${resp.status}`);
    return resp.json();
}

/**
 * Upload a new asset (multipart).
 *
 * @returns The created asset DTO.
 */
export async function uploadAsset(opts: {
    file: File;
    type: string;
    name?: string;
    thumbnail?: File;
    metadata?: Record<string, unknown>;
}): Promise<AssetDto> {
    const form = new FormData();
    form.append('file', opts.file);
    form.append('type', opts.type);
    if (opts.name) form.append('name', opts.name);
    if (opts.thumbnail) form.append('thumbnail', opts.thumbnail);
    if (opts.metadata) form.append('metadata', JSON.stringify(opts.metadata));

    const resp = await fetch(`${apiBase()}/api/assets`, { method: 'POST', body: form });
    if (!resp.ok) throw new Error(`Failed to upload asset: ${resp.status}`);
    return resp.json();
}

/**
 * Delete an asset by ID.
 */
export async function deleteAsset(id: string): Promise<void> {
    if (cloudEnabled) return removeCloud(id);
    const resp = await fetch(`${apiBase()}/api/assets/${encodeURIComponent(id)}`, {
        method: 'DELETE',
    });
    if (!resp.ok && resp.status !== 204)
        throw new Error(`Failed to delete asset: ${resp.status}`);
}

/**
 * Scan storage for untracked files and register them in the database.
 */
export async function scanAssets(): Promise<ScanResult> {
    const resp = await fetch(`${apiBase()}/api/assets/scan`, { method: 'POST' });
    if (!resp.ok) throw new Error(`Failed to scan assets: ${resp.status}`);
    return resp.json();
}

/**
 * Batch-generate thumbnails for existing image/environment assets that
 * don't have one yet.
 */
export async function generateThumbnails(): Promise<{ generated: number; skipped: number }> {
    const resp = await fetch(`${apiBase()}/api/assets/generate-thumbnails`, { method: 'POST' });
    if (!resp.ok) throw new Error(`Failed to generate thumbnails: ${resp.status}`);
    return resp.json();
}

// ── Direct (presigned) upload ──────────────────────────────────────────────

/**
 * Compute the SHA-256 hex digest of a File using streaming 4 MB chunks so
 * the entire file is never held in memory at once.
 *
 * @param file - File object to hash.
 * @param onProgress - Optional callback called with percentage [0-100] after
 *   each chunk is processed. Useful for showing a progress bar during hashing.
 */
export async function computeFileSha256(
    file: File,
    onProgress?: (pct: number) => void,
): Promise<string> {
    const CHUNK = 64 * 1024 * 1024; // 64 MB — frequent progress updates without large GC spikes
    // createSHA256 loads the WASM module; subsequent calls reuse the cached module
    const hasher = await createSHA256();
    hasher.init();
    let offset = 0;

    console.log(`[sha256] Start hashing "${file.name}" (${(file.size / 1048576).toFixed(1)} MB) [hash-wasm/WASM]`);
    const t0 = performance.now();

    while (offset < file.size) {
        const end = Math.min(offset + CHUNK, file.size);
        const buf = await file.slice(offset, end).arrayBuffer();
        hasher.update(new Uint8Array(buf));
        offset = end;
        const pct = Math.round((offset / file.size) * 100);
        const elapsed = (performance.now() - t0) / 1000;
        const mbps = elapsed > 0 ? (offset / 1048576 / elapsed).toFixed(0) : '—';
        console.log(`[sha256] ${pct}%  ${(offset / 1048576).toFixed(0)}/${(file.size / 1048576).toFixed(0)} MB  ${mbps} MB/s  ${elapsed.toFixed(1)}s`);
        if (onProgress) onProgress(pct);
    }

    const hex = hasher.digest('hex');
    console.log(`[sha256] Done in ${(performance.now() - t0).toFixed(0)} ms → ${hex.slice(0, 16)}…`);
    return hex;
}

/** Discriminated result from requestDirectUpload. */
export type RequestUploadResult =
    | { existing: true; asset: AssetDto }
    | { existing: false; presignedUrl: string; uploadKey: string; expiresIn: number };

/**
 * Ask the server for a presigned PUT URL for a direct browser→S3 upload.
 *
 * The server uses the SHA-256 hash to check for deduplication first. If the
 * asset already exists the existing `AssetDto` is returned and no upload is
 * needed. Otherwise a presigned URL is returned.
 */
export async function requestDirectUpload(opts: {
    type: string;
    filename: string;
    contentType: string;
    size: number;
    sha256Hash?: string;
}): Promise<RequestUploadResult> {
    const shaLog = opts.sha256Hash ? `${opts.sha256Hash.slice(0, 16)}…` : 'skipped';
    console.log(`[request-upload] Requesting presigned URL for "${opts.filename}" (sha256=${shaLog})`);
    const t0 = performance.now();

    const resp = await fetch(`${apiBase()}/api/assets/request-upload`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(opts),
    });
    if (!resp.ok) {
        const text = await resp.text();
        throw new Error(`request-upload failed ${resp.status}: ${text}`);
    }

    const data = await resp.json();
    console.log(`[request-upload] Server responded in ${(performance.now() - t0).toFixed(0)} ms`, data.existing ? '→ dedup hit' : `→ presigned URL (key=${data.uploadKey})`);

    if (data.existing) {
        return { existing: true, asset: data.asset };
    }
    return {
        existing: false,
        presignedUrl: data.presignedUrl,
        uploadKey: data.uploadKey,
        expiresIn: data.expiresIn,
    };
}

/**
 * PUT a File directly to S3 (or compatible storage) using a presigned URL.
 *
 * Uses XMLHttpRequest so upload progress events are available.
 *
 * @param presignedUrl - URL returned by requestDirectUpload.
 * @param file - File to upload.
 * @param contentType - Must match the Content-Type the presigned URL was
 *   signed for (passed to the server in requestDirectUpload).
 * @param onProgress - Optional callback with percentage [0-100].
 */
export function directUploadToS3(
    presignedUrl: string,
    file: File,
    contentType: string,
    onProgress?: (pct: number) => void,
): Promise<void> {
    return new Promise((resolve, reject) => {
        console.log(`[s3-put] Starting direct PUT to S3 for "${file.name}" (${(file.size / 1048576).toFixed(1)} MB)`);
        const t0 = performance.now();

        const xhr = new XMLHttpRequest();
        xhr.open('PUT', presignedUrl);
        xhr.setRequestHeader('Content-Type', contentType);

        xhr.upload.onprogress = (e) => {
            if (e.lengthComputable) {
                const pct = Math.round((e.loaded / e.total) * 100);
                const elapsed = ((performance.now() - t0) / 1000).toFixed(1);
                const mbps = (e.loaded / 1048576 / parseFloat(elapsed)).toFixed(1);
                console.log(`[s3-put] Progress: ${pct}% | ${(e.loaded / 1048576).toFixed(1)} MB sent | ${mbps} MB/s | ${elapsed}s elapsed`);
                if (onProgress) onProgress(pct);
            }
        };

        xhr.onload = () => {
            const elapsed = (performance.now() - t0).toFixed(0);
            if (xhr.status >= 200 && xhr.status < 300) {
                console.log(`[s3-put] Done in ${elapsed} ms (HTTP ${xhr.status})`);
                resolve();
            } else {
                console.error(`[s3-put] Failed: HTTP ${xhr.status} ${xhr.statusText} after ${elapsed} ms`);
                reject(new Error(`S3 PUT failed: ${xhr.status} ${xhr.statusText}`));
            }
        };

        xhr.onerror = () => {
            console.error('[s3-put] Network error during S3 PUT');
            reject(new Error('S3 PUT network error — check CORS configuration on your bucket'));
        };

        xhr.send(file);
    });
}

/**
 * Notify the server that the direct S3 upload is complete so it can register
 * the asset in the database and return an AssetDto.
 */
export async function finalizeDirectUpload(opts: {
    uploadKey: string;
    type: string;
    name: string;
    contentType: string;
    size: number;
    sha256Hash?: string;
    metadata?: Record<string, unknown>;
}): Promise<AssetDto> {
    console.log(`[finalize-upload] Finalizing upload for key="${opts.uploadKey}" name="${opts.name}"`);
    const t0 = performance.now();

    const resp = await fetch(`${apiBase()}/api/assets/finalize-upload`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(opts),
    });
    if (!resp.ok) {
        const text = await resp.text();
        throw new Error(`finalize-upload failed ${resp.status}: ${text}`);
    }

    const dto: AssetDto = await resp.json();
    console.log(`[finalize-upload] Done in ${(performance.now() - t0).toFixed(0)} ms → asset id=${dto.id}`);
    return dto;
}

// ── Workspaces ─────────────────────────────────────────────────────────────

/**
 * List all workspaces.
 */
export async function fetchWorkspaces(): Promise<WorkspaceDto[]> {
    const resp = await fetch(`${apiBase()}/api/workspaces`);
    if (!resp.ok) throw new Error(`Failed to fetch workspaces: ${resp.status}`);
    return resp.json();
}

/**
 * Get workspace manifest (format used by VRWorkspacePicker).
 */
export async function fetchWorkspaceManifest(): Promise<WorkspaceManifestDto> {
    const resp = await fetch(`${apiBase()}/api/workspaces/manifest`);
    if (!resp.ok) throw new Error(`Failed to fetch workspace manifest: ${resp.status}`);
    return resp.json();
}

/**
 * Get a single workspace's metadata.
 */
export async function fetchWorkspace(id: string): Promise<WorkspaceDto> {
    const resp = await fetch(`${apiBase()}/api/workspaces/${encodeURIComponent(id)}`);
    if (!resp.ok) throw new Error(`Failed to fetch workspace: ${resp.status}`);
    return resp.json();
}

/**
 * Get the raw workspace JSON data (WorkspaceData) for loading into the scene.
 */
export async function fetchWorkspaceData(id: string): Promise<unknown> {
    const resp = await fetch(`${apiBase()}/api/workspaces/${encodeURIComponent(id)}/data`);
    if (!resp.ok) throw new Error(`Failed to fetch workspace data: ${resp.status}`);
    return resp.json();
}

/**
 * Create (save) a new workspace.
 */
export async function createWorkspace(input: {
    name: string;
    description?: string;
    data: unknown;
}): Promise<WorkspaceDto> {
    if (cloudEnabled) return await saveCloud('workspace',input.name + '.json', new Blob([JSON.stringify(input.data)],{type:'application/json'})) as WorkspaceDto;
    const resp = await fetch(`${apiBase()}/api/workspaces`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
    });
    if (!resp.ok) throw new Error(`Failed to create workspace: ${resp.status}`);
    return resp.json();
}

/**
 * Update an existing workspace.
 */
export async function updateWorkspace(
    id: string,
    input: { name: string; description?: string; data: unknown },
): Promise<WorkspaceDto> {
    if (cloudEnabled) return await saveCloud('workspace',input.name, new Blob([JSON.stringify(input.data)],{type:'application/json'}), id) as WorkspaceDto;
    const resp = await fetch(`${apiBase()}/api/workspaces/${encodeURIComponent(id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
    });
    if (!resp.ok) throw new Error(`Failed to update workspace: ${resp.status}`);
    return resp.json();
}

/**
 * Delete a workspace by ID.
 */
export async function deleteWorkspace(id: string): Promise<void> {
    if (cloudEnabled) return removeCloud(id);
    const resp = await fetch(`${apiBase()}/api/workspaces/${encodeURIComponent(id)}`, {
        method: 'DELETE',
    });
    if (!resp.ok && resp.status !== 204)
        throw new Error(`Failed to delete workspace: ${resp.status}`);
}
