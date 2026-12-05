/**
 * LLM Intent Parser
 *
 * Uses a local LLM (Ollama-compatible API) as the core brain for understanding
 * natural language commands. The LLM receives:
 *   - A structured description of every available action
 *   - Current application context (scene, selected objects, active tools)
 *   - Conversation history for multi-turn context
 *
 * It returns a structured JSON decision with the action to execute, entities,
 * and a natural conversational response.
 *
 * Falls back gracefully to rule-based parsing when the LLM is unavailable.
 */

import type { AITask, AITaskType, ApplicationContext } from '../types/AIAgent';

// ─── Types ───────────────────────────────────────────────────────────────

export interface LLMConfig {
  endpoint: string;
  model: string;
  temperature: number;
  maxTokens: number;
}

export interface LLMIntentResult {
  /** The parsed task (null if the LLM determined no action is needed). */
  task: AITask | null;
  /** Natural language response from the LLM. */
  response: string;
  /** Whether the LLM call succeeded (false = should fall back to rule-based). */
  success: boolean;
}

interface ActionSpec {
  id: string;
  category: string;
  description: string;
  entities?: string[];
}

interface LLMActionResponse {
  actionId: string | null;
  category: string;
  response: string;
  entities: Record<string, any>;
  confidence: number;
}

// ─── Tool-Calling (Agent) Types ──────────────────────────────────────────

export interface LLMToolCall {
  id: string;
  name: string;
  arguments: Record<string, any>;
}

export interface LLMChatResult {
  content: string;
  toolCalls: LLMToolCall[];
}

export interface LLMChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  /** Present on assistant messages that requested tools. */
  tool_calls?: Array<{ id?: string; function: { name: string; arguments: any } }>;
  /** Present on tool-result messages. */
  tool_call_id?: string;
  name?: string;
}

/** JSON-Schema parameter type for each entity key produced by the registry. */
const ENTITY_SCHEMAS: Record<string, any> = {
  sceneName: { type: 'string', description: 'Name of a scene to navigate to' },
  toolType: { type: 'string', enum: ['text', 'image', 'video', 'navigation', '3dmodel', 'splat', 'dome'] },
  placement: { type: 'string', enum: ['front', 'left', 'right', 'center', 'above', 'below'] },
  assetType: { type: 'string', enum: ['image', 'video', 'environment', 'workspace', '3dmodel', 'splat', 'all'] },
  theme: { type: 'string', enum: ['dark', 'light', 'glass', 'solid'] },
  propertyKey: { type: 'string', description: 'Property name to set on selected object' },
  propertyValue: { description: 'Value to assign (string, number, or boolean)' },
  amount: { type: 'number' },
  axis: { type: 'string', enum: ['x', 'y', 'z'] },
  direction: { type: 'string', enum: ['up', 'down', 'left', 'right', 'forward', 'back'] },
  target: { type: 'string', description: 'Name or id of the target object' },
  action: { type: 'string' },
};

/**
 * Convert the ACTION_REGISTRY into Ollama / OpenAI compatible tool schemas.
 * One tool per action id; entity list becomes JSON-Schema `properties`.
 * Includes up to 5 sample trigger phrases in the description so smaller models
 * have stronger natural-language anchors when picking a tool.
 */
export function buildToolSchemas(registry: Array<{
  id: string;
  category: AITaskType;
  description: string;
  entities?: string[];
  triggers?: string[];
}>): Array<{ type: 'function'; function: { name: string; description: string; parameters: any } }> {
  return registry.map(a => {
    const properties: Record<string, any> = {};
    for (const e of a.entities ?? []) {
      properties[e] = ENTITY_SCHEMAS[e] ?? { type: 'string' };
    }
    const samples = (a.triggers ?? []).slice(0, 5);
    const examples = samples.length ? ` Examples: ${samples.map(s => `"${s}"`).join(', ')}.` : '';
    return {
      type: 'function' as const,
      function: {
        name: a.id,
        description: `[${a.category}] ${a.description}.${examples}`,
        parameters: {
          type: 'object',
          properties,
          required: [],
          additionalProperties: false,
        },
      },
    };
  });
}

// ─── Action Spec Builder ─────────────────────────────────────────────────

/** Build a compact action spec list from the ACTION_REGISTRY for the LLM prompt. */
export function buildActionSpecs(registry: Array<{
  id: string;
  category: AITaskType;
  description: string;
  entities?: string[];
}>): ActionSpec[] {
  return registry.map(a => ({
    id: a.id,
    category: a.category,
    description: a.description,
    ...(a.entities?.length ? { entities: a.entities } : {}),
  }));
}

// ─── System Prompt ───────────────────────────────────────────────────────

function buildSystemPrompt(actionSpecs: ActionSpec[]): string {
  const actionList = JSON.stringify(actionSpecs, null, 1);

  return `You are an intelligent AI assistant embedded in a WebXR 3D workspace application. You process both voice and text commands from users.

YOUR CAPABILITIES:
You can execute actions in the application by selecting from the action registry below. You also engage in helpful conversation when no action is needed.

ACTION REGISTRY (JSON):
${actionList}

ENTITY TYPES you can extract:
- sceneName: name of a scene to navigate to
- toolType: text, image, video, navigation, 3dmodel, splat, dome
- placement: front, left, right, center, above, below
- assetType: image, video, environment, workspace, 3dmodel, splat, all
- theme: dark, light, glass, solid
- propertyKey: text, fontSize, color, width, height, scale, imageUrl, videoUrl, modelUrl, splatUrl, url, autoplay, loop, volume, size, rotation
- propertyValue: the value to set (string, number, or boolean)
- amount: numeric amount for adjustments
- direction: up, down, left, right, forward, back
- axis: x, y, z
- target: general target name

INSTRUCTIONS:
1. Analyze the user's message considering the conversation history and current app state.
2. Determine if the user wants to perform an action from the registry, or just have a conversation.
3. Understand INTENT even when the user's language is informal, incomplete, or ambiguous.
4. Maintain context across the conversation - if a user refers to "it", "that", "the panel", etc., resolve the reference using the current app state (selectedObjectId, sceneObjects).
5. Handle compound commands (multiple actions in one message).
6. If the user's intent is unclear, ask a clarifying question instead of guessing wrong.
7. When the user names a scene that is close to but not exactly an existing scene, pick the closest match from the [App State] scene list and put its real name in entities.sceneName.
8. When the user references an object by description ("the red text", "the video"), look it up in the [App State] scene objects and put its id in entities.target.

EXAMPLES:
User: "go to the kitchen"
→ {"actionId":"navigate_to_scene","category":"scene_navigation","response":"Navigating to Kitchen.","entities":{"sceneName":"Kitchen"},"confidence":0.9}

User: "make it dark in here"
→ {"actionId":"set_theme_dark","category":"workspace_config","response":"Switching to dark theme.","entities":{"theme":"dark"},"confidence":0.85}

User: "put a video panel on my left"
→ {"actionId":"create_video_panel","category":"3d_creation","response":"Placing a video panel to your left.","entities":{"placement":"left"},"confidence":0.9}

User: "delete the red text" (scene has obj id=t_42 type=text "Warning")
→ {"actionId":"delete_object","category":"object_manipulation","response":"Deleting the Warning text panel.","entities":{"target":"t_42"},"confidence":0.8}

User: "thanks!"
→ {"actionId":null,"category":"general_assistance","response":"You're welcome!","entities":{},"confidence":0.9}

RESPONSE FORMAT (strict JSON, no markdown):
{
  "actionId": "action_id_from_registry_or_null",
  "category": "task_category_or_general_assistance",
  "response": "Your natural conversational response to the user",
  "entities": { "key": "value" },
  "confidence": 0.0-1.0
}

RULES:
- actionId must be an exact ID from the registry, or null for conversational responses.
- Keep responses concise and friendly - users may be in VR with limited text visibility.
- When setting properties, extract the property key and value into entities.
- For navigation, extract the scene name into entities.sceneName.
- confidence should reflect how certain you are about the action (0.5+ to execute).
- Output ONLY the JSON object, no other text.`;
}

// ─── Context Formatter ───────────────────────────────────────────────────

function formatContext(ctx: ApplicationContext): string {
  const parts: string[] = [];
  if (ctx.workspaceName) parts.push(`Workspace: "${ctx.workspaceName}"`);
  if (ctx.currentSceneName) parts.push(`Current scene: "${ctx.currentSceneName}"`);

  if (ctx.availableScenes?.length) {
    const list = ctx.availableScenes
      .slice(0, 20)
      .map(s => `${s.index}:"${s.name}"`)
      .join(', ');
    parts.push(`Scenes (${ctx.availableScenes.length}): [${list}]`);
  }

  if (ctx.sceneObjects?.length) {
    const list = ctx.sceneObjects
      .slice(0, 30)
      .map(o => `${o.id}=${o.type}("${o.name}"${o.summary ? `, ${o.summary}` : ''})`)
      .join('; ');
    parts.push(`Scene objects (${ctx.sceneObjects.length}): ${list}`);
  } else {
    parts.push('Scene objects: (none)');
  }

  if (ctx.selectedObjectId) parts.push(`Selected: ${ctx.selectedObjectId}`);
  else if (ctx.selectedAssets?.length) parts.push(`Selected: ${ctx.selectedAssets.join(', ')}`);

  if (ctx.activeTools?.length) parts.push(`Active tools: ${ctx.activeTools.join(', ')}`);
  if (ctx.cameraPosition) parts.push(`Camera: (${ctx.cameraPosition.x.toFixed(1)}, ${ctx.cameraPosition.y.toFixed(1)}, ${ctx.cameraPosition.z.toFixed(1)})`);

  return parts.length > 0 ? `[App State]\n${parts.join('\n')}` : '';
}

// ─── LLM API Call ────────────────────────────────────────────────────────

async function callLLM(
  config: LLMConfig,
  systemPrompt: string,
  messages: Array<{ role: string; content: string }>,
): Promise<string> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 15000); // 15s timeout

  try {
    const response = await fetch(config.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        model: config.model,
        messages: [
          { role: 'system', content: systemPrompt },
          ...messages,
        ],
        stream: false,
        format: 'json',
        options: {
          temperature: config.temperature,
          num_predict: config.maxTokens,
        },
      }),
    });

    if (!response.ok) {
      return '';
    }

    const payload = (await response.json()) as { message?: { content?: string } };
    return payload.message?.content?.trim() || '';
  } catch {
    return '';
  } finally {
    clearTimeout(timeoutId);
  }
}

// ─── Response Parser ─────────────────────────────────────────────────────

function parseLLMResponse(raw: string): LLMActionResponse | null {
  if (!raw) return null;

  try {
    // Strip markdown fences if present
    const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    const parsed = JSON.parse(cleaned) as LLMActionResponse;

    // Validate required fields
    if (typeof parsed.response !== 'string') return null;
    if (typeof parsed.confidence !== 'number') parsed.confidence = 0.7;
    if (!parsed.entities || typeof parsed.entities !== 'object') parsed.entities = {};
    if (!parsed.category) parsed.category = 'general_assistance';

    return parsed;
  } catch {
    // If the LLM returned conversational text instead of JSON, wrap it
    if (raw.length > 0 && !raw.startsWith('{')) {
      return {
        actionId: null,
        category: 'general_assistance',
        response: raw,
        entities: {},
        confidence: 0.5,
      };
    }
    return null;
  }
}

// ─── Main Parser ─────────────────────────────────────────────────────────

export class LLMIntentParser {
  private config: LLMConfig;
  private systemPrompt: string;
  private available: boolean | null = null; // null = not yet checked

  constructor(
    config: LLMConfig,
    actionRegistry: Array<{
      id: string;
      category: AITaskType;
      description: string;
      entities?: string[];
    }>,
  ) {
    this.config = config;
    const specs = buildActionSpecs(actionRegistry);
    this.systemPrompt = buildSystemPrompt(specs);
  }

  /**
   * Check if the LLM endpoint is reachable.
   * Result is cached after the first successful/failed check.
   */
  async isAvailable(): Promise<boolean> {
    if (this.available !== null) return this.available;

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 5000);

      // Ollama exposes a simple GET endpoint for health checks
      const baseUrl = this.config.endpoint.replace(/\/api\/.*$/, '');
      const response = await fetch(baseUrl, {
        method: 'GET',
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      this.available = response.ok;
    } catch {
      this.available = false;
    }

    return this.available;
  }

  /** Reset the availability cache (e.g. when user changes endpoint). */
  resetAvailability(): void {
    this.available = null;
  }

  /**
   * Parse a user message into a structured task using the LLM.
   */
  async parse(
    userMessage: string,
    conversationHistory: Array<{ role: string; content: string }>,
    appContext: ApplicationContext,
  ): Promise<LLMIntentResult> {
    // Quick availability check
    const isUp = await this.isAvailable();
    if (!isUp) {
      return { task: null, response: '', success: false };
    }

    // Build message list with context
    const contextStr = formatContext(appContext);
    const messages = conversationHistory.map(m => ({
      role: m.role,
      content: m.content,
    }));

    // Inject context into the latest user message
    const augmentedMessage = contextStr
      ? `${contextStr}\n\nUser: ${userMessage}`
      : userMessage;
    messages.push({ role: 'user', content: augmentedMessage });

    // Call the LLM
    const rawResponse = await callLLM(this.config, this.systemPrompt, messages);
    const parsed = parseLLMResponse(rawResponse);

    if (!parsed) {
      return { task: null, response: '', success: false };
    }

    // If no action or low confidence, return just the response
    if (!parsed.actionId || parsed.confidence < 0.5) {
      return {
        task: null,
        response: parsed.response,
        success: true,
      };
    }

    // Build an AITask from the LLM's decision
    const task: AITask = {
      type: parsed.category as AITaskType,
      description: userMessage,
      parameters: {
        ...parsed.entities,
        actionId: parsed.actionId,
      },
      confidence: Math.min(100, parsed.confidence * 100),
      executed: false,
    };

    return {
      task,
      response: parsed.response,
      success: true,
    };
  }

  /**
   * Tool-calling chat for the agent loop. Sends `messages` + tool schemas to
   * the LLM and returns either text content or a list of tool calls the LLM
   * wants executed.
   *
   * Compatible with Ollama 0.4+ /api/chat tool-calling shape:
   *   { message: { content, tool_calls: [{ function: { name, arguments } }] } }
   */
  async chatWithTools(
    messages: LLMChatMessage[],
    tools: ReturnType<typeof buildToolSchemas>,
    signal?: AbortSignal,
  ): Promise<LLMChatResult> {
    const controller = new AbortController();
    const onAbort = (): void => controller.abort();
    if (signal) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    const timeoutId = setTimeout(() => controller.abort(), 30000);

    try {
      const response = await fetch(this.config.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          model: this.config.model,
          messages,
          tools,
          stream: false,
          options: {
            temperature: this.config.temperature,
            num_predict: this.config.maxTokens,
          },
        }),
      });

      if (!response.ok) {
        return { content: '', toolCalls: [] };
      }

      const payload = (await response.json()) as {
        message?: {
          content?: string;
          tool_calls?: Array<{ id?: string; function?: { name?: string; arguments?: any } }>;
        };
      };

      const msg = payload.message ?? {};
      const rawCalls = msg.tool_calls ?? [];
      const toolCalls: LLMToolCall[] = rawCalls
        .filter(c => c.function?.name)
        .map((c, i) => {
          let args: Record<string, any> = {};
          const a = c.function?.arguments;
          if (a && typeof a === 'object') args = a as Record<string, any>;
          else if (typeof a === 'string') {
            try { args = JSON.parse(a); } catch { args = {}; }
          }
          return {
            id: c.id ?? `call_${Date.now()}_${i}`,
            name: c.function!.name!,
            arguments: args,
          };
        });

      return { content: (msg.content ?? '').trim(), toolCalls };
    } catch {
      return { content: '', toolCalls: [] };
    } finally {
      clearTimeout(timeoutId);
      if (signal) signal.removeEventListener('abort', onAbort);
    }
  }
}
