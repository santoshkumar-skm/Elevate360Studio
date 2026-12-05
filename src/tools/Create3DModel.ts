import { AbstractMesh, Animation, CubicEase, EasingFunction, GizmoManager, ImportMeshAsync, Matrix, Mesh, MeshBuilder, Scene, SixDofDragBehavior, TransformNode, Vector3, type Observer } from '@babylonjs/core';
import { AdvancedDynamicTexture, Button, Grid, Rectangle, TextBlock } from '@babylonjs/gui';
import '@babylonjs/loaders/glTF';
import type { IEditableObject, PropertyMetadata } from '../ui/PropertyMetadata';
import { PropertyType } from '../ui/PropertyMetadata';
import { getUIPanelPalette, UIPanelTheme, UIPanelThemeManager, type UIPanelTheme as UIPanelThemeValue } from '../ui/UIPanelTheme';

const MODEL_UI_LAYOUT = {
    panelCornerRadius: 30,
    tooltipLongPressDelayMs: 420,
};

type ModelUIPalette = {
    panelBackground: string;
    panelBorder: string;
    panelBorderThickness: number;
    panelShadowColor: string;
    panelShadowBlur: number;
    panelShadowOffsetY: number;
    buttonBackground: string;
    buttonActive: string;
    buttonDisabled: string;
    buttonColor: string;
    buttonActiveColor: string;
    buttonThickness: number;
    buttonCornerRadius: number;
    buttonShadowColor: string;
    buttonShadowBlur: number;
    buttonShadowOffsetY: number;
    tooltipBackground: string;
    tooltipBorder: string;
    text: string;
};

function getModelUIPalette(theme: UIPanelThemeValue): ModelUIPalette {
    const palette = getUIPanelPalette(theme);

    return {
        panelBackground: theme === UIPanelTheme.Transparent ? 'rgba(0,0,40,0.10)' : palette.panelBackground,
        panelBorder: palette.panelBorder,
        panelBorderThickness: palette.panelThickness,
        panelShadowColor: palette.panelShadowColor,
        panelShadowBlur: palette.panelShadowBlur + 8,
        panelShadowOffsetY: Math.max(4, palette.panelShadowOffsetY),
        buttonBackground: palette.neutralButtonBackground,
        buttonActive: palette.activeButtonBackground,
        buttonDisabled: palette.disabledButtonBackground,
        buttonColor: palette.neutralButtonText,
        buttonActiveColor: palette.activeButtonBorder,
        buttonThickness: palette.neutralButtonThickness,
        buttonCornerRadius: palette.buttonCornerRadius,
        buttonShadowColor: palette.panelShadowColor,
        buttonShadowBlur: Math.max(10, palette.panelShadowBlur - 2),
        buttonShadowOffsetY: Math.max(3, palette.panelShadowOffsetY - 1),
        tooltipBackground: palette.tooltipBackground,
        tooltipBorder: palette.tooltipBorder,
        text: palette.textPrimary,
    };
}

interface ARPassthroughControllerLike {
    enabled: boolean;
    toggle(focusMesh?: AbstractMesh): Promise<boolean>;
    onStateChanged(callback: (enabled: boolean) => void): () => void;
}

type InteractionMode = 'root' | 'parts';

type SubMeshState = {
    mesh: AbstractMesh;
    baseLocalPosition: Vector3;
    explodedLocalPosition: Vector3;
    dragBehavior: SixDofDragBehavior | null;
    dragEndObserver: Observer<any> | null;
};

export class Create3DModel implements IEditableObject {
    private static _activeInteractionModelId: number | null = null;
    private static _instancesByRootId = new Map<number, Create3DModel>();

    private static _setActiveInteractionModel(nextModelId: number): void {
        const previousModelId = Create3DModel._activeInteractionModelId;
        if (previousModelId === nextModelId) {
            return;
        }

        if (previousModelId !== null) {
            const previousModel = Create3DModel._instancesByRootId.get(previousModelId);
            if (previousModel) {
                if (previousModel._isExploded) {
                    previousModel._setExploded(false);
                }
            } else {
                Create3DModel._instancesByRootId.delete(previousModelId);
            }
        }

        Create3DModel._activeInteractionModelId = nextModelId;
    }

    private _modelUrl: string;
    private _rootMesh: AbstractMesh;
    private _dragBehavior: SixDofDragBehavior | null = null;
    private _propertyChangeCallbacks: ((key: string, value: any) => void)[] = [];
    private _scene: Scene;
    private _gizmoManager: GizmoManager;
    private _arToggleMesh: Mesh | null = null;
    private _arToggleMeshUI: AdvancedDynamicTexture | null = null;
    private _arToggleButton: Button | null = null;
    private _modeRootButton: Button | null = null;
    private _modePartsButton: Button | null = null;
    private _scaleToggleButton: Button | null = null;
    private _explodeToggleButton: Button | null = null;
    private _interactionPanelContainer: Rectangle | null = null;
    private _buttonTooltipContainer: Rectangle | null = null;
    private _buttonTooltipText: TextBlock | null = null;
    private _arStateUnsubscribe: (() => void) | null = null;
    private _arPlacementObserver: Observer<Scene> | null = null;
    private _themeUnsubscribe: (() => void) | null = null;
    private _activeTheme: UIPanelThemeValue = UIPanelTheme.Dark;
    private _isExploded = false;
    private _scaleEnabled = true;
    private _interactionMode: InteractionMode = 'root';
    private _rootDragAttached = false;
    private _subMeshStates = new Map<number, SubMeshState>();

    public set position(position: Vector3) {
        this._rootMesh.position = position;
    }

    public get mesh() {
        return this._rootMesh;
    }

    public get rootMesh() {
        return this._rootMesh;
    }

    private constructor(modelUrl: string, gizmoManager: GizmoManager, scene: Scene, rootMesh: AbstractMesh, parent?: TransformNode) {
        this._modelUrl = modelUrl;
        this._scene = scene;
        this._gizmoManager = gizmoManager;
        this._rootMesh = rootMesh;

        // Set parent if provided
        if (parent) {
            this._rootMesh.parent = parent;
        }

        // Add drag behavior
        const sixDofDragBehavior = new SixDofDragBehavior();
        sixDofDragBehavior.rotateDraggedObject = true;
        sixDofDragBehavior.rotateAroundYOnly = true;
        sixDofDragBehavior.faceCameraOnDragStart = false;
        this._rootMesh.addBehavior(sixDofDragBehavior);
        this._dragBehavior = sixDofDragBehavior;
        this._rootDragAttached = true;

        // Make mesh attachable to gizmo manager
        gizmoManager.attachableMeshes?.push(this._rootMesh);

        // Store metadata for serialization
        this._rootMesh.metadata = {
            modelUrl: this._modelUrl,
            editableObject: this, // Store reference to this object
        };

        Create3DModel._instancesByRootId.set(this._rootMesh.uniqueId, this);

        this._initializeSubMeshStates();
        this._setupInteractionButtons();
        this._activeTheme = UIPanelThemeManager.getTheme();
        this._themeUnsubscribe = UIPanelThemeManager.subscribe((theme) => {
            this._applyInteractionPanelTheme(theme);
        });
        this._applyInteractionRules();

        // Clean up
        this._rootMesh.onDisposeObservable.add(() => {
            Create3DModel._instancesByRootId.delete(this._rootMesh.uniqueId);

            if (Create3DModel._activeInteractionModelId === this._rootMesh.uniqueId) {
                Create3DModel._activeInteractionModelId = null;
            }

            // Remove and detach behavior to avoid dangling references
            if (this._dragBehavior) {
                try {
                    this._rootMesh.removeBehavior(this._dragBehavior);
                } catch (e) {
                    // ignore if already removed
                }
                this._dragBehavior = null;
            }

            // Detach if currently attached
            if (gizmoManager.attachedMesh === this._rootMesh) {
                gizmoManager.attachToMesh(null);
            }
            const index = gizmoManager.attachableMeshes?.indexOf(this._rootMesh);
            if (index !== undefined && index !== -1) {
                gizmoManager.attachableMeshes?.splice(index, 1);
            }

            if (this._arStateUnsubscribe) {
                this._arStateUnsubscribe();
                this._arStateUnsubscribe = null;
            }

            if (this._arPlacementObserver) {
                this._scene.onBeforeRenderObservable.remove(this._arPlacementObserver);
                this._arPlacementObserver = null;
            }

            if (this._themeUnsubscribe) {
                this._themeUnsubscribe();
                this._themeUnsubscribe = null;
            }

            if (this._arToggleMeshUI) {
                this._arToggleMeshUI.dispose();
                this._arToggleMeshUI = null;
            }

            if (this._arToggleMesh) {
                this._arToggleMesh.dispose(false, true);
                this._arToggleMesh = null;
            }

            this._arToggleButton = null;
            this._modeRootButton = null;
            this._modePartsButton = null;
            this._scaleToggleButton = null;
            this._explodeToggleButton = null;
            this._buttonTooltipContainer = null;
            this._buttonTooltipText = null;
            this._disposeSubMeshDragBehaviors();
            this._subMeshStates.clear();

            // Dispose all children meshes
            const children = this._rootMesh.getChildMeshes();
            children.forEach(child => {
                child.dispose();
            });
        });
        
        // Watch for scaling changes via gizmo to update UI
        this._rootMesh.onAfterWorldMatrixUpdateObservable.add(() => {
            this._notifyPropertyChanged("scale", this._rootMesh.scaling.x);
        });
    }

    public static async create(modelUrl: string, gizmoManager: GizmoManager, scene: Scene, parent?: TransformNode): Promise<Create3DModel> {
        // Load the 3D model
        const result = await ImportMeshAsync(modelUrl, scene);
        
        // Get the root mesh (first mesh or create a parent node)
        let rootMesh: AbstractMesh;
        
        if (result.meshes.length > 0) {
            // Use the first mesh as root, or create a parent if needed
            if (result.meshes[0]) {
                rootMesh = result.meshes[0];
            } else {
                // Create a parent mesh if root is null
                rootMesh = new Mesh("3DModelRoot", scene);
                result.meshes.forEach(mesh => {
                    if (mesh && mesh !== rootMesh) {
                        mesh.parent = rootMesh;
                    }
                });
            }
        } else {
            throw new Error("Failed to load 3D model: No meshes found");
        }

        // Enable pointer interactions for all child meshes in the hierarchy
        rootMesh.getChildMeshes().forEach(mesh => {
            mesh.isPickable = true;
        });

        // Ensure root mesh is pickable
        if (rootMesh instanceof Mesh) {
            rootMesh.isPickable = true;
        }

        // Create instance
        const instance = new Create3DModel(modelUrl, gizmoManager, scene, rootMesh, parent);

        // Set initial position
        instance._rootMesh.position = new Vector3(0, 0, 0);

        return instance;
    }

    // IEditableObject implementation
    public getEditableProperties(): PropertyMetadata[] {
        return [
            {
                name: "Model URL",
                key: "modelUrl",
                type: PropertyType.String,
                browsable: true,
                browseAssetType: '3dmodel',
            },
            {
                name: "Scale",
                key: "scale",
                type: PropertyType.Slider,
                min: 0,
                max: 10,
                step: 0.1,
            },
        ];
    }

    public getPropertyValue(key: string): any {
        switch (key) {
            case "modelUrl":
                return this._modelUrl;
            case "scale":
                return this._rootMesh.scaling.x;
            default:
                return undefined;
        }
    }

    public setPropertyValue(key: string, value: any): void {
        switch (key) {
            case "modelUrl":
                if (typeof value === "string" && value !== this._modelUrl) {
                    this._updateModel(value);
                }
                break;
            case "scale":
                if (typeof value === "number") {
                    this._rootMesh.scaling = new Vector3(value, value, value);
                    this._notifyPropertyChanged("scale", value);
                }
                break;
        }
    }

    private async _updateModel(newModelUrl: string): Promise<void> {
        const oldPosition = this._rootMesh.position.clone();
        const oldRotation = this._rootMesh.rotation.clone();
        const oldScale = this._rootMesh.scaling.clone();
        const oldParent = this._rootMesh.parent;
        const oldRootUniqueId = this._rootMesh.uniqueId;
        const wasActiveInteractionModel = Create3DModel._activeInteractionModelId === oldRootUniqueId;

        // Remove old mesh from gizmo manager
        const index = this._gizmoManager.attachableMeshes?.indexOf(this._rootMesh);
        if (index !== undefined && index !== -1) {
            this._gizmoManager.attachableMeshes?.splice(index, 1);
        }

        // Dispose old meshes
        const oldChildren = this._rootMesh.getChildMeshes();
        oldChildren.forEach(child => {
            child.dispose();
        });
        this._rootMesh.dispose(false, true);

        // Load new model
        const result = await ImportMeshAsync(newModelUrl, this._scene);
        
        let rootMesh: AbstractMesh;
        if (result.meshes.length > 0 && result.meshes[0]) {
            rootMesh = result.meshes[0];
        } else {
            rootMesh = new Mesh("3DModelRoot", this._scene);
            result.meshes.forEach(mesh => {
                if (mesh && mesh !== rootMesh) {
                    mesh.parent = rootMesh;
                }
            });
        }

        // Apply old transforms
        rootMesh.position = oldPosition;
        rootMesh.rotation = oldRotation;
        rootMesh.scaling = oldScale;
        if (oldParent) {
            rootMesh.parent = oldParent;
        }

        // Update reference
        Create3DModel._instancesByRootId.delete(oldRootUniqueId);
        this._rootMesh = rootMesh;
        this._modelUrl = newModelUrl;
        Create3DModel._instancesByRootId.set(this._rootMesh.uniqueId, this);

        if (wasActiveInteractionModel) {
            Create3DModel._activeInteractionModelId = rootMesh.uniqueId;
        }

        // Re-add drag behavior
        if (this._dragBehavior) {
            this._rootMesh.addBehavior(this._dragBehavior);
        }

        // Re-add to gizmo manager
        this._gizmoManager.attachableMeshes?.push(this._rootMesh);

        // Update metadata
        this._rootMesh.metadata = {
            modelUrl: this._modelUrl,
            editableObject: this,
        };

        this._disposeInteractionButtonUI();
        this._initializeSubMeshStates();
        this._setupInteractionButtons();
        this._applyInteractionRules();

        // Enable pointer interactions for all child meshes
        rootMesh.getChildMeshes().forEach(mesh => {
            mesh.isPickable = true;
        });

        // Ensure root mesh is pickable
        if (rootMesh instanceof Mesh) {
            rootMesh.isPickable = true;
        }

        this._notifyPropertyChanged("modelUrl", newModelUrl);
    }

    private _notifyPropertyChanged(key: string, value: any): void {
        this._propertyChangeCallbacks.forEach(callback => callback(key, value));
    }

    private _setupInteractionButtons(): void {
        const controller = (this._scene as any).arPassthroughController as ARPassthroughControllerLike | undefined;
        if (!controller || this._arToggleMesh) {
            return;
        }

        const themePalette = getModelUIPalette(this._activeTheme);


        const arToggleMesh = MeshBuilder.CreatePlane(`ModelARButtonMesh-${this._rootMesh.uniqueId}`, {
            width: 0.96,
            height: 0.23,
            sideOrientation: Mesh.DOUBLESIDE,
        }, this._scene);
        arToggleMesh.isPickable = true;
        arToggleMesh.billboardMode = Mesh.BILLBOARDMODE_ALL;
        arToggleMesh.metadata = {
            preserveInAROverlay: true,
        };
        this._arToggleMesh = arToggleMesh;

        this._arToggleMeshUI = AdvancedDynamicTexture.CreateForMesh(arToggleMesh, 1024, 320, false);

        const container = new Rectangle(`ARToggleContainer-${this._rootMesh.uniqueId}`);
        container.width = 1;
        container.height = 0.74;
        container.top = '-13%';
        container.thickness = themePalette.panelBorderThickness;
        container.color = themePalette.panelBorder;
        container.cornerRadius = MODEL_UI_LAYOUT.panelCornerRadius;
        container.background = themePalette.panelBackground;
        container.shadowColor = themePalette.panelShadowColor;
        container.shadowBlur = themePalette.panelShadowBlur;
        container.shadowOffsetX = 0;
        container.shadowOffsetY = themePalette.panelShadowOffsetY;
        container.isPointerBlocker = true;
        this._arToggleMeshUI.addControl(container);
        this._interactionPanelContainer = container;

        const buttonRow = new Grid(`ModelInteractionButtonRow-${this._rootMesh.uniqueId}`);
        buttonRow.width = 0.975;
        buttonRow.height = 0.78;
        buttonRow.addColumnDefinition(0.2);
        buttonRow.addColumnDefinition(0.2);
        buttonRow.addColumnDefinition(0.2);
        buttonRow.addColumnDefinition(0.2);
        buttonRow.addColumnDefinition(0.2);
        container.addControl(buttonRow);

        const tooltipContainer = new Rectangle(`ModelInteractionTooltip-${this._rootMesh.uniqueId}`);
        tooltipContainer.width = 0.84;
        tooltipContainer.height = 0.2;
        tooltipContainer.top = '40%';
        tooltipContainer.cornerRadius = 16;
        tooltipContainer.thickness = 1;
        tooltipContainer.color = themePalette.tooltipBorder;
        tooltipContainer.background = themePalette.tooltipBackground;
        tooltipContainer.shadowColor = themePalette.panelShadowColor;
        tooltipContainer.shadowBlur = 14;
        tooltipContainer.shadowOffsetX = 0;
        tooltipContainer.shadowOffsetY = 4;
        tooltipContainer.zIndex = 20;
        tooltipContainer.isVisible = false;
        tooltipContainer.isPointerBlocker = false;
        this._arToggleMeshUI.addControl(tooltipContainer);
        this._buttonTooltipContainer = tooltipContainer;

        const tooltipText = new TextBlock(`ModelInteractionTooltipText-${this._rootMesh.uniqueId}`);
    tooltipText.color = themePalette.text;
        tooltipText.fontSize = 24;
        tooltipText.textHorizontalAlignment = TextBlock.HORIZONTAL_ALIGNMENT_CENTER;
        tooltipText.textVerticalAlignment = TextBlock.VERTICAL_ALIGNMENT_CENTER;
        tooltipText.textWrapping = true;
        tooltipContainer.addControl(tooltipText);
        this._buttonTooltipText = tooltipText;

        const arButton = Button.CreateSimpleButton(`ARButton-${this._rootMesh.uniqueId}`, 'AR OFF');
        arButton.width = 0.92;
        arButton.height = 0.9;
        arButton.thickness = themePalette.buttonThickness;
        arButton.cornerRadius = themePalette.buttonCornerRadius;
        arButton.fontSize = 31;
        arButton.fontWeight = 'bold';
        arButton.color = themePalette.buttonColor;
        arButton.background = themePalette.buttonBackground;
        arButton.shadowColor = themePalette.buttonShadowColor;
        arButton.shadowBlur = themePalette.buttonShadowBlur;
        arButton.shadowOffsetY = themePalette.buttonShadowOffsetY;
        buttonRow.addControl(arButton, 0, 0);
        this._arToggleButton = arButton;

        const rootModeButton = Button.CreateSimpleButton(`RootGrabButton-${this._rootMesh.uniqueId}`, '✋\nMove');
        rootModeButton.width = 0.92;
        rootModeButton.height = 0.9;
        rootModeButton.thickness = themePalette.buttonThickness;
        rootModeButton.cornerRadius = themePalette.buttonCornerRadius;
        rootModeButton.fontSize = 24;
        rootModeButton.color = themePalette.buttonColor;
        rootModeButton.background = themePalette.buttonBackground;
        rootModeButton.shadowColor = themePalette.buttonShadowColor;
        rootModeButton.shadowBlur = themePalette.buttonShadowBlur;
        rootModeButton.shadowOffsetY = themePalette.buttonShadowOffsetY;
        buttonRow.addControl(rootModeButton, 0, 1);
        this._modeRootButton = rootModeButton;

        const partsModeButton = Button.CreateSimpleButton(`PartsGrabButton-${this._rootMesh.uniqueId}`, '🧩\nParts');
        partsModeButton.width = 0.92;
        partsModeButton.height = 0.9;
        partsModeButton.thickness = themePalette.buttonThickness;
        partsModeButton.cornerRadius = themePalette.buttonCornerRadius;
        partsModeButton.fontSize = 24;
        partsModeButton.color = themePalette.buttonColor;
        partsModeButton.background = themePalette.buttonBackground;
        partsModeButton.shadowColor = themePalette.buttonShadowColor;
        partsModeButton.shadowBlur = themePalette.buttonShadowBlur;
        partsModeButton.shadowOffsetY = themePalette.buttonShadowOffsetY;
        buttonRow.addControl(partsModeButton, 0, 2);
        this._modePartsButton = partsModeButton;

        const scaleButton = Button.CreateSimpleButton(`ScaleButton-${this._rootMesh.uniqueId}`, '↔\nScale');
        scaleButton.width = 0.92;
        scaleButton.height = 0.9;
        scaleButton.thickness = themePalette.buttonThickness;
        scaleButton.cornerRadius = themePalette.buttonCornerRadius;
        scaleButton.fontSize = 24;
        scaleButton.color = themePalette.buttonColor;
        scaleButton.background = themePalette.buttonBackground;
        scaleButton.shadowColor = themePalette.buttonShadowColor;
        scaleButton.shadowBlur = themePalette.buttonShadowBlur;
        scaleButton.shadowOffsetY = themePalette.buttonShadowOffsetY;
        buttonRow.addControl(scaleButton, 0, 3);
        this._scaleToggleButton = scaleButton;

        const explodeButton = Button.CreateSimpleButton(`ExplodeButton-${this._rootMesh.uniqueId}`, '💥\nExplode');
        explodeButton.width = 0.92;
        explodeButton.height = 0.9;
        explodeButton.thickness = themePalette.buttonThickness;
        explodeButton.cornerRadius = themePalette.buttonCornerRadius;
        explodeButton.fontSize = 24;
        explodeButton.color = themePalette.buttonColor;
        explodeButton.background = themePalette.buttonBackground;
        explodeButton.shadowColor = themePalette.buttonShadowColor;
        explodeButton.shadowBlur = themePalette.buttonShadowBlur;
        explodeButton.shadowOffsetY = themePalette.buttonShadowOffsetY;
        buttonRow.addControl(explodeButton, 0, 4);
        this._explodeToggleButton = explodeButton;

        this._wireButtonHint(arButton, 'Toggle AR passthrough');
        this._wireButtonHint(rootModeButton, 'Move whole model');
        this._wireButtonHint(partsModeButton, 'Grab individual parts');
        this._wireButtonHint(scaleButton, 'Enable two-hand scaling');
        this._wireButtonHint(explodeButton, 'Explode / collapse model');

        this._applyInteractionPanelTheme(this._activeTheme);

        arButton.onPointerUpObservable.add(async () => {
            const enabled = await controller.toggle(this._rootMesh);
            this._applyArButtonStyle(enabled);
            this._applyInteractionRules();
        });

        rootModeButton.onPointerUpObservable.add(() => {
            this._interactionMode = 'root';
            this._applyInteractionRules();
        });

        partsModeButton.onPointerUpObservable.add(() => {
            if (!this._isExploded) {
                return;
            }
            this._interactionMode = 'parts';
            this._applyInteractionRules();
        });

        scaleButton.onPointerUpObservable.add(() => {
            this._scaleEnabled = !this._scaleEnabled;
            this._applyInteractionRules();
        });

        explodeButton.onPointerUpObservable.add(() => {
            this._setExploded(!this._isExploded);
        });

        this._arStateUnsubscribe = controller.onStateChanged((enabled) => {
            this._applyArButtonStyle(enabled);
            this._applyInteractionRules();
        });

        this._arPlacementObserver = this._scene.onBeforeRenderObservable.add(() => {
            this._syncInteractionGroupActivation();
            this._updateArButtonPlacement();
        });
        this._setInteractionGroupVisibility(false);
        this._syncInteractionGroupActivation();
        this._updateArButtonPlacement();
    }

    private _applyInteractionPanelTheme(theme: UIPanelThemeValue): void {
        this._activeTheme = theme;
        const palette = getModelUIPalette(theme);

        if (this._interactionPanelContainer) {
            this._interactionPanelContainer.background = palette.panelBackground;
            this._interactionPanelContainer.color = palette.panelBorder;
            this._interactionPanelContainer.thickness = palette.panelBorderThickness;
            this._interactionPanelContainer.shadowColor = palette.panelShadowColor;
            this._interactionPanelContainer.shadowBlur = palette.panelShadowBlur;
            this._interactionPanelContainer.shadowOffsetY = palette.panelShadowOffsetY;
        }

        if (this._buttonTooltipContainer) {
            this._buttonTooltipContainer.background = palette.tooltipBackground;
            this._buttonTooltipContainer.color = palette.tooltipBorder;
            this._buttonTooltipContainer.shadowColor = palette.panelShadowColor;
        }

        if (this._buttonTooltipText) {
            this._buttonTooltipText.color = palette.text;
        }

        [
            this._arToggleButton,
            this._modeRootButton,
            this._modePartsButton,
            this._scaleToggleButton,
            this._explodeToggleButton,
        ].forEach((button) => {
            if (!button) {
                return;
            }

            button.thickness = palette.buttonThickness;
            button.cornerRadius = palette.buttonCornerRadius;
            button.color = palette.buttonColor;
            button.shadowColor = palette.buttonShadowColor;
            button.shadowBlur = palette.buttonShadowBlur;
            button.shadowOffsetY = palette.buttonShadowOffsetY;
        });

        const controller = (this._scene as any).arPassthroughController as ARPassthroughControllerLike | undefined;
        this._applyArButtonStyle(controller?.enabled ?? false);
        this._refreshInteractionButtonStyles();
    }

    private _setInteractionGroupVisibility(visible: boolean): void {
        if (!this._arToggleMesh) {
            return;
        }

        this._arToggleMesh.isVisible = visible;
        this._arToggleMesh.isPickable = visible;

        if (!visible && this._buttonTooltipContainer) {
            this._buttonTooltipContainer.isVisible = false;
        }
    }

    private _syncInteractionGroupActivation(): void {
        const attachedMesh = this._gizmoManager.attachedMesh;
        if (attachedMesh && attachedMesh.metadata?.editableObject instanceof Create3DModel) {
            Create3DModel._setActiveInteractionModel(attachedMesh.uniqueId);
        }

        const isActiveModel = Create3DModel._activeInteractionModelId === this._rootMesh.uniqueId;
        this._setInteractionGroupVisibility(isActiveModel);
    }

    private _updateArButtonPlacement(): void {
        if (!this._arToggleMesh || !this._arToggleMesh.isVisible) {
            return;
        }

        const camera = this._scene.activeCamera;
        if (!camera) {
            return;
        }

        const camPos = camera.globalPosition;
        const bounds = this._rootMesh.getHierarchyBoundingVectors(true);
        const center = bounds.min.add(bounds.max).scale(0.5);
        const extents = bounds.max.subtract(bounds.min);
        const halfExtents = extents.scale(0.5);

        // Horizontal direction from model center toward camera
        const toCamera = camPos.subtract(center);
        toCamera.y = 0;
        if (toCamera.lengthSquared() < 1e-4) {
            toCamera.set(0, 0, -1);
        }
        const toCamDir = toCamera.normalize();

        // Place at the bottom-front of the model: push the panel to the
        // front face of the bounding box toward the camera so it sits in
        // front, at the bottom edge.  Never let it drop below the model.
        const absDx = Math.abs(toCamDir.x);
        const absDz = Math.abs(toCamDir.z);
        const tx = absDx > 1e-4 ? halfExtents.x / absDx : Number.POSITIVE_INFINITY;
        const tz = absDz > 1e-4 ? halfExtents.z / absDz : Number.POSITIVE_INFINITY;
        const frontEdgeDist = Math.min(tx, tz);
        const frontPadding = Math.max(0.06, Math.min(halfExtents.x, halfExtents.z) * 0.18);

        // Y sits at the bottom of the bounding box, never below it
        const panelY = bounds.min.y;

        let targetPos = new Vector3(
            center.x + toCamDir.x * (frontEdgeDist + frontPadding),
            panelY,
            center.z + toCamDir.z * (frontEdgeDist + frontPadding),
        );

        // ── Viewport clamping ──────────────────────────────────────────
        // Guarantee the panel stays in front of the camera and inside the
        // view frustum in Desktop, VR, and AR modes.
        const camFwd = camera.getForwardRay(1).direction;
        const camToTarget = targetPos.subtract(camPos);
        const forwardDot = Vector3.Dot(camToTarget.normalize(), camFwd);

        if (forwardDot < 0.25) {
            // Panel is behind or at extreme periphery – reposition in
            // front of the camera so it remains accessible.
            const dist = Math.max(0.8, Math.min(camToTarget.length(), 4.0));
            targetPos = camPos.add(camFwd.scale(dist));
            // Push into the lower portion of the view so it does not
            // obscure the center of the scene, but never below the model.
            targetPos.y = Math.max(bounds.min.y, targetPos.y - dist * 0.32);
        } else {
            // Secondary check: project to viewport and clamp when the
            // panel would otherwise be partially off-screen.
            const engine = this._scene.getEngine();
            const vp = camera.viewport.toGlobal(
                engine.getRenderWidth(),
                engine.getRenderHeight(),
            );
            const proj = Vector3.Project(
                targetPos,
                Matrix.Identity(),
                this._scene.getTransformMatrix(),
                vp,
            );

            const margin = 0.10;
            const xMin = vp.x + vp.width * margin;
            const xMax = vp.x + vp.width * (1 - margin);
            const yMin = vp.y + vp.height * margin;
            const yMax = vp.y + vp.height * (1 - margin);

            const clampedX = Math.max(xMin, Math.min(xMax, proj.x));
            const clampedY = Math.max(yMin, Math.min(yMax, proj.y));

            if (Math.abs(clampedX - proj.x) > 0.5 || Math.abs(clampedY - proj.y) > 0.5) {
                // Unproject the clamped screen-space position back to
                // world space, preserving the original depth.
                const source = new Vector3(
                    clampedX - vp.x,
                    clampedY - vp.y,
                    proj.z,
                );
                targetPos = Vector3.Unproject(
                    source,
                    vp.width,
                    vp.height,
                    Matrix.Identity(),
                    camera.getViewMatrix(),
                    camera.getProjectionMatrix(),
                );
            }
        }

        this._arToggleMesh.position.copyFrom(targetPos);

        // Billboard mode (set on the mesh) handles face-camera rotation
        // automatically in Desktop, VR, and AR.  We only manage scale.
        const distance = Vector3.Distance(camPos, targetPos);
        const buttonScale = Math.min(1.2, Math.max(0.3, distance * 0.22));
        this._arToggleMesh.scaling.set(buttonScale, buttonScale, buttonScale);
    }

    private _applyArButtonStyle(enabled: boolean): void {
        if (!this._arToggleButton) {
            return;
        }

        const palette = getModelUIPalette(this._activeTheme);

        this._arToggleButton.background = enabled ? palette.buttonActive : palette.buttonBackground;
        this._arToggleButton.color = enabled ? palette.buttonActiveColor : palette.buttonColor;
        this._arToggleButton.textBlock!.text = enabled ? 'AR ON' : 'AR OFF';
    }

    private _refreshInteractionButtonStyles(): void {
        const palette = getModelUIPalette(this._activeTheme);

        if (this._modeRootButton) {
            const active = this._interactionMode === 'root';
            this._modeRootButton.background = active ? palette.buttonActive : palette.buttonBackground;
            this._modeRootButton.color = active ? palette.buttonActiveColor : palette.buttonColor;
        }

        if (this._modePartsButton) {
            const active = this._interactionMode === 'parts' && this._isExploded;
            const disabled = !this._isExploded;
            this._modePartsButton.background = disabled
                ? palette.buttonDisabled
                : active
                    ? palette.buttonActive
                    : palette.buttonBackground;
            this._modePartsButton.color = active ? palette.buttonActiveColor : palette.buttonColor;
            this._modePartsButton.alpha = disabled ? 0.55 : 1;
        }

        if (this._scaleToggleButton) {
            const active = this._scaleEnabled;
            this._scaleToggleButton.background = active ? palette.buttonActive : palette.buttonBackground;
            this._scaleToggleButton.color = active ? palette.buttonActiveColor : palette.buttonColor;
        }

        if (this._explodeToggleButton) {
            const active = this._isExploded;
            this._explodeToggleButton.background = active ? palette.buttonActive : palette.buttonBackground;
            this._explodeToggleButton.color = active ? palette.buttonActiveColor : palette.buttonColor;
        }
    }

    private _wireButtonHint(button: Button, text: string): void {
        let longPressTimer: ReturnType<typeof setTimeout> | null = null;
        let shownFromLongPress = false;

        const showTooltip = () => {
            if (!this._buttonTooltipContainer || !this._buttonTooltipText) {
                return;
            }
            this._buttonTooltipText.text = text;
            this._buttonTooltipContainer.isVisible = true;
        };

        const hideTooltip = () => {
            if (!this._buttonTooltipContainer) {
                return;
            }
            this._buttonTooltipContainer.isVisible = false;
        };

        const clearLongPressTimer = () => {
            if (longPressTimer !== null) {
                clearTimeout(longPressTimer);
                longPressTimer = null;
            }
        };

        button.onPointerEnterObservable.add(() => {
            shownFromLongPress = false;
            showTooltip();
        });

        button.onPointerMoveObservable.add(() => {
            if (this._buttonTooltipContainer && !this._buttonTooltipContainer.isVisible) {
                showTooltip();
            }
        });

        button.onPointerDownObservable.add(() => {
            clearLongPressTimer();
            shownFromLongPress = false;
            longPressTimer = setTimeout(() => {
                shownFromLongPress = true;
                showTooltip();
                longPressTimer = null;
            }, MODEL_UI_LAYOUT.tooltipLongPressDelayMs);
        });

        button.onPointerOutObservable.add(() => {
            clearLongPressTimer();
            shownFromLongPress = false;
            hideTooltip();
        });

        button.onPointerUpObservable.add(() => {
            clearLongPressTimer();
            if (shownFromLongPress) {
                hideTooltip();
                shownFromLongPress = false;
            }
        });
    }

    private _setRootDragEnabled(enabled: boolean): void {
        if (!this._dragBehavior) {
            return;
        }

        if (enabled && !this._rootDragAttached) {
            this._rootMesh.addBehavior(this._dragBehavior);
            this._rootDragAttached = true;
        } else if (!enabled && this._rootDragAttached) {
            this._rootMesh.removeBehavior(this._dragBehavior);
            this._rootDragAttached = false;
        }

        this._rootMesh.isPickable = enabled;
    }

    private _initializeSubMeshStates(): void {
        this._disposeSubMeshDragBehaviors();
        this._subMeshStates.clear();

        const children = this._rootMesh.getChildMeshes();
        for (const mesh of children) {
            if (mesh === this._rootMesh || !mesh.isPickable) {
                continue;
            }

            this._subMeshStates.set(mesh.uniqueId, {
                mesh,
                baseLocalPosition: mesh.position.clone(),
                explodedLocalPosition: mesh.position.clone(),
                dragBehavior: null,
                dragEndObserver: null,
            });
        }
    }

    private _disposeSubMeshDragBehaviors(): void {
        this._subMeshStates.forEach((state) => {
            if (state.dragEndObserver && state.dragBehavior) {
                state.dragBehavior.onDragEndObservable.remove(state.dragEndObserver);
                state.dragEndObserver = null;
            }

            if (state.dragBehavior && !state.mesh.isDisposed()) {
                try {
                    state.mesh.removeBehavior(state.dragBehavior);
                } catch {
                    // ignore
                }
            }

            state.dragBehavior = null;
        });
    }

    private _setSubMeshGrabEnabled(enabled: boolean): void {
        this._subMeshStates.forEach((state) => {
            if (state.mesh.isDisposed()) {
                return;
            }

            if (enabled && !state.dragBehavior) {
                const dragBehavior = new SixDofDragBehavior();
                dragBehavior.rotateDraggedObject = false;
                dragBehavior.rotateAroundYOnly = false;
                dragBehavior.allowMultiPointer = false;
                dragBehavior.dragDeltaRatio = 1;
                dragBehavior.faceCameraOnDragStart = false;
                dragBehavior.rotateWithMotionController = false;

                const dragEndObserver = dragBehavior.onDragEndObservable.add(() => {
                    if (!this._isExploded) {
                        return;
                    }
                    this._animateMeshPosition(state.mesh, state.explodedLocalPosition, 20);
                });

                state.mesh.addBehavior(dragBehavior);
                state.dragBehavior = dragBehavior;
                state.dragEndObserver = dragEndObserver;
            }

            if (!enabled && state.dragBehavior) {
                if (state.dragEndObserver) {
                    state.dragBehavior.onDragEndObservable.remove(state.dragEndObserver);
                    state.dragEndObserver = null;
                }
                state.mesh.removeBehavior(state.dragBehavior);
                state.dragBehavior = null;
            }

            (state.mesh as any).isNearGrabbable = enabled;
        });
    }

    private _setExploded(exploded: boolean): void {
        if (this._isExploded === exploded) {
            return;
        }

        this._isExploded = exploded;
        if (exploded) {
            this._interactionMode = 'parts';
            this._computeExplodedTargets();
            this._subMeshStates.forEach((state) => {
                this._animateMeshPosition(state.mesh, state.explodedLocalPosition, 24);
            });
        } else {
            this._subMeshStates.forEach((state) => {
                this._animateMeshPosition(state.mesh, state.baseLocalPosition, 24);
            });
            this._interactionMode = 'root';
        }

        this._applyInteractionRules();
    }

    private _computeExplodedTargets(): void {
        const bounds = this._rootMesh.getHierarchyBoundingVectors(true);
        const center = bounds.min.add(bounds.max).scale(0.5);
        const bottomBoundaryY = bounds.min.y;
        const modelRadius = Vector3.Distance(bounds.min, bounds.max) * 0.5;
        const explodeDistance = Math.min(0.6, Math.max(0.1, modelRadius * 0.3));

        this._subMeshStates.forEach((state) => {
            if (state.mesh.isDisposed()) {
                return;
            }

            state.baseLocalPosition = state.mesh.position.clone();

            const absolutePosition = state.mesh.getAbsolutePosition();
            let direction = absolutePosition.subtract(center);
            if (direction.lengthSquared() < 0.0001) {
                direction = new Vector3(0, 1, 0);
            } else {
                direction.normalize();
            }

            const explodedAbsolutePosition = absolutePosition.add(direction.scale(explodeDistance));
            if (explodedAbsolutePosition.y < bottomBoundaryY) {
                explodedAbsolutePosition.y = bottomBoundaryY;
            }
            const parent = state.mesh.parent as TransformNode | null;
            if (parent) {
                const inverseParentWorld = Matrix.Invert(parent.getWorldMatrix());
                state.explodedLocalPosition = Vector3.TransformCoordinates(explodedAbsolutePosition, inverseParentWorld);
            } else {
                state.explodedLocalPosition = explodedAbsolutePosition;
            }
        });
    }

    private _animateMeshPosition(mesh: AbstractMesh, target: Vector3, frameCount: number): void {
        if (mesh.isDisposed()) {
            return;
        }

        const start = mesh.position.clone();
        if (start.equalsWithEpsilon(target, 0.0001)) {
            return;
        }

        const animation = new Animation(
            `mesh-explode-position-${mesh.uniqueId}`,
            'position',
            60,
            Animation.ANIMATIONTYPE_VECTOR3,
            Animation.ANIMATIONLOOPMODE_CONSTANT
        );

        animation.setKeys([
            { frame: 0, value: start },
            { frame: frameCount, value: target.clone() },
        ]);

        const easing = new CubicEase();
        easing.setEasingMode(EasingFunction.EASINGMODE_EASEINOUT);
        animation.setEasingFunction(easing);

        this._scene.beginDirectAnimation(mesh, [animation], 0, frameCount, false);
    }

    private _applyInteractionRules(): void {
        const rootMode = !this._isExploded || this._interactionMode === 'root';
        const partsMode = this._isExploded && this._interactionMode === 'parts';

        this._setRootDragEnabled(rootMode);
        this._setSubMeshGrabEnabled(partsMode);

        if (this._dragBehavior) {
            this._dragBehavior.allowMultiPointer = this._scaleEnabled;
        }

        (this._rootMesh as any).isNearGrabbable = rootMode;
        this._rootMesh.isPickable = rootMode;

        if (partsMode) {
            this._subMeshStates.forEach((state) => {
                if (!state.mesh.isDisposed()) {
                    state.mesh.isPickable = true;
                }
            });
        }

        if (!this._isExploded) {
            this._subMeshStates.forEach((state) => {
                if (!state.mesh.isDisposed()) {
                    state.mesh.position.copyFrom(state.baseLocalPosition);
                }
            });
        }

        this._refreshInteractionButtonStyles();
    }

    private _disposeInteractionButtonUI(): void {
        if (this._arStateUnsubscribe) {
            this._arStateUnsubscribe();
            this._arStateUnsubscribe = null;
        }

        if (this._arPlacementObserver) {
            this._scene.onBeforeRenderObservable.remove(this._arPlacementObserver);
            this._arPlacementObserver = null;
        }

        if (this._arToggleMeshUI) {
            this._arToggleMeshUI.dispose();
            this._arToggleMeshUI = null;
        }

        if (this._arToggleMesh) {
            this._arToggleMesh.dispose(false, true);
            this._arToggleMesh = null;
        }

        this._arToggleButton = null;
        this._modeRootButton = null;
        this._modePartsButton = null;
        this._scaleToggleButton = null;
        this._explodeToggleButton = null;
        this._interactionPanelContainer = null;
        this._buttonTooltipContainer = null;
        this._buttonTooltipText = null;
    }

    public onPropertyChanged(callback: (key: string, value: any) => void): () => void {
        this._propertyChangeCallbacks.push(callback);
        return () => {
            const index = this._propertyChangeCallbacks.indexOf(callback);
            if (index !== -1) {
                this._propertyChangeCallbacks.splice(index, 1);
            }
        };
    }

    public dispose(): void {
        this._rootMesh.dispose(false, true);
    }

    /**
     * Serialize to JSON for saving
     */
    public toJSON(): any {
        return {
            type: "3dmodel",
            modelUrl: this._modelUrl,
            position: {
                x: this._rootMesh.position.x,
                y: this._rootMesh.position.y,
                z: this._rootMesh.position.z,
            },
            rotation: {
                x: this._rootMesh.rotation.x,
                y: this._rootMesh.rotation.y,
                z: this._rootMesh.rotation.z,
            },
            scaling: {
                x: this._rootMesh.scaling.x,
                y: this._rootMesh.scaling.y,
                z: this._rootMesh.scaling.z,
            },
        };
    }

    /**
     * Deserialize from JSON
     */
    public static async fromJSON(data: any, gizmoManager: GizmoManager, scene: Scene, parent?: TransformNode): Promise<Create3DModel> {
        const instance = await Create3DModel.create(data.modelUrl, gizmoManager, scene, parent);
        
        if (data.position) {
            instance._rootMesh.position = new Vector3(data.position.x, data.position.y, data.position.z);
        }
        if (data.rotation) {
            instance._rootMesh.rotation = new Vector3(data.rotation.x, data.rotation.y, data.rotation.z);
        }
        if (data.scaling) {
            instance._rootMesh.scaling = new Vector3(data.scaling.x, data.scaling.y, data.scaling.z);
        }
        
        return instance;
    }
}
