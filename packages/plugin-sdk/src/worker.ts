import type { Json } from './protocol.js';
import type { Scope, Disposer, Owner } from './scope.js';

export interface PluginIdentity extends Owner {
  readonly pluginId: string;
  readonly version: string;
}

export interface HostClient {
  call(capability: string, operation: string, input?: Json): Promise<Json>;
}

export interface InstanceContext {
  readonly identity: Readonly<PluginIdentity>;
  readonly config: Readonly<Record<string, Json>>;
  readonly host: HostClient;
  readonly signal: AbortSignal;
  readonly scope: Scope;
  readonly log: { info(message: string, fields?: Json): void };
}

export interface InvocationContext extends InstanceContext {
  readonly requestId: string;
  readonly workspaceId?: string;
  readonly signal: AbortSignal;
  progress(value: Json): void;
}

export type Handler = (input: Json, ctx: InvocationContext) => Json | Promise<Json>;
export interface WorkerRegistrar { handle(id: string, handler: Handler): void }
export interface WorkerDefinition {
  readonly apiVersion: '0.1';
  setup(registrar: WorkerRegistrar, ctx: InstanceContext): void | Disposer | Promise<void | Disposer>;
}

export function defineWorker(setup: WorkerDefinition['setup']): WorkerDefinition {
  return Object.freeze({ apiVersion: '0.1', setup });
}

export type ToolDefinitionMap = Record<string, Handler>;

/** 批量注册可被 Agent Loop 调用的工具扩展处理函数 */
export function defineTool(
  tools: ToolDefinitionMap,
  onSetup?: (ctx: InstanceContext) => void | Disposer | Promise<void | Disposer>,
): WorkerDefinition {
  return defineWorker((registrar, ctx) => {
    for (const [id, handler] of Object.entries(tools)) {
      registrar.handle(id, handler);
    }
    return onSetup?.(ctx);
  });
}

/** 模型聊天请求载荷 */
export interface ModelChatRequest {
  messages: Json[];
  model?: string;
  provider?: string;
  tools?: Json[];
  temperature?: number;
  [key: string]: Json | undefined;
}

/** 快速定义一个模型适配器插件 */
export function defineModel(
  chatHandler: (req: ModelChatRequest, ctx: InvocationContext) => Json | Promise<Json>,
  handlerName = 'model.chat',
): WorkerDefinition {
  return defineWorker(({ handle }) => {
    handle(handlerName, (input, ctx) => {
      const req =
        input && typeof input === 'object' && !Array.isArray(input)
          ? (input as ModelChatRequest)
          : { messages: [] };
      return chatHandler(req, ctx);
    });
  });
}

/** 面向可插拔 Agent Loop 插件的运行时上下文 */
export interface AgentLoopContext {
  readonly invocation: InvocationContext;
  readonly prompt: string;
  readonly messages: readonly Json[];
  readonly workspaceId?: string;
  listTools(): Promise<Json[]>;
  callTool(tool: string, input?: Json): Promise<Json>;
  listModels(): Promise<Json[]>;
  chat(request: ModelChatRequest): Promise<Json>;
  emit(type: string, payload?: Json, text?: string): Promise<void>;
  progress(value: Json): void;
}

/** 定义可替换默认执行循环的 Agent Loop 插件 */
export function defineAgentLoop(
  runLoop: (loopCtx: AgentLoopContext) => Json | Promise<Json>,
  handlerName = 'loop.run',
): WorkerDefinition {
  return defineWorker(({ handle }) => {
    handle(handlerName, async (input, ctx) => {
      const obj =
        input && typeof input === 'object' && !Array.isArray(input)
          ? (input as Record<string, Json>)
          : {};
      const prompt = typeof obj.prompt === 'string' ? obj.prompt : '';
      const messages = Array.isArray(obj.messages) ? obj.messages : [];

      const loopCtx: AgentLoopContext = {
        invocation: ctx,
        prompt,
        messages,
        workspaceId: ctx.workspaceId,
        async listTools() {
          const res = (await ctx.host.call('tool.call', 'list', {})) as Record<string, Json>;
          return Array.isArray(res?.tools) ? res.tools : [];
        },
        callTool(tool: string, toolInput: Json = {}) {
          return ctx.host.call('tool.call', 'execute', { tool, input: toolInput });
        },
        async listModels() {
          const res = (await ctx.host.call('model.call', 'list', {})) as Record<string, Json>;
          return Array.isArray(res?.models) ? res.models : [];
        },
        chat(request: ModelChatRequest) {
          return ctx.host.call('model.call', 'chat', request as unknown as Json);
        },
        async emit(type: string, payload: Json = null, text?: string) {
          await ctx.host.call('event.emit', 'publish', {
            type,
            payload,
            ...(text !== undefined ? { text } : {}),
          });
        },
        progress(value: Json) {
          ctx.progress(value);
        },
      };

      return runLoop(loopCtx);
    });
  });
}
