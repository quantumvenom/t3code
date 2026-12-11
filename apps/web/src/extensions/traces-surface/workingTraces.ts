import { executeConnectedEnvironmentHttpRequest } from "@t3tools/client-runtime/state/environmentHttpAuth";
import { createEnvironmentQueryAtomFamily } from "@t3tools/client-runtime/state/runtime";
import type { ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { connectionAtomRuntime } from "../../connection/runtime";

const options = { idleTtlMs: 0, staleTimeMs: 0 };
export const resolutionQuery = createEnvironmentQueryAtomFamily(connectionAtomRuntime, {
  ...options,
  label: "fork:traces:resolve",
  execute: Effect.fn("Traces.resolve")((input: { threadId: ThreadId }) =>
    executeConnectedEnvironmentHttpRequest({
      group: "forkTraces",
      method: "POST",
      timeoutMs: 15_000,
      url: (urls) => urls.resolve(),
      request: ({ client, headers }) => client.resolve({ headers, payload: input }),
    }),
  ),
});
export const tracesQuery = createEnvironmentQueryAtomFamily(connectionAtomRuntime, {
  ...options,
  label: "fork:traces:list",
  execute: Effect.fn("Traces.list")(
    (input: { threadId: ThreadId; sourceId: string; cursor?: string }) =>
      executeConnectedEnvironmentHttpRequest({
        group: "forkTraces",
        method: "GET",
        timeoutMs: 15_000,
        url: (urls) =>
          urls.traces({
            params: { sourceId: input.sourceId },
            query: { threadId: input.threadId, ...(input.cursor ? { cursor: input.cursor } : {}) },
          }),
        request: ({ client, headers }) =>
          client.traces({
            headers,
            params: { sourceId: input.sourceId },
            query: { threadId: input.threadId, ...(input.cursor ? { cursor: input.cursor } : {}) },
          }),
      }),
  ),
});
export const traceDetailQuery = createEnvironmentQueryAtomFamily(connectionAtomRuntime, {
  ...options,
  label: "fork:traces:detail",
  execute: Effect.fn("Traces.detail")(
    (input: { threadId: ThreadId; sourceId: string; traceId: string }) =>
      executeConnectedEnvironmentHttpRequest({
        group: "forkTraces",
        method: "GET",
        timeoutMs: 15_000,
        url: (urls) =>
          urls.detail({
            params: { sourceId: input.sourceId, traceId: input.traceId },
            query: { threadId: input.threadId },
          }),
        request: ({ client, headers }) =>
          client.detail({
            headers,
            params: { sourceId: input.sourceId, traceId: input.traceId },
            query: { threadId: input.threadId },
          }),
      }),
  ),
});
export const primeRunsQuery = createEnvironmentQueryAtomFamily(connectionAtomRuntime, {
  ...options,
  label: "fork:traces:prime:runs",
  execute: Effect.fn("Traces.primeRuns")((input: { cursor?: string }) =>
    executeConnectedEnvironmentHttpRequest({
      group: "forkTraces",
      method: "GET",
      timeoutMs: 15_000,
      url: (urls) => urls.primeRuns({ query: input }),
      request: ({ client, headers }) => client.primeRuns({ headers, query: input }),
    }),
  ),
});
export const primeTracesQuery = createEnvironmentQueryAtomFamily(connectionAtomRuntime, {
  ...options,
  label: "fork:traces:prime:traces",
  execute: Effect.fn("Traces.primeTraces")((input: { runId: string; cursor?: string }) =>
    executeConnectedEnvironmentHttpRequest({
      group: "forkTraces",
      method: "GET",
      timeoutMs: 15_000,
      url: (urls) =>
        urls.primeTraces({
          params: { runId: input.runId },
          query: input.cursor ? { cursor: input.cursor } : {},
        }),
      request: ({ client, headers }) =>
        client.primeTraces({
          headers,
          params: { runId: input.runId },
          query: input.cursor ? { cursor: input.cursor } : {},
        }),
    }),
  ),
});
