import { Vector3, type AbstractMesh, type Scene } from '@babylonjs/core';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './App.css';
import type { Asset, AssetType } from './assets/AssetProvider';
import { AssetPicker } from './components/AssetPicker';
import { WorkspaceBrowser } from './components/WorkspaceBrowser';
import { SplashScreen } from './components/SplashScreen';
import { WorkspaceSelector, type WorkspaceTemplate } from './components/WorkspaceSelector';
import SceneComponent from './components/SceneComponent';
import { createBasicScene } from './scenes/basicScene';
import type { SceneManager } from './tools/SceneManager';
import { loadWorkspaceFromAsset } from './assets/WorkspaceAssetLoader';
import AIAssistantPanel from './components/AIAssistantPanel';
import { AIAgentService } from './services/AIAgentService';
import { CreateImage } from './tools/CreateImage';
import { CreateNavigationPanel } from './tools/CreateNavigationPanel';
import { CreateText } from './tools/CreateText';
import { CreateVideo } from './tools/CreateVideo';
import type { ApplicationContext } from './types/AIAgent';

export interface AssetPickerRequest {
  assetType: AssetType;
  onSelect: (asset: Asset) => void;
  title?: string;
}

type AppScreen = 'splash' | 'workspace-selector' | 'scene';

const App: React.FC = () => {
  const [currentScreen, setCurrentScreen] = useState<AppScreen>('splash');
  const [assetPickerRequest, setAssetPickerRequest] = useState<AssetPickerRequest | null>(null);
  const [showWorkspacePicker, setShowWorkspacePicker] = useState(false);
  const [showWorkspaceSelector, setShowWorkspaceSelector] = useState(false);
  const [sceneReady, setSceneReady] = useState(false);
  const sceneManagerRef = useRef<SceneManager | null>(null);
  const sceneRef = useRef<Scene | null>(null);
  const pendingWorkspaceRef = useRef<Asset | 'new' | WorkspaceTemplate | null>(null);
  
  // AI Agent state
  const [aiAgent, setAIAgent] = useState<AIAgentService | null>(null);
  const [aiContext, setAIContext] = useState<Partial<ApplicationContext>>({});
  
  // Use ref to store the callback so it doesn't cause re-renders
  const openAssetPickerRef = useRef<((request: AssetPickerRequest) => void) | undefined>(undefined);
  const openWorkspacePickerRef = useRef<(() => void) | undefined>(undefined);
  const openWorkspaceSelectorRef = useRef<(() => void) | undefined>(undefined);
  
  // Detect XR mode on mount
  useEffect(() => {
    const checkXRMode = async () => {
      if ('xr' in navigator) {
        try {
          const isSupported = await (navigator as any).xr?.isSessionSupported('immersive-vr');
          if (isSupported) {

            setCurrentScreen('scene'); // Skip intro screens for XR
          }
        } catch (err) {
          console.log('XR not available, using desktop mode');
        }
      }
    };
    
    checkXRMode();
  }, []);

  // Initialize AI Agent
  useEffect(() => {
    const initAIAgent = async () => {
      try {
        const provider = import.meta.env.VITE_AI_PROVIDER === 'ollama' ? 'ollama' : 'rule-based';
        const endpoint = import.meta.env.VITE_OLLAMA_ENDPOINT || 'http://127.0.0.1:11434/api/chat';
        const model = import.meta.env.VITE_OLLAMA_MODEL || 'llama3.1:8b';

        const agent = new AIAgentService({
          provider,
          endpoint,
          model,
          enableVoice: true,
          voiceMode: 'push_to_talk',
          context: 'both',
        });

        setAIAgent(agent);
      } catch (error) {
        console.error('Failed to initialize AI Agent:', error);
      }
    };

    initAIAgent();
  }, []);
  
  // Function to open asset picker - will be passed to the scene
  const openAssetPicker = useCallback((request: AssetPickerRequest) => {
    setAssetPickerRequest(request);
  }, []);
  
  // Function to open workspace picker - will be passed to the scene
  const openWorkspacePicker = useCallback(() => {
    setShowWorkspacePicker(true);
  }, []);
  
  // Function to open workspace selector - will be passed to the scene
  const openWorkspaceSelector = useCallback(() => {
    setShowWorkspaceSelector(true);
  }, []);
  
  // Store the callbacks in refs
  openAssetPickerRef.current = openAssetPicker;
  openWorkspacePickerRef.current = openWorkspacePicker;
  openWorkspaceSelectorRef.current = openWorkspaceSelector;

  // Memoize sceneOptions so it doesn't create a new object every render
  const sceneOptions = useMemo(() => ({ useMaterialMeshMap: true }), []);

  // onSceneReady should only run once, so empty dependency array
  const onSceneReady = useCallback((scene: Scene) => {
    sceneRef.current = scene;

    // Pass stable functions to the scene that use the refs
    (scene as any).openAssetPicker = (request: AssetPickerRequest) => {
      openAssetPickerRef.current?.(request);
    };
    (scene as any).openWorkspacePicker = () => {
      openWorkspacePickerRef.current?.();
    };
    (scene as any).openWorkspaceSelector = () => {
      openWorkspaceSelectorRef.current?.();
    };
    
    // Create the basic scene
    const { sceneManager: manager } = createBasicScene(scene);
    if (manager) {
        sceneManagerRef.current = manager;
        manager.setOnSceneChange?.(() => {
          const currentScene = sceneManagerRef.current?.getCurrentSceneData?.();
          setAIContext(prev => ({
            ...prev,
            currentSceneName: currentScene?.name || currentScene?.id || prev.currentSceneName,
          }));
        });
        setSceneReady(true);
        
        // Update AI context with scene information
        setAIContext(prev => ({
          ...prev,
          currentSceneName: 'Scene',
        }));
        
        // Process pending workspace if any
        if (pendingWorkspaceRef.current) {
          const workspace = pendingWorkspaceRef.current;
          pendingWorkspaceRef.current = null;
          loadWorkspace(workspace);
        }
      }

  }, []); // Empty dependency array - only run once!

  const handleAssetPickerClose = useCallback(() => {
    setAssetPickerRequest(null);
  }, []);

  const handleAssetSelect = useCallback((asset: Asset) => {
    if (assetPickerRequest?.onSelect) {
      assetPickerRequest.onSelect(asset);
    }
  }, [assetPickerRequest]);

  const handleSplashComplete = useCallback(() => {
    setCurrentScreen('workspace-selector');
  }, []);

  const loadWorkspace = useCallback(async (workspace: Asset | 'new' | WorkspaceTemplate) => {
    if (!sceneManagerRef.current) {
      console.warn('Scene manager not ready, deferring workspace load');
      return;
    }

    try {
      if (workspace === 'new') {
        // Create a new empty workspace with a sample dome
        console.log('Creating new workspace...');
        await sceneManagerRef.current.createNewWorkspace();
        console.log('New workspace created successfully');
        setCurrentScreen('scene');
      } else if ('path' in workspace) {
        // Template selected
        console.log('Loading template:', workspace.name);
        const templateAsset: Asset = {
          id: workspace.id,
          name: workspace.name,
          type: 'workspace',
          url: workspace.path,
        };
        
        await loadWorkspaceFromAsset(templateAsset, {
          sceneManager: sceneManagerRef.current,
          onLoadStart: () => console.log('Loading template...'),
          onLoadSuccess: () => {
            console.log('Template loaded successfully');
            setCurrentScreen('scene');
          },
          onLoadError: (err) => console.error('Failed to load template:', err),
        });
      } else {
        // Existing workspace selected
        console.log('Loading workspace:', workspace.name);
        await loadWorkspaceFromAsset(workspace, {
          sceneManager: sceneManagerRef.current,
          onLoadStart: () => console.log('Loading workspace...'),
          onLoadSuccess: () => {
            console.log('Workspace loaded successfully');
            setCurrentScreen('scene');
          },
          onLoadError: (err) => console.error('Failed to load workspace:', err),
        });
      }
    } catch (err) {
      console.error('Error loading workspace:', err);
    }
  }, []);

  const handleWorkspaceSelect = useCallback((workspace: Asset | 'new' | WorkspaceTemplate) => {
    // Store the workspace selection and switch to scene screen
    // The scene will initialize and then load the workspace
    pendingWorkspaceRef.current = workspace;
    setCurrentScreen('scene');
    setShowWorkspaceSelector(false); // Close the selector
    
    // If scene is already ready, load immediately
    if (sceneReady && sceneManagerRef.current) {
      pendingWorkspaceRef.current = null;
      loadWorkspace(workspace);
    }
  }, [sceneReady, loadWorkspace]);
  
  const handleWorkspaceSelectorFromButton = useCallback((workspace: Asset | 'new' | WorkspaceTemplate) => {
    // When triggered from button (not initial flow), just load workspace without changing screen
    setShowWorkspaceSelector(false);
    loadWorkspace(workspace);
  }, [loadWorkspace]);

  const getPlacementPosition = useCallback((scene: Scene, placement: string): Vector3 | null => {
    const camera = scene.activeCamera as any;
    if (!camera?.position) {
      return null;
    }

    const cameraPosition = camera.position.clone();
    let forward = Vector3.Forward();

    if (typeof camera.getForwardRay === 'function') {
      forward = camera.getForwardRay(1).direction.clone();
    } else if (camera.target) {
      forward = camera.target.subtract(cameraPosition);
    }

    if (forward.lengthSquared() < 0.0001) {
      forward = Vector3.Forward();
    }
    forward.normalize();

    let right = Vector3.Cross(forward, Vector3.Up());
    if (right.lengthSquared() < 0.0001) {
      right = Vector3.Right();
    }
    right.normalize();

    const result = cameraPosition.add(forward.scale(2.0));
    const normalizedPlacement = placement.toLowerCase();

    if (normalizedPlacement === 'left') {
      result.addInPlace(right.scale(-1.0));
    } else if (normalizedPlacement === 'right') {
      result.addInPlace(right.scale(1.0));
    } else if (normalizedPlacement === 'above') {
      result.addInPlace(Vector3.Up().scale(0.6));
    } else if (normalizedPlacement === 'below') {
      result.addInPlace(Vector3.Up().scale(-0.6));
    }

    return result;
  }, []);

  const createToolFromAIAction = useCallback(async (result: any) => {
    const sceneManagerAny = sceneManagerRef.current as any;
    const scene = sceneRef.current ?? sceneManagerAny?.scene;
    const gizmoManager = sceneManagerAny?.gizmoManager;

    if (!scene || !gizmoManager) {
      return;
    }

    const placement = typeof result.placement === 'string' ? result.placement : 'front';
    const spawnPosition = getPlacementPosition(scene, placement);
    if (!spawnPosition) {
      return;
    }

    const parent = sceneManagerAny?.userObjectsNode;
    const cameraPosition = scene.activeCamera?.position;
    const toolType = (result.toolType || 'text') as string;

    let createdObject: any = null;
    switch (toolType) {
      case 'image':
        createdObject = await CreateImage.create(
          result.assetUrl || 'images/sample.jpg',
          gizmoManager,
          scene,
          parent,
        );
        break;
      case 'video':
        createdObject = await CreateVideo.create(
          result.assetUrl || 'videos/sample.mp4',
          gizmoManager,
          scene,
          parent,
        );
        break;
      case 'navigation':
        createdObject = await CreateNavigationPanel.create(gizmoManager, scene, {
          title: 'Navigation',
          question: 'Where to next?',
          options: [
            { label: 'Scene 1', targetSceneId: 'scene-1' },
            { label: 'Scene 2', targetSceneId: 'scene-2' },
          ],
          parent,
        });
        break;
      case 'text':
      default:
        createdObject = await CreateText.create(gizmoManager, scene, {
          initialText: result.text || 'Tap Edit to modify text',
          keyboardManager: sceneManagerAny?.keyboardManager,
          parent,
        });
        break;
    }

    if (!createdObject?.mesh) {
      return;
    }

    createdObject.mesh.position = spawnPosition;
    if (cameraPosition) {
      if (toolType === 'video' && typeof createdObject.faceCamera === 'function') {
        createdObject.faceCamera(cameraPosition);
      } else {
        createdObject.mesh.lookAt(cameraPosition);
        createdObject.mesh.rotation.y += Math.PI;
      }
    }

    sceneManagerAny?.registerObject?.(createdObject);
    gizmoManager.attachToMesh(createdObject.mesh);
  }, [getPlacementPosition]);

  const selectToolInCameraViewFromAIAction = useCallback((result: any): boolean => {
    const sceneManagerAny = sceneManagerRef.current as any;
    const scene = sceneRef.current ?? sceneManagerAny?.scene;
    const gizmoManager = sceneManagerAny?.gizmoManager;
    const camera: any = scene?.activeCamera;

    if (!scene || !gizmoManager || !camera?.position) {
      return false;
    }

    const toolType = typeof result.toolType === 'string' ? result.toolType.toLowerCase() : 'navigation';
    const attachableMeshes: AbstractMesh[] = Array.isArray(gizmoManager.attachableMeshes)
      ? gizmoManager.attachableMeshes
      : [];

    if (attachableMeshes.length === 0) {
      return false;
    }

    const matchesToolType = (mesh: AbstractMesh): boolean => {
      const name = (mesh.name || '').toLowerCase();
      const editableCtor = String(mesh.metadata?.editableObject?.constructor?.name || '').toLowerCase();

      if (toolType === 'navigation') {
        return name.includes('navigationpanel') || editableCtor.includes('navigationpanel');
      }
      if (toolType === 'image') {
        return name.includes('image') || editableCtor.includes('createimage');
      }
      if (toolType === 'video') {
        return name.includes('video') || editableCtor.includes('createvideo');
      }
      if (toolType === 'text') {
        return name.includes('text') || editableCtor.includes('createtext');
      }

      return true;
    };

    let forward = Vector3.Forward();
    if (typeof camera.getForwardRay === 'function') {
      forward = camera.getForwardRay(1).direction.clone();
    } else if (camera.target) {
      forward = camera.target.subtract(camera.position);
    }
    if (forward.lengthSquared() < 0.0001) {
      forward = Vector3.Forward();
    }
    forward.normalize();

    const cameraPosition = camera.position.clone();
    const scoredCandidates = attachableMeshes
      .filter((mesh) => !!mesh && mesh.isEnabled() && mesh.isVisible && matchesToolType(mesh))
      .map((mesh) => {
        const worldPosition = mesh.getAbsolutePosition();
        const toMesh = worldPosition.subtract(cameraPosition);
        const distance = toMesh.length();
        if (distance < 0.0001) {
          return { mesh, score: Number.NEGATIVE_INFINITY };
        }

        const directionToMesh = toMesh.scale(1 / distance);
        const forwardDot = Vector3.Dot(forward, directionToMesh);
        // Favor objects in front of camera and closer to center.
        const score = (forwardDot * 2.2) - (distance * 0.18);
        return { mesh, score };
      })
      .filter(({ score }) => score > 0.05)
      .sort((a, b) => b.score - a.score);

    const bestMatch = scoredCandidates[0]?.mesh;
    if (!bestMatch) {
      return false;
    }

    gizmoManager.attachToMesh(bestMatch);
    setAIContext((prev) => {
      const existingTools = Array.isArray(prev.activeTools) ? prev.activeTools : [];
      const label = `${toolType}:${bestMatch.name || 'selected'}`;
      const updated = [label, ...existingTools.filter((item) => item !== label)].slice(0, 5);
      return { ...prev, activeTools: updated };
    });
    return true;
  }, []);

  const handleAITaskExecute = useCallback(async (payload: any) => {
    const result = payload?.result;
    if (!result?.success) {
      return;
    }

    if (result.action === 'openAssetPicker' || result.action === 'openBrowser') {
      const assetType = (result.assetType || 'all') as AssetType;
      setAssetPickerRequest({
        assetType,
        title: `Select ${assetType === 'all' ? 'Asset' : assetType}`,
        onSelect: (asset: Asset) => {
          console.log(`AI-selected asset from picker: ${asset.name} (${asset.type})`);
        },
      });
    }

    if (result.action === 'createDraggableTool') {
      try {
        await createToolFromAIAction(result);
      } catch (error) {
        console.error('Failed to create draggable tool from AI action:', error);
      }
    }

    if (result.action === 'openWorkspaceSelector') {
      setShowWorkspaceSelector(true);
    }

    if (result.action === 'saveWorkspace') {
      try {
        await sceneManagerRef.current?.saveWorkspaceToServer?.();
      } catch {
        sceneManagerRef.current?.saveWorkspaceToFile?.();
      }
    }

    if (result.action === 'createNewWorkspace') {
      try {
        await sceneManagerRef.current?.createNewWorkspace?.();
        setCurrentScreen('scene');
      } catch (error) {
        console.error('Failed to create new workspace from AI action:', error);
      }
    }

    if (result.action === 'setUIPanelTheme' && typeof result.theme === 'string') {
      sceneManagerRef.current?.setCurrentSceneUIPanelTheme?.(result.theme);
    }

    if (result.action === 'navigateToScene' && typeof result.sceneId === 'string') {
      try {
        await sceneManagerRef.current?.navigateToScene?.(result.sceneId);
      } catch (error) {
        console.error('Failed to navigate scene from AI action:', error);
      }
    }

    if (result.action === 'selectToolInCameraView') {
      const selected = selectToolInCameraViewFromAIAction(result);
      if (!selected) {
        console.warn('AI requested tool selection in camera view, but no matching tool was found.');
      }
    }

    // ── Object Manipulation ───────────────────────────────────────────────
    if (result.action === 'deleteSelected') {
      const sceneManagerAny = sceneManagerRef.current as any;
      const gizmoManager = sceneManagerAny?.gizmoManager;
      const attached = gizmoManager?.attachedMesh;
      if (attached) {
        gizmoManager.attachToMesh(null);
        attached.dispose();
      }
    }

    if (result.action === 'duplicateObject') {
      const sceneManagerAny = sceneManagerRef.current as any;
      const gizmoManager = sceneManagerAny?.gizmoManager;
      const scene = sceneRef.current ?? sceneManagerAny?.scene;
      const attached = gizmoManager?.attachedMesh;
      if (attached && scene) {
        const clone = attached.clone(attached.name + '_copy', attached.parent);
        if (clone) {
          clone.position = attached.position.clone();
          clone.position.x += 0.5;
          gizmoManager.attachToMesh(clone);
        }
      }
    }

    // ── Property Editing (set/get on selected object) ─────────────────────
    if (result.action === 'setProperty') {
      const sceneManagerAny = sceneManagerRef.current as any;
      const gizmoManager = sceneManagerAny?.gizmoManager;
      const attached = gizmoManager?.attachedMesh;
      const editableObject = attached?.metadata?.editableObject;
      if (editableObject && result.propertyKey && result.propertyValue !== undefined) {
        editableObject.setPropertyValue(result.propertyKey, result.propertyValue);
      }
    }

    if (result.action === 'getProperty') {
      const sceneManagerAny = sceneManagerRef.current as any;
      const gizmoManager = sceneManagerAny?.gizmoManager;
      const attached = gizmoManager?.attachedMesh;
      const editableObject = attached?.metadata?.editableObject;
      if (editableObject && result.propertyKey) {
        const value = editableObject.getPropertyValue(result.propertyKey);
        // Value is returned via the executor result message — AI will speak it
        result.propertyValue = value;
      }
    }

    // ── Transform Commands ────────────────────────────────────────────────
    if (result.action === 'setPosition') {
      const sceneManagerAny = sceneManagerRef.current as any;
      const gizmoManager = sceneManagerAny?.gizmoManager;
      const attached = gizmoManager?.attachedMesh;
      if (attached) {
        const amount = typeof result.amount === 'number' ? result.amount : 0.5;
        if (result.direction) {
          // Relative move
          switch (result.direction) {
            case 'up':      attached.position.y += amount; break;
            case 'down':    attached.position.y -= amount; break;
            case 'left':    attached.position.x -= amount; break;
            case 'right':   attached.position.x += amount; break;
            case 'forward': attached.position.z += amount; break;
            case 'back':    attached.position.z -= amount; break;
          }
        } else if (result.axis && typeof result.propertyValue === 'number') {
          // Absolute axis set: "set x to 2"
          switch (result.axis) {
            case 'x': attached.position.x = result.propertyValue; break;
            case 'y': attached.position.y = result.propertyValue; break;
            case 'z': attached.position.z = result.propertyValue; break;
          }
        }
      }
    }

    if (result.action === 'setRotation') {
      const sceneManagerAny = sceneManagerRef.current as any;
      const gizmoManager = sceneManagerAny?.gizmoManager;
      const attached = gizmoManager?.attachedMesh;
      if (attached) {
        const amount = typeof result.amount === 'number' ? result.amount : 90;
        const radians = (amount * Math.PI) / 180;
        const axis = result.axis || 'y';
        switch (axis) {
          case 'x': attached.rotation.x += radians; break;
          case 'y': attached.rotation.y += radians; break;
          case 'z': attached.rotation.z += radians; break;
        }
      }
    }

    if (result.action === 'setScale') {
      const sceneManagerAny = sceneManagerRef.current as any;
      const gizmoManager = sceneManagerAny?.gizmoManager;
      const attached = gizmoManager?.attachedMesh;
      if (attached) {
        const amount = typeof result.amount === 'number' ? result.amount : 1;
        // If amount <= 5 treat as absolute scale, otherwise relative multiplier
        if (amount <= 5) {
          attached.scaling.setAll(amount);
        } else {
          attached.scaling.scaleInPlace(amount / 100 + 1); // "scale 50" => 1.5x
        }
        // Also update editableObject if it has a scale property
        const editableObject = attached.metadata?.editableObject;
        if (editableObject) {
          editableObject.setPropertyValue?.('scale', attached.scaling.x);
        }
      }
    }

    // ── Glass / Blur Tuning ───────────────────────────────────────────────
    if (result.action === 'setGlassZoom') {
      const amount = typeof result.amount === 'number' ? result.amount : undefined;
      if (amount !== undefined) {
        const clamped = Math.max(0.1, Math.min(2.0, amount));
        sceneManagerRef.current?.setCurrentSceneGlassZoom?.(clamped);
      }
    }

    if (result.action === 'setBlurSoftness') {
      const amount = typeof result.amount === 'number' ? result.amount : undefined;
      if (amount !== undefined) {
        const clamped = Math.max(0.1, Math.min(2.0, amount));
        sceneManagerRef.current?.setCurrentSceneBlurSoftness?.(clamped);
      }
    }

    // ── Workspace Header Actions ──────────────────────────────────────────
    if (result.action === 'loadWorkspaceFromFile') {
      sceneManagerRef.current?.loadWorkspaceFromFile?.();
    }

    if (result.action === 'goHome') {
      setShowWorkspaceSelector(true);
    }

    // ── Scene Editing ─────────────────────────────────────────────────────
    if (result.action === 'addScene') {
      try {
        const sceneId = `scene-${Date.now()}`;
        sceneManagerRef.current?.addScene?.({
          id: sceneId,
          name: 'New Scene',
          description: '',
          objects: [],
          dome: { type: 'photo', url: 'env/env01.jpg', size: 10, resolution: 32, clickToPlay: true, autoPlay: false, loop: false },
        });
      } catch (error) {
        console.error('Failed to add scene from AI action:', error);
      }
    }

    if (result.action === 'deleteScene') {
      try {
        const allScenes = sceneManagerRef.current?.getAllScenes?.() || [];
        if (allScenes.length > 1) {
          const currentIndex = (sceneManagerRef.current as any)?.currentSceneIndex ?? 0;
          await sceneManagerRef.current?.deleteScene?.(currentIndex);
        }
      } catch (error) {
        console.error('Failed to delete scene from AI action:', error);
      }
    }

    if (result.action === 'duplicateScene') {
      try {
        const sceneId = `scene-${Date.now()}`;
        sceneManagerRef.current?.addScene?.({
          id: sceneId,
          name: 'Duplicated Scene',
          description: '',
          objects: [],
          dome: { type: 'photo', url: 'env/env01.jpg', size: 10, resolution: 32, clickToPlay: true, autoPlay: false, loop: false },
        });
      } catch (error) {
        console.error('Failed to duplicate scene from AI action:', error);
      }
    }

    if (result.action === 'renameScene') {
      try {
        const currentIndex = (sceneManagerRef.current as any)?.currentSceneIndex ?? 0;
        if (result.name) {
          await sceneManagerRef.current?.updateSceneName?.(currentIndex, result.name);
        }
      } catch (error) {
        console.error('Failed to rename scene from AI action:', error);
      }
    }

    if (result.action === 'clearScene') {
      // Clear by creating a fresh workspace (clearWorkspace is private)
      try {
        await sceneManagerRef.current?.createNewWorkspace?.();
        setCurrentScreen('scene');
      } catch (error) {
        console.error('Failed to clear scene from AI action:', error);
      }
    }

    // ── Media Control ─────────────────────────────────────────────────────
    if (result.action === 'playVideo' || result.action === 'pauseVideo' ||
        result.action === 'muteVideo' || result.action === 'unmuteVideo' ||
        result.action === 'volumeUp' || result.action === 'volumeDown' ||
        result.action === 'seekVideoStart' || result.action === 'seekVideoForward' ||
        result.action === 'seekVideoBackward' || result.action === 'stopVideo' ||
        result.action === 'toggleLoop') {
      const sceneManagerAny = sceneManagerRef.current as any;
      const gizmoManager = sceneManagerAny?.gizmoManager;
      const attached = gizmoManager?.attachedMesh;
      if (attached) {
        const videoTexture = (attached as any)._videoTexture || (attached.material as any)?.diffuseTexture;
        const video = videoTexture?.video as HTMLVideoElement | undefined;
        if (video) {
          if (result.action === 'playVideo') video.play();
          if (result.action === 'pauseVideo') video.pause();
          if (result.action === 'muteVideo') video.muted = true;
          if (result.action === 'unmuteVideo') video.muted = false;
          if (result.action === 'volumeUp') video.volume = Math.min(1, video.volume + 0.2);
          if (result.action === 'volumeDown') video.volume = Math.max(0, video.volume - 0.2);
          if (result.action === 'seekVideoStart') { video.currentTime = 0; }
          if (result.action === 'seekVideoForward') { video.currentTime = Math.min(video.duration, video.currentTime + (result.amount || 10)); }
          if (result.action === 'seekVideoBackward') { video.currentTime = Math.max(0, video.currentTime - (result.amount || 10)); }
          if (result.action === 'stopVideo') { video.pause(); video.currentTime = 0; }
          if (result.action === 'toggleLoop') { video.loop = !video.loop; }
        }
      }
    }

    // ── Object Visibility ─────────────────────────────────────────────────
    if (result.action === 'hideObject' || result.action === 'showObject' || result.action === 'toggleVisibility') {
      const sceneManagerAny = sceneManagerRef.current as any;
      const gizmoManager = sceneManagerAny?.gizmoManager;
      const attached = gizmoManager?.attachedMesh;
      if (attached) {
        if (result.action === 'hideObject') attached.isVisible = false;
        if (result.action === 'showObject') attached.isVisible = true;
        if (result.action === 'toggleVisibility') attached.isVisible = !attached.isVisible;
      }
    }

    if (result.action === 'setOpacity') {
      const sceneManagerAny = sceneManagerRef.current as any;
      const gizmoManager = sceneManagerAny?.gizmoManager;
      const attached = gizmoManager?.attachedMesh;
      if (attached && attached.material) {
        const amount = typeof result.amount === 'number' ? Math.max(0, Math.min(1, result.amount)) : 0.5;
        attached.material.alpha = amount;
      }
    }

    // ── Object Queries ────────────────────────────────────────────────────
    if (result.action === 'listObjects') {
      const sceneManagerAny = sceneManagerRef.current as any;
      const gizmoManager = sceneManagerAny?.gizmoManager;
      const attachable = gizmoManager?.attachableMeshes || [];
      const names = attachable.map((m: any) => m.name || 'Unnamed').filter((n: string) => n && !n.startsWith('__'));
      result.objectList = names;
      result.message = names.length > 0
        ? `Objects in scene (${names.length}): ${names.join(', ')}`
        : 'No objects in the scene.';
    }

    if (result.action === 'objectInfo') {
      const sceneManagerAny = sceneManagerRef.current as any;
      const gizmoManager = sceneManagerAny?.gizmoManager;
      const attached = gizmoManager?.attachedMesh;
      if (attached) {
        const editableObject = attached.metadata?.editableObject;
        const objType = editableObject?.constructor?.name || 'Unknown';
        result.message = `Selected: "${attached.name}" (${objType}). Position: (${attached.position.x.toFixed(1)}, ${attached.position.y.toFixed(1)}, ${attached.position.z.toFixed(1)}).`;
      } else {
        result.message = 'No object is currently selected.';
      }
    }

    if (result.action === 'selectByName') {
      const sceneManagerAny = sceneManagerRef.current as any;
      const gizmoManager = sceneManagerAny?.gizmoManager;
      const attachable = gizmoManager?.attachableMeshes || [];
      const targetName = (result.target || '').toLowerCase();
      const found = attachable.find((m: any) => (m.name || '').toLowerCase().includes(targetName));
      if (found) {
        gizmoManager.attachToMesh(found);
        result.message = `Selected "${found.name}".`;
      } else {
        result.message = `No object named "${result.target}" found.`;
      }
    }

    if (result.action === 'selectAll') {
      // Select all is conceptual — attach to first object if any
      const sceneManagerAny = sceneManagerRef.current as any;
      const gizmoManager = sceneManagerAny?.gizmoManager;
      const attachable = gizmoManager?.attachableMeshes || [];
      if (attachable.length > 0) {
        gizmoManager.attachToMesh(attachable[0]);
        result.message = `${attachable.length} objects in scene. Attached to first: "${attachable[0].name}".`;
      }
    }

    // ── Reset Transforms ──────────────────────────────────────────────────
    if (result.action === 'resetPosition' || result.action === 'resetRotation' ||
        result.action === 'resetScale' || result.action === 'resetTransform') {
      const sceneManagerAny = sceneManagerRef.current as any;
      const gizmoManager = sceneManagerAny?.gizmoManager;
      const attached = gizmoManager?.attachedMesh;
      if (attached) {
        if (result.action === 'resetPosition' || result.action === 'resetTransform') {
          attached.position.set(0, 1, 0);
        }
        if (result.action === 'resetRotation' || result.action === 'resetTransform') {
          attached.rotation.set(0, 0, 0);
        }
        if (result.action === 'resetScale' || result.action === 'resetTransform') {
          attached.scaling.setAll(1);
          const editableObject = attached.metadata?.editableObject;
          if (editableObject) editableObject.setPropertyValue?.('scale', 1);
        }
      }
    }

    // ── Alignment ─────────────────────────────────────────────────────────
    if (result.action === 'faceCamera') {
      const sceneManagerAny = sceneManagerRef.current as any;
      const gizmoManager = sceneManagerAny?.gizmoManager;
      const scene = sceneRef.current ?? sceneManagerAny?.scene;
      const attached = gizmoManager?.attachedMesh;
      if (attached && scene?.activeCamera) {
        attached.lookAt(scene.activeCamera.position);
      }
    }

    if (result.action === 'bringForward' || result.action === 'pushBack') {
      const sceneManagerAny = sceneManagerRef.current as any;
      const gizmoManager = sceneManagerAny?.gizmoManager;
      const scene = sceneRef.current ?? sceneManagerAny?.scene;
      const attached = gizmoManager?.attachedMesh;
      if (attached && scene?.activeCamera) {
        const camera = scene.activeCamera;
        const dir = attached.position.subtract(camera.position).normalize();
        const amount = typeof result.amount === 'number' ? result.amount : 0.5;
        if (result.action === 'bringForward') {
          attached.position.subtractInPlace(dir.scale(amount));
        } else {
          attached.position.addInPlace(dir.scale(amount));
        }
      }
    }

    // ── Camera / View Control ─────────────────────────────────────────────
    if (result.action === 'resetCamera') {
      const sceneManagerAny = sceneManagerRef.current as any;
      const scene = sceneRef.current ?? sceneManagerAny?.scene;
      const camera = scene?.activeCamera;
      if (camera) {
        if ('alpha' in camera) { // ArcRotateCamera
          (camera as any).alpha = Math.PI / 2;
          (camera as any).beta = Math.PI / 3;
          (camera as any).radius = 5;
          (camera as any).target?.set(0, 1, 0);
        } else if ('position' in camera) {
          camera.position.set(0, 1.6, -3);
        }
      }
    }

    if (result.action === 'zoomIn' || result.action === 'zoomOut') {
      const sceneManagerAny = sceneManagerRef.current as any;
      const scene = sceneRef.current ?? sceneManagerAny?.scene;
      const camera = scene?.activeCamera;
      if (camera && 'radius' in camera) {
        const step = result.action === 'zoomIn' ? -1 : 1;
        (camera as any).radius = Math.max(0.5, (camera as any).radius + step);
      } else if (camera && 'position' in camera) {
        const fwd = camera.getForwardRay().direction;
        const step = result.action === 'zoomIn' ? 0.5 : -0.5;
        camera.position.addInPlace(fwd.scale(step));
      }
    }

    if (result.action === 'lookAtSelected') {
      const sceneManagerAny = sceneManagerRef.current as any;
      const gizmoManager = sceneManagerAny?.gizmoManager;
      const scene = sceneRef.current ?? sceneManagerAny?.scene;
      const attached = gizmoManager?.attachedMesh;
      const camera = scene?.activeCamera;
      if (attached && camera) {
        if ('setTarget' in camera) {
          (camera as any).setTarget(attached.position);
        }
      }
    }

    if (result.action === 'topView') {
      const sceneManagerAny = sceneManagerRef.current as any;
      const scene = sceneRef.current ?? sceneManagerAny?.scene;
      const camera = scene?.activeCamera;
      if (camera && 'alpha' in camera) {
        (camera as any).alpha = 0;
        (camera as any).beta = 0.01; // almost top-down
        (camera as any).radius = 10;
      }
    }

    if (result.action === 'frontView') {
      const sceneManagerAny = sceneManagerRef.current as any;
      const scene = sceneRef.current ?? sceneManagerAny?.scene;
      const camera = scene?.activeCamera;
      if (camera && 'alpha' in camera) {
        (camera as any).alpha = Math.PI / 2;
        (camera as any).beta = Math.PI / 2;
        (camera as any).radius = 5;
      }
    }

    // ── UI Control ────────────────────────────────────────────────────────
    if (result.action === 'saveToFile') {
      sceneManagerRef.current?.saveWorkspaceToFile?.();
    }

    if (result.action === 'toggleFullscreen') {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen?.().catch(() => {});
      } else {
        document.exitFullscreen?.().catch(() => {});
      }
    }

    if (result.action === 'takeScreenshot') {
      const sceneManagerAny = sceneManagerRef.current as any;
      const scene = sceneRef.current ?? sceneManagerAny?.scene;
      const engine = scene?.getEngine?.();
      if (engine && scene) {
        const { Tools } = await import('@babylonjs/core/Misc/tools');
        Tools.CreateScreenshotUsingRenderTarget(engine, scene.activeCamera!, { width: 1920, height: 1080 });
      }
    }

    if (result.action === 'showInspector' || result.action === 'hideInspector') {
      const sceneManagerAny = sceneManagerRef.current as any;
      const scene = sceneRef.current ?? sceneManagerAny?.scene;
      if (scene) {
        if (result.action === 'showInspector') {
          try {
            await import('@babylonjs/inspector');
            scene.debugLayer.show({ embedMode: true });
          } catch { /* inspector not available */ }
        } else {
          scene.debugLayer.hide();
        }
      }
    }

    if (result.action === 'toggleFPS') {
      const sceneManagerAny = sceneManagerRef.current as any;
      const scene = sceneRef.current ?? sceneManagerAny?.scene;
      const engine = scene?.getEngine?.();
      if (engine) {
        const fpsEl = document.getElementById('fps-counter');
        if (fpsEl) {
          fpsEl.style.display = fpsEl.style.display === 'none' ? 'block' : 'none';
        }
      }
    }

    if (result.action === 'toggleWireframe') {
      const sceneManagerAny = sceneManagerRef.current as any;
      const scene = sceneRef.current ?? sceneManagerAny?.scene;
      if (scene) {
        scene.forceWireframe = !scene.forceWireframe;
      }
    }

    // ── Scene Info ────────────────────────────────────────────────────────
    if (result.action === 'sceneInfo') {
      const sceneManagerAny = sceneManagerRef.current as any;
      const allScenes = sceneManagerRef.current?.getAllScenes?.() || [];
      const currentId = sceneManagerRef.current?.getCurrentSceneId?.();
      const currentScene = allScenes.find((s: any) => s.id === currentId);
      const gizmoManager = sceneManagerAny?.gizmoManager;
      const objectCount = (gizmoManager?.attachableMeshes || []).length;
      result.message = currentScene
        ? `Scene: "${currentScene.name}" (${objectCount} objects). ${allScenes.length} scenes total.`
        : 'No scene information available.';
    }

    if (result.action === 'workspaceInfo') {
      const allScenes = sceneManagerRef.current?.getAllScenes?.() || [];
      result.message = `Workspace has ${allScenes.length} scene(s): ${allScenes.map((s: any) => s.name || s.id).join(', ')}.`;
    }

    // ── Scene Reorder ─────────────────────────────────────────────────────
    if (result.action === 'moveSceneUp' || result.action === 'moveSceneDown') {
      const sceneManagerAny = sceneManagerRef.current as any;
      if (sceneManagerAny?.reorderScene) {
        const currentIndex = sceneManagerAny.currentSceneIndex ?? 0;
        const direction = result.action === 'moveSceneUp' ? -1 : 1;
        sceneManagerAny.reorderScene(currentIndex, currentIndex + direction);
      }
    }

    if (result.action === 'enterVR' || result.action === 'exitVR') {
      const scene = sceneRef.current ?? (sceneManagerRef.current as any)?.scene;
      const xrHelper = scene?.activeCamera?.getEngine?.()?.scenes?.[0]?.activeCamera?.metadata?.xrHelper;
      if (result.action === 'enterVR' && xrHelper) {
        try { await xrHelper.baseExperience?.enterXRAsync?.('immersive-vr', 'local-floor'); } catch { /* noop */ }
      }
      // exitVR is typically handled by the headset/browser
    }

    if (result.action === 'toggleAR') {
      const scene = sceneRef.current ?? (sceneManagerRef.current as any)?.scene;
      const xrHelper = scene?.activeCamera?.getEngine?.()?.scenes?.[0]?.activeCamera?.metadata?.xrHelper;
      if (xrHelper) {
        try { await xrHelper.baseExperience?.enterXRAsync?.('immersive-ar', 'local-floor'); } catch { /* noop */ }
      }
    }
  }, [createToolFromAIAction, selectToolInCameraViewFromAIAction]);

  useEffect(() => {
    const handleEscape = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.key !== 'Escape') {
        return;
      }

      // Close one layer at a time: top-most modal first.
      if (assetPickerRequest !== null) {
        event.preventDefault();
        handleAssetPickerClose();
        return;
      }

      if (showWorkspacePicker) {
        event.preventDefault();
        setShowWorkspacePicker(false);
        return;
      }

      if (showWorkspaceSelector && currentScreen === 'scene') {
        event.preventDefault();
        setShowWorkspaceSelector(false);
      }
    };

    window.addEventListener('keydown', handleEscape);
    return () => {
      window.removeEventListener('keydown', handleEscape);
    };
  }, [
    assetPickerRequest,
    currentScreen,
    handleAssetPickerClose,
    showWorkspacePicker,
    showWorkspaceSelector,
  ]);

  return (
    <div className="app-container">
      {/* Splash Screen */}
      {currentScreen === 'splash' && (
        <SplashScreen onComplete={handleSplashComplete} duration={3000} />
      )}

      {/* Workspace Selector */}
      {currentScreen === 'workspace-selector' && (
        <WorkspaceSelector onWorkspaceSelect={handleWorkspaceSelect} />
      )}

      {/* Main Scene - always rendered but hidden until scene screen */}
      <div className={`app-root ${currentScreen === 'scene' ? 'app-root-visible' : 'app-root-hidden'}`}>
        <SceneComponent 
          id="babylon-canvas" 
          antialias 
          sceneOptions={sceneOptions} 
          onSceneReady={onSceneReady} 
        />
      </div>

      {/* AI Assistant Panel */}
      {aiAgent && currentScreen === 'scene' && (
        <AIAssistantPanel
          aiAgent={aiAgent}
          sceneManager={sceneManagerRef.current || undefined}
          context={aiContext}
          onTaskExecute={handleAITaskExecute}
          position="bottom-right"
          autoSpeak={false}
        />
      )}

      {/* Asset Picker Modal */}
      <AssetPicker
        isOpen={assetPickerRequest !== null}
        assetType={assetPickerRequest?.assetType || 'all'}
        onSelect={handleAssetSelect}
        onClose={handleAssetPickerClose}
        title={assetPickerRequest?.title}
      />

      {/* Workspace Browser Modal */}
      {showWorkspacePicker && (
        <div className="modal-overlay" onClick={() => setShowWorkspacePicker(false)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()}>
            {sceneManagerRef.current ? (
              <WorkspaceBrowser
                sceneManager={sceneManagerRef.current}
                onClose={() => setShowWorkspacePicker(false)}
                onWorkspaceLoaded={(name) => {
                  console.log(`Workspace loaded: ${name}`);
                  setShowWorkspacePicker(false);
                }}
              />
            ) : (
              <div className="scene-loading-message">
                Loading scene manager...
              </div>
            )}
          </div>
        </div>
      )}

      {/* Workspace Selector Modal - triggered from button/shortcut */}
      {showWorkspaceSelector && currentScreen === 'scene' && (
        <div className="workspace-selector-overlay">
          <WorkspaceSelector 
            onWorkspaceSelect={handleWorkspaceSelectorFromButton}
            onCancel={() => setShowWorkspaceSelector(false)}
          />
        </div>
      )}
    </div>
  );
};

export default App;