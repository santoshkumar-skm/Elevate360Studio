/**
 * WorkspaceSelector - Initial workspace selection screen
 * 
 * Allows users to:
 * - Load existing workspaces from server
 * - Create a new empty workspace
 * - Load from templates
 */

import React, { useState, useEffect, useRef } from 'react';
import { AssetBrowser } from './AssetBrowser';
import type { Asset } from '../assets/AssetProvider';
import './WorkspaceSelector.css';

export interface WorkspaceTemplate {
    id: string;
    name: string;
    description: string;
    thumbnail?: string;
    path: string;
}

export interface WorkspaceSelectorProps {
    /**
     * Callback when a workspace is selected
     */
    onWorkspaceSelect: (workspace: Asset | 'new' | WorkspaceTemplate) => void;

    /**
     * Callback when user cancels/closes the selector (optional)
     */
    onCancel?: () => void;
}

export const WorkspaceSelector: React.FC<WorkspaceSelectorProps> = ({
    onWorkspaceSelect,
    onCancel,
}) => {
    const isDev = import.meta.env.DEV;
    const [mode, setMode] = useState<'menu' | 'browse' | 'templates'>('menu');
    const [templates, setTemplates] = useState<WorkspaceTemplate[]>([]);
    const [loadingTemplates, setLoadingTemplates] = useState(false);

    // Parallax: track mouse offset from viewport centre and lerp CSS vars
    const containerRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const el = containerRef.current;
        if (!el) return;
        let targetX = 0, targetY = 0;
        let currentX = 0, currentY = 0;
        let rafId = 0;
        const onMove = (e: MouseEvent) => {
            targetX = e.clientX - window.innerWidth  / 2;
            targetY = e.clientY - window.innerHeight / 2;
        };
        const onLeave = () => { targetX = 0; targetY = 0; };
        const tick = () => {
            currentX += (targetX - currentX) * 0.08;
            currentY += (targetY - currentY) * 0.08;
            el.style.setProperty('--px', `${currentX.toFixed(2)}px`);
            el.style.setProperty('--py', `${currentY.toFixed(2)}px`);
            rafId = requestAnimationFrame(tick);
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseleave', onLeave);
        rafId = requestAnimationFrame(tick);
        return () => {
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseleave', onLeave);
            cancelAnimationFrame(rafId);
        };
    }, []);

    // Handle Escape key to close
    useEffect(() => {
        if (!onCancel) return;
        
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                onCancel();
            }
        };
        
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [onCancel]);

    // Load available templates
    useEffect(() => {
        const loadTemplates = async () => {
            setLoadingTemplates(true);
            try {
                // Try fetching templates from API first, fall back to static files
                let loadedTemplates: WorkspaceTemplate[] = [];

                try {
                    // Attempt API endpoint (assets of type 'workspace' tagged as template)
                    const resp = await fetch('/api/assets?type=workspace');
                    if (resp.ok) {
                        const dtos: any[] = await resp.json();
                        loadedTemplates = dtos
                            .filter((d: any) => d.metadata?.isTemplate)
                            .map((d: any) => ({
                                id: d.id,
                                name: d.name,
                                description: d.metadata?.description ?? 'Workspace template',
                                path: d.url,
                                thumbnail: d.thumbnailUrl ?? undefined,
                            }));
                    }
                } catch {
                    // API not available — fall through to static files
                }

                // Fall back to scanning static template files if API returned nothing
                if (loadedTemplates.length === 0) {
                    const templateFiles = ['template-01.json'];
                    const results = await Promise.all(
                        templateFiles.map(async (file): Promise<WorkspaceTemplate | null> => {
                            try {
                                const response = await fetch(`${import.meta.env.BASE_URL}data/workspace-templates/${file}`);
                                if (!response.ok) return null;
                                const data = await response.json();
                                return {
                                    id: file.replace('.json', ''),
                                    name: data.name || file.replace('.json', '').replace(/-/g, ' '),
                                    description: data.description || 'Workspace template',
                                    path: `${import.meta.env.BASE_URL}data/workspace-templates/${file}`,
                                    thumbnail: data.thumbnail,
                                };
                            } catch (err) {
                                console.warn(`Failed to load template ${file}:`, err);
                                return null;
                            }
                        })
                    );
                    loadedTemplates = results.filter((t): t is WorkspaceTemplate => t !== null);
                }

                setTemplates(loadedTemplates);
            } catch (err) {
                console.error('Failed to load templates:', err);
            } finally {
                setLoadingTemplates(false);
            }
        };

        loadTemplates();
    }, []);

    const handleNewWorkspace = () => {
        onWorkspaceSelect('new');
    };

    const handleBrowseWorkspaces = () => {
        setMode('browse');
    };

    const handleTemplatesView = () => {
        setMode('templates');
    };

    const handleBackToMenu = () => {
        setMode('menu');
    };

    const handleAssetSelect = (asset: Asset) => {
        onWorkspaceSelect(asset);
    };

    const handleTemplateSelect = (template: WorkspaceTemplate) => {
        onWorkspaceSelect(template);
    };

    if (mode === 'browse') {
        return (
            <div className="workspace-selector" ref={containerRef}>
                <div className="workspace-selector-header">
                    <button className="back-button" onClick={handleBackToMenu}>
                        ← Back
                    </button>
                    <h2>Select Workspace</h2>
                </div>
                <AssetBrowser
                    assetType="workspace"
                    onAssetSelect={handleAssetSelect}
                    onCancel={handleBackToMenu}
                    title="Browse Workspaces"
                    allowLocalFilePicker={true}
                />
            </div>
        );
    }

    if (mode === 'templates') {
        return (
            <div className="workspace-selector" ref={containerRef}>
                <div className="workspace-selector-header">
                    <button className="back-button" onClick={handleBackToMenu}>
                        ← Back
                    </button>
                    <h2>Choose Template</h2>
                </div>
                <div className="templates-grid">
                    {loadingTemplates ? (
                        <div className="loading-message">
                            <div className="spinner" />
                            <p>Loading templates...</p>
                        </div>
                    ) : templates.length === 0 ? (
                        <div className="empty-message">
                            <p>No templates available</p>
                        </div>
                    ) : (
                        templates.map((template) => (
                            <div
                                key={template.id}
                                className="template-card"
                                onClick={() => handleTemplateSelect(template)}
                            >
                                {template.thumbnail ? (
                                    <img
                                        src={template.thumbnail}
                                        alt={template.name}
                                        className="template-thumbnail"
                                    />
                                ) : (
                                    <div className="template-thumbnail-placeholder">
                                        <span>📋</span>
                                    </div>
                                )}
                                <div className="template-info">
                                    <h3>{template.name}</h3>
                                    <p>{template.description}</p>
                                </div>
                            </div>
                        ))
                    )}
                </div>
            </div>
        );
    }

    // Main menu
    return (
        <div className="workspace-selector" ref={containerRef}>
            <div className="ws-fg-layer">
                <div className="workspace-selector-header">
                    {onCancel && (
                        <button className="close-button" onClick={onCancel}>
                            ✕
                        </button>
                    )}
                    <h1>Welcome to Elevate360Studio</h1>
                    <p>Choose how you'd like to start</p>
                </div>

                <div className="workspace-options">
                    <div className="option-card" onClick={handleBrowseWorkspaces}>
                        <div className="option-icon">📂</div>
                        <h3>Load Workspace</h3>
                        <p>Open an existing workspace from your library</p>
                    </div>

                    <div className="option-card" onClick={handleNewWorkspace}>
                        <div className="option-icon">✨</div>
                        <h3>New Workspace</h3>
                        <p>Start with an empty workspace and a sample dome</p>
                    </div>

                    <div className="option-card" onClick={handleTemplatesView}>
                        <div className="option-icon">📋</div>
                        <h3>From Template</h3>
                        <p>Start from a pre-configured template</p>
                    </div>
                </div>

            </div>

            {isDev && !onCancel && (
                <a
                    className="welcome-tech-stack-link"
                    href="index-tech-stack.html"
                    target="_blank"
                    rel="noopener noreferrer"
                    title="View project technology stack"
                    aria-label="View project technology stack"
                >
                    <span aria-hidden="true">🧩</span>
                </a>
            )}
        </div>
    );
};
