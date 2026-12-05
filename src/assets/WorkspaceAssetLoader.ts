/**
 * WorkspaceAssetLoader - Modular workspace loading utilities
 * This module provides a flexible interface for loading workspaces from different sources
 */

import type { Asset } from './AssetProvider';
import type { SceneManager } from '../tools/SceneManager';

export interface WorkspaceLoadOptions {
    /**
     * The SceneManager instance to use for loading
     */
    sceneManager: SceneManager;

    /**
     * Callback when loading starts
     */
    onLoadStart?: () => void;

    /**
     * Callback when loading completes successfully
     */
    onLoadSuccess?: (workspaceName?: string) => void;

    /**
     * Callback when loading fails
     */
    onLoadError?: (error: Error) => void;
}

/**
 * Load a workspace from an Asset object (from AssetBrowser)
 */
export async function loadWorkspaceFromAsset(
    asset: Asset,
    options: WorkspaceLoadOptions
): Promise<void> {
    const { sceneManager, onLoadStart, onLoadSuccess, onLoadError } = options;

    try {
        onLoadStart?.();

        // Check if this is a local file (from file picker)
        if (asset.metadata?.isLocalFile && asset.metadata?.file) {
            const file = asset.metadata.file as File;
            const text = await file.text();
            const data = JSON.parse(text);
            await sceneManager.loadWorkspace(data);
            // Local files have no server ID
            sceneManager.setServerWorkspaceId(null);
            console.log(`Workspace loaded from local file: ${file.name}`);
            onLoadSuccess?.(`${file.name} (Local)`);
        } else {
            // Load from URL
            await sceneManager.loadWorkspaceFromURL(asset.url);
            // If the asset came from the server-workspaces provider, its id is
            // the database UUID — track it so saves UPDATE rather than INSERT.
            if (asset.metadata?._source === 'server') {
                sceneManager.setServerWorkspaceId(asset.id);
            } else {
                sceneManager.setServerWorkspaceId(null);
            }
            console.log(`Workspace loaded from URL: ${asset.url}`);
            onLoadSuccess?.(asset.name);
        }
    } catch (error) {
        const errorObj = error instanceof Error ? error : new Error('Failed to load workspace');
        console.error('Error loading workspace from asset:', errorObj);
        onLoadError?.(errorObj);
        throw errorObj;
    }
}

/**
 * Load a workspace from a local file using file picker
 * This is the traditional way - prompting user to select a file
 */
export async function loadWorkspaceFromFilePicker(
    options: WorkspaceLoadOptions
): Promise<void> {
    const { sceneManager, onLoadStart, onLoadSuccess, onLoadError } = options;

    try {
        onLoadStart?.();
        await sceneManager.loadWorkspaceFromFile();
        onLoadSuccess?.('Workspace from file');
    } catch (error) {
        const errorObj = error instanceof Error ? error : new Error('Failed to load workspace');
        console.error('Error loading workspace from file picker:', errorObj);
        onLoadError?.(errorObj);
        throw errorObj;
    }
}

/**
 * Load a workspace from a URL
 */
export async function loadWorkspaceFromURL(
    url: string,
    options: WorkspaceLoadOptions
): Promise<void> {
    const { sceneManager, onLoadStart, onLoadSuccess, onLoadError } = options;

    try {
        onLoadStart?.();
        await sceneManager.loadWorkspaceFromURL(url);
        console.log(`Workspace loaded from URL: ${url}`);
        onLoadSuccess?.(url);
    } catch (error) {
        const errorObj = error instanceof Error ? error : new Error('Failed to load workspace from URL');
        console.error('Error loading workspace from URL:', errorObj);
        onLoadError?.(errorObj);
        throw errorObj;
    }
}

/**
 * Future: Load workspace from cloud storage
 * This is a placeholder for future cloud storage integration
 */
export async function loadWorkspaceFromCloud(
    cloudPath: string,
    options: WorkspaceLoadOptions & {
        /**
         * Cloud provider ID (e.g., 'gdrive', 's3', 'azure')
         */
        providerId: string;
        
        /**
         * Authentication token
         */
        authToken?: string;
    }
): Promise<void> {
    const { onLoadStart, onLoadError, providerId, authToken } = options;

    try {
        onLoadStart?.();
        
        // TODO: Implement cloud storage integration
        // This would involve:
        // 1. Authenticating with the cloud provider using authToken
        // 2. Fetching the workspace data from cloudPath
        // 3. Loading the workspace into sceneManager
        
        // Suppress unused variable warnings - these will be used in future implementation
        void providerId;
        void authToken;
        void cloudPath;
        
        console.warn('Cloud storage integration not yet implemented');
        
        throw new Error('Cloud storage integration coming soon!');
    } catch (error) {
        const errorObj = error instanceof Error ? error : new Error('Failed to load workspace from cloud');
        console.error('Error loading workspace from cloud:', errorObj);
        onLoadError?.(errorObj);
        throw errorObj;
    }
}
