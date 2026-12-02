import type { QuestionDelivery, QuestionDraft, QuestionGroup } from "./questions.ts";
export * from "./questions.ts";
export * from "./images.ts";
import type { ImageData, ImageImport, ImageRef } from "./images.ts";

/** 桌面与服务共用的任务数据；项目为空表示普通对话，每个任务记住自己的服务、模型和思考强度，时间均为 Unix 毫秒。 */
export interface Thread {
  id: string;
  title: string;
  projectPath: string | null;
  providerId: string;
  model: string;
  reasoningEffort: ReasoningEffort;
  permissionMode: PermissionMode;
  permissionLockedAt: number | null;
  createdAt: number;
  updatedAt: number;
}

/** 思考强度；none 表示不启用推理。 */
export type ReasoningEffort = "none" | "low" | "high" | "max";

/** 首次发送后只允许项目内修改与完全访问互换，保持工具声明稳定。 */
export type PermissionMode = "read-only" | "workspace-write" | "full-access";

export function isPermissionMode(value: unknown): value is PermissionMode {
  return value === "read-only" || value === "workspace-write" || value === "full-access";
}

/** 单次待审批调用；id 仅在当前服务连接中有效，不保存长期许可。 */
export interface ToolApproval {
  id: string;
  threadId: string;
  turnId: string;
  toolId: string;
  name: string;
  arguments: string;
  resolvedPath?: string;
}

/** 未单独填写模型容量时，用于上下文占用估算和自动压缩的默认值。 */
export const DEFAULT_CONTEXT_TOKENS = 666_000;

/** 服务提供的一个模型；输入和输出限制由模型服务决定。 */
export interface ModelInfo {
  id: string;
  /** 用户填写的上下文容量；省略时使用 DEFAULT_CONTEXT_TOKENS。 */
  contextTokens?: number;
}

/** 一个模型服务：一组地址和密钥，以及从这个服务加载的模型；密钥单独保存，不在这里。 */
export interface Provider {
  id: string;
  name: string;
  baseURL: string;
  models: ModelInfo[];
}

/** 当前已实现的任务、配置和凭据 RPC；请求 id 由调用方生成，用于对应返回结果。 */
export type RpcRequest =
  | { id: string; method: "image.import"; params: ImageImport }
  | { id: string; method: "image.read"; params: { imageId: string } }
  | { id: string; method: "input.receipts"; params: { threadId?: string; deliveryIds: string[] } }
  | { id: string; method: "question.pending"; params: { threadId: string } }
  | { id: string; method: "question.draft"; params: { questionId: string; draft: QuestionDraft } }
  | { id: string; method: "question.close"; params: { questionId: string } }
  | { id: string; method: "question.submit"; params: { questionId: string; draft: QuestionDraft } }
  | { id: string; method: "turn.list"; params: { threadId: string; afterSequence?: number; limit?: number } }
  | { id: string; method: "turn.read"; params: { turnId: string } }
  | { id: string; method: "turn.inputs"; params: { turnId: string; afterId?: number; limit?: number } }
  | { id: string; method: "turn.attempts"; params: { turnId: string; afterSequence?: number; limit?: number } }
  | { id: string; method: "turn.start"; params: { threadId: string; input: string; images?: ImageRef[]; deliveryId?: string } }
  | { id: string; method: "turn.steer"; params: { turnId: string; input: string; images?: ImageRef[]; deliveryId?: string } }
  | { id: string; method: "turn.resume"; params: { turnId: string } }
  | { id: string; method: "turn.interrupt"; params: { turnId: string } }
  | { id: string; method: "approval.list"; params: { threadId: string } }
  | { id: string; method: "approval.respond"; params: { approvalId: string; allowed: boolean } }
  | { id: string; method: "config.get"; params: Record<string, never> }
  | { id: string; method: "config.set"; params: { config: AppConfig } }
  | { id: string; method: "credentials.status"; params: Record<string, never> }
  | { id: string; method: "credentials.set"; params: { providerId: string; apiKey: string } }
  | { id: string; method: "models.fetch"; params: { providerId: string; baseURL: string; apiKey: string } }
  | { id: string; method: "thread.create"; params: { title: string; projectPath?: string | null; permissionMode?: PermissionMode; autoTitle?: boolean } }
  | { id: string; method: "thread.permission"; params: { threadId: string; permissionMode: PermissionMode } }
  | { id: string; method: "thread.read"; params: { threadId: string } }
  | { id: string; method: "thread.compact"; params: { threadId: string } }
  | { id: string; method: "thread.compaction"; params: { threadId: string } }
  | { id: string; method: "thread.list"; params: { limit?: number; offset?: number } }
  | { id: string; method: "thread.rename"; params: { threadId: string; title: string } }
  | { id: string; method: "thread.delete"; params: { threadId: string } }
  | { id: string; method: "thread.update"; params: { threadId: string; providerId: string; model: string; reasoningEffort: ReasoningEffort } };

/** RPC 错误分类；消息仅描述失败，不回传原始请求。 */
export interface RpcError {
  code: "invalid_request" | "operation_failed";
  message: string;
}

/** 请求返回值；无法识别请求标识时错误响应的 id 为 null。 */
export type RpcResponse =
  | { id: string; success: true; result: RpcResult }
  | { id: string | null; success: false; error: RpcError };

/** 已实现方法的返回数据；凭据只返回哪些服务已配置密钥，不返回原文。 */
export type RpcResult =
  | ImageRef | ImageData
  | CompactionView
  | QuestionGroup | QuestionDelivery
  | Thread | Thread[] | Turn | Turn[] | TurnInput | TurnInput[] | AttemptView[] | AppConfig | string[] | ToolApproval[]
  | { configured: string[] } | { interrupted: boolean } | null;

/** 轮次的结束状态；interrupted 表示旧执行进程退出，区别于用户主动取消。 */
export type TurnFinalStatus = "completed" | "failed" | "cancelled" | "interrupted";

/** 压缩有独立状态，不占用聊天轮次。 */
export interface CompactionView {
  id: number;
  threadId: string;
  status: "stopping" | "running" | "completed" | "failed" | "interrupted";
  error: string | null;
  createdAt: number;
  finishedAt: number | null;
}

/** 一次执行轮次的共享记录；sequence 是任务内的顺序，时间为 Unix 毫秒。 */
export interface Turn {
  id: string;
  threadId: string;
  sequence: number;
  permissionMode: PermissionMode;
  status: "running" | TurnFinalStatus;
  createdAt: number;
  finishedAt: number | null;
  error: string | null;
}

/** 用于显示的文本种类，正文、推理与拒绝信息分别展示。 */
export type TextKind = "text" | "reasoning" | "refusal";

export interface WebSource { url: string; title: string; snippet?: string }

/** 界面文本块；完整内容用于替换增量预览，不再次追加。 */
export interface MessagePart {
  kind: TextKind;
  text: string;
  timing?: TextTiming;
  sources?: WebSource[];
}

/** 单段生成的实测时间；运行中 durationMs 为空，startedAt 为 Unix 毫秒。 */
export interface TextTiming { startedAt: number; durationMs: number | null }

/** 思考时间按输出项和内容位置保存，不修改模型的原始响应。 */
export interface ReasoningTiming extends TextTiming { itemId: string; contentIndex: number }

/** 已保存的用户输入，首条与补充输入都保留原文，id 用于分页和上下文边界。 */
export interface TurnInput {
  /** 消息投递身份跨重试不变，与单次 RPC 请求 id 独立。 */
  deliveryId?: string;
  images?: ImageRef[];
  /** 由服务投影的问答来源；正文保留原始上下文，界面可隐藏机器标识。 */
  questionId?: string;
  id: number;
  turnId: string;
  content: string;
  createdAt: number;
}

/** 一次模型请求的状态，与所属轮次状态区分，例如截断请求属于失败轮次。 */
export type AttemptStatus = "running" | "completed" | "failed" | "incomplete" | "cancelled" | "interrupted";

/** 成功响应的单个展示项；itemId 与实时事件相同，outputIndex 保留原始输出位置。 */
export interface MessageView {
  itemId: string;
  outputIndex: number;
  parts: MessagePart[];
}

/** 模型请求的历史展示；所有状态均可包含已确认完整的消息，不包含原始响应与未确认片段。 */
export interface AttemptView {
  id: string;
  turnId: string;
  sequence: number;
  inputThroughId: number;
  status: AttemptStatus;
  error: string | null;
  createdAt: number;
  finishedAt: number | null;
  messages: MessageView[];
  tools: ToolView[];
  metrics?: ResponseMetrics;
  reasoningTimings?: ReasoningTiming[];
  /** 发出请求前的输入占用估算，与服务商计费用量独立。 */
  estimatedInputTokens?: number;
}

/** 单次模型请求的实测时间和服务端用量；null 表示未采集或服务端未返回，缓存命中包含在输入中。 */
export interface ResponseMetrics {
  firstTokenMs: number | null;
  durationMs: number | null;
  inputTokens: number | null;
  cachedTokens: number | null;
  outputTokens: number | null;
  webToolCalls?: number | null;
}

/** 工具展示记录；结果为空时尚未保存结果，不代表可以重新执行。 */
export interface ToolView {
  hosted?: true;
  /** 本地工具参数仍在生成，仅作实时展示。 */
  inputPending?: true;
  images?: ImageRef[];
  id: string;
  outputIndex: number;
  name: string;
  arguments: string;
  output: string | null;
  running: boolean;
  startedAt?: number | null;
  durationMs?: number | null;
  preview?: ToolOutputPreview;
}

/** 临时输出快照，只用于界面；不能当成已保存的 function_call_output。 */
export interface ToolOutputPreview { output: string; truncated: boolean; partialLine: boolean }

/** 服务推送数据；不向界面传递 SDK 响应对象或模型请求参数。 */
export type TurnNotification =
  | { event: "thread.title"; threadId: string }
  | { event: "compaction.updated"; threadId: string; compaction: CompactionView }
  | { event: "question.updated"; threadId: string; question: QuestionGroup }
  | { event: "turn.notice"; threadId: string; turnId: string; message: string }
  | { event: "approval.requested"; approval: ToolApproval }
  | { event: "approval.resolved"; threadId: string; turnId: string; approvalId: string }
  | { event: "attempt.updated"; threadId: string; turnId: string; attempt: AttemptView }
  | ({ event: "tool.progress"; threadId: string; turnId: string; attemptId: string; toolId: string } & ToolOutputPreview)
  | { event: "turn.started" | "turn.finished"; turn: Turn }
  | { event: "turn.input"; threadId: string; turnId: string; input: TurnInput }
  | { event: "message.delta"; threadId: string; turnId: string; itemId: string; attemptId?: string; outputIndex?: number; contentIndex: number; kind: TextKind; delta: string }
  | { event: "message.timing"; threadId: string; turnId: string; timing: ReasoningTiming }
  | { event: "message.completed"; threadId: string; turnId: string; itemId: string; outputIndex: number; parts: MessagePart[] };

/** 当前服务连接内的顺序事件；seq 从 1 递增，重启后重新计数，不提供断线重放。 */
export type ServerEvent = TurnNotification & { seq: number };

/** 标准输出的一条消息，可通过 event 或 success 字段区分事件和请求应答。 */
export type ServerMessage = RpcResponse | ServerEvent;

/** 桌面与服务共用的普通配置，不包含凭据；providerId、model 与 reasoningEffort 是新任务的默认值。 */
export interface AppConfig {
  providerId: string;
  model: string;
  reasoningEffort: ReasoningEffort;
  providers: Provider[];
  maxAutomaticRetries: number;
  defaultPermissionMode: PermissionMode;
}
