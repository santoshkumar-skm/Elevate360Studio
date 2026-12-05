import { Scene, type AbstractMesh, type GizmoManager, type TransformNode, type Vector3 } from "@babylonjs/core";
import { AdvancedDynamicTexture, Button, Control, Grid, Image, InputText, Rectangle, ScrollViewer, Slider, StackPanel, TextBlock } from "@babylonjs/gui";

import type { CreateDome } from "../tools/CreateDome";
import { CreateImage } from "../tools/CreateImage";
import { CreateNavigationPanel } from "../tools/CreateNavigationPanel";
import { CreateText } from "../tools/CreateText";
import { CreateVideo } from "../tools/CreateVideo";
import { Create3DModel } from "../tools/Create3DModel";
import { CreateSplat } from "../tools/CreateSplat";
import type { SceneData, SceneManager } from "../tools/SceneManager";
import { SceneSerializer } from "../tools/SceneSerializer";
import "./DraggableButton";
import { PropertiesPanel } from "./PropertiesPanel";
import { isEditableObject } from "./PropertyMetadata";
import { isTransformLocked, suppressNextPanelClear } from "./TransformLock";
import { VirtualKeyboardManager } from "./VirtualKeyboardManager";
import type { IEditableObject, PropertyMetadata as PropMetadata } from "./PropertyMetadata";
import { PropertyType } from "./PropertyMetadata";
import { UIPanelThemeValues, normalizeUIPanelTheme } from "./UIPanelTheme";

/**
 * Composite object that combines scene metadata with dome properties
 */
class SceneAndDomeProperties implements IEditableObject {
    private sceneId: string;
    private sceneName: string;
    private sceneManager: SceneManager;
    private onUpdate: () => void;
    private dome: CreateDome | null;
    private _layoutCallbacks = new Set<() => void>();

    constructor(
        sceneId: string,
        sceneName: string,
        sceneManager: SceneManager,
        onUpdate: () => void,
        dome: CreateDome | null
    ) {
        this.sceneId = sceneId;
        this.sceneName = sceneName;
        this.sceneManager = sceneManager;
        this.onUpdate = onUpdate;
        this.dome = dome;
    }

    getEditableProperties(): PropMetadata[] {
        const properties: PropMetadata[] = [
            {
                name: "Scene ID",
                key: "sceneId",
                type: PropertyType.Copyable,
                readonly: true,
            },
            {
                name: "Scene Name",
                key: "sceneName",
                type: PropertyType.String,
                readonly: false,
            },
            {
                name: "UI Panel Theme",
                key: "uiPanelTheme",
                type: PropertyType.String,
                options: [...UIPanelThemeValues],
                readonly: false,
            },
        ];

        if (this.sceneManager.getCurrentSceneUIPanelTheme() === 'transparent') {
            properties.push({
                name: "Glass Zoom",
                key: "uiPanelGlassZoom",
                type: PropertyType.Slider,
                min: 0.1,
                max: 2.0,
                step: 0.05,
            });

            properties.push({
                name: "Blur Softness",
                key: "uiPanelBlurSoftness",
                type: PropertyType.Slider,
                min: 0.1,
                max: 2.0,
                step: 0.05,
            });
        }

        // Add dome properties if dome exists
        if (this.dome) {
            const domeProps = this.dome.getEditableProperties();
            properties.push(...domeProps);
        }

        return properties;
    }

    getPropertyValue(key: string): any {
        // Handle scene properties
        if (key === "sceneId") return this.sceneId;
        if (key === "sceneName") return this.sceneName;
        if (key === "uiPanelTheme") return this.sceneManager.getCurrentSceneUIPanelTheme();
        if (key === "uiPanelGlassZoom") return this.sceneManager.getCurrentSceneGlassZoom();
        if (key === "uiPanelBlurSoftness") return this.sceneManager.getCurrentSceneBlurSoftness();
        
        // Delegate to dome for dome properties
        if (this.dome) {
            return this.dome.getPropertyValue(key);
        }
        
        return undefined;
    }

    setPropertyValue(key: string, value: any): void {
        // Handle scene name update
        if (key === "sceneName" && typeof value === "string") {
            this.sceneName = value;
            // Update in scene manager
            if (this.sceneManager.updateSceneName(this.sceneId, value)) {
                // Trigger UI update (refresh scenes list)
                this.onUpdate();
            }
            return;
        }

        if (key === "uiPanelTheme" && typeof value === "string") {
            const nextTheme = normalizeUIPanelTheme(value);
            const currentTheme = this.sceneManager.getCurrentSceneUIPanelTheme();
            if (nextTheme === currentTheme) {
                return;
            }

            this.sceneManager.setCurrentSceneUIPanelTheme(nextTheme);

            // Notify using a stable snapshot so callback mutations do not recurse forever.
            const callbacks = Array.from(this._layoutCallbacks);
            callbacks.forEach((cb) => cb());
            return;
        }

        if (key === "uiPanelGlassZoom") {
            this.sceneManager.setCurrentSceneGlassZoom(Number(value));
            return;
        }

        if (key === "uiPanelBlurSoftness") {
            this.sceneManager.setCurrentSceneBlurSoftness(Number(value));
            return;
        }

        // Delegate to dome for dome properties
        if (this.dome) {
            this.dome.setPropertyValue(key, value);
        }
    }

    onPropertyChanged?(callback: (key: string, value: any) => void): () => void {
        // Delegate to dome if it has property change notifications
        if (this.dome && this.dome.onPropertyChanged) {
            return this.dome.onPropertyChanged(callback);
        }
        return () => {};
    }

    onLayoutChanged(callback: () => void): () => void {
        this._layoutCallbacks.add(callback);
        return () => { this._layoutCallbacks.delete(callback); };
    }
}

export class UIManager {
    private static readonly TOOLS_BUTTON_ORDER = [
        "ButtonHome",
        "ButtonAddText",
        "ButtonAddImage",
        "ButtonAddVideo",
        "ButtonAdd3DModel",
        "ButtonAddSplat",
        "ButtonAddLink",
        "ButtonSceneProperties",
    ] as const;

    private static readonly TOOLS_BUTTON_TOOLTIPS: Record<string, string> = {
        ButtonHome: "Return to workspace home",
        ButtonAddText: "Add a text panel",
        ButtonAddImage: "Add an image",
        ButtonAddVideo: "Add a video",
        ButtonAdd3DModel: "Add a 3D model",
        ButtonAddSplat: "Add a Gaussian splat",
        ButtonAddLink: "Add a navigation link",
        ButtonSceneProperties: "Open scene properties",
    };

    private static readonly TOOLS_COLORS = {
        actionBg: "#007F7FFF",
        actionHoverBg: "#00A0A0FF",
        actionPressedBg: "#006C6CFF",
        homeBg: "#2C3E50FF",
        homeHoverBg: "#38516BFF",
        homePressedBg: "#233548FF",
        border: "#C8EDF0FF",
        tooltipBg: "#1F3147FF",
        tooltipText: "#FFFFFFFF",
    };

    private static readonly BRAND = {
        panelBase: "#FFFFFFF2",
        panelElevated: "#FFFFFFFF",
        panelSoft: "#F5F6F8FF",
        panelBorder: "#D9DFE8FF",
        panelInset: "#F5F6F8FF",
        textPrimary: "#2C3E50FF",
        textMuted: "#9BA7BCFF",
        textOnAccent: "#FFFFFFFF",
        textOnDanger: "#FFFFFFFF",
        accent: "#00A0A0FF",
        accentHover: "#00B8B8FF",
        accentSoft: "#00A0A033",
        danger: "#E74F5CFF",
        dangerHover: "#F06672FF",
        tabActive: "#00A0A01F",
        tabIdle: "#F1F4F8FF",
        neutralHover: "#E8EEF5FF",
        tabHover: "#E2EAF3FF",
        focusRing: "#00A0A022",
        overlayScrim: "#2C3E50AA",
        shadowSoft: "#2C3E5033",
        topBar: "#FFFFFFF2",
        topBarSecondary: "#F5F6F8FF",
    };

    private static remapLegacyMainColor(color: string | undefined): string | null {
        if (!color) return null;
        const normalized = color.toUpperCase();
        const map: Record<string, string> = {
            "#000028FF": UIManager.BRAND.panelBase,
            "#0A0A3AFF": UIManager.BRAND.topBarSecondary,
            "#141450FF": UIManager.BRAND.topBar,
            "#FFFFFF1E": UIManager.BRAND.tabIdle,
            "#009999FF": UIManager.BRAND.accent,
            "#0099990A": "#00000000",
        };
        return map[normalized] ?? null;
    }

    public static keyboardManager: VirtualKeyboardManager | undefined;
    public static propertiesPanel: PropertiesPanel | undefined;
    private static sceneManager: SceneManager | null = null;
    private static scenesListPanel: StackPanel | null = null;
    private static scene: Scene | null = null;
    private static activeTab: 'storyboard' | 'scenes' | 'viewer' | null = null;
    private static tabButtons: Map<string, Button> = new Map();
    private static is360ViewerMode: boolean = false;
    private static toolsUI: AdvancedDynamicTexture | null = null;
    private static gizmoManager: GizmoManager | null = null;
    private static saveMenuPanel: Rectangle | null = null;
    private static nameInputPanel: Rectangle | null = null;
    private static mainUI: AdvancedDynamicTexture | null = null;

    /** Callbacks that reset each tools-bar button to its default visual state. */
    private static toolsButtonResetFns: (() => void)[] = [];
    /** Callbacks that reconcile tools-bar visual state (self-heal stale icon/background colors). */
    private static toolsButtonReconcileFns: (() => void)[] = [];
    /** Optional callback to hide tools tooltip during global pointer-leave resets. */
    private static hideToolsTooltipFn: (() => void) | null = null;
    /** Guard so we only attach one canvas-level pointerleave listener. */
    private static toolsCanvasPointerLeaveAttached = false;

    /** Tracks rendered scene list items so updateScenesList can do differential updates. */
    private static renderedSceneItems: Map<string, { container: Rectangle; domeUrl: string | undefined; name: string }> = new Map();
    /** Ordered list of scene IDs from last render, for detecting structural changes. */
    private static renderedSceneOrder: string[] = [];

    private static styleButton(button: Button, mode: 'accent' | 'neutral' | 'danger' | 'tab' = 'neutral'): void {
        const palette = UIManager.BRAND;
        const byMode = {
            accent: { bg: palette.accent, hover: palette.accentHover },
            neutral: { bg: palette.panelSoft, hover: palette.neutralHover },
            danger: { bg: palette.danger, hover: palette.dangerHover },
            tab: { bg: palette.tabIdle, hover: palette.tabHover },
        } as const;
        const colors = byMode[mode];

        button.cornerRadius = button.cornerRadius || 8;
        button.thickness = button.thickness > 0 ? button.thickness : 1;
        button.color = mode === 'danger' ? palette.textOnDanger : palette.textPrimary;
        button.background = colors.bg;
        button.paddingTop = button.paddingTop || "1px";
        button.paddingBottom = button.paddingBottom || "1px";
        if (button.textBlock) {
            button.textBlock.color = mode === 'accent' || mode === 'danger' ? palette.textOnAccent : palette.textPrimary;
        }

        if ((button as any)._brandHoverAttached) {
            return;
        }

        (button as any)._brandHoverAttached = true;
        button.onPointerEnterObservable.add(() => {
            button.background = colors.hover;
        });
        button.onPointerOutObservable.add(() => {
            if (mode === 'tab' && UIManager.activeTab) {
                const isActive =
                    (button.name === 'ButtonStoryboard' && UIManager.activeTab === 'storyboard') ||
                    (button.name === 'ButtonScenes' && UIManager.activeTab === 'scenes') ||
                    (button.name === 'Button360Viewer' && UIManager.activeTab === 'viewer');
                button.background = isActive ? UIManager.BRAND.tabActive : UIManager.BRAND.tabIdle;
                return;
            }
            button.background = colors.bg;
        });
    }

    private static readonly _toolButtonNames: ReadonlySet<string> = new Set(UIManager.TOOLS_BUTTON_ORDER);

    private static applyBrandSkin(root: Control): void {
        const palette = UIManager.BRAND;
        const visit = (control: Control) => {
            const controlName = control.name || '';

            if (control instanceof Rectangle) {
                const remappedBackground = UIManager.remapLegacyMainColor(control.background);
                if (remappedBackground !== null) {
                    control.background = remappedBackground;
                }

                if (controlName === 'RectanglePanelProperties' || controlName === 'RectanglePanelScenes') {
                    control.background = palette.panelBase;
                    control.color = palette.panelBorder;
                    control.thickness = 1;
                }

                if (/Panel|Dialog/.test(controlName) && !/Backdrop/i.test(controlName)) {
                    control.background = control.background === "#00000000" ? control.background : palette.panelElevated;
                    control.color = palette.panelBorder;
                }
            }

            if (control instanceof ScrollViewer) {
                control.barColor = palette.accentSoft;
                control.barBackground = "#00000000";
            }

            if (control instanceof Slider) {
                control.color = palette.accent;
                control.background = palette.panelInset;
                control.thumbColor = palette.accentHover;
            }

            if (control instanceof InputText) {
                control.color = palette.textPrimary;
                control.background = control.background && control.background !== "#00000000" ? control.background : palette.panelInset;
                control.focusedBackground = palette.focusRing;
            }

            if (control instanceof TextBlock) {
                if (!control.color || control.color === "white" || control.color === "#FFFFFF" || control.color === "#FFFFFFFF" || control.color === "") {
                    control.color = palette.textPrimary;
                }
                control.fontFamily = "Segoe UI";
            }

            if (control instanceof Button) {
                // Tool buttons are fully styled by tuneToolsPanelLayout;
                // skip them here to prevent conflicting colors/hover handlers.
                if (UIManager._toolButtonNames.has(controlName)) {
                    const children = (control as any).children as Control[] | undefined;
                    if (children) children.forEach(visit);
                    return;
                }

                const isDanger = /delete/i.test(controlName);
                const isTab = controlName === 'ButtonStoryboard' || controlName === 'ButtonScenes' || controlName === 'Button360Viewer';
                const isAccent = /Add|Save|Load|Share|SceneProperties|Duplicate/i.test(controlName);
                UIManager.styleButton(control, isDanger ? 'danger' : (isTab ? 'tab' : (isAccent ? 'accent' : 'neutral')));

                control.cornerRadius = isTab ? 10 : control.cornerRadius;
                control.thickness = control.thickness > 0 ? control.thickness : 1;
                control.color = (isAccent || isDanger) ? palette.textOnAccent : palette.textPrimary;
                control.shadowColor = palette.shadowSoft;
                control.shadowBlur = isTab ? 8 : 6;
                control.shadowOffsetY = 2;
                control.fontFamily = "Segoe UI";
                control.fontWeight = "700";
                if (control.textBlock) {
                    control.textBlock.color = control.color;
                    control.textBlock.fontFamily = "Segoe UI";
                    control.textBlock.fontWeight = "700";
                    control.textBlock.fontSize = "12px";
                    control.textBlock.top = "0px";
                }
            }

            const children = (control as any).children as Control[] | undefined;
            if (!children || children.length === 0) {
                return;
            }

            children.forEach(visit);
        };

        visit(root);
    }

    private static tuneMainPanelButtons(advGuiMain: AdvancedDynamicTexture): void {
        const setButton = (
            name: string,
            width: string,
            height: string,
            fontSize = "12px",
            cornerRadius = 10
        ) => {
            const control = advGuiMain.getControlByName(name);
            if (!(control instanceof Button)) return;

            control.width = width;
            control.height = height;
            control.cornerRadius = cornerRadius;
            control.thickness = 1;
            control.fontFamily = "Segoe UI";
            control.fontWeight = "700";
            control.paddingTop = "0px";
            control.paddingBottom = "0px";

            if (control.textBlock) {
                control.textBlock.fontFamily = "Segoe UI";
                control.textBlock.fontWeight = "700";
                control.textBlock.fontSize = fontSize;
                control.textBlock.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
                control.textBlock.top = "0px";
            }
        };

        const forceWhiteText = (name: string) => {
            const control = advGuiMain.getControlByName(name);
            if (!(control instanceof Button)) return;

            control.color = UIManager.BRAND.textOnAccent;
            if (control.textBlock) {
                control.textBlock.color = UIManager.BRAND.textOnAccent;
            }
        };

        const storyboardButton = advGuiMain.getControlByName("ButtonStoryboard");
        const tabStack = (storyboardButton as any)?.parent as StackPanel | undefined;
        if (tabStack instanceof StackPanel) {
            tabStack.width = "334px";
            tabStack.spacing = 10;
            tabStack.paddingLeft = "12px";
            tabStack.paddingRight = "12px";
        }

        const loadButton = advGuiMain.getControlByName("ButtonLoadWorkspace");
        const actionStack = (loadButton as any)?.parent as StackPanel | undefined;
        if (actionStack instanceof StackPanel) {
            actionStack.width = "392px";
            actionStack.spacing = 10;
            actionStack.paddingLeft = "12px";
            actionStack.paddingRight = "12px";
        }

        // Main tab buttons
        setButton("ButtonStoryboard", "98px", "34px", "12px", 10);
        setButton("ButtonScenes", "98px", "34px", "12px", 10);
        setButton("Button360Viewer", "98px", "34px", "12px", 10);

        // Primary action buttons
        setButton("ButtonLoadWorkspace", "128px", "34px", "12px", 10);
        setButton("ButtonSaveWorkspace", "128px", "34px", "12px", 10);
        setButton("ButtonShare", "104px", "34px", "12px", 10);

        // Ensure primary action labels stay white after all runtime skinning.
        forceWhiteText("ButtonLoadWorkspace");
        forceWhiteText("ButtonSaveWorkspace");
        forceWhiteText("ButtonShare");

        // Scene utility icon buttons
        setButton("ButtonAddScene", "30px", "30px", "12px", 8);
        setButton("ButtonDuplicateScene", "30px", "30px", "12px", 8);
    }

    private static tuneMainHeaderBranding(advGuiMain: AdvancedDynamicTexture): void {
        const images = advGuiMain.getControlsByType("Image") as Image[];
        const brandLogo = images.find((img) => img.source?.includes("studio.svg"));
        const appNameLogo = images.find((img) => img.source?.includes("studio.svg#product"));

        const brandContainer = (brandLogo as any)?.parent as StackPanel | undefined;
        if (!(brandContainer instanceof StackPanel)) {
            return;
        }

        if (brandLogo) {
            brandLogo.isVisible = false;
            brandLogo.width = "0px";
        }

        if (appNameLogo) {
            appNameLogo.isVisible = false;
            appNameLogo.width = "0px";
        }

        brandContainer.spacing = 12;
        brandContainer.height = "100%";
        brandContainer.paddingLeft = "12px";
        brandContainer.paddingRight = "12px";

        if (!advGuiMain.getControlByName("TextStudioBrand")) {
            const brandText = new TextBlock("TextStudioBrand");
            brandText.text = "Elevate360Studio";
            brandText.width = "200px";
            brandText.height = "24px";
            brandText.color = UIManager.BRAND.textPrimary;
            brandText.fontFamily = "Segoe UI";
            brandText.fontWeight = "700";
            brandText.fontSize = "22px";
            brandText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
            brandText.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
            brandContainer.addControl(brandText);
        }

        if (!advGuiMain.getControlByName("TextSpatialLearningPlatform")) {
            const productText = new TextBlock("TextSpatialLearningPlatform");
            productText.text = "Spatial Learning Platform";
            productText.width = "240px";
            productText.height = "22px";
            productText.color = UIManager.BRAND.textPrimary;
            productText.fontFamily = "Segoe UI";
            productText.fontWeight = "600";
            productText.fontSize = "16px";
            productText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
            productText.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
            brandContainer.addControl(productText);
        }
    }

    private static tuneScenesPanelBranding(advGuiMain: AdvancedDynamicTexture): void {
        const scenesPanel = advGuiMain.getControlByName("RectanglePanelScenes");
        if (scenesPanel instanceof Rectangle) {
            scenesPanel.background = UIManager.BRAND.panelBase;
            scenesPanel.thickness = 0;
            scenesPanel.color = "#00000000";
        }

        const titleScenes = advGuiMain.getControlByName("TitleScenes");
        if (titleScenes instanceof TextBlock) {
            titleScenes.color = UIManager.BRAND.textPrimary;
            titleScenes.fontSize = "13px";
            titleScenes.fontWeight = "800";
            titleScenes.paddingTop = "6px";
            titleScenes.paddingRight = "6px";
            titleScenes.paddingBottom = "6px";
            titleScenes.paddingLeft = "6px";
        }

        const scenesScroll = advGuiMain.getControlByName("ScrollViewerScenes");
        if (scenesScroll instanceof ScrollViewer) {
            scenesScroll.thickness = 0;
            scenesScroll.background = UIManager.BRAND.panelElevated;
            scenesScroll.barColor = UIManager.BRAND.panelBorder;
            scenesScroll.barBackground = "#00000000";
            scenesScroll.barSize = 4;
            scenesScroll.wheelPrecision = 0.12;
        }

        const scenesStack = advGuiMain.getControlByName("StackPanelContainerScenes");
        if (scenesStack instanceof StackPanel) {
            scenesStack.width = 0.985;
            scenesStack.spacing = 8;
            scenesStack.paddingTop = "0px";
            scenesStack.paddingBottom = "0px";
            scenesStack.paddingLeft = "0px";
            scenesStack.paddingRight = "0px";
        }
    }

    private static tuneToolsPanelLayout(advGuiTools: AdvancedDynamicTexture): Map<string, number> {
        const root = advGuiTools.rootContainer;
        const toolsPanel = advGuiTools.getControlByName("Rectangle");
        const toolsStack = advGuiTools.getControlByName("StackPanel");

        UIManager.toolsButtonResetFns = [];
        UIManager.toolsButtonReconcileFns = [];

        const scale = 1.25;
        const buttonSize = Math.round(64 * scale);
        const separatorWidth = Math.max(2, Math.round(2 * scale));
        const separatorHeight = Math.round(34 * scale);
        const spacing = Math.round(18 * scale);
        const paddingX = Math.round(28 * scale);
        const paddingY = Math.round(16 * scale);
        const tooltipHeight = Math.round(40 * scale);
        const tooltipGap = Math.round(10 * scale);
        const iconInset = Math.round(12 * scale);

        const toolButtonSet = new Set(UIManager.TOOLS_BUTTON_ORDER);
        const orderedRowControls: Control[] = [];

        if (toolsStack instanceof StackPanel) {
            toolsStack.isVertical = false;
            toolsStack.spacing = spacing;
            toolsStack.paddingLeft = `${paddingX}px`;
            toolsStack.paddingRight = `${paddingX}px`;
            toolsStack.paddingTop = `${paddingY}px`;
            toolsStack.paddingBottom = `${paddingY}px`;
            toolsStack.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
            toolsStack.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;

            for (const child of toolsStack.children as Control[]) {
                if (child instanceof Button && toolButtonSet.has(child.name as any)) {
                    const isHomeButton = child.name === "ButtonHome";
                    const baseBg = isHomeButton ? UIManager.TOOLS_COLORS.homeBg : UIManager.TOOLS_COLORS.actionBg;
                    const hoverBg = isHomeButton ? UIManager.TOOLS_COLORS.homeHoverBg : UIManager.TOOLS_COLORS.actionHoverBg;
                    const pressedBg = isHomeButton ? UIManager.TOOLS_COLORS.homePressedBg : UIManager.TOOLS_COLORS.actionPressedBg;

                    child.width = `${buttonSize}px`;
                    child.height = `${buttonSize}px`;
                    child.scaleX = 1;
                    child.scaleY = 1;
                    child.left = "0px";
                    child.top = "0px";
                    child.cornerRadius = Math.round(buttonSize * 0.25);
                    child.thickness = 2;
                    child.color = UIManager.TOOLS_COLORS.border;
                    child.background = baseBg;
                    child.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
                    child.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;

                    // Clear all pointer observables to remove generic brand hover
                    // handlers and any stale callbacks from a previous layout pass.
                    child.onPointerEnterObservable.clear();
                    child.onPointerOutObservable.clear();
                    child.onPointerDownObservable.clear();
                    child.onPointerUpObservable.clear();

                    // Find the Image child among this button's children
                    let icon: Image | null = null;
                    const buttonChildren = child.children as Control[] | undefined;
                    if (buttonChildren) {
                        for (const childControl of buttonChildren) {
                            if (childControl instanceof Image) {
                                icon = childControl;
                                break;
                            }
                        }
                    }

                    let currentVisualState: "default" | "hover" | "pressed" = "default";

                    const applyButtonVisualState = (state: "default" | "hover" | "pressed") => {
                        currentVisualState = state;

                        const targetBackground =
                            state === "pressed"
                                ? pressedBg
                                : state === "hover"
                                    ? hoverBg
                                    : baseBg;

                        if (child.background !== targetBackground) {
                            child.background = targetBackground;
                        }
                    };

                    // Configure icon layout
                    if (icon instanceof Image) {
                        icon.width = "100%";
                        icon.height = "100%";
                        icon.paddingLeft = `${iconInset}px`;
                        icon.paddingRight = `${iconInset}px`;
                        icon.paddingTop = `${iconInset}px`;
                        icon.paddingBottom = `${iconInset}px`;
                        icon.isHitTestVisible = false;
                        icon.isPointerBlocker = false;
                    }

                    UIManager.toolsButtonResetFns.push(() => applyButtonVisualState("default"));
                    UIManager.toolsButtonReconcileFns.push(() => {
                        const isPointerOver = Boolean((child as any)._isPointerOver);
                        const targetState: "default" | "hover" | "pressed" =
                            currentVisualState === "pressed"
                                ? "pressed"
                                : isPointerOver
                                    ? "hover"
                                    : "default";
                        if (targetState !== currentVisualState) {
                            applyButtonVisualState(targetState);
                            return;
                        }

                        // Also repair any out-of-band style mutation while preserving state.
                        applyButtonVisualState(currentVisualState);
                    });

                    child.onPointerEnterObservable.add(() => {
                        applyButtonVisualState("hover");
                    });
                    child.onPointerOutObservable.add(() => {
                        applyButtonVisualState("default");
                    });
                    child.onPointerDownObservable.add(() => {
                        applyButtonVisualState("pressed");
                    });
                    child.onPointerUpObservable.add(() => {
                        applyButtonVisualState("default");
                    });

                    orderedRowControls.push(child);
                    continue;
                }

                if (child instanceof TextBlock && child.name === "Textblock - Separator") {
                    child.width = `${separatorWidth}px`;
                    child.height = `${separatorHeight}px`;
                    child.text = "|";
                    child.color = UIManager.TOOLS_COLORS.border;
                    child.fontSize = `${separatorHeight}px`;
                    child.left = "0px";
                    child.top = "0px";
                    child.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
                    child.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
                    orderedRowControls.push(child);
                }
            }
        }

        const totalContentWidth = orderedRowControls.reduce((sum, control, index) => {
            const controlWidth = control instanceof TextBlock ? separatorWidth : buttonSize;
            const gap = index === 0 ? 0 : spacing;
            return sum + gap + controlWidth;
        }, 0);

        const panelWidth = Math.round(totalContentWidth + (paddingX * 2));
        const panelHeight = buttonSize + (paddingY * 2);
        const rootHeight = panelHeight + tooltipHeight + tooltipGap;

        if (toolsPanel instanceof Rectangle) {
            toolsPanel.width = `${panelWidth}px`;
            toolsPanel.height = `${panelHeight}px`;
            toolsPanel.cornerRadius = Math.round(panelHeight * 0.18);
            toolsPanel.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
            toolsPanel.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
            toolsPanel.clipChildren = false;
            toolsPanel.clipContent = false;
        }

        if (toolsStack instanceof StackPanel) {
            toolsStack.width = `${panelWidth}px`;
            toolsStack.height = `${panelHeight}px`;
            toolsStack.adaptWidthToChildren = false;
            toolsStack.adaptHeightToChildren = false;
        }

        root.widthInPixels = panelWidth;
        root.heightInPixels = rootHeight;
        root.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
        root.verticalAlignment = Control.VERTICAL_ALIGNMENT_BOTTOM;
        root.isPointerBlocker = true;
        root.clipChildren = false;
        root.clipContent = false;

        // Safety net: if pointer leaves the tools root without delivering
        // per-button out/up in a stable order, force all buttons back to default.
        root.onPointerOutObservable.add(() => {
            UIManager.toolsButtonResetFns.forEach((fn) => fn());
            UIManager.hideToolsTooltipFn?.();
        });

        root.onPointerMoveObservable.add(() => {
            UIManager.toolsButtonReconcileFns.forEach((fn) => fn());
        });

        const buttonOffsets = new Map<string, number>();
        let cursor = -totalContentWidth / 2;
        for (const control of orderedRowControls) {
            const controlWidth = control instanceof TextBlock ? separatorWidth : buttonSize;
            const centerOffset = Math.round(cursor + (controlWidth / 2));
            if (control instanceof Button && control.name) {
                buttonOffsets.set(control.name, centerOffset);
            }
            cursor += controlWidth + spacing;
        }

        return buttonOffsets;
    }

    private static attachToolsTooltips(advGuiTools: AdvancedDynamicTexture, buttonOffsets: Map<string, number>): void {
        const root = advGuiTools.rootContainer;
        if (advGuiTools.getControlByName("GuiToolsTooltip") instanceof Rectangle) {
            return;
        }

        const tooltip = new Rectangle("GuiToolsTooltip");
        tooltip.height = "64px";
        tooltip.cornerRadius = 12;
        tooltip.thickness = 2;
        tooltip.color = UIManager.TOOLS_COLORS.border;
        tooltip.background = UIManager.TOOLS_COLORS.tooltipBg;
        tooltip.shadowBlur = 14;
        tooltip.shadowOffsetY = 4;
        tooltip.shadowColor = UIManager.BRAND.shadowSoft;
        tooltip.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
        tooltip.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
        tooltip.top = "0px";
        tooltip.left = "0px";
        tooltip.isVisible = false;
        tooltip.isPointerBlocker = false;
        tooltip.isHitTestVisible = false;
        tooltip.zIndex = 40;
        tooltip.adaptWidthToChildren = true;
        tooltip.clipChildren = false;
        tooltip.clipContent = false;

        const tooltipText = new TextBlock("GuiToolsTooltipText");
        tooltipText.text = "";
        tooltipText.color = UIManager.TOOLS_COLORS.tooltipText;
        tooltipText.fontSize = "24px";
        tooltipText.fontWeight = "600";
        tooltipText.resizeToFit = true;
        tooltipText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
        tooltipText.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
        tooltipText.paddingLeft = "10px";
        tooltipText.paddingRight = "10px";
        tooltipText.isHitTestVisible = false;
        tooltipText.isPointerBlocker = false;
        tooltip.addControl(tooltipText);

        root.addControl(tooltip);

        const showTooltip = (buttonName: string, text: string) => {
            tooltipText.text = text;
            tooltip.left = `${buttonOffsets.get(buttonName) ?? 0}px`;
            tooltip.isVisible = true;
        };

        const hideTooltip = () => {
            tooltip.isVisible = false;
        };

        UIManager.hideToolsTooltipFn = hideTooltip;

        for (const buttonName of UIManager.TOOLS_BUTTON_ORDER) {
            const control = advGuiTools.getControlByName(buttonName);
            if (!(control instanceof Button)) {
                continue;
            }

            if ((control as any)._toolsTooltipAttached) {
                continue;
            }

            const tooltipLabel = UIManager.TOOLS_BUTTON_TOOLTIPS[buttonName] ?? "Tool";
            (control as any)._toolsTooltipAttached = true;

            control.onPointerEnterObservable.add(() => showTooltip(buttonName, tooltipLabel));
            control.onPointerOutObservable.add(hideTooltip);
            control.onPointerDownObservable.add(hideTooltip);
            control.onPointerUpObservable.add(hideTooltip);
        }
    }

    private constructor() { }

    /**
     * Switch to a specific tab and update button opacity
     */
    private static switchTab(tabName: 'storyboard' | 'scenes' | 'viewer'): void {
        const previousTab = UIManager.activeTab;
        UIManager.activeTab = tabName;

        // Update all tab button opacities
        const tabs = ['ButtonStoryboard', 'ButtonScenes', 'Button360Viewer'];
        tabs.forEach(buttonName => {
            const button = UIManager.tabButtons.get(buttonName);
            if (button) {
                // Active tab has full opacity (1), inactive tabs have opacity 0
                const isActive = 
                    (tabName === 'storyboard' && buttonName === 'ButtonStoryboard') ||
                    (tabName === 'scenes' && buttonName === 'ButtonScenes') ||
                    (tabName === 'viewer' && buttonName === 'Button360Viewer');
                button.background = isActive ? UIManager.BRAND.tabActive : UIManager.BRAND.tabIdle;
            }
        });

        // Handle special modes
        if (tabName === 'viewer') {
            UIManager.is360ViewerMode = true;
            // Hide properties panel in viewer mode
            if (UIManager.propertiesPanel) {
                UIManager.propertiesPanel.clear();
            }
            // Hide tools panel in viewer mode
            if (UIManager.toolsUI) {
                UIManager.toolsUI.rootContainer.isVisible = false;
            }
            // Detach gizmos in viewer mode
            if (UIManager.gizmoManager) {
                UIManager.gizmoManager.attachToMesh(null);
            }
        } else {
            UIManager.is360ViewerMode = false;
            // Show tools panel when not in viewer mode
            if (UIManager.toolsUI) {
                UIManager.toolsUI.rootContainer.isVisible = true;
                // Reset every tool button to its default visual state so that
                // stale hover/pressed tints left over from before the panel was
                // hidden do not persist.
                UIManager.toolsButtonResetFns.forEach(fn => fn());
            }
        }

        // Log tab change for debugging
        if (previousTab !== tabName) {
            console.log(`Switched from ${previousTab || 'none'} to ${tabName} tab`);
        }
    }

    /**
     * Check if currently in 360 viewer mode
     */
    public static is360ViewerModeActive(): boolean {
        return UIManager.is360ViewerMode;
    }

    public static async SetupMainUI(scene: Scene, userObjectsNode: TransformNode, getCurrentDome: () => CreateDome | null, sceneManager?: SceneManager) {
        // Store scene manager and scene references
        UIManager.sceneManager = sceneManager || null;
        UIManager.scene = scene;

        // Create the main UI
        const advGuiMain = AdvancedDynamicTexture.CreateFullscreenUI("GuiMain", true, scene);
        await advGuiMain.parseFromURLAsync("gui/main.json");
        UIManager.applyBrandSkin(advGuiMain.rootContainer);
        UIManager.tuneMainHeaderBranding(advGuiMain);
        UIManager.tuneMainPanelButtons(advGuiMain);
        UIManager.tuneScenesPanelBranding(advGuiMain);
        UIManager.mainUI = advGuiMain;

        // Ensure grids do not block pointer events
        (advGuiMain.getControlsByType("Grid")).forEach((grid) => grid.isPointerBlocker = false);

        const scenesPanel = advGuiMain.getControlByName("RectanglePanelScenes");
        if (scenesPanel) {
            scenesPanel.isVisible = false; // Hide initially
            scenesPanel.isPointerBlocker = false; // Don't block pointer events when hidden
        }

        const propertiesPanel = advGuiMain.getControlByName("RectanglePanelProperties");

        const scenesListPanel = advGuiMain.getControlByName("StackPanelContainerScenes");
        if (scenesListPanel instanceof StackPanel) {
            UIManager.scenesListPanel = scenesListPanel;
        }

        // Initialize the properties panel manager with scene reference
        if (propertiesPanel) {
            UIManager.propertiesPanel = new PropertiesPanel(propertiesPanel, scene);
            propertiesPanel.isVisible = false; // Hide initially
            propertiesPanel.isPointerBlocker = false; // Don't block pointer events when hidden
        }

        // Define the button controls and their respective spawn handlers
        const buttonControls = new Map<string, () => Promise<void> | void>();

        buttonControls.set("ButtonStoryboard", function () {
            // Switch to storyboard tab
            UIManager.switchTab('storyboard');
            // No functionality yet
        });

        buttonControls.set("ButtonScenes", function () {
            // Switch to scenes tab
            UIManager.switchTab('scenes');
            // Toggle scenes panel visibility
            if (scenesPanel) {
                const targetVisibility = !scenesPanel.isVisible;
                scenesPanel.isVisible = targetVisibility;
                scenesPanel.isPointerBlocker = targetVisibility; // Don't block pointer events when hidden
                
                // Update the scenes list when opening the panel
                if (targetVisibility) {
                    UIManager.updateScenesList();
                }
            }
        });

        buttonControls.set("Button360Viewer", function () {
            // Switch to 360 viewer tab
            UIManager.switchTab('viewer');
            // Hide scenes panel if open
            if (scenesPanel) {
                scenesPanel.isVisible = false;
                scenesPanel.isPointerBlocker = false;
            }
        });

        buttonControls.set("ButtonAddScene", async function () {
            // Add a new scene
            UIManager.addNewScene();
        });

        buttonControls.set("ButtonDuplicateScene", async function () {
            // Duplicate current scene
            UIManager.duplicateCurrentScene();
        });

        buttonControls.set("ButtonLoadWorkspace", async function () {
            // Use the new workspace selector if available (provides create/load/template options)
            if ((scene as any).openWorkspaceSelector) {
                (scene as any).openWorkspaceSelector();
            } else if ((scene as any).openWorkspacePicker) {
                // Fallback to simple workspace picker
                (scene as any).openWorkspacePicker();
            } else if (UIManager.sceneManager) {
                // Fallback to file picker if React integration not available
                UIManager.sceneManager.loadWorkspaceFromFile()
                    .catch((error) => {
                        console.error("Failed to load workspace:", error);
                    });
            } else {
                // Fallback to single-scene loading
                SceneSerializer.loadFromFile(UIManager.gizmoManager!, scene, userObjectsNode, UIManager.keyboardManager)
                    .then((newDome) => {
                        // Only update if user actually selected a file (not cancelled)
                        if (newDome !== null) {
                            // Dispose old dome and replace with new one
                            const currentDome = getCurrentDome();
                            if (currentDome) {
                                currentDome.dispose();
                            }
                        }
                    })
                    .catch((error) => {
                        console.error("Failed to load scene:", error);
                    });
            }
        });

        buttonControls.set("ButtonSaveWorkspace", async function () {
            // Toggle save menu popup
            UIManager.toggleSaveMenu(userObjectsNode, getCurrentDome);
        });

        for (const [buttonName, handler] of buttonControls) {
            const buttonControl = advGuiMain.getControlByName(buttonName);
            if (buttonControl == null) {
                console.warn(`SetupMainUI: Could not find button control with name ${buttonName}`);
                continue;
            }
            if (buttonControl instanceof Button) {
                // Store tab button references
                if (buttonName === 'ButtonStoryboard' || buttonName === 'ButtonScenes' || buttonName === 'Button360Viewer') {
                    UIManager.tabButtons.set(buttonName, buttonControl);
                }
                
                buttonControl.onPointerUpObservable.add(() => {
                    handler();
                });
            }
        }

        // Set initial tab to scenes
        UIManager.switchTab('scenes');

        // Initialize scenes list if scene manager is available
        if (UIManager.sceneManager) {
            UIManager.updateScenesList();
            
            // Set up callback to update scenes list when scene changes
            UIManager.sceneManager.setOnSceneChange(() => {
                UIManager.updateScenesList();
            });
        }
    }

    public static async SetupToolsUI(gizmoManager: GizmoManager, getDomeMesh: () => AbstractMesh | null, scene: Scene, getCurrentCamera: () => any, userObjectsNode: TransformNode, getCurrentDome: () => CreateDome | null) {
        // Store gizmo manager reference
        UIManager.gizmoManager = gizmoManager;

        // Create keyboard manager if not already created
        if (!UIManager.keyboardManager) {
            UIManager.keyboardManager = new VirtualKeyboardManager(scene, getCurrentCamera);
        }

        // Create the tools UI
        const advGuiTools = AdvancedDynamicTexture.CreateFullscreenUI("GuiTools", true, scene);
        await advGuiTools.parseFromURLAsync("gui/tools.json");
        UIManager.applyBrandSkin(advGuiTools.rootContainer);
        advGuiTools.renderScale = 2.8;
        // Disable partial-rect invalidation: the small number of controls makes
        // full redraws cheap, and the optimisation causes neighbouring icons to
        // lose their rendered pixels when a single button's hover state changes.
        advGuiTools.useInvalidateRectOptimization = false;
        const toolButtonOffsets = UIManager.tuneToolsPanelLayout(advGuiTools);
        UIManager.attachToolsTooltips(advGuiTools, toolButtonOffsets);

        const canvas = scene.getEngine().getRenderingCanvas();
        if (canvas && !UIManager.toolsCanvasPointerLeaveAttached) {
            canvas.addEventListener("pointerleave", () => {
                UIManager.toolsButtonResetFns.forEach((fn) => fn());
                UIManager.hideToolsTooltipFn?.();
            });
            UIManager.toolsCanvasPointerLeaveAttached = true;
        }

        // Store tools UI reference
        UIManager.toolsUI = advGuiTools;

        // Define the button controls and their respective spawn handlers
        const buttonControls = new Map<string, (position: Vector3) => Promise<void> | void>();

        buttonControls.set("ButtonAddText", async function (position: Vector3) {
            const createText = await CreateText.create(gizmoManager, scene, {
                initialText: "Tap Edit to modify text",
                keyboardManager: UIManager.keyboardManager,
                parent: userObjectsNode
            });
            createText.position = position;
            const mesh = createText.mesh;
            mesh.lookAt(scene.activeCamera!.position);
            mesh.rotation.y += Math.PI; // Flip 180° to show front face
            
            // Register with SceneManager if available
            if (UIManager.sceneManager) {
                UIManager.sceneManager.registerObject(createText);
            }
        });
        buttonControls.set("ButtonAddImage", async function (position: Vector3) {
            // Open asset picker for images
            if ((scene as any).openAssetPicker) {
                (scene as any).openAssetPicker({
                    assetType: 'image',
                    title: 'Select Image',
                    onSelect: async (asset: any) => {
                        const createImage = await CreateImage.create(asset.url, gizmoManager, scene, userObjectsNode);
                        createImage.position = position;
                        const mesh = createImage.mesh;
                        mesh.lookAt(scene.activeCamera!.position);
                        
                        // Register with SceneManager if available
                        if (UIManager.sceneManager) {
                            UIManager.sceneManager.registerObject(createImage);
                        }
                    }
                });
            } else {
                // Fallback to default image
                const createImage = await CreateImage.create("images/sample.jpg", gizmoManager, scene, userObjectsNode);
                createImage.position = position;
                const mesh = createImage.mesh;
                mesh.lookAt(scene.activeCamera!.position);
                
                // Register with SceneManager if available
                if (UIManager.sceneManager) {
                    UIManager.sceneManager.registerObject(createImage);
                }
            }
        });
        buttonControls.set("ButtonAddVideo", async function (position: Vector3) {
            // Open asset picker for videos
            if ((scene as any).openAssetPicker) {
                (scene as any).openAssetPicker({
                    assetType: 'video',
                    title: 'Select Video',
                    onSelect: async (asset: any) => {
                        const createVideo = await CreateVideo.create(asset.url, gizmoManager, scene, userObjectsNode);
                        createVideo.position = position;
                        createVideo.faceCamera(scene.activeCamera!.position);
                        
                        // Register with SceneManager if available
                        if (UIManager.sceneManager) {
                            UIManager.sceneManager.registerObject(createVideo);
                        }
                    }
                });
            } else {
                // Fallback to default video
                const createVideo = await CreateVideo.create("videos/sample.mp4", gizmoManager, scene, userObjectsNode);
                createVideo.position = position;
                createVideo.faceCamera(scene.activeCamera!.position);
                
                // Register with SceneManager if available
                if (UIManager.sceneManager) {
                    UIManager.sceneManager.registerObject(createVideo);
                }
            }
        });
        buttonControls.set("ButtonAdd3DModel", async function (position: Vector3) {
            // Open asset picker for 3D models
            if ((scene as any).openAssetPicker) {
                (scene as any).openAssetPicker({
                    assetType: '3dmodel',
                    title: 'Select 3D Model',
                    onSelect: async (asset: any) => {
                        const create3DModel = await Create3DModel.create(asset.url, gizmoManager, scene, userObjectsNode);
                        create3DModel.position = position;
                        const mesh = create3DModel.mesh;
                        mesh.lookAt(scene.activeCamera!.position);
                        
                        // Register with SceneManager if available
                        if (UIManager.sceneManager) {
                            UIManager.sceneManager.registerObject(create3DModel);
                        }
                    }
                });
            } else {
                // Fallback to default 3D model
                const create3DModel = await Create3DModel.create("3d-models/cube-hollow.glb", gizmoManager, scene, userObjectsNode);
                create3DModel.position = position;
                const mesh = create3DModel.mesh;
                mesh.lookAt(scene.activeCamera!.position);
                
                // Register with SceneManager if available
                if (UIManager.sceneManager) {
                    UIManager.sceneManager.registerObject(create3DModel);
                }
            }
        });
        buttonControls.set("ButtonAddSplat", async function (_: Vector3) {
            // Open asset picker for gaussian splat
            if ((scene as any).openAssetPicker) {
                (scene as any).openAssetPicker({
                    assetType: 'splat',
                    title: 'Select Gaussian Splat',
                    onSelect: async (asset: any) => {
                        const createSplat = await CreateSplat.create(asset.url, gizmoManager, scene, userObjectsNode);
                        
                        // Register with SceneManager if available
                        if (UIManager.sceneManager) {
                            UIManager.sceneManager.registerObject(createSplat);
                        }
                    }
                });
            } else {
                // Fallback to default splat
                const createSplat = await CreateSplat.create("splats/waterfall.sog", gizmoManager, scene, userObjectsNode);
                
                // Register with SceneManager if available
                if (UIManager.sceneManager) {
                    UIManager.sceneManager.registerObject(createSplat);
                }
            }
        });
        buttonControls.set("ButtonAddLink", async function (position: Vector3) {
            const panel = await CreateNavigationPanel.create(gizmoManager, scene, {
                title: "Navigation",
                question: "Where to next?",
                options: [
                    { label: "Scene 1", targetSceneId: "scene-1" },
                    { label: "Scene 2", targetSceneId: "scene-2" }
                ],
                parent: userObjectsNode
            });
            panel.mesh.position = position;
            panel.mesh.lookAt(scene.activeCamera!.position);
            panel.mesh.rotation.y += Math.PI; // Flip 180° to show front face
            
            // Register with SceneManager if available
            if (UIManager.sceneManager) {
                UIManager.sceneManager.registerObject(panel);
            }
        });

        buttonControls.set("ButtonSceneProperties", async function (_: Vector3) {
            // Show scene metadata and dome properties in the properties panel
            if (!UIManager.propertiesPanel) return;

            // Get dome reference
            const currentDome = UIManager.sceneManager?.getCurrentDome() || getCurrentDome();

            // Get scene metadata if SceneManager is available
            if (UIManager.sceneManager) {
                const currentSceneData = UIManager.sceneManager.getCurrentSceneData();
                if (currentSceneData) {
                    // Create a composite object that combines scene metadata and dome properties
                    const composite = new SceneAndDomeProperties(
                        currentSceneData.id,
                        currentSceneData.name,
                        UIManager.sceneManager,
                        () => UIManager.updateScenesList(),
                        currentDome
                    );
                    
                    // Populate properties panel with both scene metadata and dome properties
                    UIManager.propertiesPanel.populate(composite);
                }
            } else if (currentDome) {
                // Fallback: just show dome properties if no scene manager
                UIManager.propertiesPanel.populate(currentDome);
            }
        });


        // Iterate over the button controls and make them draggable with their respective handlers
        for (const [buttonName, handler] of buttonControls) {
            const buttonControl = advGuiTools.getControlByName(buttonName);
            if (buttonControl == null) {
                console.warn(`SetupToolsUI: Could not find button control with name ${buttonName}`);
                continue;
            }

            // console.log(`SetupToolsUI: Found button control with name ${buttonName}`);
            if (buttonControl instanceof Button) {
                buttonControl.MakeDraggable(handler, getDomeMesh, scene);
            }
        }
    }

    /**
     * Setup gizmo manager to handle properties panel population on selection
     */
    public static handleLockedMeshSelection(mesh: AbstractMesh, gizmoManager: GizmoManager): boolean {
        if (!isTransformLocked(mesh as any)) {
            return false;
        }

        if (mesh.metadata?.editableObject) {
            const editableObject = mesh.metadata.editableObject;
            if (isEditableObject(editableObject) && UIManager.propertiesPanel && !UIManager.is360ViewerMode) {
                UIManager.propertiesPanel.populate(editableObject);
            }
        }

        // Keep gizmo detached for locked meshes; preserve panel content.
        if (gizmoManager.attachedMesh) {
            suppressNextPanelClear.value = true;
            gizmoManager.attachToMesh(null);
        }

        return true;
    }

    public static SetupGizmoSelectionHandler(gizmoManager: GizmoManager) {
        gizmoManager.onAttachedToMeshObservable.add((mesh) => {
            // Don't allow gizmo attachment in 360 viewer mode
            if (UIManager.is360ViewerMode && mesh) {
                gizmoManager.attachToMesh(null);
                return;
            }

            // Prevent gizmo attachment on transform-locked meshes.
            // We still show the properties panel so the user can unlock.
            if (mesh && UIManager.handleLockedMeshSelection(mesh, gizmoManager)) {
                return;
            }

            if (mesh && mesh.metadata?.editableObject) {
                const editableObject = mesh.metadata.editableObject;
                if (isEditableObject(editableObject) && UIManager.propertiesPanel && !UIManager.is360ViewerMode) {
                    UIManager.propertiesPanel.populate(editableObject);
                }
            } else if (!mesh) {
                // Mesh detached (null) — clear panel unless suppressed
                if (suppressNextPanelClear.value) {
                    suppressNextPanelClear.value = false;
                    return;
                }
                if (UIManager.propertiesPanel && !UIManager.is360ViewerMode) {
                    UIManager.propertiesPanel.clear();
                }
            } else {
                // Non-editable mesh — clear panel
                if (UIManager.propertiesPanel && !UIManager.is360ViewerMode) {
                    UIManager.propertiesPanel.clear();
                }
            }
        });
    }

    /**
     * Add a new scene to the workspace
     */
    private static addNewScene(): void {
        if (!UIManager.sceneManager) {
            console.warn('No scene manager available');
            return;
        }

        if (!UIManager.scene) {
            console.warn('No scene available');
            return;
        }

        // Open asset picker to let user select environment asset
        if ((UIManager.scene as any).openAssetPicker) {
            (UIManager.scene as any).openAssetPicker({
                assetType: 'environment',
                title: 'Select Environment Asset',
                onSelect: (asset: any) => {
                    // Generate a unique ID for the new scene
                    const timestamp = Date.now();
                    const sceneId = `scene-${timestamp}`;
                    
                    // Determine dome type based on asset type
                    // Environment assets can be either photo or video
                    let domeType: 'photo' | 'video' = 'photo';
                    
                    // Check asset metadata or URL to determine if it's a video
                    if (asset.metadata?.mimeType?.startsWith('video/')) {
                        domeType = 'video';
                    } else if (asset.url) {
                        // Check file extension as fallback
                        const videoExtensions = ['.mp4', '.webm', '.ogg', '.mov', '.avi', '.mkv'];
                        const lowerUrl = asset.url.toLowerCase();
                        if (videoExtensions.some((ext: string) => lowerUrl.endsWith(ext))) {
                            domeType = 'video';
                        }
                    }
                    
                    // Create a new scene with selected asset
                    const newScene: SceneData = {
                        id: sceneId,
                        name: `Scene ${UIManager.sceneManager!.getAllScenes().length + 1}`,
                        description: 'New scene',
                        objects: [],
                        dome: {
                            type: domeType,
                            url: asset.url,
                            size: 10,
                            resolution: 32,
                            clickToPlay: false, // Auto-play new scenes
                            autoPlay: true, // Auto-play new scenes
                            loop: true
                        }
                    };

                    // Add the scene to the workspace
                    UIManager.sceneManager!.addScene(newScene);
                    
                    // Navigate to the new scene immediately
                    UIManager.sceneManager!.navigateToScene(sceneId).then(() => {
                        // Update the scenes list UI to reflect the active scene
                        UIManager.updateScenesList();
                        console.log(`New scene added and loaded: ${newScene.name} (${sceneId}) with ${domeType} dome: ${asset.url}`);
                    }).catch((error) => {
                        console.error('Failed to navigate to new scene:', error);
                        // Still update the list even if navigation fails
                        UIManager.updateScenesList();
                    });
                },
                // If user cancels, do nothing (no onCancel callback needed)
            });
        } else {
            console.warn('Asset picker not available');
        }
    }

    /**
     * Duplicate the current scene
     */
    private static duplicateCurrentScene(): void {
        if (!UIManager.sceneManager) {
            console.warn('No scene manager available');
            return;
        }

        // Save current scene state first to ensure all objects (including 3D models) are captured
        UIManager.sceneManager.saveCurrentSceneState();

        // Get the current scene
        const currentSceneId = UIManager.sceneManager.getCurrentSceneId();
        const allScenes = UIManager.sceneManager.getAllScenes();
        const currentScene = allScenes.find(s => s.id === currentSceneId);

        if (!currentScene) {
            console.warn('No current scene to duplicate');
            return;
        }

        // Generate a unique ID for the duplicated scene
        const timestamp = Date.now();
        const newSceneId = `scene-${timestamp}`;

        // Deep copy the current scene
        const duplicatedScene: SceneData = JSON.parse(JSON.stringify(currentScene));
        
        // Update the duplicated scene with new ID and name
        duplicatedScene.id = newSceneId;
        duplicatedScene.name = `${currentScene.name} (Copy)`;

        // Add the duplicated scene to the workspace
        UIManager.sceneManager.addScene(duplicatedScene);

        // Navigate to the duplicated scene immediately
        UIManager.sceneManager.navigateToScene(newSceneId).then(() => {
            // Update the scenes list UI to reflect the active scene
            UIManager.updateScenesList();
            console.log(`Scene duplicated: ${duplicatedScene.name} (${newSceneId})`);
        }).catch((error) => {
            console.error('Failed to navigate to duplicated scene:', error);
            // Still update the list even if navigation fails
            UIManager.updateScenesList();
        });
    }

    /**
     * Update the scenes list UI to display all scenes in the workspace.
     *
     * Uses differential updates: if the scene list structure hasn't changed
     * (same IDs in the same order with the same dome URLs / names), only the
     * active-scene highlight is toggled. A full rebuild only happens when
     * scenes are added, removed, reordered, renamed, or their dome URL changes.
     */
    private static updateScenesList(): void {
        if (!UIManager.scenesListPanel || !UIManager.sceneManager) {
            return;
        }

        const scenes = UIManager.sceneManager.getAllScenes();
        const currentSceneId = UIManager.sceneManager.getCurrentSceneId();
        const newOrder = scenes.map(s => s.id);

        // Determine whether a full rebuild is needed.
        let needsRebuild = newOrder.length !== UIManager.renderedSceneOrder.length;
        if (!needsRebuild) {
            for (let i = 0; i < newOrder.length; i++) {
                const id = newOrder[i];
                if (id !== UIManager.renderedSceneOrder[i]) { needsRebuild = true; break; }
                const cached = UIManager.renderedSceneItems.get(id);
                const sceneData = scenes[i];
                if (!cached
                    || cached.domeUrl !== sceneData.dome?.url
                    || cached.name !== sceneData.name) {
                    needsRebuild = true;
                    break;
                }
            }
        }

        if (needsRebuild) {
            // Full rebuild — clear and recreate everything.
            UIManager.scenesListPanel.clearControls();
            UIManager.renderedSceneItems.clear();
            UIManager.renderedSceneOrder = newOrder;

            scenes.forEach((sceneData) => {
                const isActive = currentSceneId === sceneData.id;
                const item = UIManager.createSceneListItem(sceneData, isActive);
                UIManager.scenesListPanel!.addControl(item);
                UIManager.renderedSceneItems.set(sceneData.id, {
                    container: item,
                    domeUrl: sceneData.dome?.url,
                    name: sceneData.name,
                });
            });
        } else {
            // Fast path — only update the active highlight on each existing item.
            for (const sceneData of scenes) {
                const cached = UIManager.renderedSceneItems.get(sceneData.id);
                if (cached) {
                    const isActive = currentSceneId === sceneData.id;
                    cached.container.background = isActive ? UIManager.BRAND.accentSoft : UIManager.BRAND.panelElevated;
                }
            }
        }
    }

    /**
     * Create a UI element for a scene in the list
     */
    private static createSceneListItem(sceneData: SceneData, isActive: boolean): Rectangle {
        // Create container rectangle for the scene item
        const container = new Rectangle(`SceneItem_${sceneData.id}`);
        container.height = "44px";
        container.width = "100%";
        container.thickness = 1;
        container.color = UIManager.BRAND.panelBorder;
        container.background = isActive ? UIManager.BRAND.accentSoft : UIManager.BRAND.panelElevated;
        container.cornerRadius = 8;
        container.paddingTop = "0px";
        container.paddingBottom = "0px";
        container.paddingLeft = "0px";
        container.paddingRight = "0px";

        // Create a grid to layout icon, name, and delete button
        const grid = new Grid();
        grid.width = "100%";
        grid.height = "100%";
        grid.addColumnDefinition(64, true); // Icon column (64px)
        grid.addColumnDefinition(1); // Name column (remaining space)
        grid.addColumnDefinition(32, true); // Delete button column (32px)
        grid.addRowDefinition(1); // Single row
        grid.paddingTop = "0px";
        grid.paddingBottom = "0px";
        grid.paddingLeft = "2px";
        grid.paddingRight = "2px";
        container.addControl(grid);

        const iconClipping = new Rectangle();
        iconClipping.width = "56px";
        iconClipping.height = "24px";
        iconClipping.cornerRadius = 4;
        iconClipping.thickness = 0;
        iconClipping.clipContent = true;
        grid.addControl(iconClipping, 0, 0);
        // iconClipping.addControl(iconClipping);

        // Create icon (using dome texture preview)
        const icon = new Image(`SceneIcon_${sceneData.id}`, sceneData.dome?.url || 'env/sample.jpg');
        icon.width = "56px";
        icon.height = "56px";
        icon.stretch = Image.STRETCH_UNIFORM;
        icon.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
        icon.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
        iconClipping.addControl(icon);

        // Create name text
        const nameText = new TextBlock(`SceneName_${sceneData.id}`);
        nameText.text = sceneData.name;
        nameText.color = "#1F3147";
        nameText.fontSize = "12px";
        nameText.fontWeight = "600";
        nameText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
        nameText.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
        nameText.paddingLeft = "12px";
        nameText.textWrapping = true;
        grid.addControl(nameText, 0, 1);

        // Create delete button
        const deleteButton = new Button(`DeleteButton_${sceneData.id}`);
        deleteButton.width = "24px";
        deleteButton.height = "24px";
        deleteButton.thickness = 0;
        deleteButton.cornerRadius = 6;
        UIManager.styleButton(deleteButton, 'danger');
        deleteButton.paddingTop = "-2px";
        deleteButton.paddingBottom = "-2px";
        deleteButton.paddingLeft = "-2px";
        deleteButton.paddingRight = "-2px";
        deleteButton.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
        deleteButton.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;

        const deleteIcon = new TextBlock();
        deleteIcon.text = "✕";
        deleteIcon.color = "white";
        deleteIcon.fontSize = "16px";
        deleteIcon.width = "100%";
        deleteIcon.height = "100%";
        deleteIcon.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
        deleteIcon.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
        deleteIcon.top = "1px";
        deleteButton.addControl(deleteIcon);

        // Add click handler for delete button
        deleteButton.onPointerUpObservable.add(() => {
            UIManager.deleteScene(sceneData.id);
        });

        grid.addControl(deleteButton, 0, 2);

        // Make the entire container clickable to navigate to the scene
        container.isPointerBlocker = true;
        container.onPointerUpObservable.add(() => {
            if (UIManager.sceneManager && sceneData.id !== UIManager.sceneManager.getCurrentSceneId()) {
                UIManager.sceneManager.navigateToScene(sceneData.id).then(() => {
                    UIManager.updateScenesList();
                }).catch((error) => {
                    console.error('Failed to navigate to scene:', error);
                });
            }
        });

        return container;
    }

    /**
     * Delete a scene from the workspace
     */
    private static deleteScene(sceneId: string): void {
        if (!UIManager.sceneManager) {
            console.warn('No scene manager available');
            return;
        }

        const success = UIManager.sceneManager.deleteScene(sceneId);
        if (success) {
            UIManager.updateScenesList();
        }
    }

    /**
     * Toggle the save-workspace popup menu with "Save to Server" and "Save to Computer" options.
     */
    private static toggleSaveMenu(userObjectsNode: TransformNode, getCurrentDome: () => CreateDome | null): void {
        // If menu is already open, close it
        if (UIManager.saveMenuPanel) {
            UIManager.dismissSaveMenu();
            return;
        }

        if (!UIManager.mainUI) return;

        // ── Container ──────────────────────────────────────────────
        const panel = new Rectangle("SaveMenuPanel");
        panel.width = "292px";
        panel.height = "212px";
        panel.cornerRadius = 12;
        panel.thickness = 1;
        panel.color = UIManager.BRAND.panelBorder;
        panel.background = UIManager.BRAND.panelElevated;
        panel.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
        panel.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
        panel.isPointerBlocker = true;
        panel.shadowColor = UIManager.BRAND.shadowSoft;
        panel.shadowBlur = 16;
        panel.shadowOffsetY = 6;

        // ── Inner layout ───────────────────────────────────────────
        const stack = new StackPanel("SaveMenuStack");
        stack.width = "100%";
        stack.isVertical = true;
        stack.spacing = 12;
        stack.paddingTop = "18px";
        stack.paddingBottom = "18px";
        stack.paddingLeft = "20px";
        stack.paddingRight = "20px";
        panel.addControl(stack);

        // Title
        const title = new TextBlock("SaveMenuTitle");
        title.text = "Save Workspace";
        title.color = UIManager.BRAND.textPrimary;
        title.fontSize = "18px";
        title.height = "30px";
        title.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
        title.fontWeight = "600";
        stack.addControl(title);

        const subtitle = new TextBlock("SaveMenuSubtitle");
        subtitle.text = "Choose where to store your current workspace.";
        subtitle.color = UIManager.BRAND.textMuted;
        subtitle.fontSize = "13px";
        subtitle.height = "34px";
        subtitle.textWrapping = true;
        subtitle.lineSpacing = "2px";
        subtitle.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
        stack.addControl(subtitle);

        // ── Helper to create a menu button ─────────────────────────
        const makeBtn = (name: string, label: string, bg: string, hoverBg: string): Button => {
            const btn = Button.CreateSimpleButton(name, label);
            btn.width = "100%";
            btn.height = "50px";
            btn.color = UIManager.BRAND.textOnAccent;
            btn.fontSize = "14px";
            btn.cornerRadius = 8;
            btn.thickness = 0;
            btn.background = bg;
            btn.paddingTop = "7px";
            btn.paddingBottom = "7px";
            btn.paddingLeft = "12px";
            btn.paddingRight = "12px";
            btn.fontWeight = "600";
            if (btn.textBlock) {
                btn.textBlock.fontSize = "14px";
                btn.textBlock.fontWeight = "600";
                btn.textBlock.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
                btn.textBlock.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
                btn.textBlock.top = "0px";
            }
            btn.onPointerEnterObservable.add(() => { btn.background = hoverBg; });
            btn.onPointerOutObservable.add(() => { btn.background = bg; });
            return btn;
        };

        // ── "Save to Server" button ────────────────────────────────
        const btnServer = makeBtn("BtnSaveServer", "☁  Save to Server", UIManager.BRAND.accent, UIManager.BRAND.accentHover);
        btnServer.onPointerUpObservable.add(() => {
            UIManager.dismissSaveMenu();
            if (!UIManager.sceneManager) {
                UIManager.showToast("❌ Scene not ready — try again", "#FF5252");
                return;
            }
            try {
                UIManager.sceneManager.saveCurrentSceneState();
            } catch (err) {
                console.error("Failed to capture scene state:", err);
            }

            const doSaveToServer = (nameOverride?: string) => {
                UIManager.sceneManager!.saveWorkspaceToServer(nameOverride)
                    .then(() => {
                        console.log("Workspace saved to server");
                        UIManager.showToast("✅ Workspace saved to server", "#00B38E");
                    })
                    .catch((err) => {
                        const msg = err instanceof Error ? err.message : String(err);
                        console.error("Failed to save workspace to server:", err);
                        UIManager.showToast(`❌ Save failed: ${msg}`, "#FF5252", 5000);
                    });
            };

            // Only ask for a name when creating a new server entry (no existing ID)
            if (!UIManager.sceneManager.getServerWorkspaceId()) {
                const current = UIManager.sceneManager.getWorkspaceName() ?? '';
                UIManager.showNameInputDialog(
                    current,
                    (name) => doSaveToServer(name),
                    () => { /* cancelled — do nothing */ }
                );
            } else {
                doSaveToServer();
            }
        });
        stack.addControl(btnServer);

        // ── "Save to Computer" button ──────────────────────────────
        const btnFile = makeBtn("BtnSaveFile", "💾  Save to Computer", UIManager.BRAND.panelSoft, UIManager.BRAND.neutralHover);
        btnFile.color = UIManager.BRAND.textPrimary;
        btnFile.onPointerUpObservable.add(() => {
            UIManager.dismissSaveMenu();
            if (UIManager.sceneManager) {
                UIManager.sceneManager.saveCurrentSceneState();
                UIManager.sceneManager.saveWorkspaceToFile();
            } else {
                const currentDome = getCurrentDome();
                SceneSerializer.saveToFile(userObjectsNode, currentDome || undefined);
            }
        });
        stack.addControl(btnFile);

        // ── Dismiss when clicking elsewhere ────────────────────────
        // We create a transparent fullscreen backdrop behind the panel
        const backdrop = new Rectangle("SaveMenuBackdrop");
        backdrop.width = "100%";
        backdrop.height = "100%";
        backdrop.thickness = 0;
        backdrop.background = UIManager.BRAND.overlayScrim;
        backdrop.isPointerBlocker = true;
        backdrop.onPointerUpObservable.add(() => {
            UIManager.dismissSaveMenu();
        });

        // Add backdrop first, then menu on top
        UIManager.mainUI.addControl(backdrop);
        UIManager.mainUI.addControl(panel);
        UIManager.saveMenuPanel = panel;
        // Store backdrop ref on the panel for cleanup
        (panel as any)._backdrop = backdrop;
    }

    /**
     * Show a native BabylonJS dialog that lets the user enter a workspace name.
     * Safe to use in XR / fullscreen canvas contexts (avoids window.prompt).
     */
    static showNameInputDialog(
        defaultName: string,
        onConfirm: (name: string) => void,
        onCancel: () => void
    ): void {
        if (!UIManager.mainUI) return;

        // Only one at a time
        if (UIManager.nameInputPanel) return;

        // ── Backdrop ───────────────────────────────────────────────
        const backdrop = new Rectangle("NameInputBackdrop");
        backdrop.width = "100%";
        backdrop.height = "100%";
        backdrop.thickness = 0;
        backdrop.background = UIManager.BRAND.overlayScrim;
        backdrop.isPointerBlocker = true;

        // ── Panel ──────────────────────────────────────────────────
        const panel = new Rectangle("NameInputPanel");
        panel.width = "340px";
        panel.height = "200px";
        panel.cornerRadius = 12;
        panel.thickness = 1;
        panel.color = UIManager.BRAND.panelBorder;
        panel.background = UIManager.BRAND.panelElevated;
        panel.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
        panel.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
        panel.isPointerBlocker = true;
        panel.shadowColor = UIManager.BRAND.shadowSoft;
        panel.shadowBlur = 16;
        panel.shadowOffsetY = 6;

        const stack = new StackPanel("NameInputStack");
        stack.width = "100%";
        stack.isVertical = true;
        stack.paddingTop = "18px";
        stack.paddingBottom = "16px";
        stack.paddingLeft = "20px";
        stack.paddingRight = "20px";
        panel.addControl(stack);

        // Title
        const title = new TextBlock("NameInputTitle");
        title.text = "Name Your Workspace";
        title.color = UIManager.BRAND.textPrimary;
        title.fontSize = "17px";
        title.height = "30px";
        title.fontWeight = "600";
        title.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
        stack.addControl(title);

        // Input field
        const input = new InputText("NameInputField");
        input.width = "100%";
        input.height = "44px";
        input.color = UIManager.BRAND.textPrimary;
        input.background = UIManager.BRAND.panelInset;
        input.placeholderText = "Enter workspace name…";
        input.placeholderColor = UIManager.BRAND.textMuted;
        input.fontSize = "14px";
        input.text = defaultName;
        input.thickness = 1;
        input.focusedBackground = UIManager.BRAND.focusRing;
        input.paddingTop = "10px";
        stack.addControl(input);

        // Connect to virtual keyboard if available
        if (UIManager.keyboardManager) {
            UIManager.keyboardManager.connect(input);
        }

        // Buttons row
        const btnRow = new StackPanel("NameInputBtnRow");
        btnRow.isVertical = false;
        btnRow.height = "52px";
        btnRow.paddingTop = "10px";
        btnRow.spacing = 10;
        stack.addControl(btnRow);

        const makeDlgBtn = (name: string, label: string, bg: string, hoverBg: string): Button => {
            const b = Button.CreateSimpleButton(name, label);
            b.width = "140px";
            b.height = "46px";
            b.color = UIManager.BRAND.textOnAccent;
            b.fontSize = "14px";
            b.cornerRadius = 6;
            b.thickness = 0;
            b.background = bg;
            b.paddingTop = "6px";
            b.paddingBottom = "6px";
            b.paddingLeft = "10px";
            b.paddingRight = "10px";
            b.fontWeight = "600";
            if (b.textBlock) {
                b.textBlock.fontSize = "14px";
                b.textBlock.fontWeight = "600";
                b.textBlock.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
                b.textBlock.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
                b.textBlock.top = "0px";
            }
            b.onPointerEnterObservable.add(() => { b.background = hoverBg; });
            b.onPointerOutObservable.add(() => { b.background = bg; });
            return b;
        };

        const dismiss = () => {
            if (!UIManager.nameInputPanel || !UIManager.mainUI) return;
            if (UIManager.keyboardManager) UIManager.keyboardManager.disconnect();
            UIManager.mainUI.removeControl(backdrop);
            UIManager.mainUI.removeControl(UIManager.nameInputPanel);
            UIManager.nameInputPanel.dispose();
            UIManager.nameInputPanel = null;
            backdrop.dispose();
        };

        const btnCancel = makeDlgBtn("NameInputCancel", "Cancel", UIManager.BRAND.panelSoft, UIManager.BRAND.neutralHover);
        btnCancel.color = UIManager.BRAND.textPrimary;
        btnCancel.onPointerUpObservable.add(() => {
            dismiss();
            onCancel();
        });
        btnRow.addControl(btnCancel);

        const btnSave = makeDlgBtn("NameInputSave", "✅ Save", UIManager.BRAND.accent, UIManager.BRAND.accentHover);
        btnSave.onPointerUpObservable.add(() => {
            const name = (input.text ?? '').trim() || defaultName || 'My Workspace';
            dismiss();
            onConfirm(name);
        });
        btnRow.addControl(btnSave);

        UIManager.mainUI.addControl(backdrop);
        UIManager.mainUI.addControl(panel);
        UIManager.nameInputPanel = panel;
        (panel as any)._backdrop = backdrop;

        // Focus the text field
        UIManager.mainUI.moveFocusToControl(input);
    }

    /**
     * Dismiss the save menu popup.
     */
    private static dismissSaveMenu(): void {
        if (!UIManager.saveMenuPanel || !UIManager.mainUI) return;
        const backdrop = (UIManager.saveMenuPanel as any)._backdrop as Rectangle | undefined;
        if (backdrop) {
            UIManager.mainUI.removeControl(backdrop);
            backdrop.dispose();
        }
        UIManager.mainUI.removeControl(UIManager.saveMenuPanel);
        UIManager.saveMenuPanel.dispose();
        UIManager.saveMenuPanel = null;
    }

    /**
     * Show a brief toast notification on the main UI.
     * Automatically dismisses after `durationMs` milliseconds.
     */
    static showToast(message: string, color = "#00B38E", durationMs = 3000): void {
        if (!UIManager.mainUI) return;

        const toast = new Rectangle("Toast_" + Date.now());
        toast.width = "420px";
        toast.height = "52px";
        toast.cornerRadius = 8;
        toast.thickness = 0;
        toast.background = color;
        toast.alpha = 0.95;
        toast.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
        toast.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
        toast.top = "80px";
        toast.zIndex = 200;
        toast.isPointerBlocker = false;

        const label = new TextBlock();
        label.text = message;
        label.color = UIManager.BRAND.textPrimary;
        label.fontSize = "14px";
        label.fontWeight = "600";
        label.textWrapping = true as any;
        label.paddingLeft = "12px";
        label.paddingRight = "12px";
        toast.addControl(label);

        UIManager.mainUI.addControl(toast);
        setTimeout(() => {
            if (UIManager.mainUI) {
                UIManager.mainUI.removeControl(toast);
                toast.dispose();
            }
        }, durationMs);
    }
}