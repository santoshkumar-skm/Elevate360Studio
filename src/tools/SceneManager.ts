import { Animation, ArcRotateCamera, CubicEase, EasingFunction, Matrix, Quaternion, Vector3, type GizmoManager, type Scene, type TransformNode } from '@babylonjs/core';
import type { VirtualKeyboardManager } from '../ui/VirtualKeyboardManager';
import { createWorkspace as apiCreateWorkspace, updateWorkspace as apiUpdateWorkspace } from '../api/client';
import { CreateDome } from './CreateDome';
import { CreateImage } from './CreateImage';
import { CreateNavigationPanel } from './CreateNavigationPanel';
import { CreateText } from './CreateText';
import { CreateVideo } from './CreateVideo';
import { Create3DModel } from './Create3DModel';
import { CreateSplat } from './CreateSplat';
import type { SerializedObject } from './SceneSerializer';
import { UIPanelTheme, UIPanelThemeManager, normalizeUIPanelTheme, type UIPanelTheme as UIPanelThemeValue } from '../ui/UIPanelTheme';

export interface SceneData {
    id: string;
    name: string;
    description?: string;
    uiPanelTheme?: UIPanelThemeValue;
    uiPanelGlassZoom?: number;
    uiPanelBlurSoftness?: number;
    objects: SerializedObject[];
    objectTransformSpace?: 'world' | 'dome';
    cameraState?: {
        mode: 'arc-rotate' | 'generic';
        position?: { x: number; y: number; z: number };
        rotation?: { x: number; y: number; z: number };
        alpha?: number;
        beta?: number;
        radius?: number;
        target?: { x: number; y: number; z: number };
    };
    dome?: {
        type: 'photo' | 'video';
        url: string;
        size: number;
        resolution: number;
        clickToPlay: boolean;
        autoPlay: boolean;
        loop: boolean;
        rotation?: number;
    };
}

export interface WorkspaceData {
    version: string;
    name: string;
    description?: string;
    startSceneId: string;
    scenes: SceneData[];
}

type SceneObjectInstance = CreateText | CreateImage | CreateVideo | Create3DModel | CreateSplat | CreateNavigationPanel;

export class SceneManager {
    private scene: Scene;
    private gizmoManager: GizmoManager;
    private userObjectsNode: TransformNode;
    private keyboardManager?: VirtualKeyboardManager;
    
    private workspaceData: WorkspaceData | null = null;
    private currentSceneId: string | null = null;
    private currentDome: CreateDome | null = null;
    private currentObjects: SceneObjectInstance[] = [];
    private nonRenderedObjectIdsByScene: Map<string, Set<string>> = new Map();

    /** Server-side workspace ID (set after saving to backend) */
    private serverWorkspaceId: string | null = null;
    
    // Callbacks
    private sceneChangeCallbacks = new Set<(sceneId: string) => void>();

    constructor(
        scene: Scene,
        gizmoManager: GizmoManager,
        userObjectsNode: TransformNode,
        keyboardManager?: VirtualKeyboardManager
    ) {
        this.scene = scene;
        this.gizmoManager = gizmoManager;
        this.userObjectsNode = userObjectsNode;
        this.keyboardManager = keyboardManager;
    }

    private generateSerializedObjectId(): string {
        if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
            return crypto.randomUUID();
        }

        return `obj-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    }

    private cloneSerializedObject<T>(value: T): T {
        return JSON.parse(JSON.stringify(value)) as T;
    }

    private ensureSerializedObjectId(obj: SerializedObject): string {
        const existingId = typeof obj.id === 'string' ? obj.id.trim() : '';
        if (existingId.length > 0) {
            return existingId;
        }

        const nextId = this.generateSerializedObjectId();
        obj.id = nextId;
        return nextId;
    }

    private ensureWorkspaceObjectIds(data: WorkspaceData): void {
        data.scenes.forEach((sceneData) => {
            if (!Array.isArray(sceneData.objects)) {
                sceneData.objects = [];
            }
            const seenIds = new Set<string>();
            sceneData.objects.forEach((objectData) => {
                let objectId = this.ensureSerializedObjectId(objectData);
                while (seenIds.has(objectId)) {
                    objectId = this.generateSerializedObjectId();
                    objectData.id = objectId;
                }
                seenIds.add(objectId);
            });
        });
    }

    private getMeshObjectId(mesh: { metadata?: any }, fallback?: SerializedObject): string {
        if (!mesh.metadata || typeof mesh.metadata !== 'object') {
            mesh.metadata = {};
        }

        const existingId = typeof mesh.metadata.__workspaceObjectId === 'string'
            ? mesh.metadata.__workspaceObjectId.trim()
            : '';

        if (existingId.length > 0) {
            return existingId;
        }

        const assignedId = fallback
            ? this.ensureSerializedObjectId(fallback)
            : this.generateSerializedObjectId();
        mesh.metadata.__workspaceObjectId = assignedId;
        return assignedId;
    }

    private trackObjectLifecycle(obj: SceneObjectInstance): void {
        if (obj.mesh.isDisposed()) {
            return;
        }

        if (!obj.mesh.metadata || typeof obj.mesh.metadata !== 'object') {
            obj.mesh.metadata = {};
        }

        if (obj.mesh.metadata.__sceneManagerTracked) {
            return;
        }

        obj.mesh.metadata.__sceneManagerTracked = true;
        obj.mesh.onDisposeObservable.add(() => {
            this.currentObjects = this.currentObjects.filter((entry) => entry !== obj);
        });
    }

    private getCurrentDomeRotationRadians(): number {
        const domeRotationDegrees = this.currentDome?.rotation ?? 0;
        return (domeRotationDegrees * Math.PI) / 180;
    }

    private getCameraEulerRotation(camera: Scene['activeCamera']): Vector3 {
        if (!camera) {
            return Vector3.Zero();
        }

        const cam = camera as Scene['activeCamera'] & {
            rotation?: Vector3;
            rotationQuaternion?: Quaternion | null;
        };

        if (cam.rotation) {
            return cam.rotation.clone();
        }

        if (cam.rotationQuaternion) {
            return cam.rotationQuaternion.toEulerAngles();
        }

        return Vector3.Zero();
    }

    private applyCameraEulerRotation(camera: Scene['activeCamera'], rotation: Vector3): void {
        if (!camera) {
            return;
        }

        const cam = camera as Scene['activeCamera'] & {
            rotation?: Vector3;
            rotationQuaternion?: Quaternion | null;
        };

        if (cam.rotation) {
            cam.rotation.set(rotation.x, rotation.y, rotation.z);
            return;
        }

        cam.rotationQuaternion = Quaternion.FromEulerAngles(rotation.x, rotation.y, rotation.z);
    }

    private toDomeRelativePosition(worldPosition: Vector3): Vector3 {
        const rotation = this.getCurrentDomeRotationRadians();
        if (rotation === 0) {
            return worldPosition.clone();
        }

        const inverseDomeQuaternion = Quaternion.FromEulerAngles(0, -rotation, 0);
        const rotationMatrix = Matrix.Identity();
        inverseDomeQuaternion.toRotationMatrix(rotationMatrix);
        return Vector3.TransformCoordinates(worldPosition, rotationMatrix);
    }

    private toDomeRelativeRotation(worldRotation: Vector3): Vector3 {
        const rotation = this.getCurrentDomeRotationRadians();
        if (rotation === 0) {
            return worldRotation.clone();
        }

        const domeQuaternion = Quaternion.FromEulerAngles(0, rotation, 0);
        const worldQuaternion = Quaternion.FromEulerAngles(worldRotation.x, worldRotation.y, worldRotation.z);
        const localQuaternion = domeQuaternion.conjugate().multiply(worldQuaternion);
        return localQuaternion.toEulerAngles();
    }

    private fromDomeRelativePosition(localPosition: Vector3): Vector3 {
        const rotation = this.getCurrentDomeRotationRadians();
        if (rotation === 0) {
            return localPosition.clone();
        }

        const domeQuaternion = Quaternion.FromEulerAngles(0, rotation, 0);
        const rotationMatrix = Matrix.Identity();
        domeQuaternion.toRotationMatrix(rotationMatrix);
        return Vector3.TransformCoordinates(localPosition, rotationMatrix);
    }

    private fromDomeRelativeRotation(localRotation: Vector3): Vector3 {
        const rotation = this.getCurrentDomeRotationRadians();
        if (rotation === 0) {
            return localRotation.clone();
        }

        const domeQuaternion = Quaternion.FromEulerAngles(0, rotation, 0);
        const localQuaternion = Quaternion.FromEulerAngles(localRotation.x, localRotation.y, localRotation.z);
        const worldQuaternion = domeQuaternion.multiply(localQuaternion);
        return worldQuaternion.toEulerAngles();
    }

    private captureActiveCameraState(): SceneData['cameraState'] | undefined {
        const activeCamera = this.scene.activeCamera;
        if (!activeCamera) {
            return undefined;
        }

        if (activeCamera instanceof ArcRotateCamera) {
            return {
                mode: 'arc-rotate',
                alpha: activeCamera.alpha,
                beta: activeCamera.beta,
                radius: activeCamera.radius,
                target: {
                    x: activeCamera.target.x,
                    y: activeCamera.target.y,
                    z: activeCamera.target.z,
                },
            };
        }

        const [rotationX = 0, rotationY = 0, rotationZ = 0] = this.getCameraEulerRotation(activeCamera).asArray();

        return {
            mode: 'generic',
            position: {
                x: activeCamera.position.x,
                y: activeCamera.position.y,
                z: activeCamera.position.z,
            },
            rotation: {
                x: rotationX,
                y: rotationY,
                z: rotationZ,
            },
        };
    }

    private animateVector3Property(
        target: object,
        property: string,
        from: Vector3,
        to: Vector3,
        durationFrames: number
    ): Promise<void> {
        if (from.equalsWithEpsilon(to, 0.0001)) {
            return Promise.resolve();
        }

        const animation = new Animation(
            `camera-${property}-transition`,
            property,
            60,
            Animation.ANIMATIONTYPE_VECTOR3,
            Animation.ANIMATIONLOOPMODE_CONSTANT
        );
        animation.setKeys([
            { frame: 0, value: from.clone() },
            { frame: durationFrames, value: to.clone() },
        ]);

        const easing = new CubicEase();
        easing.setEasingMode(EasingFunction.EASINGMODE_EASEINOUT);
        animation.setEasingFunction(easing);

        return new Promise(resolve => {
            this.scene.beginDirectAnimation(target, [animation], 0, durationFrames, false, 1, () => resolve());
        });
    }

    private animateNumberProperty(
        target: object,
        property: string,
        from: number,
        to: number,
        durationFrames: number
    ): Promise<void> {
        if (Math.abs(from - to) < 0.0001) {
            return Promise.resolve();
        }

        const animation = new Animation(
            `camera-${property}-transition`,
            property,
            60,
            Animation.ANIMATIONTYPE_FLOAT,
            Animation.ANIMATIONLOOPMODE_CONSTANT
        );
        animation.setKeys([
            { frame: 0, value: from },
            { frame: durationFrames, value: to },
        ]);

        const easing = new CubicEase();
        easing.setEasingMode(EasingFunction.EASINGMODE_EASEINOUT);
        animation.setEasingFunction(easing);

        return new Promise(resolve => {
            this.scene.beginDirectAnimation(target, [animation], 0, durationFrames, false, 1, () => resolve());
        });
    }

    private async restoreActiveCameraState(state?: SceneData['cameraState'], animate = false): Promise<void> {
        if (!state) {
            return;
        }

        const activeCamera = this.scene.activeCamera;
        if (!activeCamera) {
            return;
        }

        const transitionFrames = 12;

        if (state.mode === 'arc-rotate' && activeCamera instanceof ArcRotateCamera) {
            if (!animate) {
                if (typeof state.alpha === 'number') {
                    activeCamera.alpha = state.alpha;
                }
                if (typeof state.beta === 'number') {
                    activeCamera.beta = state.beta;
                }
                if (typeof state.radius === 'number') {
                    activeCamera.radius = state.radius;
                }
                if (state.target) {
                    activeCamera.target.set(state.target.x, state.target.y, state.target.z);
                }
                return;
            }

            const animations: Promise<void>[] = [];
            if (typeof state.alpha === 'number') {
                animations.push(this.animateNumberProperty(activeCamera, 'alpha', activeCamera.alpha, state.alpha, transitionFrames));
            }
            if (typeof state.beta === 'number') {
                animations.push(this.animateNumberProperty(activeCamera, 'beta', activeCamera.beta, state.beta, transitionFrames));
            }
            if (typeof state.radius === 'number') {
                animations.push(this.animateNumberProperty(activeCamera, 'radius', activeCamera.radius, state.radius, transitionFrames));
            }
            if (state.target) {
                const target = new Vector3(state.target.x, state.target.y, state.target.z);
                animations.push(this.animateVector3Property(activeCamera, 'target', activeCamera.target.clone(), target, transitionFrames));
            }
            await Promise.all(animations);
            return;
        }

        if (!animate) {
            if (state.position) {
                activeCamera.position.set(state.position.x, state.position.y, state.position.z);
            }
            if (state.rotation) {
                this.applyCameraEulerRotation(
                    activeCamera,
                    new Vector3(state.rotation.x, state.rotation.y, state.rotation.z)
                );
            }
            return;
        }

        const animations: Promise<void>[] = [];
        if (state.position) {
            const position = new Vector3(state.position.x, state.position.y, state.position.z);
            animations.push(this.animateVector3Property(activeCamera, 'position', activeCamera.position.clone(), position, transitionFrames));
        }
        if (state.rotation) {
            const rotation = new Vector3(state.rotation.x, state.rotation.y, state.rotation.z);
            const currentRotation = this.getCameraEulerRotation(activeCamera);
            animations.push(this.animateVector3Property(activeCamera, 'rotation', currentRotation, rotation, transitionFrames));
        }
        await Promise.all(animations);
    }

    /**
     * Clear all current workspace objects and dome
     */
    private clearWorkspace(): void {
        console.log('🧹 Clearing workspace...');
        
        // Clear all scene objects
        this.currentObjects.forEach(obj => {
            try {
                if ('dispose' in obj && typeof obj.dispose === 'function') {
                    obj.dispose();
                } else {
                    obj.mesh.dispose(false, true);
                }
            } catch (error) {
                console.error('Error disposing object:', error);
            }
        });
        this.currentObjects = [];
        console.log('  ✓ Cleared scene objects');

        // Clear dome
        if (this.currentDome) {
            console.log('  ✓ Disposing dome:', this.currentDome.url);
            this.currentDome.dispose();
            this.currentDome = null;
        } else {
            console.log('  ℹ No dome to dispose');
        }

        // Clear gizmo selection
        this.gizmoManager.attachToMesh(null);

        // Reset state
        this.currentSceneId = null;
        this.workspaceData = null;
        this.nonRenderedObjectIdsByScene.clear();
        this.serverWorkspaceId = null;  // Clear server ID so a new save creates a fresh entry

        console.log('✅ Workspace cleared');
    }

    /**
     * Create a new empty workspace with a default scene
     */
    public async createNewWorkspace(): Promise<void> {
        // Clear existing workspace
        this.clearWorkspace();

        // Generate a unique ID for the initial scene
        const timestamp = Date.now();
        const sceneId = `scene-${timestamp}`;

        // Create a new workspace with a default scene
        const newWorkspace: WorkspaceData = {
            version: '2.0.0',
            name: 'New Workspace',
            description: 'A new empty workspace',
            startSceneId: sceneId,
            scenes: [
                {
                    id: sceneId,
                    name: 'Main Scene',
                    description: 'Main scene',
                    uiPanelTheme: UIPanelTheme.Dark,
                    objects: [],
                    dome: {
                        type: 'photo',
                        url: 'env/env01.jpg',
                        size: 10,
                        resolution: 32,
                        clickToPlay: true,
                        autoPlay: true,
                        loop: true
                    }
                }
            ]
        };

        this.workspaceData = newWorkspace;
        
        // Load the starting scene
        await this.loadScene(newWorkspace.startSceneId);
        console.log('New workspace created');
    }

    /**
     * Load a workspace from JSON data
     */
    public async loadWorkspace(data: WorkspaceData): Promise<void> {
        console.log('📂 Loading workspace:', data.name);
        
        // Validate workspace data structure
        if (!data.scenes || !Array.isArray(data.scenes) || data.scenes.length === 0) {
            throw new Error('Invalid workspace data: missing or empty scenes array');
        }
        
        if (!data.startSceneId) {
            throw new Error('Invalid workspace data: missing startSceneId');
        }

        // Clear existing workspace before loading new one
        this.clearWorkspace();

        // Ensure every object has a stable ID so we can preserve unknown fields
        // and unsupported object entries without data loss.
        this.ensureWorkspaceObjectIds(data);
        
        this.workspaceData = data;
        
        // Load the starting scene
        await this.loadScene(data.startSceneId);
        console.log('✅ Workspace loaded successfully');
    }

    /**
     * Load a workspace from a URL
     */
    public async loadWorkspaceFromURL(url: string): Promise<void> {
        try {
            const cacheBustParam = `_ts=${Date.now()}`;
            const bustSeparator = url.includes('?') ? '&' : '?';
            const noCacheUrl = `${url}${bustSeparator}${cacheBustParam}`;

            const response = await fetch(noCacheUrl, {
                cache: 'no-store',
                headers: {
                    'Cache-Control': 'no-cache',
                    Pragma: 'no-cache',
                },
            });
            if (!response.ok) {
                throw new Error(`HTTP error! status: ${response.status}`);
            }
            const data: WorkspaceData = await response.json();
            await this.loadWorkspace(data);
            console.log(`Workspace loaded from URL: ${url}`);
        } catch (error) {
            console.error(`Failed to load workspace from URL (${url}):`, error);
            throw error;
        }
    }

    /**
     * Load a workspace from a file (with file picker dialog)
     */
    public async loadWorkspaceFromFile(): Promise<void> {
        return new Promise<void>((resolve, reject) => {
            const input = document.createElement('input');
            input.type = 'file';
            input.accept = '.json';
            input.style.display = 'none';

            input.onchange = async (e: Event) => {
                const file = (e.target as HTMLInputElement).files?.[0];
                if (!file) {
                    reject(new Error('No file selected'));
                    return;
                }

                try {
                    const text = await file.text();
                    const data: WorkspaceData = JSON.parse(text);
                    await this.loadWorkspace(data);
                    console.log('Workspace loaded from file');
                    resolve();
                } catch (error) {
                    console.error('Failed to load workspace:', error);
                    reject(error);
                }
            };

            input.oncancel = () => {
                resolve(); // Resolve without error if cancelled
            };

            document.body.appendChild(input);
            input.click();
            document.body.removeChild(input);
        });
    }

    /**
     * Update the current scene's dome data (called when dome properties change)
     */
    public updateCurrentSceneDome(domeData: {
        type: 'photo' | 'video';
        url: string;
        size: number;
        resolution: number;
        clickToPlay: boolean;
        autoPlay: boolean;
        loop: boolean;
    }): void {
        if (!this.workspaceData || !this.currentSceneId) {
            return;
        }

        const sceneData = this.workspaceData.scenes.find(s => s.id === this.currentSceneId);
        if (sceneData) {
            sceneData.dome = domeData;
            console.log('Updated current scene dome data');
        }
    }

    /**
     * Save current scene state to workspace data
     */
    public saveCurrentSceneState(): void {
        if (!this.workspaceData || !this.currentSceneId) {
            return;
        }

        const sceneData = this.workspaceData.scenes.find(s => s.id === this.currentSceneId);
        if (!sceneData) {
            return;
        }

        sceneData.objectTransformSpace = 'dome';
        sceneData.cameraState = this.captureActiveCameraState();
        sceneData.uiPanelTheme = UIPanelThemeManager.getRequestedTheme();
        sceneData.uiPanelGlassZoom = UIPanelThemeManager.getGlassZoom();
        sceneData.uiPanelBlurSoftness = UIPanelThemeManager.getBlurSoftness();

        // Update dome data if we have a current dome
        if (this.currentDome) {
            sceneData.dome = this.currentDome.serialize();
        }

        // Drop disposed meshes from tracking before serialization.
        this.currentObjects = this.currentObjects.filter((obj) => !obj.mesh.isDisposed());

        const existingObjects = Array.isArray(sceneData.objects) ? sceneData.objects : [];
        const existingById = new Map<string, SerializedObject>();
        existingObjects.forEach((entry) => {
            const id = this.ensureSerializedObjectId(entry);
            existingById.set(id, entry);
        });

        const nonRenderedIds = this.nonRenderedObjectIdsByScene.get(sceneData.id) ?? new Set<string>();
        const consumedIds = new Set<string>();
        const nextObjects: SerializedObject[] = [];

        this.currentObjects.forEach((obj) => {
            const mesh = obj.mesh;
            if (mesh.isDisposed()) {
                return;
            }

            // Handle rotation quaternion if present
            if (mesh.rotationQuaternion) {
                const euler = mesh.rotationQuaternion.toEulerAngles();
                mesh.rotation.copyFrom(euler);
                mesh.rotationQuaternion = null;
            }

            const snapshot = mesh.metadata?.__workspaceObjectSnapshot as SerializedObject | undefined;
            const objectId = this.getMeshObjectId(mesh, snapshot);
            const baseObject = existingById.get(objectId) ?? snapshot;
            const serialized: Partial<SerializedObject> = baseObject
                ? this.cloneSerializedObject(baseObject)
                : {};

            serialized.id = objectId;
            consumedIds.add(objectId);

            serialized.name = mesh.name;
            serialized.position = (() => {
                const relativePosition = this.toDomeRelativePosition(mesh.position);
                return {
                    x: relativePosition.x,
                    y: relativePosition.y,
                    z: relativePosition.z,
                };
            })();
            serialized.rotation = (() => {
                const relativeRotation = this.toDomeRelativeRotation(mesh.rotation);
                return {
                    x: relativeRotation.x,
                    y: relativeRotation.y,
                    z: relativeRotation.z,
                };
            })();
            serialized.scaling = {
                x: mesh.scaling.x,
                y: mesh.scaling.y,
                z: mesh.scaling.z,
            };

            // Determine type from object instance rather than mesh name so renamed
            // objects still serialize correctly after loading existing workspaces.
            if (obj instanceof CreateText) {
                serialized.type = 'text';
                const textValue = obj.getPropertyValue('text');
                if (typeof textValue === 'string') {
                    serialized.text = textValue;
                }

                if (obj.hasExplicitTextColor()) {
                    const textColor = obj.getPropertyValue('color');
                    if (typeof textColor === 'string') {
                        serialized.textColor = textColor;
                        serialized.textColorIsUserSet = true;
                    }
                } else {
                    delete serialized.textColor;
                    delete serialized.textColorIsUserSet;
                }

                const fontSize = obj.getPropertyValue('fontSize');
                const parsedFontSize = typeof fontSize === 'number'
                    ? fontSize
                    : Number.parseFloat(String(fontSize ?? ''));
                if (Number.isFinite(parsedFontSize)) {
                    serialized.textFontSize = parsedFontSize;
                }

                // Always store the fixed base geometry dimensions (1.2 × 0.6).
                // The user's scale is already captured above in serialized.scaling.
                serialized.width = 1.2;
                serialized.height = 0.6;
            } else if (obj instanceof CreateImage) {
                serialized.type = 'image';
                if (typeof mesh.metadata?.imageUrl === 'string') {
                    serialized.imageUrl = mesh.metadata.imageUrl;
                }
            } else if (obj instanceof CreateVideo) {
                serialized.type = 'video';
                if (typeof mesh.metadata?.videoUrl === 'string') {
                    serialized.videoUrl = mesh.metadata.videoUrl;
                }

                const autoplay = obj.getPropertyValue('autoplay');
                const loop = obj.getPropertyValue('loop');
                const volume = obj.getPropertyValue('volume');
                if (typeof autoplay === 'boolean') {
                    serialized.videoAutoplay = autoplay;
                }
                if (typeof loop === 'boolean') {
                    serialized.videoLoop = loop;
                }
                if (typeof volume === 'number' && Number.isFinite(volume)) {
                    serialized.videoVolume = volume;
                }
            } else if (obj instanceof CreateSplat) {
                serialized.type = 'splat';
                if (typeof mesh.metadata?.splatUrl === 'string') {
                    serialized.splatUrl = mesh.metadata.splatUrl;
                }
            } else if (obj instanceof Create3DModel) {
                serialized.type = '3dmodel';
                if (typeof mesh.metadata?.modelUrl === 'string') {
                    serialized.modelUrl = mesh.metadata.modelUrl;
                }
            } else if (obj instanceof CreateNavigationPanel) {
                serialized.type = 'navigation';

                const title = obj.getPropertyValue('title');
                const question = obj.getPropertyValue('question');
                const options = obj.getPropertyValue('options');

                serialized.navigationTitle = typeof title === 'string' ? title : undefined;
                serialized.navigationQuestion = typeof question === 'string' ? question : undefined;
                if (Array.isArray(options)) {
                    serialized.navigationOptions = options;
                }

                // NavigationPanel geometry is always created at width=1.0 and height
                // auto-computed from options. The user's scale is in serialized.scaling.
                serialized.width = 1.0;
                // height is intentionally omitted – CreateNavigationPanel derives it
                // from the number of options, making the stored value redundant.
            }

            if (serialized.type) {
                if (!mesh.metadata || typeof mesh.metadata !== 'object') {
                    mesh.metadata = {};
                }
                mesh.metadata.__workspaceObjectSnapshot = this.cloneSerializedObject(serialized as SerializedObject);
                nextObjects.push(serialized as SerializedObject);
            }
        });

        // Preserve objects we could not render (unknown types / failed loads)
        // so a save never drops workspace JSON authored by a different version.
        existingObjects.forEach((entry) => {
            const id = this.ensureSerializedObjectId(entry);
            if (!consumedIds.has(id) && nonRenderedIds.has(id)) {
                nextObjects.push(this.cloneSerializedObject(entry));
            }
        });

        sceneData.objects = nextObjects;

        console.log('Saved current scene state');
    }

    /**
     * Load and display a specific scene
     */
    public async loadScene(sceneId: string): Promise<void> {
        if (!this.workspaceData) {
            throw new Error('No workspace loaded');
        }

        const sceneData = this.workspaceData.scenes.find(s => s.id === sceneId);
        if (!sceneData) {
            throw new Error(`Scene not found: ${sceneId}`);
        }

        console.log(`Loading scene: ${sceneData.name} (${sceneId})`);

        const isSceneSwitch = this.currentSceneId !== null && this.currentSceneId !== sceneId;

        // Save current scene state before switching
        this.saveCurrentSceneState();

        const sceneTheme = normalizeUIPanelTheme(sceneData.uiPanelTheme);
        sceneData.uiPanelTheme = sceneTheme;
        UIPanelThemeManager.setTheme(sceneTheme);
        UIPanelThemeManager.setGlassZoom(sceneData.uiPanelGlassZoom ?? 1.0);
        sceneData.uiPanelGlassZoom = UIPanelThemeManager.getGlassZoom();
        UIPanelThemeManager.setBlurSoftness(sceneData.uiPanelBlurSoftness ?? 1.0);
        sceneData.uiPanelBlurSoftness = UIPanelThemeManager.getBlurSoftness();

        // Handle dome update/recreation
        const hasNewDome = !!sceneData.dome;
        const hasCurrentDome = !!this.currentDome;
        
        console.log('  Dome status:', { hasNewDome, hasCurrentDome, newDomeUrl: sceneData.dome?.url, currentDomeUrl: this.currentDome?.url });

        if (hasNewDome && hasCurrentDome && sceneData.dome && this.currentDome) {
            // Try to update existing dome instead of recreating
            console.log('  → Updating existing dome');
            await this.currentDome.updateFromData(sceneData.dome);
        } else if (hasNewDome && !hasCurrentDome && sceneData.dome) {
            // Create new dome
            console.log('  → Creating new dome');
            this.currentDome = await CreateDome.deserialize(this.scene, sceneData.dome);
            
            // Subscribe to dome property changes to keep scene data in sync
            this.currentDome.onPropertyChanged(() => {
                if (this.currentDome) {
                    this.updateCurrentSceneDome(this.currentDome.serialize());
                }
            });
        } else if (!hasNewDome && hasCurrentDome && this.currentDome) {
            // New scene has no dome, dispose current dome
            console.log('  → Disposing dome (new scene has no dome)');
            this.currentDome.dispose();
            this.currentDome = null;
        } else {
            console.log('  → No dome changes needed');
        }

        // Clear current scene objects (but keep dome)
        await this.clearCurrentSceneObjects();

        if (isSceneSwitch) {
            this.userObjectsNode.setEnabled(false);
        }

        const cameraRestorePromise = this.restoreActiveCameraState(sceneData.cameraState, isSceneSwitch);

        // Load scene objects
        const usesDomeRelativeTransforms = sceneData.objectTransformSpace === 'dome';
        const nonRenderedObjectIds = new Set<string>();
        this.nonRenderedObjectIdsByScene.set(sceneId, nonRenderedObjectIds);

        const objectLoadPromises = sceneData.objects.map(async (obj) => {
            const objectId = this.ensureSerializedObjectId(obj);
            let instance: SceneObjectInstance | null = null;

            try {
                if (obj.type === 'text') {
                    instance = await CreateText.create(this.gizmoManager, this.scene, {
                        initialText: obj.text || '',
                        // width/height intentionally omitted so the panel is always
                        // created at the canonical 1.2 × 0.6 geometry.  The saved
                        // mesh.scaling (applied below) provides the correct world size.
                        keyboardManager: this.keyboardManager,
                        parent: this.userObjectsNode,
                    });
                } else if (obj.type === 'image' && obj.imageUrl) {
                    instance = await CreateImage.create(
                        obj.imageUrl,
                        this.gizmoManager,
                        this.scene,
                        this.userObjectsNode
                    );
                } else if (obj.type === 'video' && obj.videoUrl) {
                    instance = await CreateVideo.create(
                        obj.videoUrl,
                        this.gizmoManager,
                        this.scene,
                        this.userObjectsNode
                    );
                } else if (obj.type === '3dmodel' && obj.modelUrl) {
                    instance = await Create3DModel.create(
                        obj.modelUrl,
                        this.gizmoManager,
                        this.scene,
                        this.userObjectsNode
                    );
                } else if (obj.type === 'splat' && obj.splatUrl) {
                    instance = await CreateSplat.create(
                        obj.splatUrl,
                        this.gizmoManager,
                        this.scene,
                        this.userObjectsNode
                    );
                } else if (obj.type === 'navigation' && obj.navigationOptions) {
                    instance = await CreateNavigationPanel.create(
                        this.gizmoManager,
                        this.scene,
                        {
                            title: obj.navigationTitle,
                            question: obj.navigationQuestion,
                            options: obj.navigationOptions,
                            // width/height intentionally omitted: the panel always
                            // creates at width=1.0 with height derived from options.
                            // The saved mesh.scaling (applied below) carries the user
                            // scale, so passing stored width here would double it.
                            parent: this.userObjectsNode,
                        }
                    );

                    // Set navigation callback
                    instance.setOnNavigate((targetSceneId: string) => {
                        this.navigateToScene(targetSceneId);
                    });
                } else {
                    nonRenderedObjectIds.add(objectId);
                }

                if (instance) {
                    if (obj.name) {
                        instance.mesh.name = obj.name;
                    }
                    const storedPosition = new Vector3(obj.position.x, obj.position.y, obj.position.z);
                    const storedRotation = new Vector3(obj.rotation.x, obj.rotation.y, obj.rotation.z);
                    const worldPosition = usesDomeRelativeTransforms
                        ? this.fromDomeRelativePosition(storedPosition)
                        : storedPosition;
                    const worldRotation = usesDomeRelativeTransforms
                        ? this.fromDomeRelativeRotation(storedRotation)
                        : storedRotation;

                    instance.mesh.position.set(worldPosition.x, worldPosition.y, worldPosition.z);
                    // SixDofDragBehavior (and glTF loader) initialise rotationQuaternion;
                    // Babylon ignores .rotation when rotationQuaternion is non-null,
                    // so we must clear it before restoring saved Euler angles.
                    instance.mesh.rotationQuaternion = null;
                    instance.mesh.rotation.set(worldRotation.x, worldRotation.y, worldRotation.z);
                    instance.mesh.scaling.set(obj.scaling.x, obj.scaling.y, obj.scaling.z);

                    if (obj.type === 'text') {
                        const textInstance = instance as CreateText;
                        const savedTextColor = typeof obj.textColor === 'string' ? obj.textColor : undefined;
                        const currentThemeTextColor = textInstance.getPropertyValue('color');
                        const restoreExplicitTextColor = obj.textColorIsUserSet === true
                            || (
                                typeof obj.textColorIsUserSet !== 'boolean'
                                && typeof savedTextColor === 'string'
                                && savedTextColor !== currentThemeTextColor
                            );

                        if (restoreExplicitTextColor && typeof savedTextColor === 'string') {
                            textInstance.setPropertyValue('color', savedTextColor);
                        }
                        if (typeof obj.textFontSize === 'number' && Number.isFinite(obj.textFontSize)) {
                            textInstance.setPropertyValue('fontSize', obj.textFontSize);
                        }
                    } else if (obj.type === 'video') {
                        const videoInstance = instance as CreateVideo;
                        if (typeof obj.videoAutoplay === 'boolean') {
                            videoInstance.setPropertyValue('autoplay', obj.videoAutoplay);
                        }
                        if (typeof obj.videoLoop === 'boolean') {
                            videoInstance.setPropertyValue('loop', obj.videoLoop);
                        }
                        if (typeof obj.videoVolume === 'number' && Number.isFinite(obj.videoVolume)) {
                            videoInstance.setPropertyValue('volume', obj.videoVolume);
                        }
                    }

                    if (!instance.mesh.metadata || typeof instance.mesh.metadata !== 'object') {
                        instance.mesh.metadata = {};
                    }
                    instance.mesh.metadata.__workspaceObjectId = objectId;
                    instance.mesh.metadata.__workspaceObjectSnapshot = this.cloneSerializedObject(obj);

                    this.currentObjects.push(instance);
                    this.trackObjectLifecycle(instance);
                }
            } catch (error) {
                nonRenderedObjectIds.add(objectId);
                console.error(`Failed to load ${obj.type} object:`, error);
            }
        });

        await Promise.all(objectLoadPromises);
        await cameraRestorePromise;

        if (isSceneSwitch) {
            this.userObjectsNode.setEnabled(true);
        }

        this.currentSceneId = sceneId;

        // Notify listeners
        for (const callback of Array.from(this.sceneChangeCallbacks)) {
            callback(sceneId);
        }
    }

    /**
     * Navigate to a different scene
     */
    public async navigateToScene(sceneId: string): Promise<void> {
        console.log(`Navigating to scene: ${sceneId}`);
        await this.loadScene(sceneId);
    }

    /**
     * Clear the current scene objects (without clearing dome)
     */
    private async clearCurrentSceneObjects(): Promise<void> {
        // Dispose all current objects
        this.currentObjects.forEach(obj => {
            try {
                if ('dispose' in obj && typeof obj.dispose === 'function') {
                    obj.dispose();
                } else {
                    obj.mesh.dispose(false, true);
                }
            } catch (error) {
                console.error('Error disposing object:', error);
            }
        });
        this.currentObjects = [];

        // Clear gizmo selection
        this.gizmoManager.attachToMesh(null);
    }

    /**
     * Get the current scene ID
     */
    public getCurrentSceneId(): string | null {
        return this.currentSceneId;
    }

    /**
     * Get the current scene data
     */
    public getCurrentSceneData(): SceneData | null {
        if (!this.workspaceData || !this.currentSceneId) {
            return null;
        }
        return this.workspaceData.scenes.find(s => s.id === this.currentSceneId) || null;
    }

    /**
     * Get the current dome
     */
    public getCurrentDome(): CreateDome | null {
        return this.currentDome;
    }

    /**
     * Get the workspace data
     */
    public getWorkspaceData(): WorkspaceData | null {
        return this.workspaceData;
    }

    /**
     * Set callback for scene changes
     */
    public setOnSceneChange(callback: (sceneId: string) => void): () => void {
        this.sceneChangeCallbacks.add(callback);
        return () => {
            this.sceneChangeCallbacks.delete(callback);
        };
    }

    /**
     * Add a new scene to the workspace
     */
    public addScene(sceneData: SceneData): void {
        if (!this.workspaceData) {
            throw new Error('No workspace loaded');
        }

        const seenObjectIds = new Set<string>();
        sceneData.objects.forEach((objectData) => {
            let objectId = this.ensureSerializedObjectId(objectData);
            while (seenObjectIds.has(objectId)) {
                objectId = this.generateSerializedObjectId();
                objectData.id = objectId;
            }
            seenObjectIds.add(objectId);
        });

        sceneData.uiPanelTheme = normalizeUIPanelTheme(sceneData.uiPanelTheme);
        if (typeof sceneData.uiPanelGlassZoom === 'number') {
            sceneData.uiPanelGlassZoom = Math.max(0.1, Math.min(2.0, sceneData.uiPanelGlassZoom));
        }
        if (typeof sceneData.uiPanelBlurSoftness === 'number') {
            sceneData.uiPanelBlurSoftness = Math.max(0.1, Math.min(2.0, sceneData.uiPanelBlurSoftness));
        }

        // Check if scene ID already exists
        const existingIndex = this.workspaceData.scenes.findIndex(s => s.id === sceneData.id);
        if (existingIndex >= 0) {
            // Replace existing scene
            this.workspaceData.scenes[existingIndex] = sceneData;
        } else {
            // Add new scene
            this.workspaceData.scenes.push(sceneData);
        }
    }

    /**
     * Export current workspace to JSON
     */
    public exportWorkspace(): WorkspaceData | null {
        // Ensure current scene edits (including transforms) are captured
        this.saveCurrentSceneState();
        return this.workspaceData;
    }

    /**
     * Save workspace to file
     */
    public saveWorkspaceToFile(): void {
        if (!this.workspaceData) {
            console.error('No workspace to save');
            return;
        }

        // Ensure current scene edits (including transforms) are captured
        this.saveCurrentSceneState();

        const json = JSON.stringify(this.workspaceData, null, 2);
        const blob = new Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);

        const a = document.createElement('a');
        a.href = url;
        a.download = `workspace-${new Date().toISOString().split('T')[0]}.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);

        console.log('Workspace saved to file');
    }

    /**
     * Save workspace to backend via API.
     * Creates a new workspace on the first call; updates it on subsequent calls.
     * @param name Optional name override — used when creating a new workspace. If
     *             provided it also updates the in-memory workspaceData.name so that
     *             subsequent saves use the same name.
     */
    public async saveWorkspaceToServer(name?: string): Promise<void> {
        if (!this.workspaceData) {
            console.error('No workspace to save');
            return;
        }

        // Override name if provided
        if (name) {
            this.workspaceData.name = name;
        }

        // Ensure current scene state is persisted into workspaceData before uploading
        this.saveCurrentSceneState();

        try {
            const input = {
                name: this.workspaceData.name,
                description: this.workspaceData.description,
                data: this.workspaceData as unknown,
            };

            if (this.serverWorkspaceId) {
                await apiUpdateWorkspace(this.serverWorkspaceId, input);
                console.log(`Workspace updated on server (id=${this.serverWorkspaceId})`);
            } else {
                const dto = await apiCreateWorkspace(input);
                this.serverWorkspaceId = dto.id;
                console.log(`Workspace created on server (id=${dto.id})`);
            }
        } catch (err) {
            console.error('Failed to save workspace to server:', err);
            throw err;
        }
    }

    /**
     * Get the server-side workspace ID (if saved).
     */
    public getServerWorkspaceId(): string | null {
        return this.serverWorkspaceId;
    }

    /**
     * Get the current workspace name (from in-memory workspaceData).
     */
    public getWorkspaceName(): string | null {
        return this.workspaceData?.name ?? null;
    }

    /**
     * Explicitly set the server-side workspace ID.
     * Call this after loading a workspace that already exists on the server
     * so that subsequent saves perform an UPDATE instead of creating a new entry.
     */
    public setServerWorkspaceId(id: string | null): void {
        this.serverWorkspaceId = id;
    }

    /**
     * Delete a scene from the workspace
     */
    public deleteScene(sceneId: string): boolean {
        if (!this.workspaceData) {
            console.error('No workspace loaded');
            return false;
        }

        // Prevent deletion if this is the only scene
        if (this.workspaceData.scenes.length <= 1) {
            console.warn('Cannot delete the only scene in the workspace');
            return false;
        }

        // Prevent deletion of current scene
        if (this.currentSceneId === sceneId) {
            console.warn('Cannot delete the currently active scene');
            return false;
        }

        const sceneIndex = this.workspaceData.scenes.findIndex(s => s.id === sceneId);
        if (sceneIndex === -1) {
            console.error(`Scene not found: ${sceneId}`);
            return false;
        }

        // Remove the scene
        this.workspaceData.scenes.splice(sceneIndex, 1);
        this.nonRenderedObjectIdsByScene.delete(sceneId);
        console.log(`Scene deleted: ${sceneId}`);
        return true;
    }

    /**
     * Get all scenes in the workspace
     */
    public getAllScenes(): SceneData[] {
        return this.workspaceData?.scenes || [];
    }

    /**
     * Register a newly created object with the current scene
     * This ensures the object will be tracked and disposed when switching scenes
     */
    public registerObject(obj: SceneObjectInstance): void {
        if (!this.currentObjects.includes(obj)) {
            this.currentObjects.push(obj);
            console.log(`Registered ${obj.mesh.name} to current scene`);
        }

        if (!obj.mesh.metadata || typeof obj.mesh.metadata !== 'object') {
            obj.mesh.metadata = {};
        }

        const objectId = this.getMeshObjectId(obj.mesh);
        if (!obj.mesh.metadata.__workspaceObjectSnapshot || typeof obj.mesh.metadata.__workspaceObjectSnapshot !== 'object') {
            obj.mesh.metadata.__workspaceObjectSnapshot = { id: objectId } as SerializedObject;
        }

        this.trackObjectLifecycle(obj);
    }

    /**
     * Update the name of a scene
     */
    public updateSceneName(sceneId: string, newName: string): boolean {
        if (!this.workspaceData) {
            console.error('No workspace loaded');
            return false;
        }

        const scene = this.workspaceData.scenes.find(s => s.id === sceneId);
        if (!scene) {
            console.error(`Scene not found: ${sceneId}`);
            return false;
        }

        scene.name = newName;
        console.log(`Scene name updated: ${sceneId} -> ${newName}`);
        return true;
    }

    public getCurrentSceneUIPanelTheme(): UIPanelThemeValue {
        if (!this.workspaceData || !this.currentSceneId) {
            return UIPanelThemeManager.getRequestedTheme();
        }

        const scene = this.workspaceData.scenes.find((entry) => entry.id === this.currentSceneId);
        if (!scene) {
            return UIPanelThemeManager.getRequestedTheme();
        }

        const theme = normalizeUIPanelTheme(scene.uiPanelTheme);
        if (scene.uiPanelTheme !== theme) {
            scene.uiPanelTheme = theme;
        }
        return theme;
    }

    public setCurrentSceneUIPanelTheme(theme: string): void {
        const nextTheme = normalizeUIPanelTheme(theme);
        UIPanelThemeManager.setTheme(nextTheme);

        if (!this.workspaceData || !this.currentSceneId) {
            return;
        }

        const scene = this.workspaceData.scenes.find((entry) => entry.id === this.currentSceneId);
        if (!scene) {
            return;
        }

        scene.uiPanelTheme = nextTheme;
    }

    public getCurrentSceneGlassZoom(): number {
        if (!this.workspaceData || !this.currentSceneId) {
            return UIPanelThemeManager.getGlassZoom();
        }

        const scene = this.workspaceData.scenes.find((entry) => entry.id === this.currentSceneId);
        if (!scene) {
            return UIPanelThemeManager.getGlassZoom();
        }

        const currentZoom = typeof scene.uiPanelGlassZoom === 'number'
            ? scene.uiPanelGlassZoom
            : UIPanelThemeManager.getGlassZoom();
        scene.uiPanelGlassZoom = currentZoom;
        return currentZoom;
    }

    public setCurrentSceneGlassZoom(zoom: number): void {
        UIPanelThemeManager.setGlassZoom(zoom);

        if (!this.workspaceData || !this.currentSceneId) {
            return;
        }

        const scene = this.workspaceData.scenes.find((entry) => entry.id === this.currentSceneId);
        if (scene) {
            scene.uiPanelGlassZoom = UIPanelThemeManager.getGlassZoom();
        }
    }

    public getCurrentSceneBlurSoftness(): number {
        if (!this.workspaceData || !this.currentSceneId) {
            return UIPanelThemeManager.getBlurSoftness();
        }

        const scene = this.workspaceData.scenes.find((entry) => entry.id === this.currentSceneId);
        if (!scene) {
            return UIPanelThemeManager.getBlurSoftness();
        }

        const currentSoftness = typeof scene.uiPanelBlurSoftness === 'number'
            ? scene.uiPanelBlurSoftness
            : UIPanelThemeManager.getBlurSoftness();
        scene.uiPanelBlurSoftness = currentSoftness;
        return currentSoftness;
    }

    public setCurrentSceneBlurSoftness(softness: number): void {
        UIPanelThemeManager.setBlurSoftness(softness);

        if (!this.workspaceData || !this.currentSceneId) {
            return;
        }

        const scene = this.workspaceData.scenes.find((entry) => entry.id === this.currentSceneId);
        if (scene) {
            scene.uiPanelBlurSoftness = UIPanelThemeManager.getBlurSoftness();
        }
    }
}
