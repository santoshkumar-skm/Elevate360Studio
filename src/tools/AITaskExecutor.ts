/**
 * AI Task Executor
 * Executes automated tasks based on AI agent commands
 */

import type { AITask, AITaskType, ApplicationContext } from '../types/AIAgent';

type DraggableToolType = 'text' | 'image' | 'video' | 'navigation' | '3dmodel' | 'splat';
type ToolPlacement = 'front' | 'left' | 'right' | 'center' | 'above' | 'below';

function inferToolTypeFromDescription(description: string): DraggableToolType {
  if (description.includes('navigation') || description.includes('link panel')) return 'navigation';
  if (description.includes('image') || description.includes('photo') || description.includes('picture')) return 'image';
  if (description.includes('video')) return 'video';
  if (description.includes('splat')) return 'splat';
  if (description.includes('3d') || description.includes('model') || description.includes('mesh')) return '3dmodel';
  return 'text';
}

function inferPlacementFromDescription(description: string): ToolPlacement {
  if (description.includes('left')) return 'left';
  if (description.includes('right')) return 'right';
  if (description.includes('center')) return 'center';
  if (description.includes('above') || description.includes('up')) return 'above';
  if (description.includes('below') || description.includes('down')) return 'below';
  return 'front';
}

function inferAssetTypeFromDescription(description: string): 'image' | 'video' | 'environment' | 'workspace' | '3dmodel' | 'splat' | 'all' {
  if (description.includes('image') || description.includes('photo') || description.includes('picture')) return 'image';
  if (description.includes('video')) return 'video';
  if (description.includes('environment') || description.includes('dome')) return 'environment';
  if (description.includes('workspace')) return 'workspace';
  if (description.includes('3d') || description.includes('model') || description.includes('mesh')) return '3dmodel';
  if (description.includes('splat')) return 'splat';
  return 'all';
}

function normalizeValue(value: string): string {
  return value.trim().toLowerCase();
}

export interface TaskExecutor {
  execute(task: AITask, context: ApplicationContext): Promise<any>;
  canExecute(taskType: AITaskType): boolean;
}

export class AITaskExecutor {
  private executors: Map<AITaskType, TaskExecutor> = new Map();
  private context: ApplicationContext = {};
  private sceneManager?: any;
  private assetBrowser?: any;

  constructor(sceneManager?: any, assetBrowser?: any) {
    this.sceneManager = sceneManager;
    this.assetBrowser = assetBrowser;
    this.initializeExecutors();
  }

  /**
   * Register executors for different task types
   */
  private initializeExecutors(): void {
    this.executors.set('scene_navigation', new SceneNavigationExecutor(this.sceneManager));
    this.executors.set('asset_selection', new AssetSelectionExecutor(this.assetBrowser));
    this.executors.set('workspace_config', new WorkspaceConfigExecutor(this.sceneManager));
    this.executors.set('3d_creation', new ThreeDCreationExecutor(this.sceneManager));
    this.executors.set('documentation_search', new DocumentationSearchExecutor());
    this.executors.set('general_assistance', new GeneralAssistanceExecutor());
    this.executors.set('gui_tool_placement', new GUIToolPlacementExecutor(this.sceneManager));
    this.executors.set('object_manipulation', new ObjectManipulationExecutor());
    this.executors.set('scene_editing', new SceneEditingExecutor());
    this.executors.set('media_control', new MediaControlExecutor());
    this.executors.set('ui_control', new UIControlExecutor());
  }

  /**
   * Execute a task
   */
  async executeTask(task: AITask, context: Partial<ApplicationContext> = {}): Promise<any> {
    if (context) {
      this.context = { ...this.context, ...context };
    }

    const executor = this.executors.get(task.type);

    if (!executor) {
      throw new Error(`No executor found for task type: ${task.type}`);
    }

    if (!executor.canExecute(task.type)) {
      return {
        success: false,
        error: `Cannot execute task type: ${task.type}`,
        requiresManualIntervention: true,
      };
    }

    try {
      const result = await executor.execute(task, this.context);
      task.executed = true;
      task.result = result;
      return result;
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : 'Unknown error';
      return {
        success: false,
        error: errorMsg,
        requiresManualIntervention: true,
      };
    }
  }

  /**
   * Update context for task execution
   */
  setContext(context: Partial<ApplicationContext>): void {
    this.context = { ...this.context, ...context };
  }

  /**
   * Get current context
   */
  getContext(): ApplicationContext {
    return { ...this.context };
  }
}

/**
 * Scene Navigation Executor
 */
class SceneNavigationExecutor implements TaskExecutor {
  private sceneManager: any;

  constructor(sceneManager: any) {
    this.sceneManager = sceneManager;
  }

  canExecute(taskType: AITaskType): boolean {
    return taskType === 'scene_navigation' && !!this.sceneManager;
  }

  async execute(task: AITask, context: ApplicationContext): Promise<any> {
    const description = task.description.toLowerCase();
    const params = task.parameters || {};
    const actionId = params.actionId as string | undefined;
    const scenes = Array.isArray(this.sceneManager?.getAllScenes?.())
      ? this.sceneManager.getAllScenes()
      : [];

    if (scenes.length === 0) {
      return { success: false, error: 'No scenes available in the current workspace.' };
    }

    const currentSceneId = this.sceneManager?.getCurrentSceneId?.();
    const currentIndex = scenes.findIndex((scene: any) => scene.id === currentSceneId);

    // ── List all scenes ─────────────────────────────────────────────────
    if (actionId === 'list_scenes') {
      const names = scenes.map((s: any, i: number) =>
        `${i + 1}. ${s.name || s.id}${s.id === currentSceneId ? ' (current)' : ''}`);
      return {
        success: true,
        action: 'listScenes',
        scenes: names,
        message: `Available scenes:\n${names.join('\n')}`,
      };
    }

    // ── First scene ─────────────────────────────────────────────────────
    if (actionId === 'navigate_first_scene') {
      const first = scenes[0];
      await this.sceneManager.navigateToScene(first.id);
      return {
        success: true,
        action: 'navigateToScene',
        sceneId: first.id,
        sceneName: first.name,
        message: `Switched to the first scene: ${first.name}.`,
      };
    }

    // ── Last scene ──────────────────────────────────────────────────────
    if (actionId === 'navigate_last_scene') {
      const last = scenes[scenes.length - 1];
      await this.sceneManager.navigateToScene(last.id);
      return {
        success: true,
        action: 'navigateToScene',
        sceneId: last.id,
        sceneName: last.name,
        message: `Switched to the last scene: ${last.name}.`,
      };
    }

    // ── Next scene ──────────────────────────────────────────────────────
    if (actionId === 'navigate_next_scene' || description.includes('next scene')) {
      const nextIndex = currentIndex >= 0 ? (currentIndex + 1) % scenes.length : 0;
      const next = scenes[nextIndex];
      await this.sceneManager.navigateToScene(next.id);
      return {
        success: true,
        action: 'navigateToScene',
        sceneId: next.id,
        sceneName: next.name,
        message: `Switched to scene: ${next.name} (${nextIndex + 1}/${scenes.length}).`,
      };
    }

    // ── Previous scene ──────────────────────────────────────────────────
    if (actionId === 'navigate_prev_scene'
        || description.includes('previous scene') || description.includes('prev scene') || description.includes('back scene')) {
      const prevIndex = currentIndex >= 0
        ? (currentIndex - 1 + scenes.length) % scenes.length
        : Math.max(0, scenes.length - 1);
      const prev = scenes[prevIndex];
      await this.sceneManager.navigateToScene(prev.id);
      return {
        success: true,
        action: 'navigateToScene',
        sceneId: prev.id,
        sceneName: prev.name,
        message: `Switched to scene: ${prev.name} (${prevIndex + 1}/${scenes.length}).`,
      };
    }

    // ── Navigate to specific scene by name ──────────────────────────────
    const sceneTarget = normalizeValue(
      params.sceneName
      || (() => {
        const m = description.match(/(?:navigate to|go to|switch to|load|open|change to)\s+(?:scene\s+)?["']?([^"'\n]+)["']?/i);
        return m?.[1] || '';
      })()
      || context.currentSceneName || '',
    );

    if (!sceneTarget) {
      const names = scenes.map((s: any) => s.name || s.id);
      return {
        success: false,
        error: `Scene name not specified. Available scenes: ${names.join(', ')}. Try "go to scene lobby" or "next scene".`,
        availableScenes: names,
      };
    }

    const byExactId = scenes.find((scene: any) => normalizeValue(String(scene.id || '')) === sceneTarget);
    const byExactName = scenes.find((scene: any) => normalizeValue(String(scene.name || '')) === sceneTarget);
    const byPartialName = scenes.find((scene: any) => normalizeValue(String(scene.name || '')).includes(sceneTarget));
    const targetScene = byExactId || byExactName || byPartialName;

    if (!targetScene) {
      const names = scenes.map((s: any) => s.name || s.id);
      return {
        success: false,
        error: `Scene "${sceneTarget}" not found. Available scenes: ${names.join(', ')}.`,
        availableScenes: names,
      };
    }

    await this.sceneManager.navigateToScene(targetScene.id);
    return {
      success: true,
      action: 'navigateToScene',
      sceneId: targetScene.id,
      sceneName: targetScene.name,
      message: `Switched to scene: ${targetScene.name}.`,
    };
  }
}

/**
 * Asset Selection Executor
 */
class AssetSelectionExecutor implements TaskExecutor {
  private assetBrowser: any;

  constructor(assetBrowser: any) {
    this.assetBrowser = assetBrowser;
  }

  canExecute(taskType: AITaskType): boolean {
    return taskType === 'asset_selection';
  }

  async execute(task: AITask, _context: ApplicationContext): Promise<any> {
    const description = task.description.toLowerCase();
    const params = task.parameters || {};
    const actionId = params.actionId as string | undefined;
    const toolType = (params.toolType as string | undefined) || inferToolTypeFromDescription(description);
    const assetType = (params.assetType as string | undefined) || 'all';

    // ── Deselect tool ───────────────────────────────────────────────────
    if (actionId === 'deselect_tool') {
      return {
        success: true,
        action: 'deselectTool',
        message: 'Deselected the current tool.',
      };
    }

    // ── Select tool in camera view ──────────────────────────────────────
    if (actionId === 'select_tool_in_view'
        || (params.action === 'select' && /(camera|viewport|view|visible|in front)/i.test(description))
        || (/(select|choose|pick).*(panel|tool|object|mesh)/i.test(description)
            && !/(open|show|launch|browse).*(picker|browser|library)/i.test(description))) {
      return {
        success: true,
        action: 'selectToolInCameraView',
        toolType,
        message: `Selecting ${toolType} tool in camera view.`,
      };
    }

    // ── Open asset picker ───────────────────────────────────────────────
    if (actionId === 'open_asset_picker'
        || params.action === 'open'
        || /(open|show|launch|browse).*(asset\s*(picker|browser)|picker|library)/i.test(description)) {
      const resolvedAssetType = assetType !== 'all' ? assetType : inferAssetTypeFromDescription(description);
      return {
        success: true,
        action: 'openAssetPicker',
        assetType: resolvedAssetType,
        message: `Opening ${resolvedAssetType === 'all' ? 'asset' : resolvedAssetType} asset picker.`,
      };
    }

    // ── Fallback: extract asset name and try direct selection ────────────
    const assetName = (params.target as string | undefined)
      || (() => {
        const m = description.match(/(?:select|choose|pick|load|browse)\s+(?:asset\s+)?["']?([^"'\n]+)["']?/i);
        return m?.[1];
      })();

    if (!assetName || !this.assetBrowser) {
      const resolvedAssetType = assetType !== 'all' ? assetType : inferAssetTypeFromDescription(description);
      return {
        success: true,
        action: 'openAssetPicker',
        assetType: resolvedAssetType,
        message: `Opening ${resolvedAssetType === 'all' ? 'asset' : resolvedAssetType} asset picker.`,
      };
    }

    const asset = this.assetBrowser.findAsset(assetName);
    if (!asset) {
      return { success: false, error: `Asset "${assetName}" not found. Opening the picker instead.` };
    }

    this.assetBrowser.selectAsset(asset.id);
    return { success: true, selectedAsset: assetName, message: `Selected asset: ${assetName}.` };
  }
}

/**
 * Workspace Configuration Executor
 */
class WorkspaceConfigExecutor implements TaskExecutor {
  private sceneManager: any;

  constructor(sceneManager: any) {
    this.sceneManager = sceneManager;
  }

  canExecute(taskType: AITaskType): boolean {
    return taskType === 'workspace_config';
  }

  async execute(task: AITask, _context: ApplicationContext): Promise<any> {
    const description = task.description.toLowerCase();
    const params = task.parameters || {};
    const actionId = params.actionId as string | undefined;
    const theme = params.theme as string | undefined;

    // ── Theme change (actionId-based) ───────────────────────────────────
    if (actionId?.startsWith('set_theme_')) {
      const resolved = actionId.replace('set_theme_', '');
      return {
        success: true,
        action: 'setUIPanelTheme',
        theme: resolved,
        message: `Applied ${resolved} UI theme.`,
      };
    }

    // ── Theme change (entity-based) ─────────────────────────────────────
    if (theme) {
      return {
        success: true,
        action: 'setUIPanelTheme',
        theme,
        message: `Applied ${theme} UI theme.`,
      };
    }

    // ── Theme change (fallback regex) ───────────────────────────────────
    const themeMatch = description.match(/(dark|light|glass|solid)\s*(?:ui\s*)?(?:theme|mode)/i);
    if (themeMatch) {
      return {
        success: true,
        action: 'setUIPanelTheme',
        theme: normalizeValue(themeMatch[1]),
        message: `Applied ${normalizeValue(themeMatch[1])} UI theme.`,
      };
    }

    // ── Save workspace ──────────────────────────────────────────────────
    if (actionId === 'save_workspace' || params.action === 'save'
        || /(save|store).*(workspace|project)/i.test(description)) {
      return {
        success: true,
        action: 'saveWorkspace',
        message: 'Workspace saved successfully.',
      };
    }

    // ── Create new workspace ────────────────────────────────────────────
    if (actionId === 'create_new_workspace' || /(create|new).*(workspace)/i.test(description)) {
      return {
        success: true,
        action: 'createNewWorkspace',
        message: 'New workspace created. Start adding content!',
      };
    }

    // ── Open workspace selector ─────────────────────────────────────────
    if (actionId === 'open_workspace_selector' || params.action === 'open' || params.action === 'navigate'
        || /(open|show|launch|load|switch).*(workspace)/i.test(description)) {
      return {
        success: true,
        action: 'openWorkspaceSelector',
        message: 'Opening workspace selector.',
      };
    }

    // ── Share workspace ─────────────────────────────────────────────────
    if (actionId === 'share_workspace') {
      return {
        success: true,
        action: 'shareWorkspace',
        message: 'Preparing to share workspace.',
      };
    }

    // ── Load workspace from file ────────────────────────────────────────
    if (actionId === 'load_workspace_from_file') {
      return {
        success: true,
        action: 'loadWorkspaceFromFile',
        message: 'Opening file picker to load workspace.',
      };
    }

    // ── Glass zoom ──────────────────────────────────────────────────────
    if (actionId === 'set_glass_zoom') {
      return {
        success: true,
        action: 'setGlassZoom',
        amount: params.amount,
        message: 'Adjusting glass zoom level.',
      };
    }

    // ── Blur softness ───────────────────────────────────────────────────
    if (actionId === 'set_blur_softness') {
      return {
        success: true,
        action: 'setBlurSoftness',
        amount: params.amount,
        message: 'Adjusting blur softness.',
      };
    }

    // ── Workspace info ──────────────────────────────────────────────────
    if (actionId === 'workspace_info') {
      return {
        success: true,
        action: 'workspaceInfo',
        message: 'Getting workspace information.',
      };
    }

    // ── Voice / AI settings ─────────────────────────────────────────────
    if (actionId === 'switch_voice_mode') {
      return {
        success: true,
        action: 'switchVoiceMode',
        target: params.target || '',
        message: 'Switching voice mode.',
      };
    }
    if (actionId === 'switch_ai_provider') {
      return {
        success: true,
        action: 'switchAIProvider',
        target: params.target || '',
        message: 'Switching AI provider.',
      };
    }
    if (actionId === 'toggle_auto_speak') {
      return {
        success: true,
        action: 'toggleAutoSpeak',
        message: 'Toggling auto-speak.',
      };
    }

    // ── Configuration toggles ───────────────────────────────────────────
    const config: Record<string, any> = {};
    if (description.includes('lighting')) config.lighting = true;
    if (description.includes('physics')) config.physics = true;
    if (description.includes('shadows')) config.shadows = true;
    if (description.includes('fog')) config.fog = true;
    if (description.includes('performance')) config.performanceMode = true;

    return {
      success: true,
      action: this.sceneManager ? 'applyConfig' : 'openWorkspaceSelector',
      config,
      message: Object.keys(config).length > 0
        ? 'Workspace configuration updated.'
        : 'Opening workspace tools.',
    };
  }
}

/**
 * 3D Creation Executor
 */
class ThreeDCreationExecutor implements TaskExecutor {
  private sceneManager: any;

  constructor(sceneManager: any) {
    this.sceneManager = sceneManager;
  }

  canExecute(taskType: AITaskType): boolean {
    return taskType === '3d_creation' && !!this.sceneManager;
  }

  async execute(task: AITask, _context: ApplicationContext): Promise<any> {
    const description = task.description.toLowerCase();
    const params = task.parameters || {};
    const actionId = params.actionId as string | undefined;

    // Resolve tool type: actionId can encode it (e.g. create_text_panel → text)
    let toolType = (params.toolType as string | undefined) || inferToolTypeFromDescription(description);
    if (actionId === 'create_text_panel') toolType = 'text';
    else if (actionId === 'create_image_panel') toolType = 'image';
    else if (actionId === 'create_video_panel') toolType = 'video';
    else if (actionId === 'create_navigation_panel') toolType = 'navigation';
    else if (actionId === 'create_dome') toolType = 'dome';
    else if (actionId === 'create_3d_model') toolType = '3dmodel';
    else if (actionId === 'create_splat') toolType = 'splat';

    const placement = (params.placement as string | undefined) || inferPlacementFromDescription(description);

    // ── Dome / environment creation ─────────────────────────────────────
    if (toolType === 'dome') {
      return {
        success: true,
        action: 'openAssetPicker',
        assetType: 'environment',
        message: 'Opening the environment picker to select a dome/skybox.',
      };
    }

    // ── 3D model / splat creation → open asset picker ───────────────────
    if (toolType === '3dmodel') {
      return {
        success: true,
        action: 'openAssetPicker',
        assetType: '3dmodel',
        message: 'Opening the 3D model picker. Select a model to add.',
      };
    }

    if (toolType === 'splat') {
      return {
        success: true,
        action: 'openAssetPicker',
        assetType: 'splat',
        message: 'Opening the splat picker. Select a Gaussian splat to add.',
      };
    }

    // ── Draggable panel creation ────────────────────────────────────────
    if (['text', 'image', 'video', 'navigation'].includes(toolType)) {
      const defaultText = toolType === 'text'
        ? (task.description.replace(/.*(?:text|panel)\s*/i, '').trim() || 'Tap Edit to modify text')
        : 'Tap Edit to modify text';

      return {
        success: true,
        action: 'createDraggableTool',
        toolType,
        placement,
        text: defaultText,
        message: `Created ${toolType} panel ${placement === 'front' ? 'in front of you' : placement}.`,
      };
    }

    // ── Generic 3D object creation ──────────────────────────────────────
    const positionMatch = description.match(/(?:at|place|position)\s+(?:x[:=\s]+)?(-?\d+)\s+(?:y[:=\s]+)?(-?\d+)\s+(?:z[:=\s]+)?(-?\d+)/i);
    const position = positionMatch
      ? { x: parseInt(positionMatch[1]), y: parseInt(positionMatch[2]), z: parseInt(positionMatch[3]) }
      : { x: 0, y: 1, z: 0 };

    return {
      success: true,
      action: 'createObject',
      objectType: toolType,
      position,
      message: `Created ${toolType} at position (${position.x}, ${position.y}, ${position.z}).`,
      requiresUserConfirmation: true,
    };
  }
}

/**
 * Documentation Search Executor
 */
class DocumentationSearchExecutor implements TaskExecutor {
  canExecute(taskType: AITaskType): boolean {
    return taskType === 'documentation_search';
  }

  async execute(task: AITask, _context: ApplicationContext): Promise<any> {
    const description = task.description.toLowerCase();

    // Extract search query
    const queryMatch = description.match(/(?:search|find|help|guide|information about)\s+([^\n]+)/i);
    const query = queryMatch?.[1] || '';

    const docs = [
      'Asset Browser',
      'Multi Scene Navigation',
      'Workspace Loading',
      'Utilities',
      'Server',
      'VR Workspace Selection',
    ];

    const relevantDocs = docs.filter(doc => query.toLowerCase().includes(doc.toLowerCase()));

    return {
      success: true,
      action: 'searchDocs',
      query,
      results: relevantDocs.length > 0 ? relevantDocs : docs,
      message: `Found documentation: ${relevantDocs.join(', ') || 'Check all available docs'}`,
    };
  }
}

/**
 * General Assistance Executor
 */
class GeneralAssistanceExecutor implements TaskExecutor {
  canExecute(taskType: AITaskType): boolean {
    return taskType === 'general_assistance';
  }

  async execute(_task: AITask): Promise<any> {
    return {
      success: true,
      action: 'provideAssistance',
      message: 'Assistance provided. The AI will guide you further in the chat.',
    };
  }
}

/**
 * GUI Tool Placement Executor
 */
class GUIToolPlacementExecutor implements TaskExecutor {
  private sceneManager: any;

  constructor(sceneManager: any) {
    this.sceneManager = sceneManager;
  }

  canExecute(taskType: AITaskType): boolean {
    return taskType === 'gui_tool_placement' && !!this.sceneManager;
  }

  async execute(task: AITask, _context: ApplicationContext): Promise<any> {
    const description = task.description.toLowerCase();
    const params = task.parameters || {};
    const toolType = (params.toolType as string | undefined) || inferToolTypeFromDescription(description);
    const placement = (params.placement as string | undefined) || inferPlacementFromDescription(description);

    return {
      success: true,
      action: 'createDraggableTool',
      toolType,
      placement,
      requiresUserConfirmation: false,
      message: `Placed ${toolType} tool ${placement === 'front' ? 'in front of you' : placement}.`,
    };
  }
}

/**
 * Object Manipulation Executor — delete, move, scale, rotate, duplicate, lock/unlock, rename, properties
 */
class ObjectManipulationExecutor implements TaskExecutor {
  canExecute(taskType: AITaskType): boolean {
    return taskType === 'object_manipulation';
  }

  async execute(task: AITask, _context: ApplicationContext): Promise<any> {
    const params = task.parameters || {};
    const actionId = params.actionId as string | undefined;

    switch (actionId) {
      case 'delete_selected':
        return { success: true, action: 'deleteSelected', message: 'Deleted the selected object.' };
      case 'move_object':
        return { success: true, action: 'moveObject', placement: params.placement || 'front', message: 'Moving the selected object.' };
      case 'scale_object':
        return { success: true, action: 'scaleObject', amount: params.amount, message: 'Scaling the selected object.' };
      case 'rotate_object':
        return { success: true, action: 'rotateObject', amount: params.amount, axis: params.axis, message: 'Rotating the selected object.' };
      case 'duplicate_object':
        return { success: true, action: 'duplicateObject', message: 'Duplicated the selected object.' };
      case 'lock_object':
        return { success: true, action: 'lockObject', message: 'Object locked in place.' };
      case 'unlock_object':
        return { success: true, action: 'unlockObject', message: 'Object unlocked.' };
      case 'rename_object':
        return { success: true, action: 'renameObject', name: params.target || '', message: 'Renaming the object.' };
      case 'show_properties':
        return { success: true, action: 'showProperties', message: 'Showing properties.' };
      case 'set_property':
        return {
          success: true,
          action: 'setProperty',
          propertyKey: params.propertyKey || '',
          propertyValue: params.propertyValue,
          message: `Set ${params.propertyKey || 'property'} to ${params.propertyValue ?? 'new value'}.`,
        };
      case 'get_property':
        return {
          success: true,
          action: 'getProperty',
          propertyKey: params.propertyKey || '',
          message: `Reading ${params.propertyKey || 'property'}.`,
        };
      case 'set_position':
        return {
          success: true,
          action: 'setPosition',
          amount: params.amount,
          direction: params.direction,
          axis: params.axis,
          propertyValue: params.propertyValue,
          message: 'Adjusting position.',
        };
      case 'set_rotation':
        return {
          success: true,
          action: 'setRotation',
          amount: params.amount,
          axis: params.axis,
          propertyValue: params.propertyValue,
          message: 'Adjusting rotation.',
        };
      case 'set_scale':
        return {
          success: true,
          action: 'setScale',
          amount: params.amount,
          propertyValue: params.propertyValue,
          message: 'Adjusting scale.',
        };
      // ── Visibility ──────────────────────────────────────────────
      case 'hide_object':
        return { success: true, action: 'hideObject', message: 'Object hidden.' };
      case 'show_object':
        return { success: true, action: 'showObject', message: 'Object is now visible.' };
      case 'toggle_visibility':
        return { success: true, action: 'toggleVisibility', message: 'Toggled visibility.' };
      case 'set_opacity':
        return {
          success: true,
          action: 'setOpacity',
          amount: params.amount,
          message: `Setting opacity${params.amount !== undefined ? ` to ${params.amount}` : ''}.`,
        };
      // ── Queries ──────────────────────────────────────────────────
      case 'list_objects':
        return { success: true, action: 'listObjects', message: 'Listing objects in the scene.' };
      case 'object_info':
        return { success: true, action: 'objectInfo', message: 'Getting object info.' };
      case 'select_by_name':
        return { success: true, action: 'selectByName', target: params.target || '', message: `Looking for "${params.target || ''}".` };
      case 'select_all':
        return { success: true, action: 'selectAll', message: 'Selected all objects.' };
      // ── Reset Transforms ────────────────────────────────────────
      case 'reset_position':
        return { success: true, action: 'resetPosition', message: 'Position reset to origin.' };
      case 'reset_rotation':
        return { success: true, action: 'resetRotation', message: 'Rotation reset.' };
      case 'reset_scale':
        return { success: true, action: 'resetScale', message: 'Scale reset to default.' };
      case 'reset_transform':
        return { success: true, action: 'resetTransform', message: 'All transforms reset.' };
      // ── Alignment ───────────────────────────────────────────────
      case 'face_camera':
        return { success: true, action: 'faceCamera', message: 'Object now faces the camera.' };
      case 'bring_forward':
        return { success: true, action: 'bringForward', amount: params.amount, message: 'Bringing object closer.' };
      case 'push_back':
        return { success: true, action: 'pushBack', amount: params.amount, message: 'Pushing object further.' };
      default:
        return { success: false, message: 'Unknown object manipulation action.' };
    }
  }
}

/**
 * Scene Editing Executor — add/delete/duplicate/rename/clear scenes, scene properties
 */
class SceneEditingExecutor implements TaskExecutor {
  canExecute(taskType: AITaskType): boolean {
    return taskType === 'scene_editing';
  }

  async execute(task: AITask, _context: ApplicationContext): Promise<any> {
    const params = task.parameters || {};
    const actionId = params.actionId as string | undefined;

    switch (actionId) {
      case 'add_scene':
        return { success: true, action: 'addScene', message: 'Adding a new scene.' };
      case 'delete_scene':
        return { success: true, action: 'deleteScene', message: 'Deleting the scene.' };
      case 'duplicate_scene':
        return { success: true, action: 'duplicateScene', message: 'Duplicating the scene.' };
      case 'rename_scene':
        return { success: true, action: 'renameScene', name: params.target || params.sceneName || '', message: 'Renaming the scene.' };
      case 'clear_scene':
        return { success: true, action: 'clearScene', message: 'Clearing all objects from the scene.' };
      case 'open_scene_properties':
        return { success: true, action: 'openSceneProperties', message: 'Opening scene properties.' };
      case 'scene_info':
        return { success: true, action: 'sceneInfo', message: 'Getting scene info.' };
      case 'delete_all':
        return { success: true, action: 'clearScene', message: 'Clearing all objects from the scene.' };
      case 'move_scene_up':
        return { success: true, action: 'moveSceneUp', message: 'Moving scene up in the list.' };
      case 'move_scene_down':
        return { success: true, action: 'moveSceneDown', message: 'Moving scene down in the list.' };
      default:
        return { success: false, message: 'Unknown scene editing action.' };
    }
  }
}

/**
 * Media Control Executor — play, pause, mute, unmute, volume
 */
class MediaControlExecutor implements TaskExecutor {
  canExecute(taskType: AITaskType): boolean {
    return taskType === 'media_control';
  }

  async execute(task: AITask, _context: ApplicationContext): Promise<any> {
    const params = task.parameters || {};
    const actionId = params.actionId as string | undefined;

    switch (actionId) {
      case 'play_video':
        return { success: true, action: 'playVideo', message: 'Playing video.' };
      case 'pause_video':
        return { success: true, action: 'pauseVideo', message: 'Video paused.' };
      case 'mute_video':
        return { success: true, action: 'muteVideo', message: 'Video muted.' };
      case 'unmute_video':
        return { success: true, action: 'unmuteVideo', message: 'Video unmuted.' };
      case 'volume_up':
        return { success: true, action: 'volumeUp', message: 'Volume increased.' };
      case 'volume_down':
        return { success: true, action: 'volumeDown', message: 'Volume decreased.' };
      case 'seek_video_start':
        return { success: true, action: 'seekVideoStart', message: 'Rewound to the beginning.' };
      case 'seek_video_forward':
        return { success: true, action: 'seekVideoForward', amount: params.amount || 10, message: 'Skipping forward.' };
      case 'seek_video_backward':
        return { success: true, action: 'seekVideoBackward', amount: params.amount || 10, message: 'Skipping backward.' };
      case 'stop_video':
        return { success: true, action: 'stopVideo', message: 'Video stopped.' };
      case 'toggle_loop':
        return { success: true, action: 'toggleLoop', message: 'Toggling loop.' };
      default:
        return { success: false, message: 'Unknown media control action.' };
    }
  }
}

/**
 * UI Control Executor — VR/AR entry/exit, viewer mode, storyboard, save-to-file, upload, chat
 */
class UIControlExecutor implements TaskExecutor {
  canExecute(taskType: AITaskType): boolean {
    return taskType === 'ui_control';
  }

  async execute(task: AITask, _context: ApplicationContext): Promise<any> {
    const params = task.parameters || {};
    const actionId = params.actionId as string | undefined;

    switch (actionId) {
      case 'enter_vr':
        return { success: true, action: 'enterVR', message: 'Entering VR mode.' };
      case 'exit_vr':
        return { success: true, action: 'exitVR', message: 'Exiting VR mode.' };
      case 'toggle_viewer_mode':
        return { success: true, action: 'toggleViewerMode', message: 'Toggling viewer mode.' };
      case 'show_storyboard':
        return { success: true, action: 'showStoryboard', message: 'Opening storyboard.' };
      case 'show_scenes_panel':
        return { success: true, action: 'showScenesPanel', message: 'Opening scenes panel.' };
      case 'toggle_ar':
        return { success: true, action: 'toggleAR', message: 'Toggling AR passthrough.' };
      case 'save_to_file':
        return { success: true, action: 'saveToFile', message: 'Downloading workspace file.' };
      case 'upload_asset':
        return { success: true, action: 'uploadAsset', message: 'Opening file picker.' };
      case 'clear_chat':
        return { success: true, action: 'clearChat', message: 'Chat history cleared.' };
      case 'go_home':
        return { success: true, action: 'goHome', message: 'Going to the home screen.' };
      case 'reset_camera':
        return { success: true, action: 'resetCamera', message: 'Camera reset to default view.' };
      case 'zoom_in':
        return { success: true, action: 'zoomIn', message: 'Zooming in.' };
      case 'zoom_out':
        return { success: true, action: 'zoomOut', message: 'Zooming out.' };
      case 'look_at_selected':
        return { success: true, action: 'lookAtSelected', message: 'Focusing on selected object.' };
      case 'top_view':
        return { success: true, action: 'topView', message: 'Switching to top-down view.' };
      case 'front_view':
        return { success: true, action: 'frontView', message: 'Switching to front view.' };
      case 'toggle_fullscreen':
        return { success: true, action: 'toggleFullscreen', message: 'Toggling fullscreen.' };
      case 'take_screenshot':
        return { success: true, action: 'takeScreenshot', message: 'Screenshot captured.' };
      case 'show_inspector':
        return { success: true, action: 'showInspector', message: 'Opening inspector.' };
      case 'hide_inspector':
        return { success: true, action: 'hideInspector', message: 'Closing inspector.' };
      case 'toggle_fps':
        return { success: true, action: 'toggleFPS', message: 'Toggling FPS counter.' };
      case 'toggle_wireframe':
        return { success: true, action: 'toggleWireframe', message: 'Toggling wireframe mode.' };
      default:
        return { success: false, message: 'Unknown UI control action.' };
    }
  }
}
