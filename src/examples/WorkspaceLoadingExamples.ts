/**
 * Workspace Loading with AssetBrowser - Examples
 * 
 * This file demonstrates various ways to use the AssetBrowser for workspace loading.
 * 
 * Note: This file contains example code in comments, so imports may appear unused.
 * @fileoverview Example code for workspace loading - imports used in commented examples
 */

// @ts-nocheck - This file contains example code with imports used in comments

import type { Asset } from '../assets/AssetProvider';
import type { SceneManager } from '../tools/SceneManager';
import { loadWorkspaceFromAsset, loadWorkspaceFromURL } from '../assets/WorkspaceAssetLoader';

/**
 * Example 1: Basic Usage with WorkspaceBrowser Component
 * 
 * The simplest way to let users select and load workspaces.
 * This component handles everything for you.
 */
export function example1_UseWorkspaceBrowser(sceneManager: SceneManager) {
    // Suppress unused warning - this is an example
    void sceneManager;
    
    // In your React component:
    /*
    import { WorkspaceBrowser } from './components/WorkspaceBrowser';
    
    function MyApp() {
        const [showBrowser, setShowBrowser] = useState(false);
        
        return (
            <div>
                <button onClick={() => setShowBrowser(true)}>
                    Load Workspace
                </button>
                
                {showBrowser && (
                    <WorkspaceBrowser
                        sceneManager={sceneManager}
                        onClose={() => setShowBrowser(false)}
                        onWorkspaceLoaded={(name) => {
                            console.log(`Loaded: ${name}`);
                            setShowBrowser(false);
                        }}
                    />
                )}
            </div>
        );
    }
    */
}

/**
 * Example 2: Direct AssetBrowser Integration
 * 
 * Use AssetBrowser directly for more control over the UI and loading process.
 */
export function example2_DirectAssetBrowser(sceneManager: SceneManager) {
    // Suppress unused warning - this is an example
    void sceneManager;
    
    // In your React component:
    /*
    import { AssetBrowser } from './components/AssetBrowser';
    import { loadWorkspaceFromAsset } from './assets/WorkspaceAssetLoader';
    
    function MyWorkspaceSelector() {
        const handleWorkspaceSelect = async (asset: Asset) => {
            try {
                await loadWorkspaceFromAsset(asset, {
                    sceneManager,
                    onLoadStart: () => console.log('Loading...'),
                    onLoadSuccess: (name) => console.log('Success!', name),
                    onLoadError: (error) => console.error('Error:', error),
                });
            } catch (error) {
                // Handle error
            }
        };
        
        return (
            <AssetBrowser
                assetType="workspace"
                onAssetSelect={handleWorkspaceSelect}
                title="Select Workspace"
                allowLocalFilePicker={true}
            />
        );
    }
    */
}

/**
 * Example 3: Programmatic Workspace Loading
 * 
 * Load a workspace directly from a URL without showing the browser.
 */
export async function example3_LoadWorkspaceDirectly(sceneManager: SceneManager) {
    try {
        await loadWorkspaceFromURL('workspaces/sample-workspace-1.json', {
            sceneManager,
            onLoadStart: () => {
                console.log('Loading workspace...');
            },
            onLoadSuccess: (name) => {
                console.log(`Workspace loaded: ${name}`);
            },
            onLoadError: (error) => {
                console.error('Failed to load workspace:', error);
            },
        });
    } catch (error) {
        console.error('Error:', error);
    }
}

/**
 * Example 4: Custom AssetProvider for Cloud Storage
 * 
 * Extend the system with your own cloud storage provider.
 * This is for future implementation when you want to connect to cloud storage.
 */
export function example4_CloudStorageProvider() {
    /*
    import { IAssetProvider, Asset, AssetType, AssetManager } from './assets/AssetProvider';
    
    class MyCloudProvider implements IAssetProvider {
        readonly id = 'my-cloud';
        readonly name = 'My Cloud Storage';
        
        private apiUrl: string;
        private token: string;
        
        constructor(apiUrl: string, token: string) {
            this.apiUrl = apiUrl;
            this.token = token;
        }
        
        async getAssets(type: AssetType): Promise<Asset[]> {
            // Fetch workspaces from your cloud storage
            const response = await fetch(`${this.apiUrl}/workspaces`, {
                headers: {
                    'Authorization': `Bearer ${this.token}`,
                },
            });
            
            const data = await response.json();
            
            return data.workspaces.map((ws: any) => ({
                id: ws.id,
                name: ws.name,
                url: ws.downloadUrl,
                type: 'workspace' as const,
                metadata: {
                    description: ws.description,
                    cloudId: ws.id,
                    lastModified: ws.lastModified,
                },
            }));
        }
        
        async isAvailable(): Promise<boolean> {
            // Check if user is authenticated
            return !!this.token;
        }
    }
    
    // Register your provider
    const assetManager = AssetManager.getInstance();
    const cloudProvider = new MyCloudProvider('https://api.mycloud.com', 'user-token');
    assetManager.registerProvider(cloudProvider);
    
    // Now users can select between "Local Assets" and "My Cloud Storage" in the AssetBrowser
    */
}

/**
 * Example 5: Integrating with Existing UI Manager
 * 
 * Update your existing button handlers to use the new AssetBrowser.
 */
export function example5_UpdateUIManager() {
    /*
    // In UIManager.ts, update the ButtonLoadWorkspace handler:
    
    buttonControls.set("ButtonLoadWorkspace", async function () {
        // Show the WorkspaceBrowser component
        // You'll need to integrate this with your React UI
        
        // Option 1: Use the traditional file picker (existing behavior)
        if (UIManager.sceneManager) {
            UIManager.sceneManager.loadWorkspaceFromFile()
                .catch((error) => {
                    console.error("Failed to load workspace:", error);
                });
        }
        
        // Option 2: Show the AssetBrowser modal
        // This requires integrating React with your Babylon.js UI
        // See the documentation for UI integration patterns
    });
    */
}

/**
 * Example 6: Adding Custom Workspace Metadata
 * 
 * You can extend workspace assets with custom metadata for better UX.
 */
export function example6_CustomWorkspaceMetadata() {
    /*
    // In LocalAssetProvider, add more metadata to workspaces:
    
    {
        id: 'workspace-sample-1',
        name: 'Interactive Multi-Scene Experience',
        url: 'workspaces/sample-workspace-1.json',
        type: 'workspace',
        thumbnailUrl: 'workspaces/thumbnails/sample-1.jpg', // Custom thumbnail
        metadata: {
            description: 'A demo workspace with multiple scenes',
            author: 'Your Name',
            version: '1.0.0',
            sceneCount: 4,
            tags: ['demo', 'multi-scene', 'interactive'],
            difficulty: 'beginner',
            estimatedTime: '5 minutes',
        },
    }
    
    // Then in your UI, you can display this rich metadata to help users choose
    */
}

/**
 * Example 7: Filtering and Searching Workspaces
 * 
 * The AssetBrowser includes built-in search functionality.
 * Users can search by workspace name or URL.
 */
export function example7_SearchFeature() {
    /*
    // The search is built-in! Users can:
    // 1. Type in the search box to filter workspaces by name
    // 2. Search terms are case-insensitive
    // 3. Matches against both name and URL
    
    // You can extend this by adding searchable tags to metadata:
    {
        id: 'workspace-gallery',
        name: 'Art Gallery Tour',
        url: 'workspaces/gallery.json',
        type: 'workspace',
        metadata: {
            description: 'Virtual art gallery experience',
            tags: ['art', 'gallery', 'tour', 'museum'], // Searchable tags
        },
    }
    */
}

/**
 * Summary: Integration Steps
 * 
 * 1. Add workspace assets to LocalAssetProvider (already done in AssetProvider.ts)
 * 2. Use WorkspaceBrowser component in your React UI for easy integration
 * 3. Or use AssetBrowser directly with assetType="workspace" for more control
 * 4. Enable allowLocalFilePicker={true} to let users load from their computer
 * 5. For future: implement cloud storage by creating a custom IAssetProvider
 * 
 * The system is modular and ready for cloud storage integration!
 */
