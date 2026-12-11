import type {
  OrchestrationV2AppThread,
  OrchestrationV2PendingBackgroundTask,
  OrchestrationV2Run,
  OrchestrationV2Subagent,
  OrchestrationV2ThreadShell,
  ScopedThreadRef,
  ProviderOptionSelection,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

export interface NativeTraceRow {
  readonly id: string;
  readonly parentId: string | null;
  readonly title: string;
  readonly kind: "orchestrator" | "fork" | "subagent" | "run";
  readonly origin: "native" | "app_owned" | "provider_native";
  readonly status: string;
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
> & { readonly parentTaskId?: string | undefined };
type NativeRun = Pick<
  OrchestrationV2Run,
  "id" | "modelSelection" | "status" | "requestedAt" | "startedAt" | "completedAt"
>;
const iso = (date: DateTime.DateTime | null) => (date === null ? null : DateTime.formatIso(date));

export function nativeTraces(input: {
  readonly threadRef: ScopedThreadRef;
  readonly thread: Pick<
    OrchestrationV2AppThread,
    "id" | "title" | "lineage" | "modelSelection"
  > | null;
  readonly family: ReadonlyArray<NativeThread>;
  readonly runs: ReadonlyArray<NativeRun>;
  readonly subagents: ReadonlyArray<NativeAgent>;
  readonly connected: boolean;
  readonly pendingBackgroundTasks?: ReadonlyArray<OrchestrationV2PendingBackgroundTask>;
}): NativeTraceRow[] {
  const rows: NativeTraceRow[] = [];
  const threads = new Map(input.family.map((thread) => [thread.id, thread]));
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
    rows.push({
      id: `thread:${thread.id}`,
      parentId:
        thread.lineage.parentThreadId === null ? null : `thread:${thread.lineage.parentThreadId}`,
      title: thread.title,
      kind:
        thread.lineage.relationshipToParent === "fork"
          ? "fork"
          : thread.lineage.relationshipToParent === "subagent"
            ? "subagent"
            : "orchestrator",
      origin: "native",
      status: input.connected ? thread.status : "unavailable",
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
  for (const run of input.runs)
    rows.push({
      id: `run:${run.id}`,
      parentId: `thread:${input.threadRef.threadId}`,
      title: run.id,
      kind: "run",
      origin: "native",
      status: run.status,
      requestedModel: run.modelSelection.model,
      executedModel: null,
      options: run.modelSelection.options ?? [],
      startedAt: iso(run.startedAt ?? run.requestedAt),
      completedAt: iso(run.completedAt),
      prompt: null,
      result: null,
      promptOmitted: false,
      resultOmitted: false,
      target: null,
    });
  const pending = input.pendingBackgroundTasks ?? [];
  const pendingById = new Map(pending.map((task) => [task.taskId, task]));
  const taskIds = new Set([...agents.keys(), ...pendingById.keys()]);
  for (const task of pending) {
    if (agents.has(task.taskId)) continue;
    rows.push({
      id: `task:${task.taskId}`,
      parentId:
        task.parentTaskId && task.parentTaskId !== task.taskId && taskIds.has(task.parentTaskId)
          ? `task:${task.parentTaskId}`
          : task.runId
            ? `run:${task.runId}`
            : `thread:${input.threadRef.threadId}`,
      title: task.description ?? task.taskId,
      kind: "subagent",
      origin: "provider_native",
      status: input.connected ? "running" : "unavailable",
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
    rows.push({
      id: `task:${agent.id}`,
      parentId:
        parent !== agent.id && taskIds.has(parent)
          ? `task:${parent}`
          : agent.runId === null
            ? `thread:${agent.threadId}`
            : `run:${agent.runId}`,
      title: agent.title ?? agent.id,
      kind: "subagent",
      origin: agent.origin,
      status: agent.status,
      requestedModel: agent.modelSelection?.model ?? agent.model,
      executedModel: agent.executedModel ?? null,
      options: agent.modelSelection?.options ?? [],
      startedAt: iso(agent.startedAt),
      completedAt: iso(agent.completedAt),
      prompt: agent.promptOmitted ? null : agent.prompt,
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
