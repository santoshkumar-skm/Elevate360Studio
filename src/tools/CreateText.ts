import { Color4, GizmoManager, Mesh, MeshBuilder, Scene, SixDofDragBehavior, TransformNode, Vector3, type Observer } from '@babylonjs/core';
import { AdvancedDynamicTexture, Button, InputText, Rectangle, TextBlock } from '@babylonjs/gui';
import { VirtualKeyboardManager } from '../ui/VirtualKeyboardManager';
import type { IEditableObject, PropertyMetadata } from '../ui/PropertyMetadata';
import { PropertyType } from '../ui/PropertyMetadata';
import { FrostedGlassPanel } from '../ui/FrostedGlassPanel.ts';
import { getUIPanelPalette, UIPanelTheme, UIPanelThemeManager, type UIPanelTheme as UIPanelThemeValue } from '../ui/UIPanelTheme';

export interface CreateTextOptions {
    initialText?: string;
    width?: number;
    height?: number;
    keyboardManager?: VirtualKeyboardManager;
    parent?: TransformNode;
}

export class CreateText implements IEditableObject {
    private _mesh: Mesh;
    private _scene: Scene;
    private _panelWidth: number;
    private _panelHeight: number;
    private _adt: AdvancedDynamicTexture;
    private _input: InputText;
    private _display: TextBlock;
    private _editBtn: Button;
    private _saveBtn: Button;
    private _dragBehavior: SixDofDragBehavior | null = null;
    private _keyboardManager: VirtualKeyboardManager | undefined;
    private _frostedGlass: FrostedGlassPanel | null = null;
    private _backgroundRect: Rectangle | null = null;
    private _readabilityOverlay: Rectangle | null = null;
    private _sceneReadabilityObserver: Observer<Scene> | null = null;
    private _themeUnsubscribe: (() => void) | null = null;
    private _glassZoomUnsubscribe: (() => void) | null = null;
    private _blurSoftnessUnsubscribe: (() => void) | null = null;
    private _activeTheme: UIPanelThemeValue = UIPanelTheme.Dark;
    private _adaptiveTextColor = '#ffffff';
    private _useAdaptiveTextColor = true;
    private _propertyChangeCallbacks: ((key: string, value: any) => void)[] = [];

    public set position(position: Vector3) {
        this._mesh.position = position;
    }

    public get mesh() {
        return this._mesh;
    }

    public get adt() {
        return this._adt;
    }

    public get textDisplay() {
        return this._display;
    }

    private constructor(gizmoManager: GizmoManager, scene: Scene, options?: CreateTextOptions) {
        const width = options?.width ?? 1.2;
        this._keyboardManager = options?.keyboardManager;
        const height = options?.height ?? 0.6;
        this._scene = scene;
        this._panelWidth = width;
        this._panelHeight = height;
        this._activeTheme = UIPanelThemeManager.getTheme();

        // Create mesh
        this._mesh = MeshBuilder.CreatePlane("TextPanel", { width, height }, scene);
        this._mesh.isPickable = true;

        // Set parent if provided
        if (options?.parent) {
            this._mesh.parent = options.parent;
        }

        // Add drag behavior
        const sixDofDragBehavior = new SixDofDragBehavior();
        sixDofDragBehavior.rotateDraggedObject = true;
        sixDofDragBehavior.rotateAroundYOnly = true;
        sixDofDragBehavior.faceCameraOnDragStart = false;
        this._mesh.addBehavior(sixDofDragBehavior);
        this._dragBehavior = sixDofDragBehavior;

        // Make mesh attachable to gizmo manager
        gizmoManager.attachableMeshes?.push(this._mesh);

        // Store metadata for serialization
        this._mesh.metadata = {
            adt: null,
            textDisplay: null,
            editableObject: this, // Store reference to this object
        };

        // Keep panel in the default render group so transparent sorting can
        // correctly blend against other transparent scene content (e.g. splats).
        this._mesh.renderingGroupId = 0;

        // Create GUI texture
        this._adt = AdvancedDynamicTexture.CreateForMesh(this._mesh, 2048, 1024);
        this._mesh.metadata.adt = this._adt;

        const palette = getUIPanelPalette(this._activeTheme);
        const usesFrostedGlass = palette.usesFrostedGlass;

        const bg = new Rectangle();
        bg.width = 1;
        bg.height = 1;
        bg.cornerRadius = 64;
        bg.thickness = usesFrostedGlass ? 0 : palette.panelThickness;
        bg.color = usesFrostedGlass ? 'rgba(0,0,0,0)' : palette.panelBorder;
        bg.background = usesFrostedGlass ? 'rgba(255,255,255,0.00)' : palette.panelBackground;
        bg.isVisible = !usesFrostedGlass;
        bg.zIndex = 0;
        this._adt.addControl(bg);
        this._backgroundRect = bg;

        // Readability layer that adapts to estimated background luminance.
        this._readabilityOverlay = new Rectangle();
        this._readabilityOverlay.width = 0.94;
        this._readabilityOverlay.height = 0.82;
        this._readabilityOverlay.cornerRadius = 56;
        this._readabilityOverlay.thickness = 0;
        this._readabilityOverlay.background = usesFrostedGlass ? 'rgba(0,0,0,0)' : palette.overlayBackground;
        this._readabilityOverlay.isVisible = !usesFrostedGlass;
        this._readabilityOverlay.zIndex = 1;
        this._adt.addControl(this._readabilityOverlay);

        // Text display
        this._display = new TextBlock();
        this._display.text = options?.initialText ?? "Tap Edit to modify text";
        this._adaptiveTextColor = palette.textPrimary;
        this._display.color = this._adaptiveTextColor;
        this._display.outlineWidth = 0;
        this._display.outlineColor = 'transparent';
        this._display.fontSize = 128;
        this._display.textWrapping = true;
        this._display.paddingTop = "10px";
        this._display.paddingLeft = "10px";
        this._display.paddingRight = "10px";
        this._display.paddingBottom = "60px";
        this._display.zIndex = 2;
        this._adt.addControl(this._display);
        this._mesh.metadata.textDisplay = this._display;

        // Input text (hidden by default)
        this._input = new InputText();
        this._input.width = 0.9;
        this._input.height = "128px";
        this._input.color = this._adaptiveTextColor;
        this._input.background = palette.inputBackground;
        this._input.thickness = 1;
        this._input.isVisible = false;
        this._input.text = this._display.text;
        this._input.paddingTop = "14px";
        this._input.fontSize = 72;
        this._input.zIndex = 2;
        this._adt.addControl(this._input);

        // Edit button
        this._editBtn = Button.CreateSimpleButton("editBtn", "Edit");
        this._editBtn.width = 0.28;
        this._editBtn.height = "140px";
        this._editBtn.cornerRadius = palette.buttonCornerRadius;
        this._editBtn.color = palette.accentButtonText;
        this._editBtn.background = palette.accentButtonBackground;
        this._editBtn.thickness = palette.accentButtonThickness;
        this._editBtn.horizontalAlignment = -1;
        this._editBtn.verticalAlignment = 1;
        this._editBtn.paddingLeft = 60;
        this._editBtn.paddingBottom = 60;
        this._editBtn.fontSize = 36;
        this._editBtn.zIndex = 3;
        this._editBtn.onPointerUpObservable.add(() => {
            this._input.isVisible = true;
            this._display.isVisible = false;
            this._editBtn.isVisible = false;
            
            // Connect keyboard when entering edit mode
            if (this._keyboardManager) {
                console.log("Connecting virtual keyboard to input");
                this._keyboardManager.connect(this._input);
            }
            
            // Focus the input to trigger keyboard appearance
            this._input.focus();
            this._saveBtn.isVisible = true;
        });
        this._adt.addControl(this._editBtn);

        // Save button
        this._saveBtn = Button.CreateSimpleButton("saveBtn", "Save");
        this._saveBtn.width = 0.28;
        this._saveBtn.height = "140px";
        this._saveBtn.cornerRadius = palette.buttonCornerRadius;
        this._saveBtn.color = palette.successButtonText;
        this._saveBtn.background = palette.successButtonBackground;
        this._saveBtn.thickness = palette.accentButtonThickness;
        this._saveBtn.horizontalAlignment = 1;
        this._saveBtn.verticalAlignment = 1;
        this._saveBtn.paddingBottom = 60;
        this._saveBtn.paddingRight = 60;
        this._saveBtn.fontSize = 36;
        this._saveBtn.zIndex = 3;
        this._saveBtn.isVisible = false;
        this._saveBtn.onPointerUpObservable.add(() => {
            this._display.text = this._input.text;
            this._input.isVisible = false;
            this._display.isVisible = true;
            this._saveBtn.isVisible = false;
            this._editBtn.isVisible = true;

            // Disconnect keyboard when exiting edit mode
            if (this._keyboardManager) {
                this._keyboardManager.disconnect();
            }
        });
        this._adt.addControl(this._saveBtn);

        this._applyAdaptiveReadability();
        this._sceneReadabilityObserver = scene.onBeforeRenderObservable.add(() => {
            this._applyAdaptiveReadability();
        });

        this._themeUnsubscribe = UIPanelThemeManager.subscribe((theme) => {
            this._applyPanelTheme(theme);
        });

        this._glassZoomUnsubscribe = UIPanelThemeManager.subscribeGlassZoom((zoom) => {
            if (this._frostedGlass) {
                this._frostedGlass.setBackgroundScale(zoom);
            }
        });

        this._blurSoftnessUnsubscribe = UIPanelThemeManager.subscribeBlurSoftness((softness) => {
            if (this._frostedGlass) {
                this._frostedGlass.setBlurSoftness(softness);
            }
        });

        // Clean up
        this._mesh.onDisposeObservable.add(() => {
            // Remove and detach behavior to avoid dangling references
            if (this._dragBehavior) {
                try {
                    this._mesh.removeBehavior(this._dragBehavior);
                } catch (e) {
                    // ignore if already removed
                }
                this._dragBehavior = null;
            }

            // Detach if currently attached
            if (gizmoManager.attachedMesh === this._mesh) {
                gizmoManager.attachToMesh(null);
            }
            const index = gizmoManager.attachableMeshes?.indexOf(this._mesh);
            if (index !== undefined && index !== -1) {
                gizmoManager.attachableMeshes?.splice(index, 1);
            }

            if (this._sceneReadabilityObserver) {
                scene.onBeforeRenderObservable.remove(this._sceneReadabilityObserver);
                this._sceneReadabilityObserver = null;
            }

            if (this._themeUnsubscribe) {
                this._themeUnsubscribe();
                this._themeUnsubscribe = null;
            }

            if (this._glassZoomUnsubscribe) {
                this._glassZoomUnsubscribe();
                this._glassZoomUnsubscribe = null;
            }

            if (this._blurSoftnessUnsubscribe) {
                this._blurSoftnessUnsubscribe();
                this._blurSoftnessUnsubscribe = null;
            }

            this._disposeFrostedGlass();
            this._adt.dispose();
        });
    }

    /**
     * Dispose the text panel
     */
    public dispose(): void {
        if (this._sceneReadabilityObserver) {
            this._scene.onBeforeRenderObservable.remove(this._sceneReadabilityObserver);
            this._sceneReadabilityObserver = null;
        }

        if (this._themeUnsubscribe) {
            this._themeUnsubscribe();
            this._themeUnsubscribe = null;
        }

        if (this._glassZoomUnsubscribe) {
            this._glassZoomUnsubscribe();
            this._glassZoomUnsubscribe = null;
        }

        if (this._blurSoftnessUnsubscribe) {
            this._blurSoftnessUnsubscribe();
            this._blurSoftnessUnsubscribe = null;
        }

        this.mesh.dispose(false, true);
    }

    public static async create(gizmoManager: GizmoManager, scene: Scene, options?: CreateTextOptions): Promise<CreateText> {
        // Create instance
        const instance = new CreateText(gizmoManager, scene, options);

        instance._mesh.position = new Vector3(0, 0, 0);

        return instance;
    }

    // IEditableObject implementation
    public getEditableProperties(): PropertyMetadata[] {
        return [
            {
                name: "Text",
                key: "text",
                type: PropertyType.String,
            },
            {
                name: "Font Size",
                key: "fontSize",
                type: PropertyType.Slider,
                min: 32,
                max: 256,
                step: 8,
            },
            {
                name: "Text Color",
                key: "color",
                type: PropertyType.String,
            },
        ];
    }

    public getPropertyValue(key: string): any {
        switch (key) {
            case "text":
                return this._display.text;
            case "fontSize":
                // Parse fontSize to number, removing 'px' if present
                const fontSize = this._display.fontSize;
                return typeof fontSize === 'string' ? parseFloat(fontSize) : fontSize;
            case "color":
                return this._display.color;
            default:
                return undefined;
        }
    }

    public hasExplicitTextColor(): boolean {
        return !this._useAdaptiveTextColor;
    }

    public setPropertyValue(key: string, value: any): void {
        switch (key) {
            case "text":
                this._display.text = value;
                this._input.text = value;
                this._notifyPropertyChanged(key, value);
                break;
            case "fontSize":
                this._display.fontSize = value;
                this._notifyPropertyChanged(key, value);
                break;
            case "color":
                this._display.color = value;
                this._input.color = value;
                this._useAdaptiveTextColor = false;
                this._notifyPropertyChanged(key, value);
                break;
        }
    }

    public onPropertyChanged(callback: (key: string, value: any) => void): () => void {
        this._propertyChangeCallbacks.push(callback);
        return () => {
            const index = this._propertyChangeCallbacks.indexOf(callback);
            if (index > -1) {
                this._propertyChangeCallbacks.splice(index, 1);
            }
        };
    }

    private _notifyPropertyChanged(key: string, value: any): void {
        for (const callback of this._propertyChangeCallbacks) {
            callback(key, value);
        }
    }

    private _ensureFrostedGlass(): FrostedGlassPanel {
        if (this._frostedGlass) {
            return this._frostedGlass;
        }

        const glassStyle = getUIPanelPalette(UIPanelTheme.Transparent).frostedGlass;
        const frostedGlass = FrostedGlassPanel.create(this._scene, {
            width: this._panelWidth,
            height: this._panelHeight,
            tint: new Color4(glassStyle!.tint.r, glassStyle!.tint.g, glassStyle!.tint.b, glassStyle!.tint.a),
            cornerRadius: 0.05,
            noiseAmount: glassStyle!.noiseAmount,
            downsample: 3,
            backgroundScale: UIPanelThemeManager.getGlassZoom(),
            blurSoftness: UIPanelThemeManager.getBlurSoftness(),
            highlightStrength: glassStyle!.highlightStrength,
            borderStrength: glassStyle!.borderStrength,
            innerGlowStrength: glassStyle!.innerGlowStrength,
            shadowStrength: glassStyle!.shadowStrength,
            readabilityStrength: glassStyle!.readabilityStrength,
        });
        frostedGlass.mesh.parent = this._mesh;
        // Plane front faces toward -Z in Babylon, so positive local Z keeps glass behind GUI.
        frostedGlass.mesh.position.z = 0.004;
        frostedGlass.setRenderingGroupId(this._mesh.renderingGroupId);
        this._frostedGlass = frostedGlass;
        return frostedGlass;
    }

    private _disposeFrostedGlass(): void {
        if (!this._frostedGlass) {
            return;
        }

        this._frostedGlass.dispose();
        this._frostedGlass = null;
    }

    private _applyPanelTheme(theme: UIPanelThemeValue): void {
        this._activeTheme = theme;
        const palette = getUIPanelPalette(theme);
        const usesFrostedGlass = palette.usesFrostedGlass;

        if (!this._backgroundRect || !this._readabilityOverlay) {
            return;
        }

        this._backgroundRect.color = usesFrostedGlass ? 'rgba(0,0,0,0)' : palette.panelBorder;
        this._backgroundRect.thickness = usesFrostedGlass ? 0 : palette.panelThickness;
        this._backgroundRect.background = usesFrostedGlass ? 'rgba(255,255,255,0.00)' : palette.panelBackground;
        this._backgroundRect.isVisible = !usesFrostedGlass;
        this._editBtn.background = palette.accentButtonBackground;
        this._editBtn.color = palette.accentButtonText;
        this._editBtn.thickness = palette.accentButtonThickness;
        this._editBtn.cornerRadius = palette.buttonCornerRadius;
        this._saveBtn.background = palette.successButtonBackground;
        this._saveBtn.color = palette.successButtonText;
        this._saveBtn.thickness = palette.accentButtonThickness;
        this._saveBtn.cornerRadius = palette.buttonCornerRadius;

        if (this._readabilityOverlay) {
            this._readabilityOverlay.background = usesFrostedGlass ? 'rgba(0,0,0,0)' : palette.overlayBackground;
            this._readabilityOverlay.isVisible = !usesFrostedGlass;
        }

        if (usesFrostedGlass && palette.frostedGlass) {
            const frostedGlass = this._ensureFrostedGlass();
            frostedGlass.setTint(new Color4(
                palette.frostedGlass.tint.r,
                palette.frostedGlass.tint.g,
                palette.frostedGlass.tint.b,
                palette.frostedGlass.tint.a,
            ));
            frostedGlass.setBackgroundScale(UIPanelThemeManager.getGlassZoom());
            frostedGlass.setBlurSoftness(UIPanelThemeManager.getBlurSoftness());
            frostedGlass.setNoiseAmount(palette.frostedGlass.noiseAmount);
            frostedGlass.setBorderStrength(palette.frostedGlass.borderStrength);
            frostedGlass.setInnerGlowStrength(palette.frostedGlass.innerGlowStrength);
            frostedGlass.setHighlightStrength(palette.frostedGlass.highlightStrength);
            frostedGlass.setShadowStrength(palette.frostedGlass.shadowStrength);
            frostedGlass.setReadabilityStrength(palette.frostedGlass.readabilityStrength);
        } else {
            this._disposeFrostedGlass();
        }

        this._applyAdaptiveReadability();
    }

    private _applyAdaptiveReadability(): void {
        if (!this._readabilityOverlay) {
            return;
        }

        const palette = getUIPanelPalette(this._activeTheme);
        const usesFrostedGlass = palette.usesFrostedGlass;

        this._readabilityOverlay.background = usesFrostedGlass ? 'rgba(0,0,0,0)' : palette.overlayBackground;
        this._input.background = palette.inputBackground;

        if (!this._useAdaptiveTextColor) {
            return;
        }

        const nextTextColor = this._activeTheme === UIPanelTheme.Transparent && this._frostedGlass
            ? this._frostedGlass.getRecommendedTextColor()
            : palette.textPrimary;

        if (nextTextColor === this._adaptiveTextColor) {
            return;
        }

        this._adaptiveTextColor = nextTextColor;
        this._display.color = nextTextColor;
        this._input.color = nextTextColor;
        this._display.outlineWidth = 0;
        this._display.outlineColor = 'transparent';
    }
}
