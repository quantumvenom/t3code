import { describe, expect, it } from "vite-plus/test";
import { EnvironmentId, NodeId, ProviderInstanceId, RunId, ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { nativeTraces } from "./nativeTraces";

const threadId = ThreadId.make("parent");
const environmentId = EnvironmentId.make("local");
const selection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "requested",
  options: [{ id: "reasoningEffort", value: "xhigh" }],
};
const date = DateTime.makeUnsafe("2026-12-10T12:00:00Z");
const input = () =>
  ({
    threadRef: { environmentId, threadId },
    thread: {
      id: threadId,
      title: "Orchestrator",
      lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
      modelSelection: selection,
    },
    family: [],
    runs: [],
    subagents: [],
    connected: true,
  }) satisfies Parameters<typeof nativeTraces>[0];
const agent = () =>
  ({
    id: NodeId.make("task"),
    threadId,
    runId: RunId.make("run"),
    parentNodeId: NodeId.make("root"),
    origin: "app_owned",
    model: "legacy",
    modelSelection: selection,
    executedModel: "executed",
    childThreadId: ThreadId.make("worker"),
    title: "Worker",
    prompt: "Do work",
    result: "Done",
    status: "completed",
    startedAt: date,
    completedAt: date,
    updatedAt: date,
  }) satisfies Parameters<typeof nativeTraces>[0]["subagents"][number];

describe("native orchestration projection", () => {
  it("preserves parent and run links, requested versus executed models, and option identities", () => {
    const rows = nativeTraces({
      ...input(),
      runs: [
        {
          id: RunId.make("run"),
          modelSelection: selection,
          status: "completed",
          requestedAt: date,
          startedAt: date,
          completedAt: date,
        },
      ],
      subagents: [agent()],
    });
    expect(rows.map((row) => [row.id, row.parentId])).toEqual([
      ["thread:parent", null],
      ["run:run", "thread:parent"],
      ["task:task", "run:run"],
    ]);
    expect(rows[2]).toMatchObject({
      origin: "app_owned",
      requestedModel: "requested",
      executedModel: "executed",
      options: selection.options,
      target: { environmentId, threadId: "worker", remote: false },
    });
    expect(rows[1]!.executedModel).toBeNull();
  });

  it("keeps remote and native tasks with no local child and distinguishes compacted content", () => {
    const remote = {
      ...agent(),
      childThreadId: null,
      remoteChild: {
        environmentId: EnvironmentId.make("vps"),
        threadId: ThreadId.make("remote-worker"),
        label: "VPS",
      },
      prompt: "",
      result: null,
      promptOmitted: true as const,
      resultOmitted: true as const,
    };
    const native = {
      ...agent(),
      id: NodeId.make("native"),
      origin: "provider_native" as const,
      childThreadId: null,
      prompt: "",
      result: "",
      modelSelection: undefined,
      executedModel: undefined,
    };
    const rows = nativeTraces({ ...input(), subagents: [remote, native] });
    expect(rows[1]).toMatchObject({
      target: { environmentId: "vps", threadId: "remote-worker", remote: true },
      promptOmitted: true,
      resultOmitted: true,
      prompt: null,
      result: null,
    });
    expect(rows[2]).toMatchObject({
      origin: "provider_native",
      target: null,
      promptOmitted: false,
      resultOmitted: false,
      prompt: "",
      result: "",
    });
  });

  it("deduplicates repeated child activity without losing forks and marks cached families unavailable", () => {
    const worker = ThreadId.make("worker");
    const rows = nativeTraces({
      ...input(),
      family: [
        {
          ...input().thread,
          id: worker,
          title: "Worker",
          lineage: {
            rootThreadId: threadId,
            parentThreadId: threadId,
            relationshipToParent: "subagent",
          },
          status: "completed",
        },
        {
          ...input().thread,
          id: ThreadId.make("fork"),
          lineage: {
            rootThreadId: threadId,
            parentThreadId: threadId,
            relationshipToParent: "fork",
          },
          status: "rolled_back",
        },
      ],
      subagents: [
        { ...agent(), status: "running", updatedAt: DateTime.makeUnsafe("2026-12-10T11:00:00Z") },
        agent(),
      ],
      connected: false,
    });
    expect(rows.filter((row) => row.kind === "subagent")).toHaveLength(1);
    expect(rows.find((row) => row.id === "task:task")?.status).toBe("completed");
    expect(rows.find((row) => row.id === "thread:fork")).toMatchObject({
      kind: "fork",
      parentId: "thread:parent",
      status: "unavailable",
    });
    expect(nativeTraces({ ...input(), thread: null, connected: false })).toEqual([]);
    const nested = nativeTraces({
      ...input(),
      subagents: [agent(), { ...agent(), id: NodeId.make("nested"), parentNodeId: agent().id }],
    });
    expect(nested.find((row) => row.id === "task:nested")?.parentId).toBe("task:task");
    const pending = nativeTraces({
      ...input(),
      subagents: [agent(), { ...agent(), id: NodeId.make("nested"), parentNodeId: agent().id }],
      pendingBackgroundTasks: [
        { kind: "subagent", taskId: "nested", parentTaskId: "task" },
        {
          kind: "command",
          taskId: "background",
          parentTaskId: "nested",
          runId: RunId.make("run"),
          command: "offline task",
        },
        { kind: "background_task", taskId: "nested-task", parentTaskId: "background" },
      ],
    });
    expect(pending.find((row) => row.id === "task:background")?.parentId).toBe("task:nested");
    expect(pending.find((row) => row.id === "task:nested-task")?.parentId).toBe("task:background");
  });
});
