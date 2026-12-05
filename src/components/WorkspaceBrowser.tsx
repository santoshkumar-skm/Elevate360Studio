/**
 * WorkspaceBrowser - A specialized AssetBrowser for workspace selection
 * 
 * This component demonstrates how to use the AssetBrowser for workspace loading.
 * It can be used as a reference for implementing workspace selection in your UI.
 */

import React, { useState } from 'react';
import { AssetBrowser } from './AssetBrowser';
import type { Asset } from '../assets/AssetProvider';
import { loadWorkspaceFromAsset } from '../assets/WorkspaceAssetLoader';
import type { SceneManager } from '../tools/SceneManager';
import './WorkspaceBrowser.css';

export interface WorkspaceBrowserProps {
    /**
     * SceneManager instance for loading workspaces
     */
    sceneManager: SceneManager;

    /**
     * Callback when browser is closed/cancelled
     */
    onClose?: () => void;

    /**
     * Callback when workspace is successfully loaded
     */
    onWorkspaceLoaded?: (workspaceName: string) => void;
}

export const WorkspaceBrowser: React.FC<WorkspaceBrowserProps> = ({
    sceneManager,
    onClose,
    onWorkspaceLoaded,
}) => {
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const [saveMessage, setSaveMessage] = useState<string | null>(null);
    const [refreshKey, setRefreshKey] = useState(0);

    // Name-prompt dialog state
    const [showNameDialog, setShowNameDialog] = useState(false);
    const [pendingName, setPendingName] = useState('');

    const handleAssetSelect = async (asset: Asset) => {
        setLoading(true);
        setError(null);

        try {
            await loadWorkspaceFromAsset(asset, {
                sceneManager,
                onLoadStart: () => {
                    console.log('Loading workspace...');
                },
                onLoadSuccess: (workspaceName) => {
                    console.log('Workspace loaded successfully!');
                    onWorkspaceLoaded?.(workspaceName || asset.name);
                    onClose?.();
                },
                onLoadError: (err) => {
                    setError(err.message);
                },
            });
        } catch (err) {
            // Error already handled in loadWorkspaceFromAsset
            setLoading(false);
        }
    };

    const handleSaveWorkspace = async () => {
        // If this is a new workspace (no server ID yet), prompt for a name first
        if (!sceneManager.getServerWorkspaceId()) {
            const current = sceneManager.getWorkspaceName() ?? '';
            setPendingName(current);
            setShowNameDialog(true);
            return;
        }
        await doSave();
    };

    const doSave = async (name?: string) => {
        setSaving(true);
        setSaveMessage(null);

        try {
            await sceneManager.saveWorkspaceToServer(name);
            const id = sceneManager.getServerWorkspaceId();
            setSaveMessage(`Workspace saved to server${id ? ` (id: ${id})` : ''}`);
            // Refresh the asset list so the newly saved workspace appears
            setRefreshKey(k => k + 1);
            // Auto-dismiss after 3 seconds
            setTimeout(() => setSaveMessage(null), 3000);
        } catch (err) {
            const msg = err instanceof Error ? err.message : 'Save failed';
            setError(msg);
        } finally {
            setSaving(false);
        }
    };

    const handleNameDialogConfirm = () => {
        const trimmed = pendingName.trim();
        if (!trimmed) return;
        setShowNameDialog(false);
        doSave(trimmed);
    };

    const handleNameDialogCancel = () => {
        setShowNameDialog(false);
    };

    return (
        <div className="workspace-browser-wrapper">
            {/* Name-prompt dialog */}
            {showNameDialog && (
                <div className="workspace-name-dialog-backdrop">
                    <div className="workspace-name-dialog">
                        <h3 className="workspace-name-dialog-title">Name Your Workspace</h3>
                        <input
                            className="workspace-name-dialog-input"
                            type="text"
                            placeholder="Enter workspace name…"
                            value={pendingName}
                            onChange={e => setPendingName(e.target.value)}
                            onKeyDown={e => {
                                if (e.key === 'Enter') handleNameDialogConfirm();
                                if (e.key === 'Escape') {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    handleNameDialogCancel();
                                }
                            }}
                            autoFocus
                        />
                        <div className="workspace-name-dialog-actions">
                            <button
                                className="workspace-name-dialog-btn workspace-name-dialog-btn--cancel"
                                onClick={handleNameDialogCancel}
                            >
                                Cancel
                            </button>
                            <button
                                className="workspace-name-dialog-btn workspace-name-dialog-btn--save"
                                onClick={handleNameDialogConfirm}
                                disabled={!pendingName.trim()}
                            >
                                💾 Save
                            </button>
                        </div>
                    </div>
                </div>
            )}
            {loading && (
                <div className="workspace-loading-overlay">
                    <div className="spinner" />
                    <p>Loading workspace...</p>
                </div>
            )}
            {saving && (
                <div className="workspace-loading-overlay">
                    <div className="spinner" />
                    <p>Saving workspace to server…</p>
                </div>
            )}
            {error && (
                <div className="workspace-error-banner">
                    <span>❌ {error}</span>
                    <button onClick={() => setError(null)}>✕</button>
                </div>
            )}
            {saveMessage && (
                <div className="workspace-success-banner">
                    <span>✅ {saveMessage}</span>
                    <button onClick={() => setSaveMessage(null)}>✕</button>
                </div>
            )}
            <div className="workspace-save-bar">
                <button
                    className="workspace-save-button"
                    onClick={handleSaveWorkspace}
                    disabled={saving}
                    title="Save current workspace to server"
                >
                    {saving ? '⏳ Saving…' : '💾 Save Workspace to Server'}
                </button>
            </div>
            <AssetBrowser
                key={refreshKey}
                assetType="workspace"
                onAssetSelect={handleAssetSelect}
                onCancel={onClose}
                title="Select Workspace"
                allowLocalFilePicker={true}
                allowUpload={true}
            />
        </div>
    );
};
