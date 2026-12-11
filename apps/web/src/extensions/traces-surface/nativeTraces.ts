import type {
  OrchestrationV2AppThread,
  OrchestrationV2ConversationMessage,
  OrchestrationV2PendingBackgroundTask,
  OrchestrationV2Run,
  OrchestrationV2Subagent,
  OrchestrationV2ThreadShell,
  ProviderDriverKind,
  ProviderInstanceId,
  ScopedThreadRef,
  ProviderOptionSelection,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

export interface NativeTraceRow {
  readonly id: string;
  readonly parentId: string | null;
  readonly title: string;
  readonly ordinal: number | null;
  readonly kind: "orchestrator" | "fork" | "subagent" | "run";
  readonly roleTag: "orchestrator" | "reviewer" | "subagent" | "fork" | "run";
  readonly origin: "native" | "app_owned" | "provider_native";
  readonly status: string;
  readonly providerInstanceId: ProviderInstanceId | null;
  readonly driver: ProviderDriverKind | null;
  readonly requestedModel: string | null;
  readonly executedModel: string | null;
  readonly options: ReadonlyArray<ProviderOptionSelection>;
  readonly startedAt: string | null;
  readonly completedAt: string | null;
  readonly prompt: string | null;
  readonly result: string | null;
  readonly promptOmitted: boolean;
  readonly resultOmitted: boolean;
  readonly target:
    | (ScopedThreadRef & {
        readonly remote: boolean;
        readonly label: string;
        readonly title: string | null;
      })
    | null;
}

type NativeThread = Pick<
  OrchestrationV2ThreadShell,
  "id" | "title" | "lineage" | "modelSelection" | "status"
>;
type NativeAgent = Pick<
  OrchestrationV2Subagent,
  | "id"
  | "threadId"
  | "runId"
  | "parentNodeId"
  | "origin"
  | "model"
  | "modelSelection"
  | "executedModel"
  | "childThreadId"
  | "remoteChild"
  | "title"
  | "prompt"
  | "result"
  | "promptOmitted"
  | "resultOmitted"
  | "status"
  | "startedAt"
  | "completedAt"
  | "updatedAt"
> & {
  readonly driver?: ProviderDriverKind | undefined;
  readonly providerInstanceId?: ProviderInstanceId | undefined;
  readonly parentTaskId?: string | undefined;
};
type NativeRun = Pick<
  OrchestrationV2Run,
  "id" | "modelSelection" | "status" | "requestedAt" | "startedAt" | "completedAt"
> & {
  readonly ordinal?: number | undefined;
  readonly userMessageId?: OrchestrationV2Run["userMessageId"] | undefined;
  readonly providerInstanceId?: ProviderInstanceId | undefined;
};
type NativeMessage = Pick<OrchestrationV2ConversationMessage, "id" | "runId" | "role" | "text">;
const iso = (date: DateTime.DateTime | null) => (date === null ? null : DateTime.formatIso(date));

const REVIEWER_TITLE_PATTERN = /\breview(?:er)?\b|\baudit(?:or)?\b/iu;
const REVIEWER_PROMPT_PATTERN =
  /^\s*you are (?:the )?(?:independent )?(?:review(?:er)?|audit(?:or)?)\b/iu;

function summarizePromptTitle(text: string | null | undefined): string | null {
  const singleLine = text?.replace(/\s+/gu, " ").trim();
  if (!singleLine) return null;
  return singleLine.length > 140 ? `${singleLine.slice(0, 139).trimEnd()}…` : singleLine;
}

function isReviewerAgent(title: string | null, prompt: string | null): boolean {
  if (title && REVIEWER_TITLE_PATTERN.test(title)) return true;
  if (prompt && REVIEWER_PROMPT_PATTERN.test(prompt)) return true;
  return false;
}

export function nativeTraces(input: {
  readonly threadRef: ScopedThreadRef;
  readonly thread: Pick<
    OrchestrationV2AppThread,
    "id" | "title" | "lineage" | "modelSelection"
  > | null;
  readonly family: ReadonlyArray<NativeThread>;
  readonly runs: ReadonlyArray<NativeRun>;
  readonly subagents: ReadonlyArray<NativeAgent>;
  readonly messages?: ReadonlyArray<NativeMessage>;
  readonly connected: boolean;
  readonly pendingBackgroundTasks?: ReadonlyArray<OrchestrationV2PendingBackgroundTask>;
}): NativeTraceRow[] {
  const rows: NativeTraceRow[] = [];
  const threads = new Map(input.family.map((thread) => [thread.id, thread]));
  const messages = input.messages ?? [];
  const messagesById = new Map(messages.map((message) => [message.id, message]));
  const userMessageByRunId = new Map<string, string>();
  const assistantReplyByRunId = new Map<string, string>();
  for (const message of messages) {
    if (!message.runId) continue;
    const text = message.text.trim();
    if (!text) continue;
    if (message.role === "user" && !userMessageByRunId.has(message.runId)) {
      userMessageByRunId.set(message.runId, text);
    } else if (message.role === "assistant") {
      const previous = assistantReplyByRunId.get(message.runId);
      assistantReplyByRunId.set(message.runId, previous ? `${previous}\n\n${text}` : text);
    }
  }
  const agents = new Map<string, NativeAgent>();
  for (const agent of input.subagents) {
    const previous = agents.get(agent.id);
    if (
      !previous ||
      DateTime.toEpochMillis(agent.updatedAt) >= DateTime.toEpochMillis(previous.updatedAt)
    )
      agents.set(agent.id, agent);
  }
  const delegatedThreads = new Set([...agents.values()].map((agent) => agent.childThreadId));
  const current = input.thread;
  if (current && !threads.has(current.id)) threads.set(current.id, { ...current, status: "idle" });
  for (const thread of threads.values()) {
    if (delegatedThreads.has(thread.id)) continue;
    const kind =
      thread.lineage.relationshipToParent === "fork"
        ? "fork"
        : thread.lineage.relationshipToParent === "subagent"
          ? "subagent"
          : "orchestrator";
    rows.push({
      id: `thread:${thread.id}`,
      parentId:
        thread.lineage.parentThreadId === null ? null : `thread:${thread.lineage.parentThreadId}`,
      title: thread.title,
      ordinal: null,
      kind,
      roleTag: kind === "subagent" && isReviewerAgent(thread.title, null) ? "reviewer" : kind,
      origin: "native",
      status: input.connected ? thread.status : "unavailable",
      providerInstanceId: thread.modelSelection.instanceId,
      driver: null,
      requestedModel: thread.modelSelection.model,
      executedModel: null,
      options: thread.modelSelection.options ?? [],
      startedAt: null,
      completedAt: null,
      prompt: null,
      result: null,
      promptOmitted: false,
      resultOmitted: false,
      target: {
        environmentId: input.threadRef.environmentId,
        threadId: thread.id,
        remote: false,
        label: "",
        title: thread.title,
      },
    });
  }
  for (const run of input.runs) {
    const runPrompt =
      (run.userMessageId ? messagesById.get(run.userMessageId)?.text.trim() : undefined) ||
      userMessageByRunId.get(run.id) ||
      null;
    const runResult = assistantReplyByRunId.get(run.id) ?? null;
    rows.push({
      id: `run:${run.id}`,
      parentId: `thread:${input.threadRef.threadId}`,
      title: summarizePromptTitle(runPrompt) ?? "",
      ordinal: run.ordinal ?? null,
      kind: "run",
      roleTag: "run",
      origin: "native",
      status: run.status,
      providerInstanceId: run.modelSelection.instanceId ?? run.providerInstanceId ?? null,
      driver: null,
      requestedModel: run.modelSelection.model,
      executedModel: null,
      options: run.modelSelection.options ?? [],
      startedAt: iso(run.startedAt ?? run.requestedAt),
      completedAt: iso(run.completedAt),
      prompt: runPrompt,
      result: runResult,
      promptOmitted: false,
      resultOmitted: false,
      target: null,
    });
  }
  const pending = input.pendingBackgroundTasks ?? [];
  const pendingById = new Map(pending.map((task) => [task.taskId, task]));
  const taskIds = new Set([...agents.keys(), ...pendingById.keys()]);
  for (const task of pending) {
    if (agents.has(task.taskId)) continue;
    const title = task.description ?? task.taskId;
    rows.push({
      id: `task:${task.taskId}`,
      parentId:
        task.parentTaskId && task.parentTaskId !== task.taskId && taskIds.has(task.parentTaskId)
          ? `task:${task.parentTaskId}`
          : task.runId
            ? `run:${task.runId}`
            : `thread:${input.threadRef.threadId}`,
      title,
      ordinal: null,
      kind: "subagent",
      roleTag: isReviewerAgent(title, task.command ?? null) ? "reviewer" : "subagent",
      origin: "provider_native",
      status: input.connected ? "running" : "unavailable",
      providerInstanceId: null,
      driver: null,
      requestedModel: null,
      executedModel: null,
      options: [],
      startedAt: null,
      completedAt: null,
      prompt: task.command ?? null,
      result: null,
      promptOmitted: false,
      resultOmitted: false,
      target: null,
    });
  }
  for (const agent of agents.values()) {
    const remote = agent.remoteChild;
    const parent =
      agent.parentTaskId ?? pendingById.get(agent.id)?.parentTaskId ?? agent.parentNodeId;
    const prompt = agent.promptOmitted ? null : agent.prompt;
    const title = agent.title ?? summarizePromptTitle(prompt) ?? agent.id;
    rows.push({
      id: `task:${agent.id}`,
      parentId:
        parent !== agent.id && taskIds.has(parent)
          ? `task:${parent}`
          : agent.runId === null
            ? `thread:${agent.threadId}`
            : `run:${agent.runId}`,
      title,
      ordinal: null,
      kind: "subagent",
      roleTag: isReviewerAgent(agent.title, prompt) ? "reviewer" : "subagent",
      origin: agent.origin,
      status: agent.status,
      providerInstanceId: agent.modelSelection?.instanceId ?? agent.providerInstanceId ?? null,
      driver: agent.driver ?? null,
      requestedModel: agent.modelSelection?.model ?? agent.model,
      executedModel: agent.executedModel ?? null,
      options: agent.modelSelection?.options ?? [],
      startedAt: iso(agent.startedAt),
      completedAt: iso(agent.completedAt),
      prompt,
      result: agent.resultOmitted ? null : agent.result,
      promptOmitted: agent.promptOmitted === true,
      resultOmitted: agent.resultOmitted === true,
      target: remote
        ? {
            environmentId: remote.environmentId,
            threadId: remote.threadId,
            remote: true,
            label: remote.label,
            title: remote.title ?? null,
          }
        : agent.childThreadId
          ? {
              environmentId: input.threadRef.environmentId,
              threadId: agent.childThreadId,
              remote: false,
              label: "",
              title: agent.title,
            }
          : null,
    });
  }
  return rows;
}
