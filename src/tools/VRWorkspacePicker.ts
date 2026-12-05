import {cloudEnabled,listCloud} from '../api/cloud';
/**
 * VRWorkspacePicker - Workspace selection UI for VR mode
 * 
 * Creates a 3D floating panel in VR that displays available workspaces
 * from the public/workspaces folder. Users can select a workspace using
 * hand gestures/controllers.
 */

import { Color3, CreatePlane, Mesh, Quaternion, SixDofDragBehavior, StandardMaterial, TargetCamera, Vector3, type Scene } from '@babylonjs/core';
import { AdvancedDynamicTexture, Button, Control, Rectangle, ScrollViewer, StackPanel, TextBlock } from '@babylonjs/gui';

import type { SceneManager } from './SceneManager';
import { getUIPanelPalette, UIPanelTheme, UIPanelThemeManager, type UIPanelTheme as UIPanelThemeValue } from '../ui/UIPanelTheme';

export interface WorkspaceInfo {
    id?: string;
    name: string;
    url: string;
}

export class VRWorkspacePicker {
    public mesh: Mesh;
    private adt: AdvancedDynamicTexture;
    private sceneManager: SceneManager;
    private onWorkspaceSelected?: (url: string) => void;
    private _mainContainer: Rectangle | null = null;
    private _headerContainer: Rectangle | null = null;
    private _headerText: TextBlock | null = null;
    private _scrollViewer: ScrollViewer | null = null;
    private _workspaceButtons: Button[] = [];
    private _themeUnsubscribe: (() => void) | null = null;
    private _activeTheme: UIPanelThemeValue = UIPanelTheme.Dark;

    constructor(
        scene: Scene,
        sceneManager: SceneManager,
        workspaces: WorkspaceInfo[],
        onWorkspaceSelected?: (url: string) => void,
        camera?: TargetCamera
    ) {
        this.sceneManager = sceneManager;
        this.onWorkspaceSelected = onWorkspaceSelected;
        this._activeTheme = UIPanelThemeManager.getTheme();

        // Create the mesh panel
        const width = 2.5;
        const height = 2.0;
        
        this.mesh = CreatePlane('VRWorkspacePicker', { width, height }, scene);

        // Position the panel in front of the camera's current view direction.
        // CreatePlane's front face has its normal in local -Z.
        // Setting the panel's rotationQuaternion to the camera's means local -Z
        // maps to -cameraForward in world space, pointing directly back at the
        // camera — correct facing with no mirroring.
        const distance = 2.5;
        if (camera) {
            const forward = camera.getForwardRay(1).direction;
            this.mesh.position = camera.position.add(forward.scale(distance));
            this.mesh.rotationQuaternion = camera.rotationQuaternion?.clone()
                ?? Quaternion.FromEulerAngles(camera.rotation.x, camera.rotation.y, camera.rotation.z);
        } else {
            // Fallback: place directly in front at world origin with identity rotation
            // (front face -Z normal faces toward -Z, suitable for a camera at origin looking +Z)
            this.mesh.position = new Vector3(0, 1.6, 2.5);
        }

        this.mesh.isPickable = true; // Enable picking for drag behavior
        
        // Add 6DOF drag behavior for VR - allows users to grab and move the panel
        const dragBehavior = new SixDofDragBehavior();
        dragBehavior.allowMultiPointer = false; // One hand at a time
        dragBehavior.draggableMeshes = null; // Can be moved freely
        this.mesh.addBehavior(dragBehavior);
        
        // Create material
        const material = new StandardMaterial('VRWorkspacePickerMaterial', scene);
        material.diffuseColor = new Color3(0.1, 0.1, 0.1);
        material.emissiveColor = new Color3(0.05, 0.05, 0.05);
        material.specularColor = new Color3(0, 0, 0);
        this.mesh.material = material;

        // Create GUI texture
        const textureWidth = 1024;
        const textureHeight = 820;
        this.adt = AdvancedDynamicTexture.CreateForMesh(this.mesh, textureWidth, textureHeight, false);

        // Build the UI
        this.createUI(workspaces);

        this._themeUnsubscribe = UIPanelThemeManager.subscribe((theme) => {
            this._applyTheme(theme);
        });
    }

    private createUI(workspaces: WorkspaceInfo[]): void {
        const palette = getUIPanelPalette(this._activeTheme);

        // Main container
        const mainContainer = new Rectangle('MainContainer');
        mainContainer.width = 1;
        mainContainer.height = 1;
        mainContainer.thickness = palette.panelThickness;
        mainContainer.color = palette.panelBorder;
        mainContainer.background = palette.panelBackgroundSolid;
        mainContainer.cornerRadius = 20;
        mainContainer.shadowColor = palette.panelShadowColor;
        mainContainer.shadowBlur = palette.panelShadowBlur;
        mainContainer.shadowOffsetX = 0;
        mainContainer.shadowOffsetY = palette.panelShadowOffsetY;
        this.adt.addControl(mainContainer);
        this._mainContainer = mainContainer;

        // Header
        const header = new Rectangle('Header');
        header.width = 1;
        header.height = '100px';
        header.thickness = 0;
        header.background = palette.panelHeaderBackground;
        header.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
        mainContainer.addControl(header);
        this._headerContainer = header;

        const headerText = new TextBlock('HeaderText', 'Select Workspace');
        headerText.color = palette.textPrimary;
        headerText.fontSize = 48;
        headerText.fontWeight = 'bold';
        header.addControl(headerText);
        this._headerText = headerText;

        // Scroll viewer for workspace list
        const scrollViewer = new ScrollViewer('ScrollViewer');
        scrollViewer.width = 0.95;
        scrollViewer.height = '650px';
        scrollViewer.top = '110px';
        scrollViewer.thickness = 0;
        scrollViewer.barColor = palette.scrollBarColor;
        scrollViewer.barBackground = palette.scrollBarBackground;
        scrollViewer.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
        mainContainer.addControl(scrollViewer);
        this._scrollViewer = scrollViewer;

        // Stack panel for workspace buttons
        const stackPanel = new StackPanel('WorkspaceStack');
        stackPanel.width = 1;
        stackPanel.verticalAlignment = Control.VERTICAL_ALIGNMENT_TOP;
        scrollViewer.addControl(stackPanel);

        // Add workspace buttons
        workspaces.forEach((workspace, index) => {
            const button = this.createWorkspaceButton(workspace, index);
            stackPanel.addControl(button);
        });

        // Add some padding at bottom
        const spacer = new Rectangle('Spacer');
        spacer.height = '20px';
        spacer.thickness = 0;
        stackPanel.addControl(spacer);
    }

    private createWorkspaceButton(workspace: WorkspaceInfo, index: number): Button {
        const palette = getUIPanelPalette(this._activeTheme);
        const button = Button.CreateSimpleButton(`WorkspaceBtn_${index}`, workspace.name);
        button.width = 0.95;
        button.height = '80px';
        button.color = palette.accentButtonText;
        button.fontSize = 36;
        button.background = palette.accentButtonBackground;
        button.thickness = palette.accentButtonThickness;
        button.cornerRadius = palette.buttonCornerRadius;
        button.paddingTop = '10px';
        button.paddingBottom = '10px';
        button.hoverCursor = 'pointer';
        this._workspaceButtons.push(button);

        // Hover effects
        button.onPointerEnterObservable.add(() => {
            const activePalette = getUIPanelPalette(this._activeTheme);
            button.background = activePalette.accentButtonHoverBackground;
            button.color = activePalette.accentButtonText;
        });

        button.onPointerOutObservable.add(() => {
            const activePalette = getUIPanelPalette(this._activeTheme);
            button.background = activePalette.accentButtonBackground;
            button.color = activePalette.accentButtonText;
        });

        // Click handler
        button.onPointerClickObservable.add(() => {
            this.selectWorkspace(workspace);
        });

        return button;
    }

    private _applyTheme(theme: UIPanelThemeValue): void {
        this._activeTheme = theme;
        const palette = getUIPanelPalette(theme);

        if (this._mainContainer) {
            this._mainContainer.thickness = palette.panelThickness;
            this._mainContainer.color = palette.panelBorder;
            this._mainContainer.background = palette.panelBackgroundSolid;
            this._mainContainer.shadowColor = palette.panelShadowColor;
            this._mainContainer.shadowBlur = palette.panelShadowBlur;
            this._mainContainer.shadowOffsetY = palette.panelShadowOffsetY;
        }

        if (this._headerContainer) {
            this._headerContainer.background = palette.panelHeaderBackground;
        }

        if (this._headerText) {
            this._headerText.color = palette.textPrimary;
        }

        if (this._scrollViewer) {
            this._scrollViewer.barColor = palette.scrollBarColor;
            this._scrollViewer.barBackground = palette.scrollBarBackground;
        }

        this._workspaceButtons.forEach((button) => {
            button.background = palette.accentButtonBackground;
            button.color = palette.accentButtonText;
            button.thickness = palette.accentButtonThickness;
            button.cornerRadius = palette.buttonCornerRadius;
        });
    }

    private async selectWorkspace(workspace: WorkspaceInfo): Promise<void> {
        console.log('Loading workspace:', workspace.name);
        
        try {
            // Load the workspace
            await this.sceneManager.loadWorkspaceFromURL(workspace.url);
            this.sceneManager.setServerWorkspaceId(workspace.id ?? null);
            
            // Notify callback
            this.onWorkspaceSelected?.(workspace.url);
            
            // Hide/dispose this picker
            this.dispose();
        } catch (error) {
            console.error('Failed to load workspace:', error);
            // TODO: Show error message in UI
        }
    }

    /**
     * Show the picker (make visible)
     */
    public show(): void {
        this.mesh.setEnabled(true);
    }

    /**
     * Hide the picker
     */
    public hide(): void {
        this.mesh.setEnabled(false);
    }

    /**
     * Clean up resources
     */
    public dispose(): void {
        if (this._themeUnsubscribe) {
            this._themeUnsubscribe();
            this._themeUnsubscribe = null;
        }

        this.adt.dispose();
        this.mesh.dispose();
    }

    /**
     * Fetch workspaces from the backend API — same source as the non-VR WorkspaceBrowser.
     * Returns workspaces from public/workspaces and S3; workspace templates are excluded.
     */
    public static async fetchWorkspaces(): Promise<WorkspaceInfo[]> {
        try {
            if (cloudEnabled) return listCloud('workspace');
            const resp = await fetch('/api/workspaces');
            if (resp.ok) {
                const dtos: Array<{ id: string; name: string; url: string }> = await resp.json();
                return dtos.map(d => ({ id: d.id, name: d.name, url: d.url }));
            }
            console.warn(`Failed to fetch workspaces: ${resp.status}`);
        } catch (err) {
            console.warn('Failed to fetch workspaces from API:', err);
        }
        return [];
    }

    /**
     * Create and show a VR workspace picker.
     * Pass the active XR camera so the panel is placed directly in front of
     * the user's current head orientation instead of at a fixed world position.
     */
    public static async create(
        scene: Scene,
        sceneManager: SceneManager,
        onWorkspaceSelected?: (url: string) => void,
        camera?: TargetCamera
    ): Promise<VRWorkspacePicker> {
        const workspaces = await VRWorkspacePicker.fetchWorkspaces();
        return new VRWorkspacePicker(scene, sceneManager, workspaces, onWorkspaceSelected, camera);
    }
}
