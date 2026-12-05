import type { GizmoManager, Scene, TransformNode } from '@babylonjs/core';
import { CreateImage } from './CreateImage';
import { CreateText } from './CreateText';
import { CreateVideo } from './CreateVideo';
import { Create3DModel } from './Create3DModel';
import { CreateSplat } from './CreateSplat';
import { CreateDome, type DomeType } from './CreateDome';
import { CreateNavigationPanel, type NavigationOption } from './CreateNavigationPanel';
import type { VirtualKeyboardManager } from '../ui/VirtualKeyboardManager';
import { UIPanelThemeManager, normalizeUIPanelTheme, type UIPanelTheme } from '../ui/UIPanelTheme';

export interface SerializedObject {
    type: 'text' | 'image' | 'video' | 'navigation' | '3dmodel' | 'splat';
    id?: string;
    name?: string;
    position: { x: number; y: number; z: number };
    rotation: { x: number; y: number; z: number };
    scaling: { x: number; y: number; z: number };
    // Type-specific data
    text?: string;
    width?: number;
    height?: number;
    imageUrl?: string;
    videoUrl?: string;
    videoAutoplay?: boolean;
    videoLoop?: boolean;
    videoVolume?: number;
    modelUrl?: string;
    splatUrl?: string;
    textColor?: string;
    textColorIsUserSet?: boolean;
    textFontSize?: number;
    // Navigation panel specific
    navigationTitle?: string;
    navigationQuestion?: string;
    navigationOptions?: NavigationOption[];
    [key: string]: unknown;
}

export interface SerializedScene {
    version: string;
    uiPanelTheme?: UIPanelTheme;
    objects: SerializedObject[];
    dome?: {
        type: DomeType;
        url: string;
        size: number;
        resolution: number;
        clickToPlay: boolean;
        autoPlay: boolean;
        loop: boolean;
    };
}

export class SceneSerializer {
    private static readonly STORAGE_KEY = 'babylonjs-scene';
    private static readonly VERSION = '1.0.0';

    public static serialize(userObjectsNode: TransformNode, dome?: CreateDome): SerializedScene {
        const objects: SerializedObject[] = [];

        // Iterate through all children of the UserObjects node
        userObjectsNode.getChildMeshes().forEach((mesh) => {
            // If mesh has a rotationQuaternion, convert it to Euler angles
            // lookAt() sets rotationQuaternion, so we need to handle this
            if (mesh.rotationQuaternion) {
                const euler = mesh.rotationQuaternion.toEulerAngles();
                mesh.rotation.copyFrom(euler);
                mesh.rotationQuaternion = null;
            }

            const serialized: Partial<SerializedObject> = {
                name: mesh.name,
                position: {
                    x: mesh.position.x,
                    y: mesh.position.y,
                    z: mesh.position.z,
                },
                rotation: {
                    x: mesh.rotation.x,
                    y: mesh.rotation.y,
                    z: mesh.rotation.z,
                },
                scaling: {
                    x: mesh.scaling.x,
                    y: mesh.scaling.y,
                    z: mesh.scaling.z,
                },
            };

            // Determine object type based on mesh name
            if (mesh.name === 'TextPanel') {
                serialized.type = 'text';
                // Get the text from the mesh's metadata or texture
                const adt = mesh.metadata?.adt;
                if (adt) {
                    const display = mesh.metadata.textDisplay;
                    serialized.text = display?.text || '';
                }
                serialized.width = mesh.scaling.x * 1.2; // Store original width
                serialized.height = mesh.scaling.y * 0.6; // Store original height
            } else if (mesh.name === 'ImagePlane') {
                serialized.type = 'image';
                serialized.imageUrl = mesh.metadata?.imageUrl || '';
            } else if (mesh.name === 'VideoPlane') {
                serialized.type = 'video';
                serialized.videoUrl = mesh.metadata?.videoUrl || '';
            } else if (mesh.name === 'SplatMesh') {
                serialized.type = 'splat';
                serialized.splatUrl = mesh.metadata?.splatUrl || '';
            } else if (mesh.name.includes('3DModel') || mesh.metadata?.modelUrl) {
                serialized.type = '3dmodel';
                serialized.modelUrl = mesh.metadata?.modelUrl || '';
            } else if (mesh.name === 'NavigationPanel') {
                serialized.type = 'navigation';
                serialized.navigationTitle = mesh.metadata?.title;
                serialized.navigationQuestion = mesh.metadata?.question;
                serialized.navigationOptions = mesh.metadata?.options;
                serialized.width = mesh.scaling.x;
                serialized.height = mesh.scaling.y;
            }

            if (serialized.type) {
                objects.push(serialized as SerializedObject);
            }
        });

        const result: SerializedScene = {
            version: this.VERSION,
            uiPanelTheme: UIPanelThemeManager.getRequestedTheme(),
            objects,
        };

        if (dome) {
            result.dome = dome.serialize();
        }

        return result;
    }

    public static async deserialize(
        data: SerializedScene,
        gizmoManager: GizmoManager,
        scene: Scene,
        userObjectsNode: TransformNode,
        keyboardManager?: VirtualKeyboardManager,
        clearExisting: boolean = true
    ): Promise<CreateDome | null> {
        // Store existing meshes to dispose only after successful load
        const existingMeshes = clearExisting ? userObjectsNode.getChildMeshes() : [];

        const restoredTheme = normalizeUIPanelTheme(data.uiPanelTheme);
        data.uiPanelTheme = restoredTheme;
        UIPanelThemeManager.setTheme(restoredTheme);

        // Recreate objects
        const newInstances: (CreateText | CreateImage | CreateVideo | Create3DModel | CreateNavigationPanel | CreateSplat)[] = [];
        for (const obj of data.objects) {
            let instance: CreateText | CreateImage | CreateVideo | Create3DModel | CreateNavigationPanel | CreateSplat | null = null;

            try {
                if (obj.type === 'text') {
                    instance = await CreateText.create(gizmoManager, scene, {
                        initialText: obj.text || '',
                        width: obj.width,
                        height: obj.height,
                        keyboardManager,
                        parent: userObjectsNode,
                    });
                } else if (obj.type === 'image' && obj.imageUrl) {
                    instance = await CreateImage.create(obj.imageUrl, gizmoManager, scene, userObjectsNode);
                } else if (obj.type === 'video' && obj.videoUrl) {
                    instance = await CreateVideo.create(obj.videoUrl, gizmoManager, scene, userObjectsNode);
                } else if (obj.type === '3dmodel' && obj.modelUrl) {
                    instance = await Create3DModel.create(obj.modelUrl, gizmoManager, scene, userObjectsNode);
                } else if (obj.type === 'splat' && obj.splatUrl) {
                    instance = await CreateSplat.create(obj.splatUrl, gizmoManager, scene, userObjectsNode);
                } else if (obj.type === 'navigation' && obj.navigationOptions) {
                    instance = await CreateNavigationPanel.create(gizmoManager, scene, {
                        title: obj.navigationTitle,
                        question: obj.navigationQuestion,
                        options: obj.navigationOptions,
                        width: obj.width,
                        height: obj.height,
                        parent: userObjectsNode,
                    });
                }

                if (instance) {
                    if (obj.name) {
                        instance.mesh.name = obj.name;
                    }
                    instance.mesh.position.set(obj.position.x, obj.position.y, obj.position.z);
                    // SixDofDragBehavior initialises rotationQuaternion on every mesh;
                    // Babylon ignores .rotation when rotationQuaternion is non-null.
                    instance.mesh.rotationQuaternion = null;
                    instance.mesh.rotation.set(obj.rotation.x, obj.rotation.y, obj.rotation.z);
                    instance.mesh.scaling.set(obj.scaling.x, obj.scaling.y, obj.scaling.z);
                    newInstances.push(instance);
                }
            } catch (error) {
                console.error(`Failed to deserialize ${obj.type} object:`, error);
                // Clean up newly created instances if one fails
                newInstances.forEach(inst => inst.mesh.dispose());
                throw error; // Re-throw to indicate failure
            }
        }

        // Deserialize dome if present
        let newDome: CreateDome | null = null;
        if (data.dome) {
            try {
                newDome = await CreateDome.deserialize(scene, data.dome);
            } catch (error) {
                console.error('Failed to deserialize dome:', error);
                // Clean up newly created instances if dome fails
                newInstances.forEach(inst => inst.mesh.dispose());
                throw error; // Re-throw to indicate failure
            }
        }

        // Only clear existing meshes after successful load
        if (clearExisting) {
            existingMeshes.forEach((mesh) => mesh.dispose());
        }

        return newDome;
    }

    public static saveToFile(userObjectsNode: TransformNode, dome?: CreateDome): void {
        const data = this.serialize(userObjectsNode, dome);
        const json = JSON.stringify(data, null, 2);
        const blob = new Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);

        const a = document.createElement('a');
        a.href = url;
        a.download = `scene-${new Date().toISOString().split('T')[0]}.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);

        console.log('Scene saved to file');
    }

    public static async loadFromFile(
        gizmoManager: GizmoManager,
        scene: Scene,
        userObjectsNode: TransformNode,
        keyboardManager?: VirtualKeyboardManager
    ): Promise<CreateDome | null> {
        return new Promise((resolve, reject) => {
            const input = document.createElement('input');
            input.type = 'file';
            input.accept = 'application/json,.json';

            input.onchange = async (e: Event) => {
                const file = (e.target as HTMLInputElement).files?.[0];
                if (!file) {
                    reject(new Error('No file selected'));
                    return;
                }

                try {
                    const text = await file.text();
                    const data: SerializedScene = JSON.parse(text);
                    const newDome = await this.deserialize(data, gizmoManager, scene, userObjectsNode, keyboardManager);
                    console.log('Scene loaded from file');
                    resolve(newDome);
                } catch (error) {
                    console.error('Failed to load scene:', error);
                    reject(error);
                }
            };

            input.oncancel = () => {
                resolve(null); // Resolve with null if cancelled
            };

            document.body.appendChild(input);
            input.click();
            document.body.removeChild(input);
        });
    }

    public static saveToLocalStorage(userObjectsNode: TransformNode, dome?: CreateDome): void {
        const data = this.serialize(userObjectsNode, dome);
        const json = JSON.stringify(data);
        localStorage.setItem(this.STORAGE_KEY, json);
        console.log('Scene saved to localStorage');
    }

    public static async loadFromLocalStorage(
        gizmoManager: GizmoManager,
        scene: Scene,
        userObjectsNode: TransformNode,
        keyboardManager?: VirtualKeyboardManager
    ): Promise<CreateDome | null> {
        const json = localStorage.getItem(this.STORAGE_KEY);
        if (!json) {
            console.log('No saved scene found in localStorage');
            return null;
        }

        try {
            const data: SerializedScene = JSON.parse(json);
            const newDome = await this.deserialize(data, gizmoManager, scene, userObjectsNode, keyboardManager);
            console.log('Scene loaded from localStorage');
            return newDome;
        } catch (error) {
            console.error('Failed to load scene from localStorage:', error);
            return null;
        }
    }

    public static async loadFromURL(
        url: string,
        gizmoManager: GizmoManager,
        scene: Scene,
        userObjectsNode: TransformNode,
        keyboardManager?: VirtualKeyboardManager
    ): Promise<CreateDome | null> {
        try {
            const response = await fetch(url);
            if (!response.ok) {
                throw new Error(`HTTP error! status: ${response.status}`);
            }
            const data: SerializedScene = await response.json();
            const newDome = await this.deserialize(data, gizmoManager, scene, userObjectsNode, keyboardManager);
            console.log(`Scene loaded from URL: ${url}`);
            return newDome;
        } catch (error) {
            console.error(`Failed to load scene from URL (${url}):`, error);
            return null;
        }
    }
}
