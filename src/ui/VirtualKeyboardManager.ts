import { Camera, Mesh, MeshBuilder, Scene, SixDofDragBehavior, Vector3 } from "@babylonjs/core";
import { AdvancedDynamicTexture, InputText, Rectangle, VirtualKeyboard } from "@babylonjs/gui";
import { getUIPanelPalette, UIPanelTheme, UIPanelThemeManager, type UIPanelTheme as UIPanelThemeValue } from './UIPanelTheme';

export class VirtualKeyboardManager {
    private _keyboardMesh: Mesh;
    private _keyboardADT: AdvancedDynamicTexture;
    private _keyboard: VirtualKeyboard;
    private _keyboardBackground: Rectangle | null = null;
    private _dragBehavior: SixDofDragBehavior;
    private _currentCamera: () => Camera;
    private _connectedInput: InputText | null = null;
    private _themeUnsubscribe: (() => void) | null = null;
    private _activeTheme: UIPanelThemeValue = UIPanelTheme.Dark;

    constructor(scene: Scene, getCurrentCamera: () => Camera) {
        this._currentCamera = getCurrentCamera;
        this._activeTheme = UIPanelThemeManager.getTheme();

        // Create keyboard mesh
        this._keyboardMesh = MeshBuilder.CreatePlane("KeyboardPlane", { width: 0.520 * 2, height: 0.230 * 2 }, scene);
        
        // Create keyboard GUI
        this._keyboardADT = AdvancedDynamicTexture.CreateForMesh(this._keyboardMesh, 520, 230);
        this._keyboard = VirtualKeyboard.CreateDefaultLayout();
        const palette = getUIPanelPalette(this._activeTheme);
        
        // Create keyboard background
        const keyboardBackground = new Rectangle();
        keyboardBackground.width = "96%";
        keyboardBackground.height = "96%";
        keyboardBackground.cornerRadius = 32;
        keyboardBackground.thickness = palette.panelThickness;
        keyboardBackground.color = palette.panelBorder;
        keyboardBackground.background = palette.panelBackgroundSolid;
        keyboardBackground.shadowColor = palette.panelShadowColor;
        keyboardBackground.shadowBlur = palette.panelShadowBlur;
        keyboardBackground.shadowOffsetX = 0;
        keyboardBackground.shadowOffsetY = palette.panelShadowOffsetY;
        this._keyboardADT.addControl(keyboardBackground);
        this._keyboardBackground = keyboardBackground;
        this._keyboardADT.addControl(this._keyboard);

        this._themeUnsubscribe = UIPanelThemeManager.subscribe((theme) => {
            this._applyTheme(theme);
        });

        // Add drag behavior
        this._dragBehavior = new SixDofDragBehavior();
        this._dragBehavior.rotateDraggedObject = true;
        this._dragBehavior.rotateAroundYOnly = true;
        this._dragBehavior.faceCameraOnDragStart = true;

        // Re-orient after dragging so orientation isn't left flipped
        this._dragBehavior.onDragEndObservable.add(() => {
            this._orientKeyboardTowardCamera();
        });

        this._keyboardMesh.addBehavior(this._dragBehavior);

        // Start hidden and disabled
        this._keyboardMesh.isVisible = false;
        this._keyboardMesh.setEnabled(false);
        this._keyboardMesh.isPickable = false;
        this._keyboardMesh.renderingGroupId = 1; // Render after scene objects
        this._showKeyboard(false);
    }

    /**
     * Connect the keyboard to an InputText control
     * @param input The InputText to connect to
     */
    public connect(input: InputText): void {
        // Disconnect from any previous input
        if (this._connectedInput) {
            this.disconnect();
        }

        this._connectedInput = input;
        this._keyboard.connect(input);

        // Show keyboard and position it when input gets focus
        const onFocusObserver = input.onFocusObservable.add(() => {
            this._showKeyboard(true);

            const camera = this._currentCamera();
            const forward = camera.getForwardRay().direction;
            const up = Vector3.Up();
            const keyboardPosition = camera.position.add(forward.scale(2)).subtract(up.scale(0.5));
            this._keyboardMesh.position = keyboardPosition;

            // Orient deterministically (avoid lookAt which can leave rotationQuaternion)
            this._orientKeyboardTowardCamera();
        });

        // Hide keyboard when input loses focus
        const onBlurObserver = input.onBlurObservable.add(() => {
            this._showKeyboard(false);
        });

        // Store observers for cleanup
        (input as any)._keyboardFocusObserver = onFocusObserver;
        (input as any)._keyboardBlurObserver = onBlurObserver;
    }

    /**
     * Disconnect the keyboard from the current InputText control
     */
    public disconnect(): void {
        if (this._connectedInput) {
            // Remove observers
            const focusObserver = (this._connectedInput as any)._keyboardFocusObserver;
            const blurObserver = (this._connectedInput as any)._keyboardBlurObserver;
            
            if (focusObserver) {
                this._connectedInput.onFocusObservable.remove(focusObserver);
                delete (this._connectedInput as any)._keyboardFocusObserver;
            }
            
            if (blurObserver) {
                this._connectedInput.onBlurObservable.remove(blurObserver);
                delete (this._connectedInput as any)._keyboardBlurObserver;
            }

            this._connectedInput = null;
        }

        this._showKeyboard(false);
    }

    /**
     * Helper: point the keyboard plane toward the camera using yaw (no lookAt/quat)
     */
    private _orientKeyboardTowardCamera(): void {
        const camera = this._currentCamera();
        const toCam = camera.position.subtract(this._keyboardMesh.position);
        const yaw = Math.atan2(toCam.x, toCam.z); // Babylon uses Y-up; compute yaw from X/Z
        this._keyboardMesh.rotationQuaternion = null;   // ensure Euler rotation used
        this._keyboardMesh.rotation.set(0, yaw + Math.PI, 0); // face camera (front of plane toward camera)
        // ensure no negative scale that would mirror the texture
        this._keyboardMesh.scaling.x = Math.abs(this._keyboardMesh.scaling.x);
        this._keyboardMesh.scaling.y = Math.abs(this._keyboardMesh.scaling.y);
    }

    /**
     * Show or hide the keyboard
     */
    private _showKeyboard(show: boolean): void {
        this._keyboardMesh.setEnabled(show);
        this._keyboardMesh.isVisible = show;
        this._keyboardMesh.isPickable = show;
        this._keyboardADT.rootContainer.isHitTestVisible = show;
    }

    private _applyTheme(theme: UIPanelThemeValue): void {
        this._activeTheme = theme;

        if (!this._keyboardBackground) {
            return;
        }

        const palette = getUIPanelPalette(theme);
        this._keyboardBackground.thickness = palette.panelThickness;
        this._keyboardBackground.color = palette.panelBorder;
        this._keyboardBackground.background = palette.panelBackgroundSolid;
        this._keyboardBackground.shadowColor = palette.panelShadowColor;
        this._keyboardBackground.shadowBlur = palette.panelShadowBlur;
        this._keyboardBackground.shadowOffsetY = palette.panelShadowOffsetY;
    }

    /**
     * Dispose of the keyboard resources
     */
    public dispose(): void {
        this.disconnect();

        if (this._themeUnsubscribe) {
            this._themeUnsubscribe();
            this._themeUnsubscribe = null;
        }

        this._keyboardMesh.dispose();
        this._keyboardADT.dispose();
    }
}
