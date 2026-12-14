import { EventId, ProjectId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";

export const addProject = Effect.fn("Extensions.addProject")(function* (
  projectId: ProjectId,
  workspaceRoot: string,
  sequence = 1,
) {
  const projects = yield* ProjectStore.ProjectStoreV2;
  const at = "2026-12-01T00:00:00Z";
  yield* projects.apply({
    sequence,
    eventId: EventId.make("create-" + projectId),
    aggregateKind: "project",
    aggregateId: projectId,
    occurredAt: at,
    commandId: null,
    causationEventId: null,
    correlationId: null,
    metadata: {},
    type: "project.created",
    payload: {
      projectId,
      title: projectId,
      workspaceRoot,
      defaultModelSelection: null,
      scripts: [],
      createdAt: at,
      updatedAt: at,
    },
  });
});
