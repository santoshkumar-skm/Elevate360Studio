import { AbstractMesh, ArcRotateCamera, Camera, Color3, EnvironmentHelper, GizmoManager, HemisphericLight, KeyboardEventTypes, Mesh, PointerEventTypes, TransformNode, Vector3, WebXRDefaultExperience, WebXRState, type Scene } from "@babylonjs/core";

import "@babylonjs/core/Materials/Node/Blocks";
import "@babylonjs/core/Materials/Textures/Loaders";
import "@babylonjs/core/XR/features/WebXRHandTracking";
import "@babylonjs/loaders/glTF";
import "@babylonjs/loaders/SPLAT/splatFileLoader";
import "@babylonjs/loaders/SPLAT/sog";
import { CreateDome } from "../tools/CreateDome";
import { ARPassthroughController } from "../tools/ARPassthroughController";
import { SceneManager } from "../tools/SceneManager";
import { SceneSerializer } from "../tools/SceneSerializer";
import { VideoAutoplayManager } from "../tools/VideoAutoplayManager";
import { UIManager } from "../ui/UIManager";
import { UIPanelThemeManager } from "../ui/UIPanelTheme";
import { isTransformLocked } from "../ui/TransformLock";
import { VRWorkspacePicker } from "../tools/VRWorkspacePicker";

export const createBasicScene = (scene: Scene): { sceneManager: SceneManager | null } => {
    // Initialize video autoplay manager to handle browser autoplay policies
    VideoAutoplayManager.initialize();

    // Auto-detect mobile devices and downgrade frosted glass for performance
    UIPanelThemeManager.detectAndApplyMobileMode();

    const domeSize = 10;
    const nonVRCameraLowerRadius = 1;

    // Create a parent node for all user-created objects
    const userObjectsNode = new TransformNode("UserObjects", scene);

    // Track the current dome (only one dome allowed per scene)
    let currentDome: CreateDome | null = null;

    // Create scene manager for multi-scene workspaces


    // Add a camera for the non-VR view in browser
    const camera = new ArcRotateCamera("Camera", 0, Math.PI / 2, 20, Vector3.Zero(), scene);
    camera.minZ = 0.01;
    camera.angularSensibilityX = 6000;
    camera.angularSensibilityY = 6000;
    // camera.wheelPrecision = 6000;
    camera.wheelDeltaPercentage = 0.005;
    // camera.panningSensibility = 100;
    camera.inertia = 0.95;
    camera.panningInertia = 0.9;
    camera.lowerRadiusLimit = nonVRCameraLowerRadius;
    camera.upperRadiusLimit = domeSize / 2;
    camera.panningAxis = Vector3.Zero(); // Disable panning up/down to keep user grounded, only allow left/right panning which feels more natural for a 360 dome
    // Attach camera controls to the canvas explicitly
    camera.attachControl(scene.getEngine().getRenderingCanvas(), true);

    let currentCamera: Camera = camera;

    // Add a basic light
    new HemisphericLight("Light1", new Vector3(0, 2, 0), scene);

    // Create a default environment (skybox, ground mesh, etc)
    const envHelper = new EnvironmentHelper(
        {
            createSkybox: false,
            createGround: false,
            skyboxSize: 30,
            groundColor: new Color3(0.5, 0.5, 0.5),
        },
        scene
    );

    const gizmoManager = new GizmoManager(scene);
    gizmoManager.attachableMeshes = [];
    gizmoManager.usePointerToAttachGizmos = false;
    gizmoManager.positionGizmoEnabled = true;
    gizmoManager.boundingBoxGizmoEnabled = true;
    // gizmoManager.rotationGizmoEnabled = true;
    // gizmoManager.scaleGizmoEnabled = true;
    gizmoManager.boundingBoxDragBehavior.faceCameraOnDragStart = false;

    // Expose gizmo manager on the scene so ARPassthroughController can
    // detach gizmos when entering AR mode.
    (scene as any).gizmoManager = gizmoManager;

    // Keep render-group 1 UI panels depth-aware against world geometry.
    // Without this, Babylon clears depth before group 1 and panels appear on top.
    scene.setRenderingAutoClearDepthStencil(1, false);

    const sceneManager = new SceneManager(scene, gizmoManager, userObjectsNode, UIManager.keyboardManager);
    (scene as any).sceneManager = sceneManager;

    // Function to check for WebXR support
    async function isXrCapable(): Promise<boolean> {
        // Basic feature detect
        const hasXR = 'xr' in navigator;
        if (!hasXR) return false;

        try {
            // Check for immersive-vr support explicitly
            const supported = await (navigator as any).xr.isSessionSupported('immersive-vr');
            return !!supported;
        } catch {
            // Some browsers throw; treat as not XR-capable
            return false;
        }
    }

    // Wrap initialization in async function so we can await dome creation and XR setup
    (async function initXRAndPanels() {
        // Setup UI first so properties panel is available
        const isXr = await isXrCapable();

        if (scene.isDisposed) return;

        // Setup desktop UI — workspace loading is handled by the React app after user selection
        if (!isXr) {
            currentDome = sceneManager.getCurrentDome();
            
            // Setup desktop UI after scene manager is created
            await UIManager.SetupMainUI(scene, userObjectsNode, () => sceneManager?.getCurrentDome() || currentDome || null, sceneManager || undefined);
            await UIManager.SetupToolsUI(gizmoManager, () => sceneManager?.getCurrentDome()?.mesh ?? currentDome?.mesh ?? null, scene, () => currentCamera, userObjectsNode, () => sceneManager?.getCurrentDome() || currentDome || null);
        }
        
        UIManager.SetupGizmoSelectionHandler(gizmoManager);

        // Setup WebXR experience
        const xr = await WebXRDefaultExperience.CreateAsync(scene, {
            floorMeshes: [envHelper?.ground as Mesh],
            disableTeleportation: true,
            optionalFeatures: true,
            handSupportOptions: {
                handMeshes: {
                    customColors: {
                        base: Color3.FromHexString("#009999"),
                        fresnel: Color3.FromHexString("#00CCCC"),
                        fingerColor: Color3.FromHexString("#009999"),
                        tipFresnel: Color3.FromHexString("#00E676"),
                    }
                }
            }
        });

        const arPassthroughController = new ARPassthroughController(scene, xr);
        (scene as any).arPassthroughController = arPassthroughController;

        // Handle VR workspace selection
        let vrWorkspacePicker: VRWorkspacePicker | null = null;
        
        // Switch the current camera based on XR state
        xr.baseExperience.onStateChangedObservable.add(async (state) => {
            switch (state) {
                case WebXRState.IN_XR:
                    UIPanelThemeManager.setVRCompatibilityMode(true);
                    currentCamera = xr.baseExperience.camera;
                    
                    // Show VR workspace picker if not already loaded a workspace
                    if (isXr && !currentDome && sceneManager && !vrWorkspacePicker) {
                        console.log('Entering VR - showing workspace picker');
                        vrWorkspacePicker = await VRWorkspacePicker.create(
                            scene,
                            sceneManager,
                            async (url: string) => {
                                console.log('Workspace selected in VR:', url);
                                // Update current dome reference after loading
                                currentDome = sceneManager?.getCurrentDome() || null;
                                vrWorkspacePicker = null; // Clear reference after selection
                            },
                            xr.baseExperience.camera
                        );
                    }
                    break;
                default:
                    UIPanelThemeManager.setVRCompatibilityMode(false);
                    currentCamera = camera;
                    break;
            }
        });

        // Set the camera position on the first frame of the XR session
        // but NOT in AR mode where device tracking controls the camera
        xr.baseExperience.sessionManager.onXRFrameObservable.addOnce(() => {
            // In AR mode the real-world tracking must control the camera
            if (arPassthroughController.enabled) return;

            // Set the camera position to the origin (0, 0, 0)
            // It is best practice to use .set() instead of creating a new Vector3 
            // to avoid potential performance issues.
            xr.baseExperience.camera.position.set(0, 0, 0);
            xr.baseExperience.camera.rotation.set(0, 0, 0);
        });

        console.log("XR Experience initialized", xr);
        console.log("XR Controllers:", xr.input.controllers);

        let didGizmoSetup = false;
        scene.onPointerObservable.add((pointerInfo) => {
            if (pointerInfo.type === PointerEventTypes.POINTERDOWN) {
                // In AR mode, never attach gizmos—hands-only interaction
                if (arPassthroughController.enabled) return;

                const pickResult = scene.pick(scene.pointerX, scene.pointerY);

                if (pickResult?.hit && pickResult.pickedMesh) {
                    let picked = pickResult.pickedMesh;
                    
                    // Check if picked mesh or any of its parents are attachable
                    // This handles hierarchical meshes like GLTF models
                    let attachableMesh = null;
                    let current: AbstractMesh | null = picked;
                    while (current) {
                        if (current.isPickable && gizmoManager.attachableMeshes?.includes(current)) {
                            attachableMesh = current;
                            break;
                        }
                        current = current.parent as AbstractMesh;
                    }

                    if (attachableMesh) {
                        // Splat meshes are not interactable/movable in VR mode or Viewer mode
                        const isSplat = !!attachableMesh.metadata?.splatUrl;
                        const isInVR = xr.baseExperience.state === WebXRState.IN_XR;
                        if (isSplat && (isInVR || UIManager.is360ViewerModeActive())) {
                            gizmoManager.attachToMesh(null);
                        } else if (isTransformLocked(attachableMesh as any)) {
                            // Locked meshes: show properties panel for unlock flow
                            // without depending on a temporary gizmo attach event.
                            UIManager.handleLockedMeshSelection(attachableMesh, gizmoManager);
                        } else {
                            gizmoManager.attachToMesh(attachableMesh);
                            if (!didGizmoSetup) {
                                didGizmoSetup = true;
                                const boundingBoxGizmo = gizmoManager.gizmos.boundingBoxGizmo!;
                                boundingBoxGizmo.coloredMaterial.emissiveColor = new Color3(0, 0.75, 1);
                                boundingBoxGizmo.setEnabledRotationAxis("xy");
                                boundingBoxGizmo.setEnabledScaling(true, true);
                                boundingBoxGizmo.scaleBoxSize = 0.1;
                                boundingBoxGizmo.rotationSphereSize = 0.1;
                                boundingBoxGizmo.fixedDragMeshScreenSize = true;
                            }
                        }
                    } else {
                        gizmoManager.attachToMesh(null); // Detach gizmo
                    }
                } else {
                    gizmoManager.attachToMesh(null); // Detach gizmo on empty space
                }
            }
        });

        scene.onKeyboardObservable.add((kbInfo) => {
            if (kbInfo.type === KeyboardEventTypes.KEYUP) {
                // Delete key - remove selected object
                if (kbInfo.event.key === "Delete") {
                    if (gizmoManager.attachedMesh) {
                        gizmoManager.attachedMesh.dispose(false, true);
                    }
                }
                // Ctrl+Alt+S - Save workspace
                else if (kbInfo.event.ctrlKey && kbInfo.event.altKey && kbInfo.event.key.toLowerCase() === "s") {
                    kbInfo.event.preventDefault();
                    if (sceneManager) {
                        try { sceneManager.saveCurrentSceneState(); } catch {}
                        const mgr = sceneManager;

                        const doSave = (nameOverride?: string) => {
                            mgr.saveWorkspaceToServer(nameOverride)
                                .then(() => UIManager.showToast('✅ Workspace saved to server', '#44cc00'))
                                .catch(() => {
                                    console.warn('Server save failed, falling back to file download');
                                    UIManager.showToast('⚠️ Server unreachable — downloading file', '#c8a600', 4000);
                                    mgr.saveWorkspaceToFile();
                                });
                        };

                        if (!mgr.getServerWorkspaceId()) {
                            UIManager.showNameInputDialog(
                                mgr.getWorkspaceName() ?? '',
                                (name) => doSave(name),
                                () => { /* cancelled */ }
                            );
                        } else {
                            doSave();
                        }
                    } else {
                        SceneSerializer.saveToFile(userObjectsNode, currentDome || undefined);
                    }
                }
                // Ctrl+Alt+O - Load workspace
                else if (kbInfo.event.ctrlKey && kbInfo.event.altKey && kbInfo.event.key.toLowerCase() === "o") {
                    kbInfo.event.preventDefault();
                    // Use the new workspace selector if available (provides create/load/template options)
                    if ((scene as any).openWorkspaceSelector) {
                        (scene as any).openWorkspaceSelector();
                    } else if ((scene as any).openWorkspacePicker) {
                        // Fallback to simple workspace picker
                        (scene as any).openWorkspacePicker();
                    } else if (sceneManager) {
                        // Fallback to file picker if React integration not available
                        sceneManager.loadWorkspaceFromFile()
                            .catch((error) => {
                                console.error("Failed to load workspace:", error);
                            });
                    } else {
                        // Fallback to single-scene loading
                        SceneSerializer.loadFromFile(gizmoManager, scene, userObjectsNode, UIManager.keyboardManager)
                            .then((newDome) => {
                                // Only update if user actually selected a file (not cancelled)
                                if (newDome !== null) {
                                    // Dispose old dome and replace with new one
                                    if (currentDome) {
                                        currentDome.dispose();
                                    }
                                    currentDome = newDome;
                                }
                            })
                            .catch((error) => {
                                console.error("Failed to load scene:", error);
                            });
                    }
                }
            }
        });

    })().catch((e) => {
        console.error("Failed to setup XR and panels", e);
    });

    // Return the sceneManager for use by the React app
    return { sceneManager: sceneManager };

    // // Optional: Add a render loop function
    // scene.getEngine().runRenderLoop(() => {
    //     scene.render();
    // });
};