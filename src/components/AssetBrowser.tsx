import {cloudEnabled,saveCloud} from '../api/cloud';
import { persistLocalMedia } from '../assets/localMedia';
import React, { useEffect, useState, useMemo, useCallback, useRef } from 'react';
import type { Asset, AssetType } from '../assets/AssetProvider';
import { AssetManager } from '../assets/AssetProvider';
import {
    uploadAsset,
    deleteAsset,
    deleteWorkspace,
    requestDirectUpload,
    directUploadToS3,
    finalizeDirectUpload,
} from '../api/client';
import './AssetBrowser.css';

/** Returns [ref, inView]. Once the element scrolls into the viewport (+ rootMargin buffer), inView latches true. */
function useInView(rootMargin = '200px'): [React.RefObject<HTMLDivElement | null>, boolean] {
    const ref = useRef<HTMLDivElement | null>(null);
    const [inView, setInView] = useState(false);

    useEffect(() => {
        const el = ref.current;
        if (!el) return;

        const observer = new IntersectionObserver(
            ([entry]) => {
                if (entry.isIntersecting) {
                    setInView(true);
                    observer.disconnect();
                }
            },
            { rootMargin },
        );

        observer.observe(el);
        return () => observer.disconnect();
    }, [rootMargin]);

    return [ref, inView];
}

/** Deferred image thumbnail — only sets src once visible in the scroll area. */
const LazyImage: React.FC<{ src: string; alt: string; placeholderIcon?: string }> = ({ src, alt, placeholderIcon = '🖼️' }) => {
    const [ref, inView] = useInView();

    if (!inView) {
        return (
            <div ref={ref} className="asset-thumbnail asset-thumbnail-placeholder">
                <span className="placeholder-icon">{placeholderIcon}</span>
            </div>
        );
    }

    return <img src={src} alt={alt} className="asset-thumbnail" />;
};

// These thumbnail components must be defined outside AssetBrowser to satisfy React's rules of hooks.
const ModelThumbnail: React.FC<{ asset: Asset }> = ({ asset }) => {
    const [imageError, setImageError] = useState(false);
    const thumbnailUrl = asset.thumbnailUrl;

    if (thumbnailUrl && thumbnailUrl.match(/\.(png|jpg|jpeg|webp)$/i) && !imageError) {
        return (
            <img
                src={thumbnailUrl}
                alt={asset.name}
                className="asset-thumbnail"
                loading="lazy"
                onError={() => setImageError(true)}
            />
        );
    }

    return (
        <div className="workspace-thumbnail">
            <div className="workspace-icon">📦</div>
        </div>
    );
};

const SplatThumbnail: React.FC<{ asset: Asset }> = ({ asset }) => {
    const [imageError, setImageError] = useState(false);
    const thumbnailUrl = asset.thumbnailUrl;

    if (thumbnailUrl && thumbnailUrl.match(/\.(png|jpg|jpeg|webp)$/i) && !imageError) {
        return (
            <img
                src={thumbnailUrl}
                alt={asset.name}
                className="asset-thumbnail"
                loading="lazy"
                onError={() => setImageError(true)}
            />
        );
    }

    return (
        <div className="workspace-thumbnail">
            <div className="workspace-icon">✨</div>
        </div>
    );
};

const VideoThumbnail: React.FC<{ src: string }> = ({ src }) => {
    const [ref, inView] = useInView();
    const playPromiseRef = useRef<Promise<void> | undefined>(undefined);

    useEffect(() => {
        return () => {
            // When the thumbnail unmounts (e.g. asset browser closes), dismiss any lingering PiP overlay
            if (document.pictureInPictureElement) {
                document.exitPictureInPicture().catch(() => {});
            }
        };
    }, []);

    if (!inView) {
        return (
            <div ref={ref} className="asset-thumbnail asset-thumbnail-placeholder">
                <span className="placeholder-icon">🎬</span>
            </div>
        );
    }

    return (
        <video
            src={src}
            className="asset-thumbnail"
            muted
            playsInline
            preload="metadata"
            disablePictureInPicture
            controlsList="nodownload nofullscreen noremoteplayback"
            onMouseEnter={(e) => {
                const video = e.currentTarget;
                playPromiseRef.current = video.play();
                playPromiseRef.current?.catch(() => {});
            }}
            onMouseLeave={(e) => {
                const video = e.currentTarget;
                const promise = playPromiseRef.current;
                playPromiseRef.current = undefined;
                if (promise !== undefined) {
                    promise.then(() => {
                        video.pause();
                        video.currentTime = 0;
                    }).catch(() => {
                        video.currentTime = 0;
                    });
                } else {
                    video.pause();
                    video.currentTime = 0;
                }
                // Exit PiP if Edge managed to enter it before the browser dismissed the overlay
                if (document.pictureInPictureElement === video) {
                    document.exitPictureInPicture().catch(() => {});
                }
            }}
        />
    );
};

export interface AssetBrowserProps {
    /**
     * Filter assets by type
     */
    assetType?: AssetType;

    /**
     * Callback when an asset is selected
     */
    onAssetSelect: (asset: Asset) => void;

    /**
     * Callback when user cancels/closes
     */
    onCancel?: () => void;

    /**
     * Optional custom title
     */
    title?: string;

    /**
     * Enable local file picker option for this asset type
     */
    allowLocalFilePicker?: boolean;

    /**
     * Enable uploading files to the server
     */
    allowUpload?: boolean;
}

export const AssetBrowser: React.FC<AssetBrowserProps> = ({
    assetType = 'all',
    onAssetSelect,
    onCancel,
    title = 'Select Asset',
    allowLocalFilePicker = false,
    allowUpload = false,
}) => {
    const [assets, setAssets] = useState<Asset[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [searchQuery, setSearchQuery] = useState('');
    const [uploading, setUploading] = useState(false);
    const [uploadError, setUploadError] = useState<string | null>(null);
    const [uploadSuccess, setUploadSuccess] = useState<string | null>(null);
    const [uploadProgress, setUploadProgress] = useState<number | null>(null);
    const [uploadStep, setUploadStep] = useState<string | null>(null);

    const assetManager = useMemo(() => AssetManager.getInstance(), []);

    // Load assets from appropriate providers, tagging each with its source.
    // Workspace type: local + server-workspaces (/api/workspaces)
    // All other types: local + server (/api/assets)
    const loadAssets = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const localProvider = assetManager.getProvider('local');
            const isWorkspace = assetType === 'workspace';
            const serverProviderId = isWorkspace ? 'server-workspaces' : 'server';
            const serverProvider = assetManager.getProvider(serverProviderId);

            const [localAssets, serverAssets] = await Promise.all([
                localProvider ? localProvider.getAssets(assetType) : Promise.resolve([]),
                serverProvider ? serverProvider.getAssets(assetType) : Promise.resolve([]),
            ]);

            const taggedLocal = localAssets.map(a => ({
                ...a,
                metadata: { ...a.metadata, _source: 'local' as const },
            }));
            const taggedServer = serverAssets.map(a => ({
                ...a,
                metadata: { ...a.metadata, _source: 'server' as const },
            }));

            setAssets([...taggedLocal, ...taggedServer]);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to load assets');
            console.error('Error loading assets:', err);
        } finally {
            setLoading(false);
        }
    }, [assetType, assetManager]);

    useEffect(() => {
        loadAssets();
    }, [loadAssets]);

    // Filter assets by search query
    const filteredAssets = useMemo(() => {
        if (!searchQuery.trim()) {
            return assets;
        }

        const query = searchQuery.toLowerCase();
        return assets.filter(asset =>
            asset.name.toLowerCase().includes(query) ||
            asset.url.toLowerCase().includes(query)
        );
    }, [assets, searchQuery]);

    const handleAssetClick = (asset: Asset) => {
        onAssetSelect(asset);
    };

    const handleDeleteAsset = async (e: React.MouseEvent, asset: Asset) => {
        e.stopPropagation();
        if (!window.confirm(`Delete "${asset.name}"? This cannot be undone.`)) return;
        try {
            // Workspaces live at /api/workspaces; all other server assets at /api/assets
            if (asset.type === 'workspace') {
                await deleteWorkspace(asset.id);
            } else {
                await deleteAsset(asset.id);
            }
            await loadAssets();
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Failed to delete asset');
        }
    };

    const handleLocalFilePicker = () => {
        const input = document.createElement('input');
        input.type = 'file';
        
        // Set accept attribute based on asset type
        if (assetType === 'workspace') {
            input.accept = '.json';
        } else if (assetType === 'image') {
            input.accept = 'image/*';
        } else if (assetType === 'video') {
            input.accept = 'video/*';
        } else if (assetType === 'splat') {
            input.accept = '.sog,.spz,.splat,.ply';
        }
        
        input.style.display = 'none';

        input.onchange = async (e: Event) => {
            const file = (e.target as HTMLInputElement).files?.[0];
            if (!file) return;

            // Create a blob URL for the file
            let fileUrl = '';
            if (assetType !== 'workspace') {
                try {
                    fileUrl = await persistLocalMedia(file);
                } catch (cause) {
                    setError(cause instanceof Error ? cause.message : 'Unable to store this file locally.');
                    return;
                }
            }
            
            // Create a temporary asset object for the local file
            const localAsset: Asset = {
                id: `local-file-${Date.now()}`,
                name: file.name,
                url: fileUrl,
                type: assetType === 'all' ? 'image' : assetType, // Default to image if 'all'
                metadata: {
                    size: file.size,
                    isLocalFile: true,
                    file: file,
                },
            };

            onAssetSelect(localAsset);
        };

        document.body.appendChild(input);
        input.click();
        document.body.removeChild(input);
    };

    /**
     * Map AssetType to the server upload type string.
     */
    const mapAssetTypeForUpload = (t: AssetType): string => {
        switch (t) {
            case '3dmodel': return '3dmodel';
            case 'environment': return 'environment';
            case 'image': return 'image';
            case 'video': return 'video';
            case 'splat': return 'splat';
            case 'workspace': return 'workspace';
            default: return 'image';
        }
    };

    /**
     * Get accept string for file input based on asset type.
     */
    const getAcceptString = (t: AssetType): string | undefined => {
        switch (t) {
            case 'workspace': return '.json';
            case 'image': return 'image/*';
            case 'video': return 'video/*';
            case 'splat': return '.sog,.spz,.splat,.ply';
            case '3dmodel': return '.glb,.gltf,.obj,.fbx,.stl';
            case 'environment': return 'image/*,video/*,.hdr,.env';
            default: return undefined;
        }
    };

    /**
     * Upload a file using direct browser→S3 presigned URL flow.
     *
     * Steps (each timed and logged to console for bottleneck analysis):
     *   1. File selected — log name, size, type
    *   2. Request presigned URL from server
     *   4. PUT file directly to S3 via presigned URL (with upload progress %)
     *   5. Finalize: server registers DB record
     *   6. Complete — log total wall time
     */
    const handleUploadToServer = () => {
        const input = document.createElement('input');
        input.type = 'file';

        const accept = getAcceptString(assetType);
        if (accept) input.accept = accept;

        input.style.display = 'none';

        input.onchange = async (e: Event) => {
            const file = (e.target as HTMLInputElement).files?.[0];
            if (!file) return;

            setUploading(true);
            setUploadError(null);
            setUploadSuccess(null);
            setUploadProgress(0);
            setUploadStep('Preparing...');

            const wallStart = performance.now();
            const assetTypeName = mapAssetTypeForUpload(assetType);
            const displayName = file.name.replace(/\.[^.]+$/, '');

            // Step 1: File selected
            console.log(
                `[upload] ── Step 1: File selected ──`,
                `\n  name       : ${file.name}`,
                `\n  size       : ${(file.size / 1048576).toFixed(2)} MB (${file.size} bytes)`,
                `\n  type       : ${assetTypeName}`,
                `\n  mimeType   : ${file.type || '(unknown)'}`,
            );

            try {
                if (cloudEnabled) {
                    await saveCloud(assetTypeName, file.name, file);
                    setUploadSuccess(file.name + " uploaded");
                    await loadAssets();
                    return;
                }
                // Step 2: Request upload ticket (no checksum required)
                setUploadStep('Requesting upload ticket...');
                setUploadProgress(null);
                console.log('[upload] ── Step 2: Requesting presigned URL ──');
                console.time('[upload] request-upload');
                const result = await requestDirectUpload({
                    type: assetTypeName,
                    filename: file.name,
                    contentType: file.type || 'application/octet-stream',
                    size: file.size,
                });
                console.timeEnd('[upload] request-upload');

                let dto: import('../api/client').AssetDto;

                if (result.existing) {
                    // Step 3a: Dedup hit
                    console.log(
                        '[upload] ── Step 3a: Dedup hit — file already in storage ──',
                        `\n  asset id : ${result.asset.id}`,
                        `\n  url      : ${result.asset.url}`,
                    );
                    dto = result.asset;
                } else {
                    // Step 4: Direct PUT to S3
                    setUploadStep('Uploading to storage...');
                    setUploadProgress(0);
                    console.log(
                        '[upload] ── Step 4: Direct PUT to S3 ──',
                        `\n  uploadKey : ${result.uploadKey}`,
                        `\n  expiresIn : ${result.expiresIn}s`,
                    );
                    console.time('[upload] s3-put');
                    let s3PutOk = false;
                    try {
                        await directUploadToS3(
                            result.presignedUrl,
                            file,
                            file.type || 'application/octet-stream',
                            (pct) => setUploadProgress(pct),
                        );
                        s3PutOk = true;
                    } catch (s3Err) {
                        console.warn(
                            '[upload] Direct S3 PUT failed (likely CORS not configured) — falling back to proxy upload.',
                            s3Err,
                        );
                    } finally {
                        console.timeEnd('[upload] s3-put');
                    }

                    if (s3PutOk) {
                        // Step 5: Finalize
                        setUploadStep('Finalizing...');
                        setUploadProgress(null);
                        console.log('[upload] ── Step 5: Finalizing upload with server ──');
                        console.time('[upload] finalize');
                        dto = await finalizeDirectUpload({
                            uploadKey: result.uploadKey,
                            type: assetTypeName,
                            name: displayName,
                            contentType: file.type || 'application/octet-stream',
                            size: file.size,
                        });
                        console.timeEnd('[upload] finalize');
                    } else {
                        // Step 4-fallback: S3 PUT failed (CORS/network) — proxy through server
                        setUploadStep('Uploading via server (CORS fallback)...');
                        setUploadProgress(null);
                        console.log('[upload] ── Step 4-fallback: Proxy upload via server ──');
                        console.time('[upload] proxy-upload');
                        dto = await uploadAsset({
                            file,
                            type: assetTypeName,
                            name: displayName,
                        });
                        console.timeEnd('[upload] proxy-upload');
                    }
                }

                // Step 6: Complete
                const totalMs = (performance.now() - wallStart).toFixed(0);
                console.log(
                    `[upload] ── Step 6: Complete (${totalMs} ms total) ──`,
                    `\n  asset id  : ${dto.id}`,
                    `\n  name      : ${dto.name}`,
                    `\n  url       : ${dto.url}`,
                    `\n  size      : ${dto.size} bytes`,
                );

                setUploadSuccess(`"${dto.name}" uploaded successfully`);
                setTimeout(() => setUploadSuccess(null), 3000);
                await loadAssets();
            } catch (err) {
                const msg = err instanceof Error ? err.message : 'Upload failed';
                setUploadError(msg);
                console.error('[upload] Error:', err);
            } finally {
                setUploading(false);
                setUploadProgress(null);
                setUploadStep(null);
            }
        };

        document.body.appendChild(input);
        input.click();
        document.body.removeChild(input);
    };

    const renderThumbnail = (asset: Asset) => {
        // Handle workspace type specially
        if (asset.type === 'workspace') {
            return (
                <div className="workspace-thumbnail">
                    <div className="workspace-icon">📁</div>
                    {asset.metadata?.description && (
                        <div className="workspace-description">
                            {asset.metadata.description}
                        </div>
                    )}
                </div>
            );
        }

        // Handle 3D models specially
        if (asset.type === '3dmodel') {
            return <ModelThumbnail asset={asset} />;
        }

        // Handle Gaussian Splats similarly to 3D models
        if (asset.type === 'splat') {
            return <SplatThumbnail asset={asset} />;
        }

        const isVideo = asset.type === 'video' || asset.url.toLowerCase().match(/\.(mp4|webm|ogg|mov)$/);
        const thumbnailUrl = asset.thumbnailUrl || asset.url;

        if (isVideo) {
            return <VideoThumbnail src={thumbnailUrl} />;
        }

        const icon = asset.type === 'environment' ? '🌍' : '🖼️';
        return <LazyImage src={thumbnailUrl} alt={asset.name} placeholderIcon={icon} />;
    };

    return (
        <div className="asset-browser">
            <div className="asset-browser-header">
                <h2>{title}</h2>
                {onCancel && (
                    <button className="close-button" onClick={onCancel}>
                        ✕
                    </button>
                )}
            </div>

            <div className="asset-browser-controls">
                <input
                    type="text"
                    className="search-input"
                    placeholder="Search assets..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                />

                {/* Local file picker button */}
                {allowLocalFilePicker && (
                    <button
                        className="local-file-picker-button"
                        onClick={handleLocalFilePicker}
                        title="Choose file from your computer"
                    >
                        📂 Choose from Computer
                    </button>
                )}

                {/* Upload to server button */}
                {allowUpload && (
                    <button
                        className="upload-button"
                        onClick={handleUploadToServer}
                        disabled={uploading}
                        title="Upload file to server"
                    >
                        {uploading ? '⏳ Uploading…' : '⬆️ Upload'}
                    </button>
                )}
            </div>

            {/* Upload status banners */}
            {uploadError && (
                <div className="upload-error-banner">
                    <span>❌ {uploadError}</span>
                    <button onClick={() => setUploadError(null)}>✕</button>
                </div>
            )}
            {uploadSuccess && (
                <div className="upload-success-banner">
                    <span>✅ {uploadSuccess}</span>
                    <button onClick={() => setUploadSuccess(null)}>✕</button>
                </div>
            )}

            {/* Upload overlay with step label and optional progress bar */}
            {uploading && (
                <div className="upload-overlay">
                    <div className="spinner" />
                    <p>{uploadStep ?? 'Uploading asset…'}</p>
                    {uploadProgress !== null && (
                        <div className="upload-progress-bar">
                            <div
                                className="upload-progress-fill"
                                style={{ '--upload-pct': `${uploadProgress}%` } as React.CSSProperties}
                            />
                            <span className="upload-progress-label">{uploadProgress}%</span>
                        </div>
                    )}
                </div>
            )}

            <div className="asset-browser-content">
                {loading && (
                    <div className="loading-state">
                        <div className="spinner" />
                        <p>Loading assets...</p>
                    </div>
                )}

                {error && (
                    <div className="error-state">
                        <p>Error: {error}</p>
                        <button onClick={() => window.location.reload()}>Retry</button>
                    </div>
                )}

                {!loading && !error && filteredAssets.length === 0 && (
                    <div className="empty-state">
                        <p>No assets found</p>
                        {searchQuery && (
                            <button onClick={() => setSearchQuery('')}>Clear search</button>
                        )}
                    </div>
                )}

                {!loading && !error && filteredAssets.length > 0 && (
                    <div className="asset-grid">
                        {filteredAssets.map(asset => (
                            <div
                                key={asset.id}
                                className="asset-item"
                                onClick={() => handleAssetClick(asset)}
                                tabIndex={0}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter' || e.key === ' ') {
                                        e.preventDefault();
                                        handleAssetClick(asset);
                                    }
                                }}
                            >
                                <div className="asset-thumbnail-wrapper">
                                    {renderThumbnail(asset)}
                                    <div className="asset-type-badge">
                                        {asset.type}
                                    </div>
                                    {asset.metadata?._source === 'server' && (
                                        <button
                                            className="asset-delete-button"
                                            onClick={(e) => handleDeleteAsset(e, asset)}
                                            title="Delete this asset"
                                            aria-label={`Delete ${asset.name}`}
                                        >
                                            🗑
                                        </button>
                                    )}
                                </div>
                                <div className="asset-info">
                                    <div className="asset-name" title={asset.name}>
                                        {asset.name}
                                    </div>
                                    {asset.metadata?._source === 'server' && (
                                        <div className="asset-source-badge server">Server</div>
                                    )}
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
};
