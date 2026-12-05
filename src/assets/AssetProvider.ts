import {cloudEnabled,listCloud,signedIn} from '../api/cloud';
/**
 * Asset type classification for filtering
 */
export type AssetType = 'image' | 'video' | 'environment' | 'workspace' | '3dmodel' | 'splat' | 'all';

/**
 * Represents a single asset item
 */
export interface Asset {
    id: string;
    name: string;
    url: string;
    type: AssetType;
    thumbnailUrl?: string;
    metadata?: {
        size?: number;
        width?: number;
        height?: number;
        duration?: number;
        description?: string;
        isLocalFile?: boolean;
        file?: File;
        [key: string]: any;
    };
}

/**
 * Abstract provider interface for asset sources
 * Allows for different implementations (local, cloud storage, etc.)
 */
export interface IAssetProvider {
    /**
     * Unique identifier for the provider
     */
    readonly id: string;

    /**
     * Display name for the provider
     */
    readonly name: string;

    /**
     * Fetch assets of a specific type
     * @param type - The type of assets to fetch, or 'all' for all types
     * @returns Promise resolving to array of assets
     */
    getAssets(type: AssetType): Promise<Asset[]>;

    /**
     * Check if provider is available/authenticated
     */
    isAvailable(): Promise<boolean>;
}

/**
 * Server-backed asset provider.
 *
 * Fetches asset metadata from the `/api/assets` endpoint.
 * Assets are served from the backend's storage layer (local disk or S3)
 * via direct URLs returned in each asset's `url` field.
 */
export class ServerAssetProvider implements IAssetProvider {
    readonly id = 'server';
    readonly name = 'Server Assets';

    async getAssets(type: AssetType): Promise<Asset[]> {
        try {
            if (cloudEnabled) return (await listCloud(type)).filter(a => a.type !== "workspace");
            const params = type && type !== 'all' ? `?type=${encodeURIComponent(type)}` : '';
            const resp = await fetch(`/api/assets${params}`);
            if (!resp.ok) {
                console.warn(`Server asset fetch failed (${resp.status}), returning empty list`);
                return [];
            }
            const dtos: any[] = await resp.json();
            return dtos.map((d) => ({
                id: d.id,
                name: d.name,
                url: d.url,
                type: d.type as AssetType,
                thumbnailUrl: d.thumbnailUrl ?? undefined,
                metadata: {
                    size: d.size ?? undefined,
                    ...(d.metadata ?? {}),
                },
            }));
        } catch (err) {
            console.warn('Failed to reach asset API, falling back to empty list:', err);
            return [];
        }
    }

    async isAvailable(): Promise<boolean> {
        if (cloudEnabled) return signedIn();
        try {
            const resp = await fetch('/api/assets?type=image', { method: 'HEAD' });
            return resp.ok;
        } catch {
            return false;
        }
    }
}

/**
 * Fallback local asset provider that shows a hardcoded list of known assets.
 * Used when the server API is not reachable (e.g. running via `vite dev`
 * without the Rust backend, or completely offline).
 */
export class LocalAssetProvider implements IAssetProvider {
    readonly id = 'local';
    readonly name = 'Local Assets';

    private assetManifest: Asset[] = [];
    private initialized = false;

    async initialize(): Promise<void> {
        if (this.initialized) return;

        this.assetManifest = [
            // Images
            // Videos
            // Environments
            { id: 'local-env-base',        name: 'Environment Base (Image)',      url: 'env/env01.jpg',   type: 'environment', thumbnailUrl: 'env/env01.jpg' },
            // 3D Models
            { id: 'local-3dmodel-cube-hollow', name: 'Hollow Cube',     url: '3d-models/cube-hollow.glb', type: '3dmodel', thumbnailUrl: '3d-models/cube-hollow.png' },
            // Gaussian Splats
            // Workspaces
        ];

        this.initialized = true;
    }

    async getAssets(type: AssetType): Promise<Asset[]> {
        await this.initialize();

        if (type === 'all') {
            return [...this.assetManifest];
        }

        return this.assetManifest.filter(asset => asset.type === type);
    }

    async isAvailable(): Promise<boolean> {
        return true;
    }
}

/**
 * Server-backed provider specifically for workspaces stored at /api/workspaces.
 * These are user-saved workspaces that can be loaded and deleted.
 */
export class ServerWorkspaceProvider implements IAssetProvider {
    readonly id = 'server-workspaces';
    readonly name = 'Server Workspaces';

    async getAssets(type: AssetType): Promise<Asset[]> {
        if (type !== 'all' && type !== 'workspace') return [];
        try {
            if (cloudEnabled) return listCloud('workspace');
            const resp = await fetch('/api/workspaces');
            if (!resp.ok) {
                console.warn(`Server workspace fetch failed (${resp.status}), returning empty list`);
                return [];
            }
            const dtos: any[] = await resp.json();
            return dtos.map((d) => ({
                id: d.id,
                name: d.name,
                url: d.url,
                type: 'workspace' as AssetType,
                thumbnailUrl: d.thumbnailUrl ?? undefined,
                metadata: {
                    description: d.description ?? undefined,
                    sceneCount: d.sceneCount ?? undefined,
                    version: d.version ?? undefined,
                },
            }));
        } catch (err) {
            console.warn('Failed to reach workspace API:', err);
            return [];
        }
    }

    async isAvailable(): Promise<boolean> {
        if (cloudEnabled) return signedIn();
        try {
            const resp = await fetch('/api/workspaces', { method: 'HEAD' });
            return resp.ok;
        } catch {
            return false;
        }
    }
}

/**
 * Asset manager singleton to manage multiple providers.
 *
 * On construction, registers a `ServerAssetProvider` as the primary source
 * and a `LocalAssetProvider` as fallback. The `ServerAssetProvider` is
 * preferred when the backend API is reachable.
 */
export class AssetManager {
    private static instance: AssetManager;
    private providers: Map<string, IAssetProvider> = new Map();

    private constructor() {
        // Server-backed provider for media assets (primary)
        this.registerProvider(new ServerAssetProvider());
        // Server-backed provider for saved workspaces
        this.registerProvider(new ServerWorkspaceProvider());
        // Local fallback (always available)
        this.registerProvider(new LocalAssetProvider());
    }

    static getInstance(): AssetManager {
        if (!AssetManager.instance) {
            AssetManager.instance = new AssetManager();
        }
        return AssetManager.instance;
    }

    registerProvider(provider: IAssetProvider): void {
        this.providers.set(provider.id, provider);
    }

    getProvider(id: string): IAssetProvider | undefined {
        return this.providers.get(id);
    }

    getAllProviders(): IAssetProvider[] {
        return Array.from(this.providers.values());
    }

    async getAvailableProviders(): Promise<IAssetProvider[]> {
        const providers = this.getAllProviders();
        const availability = await Promise.all(
            providers.map(p => p.isAvailable())
        );
        return providers.filter((_, index) => availability[index]);
    }

    /**
     * Get assets from all available providers
     */
    async getAllAssets(type: AssetType): Promise<Asset[]> {
        const availableProviders = await this.getAvailableProviders();
        const assetArrays = await Promise.all(
            availableProviders.map(p => p.getAssets(type))
        );
        // Deduplicate by id (server assets take priority)
        const seen = new Set<string>();
        const result: Asset[] = [];
        for (const asset of assetArrays.flat()) {
            if (!seen.has(asset.id)) {
                seen.add(asset.id);
                result.push(asset);
            }
        }
        return result;
    }
}
