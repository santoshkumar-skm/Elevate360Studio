import type { GizmoManager, Mesh, Scene, TransformNode } from '@babylonjs/core';
import { Color4, MeshBuilder, SixDofDragBehavior, Vector3 } from '@babylonjs/core';
import { AdvancedDynamicTexture, Button, Control, Rectangle, StackPanel, TextBlock } from '@babylonjs/gui';
import type { IEditableObject, PropertyMetadata } from '../ui/PropertyMetadata';
import { PropertyType } from '../ui/PropertyMetadata';
import { FrostedGlassPanel } from '../ui/FrostedGlassPanel.ts';
import { getUIPanelPalette, UIPanelTheme, UIPanelThemeManager, type UIPanelTheme as UIPanelThemeValue } from '../ui/UIPanelTheme';

export interface NavigationOption {
    label: string;
    targetSceneId: string;
}

export interface NavigationPanelConfig {
    title?: string;
    question?: string;
    options: NavigationOption[];
    width?: number;
    height?: number;
    parent?: TransformNode;
}

type NavigationLayoutMetrics = {
    panelHeight: number;
    titleHeightPx: string;
    questionHeightPx: string;
    buttonHeightPx: string;
    buttonFontSize: number;
    buttonSpacing: number;
    mainSpacing: number;
    buttonPaddingPx: string;
};

export class CreateNavigationPanel implements IEditableObject {
    private static readonly TRANSPARENT_TEXT_SIZE_DELTA = 2;

    public mesh: Mesh;
    private adt: AdvancedDynamicTexture;
    private config: NavigationPanelConfig;
    private onNavigateCallback?: (targetSceneId: string) => void;
    private _propertyChangeCallbacks: ((key: string, value: any) => void)[] = [];
    private _dragBehavior: SixDofDragBehavior | null = null;
    private _gizmoManager: GizmoManager;
    private titleTextBlock?: TextBlock;
    private questionTextBlock?: TextBlock;
    private buttonContainer?: StackPanel;
    private _lastNotifiedWidth: number = 1;
    private _lastNotifiedHeight: number = 1;
    private _optionButtons: Map<string, Button> = new Map(); // Store button references
    private _backgroundRect: Rectangle | null = null;
    private _readabilityOverlay: Rectangle | null = null;
    private _frostedGlass: FrostedGlassPanel | null = null;
    private _themeUnsubscribe: (() => void) | null = null;
    private _glassZoomUnsubscribe: (() => void) | null = null;
    private _blurSoftnessUnsubscribe: (() => void) | null = null;
    private _activeTheme: UIPanelThemeValue = UIPanelTheme.Dark;
    private _panelWidth = 1;
    private _panelHeight = 1;
    private _layoutMetrics: NavigationLayoutMetrics = {
        panelHeight: 0.9,
        titleHeightPx: '56px',
        questionHeightPx: '72px',
        buttonHeightPx: '80px',
        buttonFontSize: 32,
        buttonSpacing: 14,
        mainSpacing: 18,
        buttonPaddingPx: '8px',
    };

    private static _computeLayoutMetrics(optionCount: number, hasTitle: boolean, hasQuestion: boolean): NavigationLayoutMetrics {
        const safeOptionCount = Math.max(1, optionCount);
        const compressed = Math.min(Math.max(safeOptionCount - 4, 0), 8);

        const buttonHeightWorld = 0.15 - (compressed * 0.0065);
        const buttonSpacingWorld = 0.028 - (compressed * 0.0015);
        const titleHeightWorld = hasTitle ? 0.14 : 0;
        const questionHeightWorld = hasQuestion ? 0.16 : 0;
        const headerGapWorld = (hasTitle || hasQuestion) ? 0.01 : 0.005;
        const verticalPaddingWorld = 0.02;
        const panelHeight = Math.max(
            0.4,
            Math.min(
                2.4,
                titleHeightWorld
                + questionHeightWorld
                + headerGapWorld
                + (safeOptionCount * buttonHeightWorld)
                + (Math.max(0, safeOptionCount - 1) * buttonSpacingWorld)
                + verticalPaddingWorld,
            ),
        );

        const buttonHeightPx = Math.max(48, Math.round(72 - (compressed * 3.5)));
        const buttonFontSize = Math.max(18, Math.round(28 - (compressed * 1.2)));
        const buttonSpacing = Math.max(2, Math.round(4 - (compressed * 0.5)));
        const mainSpacing = Math.max(1, Math.round(2 - (compressed * 0.2)));
        const buttonPaddingPx = Math.max(1, Math.round(2 - (compressed * 0.2)));

        return {
            panelHeight,
            titleHeightPx: hasTitle ? `${Math.max(48, Math.round(66 - compressed))}px` : '0px',
            questionHeightPx: hasQuestion ? `${Math.max(56, Math.round(82 - (compressed * 1.2)))}px` : '0px',
            buttonHeightPx: `${buttonHeightPx}px`,
            buttonFontSize,
            buttonSpacing,
            mainSpacing,
            buttonPaddingPx: `${buttonPaddingPx}px`,
        };
    }

    private constructor(
        mesh: Mesh,
        adt: AdvancedDynamicTexture,
        config: NavigationPanelConfig,
        gizmoManager: GizmoManager
    ) {
        this.mesh = mesh;
        this.adt = adt;
        this.config = config;
        this._gizmoManager = gizmoManager;
    }

    /**
     * Create a navigation panel with buttons or options
     */
    public static async create(
        gizmoManager: GizmoManager,
        scene: Scene,
        config: NavigationPanelConfig
    ): Promise<CreateNavigationPanel> {
        const width = config.width || 1.0;
        const layout = CreateNavigationPanel._computeLayoutMetrics(
            config.options.length,
            !!config.title,
            !!config.question,
        );
        const height = config.height ?? layout.panelHeight;

        // Create simple plane mesh - rounded corners handled by GUI
        const mesh = MeshBuilder.CreatePlane('NavigationPanel', {
            width,
            height,
        }, scene);
        // Keep panel in the default render group so transparent sorting can
        // correctly blend against other transparent scene content (e.g. splats).
        mesh.renderingGroupId = 0;

        mesh.position = new Vector3(0, 1.5, 3);
        
        if (config.parent) {
            mesh.parent = config.parent;
        }

        // Make it pickable and add to gizmo manager
        mesh.isPickable = true;
        if (gizmoManager.attachableMeshes) {
            gizmoManager.attachableMeshes.push(mesh);
        }

        // Add drag behavior
        const sixDofDragBehavior = new SixDofDragBehavior();
        sixDofDragBehavior.rotateDraggedObject = true;
        sixDofDragBehavior.rotateAroundYOnly = true;
        sixDofDragBehavior.faceCameraOnDragStart = false;
        mesh.addBehavior(sixDofDragBehavior);

        // Create GUI texture with aspect ratio matching the mesh
        const textureWidth = 1024;
        const textureHeight = Math.round((height / width) * textureWidth);
        const adt = AdvancedDynamicTexture.CreateForMesh(mesh, textureWidth, textureHeight, false);

        // Create instance first to store references
        const instance = new CreateNavigationPanel(mesh, adt, config, gizmoManager);
        instance._activeTheme = UIPanelThemeManager.getTheme();
        instance._panelWidth = width;
        instance._panelHeight = height;
        instance._layoutMetrics = layout;
        const palette = getUIPanelPalette(instance._activeTheme);
        const usesFrostedGlass = palette.usesFrostedGlass;

        // Create background
        const background = new Rectangle();
        background.width = 1;
        background.height = 1;
        background.background = usesFrostedGlass ? 'rgba(255,255,255,0.00)' : palette.panelBackground;
        background.color = usesFrostedGlass ? 'rgba(0,0,0,0)' : palette.panelBorder;
        background.thickness = usesFrostedGlass ? 0 : palette.panelThickness;
        background.cornerRadius = 40;
        background.shadowColor = usesFrostedGlass ? 'rgba(0,0,0,0)' : palette.panelShadowColor;
        background.shadowBlur = usesFrostedGlass ? 0 : palette.panelShadowBlur;
        background.shadowOffsetX = 0;
        background.shadowOffsetY = usesFrostedGlass ? 0 : palette.panelShadowOffsetY;
        background.isVisible = !usesFrostedGlass;
        background.zIndex = 0;
        adt.addControl(background);
        instance._backgroundRect = background;

        const readabilityOverlay = new Rectangle();
        readabilityOverlay.width = 0.94;
        readabilityOverlay.height = 0.88;
        readabilityOverlay.cornerRadius = 36;
        readabilityOverlay.thickness = 0;
        readabilityOverlay.background = usesFrostedGlass ? 'rgba(0,0,0,0)' : palette.overlayBackground;
        readabilityOverlay.isVisible = !usesFrostedGlass;
        readabilityOverlay.zIndex = 1;
        adt.addControl(readabilityOverlay);
        instance._readabilityOverlay = readabilityOverlay;

        // Create main container
        const mainPanel = new StackPanel();
        mainPanel.width = 0.95;
        mainPanel.height = 0.95;
        mainPanel.isVertical = true;
        mainPanel.spacing = layout.mainSpacing;
        mainPanel.paddingTop = '2px';
        mainPanel.paddingBottom = '2px';
        mainPanel.paddingLeft = '2px';
        mainPanel.paddingRight = '2px';
        mainPanel.zIndex = 2;
        adt.addControl(mainPanel);

        // Add title if provided
        if (config.title) {
            const titleText = new TextBlock();
            titleText.text = config.title;
            titleText.height = layout.titleHeightPx;
            titleText.fontSize = palette.usesFrostedGlass
                ? 48 + CreateNavigationPanel.TRANSPARENT_TEXT_SIZE_DELTA
                : 48;
            titleText.color = palette.textPrimary;
            titleText.fontWeight = 'bold';
            titleText.textWrapping = true;
            titleText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
            titleText.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
            titleText.outlineColor = palette.usesFrostedGlass ? 'transparent' : palette.textOutlineColor;
            titleText.outlineWidth = palette.usesFrostedGlass ? 0 : palette.textOutlineWidth;
            mainPanel.addControl(titleText);
            instance.titleTextBlock = titleText;
        }

        // Add question if provided
        if (config.question) {
            const questionText = new TextBlock();
            questionText.text = config.question;
            questionText.height = layout.questionHeightPx;
            questionText.fontSize = palette.usesFrostedGlass
                ? 36 + CreateNavigationPanel.TRANSPARENT_TEXT_SIZE_DELTA
                : 36;
            questionText.color = palette.textSecondary;
            questionText.textWrapping = true;
            questionText.paddingBottom = '8px';
            questionText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
            questionText.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
            questionText.outlineColor = palette.usesFrostedGlass ? 'transparent' : palette.textOutlineColor;
            questionText.outlineWidth = palette.usesFrostedGlass ? 0 : palette.textOutlineWidth;
            mainPanel.addControl(questionText);
            instance.questionTextBlock = questionText;
        }

        // Create button container
        const buttonContainer = new StackPanel();
        buttonContainer.width = 1;
        buttonContainer.isVertical = true;
        buttonContainer.spacing = layout.buttonSpacing;
        buttonContainer.adaptHeightToChildren = true;
        mainPanel.addControl(buttonContainer);
        instance.buttonContainer = buttonContainer;

        // Create buttons for each option
        instance._createButtons();

        instance._dragBehavior = sixDofDragBehavior;

        // Store config in metadata for serialization
        mesh.metadata = {
            ...mesh.metadata,
            navigationPanel: true,
            title: config.title,
            question: config.question,
            options: config.options,
            editableObject: instance, // Store reference to this object
        };

        // Clean up on dispose
        mesh.onDisposeObservable.add(() => {
            if (instance._themeUnsubscribe) {
                instance._themeUnsubscribe();
                instance._themeUnsubscribe = null;
            }

            if (instance._glassZoomUnsubscribe) {
                instance._glassZoomUnsubscribe();
                instance._glassZoomUnsubscribe = null;
            }

            if (instance._blurSoftnessUnsubscribe) {
                instance._blurSoftnessUnsubscribe();
                instance._blurSoftnessUnsubscribe = null;
            }

            // Remove and detach behavior to avoid dangling references
            if (instance._dragBehavior) {
                try {
                    mesh.removeBehavior(instance._dragBehavior);
                } catch (e) {
                    // ignore if already removed
                }
                instance._dragBehavior = null;
            }

            // Detach if currently attached
            if (gizmoManager.attachedMesh === mesh) {
                gizmoManager.attachToMesh(null);
            }
            const index = gizmoManager.attachableMeshes?.indexOf(mesh);
            if (index !== undefined && index !== -1) {
                gizmoManager.attachableMeshes?.splice(index, 1);
            }

            instance._disposeFrostedGlass();
            adt.dispose();
        });

        // Watch for scaling changes via gizmo to update UI
        mesh.onAfterWorldMatrixUpdateObservable.add(() => {
            // Only notify if values actually changed (throttle to prevent excessive updates)
            const currentWidth = mesh.scaling.x;
            const currentHeight = mesh.scaling.y;
            
            if (Math.abs(currentWidth - instance._lastNotifiedWidth) > 0.001) {
                instance._lastNotifiedWidth = currentWidth;
                instance._notifyPropertyChanged("width", currentWidth);
            }
            
            if (Math.abs(currentHeight - instance._lastNotifiedHeight) > 0.001) {
                instance._lastNotifiedHeight = currentHeight;
                instance._notifyPropertyChanged("height", currentHeight);
            }
        });

        instance._themeUnsubscribe = UIPanelThemeManager.subscribe((theme) => {
            instance._applyPanelTheme(theme);
        });

        instance._glassZoomUnsubscribe = UIPanelThemeManager.subscribeGlassZoom((zoom) => {
            if (instance._frostedGlass) {
                instance._frostedGlass.setBackgroundScale(zoom);
            }
        });

        instance._blurSoftnessUnsubscribe = UIPanelThemeManager.subscribeBlurSoftness((softness) => {
            if (instance._frostedGlass) {
                instance._frostedGlass.setBlurSoftness(softness);
            }
        });

        return instance;
    }

    /**
     * Set the navigation callback
     */
    public setOnNavigate(callback: (targetSceneId: string) => void): void {
        this.onNavigateCallback = callback;

        // Update all button click handlers using stored references
        this.config.options.forEach((option) => {
            const button = this._optionButtons.get(option.targetSceneId);
            if (button) {
                button.onPointerClickObservable.clear();
                button.onPointerClickObservable.add(() => {
                    this.onNavigateCallback?.(option.targetSceneId);
                });
            }
        });
    }

    /**
     * Dispose the navigation panel
     */
    public dispose(): void {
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
        this.adt.dispose();
        this.mesh.dispose(false, true);
    }

    /**
     * Update the navigation options
     */
    public updateOptions(options: NavigationOption[]): void {
        this.config.options = options;
        this._updateButtons();
        this._updateMetadata();
        this._notifyPropertyChanged('options', options);
    }

    // IEditableObject implementation
    public getEditableProperties(): PropertyMetadata[] {
        return [
            {
                name: "Title",
                key: "title",
                type: PropertyType.String,
            },
            {
                name: "Question",
                key: "question",
                type: PropertyType.String,
            },
            {
                name: "Navigation Options",
                key: "options",
                type: PropertyType.NavigationOptions,
            },
            {
                name: "Width",
                key: "width",
                type: PropertyType.Slider,
                min: 0.5,
                max: 5,
                step: 0.1,
            },
            {
                name: "Height",
                key: "height",
                type: PropertyType.Slider,
                min: 0.5,
                max: 5,
                step: 0.1,
            },
        ];
    }

    public getPropertyValue(key: string): any {
        switch (key) {
            case "title":
                return this.config.title || "";
            case "question":
                return this.config.question || "";
            case "options":
                return this.config.options || [];
            case "width":
                return this.mesh.scaling.x;
            case "height":
                return this.mesh.scaling.y;
            default:
                return undefined;
        }
    }

    public setPropertyValue(key: string, value: any): void {
        switch (key) {
            case "title":
                this.config.title = value;
                this._updateTitle(value);
                this._updateMetadata();
                this._notifyPropertyChanged(key, value);
                break;
            case "question":
                this.config.question = value;
                this._updateQuestion(value);
                this._updateMetadata();
                this._notifyPropertyChanged(key, value);
                break;
            case "options":
                this.config.options = value;
                this._updateButtons();
                this._updateMetadata();
                this._notifyPropertyChanged(key, value);
                break;
            case "width":
                this.mesh.scaling.x = value;
                this._notifyPropertyChanged(key, value);
                break;
            case "height":
                this.mesh.scaling.y = value;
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

    private _updateTitle(newTitle: string): void {
        if (this.titleTextBlock) {
            this.titleTextBlock.text = newTitle;
        }
    }

    private _updateQuestion(newQuestion: string): void {
        if (this.questionTextBlock) {
            this.questionTextBlock.text = newQuestion;
        }
    }

    private _updateMetadata(): void {
        this.mesh.metadata = {
            ...this.mesh.metadata,
            title: this.config.title,
            question: this.config.question,
            options: this.config.options,
        };
    }

    private _ensureFrostedGlass(): FrostedGlassPanel {
        if (this._frostedGlass && !this._frostedGlass.mesh.isDisposed()) {
            return this._frostedGlass;
        }

        this._frostedGlass = null;
        const glassStyle = getUIPanelPalette(UIPanelTheme.Transparent).frostedGlass;
        const frostedGlass = FrostedGlassPanel.create(this.mesh.getScene(), {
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
        frostedGlass.mesh.parent = this.mesh;
        frostedGlass.mesh.position.z = 0.004;
        frostedGlass.setRenderingGroupId(this.mesh.renderingGroupId);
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

    private _getThemeTextDelta(): number {
        return getUIPanelPalette(this._activeTheme).usesFrostedGlass
            ? CreateNavigationPanel.TRANSPARENT_TEXT_SIZE_DELTA
            : 0;
    }

    private _styleOptionButton(button: Button): void {
        const palette = getUIPanelPalette(this._activeTheme);
        const textDelta = palette.usesFrostedGlass ? CreateNavigationPanel.TRANSPARENT_TEXT_SIZE_DELTA : 0;
        button.color = palette.accentButtonText;
        button.background = palette.accentButtonBackground;
        button.fontSize = this._layoutMetrics.buttonFontSize + textDelta + 10;

        const buttonText = (button as any).textBlock as TextBlock | undefined;
        if (buttonText) {
            buttonText.outlineColor = palette.usesFrostedGlass ? 'transparent' : palette.textOutlineColor;
            buttonText.outlineWidth = palette.usesFrostedGlass ? 0 : Math.max(1, palette.textOutlineWidth - 1);
            buttonText.fontWeight = '700';
            buttonText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
            buttonText.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
            buttonText.textWrapping = true;
        }

        button.onPointerEnterObservable.clear();
        button.onPointerOutObservable.clear();

        button.onPointerEnterObservable.add(() => {
            button.background = palette.accentButtonHoverBackground;
        });
        button.onPointerOutObservable.add(() => {
            button.background = palette.accentButtonBackground;
        });
    }

    private _applyPanelTheme(theme: UIPanelThemeValue): void {
        this._activeTheme = theme;
        const palette = getUIPanelPalette(theme);
        const usesFrostedGlass = palette.usesFrostedGlass;

        if (this._backgroundRect) {
            this._backgroundRect.background = usesFrostedGlass ? 'rgba(255,255,255,0.00)' : palette.panelBackground;
            this._backgroundRect.color = usesFrostedGlass ? 'rgba(0,0,0,0)' : palette.panelBorder;
            this._backgroundRect.thickness = usesFrostedGlass ? 0 : palette.panelThickness;
            this._backgroundRect.shadowColor = usesFrostedGlass ? 'rgba(0,0,0,0)' : palette.panelShadowColor;
            this._backgroundRect.shadowBlur = usesFrostedGlass ? 0 : palette.panelShadowBlur;
            this._backgroundRect.shadowOffsetY = usesFrostedGlass ? 0 : palette.panelShadowOffsetY;
            this._backgroundRect.isVisible = !usesFrostedGlass;
        }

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

        if (this.titleTextBlock) {
            this.titleTextBlock.color = palette.textPrimary;
            this.titleTextBlock.fontSize = 58 + this._getThemeTextDelta();
            this.titleTextBlock.outlineColor = usesFrostedGlass ? 'transparent' : palette.textOutlineColor;
            this.titleTextBlock.outlineWidth = usesFrostedGlass ? 0 : palette.textOutlineWidth;
        }

        if (this.questionTextBlock) {
            this.questionTextBlock.color = palette.textSecondary;
            this.questionTextBlock.fontSize = 46 + this._getThemeTextDelta();
            this.questionTextBlock.outlineColor = usesFrostedGlass ? 'transparent' : palette.textOutlineColor;
            this.questionTextBlock.outlineWidth = usesFrostedGlass ? 0 : palette.textOutlineWidth;
        }

        this._optionButtons.forEach((button) => {
            this._styleOptionButton(button);
        });
    }

    private _createButtons(): void {
        if (!this.buttonContainer) return;

        // Clear button references
        this._optionButtons.clear();

        for (const option of this.config.options) {
            const button = Button.CreateSimpleButton(`btn_${option.targetSceneId}`, option.label);
            button.width = 0.95;
            button.height = this._layoutMetrics.buttonHeightPx;
            button.fontSize = this._layoutMetrics.buttonFontSize;
            button.cornerRadius = getUIPanelPalette(this._activeTheme).buttonCornerRadius;
            button.thickness = getUIPanelPalette(this._activeTheme).accentButtonThickness;
            button.hoverCursor = 'pointer';
            button.paddingTop = this._layoutMetrics.buttonPaddingPx;
            button.paddingBottom = this._layoutMetrics.buttonPaddingPx;
            button.paddingLeft = '8px';
            button.paddingRight = '8px';

            this._styleOptionButton(button);

            // Store button reference
            this._optionButtons.set(option.targetSceneId, button);

            // Click handler - will be set by setOnNavigate
            if (this.onNavigateCallback) {
                button.onPointerClickObservable.add(() => {
                    console.log(`Navigating to scene: ${option.targetSceneId}`);
                    this.onNavigateCallback?.(option.targetSceneId);
                });
            }

            this.buttonContainer.addControl(button);
        }
    }

    private _updateButtons(): void {
        if (!this.buttonContainer) return;

        // Clear existing buttons
        this.buttonContainer.clearControls();

        // Recreate buttons
        this._createButtons();
        
        // Update panel height based on number of options
        this._updatePanelHeight();
    }

    private _updatePanelHeight(): void {
        this._layoutMetrics = CreateNavigationPanel._computeLayoutMetrics(
            this.config.options.length,
            !!this.config.title,
            !!this.config.question,
        );
        const newHeight = this._layoutMetrics.panelHeight;
        
        // Update mesh height by recreating it with new dimensions
        const oldPosition = this.mesh.position.clone();
        const oldRotation = this.mesh.rotation.clone();
        const oldScaling = this.mesh.scaling.clone();
        const oldParent = this.mesh.parent;
        const scene = this.mesh.getScene();
        
        // Store the current texture and config
        const currentAdt = this.adt;
        
        // Check if currently attached to gizmo
        const wasAttached = this._gizmoManager.attachedMesh === this.mesh;
        
        // Clear dispose observable from old mesh to prevent cleanup
        this.mesh.onDisposeObservable.clear();
        
        // Remove old behavior from old mesh
        if (this._dragBehavior) {
            try {
                this.mesh.removeBehavior(this._dragBehavior);
            } catch (e) {
                // ignore if already removed
            }
        }
        
        // Create new mesh with updated height
        const width = this.config.width || 1.0;
        this._disposeFrostedGlass();
        this._panelWidth = width;
        this._panelHeight = newHeight;
        const newMesh = MeshBuilder.CreatePlane('NavigationPanel', {
            width,
            height: newHeight,
        }, scene);
        newMesh.renderingGroupId = 0;
        
        // Restore properties - preserve rotationQuaternion if set by drag behavior
        newMesh.position = oldPosition;
        if (this.mesh.rotationQuaternion) {
            newMesh.rotationQuaternion = this.mesh.rotationQuaternion.clone();
        } else {
            newMesh.rotation = oldRotation;
        }
        newMesh.scaling = oldScaling;
        newMesh.parent = oldParent;
        newMesh.isPickable = true;
        
        // Set metadata with editableObject reference
        newMesh.metadata = {
            navigationPanel: true,
            title: this.config.title,
            question: this.config.question,
            options: this.config.options,
            editableObject: this, // Important: reference to this object
        };
        
        // Create a new drag behavior for the new mesh (don't reuse old one)
        const newDragBehavior = new SixDofDragBehavior();
        newDragBehavior.rotateDraggedObject = true;
        newDragBehavior.rotateAroundYOnly = true;
        newDragBehavior.faceCameraOnDragStart = false;
        newMesh.addBehavior(newDragBehavior);
        this._dragBehavior = newDragBehavior;
        
        // Update gizmo manager references
        if (this._gizmoManager.attachableMeshes) {
            const index = this._gizmoManager.attachableMeshes.indexOf(this.mesh);
            if (index !== -1) {
                this._gizmoManager.attachableMeshes[index] = newMesh;
            }
        }
        
        // Setup dispose observable for new mesh
        newMesh.onDisposeObservable.add(() => {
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

            // Remove and detach behavior to avoid dangling references
            if (this._dragBehavior) {
                try {
                    newMesh.removeBehavior(this._dragBehavior);
                } catch (e) {
                    // ignore if already removed
                }
                this._dragBehavior = null;
            }

            // Detach if currently attached
            if (this._gizmoManager.attachedMesh === newMesh) {
                this._gizmoManager.attachToMesh(null);
            }
            const idx = this._gizmoManager.attachableMeshes?.indexOf(newMesh);
            if (idx !== undefined && idx !== -1) {
                this._gizmoManager.attachableMeshes?.splice(idx, 1);
            }

            this._disposeFrostedGlass();
            this.adt.dispose();
        });
        
        // Dispose old texture and mesh
        currentAdt.dispose();
        this.mesh.dispose();
        
        // Update reference to new mesh
        this.mesh = newMesh;
        
        // Create new texture for new mesh with aspect ratio matching the mesh
        const textureWidth = 1024;
        const textureHeight = Math.round((newHeight / width) * textureWidth);
        const newAdt = AdvancedDynamicTexture.CreateForMesh(newMesh, textureWidth, textureHeight, false);
        this.adt = newAdt;
        
        // Rebuild UI on new texture
        this._rebuildUI();
        
        // Watch for scaling changes via gizmo to update UI
        newMesh.onAfterWorldMatrixUpdateObservable.add(() => {
            // Only notify if values actually changed (throttle to prevent excessive updates)
            const currentWidth = newMesh.scaling.x;
            const currentHeight = newMesh.scaling.y;
            
            if (Math.abs(currentWidth - this._lastNotifiedWidth) > 0.001) {
                this._lastNotifiedWidth = currentWidth;
                this._notifyPropertyChanged("width", currentWidth);
            }
            
            if (Math.abs(currentHeight - this._lastNotifiedHeight) > 0.001) {
                this._lastNotifiedHeight = currentHeight;
                this._notifyPropertyChanged("height", currentHeight);
            }
        });
        
        // Reattach to gizmo if it was previously attached
        if (wasAttached) {
            // Small delay to ensure mesh is fully set up before reattaching
            setTimeout(() => {
                this._gizmoManager.attachToMesh(newMesh);
            }, 0);
        }
    }

    private _rebuildUI(): void {
        const palette = getUIPanelPalette(this._activeTheme);
        const usesFrostedGlass = palette.usesFrostedGlass;

        // Create background
        const background = new Rectangle();
        background.width = 1;
        background.height = 1;
        background.background = usesFrostedGlass ? 'rgba(255,255,255,0.00)' : palette.panelBackground;
        background.color = usesFrostedGlass ? 'rgba(0,0,0,0)' : palette.panelBorder;
        background.thickness = usesFrostedGlass ? 0 : palette.panelThickness;
        background.cornerRadius = 40;
        background.shadowColor = usesFrostedGlass ? 'rgba(0,0,0,0)' : palette.panelShadowColor;
        background.shadowBlur = usesFrostedGlass ? 0 : palette.panelShadowBlur;
        background.shadowOffsetX = 0;
        background.shadowOffsetY = usesFrostedGlass ? 0 : palette.panelShadowOffsetY;
        background.isVisible = !usesFrostedGlass;
        background.zIndex = 0;
        this.adt.addControl(background);
        this._backgroundRect = background;

        const readabilityOverlay = new Rectangle();
        readabilityOverlay.width = 0.94;
        readabilityOverlay.height = 0.88;
        readabilityOverlay.cornerRadius = 36;
        readabilityOverlay.thickness = 0;
        readabilityOverlay.background = usesFrostedGlass ? 'rgba(0,0,0,0)' : palette.overlayBackground;
        readabilityOverlay.isVisible = !usesFrostedGlass;
        readabilityOverlay.zIndex = 1;
        this.adt.addControl(readabilityOverlay);
        this._readabilityOverlay = readabilityOverlay;

        // Create main container
        const mainPanel = new StackPanel();
        mainPanel.width = 0.95;
        mainPanel.height = 0.95;
        mainPanel.isVertical = true;
        mainPanel.spacing = this._layoutMetrics.mainSpacing;
        mainPanel.paddingTop = '2px';
        mainPanel.paddingBottom = '2px';
        mainPanel.paddingLeft = '2px';
        mainPanel.paddingRight = '2px';
        mainPanel.zIndex = 2;
        this.adt.addControl(mainPanel);

        // Add title if provided
        if (this.config.title) {
            const titleText = new TextBlock();
            titleText.text = this.config.title;
            titleText.height = this._layoutMetrics.titleHeightPx;
            titleText.fontSize = palette.usesFrostedGlass
                ? 48 + CreateNavigationPanel.TRANSPARENT_TEXT_SIZE_DELTA
                : 48;
            titleText.color = palette.textPrimary;
            titleText.fontWeight = 'bold';
            titleText.textWrapping = true;
            titleText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
            titleText.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
            titleText.outlineColor = palette.usesFrostedGlass ? 'transparent' : palette.textOutlineColor;
            titleText.outlineWidth = palette.usesFrostedGlass ? 0 : palette.textOutlineWidth;
            mainPanel.addControl(titleText);
            this.titleTextBlock = titleText;
        }

        // Add question if provided
        if (this.config.question) {
            const questionText = new TextBlock();
            questionText.text = this.config.question;
            questionText.height = this._layoutMetrics.questionHeightPx;
            questionText.fontSize = palette.usesFrostedGlass
                ? 36 + CreateNavigationPanel.TRANSPARENT_TEXT_SIZE_DELTA
                : 36;
            questionText.color = palette.textSecondary;
            questionText.textWrapping = true;
            questionText.paddingBottom = '8px';
            questionText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
            questionText.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
            questionText.outlineColor = palette.usesFrostedGlass ? 'transparent' : palette.textOutlineColor;
            questionText.outlineWidth = palette.usesFrostedGlass ? 0 : palette.textOutlineWidth;
            mainPanel.addControl(questionText);
            this.questionTextBlock = questionText;
        }

        // Create button container
        const buttonContainer = new StackPanel();
        buttonContainer.width = 1;
        buttonContainer.isVertical = true;
        buttonContainer.spacing = this._layoutMetrics.buttonSpacing;
        buttonContainer.adaptHeightToChildren = true;
        mainPanel.addControl(buttonContainer);
        this.buttonContainer = buttonContainer;

        // Create buttons
        this._createButtons();
        this._applyPanelTheme(this._activeTheme);
    }
}
