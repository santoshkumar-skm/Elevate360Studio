/**
 * Practical Integration Example - How to Add Workspace Loading to Your App
 * 
 * This file shows a complete, working example of integrating workspace loading
 * into your React application using the new AssetBrowser functionality.
 */

import { useState } from 'react';
import { WorkspaceBrowser } from '../components/WorkspaceBrowser';
import type { SceneManager } from '../tools/SceneManager';

/**
 * Example: Add a "Load Workspace" button that opens the WorkspaceBrowser
 * 
 * This is the simplest integration - just add this component to your app
 * where you want workspace loading functionality.
 */
export function WorkspaceLoaderButton({ sceneManager }: { sceneManager: SceneManager }) {
    const [showBrowser, setShowBrowser] = useState(false);
    const [lastLoaded, setLastLoaded] = useState<string | null>(null);

    const handleWorkspaceLoaded = (workspaceName: string) => {
        console.log(`Successfully loaded workspace: ${workspaceName}`);
        setLastLoaded(workspaceName);
        setShowBrowser(false);
        
        // Optional: Show a success notification to the user
        // showNotification(`Workspace "${workspaceName}" loaded successfully!`);
    };

    return (
        <>
            <button 
                onClick={() => setShowBrowser(true)}
                className="workspace-load-button"
            >
                📁 Load Workspace
            </button>

            {lastLoaded && (
                <div className="last-loaded-info">
                    Last loaded: {lastLoaded}
                </div>
            )}

            {showBrowser && (
                <div className="workspace-browser-modal">
                    <WorkspaceBrowser
                        sceneManager={sceneManager}
                        onClose={() => setShowBrowser(false)}
                        onWorkspaceLoaded={handleWorkspaceLoaded}
                    />
                </div>
            )}

            <style>{`
                .workspace-load-button {
                    padding: 10px 20px;
                    background: #00bde3;
                    color: white;
                    border: none;
                    border-radius: 6px;
                    cursor: pointer;
                    font-size: 14px;
                    font-weight: 500;
                }

                .workspace-load-button:hover {
                    background: #4c5a60;
                }

                .last-loaded-info {
                    margin-top: 8px;
                    font-size: 12px;
                    color: #666;
                }

                .workspace-browser-modal {
                    position: fixed;
                    top: 0;
                    left: 0;
                    right: 0;
                    bottom: 0;
                    background: rgba(0, 0, 0, 0.5);
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    z-index: 1000;
                }

                .workspace-browser-modal > div {
                    width: 90%;
                    max-width: 1200px;
                    height: 80%;
                    background: #0f1619;
                    border-radius: 8px;
                    overflow: hidden;
                }
            `}</style>
        </>
    );
}

/**
 * Example: Integration into existing App component
 * 
 * Shows how to add the WorkspaceLoaderButton to your main app layout.
 */
export function ExampleAppIntegration() {
    // This is pseudo-code showing where to place the button
    
    return (
        `
        function App() {
            const sceneManager = useSceneManager(); // Your existing SceneManager hook
            
            return (
                <div className="app">
                    <header className="app-header">
                        <h1>Your VR App</h1>
                        
                        {/* Add the workspace loader button to your toolbar */}
                        <div className="toolbar">
                            <WorkspaceLoaderButton sceneManager={sceneManager} />
                            {/* Your other buttons */}
                        </div>
                    </header>
                    
                    <main className="app-content">
                        {/* Your 3D canvas and other content */}
                    </main>
                </div>
            );
        }
        `
    );
}

/**
 * Example: Custom integration with notifications
 * 
 * Shows how to add custom notifications and error handling.
 */
export function WorkspaceLoaderWithNotifications({ 
    sceneManager 
}: { 
    sceneManager: SceneManager 
}) {
    const [showBrowser, setShowBrowser] = useState(false);
    const [notification, setNotification] = useState<{
        type: 'success' | 'error';
        message: string;
    } | null>(null);

    const handleWorkspaceLoaded = (workspaceName: string) => {
        setShowBrowser(false);
        setNotification({
            type: 'success',
            message: `"${workspaceName}" loaded successfully!`
        });
        
        // Auto-hide notification after 3 seconds
        setTimeout(() => setNotification(null), 3000);
    };

    return (
        <>
            <button onClick={() => setShowBrowser(true)}>
                Load Workspace
            </button>

            {notification && (
                <div className={`notification ${notification.type}`}>
                    {notification.message}
                    <button onClick={() => setNotification(null)}>✕</button>
                </div>
            )}

            {showBrowser && (
                <div className="modal-overlay" onClick={() => setShowBrowser(false)}>
                    <div className="modal-content" onClick={e => e.stopPropagation()}>
                        <WorkspaceBrowser
                            sceneManager={sceneManager}
                            onClose={() => setShowBrowser(false)}
                            onWorkspaceLoaded={handleWorkspaceLoaded}
                        />
                    </div>
                </div>
            )}

            <style>{`
                .notification {
                    position: fixed;
                    top: 20px;
                    right: 20px;
                    padding: 16px 24px;
                    border-radius: 6px;
                    display: flex;
                    align-items: center;
                    gap: 12px;
                    box-shadow: 0 4px 12px rgba(0, 0, 0, 0.3);
                    animation: slideIn 0.3s ease-out;
                    z-index: 2000;
                }

                .notification.success {
                    background: #44cc00;
                    color: #0f1619;
                }

                .notification.error {
                    background: #c42b1c;
                    color: white;
                }

                .notification button {
                    background: transparent;
                    border: none;
                    color: white;
                    cursor: pointer;
                    font-size: 18px;
                    padding: 0 4px;
                }

                @keyframes slideIn {
                    from {
                        transform: translateX(400px);
                        opacity: 0;
                    }
                    to {
                        transform: translateX(0);
                        opacity: 1;
                    }
                }

                .modal-overlay {
                    position: fixed;
                    inset: 0;
                    background: rgba(0, 0, 0, 0.7);
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    z-index: 1000;
                }

                .modal-content {
                    width: 90vw;
                    max-width: 1200px;
                    height: 80vh;
                    background: #0f1619;
                    border-radius: 12px;
                    overflow: hidden;
                }
            `}</style>
        </>
    );
}

/**
 * Example: Replacing the old LoadWorkspace button
 * 
 * If you have an existing "Load Workspace" button that uses the file picker,
 * you can replace it with this new implementation while keeping the same behavior.
 */
export function MigrationExample() {
    return `
        // BEFORE (old implementation using file picker only):
        <button onClick={() => sceneManager.loadWorkspaceFromFile()}>
            Load Workspace
        </button>

        // AFTER (new implementation with AssetBrowser):
        <WorkspaceLoaderButton sceneManager={sceneManager} />
        
        // Now users can:
        // 1. Browse server workspaces from public/workspaces/
        // 2. Still use their own files via "Choose from Computer" button
        // Both options in one UI!
    `;
}

/**
 * Step-by-step integration guide:
 * 
 * 1. Import the WorkspaceLoaderButton component
 *    import { WorkspaceLoaderButton } from './examples/WorkspaceLoaderIntegration';
 * 
 * 2. Add it to your app where you want workspace loading
 *    <WorkspaceLoaderButton sceneManager={sceneManager} />
 * 
 * 3. That's it! The component handles everything else.
 * 
 * The component provides:
 * - Button to open workspace browser
 * - Modal with workspace selection
 * - Server workspaces from public/workspaces/
 * - Local file picker option
 * - Loading states
 * - Error handling
 * - Success feedback
 */
