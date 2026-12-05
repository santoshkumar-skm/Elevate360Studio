/**
 * Local-First AI Agent Service
 *
 * Autonomous NLU engine with:
 * - Fine-grained action registry (every app action mapped to trigger phrases)
 * - Fuzzy matching (handles speech recognition errors)
 * - Two-tier classification (broad intent → specific action)
 * - Entity extraction with synonym expansion
 * - Context-aware reasoning
 * - Capability queries ("what can you do?")
 * - Thorough response generation with follow-up suggestions
 *
 * All local, zero cost.
 */

import type { AIMessage, AIAgentConfig, AIResponse, ApplicationContext, AITask, AITaskType } from '../types/AIAgent';
import { LLMIntentParser, buildToolSchemas, type LLMChatMessage } from './LLMIntentParser';
import type { AITaskExecutor } from '../tools/AITaskExecutor';

// ─── Agent Loop Types ─────────────────────────────────────────────────────

export type AgentStep =
  | { kind: 'thought'; text: string }
  | { kind: 'tool_call'; name: string; args: Record<string, any> }
  | { kind: 'tool_result'; name: string; result: any }
  | { kind: 'final'; text: string }
  | { kind: 'error'; message: string };

export interface RunAgentOptions {
  executor: AITaskExecutor;
  onStep?: (step: AgentStep) => void;
  signal?: AbortSignal;
  maxSteps?: number;
  context?: Partial<ApplicationContext>;
}

export interface RunAgentResult {
  finalText: string;
  steps: AgentStep[];
  stoppedReason: 'done' | 'max_steps' | 'aborted' | 'error';
}

// ═══════════════════════════════════════════════════════════════════════════
// ACTION REGISTRY — every concrete action the app can perform
// ═══════════════════════════════════════════════════════════════════════════

interface ActionDefinition {
  /** Unique action identifier — passed to executors for precise routing. */
  id: string;
  /** Broad task category for executor dispatch. */
  category: AITaskType;
  /** Trigger phrases – user input that should activate this action. */
  triggers: string[];
  /** Human-readable description (shown for capability queries). */
  description: string;
  /** Response template. Use {{entity}} placeholders for extracted values. */
  response: string;
  /** Follow-up suggestions. */
  followUp?: string;
  /** Entity keys this action cares about. */
  entities?: string[];
}

const ACTION_REGISTRY: ActionDefinition[] = [
  // ─── Scene Navigation ───────────────────────────────────────────────────
  {
    id: 'navigate_next_scene',
    category: 'scene_navigation',
    triggers: [
      'next scene', 'go to next scene', 'go forward', 'next room', 'move forward',
      'show next', 'advance', 'skip ahead', 'forward scene', 'continue',
      'go ahead', 'move on', 'proceed', 'next one', 'show me the next',
      'take me to next', 'next slide', 'next page', 'step forward',
    ],
    description: 'Navigate to the next scene',
    response: 'Moving to the next scene.',
    followUp: 'Say "next scene" again or "previous scene" to go back.',
  },
  {
    id: 'navigate_prev_scene',
    category: 'scene_navigation',
    triggers: [
      'previous scene', 'prev scene', 'go back', 'back scene', 'last scene',
      'go backward', 'move back', 'show previous', 'back up', 'go to previous',
      'take me back', 'return', 'rewind', 'previous room', 'back one',
      'step back', 'go to last', 'before this', 'previous one',
    ],
    description: 'Navigate to the previous scene',
    response: 'Going back to the previous scene.',
    followUp: 'Say "next scene" to go forward again.',
  },
  {
    id: 'navigate_first_scene',
    category: 'scene_navigation',
    triggers: [
      'first scene', 'go to first', 'go to beginning', 'start over', 'beginning',
      'go to start', 'restart scenes', 'scene one', 'go to scene one',
      'take me to the beginning', 'from the start', 'initial scene',
    ],
    description: 'Navigate to the first scene',
    response: 'Navigating to the first scene.',
  },
  {
    id: 'navigate_last_scene',
    category: 'scene_navigation',
    triggers: [
      'last scene', 'go to last', 'go to end', 'final scene', 'end scene',
      'go to the end', 'skip to end', 'jump to last', 'take me to the last',
    ],
    description: 'Navigate to the last scene',
    response: 'Navigating to the last scene.',
  },
  {
    id: 'navigate_to_scene',
    category: 'scene_navigation',
    triggers: [
      'navigate to', 'go to', 'switch to', 'move to', 'jump to', 'teleport to',
      'transport to', 'take me to', 'bring me to', 'travel to', 'fly to',
      'warp to', 'load scene', 'open scene', 'change scene', 'enter scene',
      'visit scene', 'go to scene', 'switch scene', 'change to',
    ],
    description: 'Navigate to a specific scene by name',
    response: 'Navigating to "{{sceneName}}".',
    entities: ['sceneName'],
  },
  {
    id: 'list_scenes',
    category: 'scene_navigation',
    triggers: [
      'list scenes', 'what scenes', 'show scenes', 'available scenes',
      'how many scenes', 'scene list', 'all scenes', 'which scenes',
      'show all scenes', 'what rooms', 'list all scenes', 'what scenes are there',
    ],
    description: 'List all available scenes in the workspace',
    response: 'Here are the available scenes.',
  },

  // ─── Asset Selection / Browsing ─────────────────────────────────────────
  {
    id: 'select_tool_in_view',
    category: 'asset_selection',
    triggers: [
      'select panel', 'select tool', 'select object', 'select mesh',
      'select the panel', 'select the tool', 'select navigation panel',
      'select text panel', 'select image panel', 'select video panel',
      'pick tool', 'pick panel', 'pick the object', 'grab tool', 'grab panel',
      'focus on panel', 'focus on tool', 'focus panel', 'focus tool',
      'highlight panel', 'highlight tool', 'click on panel', 'tap on panel',
      'target panel', 'target tool', 'point to panel', 'point to tool',
      'find panel', 'find tool', 'locate panel', 'locate tool',
      'select it', 'grab it', 'pick it', 'select that', 'grab that',
      'select in view', 'select in front', 'choose panel', 'choose tool',
      'select the nearest', 'select closest', 'select the thing',
      'select what I see', 'select the one in front',
    ],
    description: 'Select a tool or panel visible in your camera view',
    response: 'Selecting the {{toolType}} in your view.',
    entities: ['toolType'],
  },
  {
    id: 'open_asset_picker',
    category: 'asset_selection',
    triggers: [
      'open asset picker', 'open picker', 'show picker', 'launch picker',
      'open asset browser', 'show asset browser', 'browse assets',
      'open library', 'show library', 'asset library', 'open assets',
      'show assets', 'browse library', 'launch asset browser',
      'open the picker', 'show the picker', 'open browser',
      'i want to browse', 'let me browse', 'show me assets',
      'bring up the picker', 'bring up assets', 'pull up assets',
      'open image picker', 'open video picker', 'open model picker',
      'browse images', 'browse videos', 'browse models',
      'find an asset', 'search assets', 'look for assets',
      'i need an image', 'i need a video', 'i need a model',
      'show me images', 'show me videos', 'show me models',
    ],
    description: 'Open the asset browser/picker to browse content',
    response: 'Opening the {{assetType}} asset picker.',
    entities: ['assetType'],
  },
  {
    id: 'deselect_tool',
    category: 'asset_selection',
    triggers: [
      'deselect', 'deselect tool', 'deselect panel', 'unselect',
      'release', 'let go', 'drop selection', 'clear selection',
      'deselect all', 'unselect all', 'nothing selected',
    ],
    description: 'Deselect the currently selected tool/panel',
    response: 'Deselecting the current tool.',
  },

  // ─── Workspace Management ──────────────────────────────────────────────
  {
    id: 'open_workspace_selector',
    category: 'workspace_config',
    triggers: [
      'open workspace', 'open workspace selector', 'workspace selector',
      'show workspace selector', 'launch workspace selector',
      'workspace browser', 'open workspace browser', 'show workspaces',
      'load workspace', 'switch workspace', 'change workspace',
      'browse workspaces', 'show me workspaces', 'list workspaces',
      'available workspaces', 'open project', 'load project',
    ],
    description: 'Open the workspace selector to browse/load workspaces',
    response: 'Opening the workspace selector.',
    followUp: 'Choose a workspace to load or create a new one.',
  },
  {
    id: 'save_workspace',
    category: 'workspace_config',
    triggers: [
      'save workspace', 'save project', 'save', 'save current',
      'save my work', 'save everything', 'store workspace',
      'persist workspace', 'backup workspace', 'export workspace',
      'save changes', 'save this', 'keep changes', 'save now',
      'save the workspace', 'save the project', 'save it',
      'download workspace', 'save progress',
    ],
    description: 'Save the current workspace',
    response: 'Saving your workspace now.',
    followUp: 'Your workspace has been saved. You can continue working.',
  },
  {
    id: 'create_new_workspace',
    category: 'workspace_config',
    triggers: [
      'create workspace', 'new workspace', 'create new workspace',
      'new project', 'create project', 'start new', 'start fresh',
      'blank workspace', 'empty workspace', 'new empty workspace',
      'fresh workspace', 'clean workspace', 'reset workspace',
      'make a new workspace', 'build a new workspace',
    ],
    description: 'Create a new empty workspace',
    response: 'Creating a new workspace.',
    followUp: 'Your new workspace is ready. Start adding content!',
  },
  {
    id: 'set_theme_dark',
    category: 'workspace_config',
    triggers: [
      'dark mode', 'dark theme', 'switch to dark', 'enable dark mode',
      'go dark', 'make it dark', 'set dark theme', 'dark ui',
      'turn on dark mode', 'apply dark theme', 'use dark mode',
      'dark interface', 'night mode', 'set theme dark', 'change to dark',
    ],
    description: 'Apply dark UI theme',
    response: 'Switching to dark theme.',
  },
  {
    id: 'set_theme_light',
    category: 'workspace_config',
    triggers: [
      'light mode', 'light theme', 'switch to light', 'enable light mode',
      'go light', 'make it light', 'set light theme', 'light ui',
      'turn on light mode', 'apply light theme', 'use light mode',
      'light interface', 'day mode', 'set theme light', 'change to light',
      'bright mode', 'bright theme',
    ],
    description: 'Apply light UI theme',
    response: 'Switching to light theme.',
  },
  {
    id: 'set_theme_glass',
    category: 'workspace_config',
    triggers: [
      'glass mode', 'glass theme', 'switch to glass', 'enable glass mode',
      'transparent mode', 'transparent theme', 'glassmorphism',
      'apply glass theme', 'set theme glass', 'see through',
      'translucent mode', 'clear mode', 'glass ui', 'frosted glass',
    ],
    description: 'Apply glass/transparent UI theme',
    response: 'Switching to glass theme.',
  },
  {
    id: 'set_theme_solid',
    category: 'workspace_config',
    triggers: [
      'solid mode', 'solid theme', 'switch to solid', 'enable solid mode',
      'opaque mode', 'opaque theme', 'apply solid theme', 'set theme solid',
      'solid ui', 'no transparency',
    ],
    description: 'Apply solid/opaque UI theme',
    response: 'Switching to solid theme.',
  },

  // ─── 3D Content Creation ───────────────────────────────────────────────
  {
    id: 'create_text_panel',
    category: '3d_creation',
    triggers: [
      'create text', 'add text', 'place text', 'create text panel',
      'add text panel', 'place text panel', 'make text', 'add a text',
      'put text', 'insert text', 'create a label', 'add a label',
      'create a note', 'add a note', 'write text', 'put a note',
      'create caption', 'add caption', 'create info panel', 'add info',
      'create card', 'add card', 'make a text panel', 'text in front',
      'put a text panel', 'spawn text', 'place a text', 'drop text',
      'put some text', 'show text', 'create a sign', 'add a sign',
    ],
    description: 'Create a text panel in the scene',
    response: 'Placing a text panel {{placement}}.',
    entities: ['placement'],
    followUp: 'Click the panel to edit its text.',
  },
  {
    id: 'create_image_panel',
    category: '3d_creation',
    triggers: [
      'create image', 'add image', 'place image', 'create image panel',
      'add image panel', 'place image panel', 'add a photo', 'add photo',
      'create photo', 'place photo', 'put an image', 'insert image',
      'add a picture', 'place a picture', 'create picture', 'put photo',
      'make an image panel', 'image in front', 'spawn image', 'drop image',
      'display image', 'show image panel', 'add photograph',
    ],
    description: 'Create an image panel in the scene',
    response: 'Placing an image panel {{placement}}.',
    entities: ['placement'],
  },
  {
    id: 'create_video_panel',
    category: '3d_creation',
    triggers: [
      'create video', 'add video', 'place video', 'create video panel',
      'add video panel', 'place video panel', 'add a video', 'put video',
      'insert video', 'play video', 'add movie', 'create movie',
      'add a clip', 'place a clip', 'make video panel', 'video in front',
      'spawn video', 'drop video', 'display video', 'show video panel',
      'add film', 'put a video',
    ],
    description: 'Create a video panel in the scene',
    response: 'Placing a video panel {{placement}}.',
    entities: ['placement'],
  },
  {
    id: 'create_navigation_panel',
    category: '3d_creation',
    triggers: [
      'create navigation', 'add navigation', 'place navigation',
      'create navigation panel', 'add navigation panel', 'add nav panel',
      'create nav panel', 'place nav panel', 'add link panel',
      'create link panel', 'add a link', 'create menu', 'add menu',
      'make navigation panel', 'put navigation', 'insert navigation',
      'spawn navigation', 'navigation in front', 'add nav',
      'create a navigation', 'add a navigation panel', 'make a nav',
    ],
    description: 'Create a navigation panel with links to other scenes',
    response: 'Placing a navigation panel {{placement}}.',
    entities: ['placement'],
    followUp: 'Configure the panel to link to other scenes.',
  },
  {
    id: 'create_dome',
    category: '3d_creation',
    triggers: [
      'create dome', 'add dome', 'create environment', 'add environment',
      'create skybox', 'add skybox', 'change skybox', 'change environment',
      'set environment', 'set backdrop', 'create backdrop', 'add backdrop',
      'change backdrop', 'set skybox', 'add panorama', 'create panorama',
      '360 environment', 'add 360', 'load environment', 'apply environment',
    ],
    description: 'Create or change the environment dome/skybox',
    response: 'Setting up the environment dome.',
  },
  {
    id: 'create_3d_model',
    category: '3d_creation',
    triggers: [
      'add 3d model', 'create 3d model', 'place 3d model', 'add model',
      'create model', 'place model', 'load model', 'import model',
      'add a 3d object', 'insert 3d model', 'spawn model', 'drop model',
      'add mesh', 'create mesh', 'load 3d', 'import 3d',
      'add a shape', 'create a shape', 'place a shape',
      'add cube', 'add sphere', 'add cylinder',
    ],
    description: 'Add a 3D model to the scene',
    response: 'Opening the 3D model picker.',
    followUp: 'Select a model from the asset browser.',
  },
  {
    id: 'create_splat',
    category: '3d_creation',
    triggers: [
      'add splat', 'create splat', 'place splat', 'add gaussian splat',
      'create gaussian splat', 'load splat', 'import splat',
      'add point cloud', 'create point cloud', 'add gaussian',
      'place gaussian', 'spawn splat', 'insert splat',
    ],
    description: 'Add a Gaussian splat to the scene',
    response: 'Opening the splat picker.',
    followUp: 'Select a splat file from the asset browser.',
  },

  // ─── Object Manipulation ───────────────────────────────────────────────
  {
    id: 'delete_selected',
    category: 'object_manipulation',
    triggers: [
      'delete', 'delete this', 'delete object', 'delete selected',
      'remove', 'remove this', 'remove object', 'remove selected',
      'delete it', 'remove it', 'trash it', 'get rid of it',
      'erase', 'erase it', 'destroy', 'destroy it',
      'delete the panel', 'remove the panel', 'delete tool',
      'remove tool', 'delete the selected', 'clear it',
      'throw away', 'discard it', 'eliminate it',
    ],
    description: 'Delete the currently selected object',
    response: 'Deleting the selected object.',
  },
  {
    id: 'move_object',
    category: 'object_manipulation',
    triggers: [
      'move this', 'move it', 'move object', 'move selected',
      'reposition', 'reposition this', 'relocate', 'relocate this',
      'drag this', 'shift this', 'slide this',
      'move it left', 'move it right', 'move it up', 'move it down',
      'move it forward', 'move it back', 'push it', 'pull it',
      'move panel', 'move the panel', 'move tool', 'move the tool',
    ],
    description: 'Move or reposition the selected object',
    response: 'Moving the selected object {{placement}}.',
    entities: ['placement'],
  },
  {
    id: 'scale_object',
    category: 'object_manipulation',
    triggers: [
      'scale', 'scale this', 'scale it', 'resize', 'resize this',
      'make bigger', 'make larger', 'make smaller', 'make it bigger',
      'make it smaller', 'enlarge', 'shrink', 'grow', 'reduce size',
      'increase size', 'decrease size', 'scale up', 'scale down',
      'zoom in on it', 'bigger', 'smaller', 'larger', 'tinier',
    ],
    description: 'Scale or resize the selected object',
    response: 'Scaling the selected object.',
  },
  {
    id: 'rotate_object',
    category: 'object_manipulation',
    triggers: [
      'rotate', 'rotate this', 'rotate it', 'spin', 'spin this',
      'turn', 'turn this', 'turn it', 'flip', 'flip this',
      'rotate left', 'rotate right', 'rotate 90', 'rotate 180',
      'turn around', 'spin it', 'twist', 'orient', 'face me',
    ],
    description: 'Rotate the selected object',
    response: 'Rotating the selected object.',
  },
  {
    id: 'duplicate_object',
    category: 'object_manipulation',
    triggers: [
      'duplicate', 'duplicate this', 'duplicate it', 'copy', 'copy this',
      'copy it', 'clone', 'clone this', 'clone it', 'make a copy',
      'create a copy', 'duplicate object', 'duplicate panel',
      'duplicate the selected', 'replicate', 'multiply',
    ],
    description: 'Duplicate the selected object',
    response: 'Duplicating the selected object.',
  },
  {
    id: 'lock_object',
    category: 'object_manipulation',
    triggers: [
      'lock', 'lock this', 'lock it', 'lock object', 'lock position',
      'lock transform', 'freeze', 'freeze this', 'freeze position',
      'pin', 'pin this', 'pin it', 'lock panel', 'lock tool',
      'prevent moving', 'fix position', 'anchor this',
    ],
    description: 'Lock the selected object so it cannot be moved',
    response: 'Locking the selected object in place.',
  },
  {
    id: 'unlock_object',
    category: 'object_manipulation',
    triggers: [
      'unlock', 'unlock this', 'unlock it', 'unlock object',
      'unlock position', 'unlock transform', 'unfreeze',
      'unfreeze this', 'unpin', 'unpin this',
      'unlock panel', 'unlock tool', 'allow moving',
      'release lock', 'free this', 'unanchor',
    ],
    description: 'Unlock the selected object so it can be moved again',
    response: 'Unlocking the selected object.',
  },
  {
    id: 'rename_object',
    category: 'object_manipulation',
    triggers: [
      'rename', 'rename this', 'rename it', 'rename object',
      'change name', 'set name', 'name this', 'name it',
      'call this', 'call it', 'label this', 'label it',
      'rename panel', 'rename tool',
    ],
    description: 'Rename the selected object',
    response: 'What would you like to name it?',
    entities: ['target'],
  },
  {
    id: 'show_properties',
    category: 'object_manipulation',
    triggers: [
      'show properties', 'open properties', 'properties',
      'object properties', 'panel properties', 'tool properties',
      'show details', 'show info', 'inspect', 'inspect this',
      'what is this', 'details', 'properties panel',
      'show settings', 'object settings', 'view properties',
    ],
    description: 'Show properties panel for the selected object',
    response: 'Showing properties for the selected object.',
  },

  // ─── Property Editing ──────────────────────────────────────────────────
  {
    id: 'set_property',
    category: 'object_manipulation',
    triggers: [
      'set text to', 'change text to', 'update text to', 'make text say',
      'edit text to', 'write', 'type', 'set the text',
      'set font size', 'change font size', 'make font size',
      'set color to', 'change color to', 'make color', 'set text color',
      'change the color', 'make it red', 'make it blue', 'make it green',
      'make it white', 'make it black', 'make it yellow', 'make it orange',
      'make it purple', 'make it pink', 'make it gray', 'make it grey',
      'set width', 'change width', 'set height', 'change height',
      'set width to', 'set height to', 'change width to', 'change height to',
      'set scale', 'change scale', 'set scale to', 'change scale to',
      'set volume', 'change volume', 'set volume to', 'change volume to',
      'enable autoplay', 'disable autoplay', 'turn on autoplay', 'turn off autoplay',
      'enable loop', 'disable loop', 'turn on loop', 'turn off loop',
      'enable looping', 'disable looping', 'turn on looping', 'turn off looping',
      'enable repeat', 'disable repeat', 'turn on repeat', 'turn off repeat',
      'set dome size', 'change dome size', 'set dome rotation', 'change dome rotation',
      'rotate dome', 'resize dome',
      'set image', 'change image', 'update image', 'replace image',
      'set video', 'change video', 'update video', 'replace video',
      'set source', 'change source', 'update source', 'replace source',
    ],
    description: 'Set or modify a property on the selected object',
    response: 'Updating {{propertyKey}} to {{propertyValue}}.',
    entities: ['propertyKey', 'propertyValue'],
  },
  {
    id: 'get_property',
    category: 'object_manipulation',
    triggers: [
      'what is the text', 'show the text', 'read the text',
      'what is the font size', 'what is the color',
      'what is the width', 'what is the height', 'what is the scale',
      'what is the volume', 'what is the position',
      'what is the url', 'what is the source',
      'get text', 'get font size', 'get color', 'get width', 'get height',
      'get scale', 'get volume', 'get position', 'get url', 'get source',
      'read text', 'read color', 'read width', 'read height',
      'tell me the text', 'tell me the color', 'tell me the size',
    ],
    description: 'Read the value of a property on the selected object',
    response: 'The {{propertyKey}} is {{propertyValue}}.',
    entities: ['propertyKey'],
  },

  // ─── Transform (Position/Rotation/Scale with values) ───────────────────
  {
    id: 'set_position',
    category: 'object_manipulation',
    triggers: [
      'set position', 'set position to', 'move to position',
      'place at', 'position at', 'put at position',
      'set x', 'set y', 'set z', 'set x to', 'set y to', 'set z to',
      'move to x', 'move to y', 'move to z',
      'move up by', 'move down by', 'move left by', 'move right by',
      'move forward by', 'move back by',
      'nudge up', 'nudge down', 'nudge left', 'nudge right',
      'nudge forward', 'nudge back',
      'shift up', 'shift down', 'shift left', 'shift right',
    ],
    description: 'Set the exact position or move the object by a relative amount',
    response: 'Moving the object.',
    entities: ['amount', 'direction', 'axis'],
  },
  {
    id: 'set_rotation',
    category: 'object_manipulation',
    triggers: [
      'set rotation', 'set rotation to', 'rotate to',
      'set angle', 'set angle to', 'tilt', 'tilt to',
      'rotate by', 'rotate x', 'rotate y', 'rotate z',
      'rotate x to', 'rotate y to', 'rotate z to',
      'rotate 45', 'rotate 90', 'rotate 180', 'rotate 270',
      'face left', 'face right', 'face forward', 'face backward',
    ],
    description: 'Set the rotation of the selected object',
    response: 'Rotating the object.',
    entities: ['amount', 'axis'],
  },
  {
    id: 'set_scale',
    category: 'object_manipulation',
    triggers: [
      'set size to', 'make it size', 'resize to',
      'scale to', 'set scale to', 'change size to',
      'scale to 2', 'scale to 0.5', 'double the size', 'half the size',
      'make it twice as big', 'make it half the size',
    ],
    description: 'Set the exact scale of the selected object',
    response: 'Scaling the object.',
    entities: ['amount'],
  },

  // ─── Workspace / Header Actions ────────────────────────────────────────
  {
    id: 'share_workspace',
    category: 'workspace_config',
    triggers: [
      'share', 'share workspace', 'share project', 'share this',
      'send workspace', 'send link', 'share link', 'get share link',
      'copy link', 'share with someone', 'collaborate',
      'invite', 'share url',
    ],
    description: 'Share the current workspace',
    response: 'Preparing to share your workspace.',
  },
  {
    id: 'load_workspace_from_file',
    category: 'workspace_config',
    triggers: [
      'load from file', 'open from file', 'import workspace',
      'load json', 'open json', 'import json', 'load from computer',
      'open from computer', 'import from file', 'load local file',
      'open local workspace', 'import project',
    ],
    description: 'Load a workspace from a local JSON file',
    response: 'Opening file picker to load a workspace.',
  },
  {
    id: 'go_home',
    category: 'ui_control',
    triggers: [
      'go home', 'home', 'return home', 'back to home',
      'main menu', 'home screen', 'home page', 'exit workspace',
      'leave workspace', 'back to start', 'workspace home',
    ],
    description: 'Return to the workspace home/selector screen',
    response: 'Going back to the home screen.',
  },
  {
    id: 'set_glass_zoom',
    category: 'workspace_config',
    triggers: [
      'glass zoom', 'set glass zoom', 'change glass zoom',
      'adjust glass zoom', 'set background zoom', 'zoom glass',
      'glass magnification', 'glass zoom level',
    ],
    description: 'Adjust the glass theme background zoom level',
    response: 'Adjusting glass zoom level.',
    entities: ['amount'],
  },
  {
    id: 'set_blur_softness',
    category: 'workspace_config',
    triggers: [
      'blur softness', 'set blur', 'change blur', 'adjust blur',
      'set blur softness', 'change blur softness', 'glass blur',
      'set background blur', 'blur level', 'blur strength',
      'more blur', 'less blur', 'increase blur', 'decrease blur',
    ],
    description: 'Adjust the glass theme blur softness',
    response: 'Adjusting blur softness.',
    entities: ['amount'],
  },

  // ─── Scene Editing ─────────────────────────────────────────────────────
  {
    id: 'add_scene',
    category: 'scene_editing',
    triggers: [
      'add scene', 'add a scene', 'new scene', 'create scene',
      'create a scene', 'add new scene', 'insert scene',
      'add another scene', 'make a new scene', 'add room',
      'create room', 'new room', 'add a new scene',
    ],
    description: 'Add a new scene to the workspace',
    response: 'Adding a new scene to the workspace.',
    followUp: 'Select an environment for the new scene.',
  },
  {
    id: 'delete_scene',
    category: 'scene_editing',
    triggers: [
      'delete scene', 'remove scene', 'delete this scene',
      'remove this scene', 'delete current scene', 'remove current scene',
      'erase scene', 'trash scene', 'discard scene',
      'get rid of this scene', 'delete room', 'remove room',
    ],
    description: 'Delete the current or specified scene',
    response: 'Deleting the scene.',
  },
  {
    id: 'duplicate_scene',
    category: 'scene_editing',
    triggers: [
      'duplicate scene', 'copy scene', 'clone scene',
      'duplicate this scene', 'copy this scene', 'clone this scene',
      'duplicate current scene', 'make a copy of scene',
      'replicate scene', 'duplicate room', 'copy room',
    ],
    description: 'Duplicate the current scene',
    response: 'Duplicating the current scene.',
  },
  {
    id: 'rename_scene',
    category: 'scene_editing',
    triggers: [
      'rename scene', 'rename this scene', 'rename current scene',
      'change scene name', 'set scene name', 'name this scene',
      'call this scene', 'scene name', 'rename room',
    ],
    description: 'Rename the current scene',
    response: 'What would you like to name this scene?',
    entities: ['target'],
  },
  {
    id: 'clear_scene',
    category: 'scene_editing',
    triggers: [
      'clear scene', 'clear everything', 'clear all',
      'remove all objects', 'delete all', 'delete everything',
      'empty scene', 'reset scene', 'clean up', 'clean scene',
      'remove all', 'clear all objects', 'wipe scene',
    ],
    description: 'Remove all objects from the current scene',
    response: 'Clearing all objects from the scene.',
  },
  {
    id: 'open_scene_properties',
    category: 'scene_editing',
    triggers: [
      'scene properties', 'open scene properties', 'show scene properties',
      'scene settings', 'open scene settings', 'show scene settings',
      'dome settings', 'dome properties', 'environment settings',
      'environment properties', 'show dome settings',
    ],
    description: 'Open the scene/dome properties panel',
    response: 'Opening scene properties.',
  },

  // ─── Media Control ─────────────────────────────────────────────────────
  {
    id: 'play_video',
    category: 'media_control',
    triggers: [
      'play', 'play video', 'play the video', 'resume',
      'resume video', 'start video', 'start playing',
      'unpause', 'unpause video', 'continue playing',
      'play it', 'resume playback', 'press play',
    ],
    description: 'Play or resume the selected video',
    response: 'Playing the video.',
  },
  {
    id: 'pause_video',
    category: 'media_control',
    triggers: [
      'pause', 'pause video', 'pause the video', 'stop video',
      'stop playing', 'freeze video', 'hold video',
      'pause it', 'stop it', 'pause playback',
    ],
    description: 'Pause the selected video',
    response: 'Pausing the video.',
  },
  {
    id: 'mute_video',
    category: 'media_control',
    triggers: [
      'mute', 'mute video', 'mute the video', 'silence',
      'turn off sound', 'no sound', 'mute audio', 'mute it',
      'sound off', 'quiet', 'hush',
    ],
    description: 'Mute the selected video',
    response: 'Video muted.',
  },
  {
    id: 'unmute_video',
    category: 'media_control',
    triggers: [
      'unmute', 'unmute video', 'unmute the video', 'turn on sound',
      'enable sound', 'unmute audio', 'unmute it',
      'sound on', 'restore audio', 'volume on',
    ],
    description: 'Unmute the selected video',
    response: 'Video unmuted.',
  },
  {
    id: 'volume_up',
    category: 'media_control',
    triggers: [
      'volume up', 'louder', 'increase volume', 'turn up',
      'raise volume', 'more volume', 'turn it up',
      'crank it up', 'make it louder', 'boost volume',
    ],
    description: 'Increase video volume',
    response: 'Increasing volume.',
  },
  {
    id: 'volume_down',
    category: 'media_control',
    triggers: [
      'volume down', 'quieter', 'decrease volume', 'turn down',
      'lower volume', 'less volume', 'turn it down',
      'reduce volume', 'make it quieter', 'softer',
    ],
    description: 'Decrease video volume',
    response: 'Decreasing volume.',
  },

  // ─── UI Control ────────────────────────────────────────────────────────
  {
    id: 'enter_vr',
    category: 'ui_control',
    triggers: [
      'enter vr', 'start vr', 'launch vr', 'go to vr',
      'vr mode', 'enter virtual reality', 'immersive mode',
      'put on headset', 'start immersive', 'enable vr',
      'begin vr', 'open vr', 'switch to vr',
    ],
    description: 'Enter VR/immersive mode',
    response: 'Entering VR mode.',
  },
  {
    id: 'exit_vr',
    category: 'ui_control',
    triggers: [
      'exit vr', 'leave vr', 'stop vr', 'quit vr',
      'exit virtual reality', 'desktop mode', 'back to desktop',
      'leave immersive', 'exit immersive', 'disable vr',
      'end vr', 'close vr',
    ],
    description: 'Exit VR mode and return to desktop',
    response: 'Exiting VR mode.',
  },
  {
    id: 'toggle_viewer_mode',
    category: 'ui_control',
    triggers: [
      '360 viewer', '360 mode', 'viewer mode', 'toggle viewer',
      'enter viewer', 'presentation mode', 'viewing mode',
      'start presentation', 'view only', 'view mode',
      'fullscreen viewer', 'immersive viewer', 'launch viewer',
    ],
    description: 'Toggle 360 viewer / presentation mode',
    response: 'Toggling viewer mode.',
  },
  {
    id: 'show_storyboard',
    category: 'ui_control',
    triggers: [
      'storyboard', 'show storyboard', 'open storyboard',
      'storyboard view', 'storyboard mode', 'switch to storyboard',
      'view storyboard', 'storyboard tab', 'show story',
    ],
    description: 'Switch to storyboard view',
    response: 'Opening storyboard view.',
  },
  {
    id: 'show_scenes_panel',
    category: 'ui_control',
    triggers: [
      'show scenes panel', 'open scenes panel', 'scenes panel',
      'scenes tab', 'show scenes list', 'open scenes list',
      'toggle scenes', 'scene list', 'show scene list',
      'view all scenes', 'display scenes',
    ],
    description: 'Show the scenes panel/list',
    response: 'Opening scenes panel.',
  },
  {
    id: 'toggle_ar',
    category: 'ui_control',
    triggers: [
      'ar mode', 'toggle ar', 'augmented reality', 'enter ar',
      'start ar', 'enable ar', 'passthrough', 'passthrough mode',
      'toggle passthrough', 'ar passthrough', 'mixed reality',
      'see through', 'camera passthrough',
    ],
    description: 'Toggle AR passthrough mode',
    response: 'Toggling AR passthrough mode.',
  },
  {
    id: 'save_to_file',
    category: 'ui_control',
    triggers: [
      'save to file', 'download workspace', 'download project',
      'save to computer', 'save locally', 'export to file',
      'download json', 'save as file', 'download scene',
      'export project', 'save to disk', 'save offline',
    ],
    description: 'Download the workspace as a JSON file to your computer',
    response: 'Downloading workspace to your computer.',
  },
  {
    id: 'upload_asset',
    category: 'ui_control',
    triggers: [
      'upload', 'upload file', 'upload asset', 'upload image',
      'upload video', 'upload model', 'import file',
      'add file', 'add from computer', 'local file',
      'choose file', 'pick file', 'select file',
      'upload from computer', 'import asset',
    ],
    description: 'Upload a file from your computer',
    response: 'Opening file picker to upload.',
  },
  {
    id: 'clear_chat',
    category: 'ui_control',
    triggers: [
      'clear chat', 'clear messages', 'clear history',
      'clear conversation', 'reset chat', 'new conversation',
      'start over chat', 'fresh chat', 'erase chat',
      'delete messages', 'wipe chat', 'clean chat',
    ],
    description: 'Clear the AI assistant chat history',
    response: 'Chat history cleared.',
  },

  // ─── GUI Tool Placement ────────────────────────────────────────────────
  {
    id: 'place_tool',
    category: 'gui_tool_placement',
    triggers: [
      'place tool', 'add tool', 'position tool', 'move tool',
      'drag tool', 'drop tool', 'arrange tool', 'reposition tool',
      'relocate tool', 'put tool', 'set tool position',
      'place widget', 'add widget', 'position widget',
      'put it here', 'place it here', 'move it there',
      'place on left', 'place on right', 'place above', 'place below',
    ],
    description: 'Place or reposition a GUI tool in the scene',
    response: 'Placing {{toolType}} tool {{placement}}.',
    entities: ['toolType', 'placement'],
  },

  // ─── Documentation / Help ──────────────────────────────────────────────
  {
    id: 'search_docs',
    category: 'documentation_search',
    triggers: [
      'documentation', 'docs', 'show docs', 'open docs', 'read docs',
      'manual', 'guide', 'tutorial', 'reference', 'wiki',
      'show me the docs', 'open documentation', 'read documentation',
      'search documentation', 'find documentation', 'look up docs',
      'instructions', 'readme', 'user guide', 'show instructions',
    ],
    description: 'Search and display documentation',
    response: 'Looking up relevant documentation.',
  },
  {
    id: 'how_to',
    category: 'documentation_search',
    triggers: [
      'how to', 'how do i', 'how can i', 'how do you',
      'show me how', 'explain how', 'teach me', 'walk me through',
      'what is the way to', 'steps to', 'guide me', 'help me with',
      'tell me how', 'can you teach me', 'i want to learn',
    ],
    description: 'Get step-by-step guidance on a topic',
    response: 'Let me explain how to do that.',
  },

  // ─── General / Conversational ──────────────────────────────────────────
  {
    id: 'list_capabilities',
    category: 'general_assistance',
    triggers: [
      'what can you do', 'what do you do', 'your capabilities',
      'what are your features', 'list commands', 'show commands',
      'available commands', 'help me', 'help', 'what commands',
      'what actions', 'show capabilities', 'list capabilities',
      'what are you capable of', 'what can i say', 'voice commands',
      'what voice commands', 'how can you help', 'options',
      'what are my options', 'show options', 'menu', 'commands',
      'what else can you do', 'give me a list', 'feature list',
    ],
    description: 'List all available voice commands and capabilities',
    response: '',  // special-cased in generateResponse
  },
  {
    id: 'greeting',
    category: 'general_assistance',
    triggers: [
      'hello', 'hi', 'hey', 'good morning', 'good afternoon',
      'good evening', 'howdy', 'greetings', 'what\'s up', 'hey there',
      'hi there', 'hello there', 'yo', 'sup',
    ],
    description: 'Greet the assistant',
    response: 'Hello! I\'m your AI assistant. I can navigate scenes, create panels, manage workspaces, and more. What would you like to do?',
  },
  {
    id: 'thanks',
    category: 'general_assistance',
    triggers: [
      'thanks', 'thank you', 'thanks a lot', 'much appreciated',
      'thank you so much', 'cheers', 'great job', 'good job',
      'well done', 'nice work', 'perfect', 'awesome', 'excellent',
    ],
    description: 'Acknowledge thanks',
    response: 'You\'re welcome! Let me know if you need anything else.',
  },
  {
    id: 'cancel',
    category: 'general_assistance',
    triggers: [
      'cancel', 'stop', 'abort', 'nevermind', 'never mind',
      'forget it', 'disregard', 'undo', 'go back', 'scratch that',
      'don\'t do that', 'cancel that', 'stop that',
    ],
    description: 'Cancel the current action',
    response: 'Cancelled. What would you like to do instead?',
  },
  {
    id: 'status',
    category: 'general_assistance',
    triggers: [
      'what scene', 'current scene', 'where am i', 'what workspace',
      'current workspace', 'what is loaded', 'what is open', 'status',
      'current status', 'show status', 'what\'s happening', 'app status',
      'tell me the status', 'what\'s going on',
    ],
    description: 'Show current application status (scene, workspace, etc.)',
    response: '',  // special-cased
  },
  {
    id: 'goodbye',
    category: 'general_assistance',
    triggers: [
      'goodbye', 'bye', 'see you', 'see ya', 'later', 'good night',
      'farewell', 'take care', 'i\'m done', 'that\'s all', 'nothing else',
      'no more', 'i\'m finished',
    ],
    description: 'End the conversation',
    response: 'Goodbye! I\'ll be here when you need me.',
  },
  {
    id: 'confirm_yes',
    category: 'general_assistance',
    triggers: [
      'yes', 'yeah', 'yep', 'yup', 'sure', 'okay', 'ok', 'affirmative',
      'correct', 'right', 'do it', 'go ahead', 'proceed', 'confirm',
      'absolutely', 'of course', 'definitely', 'please do',
    ],
    description: 'Confirm an action',
    response: 'Got it, proceeding.',
  },
  {
    id: 'confirm_no',
    category: 'general_assistance',
    triggers: [
      'no', 'nope', 'nah', 'negative', 'not now', 'don\'t',
      'no thanks', 'not yet', 'hold on', 'wait', 'not that',
    ],
    description: 'Deny/reject an action',
    response: 'Understood. What would you like to do instead?',
  },

  // ─── Camera / View Control ─────────────────────────────────────────────
  {
    id: 'reset_camera',
    category: 'ui_control',
    triggers: [
      'reset camera', 'reset view', 'default view', 'default camera',
      'center view', 'home view', 'original view', 'reset perspective',
      'go to default view', 'restore camera', 'reset the camera',
      'recenter', 'recenter camera', 'recenter view',
    ],
    description: 'Reset the camera to its default position and orientation',
    response: 'Resetting camera to default view.',
  },
  {
    id: 'zoom_in',
    category: 'ui_control',
    triggers: [
      'zoom in', 'get closer', 'move closer', 'come closer',
      'closer view', 'magnify', 'zoom in more', 'zoom closer',
      'bring closer', 'close up', 'zoom in on this',
    ],
    description: 'Zoom the camera in (closer)',
    response: 'Zooming in.',
  },
  {
    id: 'zoom_out',
    category: 'ui_control',
    triggers: [
      'zoom out', 'get further', 'move further', 'move away',
      'further view', 'zoom out more', 'zoom further', 'wider view',
      'back up view', 'zoom out a bit', 'pull back',
    ],
    description: 'Zoom the camera out (further)',
    response: 'Zooming out.',
  },
  {
    id: 'look_at_selected',
    category: 'ui_control',
    triggers: [
      'look at this', 'look at selected', 'focus camera', 'focus on this',
      'center on this', 'point camera at', 'face this', 'frame this',
      'frame selected', 'zoom to fit', 'fit in view', 'focus view',
      'look at it', 'center camera', 'snap to object', 'go to object',
    ],
    description: 'Point the camera to look at the selected object',
    response: 'Focusing camera on the selected object.',
  },
  {
    id: 'top_view',
    category: 'ui_control',
    triggers: [
      'top view', 'top down', 'bird eye', 'bird\'s eye', 'birds eye',
      'overhead view', 'aerial view', 'look from top', 'view from above',
      'top down view', 'plan view',
    ],
    description: 'Switch to a top-down bird\'s eye view',
    response: 'Switching to top-down view.',
  },
  {
    id: 'front_view',
    category: 'ui_control',
    triggers: [
      'front view', 'view from front', 'look from front',
      'face forward view', 'straight on view', 'head on view',
      'forward view', 'front facing view',
    ],
    description: 'Switch to a front-facing camera view',
    response: 'Switching to front view.',
  },

  // ─── Object Visibility ─────────────────────────────────────────────────
  {
    id: 'hide_object',
    category: 'object_manipulation',
    triggers: [
      'hide', 'hide this', 'hide it', 'hide object', 'hide selected',
      'make invisible', 'make it invisible', 'turn invisible',
      'hide the panel', 'hide the tool', 'hide the object',
      'conceal', 'conceal this', 'disappear', 'make it disappear',
    ],
    description: 'Hide the selected object (make invisible)',
    response: 'Hiding the selected object.',
  },
  {
    id: 'show_object',
    category: 'object_manipulation',
    triggers: [
      'show object', 'unhide', 'unhide this', 'make visible',
      'make it visible', 'turn visible', 'show the object',
      'reveal', 'reveal this', 'show hidden', 'show it again',
      'make it appear', 'appear', 'bring back', 'bring it back',
    ],
    description: 'Show a hidden object (make visible again)',
    response: 'Showing the object.',
  },
  {
    id: 'toggle_visibility',
    category: 'object_manipulation',
    triggers: [
      'toggle visibility', 'toggle visible', 'flip visibility',
      'switch visibility', 'visibility toggle',
    ],
    description: 'Toggle the visibility of the selected object',
    response: 'Toggling object visibility.',
  },
  {
    id: 'set_opacity',
    category: 'object_manipulation',
    triggers: [
      'set opacity', 'change opacity', 'make transparent',
      'make it transparent', 'set transparency', 'change transparency',
      'make see through', 'make it see through', 'adjust opacity',
      'make it opaque', 'set alpha', 'change alpha',
      'semi transparent', 'half transparent', 'partially transparent',
    ],
    description: 'Set the opacity/transparency of the selected object',
    response: 'Adjusting object opacity.',
    entities: ['amount'],
  },

  // ─── Object Queries ────────────────────────────────────────────────────
  {
    id: 'list_objects',
    category: 'object_manipulation',
    triggers: [
      'list objects', 'show objects', 'what objects', 'all objects',
      'list all objects', 'show all objects', 'what\'s in the scene',
      'what is in the scene', 'scene contents', 'show scene contents',
      'how many objects', 'count objects', 'object count',
      'what do i have', 'what have i created', 'inventory',
      'what panels', 'list panels', 'show panels',
    ],
    description: 'List all objects in the current scene',
    response: 'Here are the objects in this scene.',
  },
  {
    id: 'object_info',
    category: 'object_manipulation',
    triggers: [
      'what is this', 'what type', 'what kind', 'identify this',
      'info about this', 'describe this', 'tell me about this',
      'what am i looking at', 'what object is this',
      'what is selected', 'selected object info',
      'what did i select', 'what\'s selected',
    ],
    description: 'Get information about the selected object',
    response: 'Getting information about the selected object.',
  },
  {
    id: 'select_by_name',
    category: 'object_manipulation',
    triggers: [
      'select object named', 'find object named', 'select the one called',
      'select by name', 'find by name', 'grab the one named',
      'pick the one called', 'choose the one named',
      'select object called', 'find the object called',
    ],
    description: 'Select an object by its name',
    response: 'Searching for object "{{target}}".',
    entities: ['target'],
  },

  // ─── Reset Transforms ──────────────────────────────────────────────────
  {
    id: 'reset_position',
    category: 'object_manipulation',
    triggers: [
      'reset position', 'position to origin', 'move to origin',
      'center object', 'center this', 'center it', 'put at origin',
      'zero position', 'reset location', 'return to center',
      'move to center', 'back to center',
    ],
    description: 'Reset the object position to the origin (0, 0, 0)',
    response: 'Resetting object position to origin.',
  },
  {
    id: 'reset_rotation',
    category: 'object_manipulation',
    triggers: [
      'reset rotation', 'straighten', 'straighten this', 'level this',
      'zero rotation', 'upright', 'make upright', 'make it straight',
      'remove rotation', 'clear rotation',
    ],
    description: 'Reset the object rotation to (0, 0, 0)',
    response: 'Resetting object rotation.',
  },
  {
    id: 'reset_scale',
    category: 'object_manipulation',
    triggers: [
      'reset scale', 'reset size', 'default size', 'original size',
      'normal size', 'scale one', 'scale to one', 'unit scale',
      'undo scale', 'undo resize',
    ],
    description: 'Reset the object scale to 1',
    response: 'Resetting object to default scale.',
  },
  {
    id: 'reset_transform',
    category: 'object_manipulation',
    triggers: [
      'reset transform', 'reset all transforms', 'reset everything on this',
      'reset all', 'default transform', 'zero transform',
      'reset position rotation scale', 'factory reset this',
    ],
    description: 'Reset position, rotation, and scale to defaults',
    response: 'Resetting all transforms to defaults.',
  },

  // ─── Alignment & Layout ────────────────────────────────────────────────
  {
    id: 'face_camera',
    category: 'object_manipulation',
    triggers: [
      'face camera', 'face me', 'look at me', 'look at camera',
      'turn to face me', 'point at me', 'orient to camera',
      'turn towards me', 'turn toward me', 'align to camera',
      'billboard', 'billboard mode',
    ],
    description: 'Rotate the selected object to face the camera',
    response: 'Rotating object to face the camera.',
  },
  {
    id: 'bring_forward',
    category: 'object_manipulation',
    triggers: [
      'bring forward', 'bring closer', 'come to me', 'pull closer',
      'bring it closer', 'bring to me', 'bring it to me',
      'move closer to me', 'approach', 'nearer',
    ],
    description: 'Move the selected object closer to the camera',
    response: 'Bringing the object closer.',
    entities: ['amount'],
  },
  {
    id: 'push_back',
    category: 'object_manipulation',
    triggers: [
      'push away', 'push back', 'send away', 'move away',
      'move it away', 'push further', 'push it away',
      'send it back', 'move it further', 'further away',
    ],
    description: 'Move the selected object further from the camera',
    response: 'Pushing the object further away.',
    entities: ['amount'],
  },

  // ─── Media Extended ────────────────────────────────────────────────────
  {
    id: 'seek_video_start',
    category: 'media_control',
    triggers: [
      'go to beginning', 'go to start', 'restart video',
      'back to start', 'rewind to start', 'from the beginning',
      'start from beginning', 'replay', 'replay video',
      'rewind all', 'seek to start', 'seek to beginning',
    ],
    description: 'Seek the video back to the beginning',
    response: 'Seeking to the beginning of the video.',
  },
  {
    id: 'seek_video_forward',
    category: 'media_control',
    triggers: [
      'skip forward', 'fast forward', 'skip ahead', 'jump forward',
      'advance video', 'skip 10 seconds', 'skip 10', 'forward 10',
      'next 10 seconds', 'skip a bit', 'jump ahead',
    ],
    description: 'Skip forward in the video',
    response: 'Skipping forward.',
    entities: ['amount'],
  },
  {
    id: 'seek_video_backward',
    category: 'media_control',
    triggers: [
      'rewind', 'skip backward', 'skip back', 'go back in video',
      'jump backward', 'jump back', 'back 10 seconds', 'back 10',
      'rewind 10', 'go back a bit', 'seek back',
    ],
    description: 'Skip backward in the video',
    response: 'Skipping backward.',
    entities: ['amount'],
  },
  {
    id: 'stop_video',
    category: 'media_control',
    triggers: [
      'stop', 'stop video completely', 'stop playback',
      'end video', 'end playback', 'halt video', 'terminate video',
      'kill video', 'cease playback',
    ],
    description: 'Stop the video and reset to the beginning',
    response: 'Stopping the video.',
  },
  {
    id: 'toggle_loop',
    category: 'media_control',
    triggers: [
      'toggle loop', 'loop on', 'loop off', 'repeat on', 'repeat off',
      'toggle repeat', 'set loop', 'set repeat',
      'loop this', 'repeat this', 'stop looping', 'stop repeating',
    ],
    description: 'Toggle video loop/repeat on or off',
    response: 'Toggling video loop.',
  },

  // ─── UI Control Extended ───────────────────────────────────────────────
  {
    id: 'toggle_fullscreen',
    category: 'ui_control',
    triggers: [
      'fullscreen', 'full screen', 'toggle fullscreen', 'enter fullscreen',
      'exit fullscreen', 'maximize', 'maximize window', 'go fullscreen',
      'make fullscreen', 'full screen mode', 'expand window',
      'leave fullscreen', 'exit full screen',
    ],
    description: 'Toggle fullscreen mode',
    response: 'Toggling fullscreen.',
  },
  {
    id: 'take_screenshot',
    category: 'ui_control',
    triggers: [
      'screenshot', 'take screenshot', 'capture', 'screen capture',
      'take a picture', 'take a photo', 'snap a photo', 'snap a picture',
      'capture screen', 'save screenshot', 'print screen',
      'take a snapshot', 'snapshot', 'capture image',
    ],
    description: 'Take a screenshot of the current scene',
    response: 'Taking a screenshot.',
  },
  {
    id: 'show_inspector',
    category: 'ui_control',
    triggers: [
      'show inspector', 'open inspector', 'debug inspector',
      'babylon inspector', 'scene inspector', 'show debug',
      'open debug', 'debug mode', 'debug layer', 'dev tools',
      'developer tools', 'show debug layer', 'toggle inspector',
    ],
    description: 'Show the Babylon.js scene inspector/debug tools',
    response: 'Opening the scene inspector.',
  },
  {
    id: 'hide_inspector',
    category: 'ui_control',
    triggers: [
      'hide inspector', 'close inspector', 'close debug',
      'hide debug', 'exit debug', 'close debug layer',
      'turn off debug', 'disable inspector',
    ],
    description: 'Hide the Babylon.js scene inspector',
    response: 'Closing the inspector.',
  },
  {
    id: 'toggle_fps',
    category: 'ui_control',
    triggers: [
      'show fps', 'show frame rate', 'fps counter', 'toggle fps',
      'fps display', 'performance stats', 'show performance',
      'hide fps', 'frame rate', 'how many fps', 'frames per second',
    ],
    description: 'Toggle the FPS counter display',
    response: 'Toggling FPS counter.',
  },
  {
    id: 'toggle_wireframe',
    category: 'ui_control',
    triggers: [
      'wireframe', 'wireframe mode', 'toggle wireframe', 'show wireframe',
      'hide wireframe', 'wire frame', 'mesh wireframe',
      'enable wireframe', 'disable wireframe',
    ],
    description: 'Toggle wireframe rendering mode',
    response: 'Toggling wireframe mode.',
  },

  // ─── Workspace Queries ─────────────────────────────────────────────────
  {
    id: 'workspace_info',
    category: 'workspace_config',
    triggers: [
      'workspace info', 'workspace details', 'workspace name',
      'what workspace is this', 'what project is this',
      'tell me about this workspace', 'describe workspace',
      'workspace summary', 'project info', 'project details',
    ],
    description: 'Show information about the current workspace',
    response: '',  // special-cased
  },
  {
    id: 'scene_info',
    category: 'scene_editing',
    triggers: [
      'scene info', 'scene details', 'what scene is this',
      'current scene info', 'tell me about this scene',
      'describe this scene', 'scene summary', 'scene name',
      'what is the current scene', 'where am i now',
    ],
    description: 'Show information about the current scene',
    response: '',  // special-cased
  },

  // ─── Voice / AI Settings ───────────────────────────────────────────────
  {
    id: 'switch_voice_mode',
    category: 'workspace_config',
    triggers: [
      'switch voice mode', 'change voice mode', 'voice mode',
      'push to talk', 'continuous listening', 'wake word mode',
      'text input mode', 'set voice mode', 'change input mode',
      'switch to push to talk', 'switch to continuous',
      'switch to wake word', 'switch to text input',
    ],
    description: 'Switch the voice input mode (push-to-talk, continuous, wake word, text)',
    response: 'Switching voice mode.',
    entities: ['target'],
  },
  {
    id: 'switch_ai_provider',
    category: 'workspace_config',
    triggers: [
      'switch provider', 'change provider', 'switch ai',
      'use ollama', 'use local', 'use rule based', 'use llm',
      'switch to ollama', 'switch to local', 'switch to rule based',
      'ai provider', 'change ai provider', 'set ai provider',
    ],
    description: 'Switch between rule-based and Ollama LLM AI providers',
    response: 'Switching AI provider.',
    entities: ['target'],
  },
  {
    id: 'toggle_auto_speak',
    category: 'workspace_config',
    triggers: [
      'toggle auto speak', 'toggle tts', 'toggle text to speech',
      'turn on voice', 'turn off voice', 'enable speech',
      'disable speech', 'mute assistant', 'unmute assistant',
      'stop talking', 'start talking', 'silent mode',
      'quiet mode', 'speak responses', 'read aloud',
    ],
    description: 'Toggle whether the AI assistant speaks responses aloud',
    response: 'Toggling voice responses.',
  },

  // ─── Conversational / Identity ─────────────────────────────────────────
  {
    id: 'who_are_you',
    category: 'general_assistance',
    triggers: [
      'who are you', 'what are you', 'your name', 'what is your name',
      'what\'s your name', 'identify yourself', 'introduce yourself',
      'tell me about yourself', 'what should i call you',
    ],
    description: 'Ask about the AI assistant\'s identity',
    response: 'I\'m your WebXR AI assistant! I help you navigate scenes, create 3D content, manage workspaces, and control the environment using voice or text commands. What would you like to do?',
  },
  {
    id: 'repeat_last',
    category: 'general_assistance',
    triggers: [
      'repeat', 'repeat that', 'say again', 'say that again',
      'what did you say', 'come again', 'repeat last',
      'pardon', 'i didn\'t hear', 'one more time',
      'say it again', 'repeat please', 'can you repeat',
    ],
    description: 'Repeat the last response',
    response: '',  // special-cased: repeats last assistant message
  },
  {
    id: 'what_happened',
    category: 'general_assistance',
    triggers: [
      'what happened', 'what just happened', 'what did you do',
      'what was that', 'what changed', 'last action',
      'what was the last action', 'undo what', 'explain what happened',
    ],
    description: 'Explain what the last action did',
    response: '',  // special-cased: describes last executed task
  },
  {
    id: 'show_shortcuts',
    category: 'general_assistance',
    triggers: [
      'keyboard shortcuts', 'shortcuts', 'key bindings', 'keybindings',
      'hot keys', 'hotkeys', 'show shortcuts', 'list shortcuts',
      'what are the shortcuts', 'show keyboard shortcuts',
    ],
    description: 'List available keyboard shortcuts',
    response: 'Here are the available shortcuts:\n• Escape — close panels\n• Space — push-to-talk\n• Delete — remove selected\n• G/R/S — move/rotate/scale gizmo\n• F — focus on selected\n• Ctrl+S — save workspace',
  },

  // ─── Select All / Batch Operations ─────────────────────────────────────
  {
    id: 'select_all',
    category: 'object_manipulation',
    triggers: [
      'select all', 'select everything', 'grab all', 'choose all',
      'highlight all', 'select all objects', 'select all panels',
      'pick all', 'all objects', 'everything',
    ],
    description: 'Select all objects in the scene',
    response: 'Selecting all objects in the scene.',
  },
  {
    id: 'delete_all',
    category: 'scene_editing',
    triggers: [
      'delete all objects', 'remove all objects', 'delete everything',
      'remove everything', 'clear all objects', 'empty the scene',
      'clean everything', 'wipe everything', 'nuke everything',
    ],
    description: 'Delete all objects from the current scene',
    response: 'Clearing all objects from the scene.',
  },

  // ─── Undo / Redo ───────────────────────────────────────────────────────
  {
    id: 'undo',
    category: 'general_assistance',
    triggers: [
      'undo', 'undo that', 'undo last', 'revert', 'revert that',
      'take it back', 'undo the last action', 'ctrl z',
      'undo last action', 'reverse that', 'undo change',
    ],
    description: 'Undo the last action',
    response: 'Undoing the last action.',
  },
  {
    id: 'redo',
    category: 'general_assistance',
    triggers: [
      'redo', 'redo that', 'redo last', 'redo the last action',
      'ctrl y', 'redo change', 'bring it back', 'redo last action',
    ],
    description: 'Redo the last undone action',
    response: 'Redoing the last action.',
  },

  // ─── Quick Create with Content ─────────────────────────────────────────
  {
    id: 'create_text_with_content',
    category: '3d_creation',
    triggers: [
      'create text saying', 'create text that says', 'add text saying',
      'write text saying', 'make a sign saying', 'put text saying',
      'create a note saying', 'add a note saying', 'create label saying',
      'add a sign that says', 'create panel with text',
    ],
    description: 'Create a text panel with specific text content',
    response: 'Creating text panel with your content.',
    entities: ['placement', 'target'],
  },

  // ─── Scene Reorder ─────────────────────────────────────────────────────
  {
    id: 'move_scene_up',
    category: 'scene_editing',
    triggers: [
      'move scene up', 'scene up', 'reorder scene up',
      'move scene earlier', 'scene before', 'move scene left',
      'promote scene', 'scene position up',
    ],
    description: 'Move the current scene earlier in the scene list',
    response: 'Moving scene up in the list.',
  },
  {
    id: 'move_scene_down',
    category: 'scene_editing',
    triggers: [
      'move scene down', 'scene down', 'reorder scene down',
      'move scene later', 'scene after', 'move scene right',
      'demote scene', 'scene position down',
    ],
    description: 'Move the current scene later in the scene list',
    response: 'Moving scene down in the list.',
  },
];

// Build a quick-lookup map of action triggers for O(1) exact-match check
const TRIGGER_TO_ACTION = new Map<string, ActionDefinition>();
for (const action of ACTION_REGISTRY) {
  for (const trigger of action.triggers) {
    TRIGGER_TO_ACTION.set(trigger.toLowerCase(), action);
  }
}

// Category-grouped actions for capability listing
const CATEGORY_LABELS: Record<AITaskType, string> = {
  scene_navigation: 'Scene Navigation',
  asset_selection: 'Assets & Selection',
  workspace_config: 'Workspace Management',
  '3d_creation': 'Create Content',
  gui_tool_placement: 'Tool Placement',
  documentation_search: 'Help & Documentation',
  general_assistance: 'General',
  object_manipulation: 'Object Manipulation',
  scene_editing: 'Scene Editing',
  media_control: 'Media Control',
  ui_control: 'UI & App Control',
};

// ═══════════════════════════════════════════════════════════════════════════
// ENTITY EXTRACTION
// ═══════════════════════════════════════════════════════════════════════════

interface ExtractedEntities {
  toolType?: string;
  placement?: string;
  sceneName?: string;
  assetType?: string;
  theme?: string;
  action?: string;
  target?: string;
  actionId?: string;
  /** Property key to get/set on the selected object (e.g. 'text', 'fontSize', 'width'). */
  propertyKey?: string;
  /** Property value to set (parsed to appropriate type). */
  propertyValue?: string | number | boolean;
  /** Numeric amount for relative adjustments (e.g. "move 2 units left"). */
  amount?: number;
  /** Axis for transform commands (x, y, z). */
  axis?: string;
  /** Direction for relative commands (up, down, left, right, forward, back). */
  direction?: string;
}

const TOOL_TYPE_SYNONYMS: Record<string, string[]> = {
  text: ['text', 'label', 'caption', 'note', 'card', 'info panel', 'text panel', 'text tool', 'sign', 'heading', 'title', 'subtitle', 'description', 'annotation', 'tag', 'banner', 'placard', 'notice'],
  image: ['image', 'photo', 'picture', 'photograph', 'img', 'image panel', 'pic', 'snapshot', 'graphic', 'illustration', 'artwork', 'poster', 'wallpaper', 'thumbnail'],
  video: ['video', 'movie', 'clip', 'film', 'footage', 'video panel', 'recording', 'animation', 'stream', 'broadcast', 'playback', 'media'],
  navigation: ['navigation', 'nav', 'link panel', 'navigation panel', 'nav panel', 'menu', 'link', 'links', 'button panel', 'choice panel', 'options panel', 'selector', 'directory'],
  '3dmodel': ['3d model', 'model', 'mesh', 'object', '3d object', '3d', 'shape', 'cube', 'sphere', 'cylinder', 'geometry', 'asset', 'figure', 'statue', 'sculpture'],
  splat: ['splat', 'gaussian splat', 'gaussian', 'point cloud', 'gs', 'radiance field', 'nerf', 'scan', '3d scan'],
  dome: ['dome', 'environment', 'skybox', 'backdrop', 'panorama', '360', 'sky', 'background', 'hdri', 'hdr', 'equirectangular'],
};

const PLACEMENT_SYNONYMS: Record<string, string[]> = {
  front: ['front', 'in front', 'ahead', 'forward', 'before me', 'facing me', 'straight ahead', 'directly ahead', 'in front of me'],
  left: ['left', 'to my left', 'on the left', 'left side', 'leftward', 'to the left', 'left hand side', 'port side'],
  right: ['right', 'to my right', 'on the right', 'right side', 'rightward', 'to the right', 'right hand side', 'starboard'],
  center: ['center', 'middle', 'centre', 'centered', 'in the center', 'in the middle', 'dead center', 'centered here'],
  above: ['above', 'up', 'over', 'on top', 'overhead', 'upper', 'upward', 'higher', 'top', 'ceiling', 'high up', 'up high'],
  below: ['below', 'down', 'under', 'beneath', 'lower', 'downward', 'bottom', 'underneath', 'on the floor', 'ground level'],
};

const ASSET_TYPE_SYNONYMS: Record<string, string[]> = {
  image: ['image', 'photo', 'picture', 'photograph', 'pic', 'snapshot', 'graphic', 'illustration', 'artwork', 'poster', 'texture'],
  video: ['video', 'movie', 'clip', 'film', 'recording', 'footage', 'stream', 'media', 'broadcast'],
  environment: ['environment', 'dome', 'skybox', 'backdrop', 'panorama', '360', 'hdri', 'hdr', 'sky', 'background', 'world'],
  workspace: ['workspace', 'project', 'scene file', 'save file', 'save data', 'project file'],
  '3dmodel': ['3d model', 'model', 'mesh', '3d', 'object', 'glb', 'gltf', 'fbx', 'obj', 'geometry', 'asset'],
  splat: ['splat', 'gaussian', 'point cloud', 'ply', 'gs', '3d scan', 'scan'],
};

const ACTION_VERBS: Record<string, string[]> = {
  open: ['open', 'show', 'display', 'launch', 'bring up', 'pull up', 'reveal', 'present', 'pop up', 'start', 'activate', 'view', 'expand', 'unfold', 'expose'],
  close: ['close', 'hide', 'dismiss', 'shut', 'collapse', 'minimize', 'remove from view', 'fold', 'retract', 'put away'],
  create: ['create', 'add', 'place', 'spawn', 'insert', 'generate', 'put', 'drop', 'make', 'build', 'construct', 'deploy', 'set up', 'craft', 'produce', 'summon'],
  delete: ['delete', 'remove', 'destroy', 'erase', 'clear', 'trash', 'discard', 'get rid of', 'eliminate', 'wipe', 'nuke', 'purge', 'dispose'],
  select: ['select', 'choose', 'pick', 'grab', 'focus', 'highlight', 'click', 'tap', 'target', 'point to', 'find', 'locate', 'mark', 'check'],
  move: ['move', 'drag', 'reposition', 'relocate', 'shift', 'transfer', 'slide', 'push', 'pull', 'nudge', 'place', 'scoot', 'transport'],
  save: ['save', 'store', 'export', 'persist', 'download', 'backup', 'keep', 'preserve', 'archive', 'commit'],
  navigate: ['navigate', 'go to', 'switch to', 'jump to', 'travel', 'teleport', 'warp', 'fly to', 'take me', 'bring me', 'head to', 'visit', 'enter'],
  configure: ['configure', 'set up', 'adjust', 'modify', 'change', 'update', 'edit', 'tweak', 'customize', 'personalize', 'tune', 'calibrate'],
  set: ['set', 'change', 'update', 'modify', 'make', 'adjust', 'switch', 'apply', 'assign', 'define', 'specify'],
};

// ─── Property name synonyms — map natural language to actual property keys ───
const PROPERTY_SYNONYMS: Record<string, string[]> = {
  // Text properties
  text: ['text', 'content', 'label', 'caption', 'message', 'title', 'heading', 'words', 'writing'],
  fontSize: ['font size', 'text size', 'size of text', 'character size', 'letter size', 'typeface size'],
  color: ['color', 'colour', 'text color', 'text colour', 'font color', 'panel color'],
  // Dimension properties
  width: ['width', 'panel width', 'image width', 'video width', 'horizontal size'],
  height: ['height', 'panel height', 'image height', 'video height', 'vertical size'],
  scale: ['scale', 'model scale', 'splat scale', 'object scale', 'uniform scale', 'overall size'],
  // Source / URL properties
  imageUrl: ['image url', 'image source', 'image file', 'photo source', 'picture source', 'image path'],
  videoUrl: ['video url', 'video source', 'video file', 'movie source', 'clip source', 'video path'],
  modelUrl: ['model url', 'model source', 'model file', '3d model source', 'mesh source', 'model path'],
  splatUrl: ['splat url', 'splat source', 'splat file', 'gaussian source', 'point cloud source'],
  url: ['url', 'source', 'file', 'path', 'link', 'dome url', 'environment url', 'dome source', 'environment source'],
  // Video behaviour properties
  autoplay: ['autoplay', 'auto play', 'auto start', 'play automatically', 'start automatically'],
  loop: ['loop', 'looping', 'repeat', 'replay', 'cycle'],
  volume: ['volume', 'audio volume', 'sound volume', 'loudness', 'audio level'],
  // Dome properties
  size: ['dome size', 'environment size', 'skybox size'],
  rotation: ['dome rotation', 'environment rotation', 'skybox rotation'],
  // Transform properties
  positionX: ['position x', 'x position', 'horizontal position', 'x coordinate', 'x offset'],
  positionY: ['position y', 'y position', 'vertical position', 'y coordinate', 'y offset', 'elevation'],
  positionZ: ['position z', 'z position', 'depth position', 'z coordinate', 'z offset', 'depth'],
};

// Direction synonyms for transform commands
const DIRECTION_SYNONYMS: Record<string, string[]> = {
  up: ['up', 'upward', 'upwards', 'higher', 'raise', 'lift', 'ascend', 'elevate'],
  down: ['down', 'downward', 'downwards', 'lower', 'drop', 'descend', 'sink'],
  left: ['left', 'leftward', 'leftwards', 'port'],
  right: ['right', 'rightward', 'rightwards', 'starboard'],
  forward: ['forward', 'forwards', 'ahead', 'closer', 'nearer', 'toward me', 'towards me', 'approach'],
  back: ['back', 'backward', 'backwards', 'away', 'farther', 'further', 'retreat', 'recede'],
};

// ═══════════════════════════════════════════════════════════════════════════
// FUZZY MATCHING — handles speech recognition errors
// ═══════════════════════════════════════════════════════════════════════════

/** Levenshtein edit distance (optimised for short strings). */
function editDistance(a: string, b: string): number {
  const la = a.length;
  const lb = b.length;
  if (la === 0) return lb;
  if (lb === 0) return la;
  if (a === b) return 0;

  const row = new Uint16Array(lb + 1);
  for (let j = 0; j <= lb; j++) row[j] = j;

  for (let i = 1; i <= la; i++) {
    let prev = i - 1;
    row[0] = i;
    for (let j = 1; j <= lb; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const val = Math.min(row[j] + 1, row[j - 1] + 1, prev + cost);
      prev = row[j];
      row[j] = val;
    }
  }
  return row[lb];
}

/** Normalised similarity score 0..1 (1 = identical). */
function similarity(a: string, b: string): number {
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 1;
  return 1 - editDistance(a, b) / maxLen;
}

/**
 * Check if `input` fuzzy-matches `trigger`.
 * Returns a score 0..1 where 1 is a perfect match. 0 means no match.
 *
 * Supports:
 * - Exact substring containment (score 1.0)
 * - Per-word fuzzy matching (speech errors like "navigasion" → "navigation")
 * - Phrase-level similarity for short triggers
 */
function fuzzyMatchScore(input: string, trigger: string): number {
  // Exact containment is best
  if (input.includes(trigger)) return 1.0;

  // For multi-word triggers, check if all words appear (possibly fuzzy)
  const triggerWords = trigger.split(/\s+/);
  const inputWords = input.split(/\s+/);

  if (triggerWords.length === 1) {
    // Single-word trigger: check each input word for fuzzy match
    let bestWordSim = 0;
    for (const iw of inputWords) {
      const sim = similarity(iw, trigger);
      if (sim > bestWordSim) bestWordSim = sim;
    }
    // Only accept if similarity is high enough (e.g., 1-2 char difference)
    return bestWordSim >= 0.75 ? bestWordSim * 0.9 : 0;
  }

  // Multi-word trigger: check if each trigger word has a close match in input
  let matchedWords = 0;
  let totalSim = 0;
  for (const tw of triggerWords) {
    let bestSim = 0;
    for (const iw of inputWords) {
      const sim = similarity(iw, tw);
      if (sim > bestSim) bestSim = sim;
    }
    if (bestSim >= 0.7) {
      matchedWords++;
      totalSim += bestSim;
    }
  }

  const ratio = matchedWords / triggerWords.length;
  if (ratio < 0.8) return 0;  // Not enough words matched

  return (totalSim / triggerWords.length) * 0.85;  // Slight penalty for fuzzy
}

// ═══════════════════════════════════════════════════════════════════════════
// SYSTEM PROMPT
// ═══════════════════════════════════════════════════════════════════════════

const SYSTEM_PROMPT = `You are an intelligent AI assistant for a WebXR training and visualization application.
You understand natural language commands and can autonomously execute tasks in the application.
Keep responses brief and actionable - users in VR/XR environments benefit from concise guidance.`;

// ═══════════════════════════════════════════════════════════════════════════
// MAIN SERVICE
// ═══════════════════════════════════════════════════════════════════════════

export class AIAgentService {
  private config: AIAgentConfig;
  private conversationHistory: AIMessage[] = [];
  private applicationContext: ApplicationContext = {};
  private llmParser: LLMIntentParser | null = null;
  private sceneManager: any = null;

  constructor(config: Partial<AIAgentConfig> = {}) {
    this.config = {
      provider: config.provider || 'rule-based',
      model: config.model || 'llama3.1:8b',
      endpoint: config.endpoint || 'http://127.0.0.1:11434/api/chat',
      temperature: config.temperature ?? 0.7,
      maxTokens: config.maxTokens || 1024,
      systemPrompt: config.systemPrompt || SYSTEM_PROMPT,
      enableVoice: config.enableVoice ?? true,
      voiceMode: config.voiceMode || 'push_to_talk',
      context: config.context || 'both',
    };

    this.initializeParser();
  }

  /** Provide a SceneManager so the agent can read live scene inventory. */
  setSceneManager(sceneManager: any): void {
    this.sceneManager = sceneManager;
  }

  /** (Re)build the LLM parser based on current provider/endpoint/model. */
  private initializeParser(): void {
    if (this.config.provider === 'ollama') {
      this.llmParser = new LLMIntentParser(
        {
          endpoint: this.config.endpoint || 'http://127.0.0.1:11434/api/chat',
          model: this.config.model,
          temperature: this.config.temperature,
          maxTokens: this.config.maxTokens,
        },
        ACTION_REGISTRY,
      );
    } else if (this.config.provider === 'cloud') {
      // Cloud goes through the Rust server proxy at /api/llm/chat which
      // forwards to Anthropic / OpenAI using server-side API keys.
      this.llmParser = new LLMIntentParser(
        {
          endpoint: this.config.endpoint || '/api/llm/chat',
          model: this.config.model || 'claude-3-5-sonnet-latest',
          temperature: this.config.temperature,
          maxTokens: this.config.maxTokens,
        },
        ACTION_REGISTRY,
      );
    } else {
      this.llmParser = null;
    }
  }

  /**
   * Build a live snapshot of the current scene from the SceneManager and
   * Babylon meshes. Used to ground the LLM with what objects actually exist.
   */
  buildSceneInventory(): Partial<ApplicationContext> {
    const sm = this.sceneManager;
    if (!sm) return {};

    const out: Partial<ApplicationContext> = {};
    try {
      const ws = typeof sm.getWorkspaceData === 'function' ? sm.getWorkspaceData() : null;
      if (ws?.name) out.workspaceName = ws.name;

      const allScenes = typeof sm.getAllScenes === 'function' ? sm.getAllScenes() : [];
      if (Array.isArray(allScenes) && allScenes.length) {
        out.availableScenes = allScenes.map((s: any, i: number) => ({
          id: String(s.id ?? i),
          name: String(s.name ?? `Scene ${i + 1}`),
          index: i,
        }));
      }

      const cur = typeof sm.getCurrentSceneData === 'function' ? sm.getCurrentSceneData() : null;
      if (cur?.name) out.currentSceneName = cur.name;

      // Walk Babylon meshes for editable objects.
      const scene = sm.scene ?? sm._scene;
      if (scene?.meshes && Array.isArray(scene.meshes)) {
        const objects: NonNullable<ApplicationContext['sceneObjects']> = [];
        for (const mesh of scene.meshes) {
          const editable = mesh?.metadata?.editableObject;
          if (!editable || typeof editable.getEditableProperties !== 'function') continue;
          let type = 'object';
          try {
            const ctorName = editable.constructor?.name as string | undefined;
            if (ctorName) type = ctorName.replace(/^Create/, '').toLowerCase();
          } catch { /* ignore */ }

          // Build a short summary of distinguishing properties.
          const summaryParts: string[] = [];
          try {
            for (const key of ['text', 'imageUrl', 'videoUrl', 'modelUrl', 'splatUrl', 'url', 'color']) {
              const v = editable.getPropertyValue?.(key);
              if (v != null && v !== '') {
                const s = String(v);
                summaryParts.push(`${key}=${s.length > 30 ? s.slice(0, 27) + '...' : s}`);
                if (summaryParts.length >= 2) break;
              }
            }
          } catch { /* ignore */ }

          objects.push({
            id: String(mesh.id ?? mesh.uniqueId ?? mesh.name),
            type,
            name: String(mesh.name ?? 'unnamed'),
            summary: summaryParts.join(', ') || undefined,
          });
          if (objects.length >= 50) break;
        }
        out.sceneObjects = objects;
      }
    } catch (err) {
      console.warn('buildSceneInventory failed:', err);
    }
    return out;
  }

  /** Merge live scene inventory into applicationContext. Call before every LLM turn. */
  refreshContext(): void {
    const live = this.buildSceneInventory();
    this.applicationContext = { ...this.applicationContext, ...live };
  }

  // ─── Public API ─────────────────────────────────────────────────────────

  async sendMessage(userMessage: string, context?: Partial<ApplicationContext>): Promise<AIResponse> {
    if (context) {
      this.applicationContext = { ...this.applicationContext, ...context };
    }
    // Pull the latest scene inventory so the LLM has grounded context.
    this.refreshContext();

    const userMsg: AIMessage = {
      id: `msg_${Date.now()}`,
      role: 'user',
      content: userMessage,
      timestamp: Date.now(),
    };
    this.conversationHistory.push(userMsg);

    try {
      let task: AITask | null = null;
      let assistantContent = '';

      // ── LLM-first path: use the LLM as the primary brain ─────────────
      if ((this.config.provider === 'ollama' || this.config.provider === 'cloud') && this.llmParser) {
        const historyForLLM = this.conversationHistory.map(m => ({
          role: m.role,
          content: m.content,
        }));

        const llmResult = await this.llmParser.parse(
          userMessage,
          historyForLLM.slice(0, -1), // exclude the message we just added
          this.applicationContext,
        );

        if (llmResult.success) {
          task = llmResult.task;
          assistantContent = llmResult.response;
        }
      }

      // ── Rule-based fallback: always runs when LLM didn't produce a task
      if (!task) {
        const parsedTasks = this.parseTasksFromMessage(userMessage);
        task = parsedTasks[0] || null;
        if (task && parsedTasks.length > 1) {
          task.parameters.subTasks = parsedTasks.slice(1);
        }
      }

      // ── Generate response text if the LLM didn't provide one ──────────
      if (!assistantContent) {
        assistantContent = this.generateResponse(userMessage, task);
      }

      const assistantMsg: AIMessage = {
        id: `msg_${Date.now()}`,
        role: 'assistant',
        content: assistantContent,
        timestamp: Date.now(),
      };
      this.conversationHistory.push(assistantMsg);

      return {
        text: assistantContent,
        task: task || undefined,
        shouldSpeak: true,
        requiresUserAction: task ? task.type !== 'documentation_search' && task.type !== 'general_assistance' : false,
      };
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown error occurred';
      throw new Error(`Failed to get AI response: ${errorMessage}`);
    }
  }

  setApplicationContext(context: Partial<ApplicationContext>): void {
    this.applicationContext = { ...this.applicationContext, ...context };
  }

  getConversationHistory(): AIMessage[] {
    return [...this.conversationHistory];
  }

  clearHistory(): void {
    this.conversationHistory = [];
  }

  getConfig(): AIAgentConfig {
    return { ...this.config };
  }

  /**
   * Switch the AI provider at runtime.
   * When switching to 'ollama' or 'cloud', the LLM parser is initialized automatically.
   * 'cloud' routes through the Rust server at /api/llm/chat.
   */
  setProvider(provider: 'rule-based' | 'ollama' | 'cloud', options?: { endpoint?: string; model?: string }): void {
    this.config.provider = provider;
    if (options?.endpoint) this.config.endpoint = options.endpoint;
    if (options?.model) this.config.model = options.model;

    // Auto-pick a sensible default endpoint per provider when not specified.
    if (provider === 'ollama' && !options?.endpoint) {
      this.config.endpoint = this.config.endpoint?.includes('11434')
        ? this.config.endpoint
        : 'http://127.0.0.1:11434/api/chat';
    } else if (provider === 'cloud' && !options?.endpoint) {
      this.config.endpoint = '/api/llm/chat';
      if (!options?.model) this.config.model = 'claude-3-5-sonnet-latest';
    }

    this.initializeParser();
  }

  /**
   * Check if the LLM endpoint is reachable.
   */
  async isLLMAvailable(): Promise<boolean> {
    if (!this.llmParser) return false;
    return this.llmParser.isAvailable();
  }

  // ─── Agent Loop (multi-step tool calling) ───────────────────────────────

  /**
   * Run the agent loop: LLM picks tools from ACTION_REGISTRY, executor runs
   * them, results feed back into the LLM until it returns a final text reply
   * (or maxSteps is reached).
   *
   * Requires `provider: 'ollama'` and a tool-calling capable model
   * (e.g. llama3.1, qwen2.5, mistral-nemo on Ollama 0.4+).
   */
  async runAgent(userMessage: string, opts: RunAgentOptions): Promise<RunAgentResult> {
    const { executor, onStep, signal } = opts;
    const maxSteps = opts.maxSteps ?? 8;
    const steps: AgentStep[] = [];
    const emit = (s: AgentStep): void => { steps.push(s); onStep?.(s); };

    if (!this.llmParser) {
      const msg = 'Agent mode requires the ollama or cloud provider. Switch provider first.';
      emit({ kind: 'error', message: msg });
      return { finalText: msg, steps, stoppedReason: 'error' };
    }

    if (opts.context) {
      this.applicationContext = { ...this.applicationContext, ...opts.context };
    }
    // Pull live scene inventory so the LLM can resolve "the red panel", etc.
    this.refreshContext();

    // Track conversation
    const userMsg: AIMessage = { id: `msg_${Date.now()}`, role: 'user', content: userMessage, timestamp: Date.now() };
    this.conversationHistory.push(userMsg);

    const tools = buildToolSchemas(ACTION_REGISTRY);
    const actionById = new Map(ACTION_REGISTRY.map(a => [a.id, a]));

    const systemPrompt = `${this.config.systemPrompt}

You are operating in AGENT mode. Decide which tool(s) from the provided tool list to call to satisfy the user's request. You MAY call multiple tools across multiple steps. After tools return, you can call more tools or stop and reply with a final natural-language summary.

App context: ${this.buildContextInfo() || '(none)'}

Rules:
- Prefer calling tools over describing actions.
- When you have nothing more to do, reply with a short final message and NO tool calls.
- Keep replies concise — the user may be in VR.`;

    const messages: LLMChatMessage[] = [
      { role: 'system', content: systemPrompt },
      ...this.conversationHistory.slice(-10).map(m => ({
        role: m.role as 'user' | 'assistant',
        content: m.content,
      })),
    ];

    let stoppedReason: RunAgentResult['stoppedReason'] = 'max_steps';
    let finalText = '';

    for (let step = 0; step < maxSteps; step++) {
      if (signal?.aborted) { stoppedReason = 'aborted'; break; }

      const resp = await this.llmParser.chatWithTools(messages, tools, signal);

      if (signal?.aborted) { stoppedReason = 'aborted'; break; }

      // No tool calls => final answer
      if (!resp.toolCalls.length) {
        finalText = resp.content || 'Done.';
        emit({ kind: 'final', text: finalText });
        stoppedReason = 'done';
        break;
      }

      if (resp.content) emit({ kind: 'thought', text: resp.content });

      // Record assistant tool-call message
      messages.push({
        role: 'assistant',
        content: resp.content,
        tool_calls: resp.toolCalls.map(tc => ({
          id: tc.id,
          function: { name: tc.name, arguments: tc.arguments },
        })),
      });

      // Execute each requested tool
      for (const call of resp.toolCalls) {
        emit({ kind: 'tool_call', name: call.name, args: call.arguments });

        const action = actionById.get(call.name);
        let result: any;
        if (!action) {
          result = { success: false, error: `Unknown tool: ${call.name}` };
        } else {
          const task: AITask = {
            type: action.category,
            description: userMessage,
            parameters: { ...call.arguments, actionId: call.name },
            confidence: 100,
            executed: false,
          };
          try {
            result = await executor.executeTask(task, this.applicationContext);
          } catch (e) {
            result = { success: false, error: e instanceof Error ? e.message : String(e) };
          }
        }

        emit({ kind: 'tool_result', name: call.name, result });

        messages.push({
          role: 'tool',
          name: call.name,
          tool_call_id: call.id,
          content: JSON.stringify(result ?? { success: true }),
        });
      }
    }

    if (stoppedReason === 'max_steps') {
      finalText = finalText || 'Stopped after maximum steps.';
      emit({ kind: 'error', message: finalText });
    }

    // Persist final reply in conversation history
    if (finalText) {
      this.conversationHistory.push({
        id: `msg_${Date.now()}`,
        role: 'assistant',
        content: finalText,
        timestamp: Date.now(),
      });
    }

    return { finalText, steps, stoppedReason };
  }

  // ─── NLU: Two-tier action matching ──────────────────────────────────────

  /**
   * Tier 1: Match input against the action registry using exact + fuzzy matching.
   * Returns the best-matching action and its confidence score.
   */
  private matchAction(message: string): { action: ActionDefinition; score: number } | null {
    const lower = message.toLowerCase().trim();

    let bestAction: ActionDefinition | null = null;
    let bestScore = 0;

    for (const actionDef of ACTION_REGISTRY) {
      for (const trigger of actionDef.triggers) {
        const score = fuzzyMatchScore(lower, trigger);
        // Weight longer triggers higher (more specific = more reliable)
        const adjustedScore = score * (1 + Math.min(trigger.length / 30, 0.3));

        if (adjustedScore > bestScore) {
          bestScore = adjustedScore;
          bestAction = actionDef;
        }
      }
    }

    // Minimum threshold to accept a match
    if (!bestAction || bestScore < 0.55) {
      return null;
    }

    return { action: bestAction, score: bestScore };
  }

  /**
   * Tier 2: Context-aware refinement — resolve ambiguities using app state
   * and conversation history.
   */
  private refineMatch(
    match: { action: ActionDefinition; score: number } | null,
    entities: ExtractedEntities,
    message: string,
  ): { action: ActionDefinition; score: number } | null {
    const lower = message.toLowerCase();

    // "select X in view" should always be select_tool_in_view
    if (entities.action === 'select' && /(in view|camera|viewport|visible|in front)/i.test(lower)) {
      const selectAction = ACTION_REGISTRY.find(a => a.id === 'select_tool_in_view');
      if (selectAction) return { action: selectAction, score: 0.95 };
    }

    // If user says "create/add/place" + tool type, route to specific creation action
    if (entities.action === 'create' && entities.toolType) {
      const creationId = `create_${entities.toolType === 'navigation' ? 'navigation_panel' : entities.toolType + '_panel'}`;
      const creationAction = ACTION_REGISTRY.find(a => a.id === creationId);
      if (creationAction) return { action: creationAction, score: 0.9 };
    }

    // Theme-related: if theme entity found, route to specific theme action
    if (entities.theme) {
      const themeAction = ACTION_REGISTRY.find(a => a.id === `set_theme_${entities.theme}`);
      if (themeAction) return { action: themeAction, score: 0.95 };
    }

    // "save" without more context → save_workspace
    if (entities.action === 'save' && !entities.target && !entities.toolType) {
      const saveAction = ACTION_REGISTRY.find(a => a.id === 'save_workspace');
      if (saveAction) return { action: saveAction, score: 0.85 };
    }

    // Property editing: if a propertyKey was extracted and user wants to set/change it
    if (entities.propertyKey && entities.propertyValue !== undefined
        && (entities.action === 'set' || entities.action === 'configure')) {
      const setPropAction = ACTION_REGISTRY.find(a => a.id === 'set_property');
      if (setPropAction) return { action: setPropAction, score: 0.9 };
    }

    // Property reading: if user asks "what is the X" or "get X"
    if (entities.propertyKey && !entities.propertyValue
        && /\b(what is|get|read|show|tell me)\b/i.test(lower)) {
      const getPropAction = ACTION_REGISTRY.find(a => a.id === 'get_property');
      if (getPropAction) return { action: getPropAction, score: 0.9 };
    }

    // Transform with direction/amount: "move up 2" should route to set_position
    if (entities.direction && (entities.action === 'move' || entities.action === 'set')
        && !entities.toolType && !entities.sceneName) {
      const posAction = ACTION_REGISTRY.find(a => a.id === 'set_position');
      if (posAction) return { action: posAction, score: 0.9 };
    }

    // Conversation continuation: if no match and last assistant asked a question
    if (!match && this.conversationHistory.length >= 2) {
      const lastAssistant = [...this.conversationHistory].reverse().find(m => m.role === 'assistant');
      if (lastAssistant?.content.includes('?')) {
        const prevUser = [...this.conversationHistory].reverse().find(m => m.role === 'user' && m.content !== message);
        if (prevUser) {
          const prevMatch = this.matchAction(prevUser.content);
          if (prevMatch) return { action: prevMatch.action, score: Math.max(0.5, prevMatch.score - 0.2) };
        }
      }
    }

    // If active tools exist and user says move/delete/edit, assume asset_selection
    if ((entities.action === 'move' || entities.action === 'delete' || entities.action === 'configure')
        && !entities.toolType && !entities.target && this.applicationContext.activeTools?.length) {
      const selectAction = ACTION_REGISTRY.find(a => a.id === 'select_tool_in_view');
      if (selectAction) return { action: selectAction, score: 0.7 };
    }

    return match;
  }

  // ─── Entity Extraction ─────────────────────────────────────────────────

  private extractEntities(message: string): ExtractedEntities {
    const lower = message.toLowerCase();
    const entities: ExtractedEntities = {};

    // Action verb (check multi-word verbs first by sorting longest-first)
    for (const [action, synonyms] of Object.entries(ACTION_VERBS)) {
      const sorted = [...synonyms].sort((a, b) => b.length - a.length);
      if (sorted.some(syn => lower.includes(syn))) {
        entities.action = action;
        break;
      }
    }

    // Tool type (check multi-word phrases first)
    for (const [toolType, synonyms] of Object.entries(TOOL_TYPE_SYNONYMS)) {
      const sorted = [...synonyms].sort((a, b) => b.length - a.length);
      if (sorted.some(syn => lower.includes(syn))) {
        entities.toolType = toolType;
        break;
      }
    }

    // Placement
    for (const [placement, synonyms] of Object.entries(PLACEMENT_SYNONYMS)) {
      const sorted = [...synonyms].sort((a, b) => b.length - a.length);
      if (sorted.some(syn => lower.includes(syn))) {
        entities.placement = placement;
        break;
      }
    }

    // Asset type
    for (const [assetType, synonyms] of Object.entries(ASSET_TYPE_SYNONYMS)) {
      const sorted = [...synonyms].sort((a, b) => b.length - a.length);
      if (sorted.some(syn => lower.includes(syn))) {
        entities.assetType = assetType;
        break;
      }
    }

    // Theme
    const themeMatch = lower.match(/\b(dark|light|glass|solid)\b\s*(?:mode|theme|style|ui)?/);
    if (themeMatch) {
      entities.theme = themeMatch[1];
    }

    // Scene name – extract from navigational phrases
    const sceneNameMatch = message.match(
      /(?:navigate to|go to|switch to|jump to|load|open|enter|visit|take me to|bring me to|travel to|change to)\s+(?:scene\s+)?["']?([^"',;|]+?)["']?\s*$/i,
    );
    if (sceneNameMatch) {
      entities.sceneName = sceneNameMatch[1].trim();
    }

    // Generic target
    if (!entities.sceneName && !entities.toolType && !entities.assetType) {
      const targetMatch = message.match(
        /(?:select|choose|pick|grab|focus|highlight|find|locate|open|show|create|add|place)\s+(?:the\s+|a\s+|an\s+)?(.+)/i,
      );
      if (targetMatch) {
        entities.target = targetMatch[1].replace(/\s*(in front|to my left|to my right|above|below|center)\s*/gi, '').trim();
      }
    }

    // ── Property key extraction ──────────────────────────────────────────
    for (const [propKey, synonyms] of Object.entries(PROPERTY_SYNONYMS)) {
      const sorted = [...synonyms].sort((a, b) => b.length - a.length);
      if (sorted.some(syn => lower.includes(syn))) {
        entities.propertyKey = propKey;
        break;
      }
    }

    // ── Property value extraction ────────────────────────────────────────
    // "set text to Hello World" / "change color to red" / "set font size to 64"
    const setToMatch = message.match(
      /(?:set|change|update|modify|make|edit|adjust)\s+.*?\s+(?:to|=)\s+["']?(.+?)["']?\s*$/i,
    );
    if (setToMatch) {
      const rawValue = setToMatch[1].trim();
      // Determine type
      if (/^-?\d+(\.\d+)?$/.test(rawValue)) {
        entities.propertyValue = parseFloat(rawValue);
      } else if (/^(true|yes|on|enable|enabled)$/i.test(rawValue)) {
        entities.propertyValue = true;
      } else if (/^(false|no|off|disable|disabled)$/i.test(rawValue)) {
        entities.propertyValue = false;
      } else {
        entities.propertyValue = rawValue;
      }
    }

    // "make it red/blue/etc." — color shorthand
    const colorMatch = lower.match(/\b(?:make it|set (?:it |color )to|change (?:it |color )to)\s*(red|blue|green|white|black|yellow|orange|purple|pink|gr[ae]y|cyan|magenta|brown)\b/);
    if (colorMatch) {
      entities.propertyKey = 'color';
      entities.propertyValue = colorMatch[1] === 'grey' ? 'gray' : colorMatch[1];
    }

    // "enable/disable autoplay/loop/repeat"
    const toggleMatch = lower.match(/\b(enable|disable|turn on|turn off)\s+(autoplay|auto play|loop|looping|repeat)\b/);
    if (toggleMatch) {
      const isEnable = toggleMatch[1] === 'enable' || toggleMatch[1] === 'turn on';
      const prop = toggleMatch[2].replace(/\s+/g, '').replace('looping', 'loop').replace('repeat', 'loop').replace('autoplay', 'autoplay');
      entities.propertyKey = prop === 'loop' ? 'loop' : 'autoplay';
      entities.propertyValue = isEnable;
    }

    // ── Numeric amount extraction ────────────────────────────────────────
    const amountMatch = lower.match(/\b(\d+(?:\.\d+)?)\s*(?:units?|meters?|steps?|degrees?|percent|%|px)?\b/);
    if (amountMatch) {
      entities.amount = parseFloat(amountMatch[1]);
    }
    // "double" / "half" / "twice"
    if (/\bdouble\b|\btwice\b/.test(lower)) entities.amount = 2;
    if (/\bhalf\b/.test(lower)) entities.amount = 0.5;

    // ── Direction extraction ─────────────────────────────────────────────
    for (const [dir, synonyms] of Object.entries(DIRECTION_SYNONYMS)) {
      if (synonyms.some(syn => lower.includes(syn))) {
        entities.direction = dir;
        break;
      }
    }

    // ── Axis extraction ──────────────────────────────────────────────────
    const axisMatch = lower.match(/\b([xyz])\s*(?:axis|coordinate)?\b/);
    if (axisMatch) {
      entities.axis = axisMatch[1];
    }

    return entities;
  }

  // ─── Task Assembly ─────────────────────────────────────────────────────

  private parseTaskFromMessage(message: string): AITask | null {
    const entities = this.extractEntities(message);
    let match = this.matchAction(message);
    match = this.refineMatch(match, entities, message);

    if (!match) return null;

    // Store the actionId so executors can route precisely
    entities.actionId = match.action.id;

    // Infer theme from action ID for theme actions
    if (match.action.id.startsWith('set_theme_') && !entities.theme) {
      entities.theme = match.action.id.replace('set_theme_', '');
    }

    return {
      type: match.action.category,
      description: message,
      parameters: { ...entities },
      confidence: Math.min(100, match.score * 100),
      executed: false,
    };
  }

  private parseTasksFromMessage(message: string): AITask[] {
    const segments = this.splitCompoundCommand(message);
    const tasks: AITask[] = [];

    for (const segment of segments) {
      const parsed = this.parseTaskFromMessage(segment);
      if (parsed) {
        parsed.description = segment;
        tasks.push(parsed);
      }
    }

    if (tasks.length > 0) return tasks;

    const single = this.parseTaskFromMessage(message);
    return single ? [single] : [];
  }

  private splitCompoundCommand(message: string): string[] {
    const normalized = message
      .replace(/\s*[,;]+\s*/g, ' | ')
      .replace(/\s+(and then|then|after that|next|also|plus)\s+/gi, ' | ')
      .replace(/\s+/g, ' ')
      .trim();

    if (!normalized) return [];

    const rawSegments = normalized.split('|').map(s => s.trim()).filter(Boolean);
    const finalSegments: string[] = [];

    for (const segment of rawSegments) {
      const andJoined = segment.split(/\s+and\s+/i).map(p => p.trim()).filter(Boolean);
      if (andJoined.length > 1) {
        finalSegments.push(...andJoined);
      } else {
        finalSegments.push(segment);
      }
    }

    return finalSegments;
  }

  // ─── Response Generation ───────────────────────────────────────────────

  private buildContextInfo(): string {
    const ctx = this.applicationContext;
    const parts: string[] = [];

    if (ctx.workspaceName) parts.push(`Workspace: "${ctx.workspaceName}"`);
    if (ctx.currentSceneName) parts.push(`Scene: "${ctx.currentSceneName}"`);
    if (ctx.availableScenes?.length) {
      const list = ctx.availableScenes.slice(0, 20).map(s => `${s.index}:"${s.name}"`).join(', ');
      parts.push(`Available scenes: [${list}]`);
    }
    if (ctx.sceneObjects?.length) {
      const list = ctx.sceneObjects
        .slice(0, 30)
        .map(o => `${o.id}=${o.type}("${o.name}"${o.summary ? `, ${o.summary}` : ''})`)
        .join('; ');
      parts.push(`Objects in scene: ${list}`);
    } else {
      parts.push('Objects in scene: (none)');
    }
    if (ctx.selectedObjectId) parts.push(`Selected: ${ctx.selectedObjectId}`);
    else if (ctx.selectedAssets?.length) parts.push(`Selected: ${ctx.selectedAssets.join(', ')}`);
    if (ctx.activeTools?.length) parts.push(`Active tools: ${ctx.activeTools.join(', ')}`);

    return parts.length > 0 ? parts.join('\n') : '';
  }

  private generateResponse(_userMessage: string, task: AITask | null): string {
    const contextInfo = this.buildContextInfo();
    const entities = task?.parameters as ExtractedEntities | undefined;
    const actionId = entities?.actionId;

    // ── No match: helpful fallback ───────────────────────────────────────
    if (!task || !actionId) {
      const suggestions = [
        '"Go to the next scene"',
        '"Add a text panel in front of me"',
        '"Select the navigation panel"',
        '"Open the image picker"',
        '"Save the workspace"',
        '"Switch to dark theme"',
        '"What can you do?"',
      ];
      const pick = suggestions[Math.floor(Math.random() * suggestions.length)];
      return `I didn't quite catch that. Try saying something like ${pick}. Or say "What can you do?" for a full list.`;
    }

    // ── Special-cased actions ────────────────────────────────────────────
    if (actionId === 'list_capabilities') {
      return this.generateCapabilitiesResponse();
    }

    if (actionId === 'status') {
      return this.generateStatusResponse();
    }

    if (actionId === 'repeat_last') {
      const lastAssistant = [...this.conversationHistory].reverse().find(m => m.role === 'assistant');
      return lastAssistant?.content || 'I haven\'t said anything yet.';
    }

    if (actionId === 'what_happened') {
      const lastAssistant = [...this.conversationHistory].reverse().find(m => m.role === 'assistant');
      return lastAssistant?.content
        ? `Last action: ${lastAssistant.content}`
        : 'No previous actions to report.';
    }

    if (actionId === 'workspace_info') {
      const ctx = this.applicationContext;
      return ctx.currentSceneName
        ? `You're in workspace with scene "${ctx.currentSceneName}". ${ctx.activeTools?.length ? `Active tools: ${ctx.activeTools.join(', ')}.` : ''}`
        : 'No workspace loaded yet. Say "open workspace" to get started.';
    }

    if (actionId === 'scene_info') {
      const ctx = this.applicationContext;
      return ctx.currentSceneName
        ? `Current scene: "${ctx.currentSceneName}". ${ctx.selectedAssets?.length ? `Selected: ${ctx.selectedAssets.join(', ')}.` : 'No objects selected.'}`
        : 'No scene loaded.';
    }

    // ── Template-based response with entity interpolation ────────────────
    const actionDef = ACTION_REGISTRY.find(a => a.id === actionId);
    if (!actionDef) {
      return 'Working on it.';
    }

    let response = actionDef.response;

    // Interpolate entity placeholders
    const placeholders: Record<string, string> = {
      sceneName: entities?.sceneName || 'the requested scene',
      toolType: entities?.toolType || 'panel',
      assetType: entities?.assetType === 'all' || !entities?.assetType ? 'asset' : entities.assetType,
      placement: entities?.placement ? this.formatPlacement(entities.placement) : 'in front of you',
      theme: entities?.theme || '',
      target: entities?.target || '',
    };

    for (const [key, value] of Object.entries(placeholders)) {
      response = response.replace(`{{${key}}}`, value);
    }

    // Append follow-up suggestion if available
    if (actionDef.followUp) {
      response += ` ${actionDef.followUp}`;
    }

    // Append context if relevant
    if (contextInfo && task.type !== 'general_assistance') {
      response += ` ${contextInfo}`;
    }

    return response;
  }

  private formatPlacement(placement: string): string {
    const labels: Record<string, string> = {
      front: 'in front of you',
      left: 'to your left',
      right: 'to your right',
      center: 'in the center',
      above: 'above you',
      below: 'below you',
    };
    return labels[placement] || placement;
  }

  private generateCapabilitiesResponse(): string {
    const grouped = new Map<string, string[]>();
    for (const action of ACTION_REGISTRY) {
      if (action.id === 'list_capabilities' || action.id === 'confirm_yes' || action.id === 'confirm_no') continue;
      const label = CATEGORY_LABELS[action.category] || action.category;
      const list = grouped.get(label) || [];
      list.push(action.description);
      grouped.set(label, list);
    }

    const lines: string[] = ['Here\'s what I can do:'];
    for (const [category, descriptions] of grouped.entries()) {
      // Deduplicate similar descriptions
      const unique = [...new Set(descriptions)];
      lines.push(`\n${category}: ${unique.join(', ')}.`);
    }
    lines.push('\nJust speak naturally — I understand many phrasings for each command!');
    return lines.join('');
  }

  private generateStatusResponse(): string {
    const ctx = this.applicationContext;
    const parts: string[] = ['Current status:'];

    parts.push(ctx.currentSceneName ? `Scene: ${ctx.currentSceneName}` : 'No scene loaded');
    if (ctx.activeTools?.length) {
      parts.push(`Active tools: ${ctx.activeTools.join(', ')}`);
    }
    if (ctx.selectedAssets?.length) {
      parts.push(`Selected: ${ctx.selectedAssets.join(', ')}`);
    }

    return parts.join('. ') + '.';
  }
}

// Export singleton instance factory
let serviceInstance: AIAgentService | null = null;

export function initializeAIAgent(config?: Partial<AIAgentConfig>): AIAgentService {
  if (!serviceInstance) {
    serviceInstance = new AIAgentService(config);
  }
  return serviceInstance;
}

export function getAIAgent(): AIAgentService {
  if (!serviceInstance) {
    throw new Error('AI Agent not initialized. Call initializeAIAgent first.');
  }
  return serviceInstance;
}
