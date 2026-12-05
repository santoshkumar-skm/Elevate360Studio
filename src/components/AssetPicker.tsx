import React from 'react';
import type { Asset, AssetType } from '../assets/AssetProvider';
import { AssetBrowser } from './AssetBrowser';
import './AssetPicker.css';

export interface AssetPickerProps {
    /**
     * Whether the picker is open
     */
    isOpen: boolean;

    /**
     * Asset type to filter by
     */
    assetType?: AssetType;

    /**
     * Callback when an asset is selected
     */
    onSelect: (asset: Asset) => void;

    /**
     * Callback when picker is closed without selection
     */
    onClose: () => void;

    /**
     * Optional custom title
     */
    title?: string;
}

/**
 * Modal wrapper for AssetBrowser component
 * Provides a full-screen modal experience for asset selection
 */
export const AssetPicker: React.FC<AssetPickerProps> = ({
    isOpen,
    assetType = 'all',
    onSelect,
    onClose,
    title,
}) => {
    const handleAssetSelect = (asset: Asset) => {
        onSelect(asset);
        onClose();
    };

    const handleBackdropClick = (e: React.MouseEvent<HTMLDivElement>) => {
        // Only close if clicking the backdrop, not the modal content
        if (e.target === e.currentTarget) {
            onClose();
        }
    };

    // Prevent body scroll when modal is open
    React.useEffect(() => {
        if (isOpen) {
            document.body.style.overflow = 'hidden';
        } else {
            document.body.style.overflow = '';
        }

        return () => {
            document.body.style.overflow = '';
        };
    }, [isOpen]);

    React.useEffect(() => {
        if (!isOpen) return;

        const onKeyDown = (event: KeyboardEvent) => {
            if (event.defaultPrevented) return;
            if (event.key === 'Escape') {
                event.preventDefault();
                onClose();
            }
        };

        window.addEventListener('keydown', onKeyDown);
        return () => {
            window.removeEventListener('keydown', onKeyDown);
        };
    }, [isOpen, onClose]);

    if (!isOpen) return null;

    return (
        <div
            className="asset-picker-backdrop"
            onClick={handleBackdropClick}
            role="dialog"
            aria-modal="true"
            aria-labelledby="asset-picker-title"
        >
            <div className="asset-picker-modal">
                <AssetBrowser
                    assetType={assetType}
                    onAssetSelect={handleAssetSelect}
                    onCancel={onClose}
                    title={title}
                    allowLocalFilePicker={true}
                    allowUpload={true}
                />
            </div>
        </div>
    );
};
