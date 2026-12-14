import {
  AuthFilesystemReadScope,
  AuthTerminalOperateScope,
  CaptainsDenied,
  CaptainsUnavailable,
  AuthFilesystemWriteScope,
  AuthOrchestrationReadScope,
  AuthOrchestrationOperateScope,
  EnvironmentHttpApi,
  TracesAccessDenied,
  TracesUnavailable,
  type ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import { requireEnvironmentScope } from "../../auth/http.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectStore from "../../orchestration-v2/ProjectStore.ts";
import { captainsEnabled, forkExtensions } from "../forkExtensions.ts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Captains from "../captains/CaptainsService.ts";
import { tracesCardWriteEnabled } from "./cardWriteGate.ts";
import * as TracesService from "./TracesService.ts";
import * as PrimeBridge from "./primeBridge.ts";

const enabled = Effect.suspend(() =>
  forkExtensions().tracesSurfaceEnabled
    ? Effect.void
    : Effect.fail(new TracesUnavailable({ reason: "disabled" })),
);
const authorize = requireEnvironmentScope(AuthFilesystemReadScope).pipe(
  Effect.tapError((error) => Effect.logDebug("Traces scope denied", error._tag)),
  Effect.mapError(() => new TracesAccessDenied({})),
  Effect.andThen(enabled),
);
const authorizePrime = Effect.gen(function* () {
  yield* enabled;
  if (!PrimeBridge.primeEnabled()) return yield* new TracesUnavailable({ reason: "disabled" });
  yield* requireEnvironmentScope(AuthOrchestrationOperateScope).pipe(
    Effect.tapError((error) => Effect.logDebug("Traces scope denied", error._tag)),
    Effect.mapError(() => new TracesAccessDenied({})),
  );
  if (PrimeBridge.allowedPrimeRuns().length === 0) return yield* new TracesAccessDenied({});
});
const authorizeCaptains = requireEnvironmentScope(AuthOrchestrationOperateScope).pipe(
  Effect.andThen(requireEnvironmentScope(AuthTerminalOperateScope)),
  Effect.andThen(requireEnvironmentScope(AuthFilesystemReadScope)),
  Effect.tapError((error) => Effect.logDebug("Captains scope denied", error._tag)),
  Effect.mapError(() => new CaptainsDenied({})),
);

export const layer = HttpApiBuilder.group(
  EnvironmentHttpApi,
  "forkTraces",
  Effect.fnUntraced(function* (handlers) {
    const traces = yield* TracesService.TracesService;
    const captains = yield* Captains.CaptainsService;
    const platform = yield* HostProcess.Platform;
    const prime = yield* PrimeBridge.PrimeBridge;
    const threads = yield* ThreadManagementService.ThreadManagementService;
    const projects = yield* ProjectStore.ProjectStoreV2;
    const workspace = Effect.fn("TracesHttp.workspace")(function* (threadId: ThreadId) {
      yield* authorize;
      yield* requireEnvironmentScope(AuthOrchestrationReadScope).pipe(
        Effect.tapError((error) => Effect.logDebug("Traces scope denied", error._tag)),
        Effect.mapError(() => new TracesAccessDenied({})),
      );
      const shell = yield* threads.getThreadShell(threadId).pipe(
        Effect.tapError((error) => Effect.logDebug("Traces workspace lookup failed", error._tag)),
        Effect.mapError(() => new TracesUnavailable({ reason: "not_found" })),
      );
      if (shell === null) return yield* new TracesUnavailable({ reason: "not_found" });
      const project = yield* projects.get(shell.projectId).pipe(
        Effect.tapError((error) => Effect.logDebug("Traces workspace lookup failed", error._tag)),
        Effect.mapError(() => new TracesUnavailable({ reason: "not_found" })),
      );
      if (Option.isNone(project)) return yield* new TracesUnavailable({ reason: "not_found" });
      return shell.worktreePath ?? project.value.workspaceRoot;
    });
    return handlers
      .handle("gates", () =>
        authorizeCaptains.pipe(
          Effect.map(() => ({ ...forkExtensions(), captainsEnabled: captainsEnabled(platform) })),
          Effect.orElseSucceed(forkExtensions),
        ),
      )
      .handle(
        "captains",
        Effect.fn("CaptainsHttp.execute")(function* ({ payload }) {
          yield* authorizeCaptains;
          if (!captainsEnabled(platform)) return yield* new CaptainsUnavailable({});
          return yield* captains.execute(payload);
        }),
      )
      .handle(
        "capabilities",
        Effect.fn("TracesHttp.capabilities")(function* () {
          yield* authorize;
          const canWrite = yield* requireEnvironmentScope(AuthFilesystemWriteScope).pipe(
            Effect.andThen(requireEnvironmentScope(AuthOrchestrationReadScope)),
            Effect.as(true),
            Effect.orElseSucceed(() => false),
          );
          return {
            tracesEnabled: true,
            workingRead: true,
            primeConfigured: prime.configured(),
            cardWrite: tracesCardWriteEnabled() && canWrite,
            version: 1 as const,
          };
        }),
      )
      .handle(
        "saveReview",
        Effect.fn("TracesHttp.saveReview")(function* ({ payload }) {
          yield* requireEnvironmentScope(AuthFilesystemWriteScope).pipe(
            Effect.tapError((error) => Effect.logDebug("Traces scope denied", error._tag)),
            Effect.mapError(() => new TracesAccessDenied({})),
          );
          if (!tracesCardWriteEnabled())
            return yield* new TracesUnavailable({ reason: "disabled" });
          return yield* traces.saveReview(yield* workspace(payload.threadId), payload);
        }),
      )
      .handle(
        "resolve",
        Effect.fn("TracesHttp.resolve")(function* ({ payload }) {
          return yield* traces.resolve(yield* workspace(payload.threadId));
        }),
      )
      .handle(
        "traces",
        Effect.fn("TracesHttp.traces")(function* ({ params, query }) {
          return yield* traces.list(
            yield* workspace(query.threadId),
            params.sourceId,
            query.cursor,
          );
        }),
      )
      .handle(
        "detail",
        Effect.fn("TracesHttp.detail")(function* ({ params, query }) {
          return yield* traces.detail(
            yield* workspace(query.threadId),
            params.sourceId,
            params.traceId,
          );
        }),
      )
      .handle(
        "primeRuns",
        Effect.fn("TracesHttp.primeRuns")(function* ({ query }) {
          yield* authorizePrime;
          return yield* prime.runs(query.cursor);
        }),
      )
      .handle(
        "primeTraces",
        Effect.fn("TracesHttp.primeTraces")(function* ({ params, query }) {
          yield* authorizePrime;
          if (!PrimeBridge.allowedPrimeRuns().includes(params.runId))
            return yield* new TracesAccessDenied({});
          return yield* prime.traces(params.runId, query.cursor);
        }),
      );
  }),
).pipe(
  Layer.provide(TracesService.layer),
  Layer.provide(Captains.layer),
  Layer.provide(PrimeBridge.layer().pipe(Layer.provide(PrimeBridge.transportLayer))),
);
