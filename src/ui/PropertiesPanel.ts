import { Button, Checkbox, ColorPicker, Container, Control, Grid, InputText, Rectangle, ScrollViewer, Slider, StackPanel, TextBlock } from "@babylonjs/gui";
import type { IEditableObject } from "./PropertyMetadata";
import { PropertyType } from "./PropertyMetadata";
import { ensureTransformLockObserver, isTransformLocked, setTransformLocked, suppressNextPanelClear } from "./TransformLock";

/**
 * Manages the properties panel UI, populating it with controls based on selected object
 */
export class PropertiesPanel {
    private static readonly THEME = {
        textPrimary: "#2C3E50",
        textSecondary: "#5D6E82",
        textMuted: "#9BA7BC",
        textOnAccent: "#FFFFFF",
        panelSurface: "#FFFFFF",
        panelInset: "#F5F6F8",
        panelInsetFocus: "#00A0A022",
        panelBorder: "#D9DFE8",
        panelBorderStrong: "#C7D1DE",
        accent: "#00A0A0",
        accentHover: "#00B8B8",
        neutral: "#E8EEF5",
        neutralHover: "#DCE6F2",
        danger: "#E74F5C",
        dangerHover: "#F06672",
        success: "#00B38E",
        axisX: "#D95363",
        axisY: "#2BAE66",
        axisZ: "#00A0A0",
    };

    private panel: Container;
    private contentPanel: StackPanel | null = null;
    private currentObject: IEditableObject | null = null;
    private propertyChangeUnsubscribe: (() => void) | null = null;
    private layoutChangeUnsubscribe: (() => void) | null = null;
    private controlUpdateHandlers: Map<string, (value: any) => void> = new Map();
    private transformTarget: any = null;
    private transformObserver: any = null;
    private transformTabKeydownHandler: ((event: KeyboardEvent) => void) | null = null;
    private scene: any; // Store scene reference for opening asset picker

    constructor(panel: Control, scene?: any) {
        // Cast to Container since we know RectanglePanelProperties is a Container
        this.panel = panel as Container;
        this.scene = scene;
        this.setupPanel();
    }

    private setupPanel() {
        // Clear any existing content
        this.panel.clearControls();

        // Create a ScrollViewer for scrollable content
        const scrollViewer = new ScrollViewer();
        scrollViewer.width = 1;
        scrollViewer.height = 1; // Take full height of panel
        scrollViewer.thickness = 0; // Remove outer border
        (scrollViewer as any).barSize = 4; // Slim scrollbar
        (scrollViewer as any).barColor = PropertiesPanel.THEME.panelBorderStrong;
        scrollViewer.wheelPrecision = 0.5; // Higher value scrolls faster per wheel step
        scrollViewer.background = PropertiesPanel.THEME.panelSurface;

        // Create the content panel inside the ScrollViewer
        this.contentPanel = new StackPanel();
        this.contentPanel.width = 0.985; // Account for slimmer scrollbar
        this.contentPanel.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
        this.contentPanel.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
        this.contentPanel.spacing = 8;
        this.contentPanel.paddingTop = "12px";
        this.contentPanel.paddingBottom = "12px";
        this.contentPanel.paddingLeft = "12px";
        this.contentPanel.paddingRight = "12px";
        this.contentPanel.adaptHeightToChildren = true;

        scrollViewer.addControl(this.contentPanel);
        this.panel.addControl(scrollViewer);
    }

    private createDivider(): Rectangle {
        const divider = new Rectangle();
        divider.width = "100%";
        divider.height = "1px";
        divider.thickness = 0;
        divider.background = PropertiesPanel.THEME.panelBorder;
        divider.paddingTop = "2px";
        divider.paddingBottom = "2px";
        return divider;
    }

    private createSectionCard(titleText: string, content: Control, headerExtra?: Control): Rectangle {
        const wrapper = new Rectangle();
        wrapper.width = "100%";
        wrapper.thickness = 1;
        wrapper.color = PropertiesPanel.THEME.panelBorderStrong;
        wrapper.background = PropertiesPanel.THEME.panelSurface;
        wrapper.cornerRadius = 8;
        wrapper.paddingTop = "0px";
        wrapper.paddingBottom = "0px";
        wrapper.paddingLeft = "0px";
        wrapper.paddingRight = "0px";
        wrapper.adaptHeightToChildren = true;
        wrapper.clipContent = false;

        const sectionStack = new StackPanel();
        sectionStack.width = "100%";
        sectionStack.isVertical = true;
        sectionStack.adaptHeightToChildren = true;
        sectionStack.spacing = 10;

        if (headerExtra) {
            const headerRow = new Grid();
            headerRow.width = "100%";
            headerRow.height = "26px";
            headerRow.addColumnDefinition(1);
            headerRow.addColumnDefinition(40, true);
            headerRow.addRowDefinition(1);
            headerRow.paddingLeft = "5px";
            headerRow.paddingRight = "8px";
            headerRow.paddingBottom = "-10px";

            const titleBlock = new TextBlock();
            titleBlock.text = titleText;
            titleBlock.fontSize = 13;
            titleBlock.fontWeight = "800";
            titleBlock.color = PropertiesPanel.THEME.textSecondary;
            titleBlock.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
            titleBlock.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
            headerRow.addControl(titleBlock, 0, 0);

            headerExtra.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
            headerExtra.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
            headerRow.addControl(headerExtra, 0, 1);

            sectionStack.addControl(headerRow);
        } else {
            const header = new TextBlock();
            header.text = titleText;
            header.height = "20px";
            header.fontSize = 13;
            header.fontWeight = "800";
            header.color = PropertiesPanel.THEME.textSecondary;
            header.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
            header.paddingTop = "6px";
            header.paddingRight = "2px";
            header.paddingBottom = "-10px";
            header.paddingLeft = "5px";
            sectionStack.addControl(header);
        }
        sectionStack.addControl(this.createDivider());
        
        const contentWrapper = new StackPanel();
        contentWrapper.width = "100%";
        contentWrapper.isVertical = true;
        contentWrapper.adaptHeightToChildren = true;
        contentWrapper.spacing = 10;
        contentWrapper.paddingTop = "8px";
        contentWrapper.paddingBottom = "8px";
        contentWrapper.paddingLeft = "8px";
        contentWrapper.paddingRight = "8px";
        contentWrapper.addControl(content);
        sectionStack.addControl(contentWrapper);

        wrapper.addControl(sectionStack);
        return wrapper;
    }

    private getPropertyGroup(prop: any): "identity" | "appearance" | "behavior" | "navigation" | "advanced" {
        if (prop.type === PropertyType.NavigationOptions) {
            return "navigation";
        }

        if (prop.type === PropertyType.Color || prop.type === PropertyType.Slider || prop.key === "uiPanelTheme") {
            return "appearance";
        }

        if (prop.type === PropertyType.Boolean) {
            return "behavior";
        }

        if (prop.type === PropertyType.String || prop.type === PropertyType.Number || prop.type === PropertyType.Copyable) {
            return "identity";
        }

        return "advanced";
    }

    private createInputBackground(width = "100%", height = "24px", cornerRadius = 6): Rectangle {
        const inputBackground = new Rectangle();
        inputBackground.width = width;
        inputBackground.height = height;
        inputBackground.color = PropertiesPanel.THEME.panelBorder;
        inputBackground.background = PropertiesPanel.THEME.panelInset;
        inputBackground.cornerRadius = cornerRadius;
        inputBackground.thickness = 1;
        inputBackground.clipContent = true;
        return inputBackground;
    }

    private styleInput(input: InputText, readOnly = false): void {
        input.color = readOnly ? PropertiesPanel.THEME.textMuted : PropertiesPanel.THEME.textPrimary;
        input.background = "rgba(0,0,0,0)";
        input.thickness = 0;
        input.margin = "4px";
        input.fontSize = 12;
        input.focusedBackground = PropertiesPanel.THEME.panelInsetFocus;
        (input as any).textHighlightColor = "#2F80ED";
        (input as any).highligherOpacity = 0.35;
        input.isReadOnly = readOnly;
        input.alpha = readOnly ? 0.8 : 1;
    }

    private styleButton(button: Button, mode: 'accent' | 'neutral' | 'danger' = 'neutral'): void {
        const colorMap = {
            accent: PropertiesPanel.THEME.accent,
            neutral: PropertiesPanel.THEME.neutral,
            danger: PropertiesPanel.THEME.danger,
        } as const;
        const hoverMap = {
            accent: PropertiesPanel.THEME.accentHover,
            neutral: PropertiesPanel.THEME.neutralHover,
            danger: PropertiesPanel.THEME.dangerHover,
        } as const;

        button.color = mode === 'accent' || mode === 'danger'
            ? PropertiesPanel.THEME.textOnAccent
            : PropertiesPanel.THEME.textPrimary;
        button.background = colorMap[mode];
        button.thickness = 1;
        button.cornerRadius = button.cornerRadius || 6;
        button.fontWeight = button.fontWeight || "600";
        if (button.textBlock) {
            button.textBlock.color = button.color;
        }

        if ((button as any)._themeHoverAttached) {
            return;
        }
        (button as any)._themeHoverAttached = true;
        button.onPointerEnterObservable.add(() => {
            button.background = hoverMap[mode];
        });
        button.onPointerOutObservable.add(() => {
            button.background = colorMap[mode];
        });
    }

    /**
     * Populate the panel with properties from the given object
     */
    public populate(obj: IEditableObject) {
        // Clean up previous object
        this.clear();

        this.currentObject = obj;

        // Call onSelected if available
        if (obj.onSelected) {
            obj.onSelected();
        }

        // Subscribe to property changes from the object
        if (obj.onPropertyChanged) {
            this.propertyChangeUnsubscribe = obj.onPropertyChanged((key: string, value: any) => {
                // Update the UI control when property changes externally
                const updateHandler = this.controlUpdateHandlers.get(key);
                if (updateHandler) {
                    updateHandler(value);
                }
            });
        }

        // Subscribe to layout changes — when the property list itself changes, re-populate entirely.
        if (obj.onLayoutChanged) {
            this.layoutChangeUnsubscribe = obj.onLayoutChanged(() => {
                this.populate(obj);
            });
        }

        if (!this.contentPanel) return;

        // Add title
        const title = new TextBlock();
        title.text = "Properties";
        title.name = title.text;
        title.height = "24px";
        title.fontSize = 13;
        title.fontWeight = "800";
        title.color = PropertiesPanel.THEME.textPrimary;
        title.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
        title.paddingTop = "6px";
        title.paddingRight = "6px";
        title.paddingBottom = "6px";
        title.paddingLeft = "6px";
        this.contentPanel.addControl(title);
        this.contentPanel.addControl(this.createDivider());
        
        // Add spacing after divider
        const topSpacer = new Rectangle();
        topSpacer.width = "100%";
        topSpacer.height = "8px";
        topSpacer.thickness = 0;
        this.contentPanel.addControl(topSpacer);

        const nameSection = this.createNameSection(obj);
        if (nameSection) {
            this.contentPanel.addControl(this.createSectionCard("Object", nameSection));
        }

        // Add transform controls above regular editable properties (Unity-style)
        const transformResult = this.createTransformSection(obj);
        if (transformResult) {
            this.contentPanel.addControl(this.createSectionCard("Transform", transformResult.content, transformResult.lockButton));
        }

        // Get all editable properties
        const properties = obj.getEditableProperties();

        const makeGroup = () => {
            const stack = new StackPanel();
            stack.width = "100%";
            stack.isVertical = true;
            stack.adaptHeightToChildren = true;
            stack.spacing = 10;
            return stack;
        };

        const groups = {
            identity: { title: "General", stack: makeGroup(), count: 0 },
            appearance: { title: "Appearance", stack: makeGroup(), count: 0 },
            behavior: { title: "Behavior", stack: makeGroup(), count: 0 },
            navigation: { title: "Navigation", stack: makeGroup(), count: 0 },
            advanced: { title: "Advanced", stack: makeGroup(), count: 0 },
        };

        // Create controls for each property
        for (const prop of properties) {
            const propertyContainer = this.createPropertyControl(obj, prop);
            if (propertyContainer) {
                const groupKey = this.getPropertyGroup(prop);
                const group = groups[groupKey];
                group.stack.addControl(propertyContainer);
                group.count += 1;
            }
        }

        [groups.identity, groups.appearance, groups.behavior, groups.navigation, groups.advanced].forEach((group) => {
            if (group.count > 0) {
                this.contentPanel!.addControl(this.createSectionCard(group.title, group.stack));
            }
        });

        // Show the panel
        this.panel.isVisible = true;
        this.panel.isPointerBlocker = true;
    }

    /**
     * Clear the panel and unsubscribe from property changes
     */
    public clear() {
        if (this.currentObject?.onDeselected) {
            this.currentObject.onDeselected();
        }

        if (this.propertyChangeUnsubscribe) {
            this.propertyChangeUnsubscribe();
            this.propertyChangeUnsubscribe = null;
        }

        if (this.layoutChangeUnsubscribe) {
            this.layoutChangeUnsubscribe();
            this.layoutChangeUnsubscribe = null;
        }

        this.controlUpdateHandlers.clear();
        this.detachTransformObserver();
        this.currentObject = null;

        if (this.contentPanel) {
            this.contentPanel.clearControls();
        }

        // Hide the panel and disable pointer blocking
        this.panel.isVisible = false;
        this.panel.isPointerBlocker = false;
    }

    private detachTransformObserver(): void {
        if (
            this.transformTarget &&
            this.transformObserver &&
            this.transformTarget.onAfterWorldMatrixUpdateObservable
        ) {
            this.transformTarget.onAfterWorldMatrixUpdateObservable.remove(this.transformObserver);
        }

        this.transformTarget = null;
        this.transformObserver = null;
        this.detachTransformTabNavigation();
    }

    private detachTransformTabNavigation(): void {
        if (this.transformTabKeydownHandler) {
            window.removeEventListener("keydown", this.transformTabKeydownHandler);
            this.transformTabKeydownHandler = null;
        }
    }

    private getTransformTarget(obj: IEditableObject): any {
        const candidate = (obj as any).mesh || (obj as any).rootMesh || (obj as any)._mesh || null;

        if (
            candidate &&
            candidate.position &&
            candidate.rotation !== undefined &&
            candidate.scaling
        ) {
            return candidate;
        }

        return null;
    }

    private createNameSection(obj: IEditableObject): Control | null {
        const target = this.getTransformTarget(obj);
        if (!target) return null;

        const section = new Grid();
        section.width = 1;
        section.height = "30px";
        section.addColumnDefinition(0.35);
        section.addColumnDefinition(0.65);
        section.addRowDefinition(30, true);

        const label = new TextBlock();
        label.text = "Name";
        label.height = "30px";
        label.fontSize = 12;
        label.fontWeight = "600";
        label.color = PropertiesPanel.THEME.textSecondary;
        label.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
        label.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
        label.paddingRight = "10px";
        section.addControl(label, 0, 0);

        const inputBackground = this.createInputBackground();
        inputBackground.height = "24px";
        inputBackground.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;

        const input = new InputText();
        input.width = "100%";
        input.height = "24px";
        this.styleInput(input);
        input.text = target.name || "";

        input.onTextChangedObservable.add(() => {
            target.name = input.text;
        });

        inputBackground.addControl(input);
        section.addControl(inputBackground, 0, 1);

        return section;
    }

    private createTransformSection(obj: IEditableObject): { content: Control; lockButton: Control } | null {
        const target = this.getTransformTarget(obj);
        if (!target) return null;

        this.detachTransformObserver();
        this.transformTarget = target;
        ensureTransformLockObserver(target);
        let transformLocked = isTransformLocked(target);

        const section = new StackPanel();
        section.width = 1;
        section.isVertical = true;
        section.adaptHeightToChildren = true;
        section.spacing = 5;

        const lockButton = Button.CreateSimpleButton("TransformLockButton", "");
        lockButton.width = "24px";
        lockButton.height = "24px";
        lockButton.thickness = 0;
        lockButton.cornerRadius = 3;
        lockButton.color = "#FFFFFF";
        lockButton.alpha = 0.9;
        if (lockButton.textBlock) {
            lockButton.textBlock.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
            lockButton.textBlock.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
            lockButton.textBlock.color = "#FFFFFF";
            lockButton.textBlock.fontSizeInPixels = 14;
        }

        const positionRow = this.createTransformRow(
            "Position",
            () => ({
                x: Number(target.position?.x ?? 0),
                y: Number(target.position?.y ?? 0),
                z: Number(target.position?.z ?? 0),
            }),
            (axis, value) => {
                if (transformLocked) {
                    return;
                }

                if (target.position) {
                    target.position[axis] = value;
                }
            },
            () => transformLocked
        );

        const rotationRow = this.createTransformRow(
            "Rotation",
            () => {
                const euler = target.rotationQuaternion?.toEulerAngles
                    ? target.rotationQuaternion.toEulerAngles()
                    : target.rotation;

                return {
                    x: Number((euler?.x ?? 0) * 180 / Math.PI),
                    y: Number((euler?.y ?? 0) * 180 / Math.PI),
                    z: Number((euler?.z ?? 0) * 180 / Math.PI),
                };
            },
            (axis, value) => {
                if (transformLocked) {
                    return;
                }

                const currentEuler = target.rotationQuaternion?.toEulerAngles
                    ? target.rotationQuaternion.toEulerAngles()
                    : target.rotation;

                if (target.rotationQuaternion) {
                    target.rotationQuaternion = null;
                }

                if (!target.rotation) {
                    target.rotation = { x: 0, y: 0, z: 0 };
                }

                if (currentEuler) {
                    target.rotation.x = currentEuler.x ?? 0;
                    target.rotation.y = currentEuler.y ?? 0;
                    target.rotation.z = currentEuler.z ?? 0;
                }

                target.rotation[axis] = (value * Math.PI) / 180;
            },
            () => transformLocked
        );

        const scaleRow = this.createTransformRow(
            "Scale",
            () => ({
                x: Number(target.scaling?.x ?? 1),
                y: Number(target.scaling?.y ?? 1),
                z: Number(target.scaling?.z ?? 1),
            }),
            (axis, value) => {
                if (transformLocked) {
                    return;
                }

                if (target.scaling) {
                    target.scaling[axis] = value;
                }
            },
            () => transformLocked
        );

        section.addControl(positionRow.container);
        section.addControl(rotationRow.container);
        section.addControl(scaleRow.container);

        this.configureTransformTabNavigation([
            positionRow.inputs.x,
            positionRow.inputs.y,
            positionRow.inputs.z,
            rotationRow.inputs.x,
            rotationRow.inputs.y,
            rotationRow.inputs.z,
            scaleRow.inputs.x,
            scaleRow.inputs.y,
            scaleRow.inputs.z,
        ]);

        const updateLockButton = () => {
            if (lockButton.textBlock) {
                lockButton.textBlock.text = transformLocked ? "\u{1F512}" : "\u{1F513}";
                lockButton.textBlock.fontSizeInPixels = 14;
                lockButton.textBlock.color = "#FFFFFF";
                lockButton.textBlock.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_CENTER;
                lockButton.textBlock.textVerticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
            }
            lockButton.background = transformLocked ? PropertiesPanel.THEME.danger : PropertiesPanel.THEME.neutral;
            lockButton.alpha = transformLocked ? 1 : 0.9;
            lockButton.hoverCursor = "pointer";
        };

        const updateTransformUI = () => {
            positionRow.update();
            rotationRow.update();
            scaleRow.update();
        };

        lockButton.onPointerUpObservable.add(() => {
            transformLocked = setTransformLocked(target, !transformLocked);
            updateLockButton();
            updateTransformUI();

            // Detach gizmo when locking so the mesh can't be dragged.
            // Don't toggle positionGizmoEnabled/boundingBoxGizmoEnabled —
            // that recreates gizmo instances and loses custom styling.
            const gizmoManager = (this.scene as any)?.gizmoManager;
            if (gizmoManager && transformLocked && gizmoManager.attachedMesh === target) {
                suppressNextPanelClear.value = true;
                gizmoManager.attachToMesh(null);
            }
        });

        updateLockButton();
        updateTransformUI();

        if (target.onAfterWorldMatrixUpdateObservable) {
            this.transformObserver = target.onAfterWorldMatrixUpdateObservable.add(() => {
                updateTransformUI();
            });
        }

        return { content: section, lockButton };
    }

    private createTransformRow(
        rowLabel: string,
        getValues: () => { x: number; y: number; z: number },
        setAxisValue: (axis: "x" | "y" | "z", value: number) => void,
        isLocked: () => boolean
    ): { container: StackPanel; update: () => void; inputs: Record<"x" | "y" | "z", InputText> } {
        const container = new StackPanel();
        container.width = "100%";
        container.isVertical = true;
        container.adaptHeightToChildren = true;
        container.spacing = 4;

        const label = new TextBlock();
        label.text = rowLabel;
        label.width = "100%";
        label.height = "18px";
        label.fontSize = 11;
        label.color = PropertiesPanel.THEME.textSecondary;
        label.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
        container.addControl(label);

        const axisRow = new Grid();
        axisRow.width = "100%";
        axisRow.height = "38px";
        axisRow.addColumnDefinition(1);
        axisRow.addColumnDefinition(1);
        axisRow.addColumnDefinition(1);
        axisRow.addRowDefinition(1);
        container.addControl(axisRow);

        const isEditing: Record<"x" | "y" | "z", boolean> = {
            x: false,
            y: false,
            z: false,
        };
        let isInternalUpdate = false;

        const axisInputs: Record<"x" | "y" | "z", InputText> = {
            x: this.createTransformAxisInput(
                "x",
                getValues,
                setAxisValue,
                isLocked,
                () => isInternalUpdate,
                (editing) => {
                    isEditing.x = editing;
                }
            ),
            y: this.createTransformAxisInput(
                "y",
                getValues,
                setAxisValue,
                isLocked,
                () => isInternalUpdate,
                (editing) => {
                    isEditing.y = editing;
                }
            ),
            z: this.createTransformAxisInput(
                "z",
                getValues,
                setAxisValue,
                isLocked,
                () => isInternalUpdate,
                (editing) => {
                    isEditing.z = editing;
                }
            ),
        };

        (Object.keys(axisInputs) as Array<"x" | "y" | "z">).forEach((axis, index) => {
            const axisColors: Record<"x" | "y" | "z", string> = {
                x: PropertiesPanel.THEME.axisX,
                y: PropertiesPanel.THEME.axisY,
                z: PropertiesPanel.THEME.axisZ,
            };

            const axisContainer = new StackPanel();
            axisContainer.width = 1;
            axisContainer.isVertical = true;
            axisContainer.height = "38px";
            axisContainer.paddingLeft = index === 0 ? "0px" : "3px";
            axisContainer.paddingRight = index === 2 ? "0px" : "3px";
            axisContainer.spacing = 2;

            const axisLabel = new TextBlock();
            axisLabel.text = axis.toUpperCase();
            axisLabel.width = "100%";
            axisLabel.height = "12px";
            axisLabel.fontSize = 9;
            axisLabel.color = axisColors[axis];
            axisLabel.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
            axisContainer.addControl(axisLabel);

            const bg = this.createInputBackground();
            bg.addControl(axisInputs[axis]);
            axisContainer.addControl(bg);
            axisRow.addControl(axisContainer, 0, index);
        });

        return {
            container,
            inputs: axisInputs,
            update: () => {
                const values = getValues();
                const locked = isLocked();
                isInternalUpdate = true;
                try {
                    axisInputs.x.isReadOnly = locked;
                    axisInputs.y.isReadOnly = locked;
                    axisInputs.z.isReadOnly = locked;
                    axisInputs.x.alpha = locked ? 0.6 : 1;
                    axisInputs.y.alpha = locked ? 0.6 : 1;
                    axisInputs.z.alpha = locked ? 0.6 : 1;

                    if (!isEditing.x) {
                        axisInputs.x.text = Number.isFinite(values.x) ? values.x.toFixed(2) : "0.00";
                    }
                    if (!isEditing.y) {
                        axisInputs.y.text = Number.isFinite(values.y) ? values.y.toFixed(2) : "0.00";
                    }
                    if (!isEditing.z) {
                        axisInputs.z.text = Number.isFinite(values.z) ? values.z.toFixed(2) : "0.00";
                    }
                } finally {
                    isInternalUpdate = false;
                }
            }
        };
    }

    private configureTransformTabNavigation(inputs: InputText[]): void {
        this.detachTransformTabNavigation();

        this.transformTabKeydownHandler = (event: KeyboardEvent) => {
            if (event.key !== "Tab") {
                return;
            }

            const host = (inputs[0] as any)?._host;
            const focusedControl = host?.focusedControl;
            const currentIndex = inputs.findIndex((input) => input === focusedControl);

            if (currentIndex === -1) {
                return;
            }

            event.preventDefault();
            event.stopPropagation();

            const direction = event.shiftKey ? -1 : 1;
            const nextIndex = (currentIndex + direction + inputs.length) % inputs.length;
            this.focusGuiInput(inputs[nextIndex]);
        };

        window.addEventListener("keydown", this.transformTabKeydownHandler);

        inputs.forEach((input) => {
            input.tabIndex = -1;
        });
    }

    private focusGuiInput(input: InputText): void {
        const host = (input as any)?._host;

        if (host && typeof host.moveFocusToControl === "function") {
            host.moveFocusToControl(input);
            this.selectGuiInputText(input);
            return;
        }

        if (host && "focusedControl" in host) {
            host.focusedControl = input;
            this.selectGuiInputText(input);
            return;
        }

        const focusFn = (input as any)?.focus;
        if (typeof focusFn === "function") {
            focusFn.call(input);
            this.selectGuiInputText(input);
        }
    }

    private selectGuiInputText(input: InputText): void {
        window.setTimeout(() => {
            const host = (input as any)?._host;
            if (host?.focusedControl !== input) {
                return;
            }

            if (typeof input.selectAllText === "function") {
                input.selectAllText();
            }
        }, 0);
    }

    private createTransformAxisInput(
        axis: "x" | "y" | "z",
        getValues: () => { x: number; y: number; z: number },
        setAxisValue: (axis: "x" | "y" | "z", value: number) => void,
        isLocked: () => boolean,
        isInternalUpdate: () => boolean,
        onEditingChange: (editing: boolean) => void
    ): InputText {
        const input = new InputText();
        input.width = "100%";
        input.height = "24px";
        input.onFocusSelectAll = true;
        this.styleInput(input);

        input.onFocusObservable.add(() => {
            if (isLocked()) {
                onEditingChange(false);
                return;
            }

            onEditingChange(true);
        });

        input.onTextChangedObservable.add(() => {
            if (isInternalUpdate() || isLocked()) {
                return;
            }

            const value = Number.parseFloat(input.text);
            if (Number.isFinite(value)) {
                setAxisValue(axis, value);
            }
        });

        input.onBlurObservable.add(() => {
            onEditingChange(false);

            if (isLocked()) {
                const current = getValues();
                input.text = Number.isFinite(current[axis]) ? current[axis].toFixed(2) : "0.00";
                return;
            }

            const value = Number.parseFloat(input.text);
            if (Number.isFinite(value)) {
                setAxisValue(axis, value);
                input.text = value.toFixed(2);
                return;
            }

            const current = getValues();
            input.text = Number.isFinite(current[axis]) ? current[axis].toFixed(2) : "0.00";
        });

        return input;
    }

    private createPropertyControl(obj: IEditableObject, prop: any): Control | null {
        // Create the appropriate control based on type
        let inputControl: Control | null = null;

        switch (prop.type) {
            case PropertyType.String:
                inputControl = this.createStringInput(obj, prop);
                break;
            case PropertyType.Number:
                inputControl = this.createNumberInput(obj, prop);
                break;
            case PropertyType.Boolean:
                inputControl = this.createBooleanInput(obj, prop);
                break;
            case PropertyType.Slider:
                inputControl = this.createSliderInput(obj, prop);
                break;
            case PropertyType.Color:
                inputControl = this.createColorInput(obj, prop);
                break;
            case PropertyType.NavigationOptions:
                inputControl = this.createNavigationOptionsInput(obj, prop);
                break;
            case PropertyType.Copyable:
                inputControl = this.createCopyableInput(obj, prop);
                break;
            default:
                console.warn(`Unsupported property type: ${prop.type}`);
        }

        if (!inputControl) {
            return null;
        }

        // Keep theme selector full-width so option buttons get enough room.
        if (prop.key === "uiPanelTheme") {
            const container = new StackPanel();
            container.width = 1;
            container.isVertical = true;
            container.adaptHeightToChildren = true;
            container.spacing = 8;
            container.paddingTop = "6px";
            container.paddingBottom = "6px";

            const label = new TextBlock();
            label.text = prop.name;
            label.height = "20px";
            label.fontSize = 12;
            label.fontWeight = "600";
            label.color = PropertiesPanel.THEME.textSecondary;
            label.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;

            container.addControl(label);
            container.addControl(inputControl);
            return container;
        }

        // For complex controls that need full width, keep vertical stacking.
        const complexTypes = [PropertyType.NavigationOptions, PropertyType.Color];
        if (complexTypes.includes(prop.type)) {
            const container = new StackPanel();
            container.width = 1;
            container.isVertical = true;
            container.adaptHeightToChildren = true;
            container.spacing = 10;
            container.paddingTop = "6px";
            container.paddingBottom = "6px";

            const label = new TextBlock();
            label.text = prop.name;
            label.height = "20px";
            label.fontSize = 12;
            label.fontWeight = "600";
            label.color = PropertiesPanel.THEME.textSecondary;
            label.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
            container.addControl(label);
            container.addControl(inputControl);

            return container;
        }

        // For simple controls, use side-by-side layout with explicit row height.
        const rowHeight = prop.type === PropertyType.Slider ? 34 : 30;
        const container = new Grid();
        container.width = 1;
        container.height = `${rowHeight}px`;
        container.addColumnDefinition(0.35);
        container.addColumnDefinition(0.65);
        container.addRowDefinition(rowHeight, true);

        const label = new TextBlock();
        label.text = prop.name;
        label.height = `${rowHeight}px`;
        label.fontSize = 12;
        label.fontWeight = "600";
        label.color = PropertiesPanel.THEME.textSecondary;
        label.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
        label.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
        label.paddingRight = "10px";
        container.addControl(label, 0, 0);

        const inputWrapper = new Rectangle();
        inputWrapper.width = "100%";
        inputWrapper.height = `${rowHeight}px`;
        inputWrapper.thickness = 0;
        inputWrapper.background = "#00000000";
        inputWrapper.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
        inputWrapper.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
        inputWrapper.addControl(inputControl);
        container.addControl(inputWrapper, 0, 1);

        return container;
    }

    private createStringInput(obj: IEditableObject, prop: any): Container {
        // Render enum-like strings as segmented buttons when options are provided.
        if (Array.isArray(prop.options) && prop.options.length > 0) {
            return this.createOptionSelectorInput(obj, prop);
        }

        // If browsable, create a container with input + browse button
        if (prop.browsable) {
            // Use Grid instead of horizontal StackPanel so that the input cell
            // can use a percentage width without triggering a BJS warning.
            const container = new Grid();
            container.width = "100%";
            container.height = "26px";
            container.addColumnDefinition(1, false);  // flexible input column
            container.addColumnDefinition(72, true);  // 72 px for Browse button
            container.addRowDefinition(26, true);

            // Input field
            const inputBackground = this.createInputBackground();

            const input = new InputText();
            input.width = "100%";
            input.height = "26px";
            this.styleInput(input, prop.readonly || false);
            input.text = obj.getPropertyValue(prop.key) || "";
            if (prop.readonly) {
                inputBackground.background = "#EEF1F5";
            }

            inputBackground.addControl(input);

            // Browse button
            const browseBtn = Button.CreateSimpleButton("browse_" + prop.key, "Browse");
            browseBtn.width = "68px";
            browseBtn.height = "26px";
            this.styleButton(browseBtn, 'accent');
            browseBtn.cornerRadius = 6;
            browseBtn.fontSize = 12;
            browseBtn.fontWeight = "600";

            // Handle browse button click
            browseBtn.onPointerUpObservable.add(() => {
                if (this.scene && (this.scene as any).openAssetPicker) {
                    (this.scene as any).openAssetPicker({
                        assetType: prop.browseAssetType || 'all',
                        title: `Select ${prop.browseAssetType || 'Asset'}`,
                        onSelect: (asset: any) => {
                            // Update the input
                            input.text = asset.url;
                            
                            // For dome/environment assets, we need to handle type detection
                            if (prop.browseAssetType === 'environment' && asset) {
                                // Detect if it's a video asset
                                let isVideo = false;
                                
                                if (asset.metadata?.mimeType?.startsWith('video/')) {
                                    isVideo = true;
                                } else if (asset.url) {
                                    const videoExtensions = ['.mp4', '.webm', '.ogg', '.mov', '.avi', '.mkv'];
                                    const lowerUrl = asset.url.toLowerCase();
                                    isVideo = videoExtensions.some((ext: string) => lowerUrl.endsWith(ext));
                                }
                                
                                // Set the pending type on the object (works for CreateDome directly)
                                // and also on any nested dome delegate (works for SceneAndDomeProperties
                                // which holds a private `dome: CreateDome | null` reference).
                                const pendingType = isVideo ? 'video' : 'photo';
                                (obj as any)._pendingAssetType = pendingType;
                                const domeDelegate = (obj as any).dome;
                                if (domeDelegate) {
                                    domeDelegate._pendingAssetType = pendingType;
                                }
                            }
                            
                            // Update the object property (this will trigger recreation in CreateDome)
                            obj.setPropertyValue(prop.key, asset.url);
                        }
                    });
                }
            });

            container.addControl(inputBackground, 0, 0);
            container.addControl(browseBtn, 0, 1);

            // Update object when input changes
            input.onTextChangedObservable.add(() => {
                if (!prop.readonly) {
                    obj.setPropertyValue(prop.key, input.text);
                }
            });

            // Store handler to update UI when property changes externally
            this.controlUpdateHandlers.set(prop.key, (value: any) => {
                input.text = value || "";
            });

            return container;
        }

        // Default string input without browse button
        const inputBackground = this.createInputBackground();

        const input = new InputText();
        input.width = "100%";
        input.height = "26px";
        this.styleInput(input, prop.readonly || false);
        input.text = obj.getPropertyValue(prop.key) || "";
        if (prop.readonly) {
            inputBackground.background = "#EEF1F5";
        }

        inputBackground.addControl(input);

        // Update object when input changes
        input.onTextChangedObservable.add(() => {
            if (!prop.readonly) {
                obj.setPropertyValue(prop.key, input.text);
            }
        });

        // Store handler to update UI when property changes externally
        this.controlUpdateHandlers.set(prop.key, (value: any) => {
            input.text = value || "";
        });

        return inputBackground;
    }

    private createOptionSelectorInput(obj: IEditableObject, prop: any): Grid {
        const options = (prop.options as string[]).map((value) => String(value));
        const container = new Grid();
        container.width = "100%";
        container.height = "28px";
        container.addRowDefinition(1);

        options.forEach(() => {
            container.addColumnDefinition(1);
        });

        const buttons: Button[] = [];

        const toLabel = (value: string): string => {
            if (!value) {
                return value;
            }
            return value.charAt(0).toUpperCase() + value.slice(1).toLowerCase();
        };

        const applySelectedStyle = (selected: string) => {
            const normalizedSelected = String(selected || '').toLowerCase();
            options.forEach((option, index) => {
                const button = buttons[index];
                if (!button) {
                    return;
                }

                const isActive = option.toLowerCase() === normalizedSelected;
                button.background = isActive ? PropertiesPanel.THEME.accent : PropertiesPanel.THEME.neutral;
                button.color = isActive ? PropertiesPanel.THEME.textOnAccent : PropertiesPanel.THEME.textPrimary;
                if (button.textBlock) {
                    button.textBlock.color = button.color;
                }
                button.thickness = isActive ? 1 : 0;
                (button as any)._isSelectedOption = isActive;
            });
        };

        options.forEach((option, index) => {
            const button = Button.CreateSimpleButton(`option_${prop.key}_${index}`, toLabel(option));
            button.width = "96%";
            button.height = "26px";
            button.cornerRadius = 6;
            button.fontSize = 12;
            button.fontWeight = "600";
            button.background = PropertiesPanel.THEME.neutral;
            button.color = PropertiesPanel.THEME.textPrimary;
            button.thickness = 0;
            if (button.textBlock) {
                button.textBlock.color = button.color;
            }
            button.onPointerEnterObservable.add(() => {
                const isSelected = Boolean((button as any)._isSelectedOption);
                button.background = isSelected ? PropertiesPanel.THEME.accentHover : PropertiesPanel.THEME.neutralHover;
            });
            button.onPointerOutObservable.add(() => {
                const isSelected = Boolean((button as any)._isSelectedOption);
                button.background = isSelected ? PropertiesPanel.THEME.accent : PropertiesPanel.THEME.neutral;
            });
            button.onPointerUpObservable.add(() => {
                if (prop.readonly) {
                    return;
                }
                obj.setPropertyValue(prop.key, option);
                applySelectedStyle(option);
            });

            if (prop.readonly) {
                button.isEnabled = false;
            }

            buttons.push(button);
            container.addControl(button, 0, index);
        });

        const currentValue = String(obj.getPropertyValue(prop.key) || options[0] || '');
        applySelectedStyle(currentValue);

        this.controlUpdateHandlers.set(prop.key, (value: any) => {
            applySelectedStyle(String(value || options[0] || ''));
        });

        return container;
    }

    private createCopyableInput(obj: IEditableObject, prop: any): Container {
        // Create a grid container with input + copy button
        const container = new Grid();
        container.width = 1; // Use full width as ratio
        container.height = "26px";
        
        // Define columns: 75% for input, 25% for button
        container.addColumnDefinition(0.75); // 75% for input field
        container.addColumnDefinition(0.25); // 25% for copy button
        container.addRowDefinition(1); // Single row

        // Input field (read-only)
        const inputBackground = this.createInputBackground("100%", "26px", 6);
        inputBackground.paddingRight = "4px"; // Spacing between input and button

        const input = new InputText();
        input.width = 1; // Full width of parent
        input.height = "26px";
        this.styleInput(input, true);
        input.paddingLeft = "4px";
        input.paddingRight = "4px";
        input.text = obj.getPropertyValue(prop.key) || "";
        inputBackground.background = "#EEF1F5";

        inputBackground.addControl(input);

        // Copy button
        const copyBtn = Button.CreateSimpleButton("copy_" + prop.key, "Copy");
        copyBtn.width = 1;
        copyBtn.height = "26px";
        this.styleButton(copyBtn, 'accent');
        copyBtn.cornerRadius = 6;
        copyBtn.fontSize = 12;
        copyBtn.fontWeight = "600";

        // Handle copy button click
        copyBtn.onPointerUpObservable.add(() => {
            const value = obj.getPropertyValue(prop.key);
            if (value && navigator.clipboard) {
                navigator.clipboard.writeText(String(value)).then(() => {
                    // Visual feedback - briefly change button text
                    const originalText = copyBtn.textBlock?.text;
                    if (copyBtn.textBlock) {
                        copyBtn.textBlock.text = "Copied!";
                        setTimeout(() => {
                            if (copyBtn.textBlock) {
                                copyBtn.textBlock.text = originalText || "Copy";
                            }
                        }, 1000);
                    }
                }).catch((err) => {
                    console.error('Failed to copy to clipboard:', err);
                });
            }
        });

        // Store handler to update UI when property changes externally
        this.controlUpdateHandlers.set(prop.key, (value: any) => {
            input.text = value || "";
        });

        // Add controls to grid
        container.addControl(inputBackground, 0, 0); // Row 0, Column 0
        container.addControl(copyBtn, 0, 1); // Row 0, Column 1

        return container;
    }

    private createNumberInput(obj: IEditableObject, prop: any): InputText {
        const input = new InputText();
        input.width = 1;
        input.height = "30px";
        this.styleInput(input, prop.readonly || false);
        input.background = prop.readonly ? "#EEF1F5" : PropertiesPanel.THEME.panelInset;
        input.thickness = 1;
        input.color = prop.readonly ? PropertiesPanel.THEME.textMuted : PropertiesPanel.THEME.textPrimary;
        input.fontSize = 12;
        input.alpha = prop.readonly ? 0.8 : 1;
        input.text = String(obj.getPropertyValue(prop.key) || 0);

        // Update object when input changes
        input.onTextChangedObservable.add(() => {
            if (!prop.readonly) {
                const value = parseFloat(input.text);
                if (!isNaN(value)) {
                    obj.setPropertyValue(prop.key, value);
                }
            }
        });

        // Store handler to update UI when property changes externally
        this.controlUpdateHandlers.set(prop.key, (value: any) => {
            input.text = String(value || 0);
        });

        return input;
    }

    private createBooleanInput(obj: IEditableObject, prop: any): Control {
        const checkbox = new Checkbox();
        checkbox.width = "16px";
        checkbox.height = "16px";
        checkbox.color = PropertiesPanel.THEME.accent;
        checkbox.background = PropertiesPanel.THEME.panelInset;
        checkbox.thickness = 1;
        const currentValue = obj.getPropertyValue(prop.key);
        checkbox.isChecked = currentValue === true;
        checkbox.isEnabled = !prop.readonly;
        checkbox.alpha = prop.readonly ? 0.65 : 1;
        checkbox.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
        
        // Update object when checkbox changes
        checkbox.onIsCheckedChangedObservable.add((value) => {
            console.log(`Checkbox ${prop.key} changed to: ${value}`);
            if (!prop.readonly) {
                obj.setPropertyValue(prop.key, value);
            }
        });

        // Store handler to update UI when property changes externally
        this.controlUpdateHandlers.set(prop.key, (value: any) => {
            checkbox.isChecked = value === true;
        });

        // Wrap checkbox in a container for consistent sizing
        const wrapper = new StackPanel();
        wrapper.width = "24px";
        wrapper.height = "24px";
        wrapper.isVertical = false;
        wrapper.verticalAlignment = Control.VERTICAL_ALIGNMENT_CENTER;
        wrapper.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;
        wrapper.addControl(checkbox);
        return wrapper;
    }

    private createSliderInput(obj: IEditableObject, prop: any): StackPanel {
        const container = new StackPanel();
        container.width = "100%";
        container.isVertical = false;
        // container.height = "30px";
        container.spacing = 10;
        // container.adaptWidthToChildren = true;
        container.adaptHeightToChildren = true;
        container.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;

        const slider = new Slider();
        slider.width = "100px";
        slider.height = "20px";
        slider.minimum = prop.min ?? 0;
        slider.maximum = prop.max ?? 100;
        slider.value = obj.getPropertyValue(prop.key) || 0;
        slider.color = PropertiesPanel.THEME.accent;
        slider.background = PropertiesPanel.THEME.panelInset;
        slider.isThumbCircle = true;
        slider.isThumbClamped = true;
        slider.thumbColor = PropertiesPanel.THEME.accentHover;
        slider.borderColor = "#00000000";
        slider.isEnabled = !prop.readonly;

        const valueInputBackground = this.createInputBackground("64px", "24px", 8);

        const valueInput = new InputText();
        valueInput.width = "100%";
        valueInput.height = "24px";
        valueInput.autoStretchWidth = true;
        valueInput.horizontalAlignment = Control.HORIZONTAL_ALIGNMENT_RIGHT;
        this.styleInput(valueInput);
        valueInput.margin = "5px";
        valueInput.fontSize = 12;
        valueInput.focusedBackground = PropertiesPanel.THEME.panelInsetFocus;
        valueInput.text = slider.value.toFixed(2);
        valueInput.onTextChangedObservable.add(() => {
            // Validate and parse the input
            const numValue = parseFloat(valueInput.text);
            if (!isNaN(numValue)) {
                // Clamp value to slider min/max
                const clampedValue = Math.max(slider.minimum, Math.min(slider.maximum, numValue));
                if (clampedValue !== numValue) {
                    valueInput.text = clampedValue.toFixed(2);
                }
            }
        });

        // Update slider and object when input loses focus or Enter is pressed
        valueInput.onBlurObservable.add(() => {
            const numValue = parseFloat(valueInput.text);
            if (!isNaN(numValue) && !prop.readonly) {
                const clampedValue = Math.max(slider.minimum, Math.min(slider.maximum, numValue));
                slider.value = clampedValue;
                valueInput.text = clampedValue.toFixed(2);
                obj.setPropertyValue(prop.key, clampedValue);
            } else {
                // Reset to current slider value if invalid
                valueInput.text = slider.value.toFixed(2);
            }
        });

        // Update object and input when slider changes
        slider.onValueChangedObservable.add((value) => {
            if (!prop.readonly) {
                valueInput.text = value.toFixed(2);
                obj.setPropertyValue(prop.key, value);
            }
        });

        // Store handler to update UI when property changes externally
        this.controlUpdateHandlers.set(prop.key, (value: any) => {
            const numValue = value || 0;
            slider.value = numValue;
            valueInput.text = numValue.toFixed(2);
        });

        container.addControl(slider);
        container.addControl(valueInputBackground);
        valueInputBackground.addControl(valueInput);
        container.paddingLeft = "2px";
        container.paddingRight = "2px";

        return container;
    }

    private createColorInput(obj: IEditableObject, prop: any): ColorPicker {
        const colorPicker = new ColorPicker();
        colorPicker.width = "100px";
        colorPicker.height = "100px";
        
        const currentColor = obj.getPropertyValue(prop.key);
        if (currentColor) {
            colorPicker.value = currentColor;
        }

        // Update object when color changes
        colorPicker.onValueChangedObservable.add((value) => {
            if (!prop.readonly) {
                obj.setPropertyValue(prop.key, value);
            }
        });

        // Store handler to update UI when property changes externally
        this.controlUpdateHandlers.set(prop.key, (value: any) => {
            if (value) {
                colorPicker.value = value;
            }
        });

        return colorPicker;
    }

    private createNavigationOptionsInput(obj: IEditableObject, prop: any): StackPanel {
        const container = new StackPanel();
        container.width = "100%";
        container.isVertical = true;
        container.adaptHeightToChildren = true;
        container.spacing = 8;

        const options = obj.getPropertyValue(prop.key) || [];

        // Create UI for each option

        // Create UI for each option
        options.forEach((option: any, index: number) => {
            const optionContainer = this.createOptionControl(obj, prop.key, option, index);
            container.addControl(optionContainer);
        });

        // Show "Add Option" button only when there are no options
        if (options.length === 0) {
            const addButton = Button.CreateSimpleButton("add_option", "+ Add Option");
            addButton.width = "100%";
            addButton.height = "30px";
            this.styleButton(addButton, 'accent');
            addButton.cornerRadius = 4;
            addButton.fontSize = 12;
            addButton.fontWeight = "600";
            addButton.paddingTop = "4px";
            addButton.paddingBottom = "4px";

            addButton.onPointerUpObservable.add(() => {
                // Add new option
                const newOptions = [{ label: "New Option", targetSceneId: "" }];
                obj.setPropertyValue(prop.key, newOptions);
                
                // Rebuild the UI
                if (this.currentObject) {
                    this.populate(this.currentObject);
                }
            });

            container.addControl(addButton);
        }

        // Note: Don't register a handler that repopulates the entire panel
        // The add/delete/edit buttons already handle rebuilding when needed

        return container;
    }

    private createOptionControl(obj: IEditableObject, propKey: string, option: any, index: number): StackPanel {
        const container = new StackPanel();
        container.width = "100%";
        container.isVertical = true;
        container.height = "140px";
        container.spacing = 4;

        // Option header with add and delete buttons
        // Use Grid instead of horizontal StackPanel so that headerText can use
        // a percentage width without triggering a BJS warning.
        const headerContainer = new Grid();
        headerContainer.width = "100%";
        headerContainer.height = "30px";
        headerContainer.addColumnDefinition(1, false);  // flexible text column
        headerContainer.addColumnDefinition(84, true);  // Add button
        headerContainer.addColumnDefinition(84, true);  // Delete button
        headerContainer.addRowDefinition(30, true);

        const headerText = new TextBlock();
        headerText.text = `Option ${index + 1}`;
        headerText.width = "100%"; // safe inside a Grid cell
        headerText.height = "20px";
        headerText.fontSize = 11;
        headerText.fontWeight = "bold";
        headerText.color = PropertiesPanel.THEME.textMuted;
        headerText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;

        const addButton = Button.CreateSimpleButton(`add_${index}`, "Add");
        addButton.width = "76px";
        addButton.height = "26px";
        this.styleButton(addButton, 'accent');
        addButton.cornerRadius = 6;
        addButton.fontSize = 12;
        addButton.fontWeight = "600";

        addButton.onPointerUpObservable.add(() => {
            const options = obj.getPropertyValue(propKey) || [];
            const newOptions = [...options];
            // Insert new option after current index
            newOptions.splice(index + 1, 0, { label: "New Option", targetSceneId: "" });
            obj.setPropertyValue(propKey, newOptions);
            
            // Rebuild the UI
            if (this.currentObject) {
                this.populate(this.currentObject);
            }
        });

        const deleteButton = Button.CreateSimpleButton(`delete_${index}`, "Delete");
        deleteButton.width = "76px";
        deleteButton.height = "26px";
        this.styleButton(deleteButton, 'danger');
        deleteButton.cornerRadius = 6;
        deleteButton.fontSize = 12;
        deleteButton.fontWeight = "600";

        deleteButton.onPointerUpObservable.add(() => {
            const options = obj.getPropertyValue(propKey) || [];
            const newOptions = options.filter((_: any, i: number) => i !== index);
            obj.setPropertyValue(propKey, newOptions);
            
            // Rebuild the UI
            if (this.currentObject) {
                this.populate(this.currentObject);
            }
        });

        headerContainer.addControl(headerText, 0, 0);
        headerContainer.addControl(addButton, 0, 1);
        headerContainer.addControl(deleteButton, 0, 2);
        container.addControl(headerContainer);

        // Label input
        const labelContainer = new StackPanel();
        labelContainer.width = "100%";
        labelContainer.isVertical = true;
        labelContainer.height = "48px";
        labelContainer.spacing = 2;

        const labelText = new TextBlock();
        labelText.text = "Label";
        labelText.height = "16px";
        labelText.fontSize = 10;
        labelText.color = PropertiesPanel.THEME.textSecondary;
        labelText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;

        const labelInputBg = this.createInputBackground();

        const labelInput = new InputText();
        labelInput.width = "100%";
        labelInput.height = "24px";
        this.styleInput(labelInput);
        labelInput.text = option.label || "";

        labelInput.onTextChangedObservable.add(() => {
            const options = obj.getPropertyValue(propKey) || [];
            const newOptions = [...options];
            newOptions[index] = { ...newOptions[index], label: labelInput.text };
            obj.setPropertyValue(propKey, newOptions);
        });

        labelInputBg.addControl(labelInput);
        labelContainer.addControl(labelText);
        labelContainer.addControl(labelInputBg);
        container.addControl(labelContainer);

        // Target Scene ID input
        const sceneContainer = new StackPanel();
        sceneContainer.width = "100%";
        sceneContainer.isVertical = true;
        sceneContainer.height = "48px";
        sceneContainer.spacing = 2;

        const sceneText = new TextBlock();
        sceneText.text = "Target Scene ID";
        sceneText.height = "16px";
        sceneText.fontSize = 10;
        sceneText.color = PropertiesPanel.THEME.textSecondary;
        sceneText.textHorizontalAlignment = Control.HORIZONTAL_ALIGNMENT_LEFT;

        const sceneInputBg = this.createInputBackground();

        const sceneInput = new InputText();
        sceneInput.width = "100%";
        sceneInput.height = "24px";
        this.styleInput(sceneInput);
        sceneInput.text = option.targetSceneId || "";

        sceneInput.onTextChangedObservable.add(() => {
            const options = obj.getPropertyValue(propKey) || [];
            const newOptions = [...options];
            newOptions[index] = { ...newOptions[index], targetSceneId: sceneInput.text };
            obj.setPropertyValue(propKey, newOptions);
        });

        sceneInputBg.addControl(sceneInput);
        sceneContainer.addControl(sceneText);
        sceneContainer.addControl(sceneInputBg);
        container.addControl(sceneContainer);

        // Add separator
        const separator = new Rectangle();
        separator.width = "100%";
        separator.height = "1px";
        separator.background = PropertiesPanel.THEME.panelBorder;
        separator.thickness = 0;
        container.addControl(separator);

        return container;
    }

    /**
     * Check if the panel is currently populated
     */
    public isPopulated(): boolean {
        return this.currentObject !== null;
    }

    /**
     * Get the currently selected object
     */
    public getCurrentObject(): IEditableObject | null {
        return this.currentObject;
    }
}
