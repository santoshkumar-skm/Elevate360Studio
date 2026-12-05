import {
    WebXRState,
    WebXRFeatureName,
    Vector3,
    Quaternion,
    TransformNode,
    SixDofDragBehavior,
    type GizmoManager,
    type AbstractMesh,
    type Node,
    type Scene,
    type WebXRDefaultExperience,
    type WebXRFeatureNameType,
} from "@babylonjs/core";

import type { WebXRAnchorSystem, IWebXRAnchor } from "@babylonjs/core/XR/features/WebXRAnchorSystem";

// Side-effect imports so tree-shaking keeps these feature modules
import "@babylonjs/core/XR/features/WebXRAnchorSystem";
import "@babylonjs/core/XR/features/WebXRHitTest";
import "@babylonjs/core/XR/features/WebXRPlaneDetector";
import "@babylonjs/core/XR/features/WebXRLightEstimation";
import "@babylonjs/core/XR/features/WebXRDepthSensing";
import "@babylonjs/core/XR/features/WebXRNearInteraction";
import "@babylonjs/core/XR/features/WebXRControllerPointerSelection";
import "@babylonjs/core/XR/features/WebXRHandTracking";

type VisibilityState = {
    mesh: AbstractMesh;
    isVisible: boolean;
};

type ARStateListener = (enabled: boolean) => void;

export class ARPassthroughController {
    private scene: Scene;
    private xr: WebXRDefaultExperience;
    private isArEnabled = false;
    private hiddenVisibilityStates: VisibilityState[] = [];
    private listeners = new Set<ARStateListener>();
    private toggleInProgress = false;

    // Focus-mesh world-anchoring state
    private focusMesh: AbstractMesh | null = null;
    private savedParent: Node | null = null;
    private savedPosition: Vector3 | null = null;
    private savedRotation: Vector3 | null = null;
    private savedRotationQuaternion: Quaternion | null = null;
    private savedScaling: Vector3 | null = null;

    // WebXR anchor state
    private anchorNode: TransformNode | null = null;
    private currentAnchor: IWebXRAnchor | null = null;

    // AR interaction behaviours (added on enter, removed on exit)
    // Child/sub-mesh drag behaviours are managed by Create3DModel interaction modes.
    private arDragBehaviors: { mesh: AbstractMesh; behavior: SixDofDragBehavior }[] = [];
    // Track original isNearGrabbable values so we can restore them
    private savedNearGrabbable: { mesh: AbstractMesh; value: boolean }[] = [];
    // Saved root drag-behaviour settings so we can restore them when leaving AR
    private savedRootDragSettings: {
        allowMultiPointer: boolean;
        rotateDraggedObject: boolean;
        rotateAroundYOnly: boolean;
        dragDeltaRatio: number;
        rotateWithMotionController: boolean;
    } | null = null;
    private rootDragBehavior: SixDofDragBehavior | null = null;

    constructor(scene: Scene, xr: WebXRDefaultExperience) {
        this.scene = scene;
        this.xr = xr;
    }

    public get enabled(): boolean {
        return this.isArEnabled;
    }

    public onStateChanged(callback: ARStateListener): () => void {
        this.listeners.add(callback);
        return () => {
            this.listeners.delete(callback);
        };
    }

    public async toggle(focusMesh?: AbstractMesh): Promise<boolean> {
        if (this.toggleInProgress) {
            return this.isArEnabled;
        }

        this.toggleInProgress = true;
        try {
            if (this.isArEnabled) {
                await this.disableAR();
            } else {
                await this.enableAR(focusMesh);
            }
        } finally {
            this.toggleInProgress = false;
        }

        return this.isArEnabled;
    }

    // ── Enable / Disable ─────────────────────────────────────────

    public async enableAR(focusMesh?: AbstractMesh): Promise<void> {
        if (this.isArEnabled) {
            return;
        }

        const supportsAr = await this.isSessionSupported("immersive-ar");
        if (!supportsAr) {
            console.warn("immersive-ar is not supported on this device/browser");
            return;
        }

        // Store focus mesh and save its original transform/parent
        this.focusMesh = focusMesh ?? null;
        if (this.focusMesh && !this.focusMesh.isDisposed()) {
            this.savedParent = this.focusMesh.parent;
            this.savedPosition = this.focusMesh.position.clone();
            this.savedRotation = this.focusMesh.rotation.clone();
            this.savedRotationQuaternion = this.focusMesh.rotationQuaternion?.clone() ?? null;
            this.savedScaling = this.focusMesh.scaling.clone();
        }

        // Hide everything except the focus mesh and its children
        const preservedMeshIds = this.buildPreservedMeshIdSet(focusMesh);
        this.captureAndHideVirtualScene(preservedMeshIds);

        try {
            // Enter immersive-ar with all useful AR optional features
            await this.enterARSession();

            // Enable Babylon.js feature wrappers (anchors, hit-test, interaction, etc.)
            this.enableARFeatures();

            // Add grab / scale interaction behaviours for hands & controllers
            if (this.focusMesh) {
                this.setupARInteractionBehaviors(this.focusMesh);
            }

            // Once tracking is live, detach model from VR graph and
            // place it in front of the camera in real-world coordinates
            this.placeModelOnFirstTrackedFrame();

            this.isArEnabled = true;
            this.notifyStateChanged();
        } catch (error) {
            console.error("Failed to enable AR passthrough mode:", error);
            this.cleanupARInteractionBehaviors();
            this.restoreFocusMesh();
            this.restoreVirtualScene();
            this.isArEnabled = false;
            this.notifyStateChanged();
        }
    }

    public async disableAR(): Promise<void> {
        if (!this.isArEnabled) {
            return;
        }

        const supportsVr = await this.isSessionSupported("immersive-vr");
        try {
            if (supportsVr) {
                await this.switchToSessionMode("immersive-vr", "local-floor");
            } else {
                await this.xr.baseExperience.exitXRAsync();
            }
        } catch (error) {
            console.error("Failed to switch out of AR mode:", error);
        }

        // Remove AR interaction behaviours before restoring transforms
        this.cleanupARInteractionBehaviors();

        // Put the model back where it was in the VR scene
        this.restoreFocusMesh();

        // Restore every hidden mesh
        this.restoreVirtualScene();

        this.isArEnabled = false;
        this.notifyStateChanged();
    }

    // ── AR session & feature helpers ─────────────────────────────

    private async enterARSession(): Promise<void> {
        const baseExperience = this.xr.baseExperience;

        if (baseExperience.state === WebXRState.IN_XR) {
            await baseExperience.exitXRAsync();
        }

        // Request native WebXR AR features at the session level so the
        // browser / AR runtime allocates tracking resources for them.
        await baseExperience.enterXRAsync("immersive-ar", "local-floor", undefined, {
            optionalFeatures: [
                "anchors",
                "hit-test",
                "plane-detection",
                "light-estimation",
                "depth-sensing",
                "hand-tracking",
                "dom-overlay",
            ],
        });
    }

    private enableARFeatures(): void {
        const fm = this.xr.baseExperience.featuresManager;

        // Environment-understanding features
        const featuresToEnable: Array<{ name: WebXRFeatureNameType; options?: Record<string, unknown> }> = [
            { name: WebXRFeatureName.ANCHOR_SYSTEM },
            { name: WebXRFeatureName.HIT_TEST, options: { entityTypes: ["plane", "mesh"] } },
            { name: WebXRFeatureName.PLANE_DETECTION },
            { name: WebXRFeatureName.LIGHT_ESTIMATION, options: { createDirectionalLight: true } },
            { name: WebXRFeatureName.DEPTH_SENSING },
        ];

        for (const feature of featuresToEnable) {
            try {
                fm.enableFeature(feature.name, "latest", feature.options);
                console.log(`AR feature enabled: ${feature.name}`);
            } catch (e) {
                console.warn(`AR feature unavailable: ${feature.name}`, e);
            }
        }

        // ── Hand / controller interaction features ────────────────
        // These work in concert: pointer-selection provides ray-cast
        // far interaction, near-interaction provides direct hand grab,
        // and hand-tracking enables articulated hand input.

        try {
            fm.enableFeature(WebXRFeatureName.HAND_TRACKING, "latest", {
                xrInput: this.xr.input,
            });
            console.log("AR feature enabled: hand-tracking");
        } catch (e) {
            console.warn("AR feature unavailable: hand-tracking", e);
        }

        try {
            fm.enableFeature(WebXRFeatureName.POINTER_SELECTION, "latest", {
                xrInput: this.xr.input,
                enablePointerSelectionOnAllControllers: true,
                disablePointerUpOnTouchOut: false,
                forceGazeMode: false,
                disableScenePointerVectorUpdate: false,
            });
            console.log("AR feature enabled: pointer-selection");
        } catch (e) {
            console.warn("AR feature unavailable: pointer-selection", e);
        }

        try {
            fm.enableFeature(WebXRFeatureName.NEAR_INTERACTION, "latest", {
                xrInput: this.xr.input,
                enableNearInteractionOnAllControllers: true,
            });
            console.log("AR feature enabled: near-interaction");
        } catch (e) {
            console.warn("AR feature unavailable: near-interaction", e);
        }
    }

    // ── AR hand / controller interaction ──────────────────────────

    /**
     * Attach AR-friendly interaction settings on the root mesh.
     *
     * Child/sub-mesh grabbing is intentionally not configured here to avoid
     * conflict with root-model movement. That mode switching is handled by
     * Create3DModel's interaction UI.
     */
    private setupARInteractionBehaviors(mesh: AbstractMesh): void {
        // ── 0. Suppress gizmos ───────────────────────────────────
        this.detachGizmos();

        // ── 1. Reconfigure root's existing SixDofDragBehavior ────
        const existingDrag = mesh.getBehaviorByName("SixDofDrag") as SixDofDragBehavior | null;
        if (existingDrag) {
            // Save originals
            this.savedRootDragSettings = {
                allowMultiPointer: existingDrag.allowMultiPointer,
                rotateDraggedObject: existingDrag.rotateDraggedObject,
                rotateAroundYOnly: existingDrag.rotateAroundYOnly,
                dragDeltaRatio: existingDrag.dragDeltaRatio,
                rotateWithMotionController: existingDrag.rotateWithMotionController,
            };
            this.rootDragBehavior = existingDrag;

            // AR-optimised settings:
            existingDrag.allowMultiPointer = true;          // two-hand pinch = scale + rotate
            existingDrag.rotateDraggedObject = false;       // no auto-rotation on single grab
            existingDrag.rotateAroundYOnly = false;
            existingDrag.dragDeltaRatio = 1.0;              // immediate 1:1 tracking
            existingDrag.rotateWithMotionController = true;  // align with controller twist
            existingDrag.faceCameraOnDragStart = false;

            console.log("AR: root SixDofDragBehavior reconfigured for two-hand scale + stable grab");
        }

        // Mark root near-grabbable
        this.savedNearGrabbable.push({
            mesh,
            value: !!(mesh as any).isNearGrabbable,
        });
        (mesh as any).isNearGrabbable = true;

        console.log("AR: interaction behaviours set up (root mesh)");
    }

    /**
     * Remove all AR-specific interaction behaviours and restore the
     * original drag-behaviour settings and isNearGrabbable state.
     */
    private cleanupARInteractionBehaviors(): void {
        // Remove child-mesh drag behaviours
        for (const { mesh, behavior } of this.arDragBehaviors) {
            if (!mesh.isDisposed()) {
                try { mesh.removeBehavior(behavior); } catch { /* already removed */ }
            }
        }
        this.arDragBehaviors = [];

        // Restore root drag-behaviour settings
        if (this.rootDragBehavior && this.savedRootDragSettings) {
            this.rootDragBehavior.allowMultiPointer = this.savedRootDragSettings.allowMultiPointer;
            this.rootDragBehavior.rotateDraggedObject = this.savedRootDragSettings.rotateDraggedObject;
            this.rootDragBehavior.rotateAroundYOnly = this.savedRootDragSettings.rotateAroundYOnly;
            this.rootDragBehavior.dragDeltaRatio = this.savedRootDragSettings.dragDeltaRatio;
            this.rootDragBehavior.rotateWithMotionController = this.savedRootDragSettings.rotateWithMotionController;
        }
        this.rootDragBehavior = null;
        this.savedRootDragSettings = null;

        // Restore isNearGrabbable
        for (const { mesh, value } of this.savedNearGrabbable) {
            if (!mesh.isDisposed()) {
                (mesh as any).isNearGrabbable = value;
            }
        }
        this.savedNearGrabbable = [];

        console.log("AR: interaction behaviours cleaned up");
    }

    /**
     * Detach gizmos so they don't interfere with hand interaction in AR.
     */
    private detachGizmos(): void {
        const gm = (this.scene as unknown as Record<string, unknown>).gizmoManager as GizmoManager | undefined;
        if (!gm) return;
        gm.attachToMesh(null);
    }

    // ── Focus-mesh world-anchoring ───────────────────────────────

    /**
     * After the first XR frame (when device tracking is active and the
     * XR camera has a real-world pose), detach the focus mesh from the
     * VR scene graph, place it ~1.5 m in front of the user, and create
     * a durable WebXR anchor so the model stays fixed in world space.
     */
    private placeModelOnFirstTrackedFrame(): void {
        if (!this.focusMesh || this.focusMesh.isDisposed()) {
            return;
        }

        const mesh = this.focusMesh;

        this.xr.baseExperience.sessionManager.onXRFrameObservable.addOnce(() => {
            if (mesh.isDisposed()) return;

            const camera = this.xr.baseExperience.camera;

            // Detach from VR parent so the mesh sits in absolute world space
            mesh.setParent(null);

            // Place 1.5 m in front of the camera, slightly below eye level
            const forward = camera.getForwardRay().direction.normalize();
            const placement = camera.globalPosition.add(forward.scale(1.5));
            placement.y = Math.max(0, camera.globalPosition.y - 0.5);

            mesh.position.copyFrom(placement);

            // Face the camera but stay upright (only rotate around Y axis)
            mesh.lookAt(camera.globalPosition);
            if (mesh.rotationQuaternion) {
                const euler = mesh.rotationQuaternion.toEulerAngles();
                mesh.rotationQuaternion = Quaternion.FromEulerAngles(0, euler.y, 0);
            } else {
                mesh.rotation.x = 0;
                mesh.rotation.z = 0;
            }

            // Create a durable WebXR anchor to keep the model world-locked
            this.createWorldAnchor(mesh).catch(e => {
                console.warn("AR: anchor creation failed, model placed without anchor", e);
            });
        });
    }

    /**
     * Create a WebXR anchor at the mesh's current world position and
     * parent the mesh to a tracked TransformNode so the XR runtime
     * keeps it fixed in real-world space across all supported devices.
     */
    private async createWorldAnchor(mesh: AbstractMesh): Promise<void> {
        const fm = this.xr.baseExperience.featuresManager;
        let anchorSystem: WebXRAnchorSystem;
        try {
            anchorSystem = fm.getEnabledFeature(
                WebXRFeatureName.ANCHOR_SYSTEM
            ) as WebXRAnchorSystem;
        } catch {
            console.warn("AR: anchor system not available \u2013 model placed without anchor");
            return;
        }

        // Build a rotation quaternion from the mesh's current orientation
        const yRotation = mesh.rotationQuaternion
            ? mesh.rotationQuaternion.clone()
            : Quaternion.FromEulerAngles(0, mesh.rotation.y, 0);

        // Create a wrapper TransformNode at the mesh's world pose.
        // The anchor system will continuously update this node so it
        // stays fixed in real-world coordinates.
        const anchorNode = new TransformNode("AR_WorldAnchor", this.scene);
        anchorNode.position.copyFrom(mesh.position);
        anchorNode.rotationQuaternion = yRotation.clone();

        // Re-parent mesh under the anchor node.
        // Babylon adjusts local transforms to maintain the current world pose.
        mesh.setParent(anchorNode);

        // Ask the WebXR runtime to create a persistent anchor at this pose.
        const anchor = await anchorSystem.addAnchorAtPositionAndRotationAsync(
            anchorNode.position.clone(),
            yRotation,
            false,
        );

        // Babylon's anchor system will now update anchorNode every frame
        anchor.attachedNode = anchorNode;
        this.currentAnchor = anchor;
        this.anchorNode = anchorNode;

        console.log("AR: model world-anchored with WebXR anchor at", anchorNode.position.toString());
    }

    /**
     * Remove the WebXR anchor and dispose the wrapper node,
     * leaving the focus mesh detached at its current world position.
     */
    private cleanupAnchor(): void {
        if (this.currentAnchor) {
            try { this.currentAnchor.remove(); } catch { /* already removed */ }
            this.currentAnchor = null;
        }
        if (this.anchorNode) {
            // Unparent focus mesh so it keeps its current world position
            if (this.focusMesh && !this.focusMesh.isDisposed()) {
                this.focusMesh.setParent(null);
            }
            this.anchorNode.dispose();
            this.anchorNode = null;
        }
    }

    /**
     * Restore focus mesh to its original parent and transform so the VR
     * scene looks exactly as it did before AR was entered.
     */
    private restoreFocusMesh(): void {
        // Remove WebXR anchor first
        this.cleanupAnchor();

        if (!this.focusMesh || this.focusMesh.isDisposed()) {
            this.focusMesh = null;
            return;
        }

        if (this.savedParent !== null) {
            this.focusMesh.setParent(this.savedParent);
        }
        if (this.savedPosition) {
            this.focusMesh.position.copyFrom(this.savedPosition);
        }
        // Restore rotation: prefer quaternion if original had one, else use Euler
        if (this.savedRotationQuaternion) {
            this.focusMesh.rotationQuaternion = this.savedRotationQuaternion.clone();
        } else {
            this.focusMesh.rotationQuaternion = null;
            if (this.savedRotation) {
                this.focusMesh.rotation.copyFrom(this.savedRotation);
            }
        }
        if (this.savedScaling) {
            this.focusMesh.scaling.copyFrom(this.savedScaling);
        }

        this.focusMesh = null;
        this.savedParent = null;
        this.savedPosition = null;
        this.savedRotation = null;
        this.savedRotationQuaternion = null;
        this.savedScaling = null;
    }

    // ── Scene visibility management ──────────────────────────────

    private notifyStateChanged(): void {
        this.listeners.forEach(listener => listener(this.isArEnabled));
    }

    private buildPreservedMeshIdSet(focusMesh?: AbstractMesh): Set<number> {
        const preservedIds = new Set<number>();

        if (!focusMesh || focusMesh.isDisposed()) {
            return preservedIds;
        }

        preservedIds.add(focusMesh.uniqueId);
        focusMesh.getChildMeshes().forEach(child => {
            preservedIds.add(child.uniqueId);
        });

        return preservedIds;
    }

    private captureAndHideVirtualScene(preservedMeshIds: Set<number>): void {
        this.hiddenVisibilityStates = [];

        this.scene.meshes.forEach(mesh => {
            if (mesh.metadata?.preserveInAROverlay === true) {
                return;
            }

            if (preservedMeshIds.has(mesh.uniqueId)) {
                return;
            }

            this.hiddenVisibilityStates.push({
                mesh,
                isVisible: mesh.isVisible,
            });
            mesh.isVisible = false;
        });
    }

    private restoreVirtualScene(): void {
        this.hiddenVisibilityStates.forEach(state => {
            if (!state.mesh.isDisposed()) {
                state.mesh.isVisible = state.isVisible;
            }
        });
        this.hiddenVisibilityStates = [];
    }

    // ── Utilities ────────────────────────────────────────────────

    private async switchToSessionMode(
        mode: "immersive-vr" | "immersive-ar",
        referenceSpaceType: "local-floor" | "local"
    ): Promise<void> {
        const baseExperience = this.xr.baseExperience;

        if (baseExperience.state === WebXRState.IN_XR) {
            await baseExperience.exitXRAsync();
        }

        await baseExperience.enterXRAsync(mode, referenceSpaceType);
    }

    private async isSessionSupported(mode: "immersive-vr" | "immersive-ar"): Promise<boolean> {
        if (!("xr" in navigator) || !(navigator as Navigator & { xr?: XRSystem }).xr) {
            return false;
        }

        try {
            return await (navigator as Navigator & { xr: XRSystem }).xr.isSessionSupported(mode);
        } catch {
            return false;
        }
    }
}
