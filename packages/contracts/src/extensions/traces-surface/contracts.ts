import * as Schema from "effect/Schema";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import { ThreadId } from "../../baseSchemas.ts";

export const TracePointerRegistry = Schema.Struct({
  version: Schema.Literal(1),
  active: Schema.NullOr(Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,47}$/))),
  datasets: Schema.Record(
    Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,47}$/)),
    Schema.Struct({
      root: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4096)),
      prime_run_id: Schema.optionalKey(
        Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,128}$/)),
      ),
    }),
  ),
});

export const TracesCapabilities = Schema.Struct({
  tracesEnabled: Schema.Boolean,
  workingRead: Schema.Boolean,
  primeConfigured: Schema.Boolean,
  cardWrite: Schema.Literal(false),
  version: Schema.Literal(1),
});
export type TracesCapabilities = typeof TracesCapabilities.Type;

export const TraceSource = Schema.Struct({
  sourceId: Schema.String,
  name: Schema.String,
  status: Schema.Literals(["ready", "unavailable", "forbidden"]),
  primeRunId: Schema.NullOr(Schema.String),
});
export type TraceSource = typeof TraceSource.Type;

export const TraceResolution = Schema.Struct({
  status: Schema.Literals(["ready", "absent", "invalid", "no_selection"]),
  active: Schema.NullOr(Schema.String),
  sources: Schema.Array(TraceSource),
  diagnostic: Schema.NullOr(Schema.String),
});
export type TraceResolution = typeof TraceResolution.Type;

export const TraceSummary = Schema.Struct({
  id: Schema.String,
  trace_id: Schema.String,
  split: Schema.NullOr(Schema.String),
  competency: Schema.NullOr(Schema.String),
  action: Schema.NullOr(Schema.String),
  conflict: Schema.NullOr(Schema.String),
  as_of: Schema.NullOr(Schema.String),
  snippet: Schema.String,
});
export type TraceSummary = typeof TraceSummary.Type;
export const TracePage = Schema.Struct({
  items: Schema.Array(TraceSummary),
  nextCursor: Schema.NullOr(Schema.String),
  diagnostic: Schema.NullOr(Schema.String),
});
export type TracePage = typeof TracePage.Type;

export const TraceDetail = Schema.Struct({
  summary: TraceSummary,
  observations: Schema.Json,
  decision: Schema.Json,
  metadata: Schema.Json,
  provenance: Schema.Json,
});
export type TraceDetail = typeof TraceDetail.Type;

export const PrimeRun = Schema.Struct({
  runId: Schema.String,
  traceCount: Schema.Number,
  models: Schema.Array(Schema.String),
  asOf: Schema.NullOr(Schema.String),
});
export const PrimeRunsPage = Schema.Struct({
  primeConfigured: Schema.Boolean,
  items: Schema.Array(PrimeRun),
  nextCursor: Schema.NullOr(Schema.String),
  diagnostic: Schema.NullOr(Schema.String),
});
export type PrimeRunsPage = typeof PrimeRunsPage.Type;
export const PrimeTracesPage = Schema.Struct({
  ...TracePage.fields,
  primeConfigured: Schema.Boolean,
});
export type PrimeTracesPage = typeof PrimeTracesPage.Type;

export class TracesUnavailable extends Schema.TaggedError<TracesUnavailable>()(
  "TracesUnavailable",
  {
    reason: Schema.Literals(["disabled", "unavailable", "invalid_request", "not_found"]),
  },
) {
  override get message() {
    return "Traces are unavailable. Check the workspace, selection, and extension settings.";
  }
}
export const TracesHttpError = TracesUnavailable.pipe(HttpApiSchema.status(503));
export class TracesAccessDenied extends Schema.TaggedError<TracesAccessDenied>()(
  "TracesAccessDenied",
  {},
) {}
const errors = [TracesHttpError, TracesAccessDenied.pipe(HttpApiSchema.status(403))];

const headers = Schema.Struct({
  authorization: Schema.optionalKey(Schema.String),
  dpop: Schema.optionalKey(Schema.String),
});
const thread = Schema.Struct({
  threadId: ThreadId,
  cursor: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2048))),
});
const sourceParams = Schema.Struct({ sourceId: Schema.String.check(Schema.isMaxLength(128)) });
export const tracesHttpApi = HttpApiGroup.make("forkTraces")
  .add(
    HttpApiEndpoint.get("gates", "/api/extensions/traces/gates", {
      headers,
      success: Schema.Struct({
        tracesSurfaceEnabled: Schema.Boolean,
        promptModifiersEnabled: Schema.Boolean,
      }),
    }),
  )
  .add(
    HttpApiEndpoint.get("capabilities", "/api/extensions/traces/capabilities", {
      headers,
      success: TracesCapabilities,
      error: errors,
    }),
  )
  .add(
    HttpApiEndpoint.post("resolve", "/api/extensions/traces/resolve", {
      headers,
      payload: Schema.Struct({ threadId: ThreadId }),
      success: TraceResolution,
      error: errors,
    }),
  )
  .add(
    HttpApiEndpoint.get("traces", "/api/extensions/traces/sources/:sourceId/traces", {
      headers,
      params: sourceParams,
      query: thread,
      success: TracePage,
      error: errors,
    }),
  )
  .add(
    HttpApiEndpoint.get("detail", "/api/extensions/traces/sources/:sourceId/traces/:traceId", {
      headers,
      params: Schema.Struct({
        ...sourceParams.fields,
        traceId: Schema.String.check(Schema.isMaxLength(2048)),
      }),
      query: thread,
      success: TraceDetail,
      error: errors,
    }),
  )
  .add(
    HttpApiEndpoint.get("primeRuns", "/api/extensions/traces/prime/runs", {
      headers,
      query: Schema.Struct({
        cursor: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2048))),
      }),
      success: PrimeRunsPage,
      error: errors,
    }),
  )
  .add(
    HttpApiEndpoint.get("primeTraces", "/api/extensions/traces/prime/runs/:runId/traces", {
      headers,
      params: Schema.Struct({
        runId: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,128}$/)),
      }),
      query: Schema.Struct({
        cursor: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2048))),
      }),
      success: PrimeTracesPage,
      error: errors,
    }),
  );
