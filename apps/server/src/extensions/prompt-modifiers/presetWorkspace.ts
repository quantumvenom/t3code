import type { ThreadId, OrchestrationV2AppThread } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { ProjectionStoreV2 } from "../../orchestration-v2/ProjectionStore.ts";
import { ProjectStoreV2 } from "../../orchestration-v2/ProjectStore.ts";

export const makePresetWorkspace = Effect.gen(function* () {
  const capturedProjections = yield* Effect.serviceOption(ProjectionStoreV2);
  const capturedProjects = yield* Effect.serviceOption(ProjectStoreV2);
  return Effect.fn("ForkPresets.workspace")(function* (
    threadId?: ThreadId,
    currentThread?: Pick<OrchestrationV2AppThread, "projectId" | "worktreePath">,
  ) {
    if (currentThread?.worktreePath) return currentThread.worktreePath;
    if (!threadId && !currentThread) return undefined;
    let thread = currentThread;
    if (!thread) {
      const projections = Option.isSome(capturedProjections)
        ? capturedProjections
        : yield* Effect.serviceOption(ProjectionStoreV2);
      if (Option.isNone(projections)) return undefined;
      thread = yield* projections.value.getThread(threadId!).pipe(Effect.orDie);
    }
    if (thread.worktreePath) return thread.worktreePath;
    const projects = Option.isSome(capturedProjects)
      ? capturedProjects
      : yield* Effect.serviceOption(ProjectStoreV2);
    if (Option.isNone(projects)) return undefined;
    const project = yield* projects.value.get(thread.projectId).pipe(Effect.orDie);
    return Option.isSome(project) ? project.value.workspaceRoot : undefined;
  });
});

export const presetWorkspace = Effect.fn("ForkPresets.workspace")(function* (
  threadId?: ThreadId,
  currentThread?: Pick<OrchestrationV2AppThread, "projectId" | "worktreePath">,
) {
  const resolve = yield* makePresetWorkspace;
  return yield* resolve(threadId, currentThread);
});
