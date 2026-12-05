/**
 * Asset Browser Integration Examples
 * 
 * This file demonstrates various ways to integrate the asset browser
 * into different parts of your Babylon.js application.
 */

import { GizmoManager, Scene, TransformNode, Vector3 } from '@babylonjs/core';
import { Button, StackPanel, TextBlock } from '@babylonjs/gui';
import { CreateDome } from '../tools/CreateDome';
import { CreateImage } from '../tools/CreateImage';
import { CreateVideo } from '../tools/CreateVideo';

/**
 * Example 1: Opening asset picker from a Babylon GUI button
 */
export function createAssetPickerButton(scene: Scene): Button {
    const button = Button.CreateSimpleButton("btnPickAsset", "Browse Images");
    button.width = "150px";
    button.height = "40px";
    button.color = "white";
    button.background = "#009999";
    
    button.onPointerUpObservable.add(() => {
        // Check if openAssetPicker is available on the scene
        if ((scene as any).openAssetPicker) {
            (scene as any).openAssetPicker({
                assetType: 'image',
                title: 'Select an Image',
                onSelect: (asset: any) => {
                    console.log('Selected asset:', asset);
                    // Do something with the selected asset
                    // e.g., create an image plane, update texture, etc.
                }
            });
        } else {
            console.error('Asset picker not available');
        }
    });
    
    return button;
}

/**
 * Example 2: Create image with asset picker
 */
export async function createImageWithPicker(
    scene: Scene,
    gizmoManager: GizmoManager,
    userObjectsNode: TransformNode,
    position: Vector3
) {
    return new Promise<void>((resolve) => {
        if ((scene as any).openAssetPicker) {
            (scene as any).openAssetPicker({
                assetType: 'image',
                title: 'Select Image',
                onSelect: async (asset: any) => {
                    const createImage = await CreateImage.create(
                        asset.url,
                        gizmoManager,
                        scene,
                        userObjectsNode
                    );
                    createImage.position = position;
                    
                    // Make it face the camera
                    const mesh = createImage.mesh;
                    if (scene.activeCamera) {
                        mesh.lookAt(scene.activeCamera.position);
                    }
                    
                    resolve();
                }
            });
        } else {
            // Fallback: use default image
            CreateImage.create(
                "images/sample.jpg",
                gizmoManager,
                scene,
                userObjectsNode
            ).then((createImage) => {
                createImage.position = position;
                resolve();
            });
        }
    });
}

/**
 * Example 3: Create video with asset picker
 */
export async function createVideoWithPicker(
    scene: Scene,
    gizmoManager: GizmoManager,
    userObjectsNode: TransformNode,
    position: Vector3
) {
    return new Promise<void>((resolve) => {
        if ((scene as any).openAssetPicker) {
            (scene as any).openAssetPicker({
                assetType: 'video',
                title: 'Select Video',
                onSelect: async (asset: any) => {
                    const createVideo = await CreateVideo.create(
                        asset.url,
                        gizmoManager,
                        scene,
                        userObjectsNode
                    );
                    createVideo.position = position;
                    
                    // Make it face the camera
                    if (scene.activeCamera) {
                        createVideo.faceCamera(scene.activeCamera.position);
                    }
                    
                    resolve();
                }
            });
        }
    });
}

/**
 * Example 4: Change dome environment with asset picker
 */
export async function changeDomeEnvironment(
    scene: Scene,
    currentDome: CreateDome | null,
    onDomeChanged: (dome: CreateDome) => void
) {
    if ((scene as any).openAssetPicker) {
        (scene as any).openAssetPicker({
            assetType: 'environment',
            title: 'Select Environment',
            onSelect: async (asset: any) => {
                // Dispose old dome
                if (currentDome) {
                    currentDome.dispose();
                }
                
                // Create new dome
                const newDome = await CreateDome.create(scene, {
                    url: asset.url,
                    size: 10,
                    resolution: 32,
                    clickToPlay: true,
                    autoPlay: false,
                    loop: true,
                });
                
                onDomeChanged(newDome);
            }
        });
    }
}

/**
 * Example 5: Create a properties panel with browse button
 */
export function createPropertiesPanelWithBrowse(
    scene: Scene,
    panel: StackPanel,
    currentImageUrl: string,
    onImageChanged: (url: string) => void
): void {
    // Label
    const label = new TextBlock();
    label.text = "Image URL:";
    label.height = "20px";
    label.color = "white";
    label.textHorizontalAlignment = 0; // Left
    panel.addControl(label);
    
    // URL display
    const urlText = new TextBlock();
    urlText.text = currentImageUrl;
    urlText.height = "20px";
    urlText.color = "#aaa";
    urlText.fontSize = 12;
    urlText.textHorizontalAlignment = 0; // Left
    panel.addControl(urlText);
    
    // Browse button
    const browseButton = Button.CreateSimpleButton("btnBrowse", "Browse...");
    browseButton.width = "100px";
    browseButton.height = "30px";
    browseButton.color = "white";
    browseButton.background = "#009999";
    browseButton.thickness = 0;
    browseButton.cornerRadius = 4;
    
    browseButton.onPointerUpObservable.add(() => {
        if ((scene as any).openAssetPicker) {
            (scene as any).openAssetPicker({
                assetType: 'image',
                title: 'Change Image',
                onSelect: (asset: any) => {
                    urlText.text = asset.url;
                    onImageChanged(asset.url);
                }
            });
        }
    });
    
    panel.addControl(browseButton);
}

/**
 * Example 6: Filter assets by type in a dropdown
 */
export function createAssetTypeSelector(scene: Scene): StackPanel {
    const panel = new StackPanel();
    panel.width = "200px";
    panel.height = "120px";
    
    const types = [
        { label: 'Images', type: 'image' },
        { label: 'Videos', type: 'video' },
        { label: 'Environments', type: 'environment' },
        { label: 'All Assets', type: 'all' }
    ];
    
    types.forEach(({ label, type }) => {
        const button = Button.CreateSimpleButton(`btn${type}`, label);
        button.height = "30px";
        button.color = "white";
        button.background = "#333";
        
        button.onPointerUpObservable.add(() => {
            if ((scene as any).openAssetPicker) {
                (scene as any).openAssetPicker({
                    assetType: type,
                    title: `Select ${label}`,
                    onSelect: (asset: any) => {
                        console.log(`Selected ${type}:`, asset);
                    }
                });
            }
        });
        
        panel.addControl(button);
    });
    
    return panel;
}

/**
 * Example 7: Batch select multiple assets
 * Note: Current implementation doesn't support multi-select,
 * but you can call the picker multiple times
 */
export async function selectMultipleAssets(
    scene: Scene,
    assetType: 'image' | 'video' | 'environment' | 'all',
    count: number
): Promise<any[]> {
    const selectedAssets: any[] = [];
    
    for (let i = 0; i < count; i++) {
        await new Promise<void>((resolve) => {
            if ((scene as any).openAssetPicker) {
                (scene as any).openAssetPicker({
                    assetType,
                    title: `Select Asset ${i + 1} of ${count}`,
                    onSelect: (asset: any) => {
                        selectedAssets.push(asset);
                        resolve();
                    }
                });
            } else {
                resolve();
            }
        });
    }
    
    return selectedAssets;
}

/**
 * Example 8: TypeScript type-safe wrapper
 */
export interface AssetPickerOptions {
    assetType: 'image' | 'video' | 'environment' | 'all';
    title?: string;
}

export function openAssetPicker(
    scene: Scene,
    options: AssetPickerOptions
): Promise<{ id: string; name: string; url: string; type: string }> {
    return new Promise((resolve, reject) => {
        if ((scene as any).openAssetPicker) {
            (scene as any).openAssetPicker({
                ...options,
                onSelect: (asset: any) => {
                    resolve(asset);
                }
            });
        } else {
            reject(new Error('Asset picker not available'));
        }
    });
}

// Usage of type-safe wrapper:
// const asset = await openAssetPicker(scene, {
//     assetType: 'image',
//     title: 'Select Image'
// });
// console.log(asset.url);
