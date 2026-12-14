import * as Schema from "effect/Schema";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiSchema from "effect/http-api/HttpApiSchema";
import { ThreadId } from "../../baseSchemas.ts";
import { captainsEndpoint } from "../captains/contracts.ts";
export * from "../captains/contracts.ts";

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
  cardWrite: Schema.Boolean,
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

export const TraceReviewStatus = Schema.Literals(["pending", "approved", "revise", "rejected"]);
export type TraceReviewStatus = typeof TraceReviewStatus.Type;
const reviewText = Schema.String.check(
  Schema.isMaxLength(8000),
  Schema.isPattern(/^[^\x00-\x1f\x7f]*$/),
);
function safeReviewJson(value: Schema.Json, depth = 0): boolean {
  if (depth > 16) return false;
  if (typeof value === "string") return !/[\x00-\x1f\x7f]/.test(value);
  if (Array.isArray(value)) return value.every((item) => safeReviewJson(item, depth + 1));
  if (value && typeof value === "object")
    return Object.entries(value).every(
      ([key, item]) =>
        !["__proto__", "prototype", "constructor"].includes(key) &&
        !/[\x00-\x1f\x7f]/.test(key) &&
        safeReviewJson(item, depth + 1),
    );
  return true;
}
const reviewDecision = Schema.Json.check(
  Schema.makeFilter((value) => JSON.stringify(value).length <= 16000 && safeReviewJson(value)),
);
export const TraceReviewOverlay = Schema.Struct({
  status: TraceReviewStatus,
  notes: reviewText,
  editedDecision: Schema.NullOr(reviewDecision),
  revisionPrompt: reviewText,
  updatedAt: Schema.String.check(Schema.isMaxLength(32)),
});
export type TraceReviewOverlay = typeof TraceReviewOverlay.Type;
export const TraceReviewState = Schema.Struct({
  overlay: Schema.NullOr(TraceReviewOverlay),
  reviewRevision: Schema.NullOr(Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/))),
});
export type TraceReviewState = typeof TraceReviewState.Type;
const traceReviewSaveFields = Schema.Struct({
  threadId: ThreadId,
  sourceId: Schema.String.check(Schema.isPattern(/^[a-f0-9]{32}$/)),
  cardId: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,2048}$/)),
  expectedRevision: TraceReviewState.fields.reviewRevision,
  status: TraceReviewStatus,
  notes: Schema.optionalKey(reviewText),
  editedDecision: Schema.optionalKey(reviewDecision),
  revisionPrompt: Schema.optionalKey(reviewText),
});
export const TraceReviewSave = Schema.Record(Schema.String, Schema.Json)
  .check(
    Schema.makeFilter(
      (value) =>
        new TextEncoder().encode(JSON.stringify(value)).byteLength <= 40000 &&
        safeReviewJson(value) &&
        Object.keys(value).every((key) =>
          [
            "threadId",
            "sourceId",
            "cardId",
            "expectedRevision",
            "status",
            "notes",
            "editedDecision",
            "revisionPrompt",
          ].includes(key),
        ),
    ),
  )
  .pipe(Schema.decodeTo(traceReviewSaveFields));
export type TraceReviewSave = typeof TraceReviewSave.Type;

export class TraceReviewConflict extends Schema.TaggedError<TraceReviewConflict>()(
  "TraceReviewConflict",
  {
    currentRevision: TraceReviewState.fields.reviewRevision,
    currentOverlay: TraceReviewState.fields.overlay,
  },
) {}

export const TraceSummary = Schema.Struct({
  ...TraceReviewState.fields,
  id: Schema.String,
  trace_id: Schema.String,
  split: Schema.NullOr(Schema.String),
  competency: Schema.NullOr(Schema.String),
  action: Schema.NullOr(Schema.String),
  conflict: Schema.NullOr(Schema.String),
  as_of: Schema.NullOr(Schema.String),
  snippet: Schema.String,
  answerOnly: Schema.optionalKey(Schema.Literal(true)),
});
export type TraceSummary = typeof TraceSummary.Type;
export const TracePage = Schema.Struct({
  items: Schema.Array(TraceSummary),
  nextCursor: Schema.NullOr(Schema.String),
  diagnostic: Schema.NullOr(Schema.String),
});
export type TracePage = typeof TracePage.Type;

export const TraceDetail = Schema.Struct({
  ...TraceReviewState.fields,
  summary: TraceSummary,
  observations: Schema.Json,
  decision: Schema.Json,
  outcome: Schema.Json,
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
  .add(captainsEndpoint)
  .add(
    HttpApiEndpoint.post("saveReview", "/api/extensions/traces/local/review", {
      headers,
      payload: TraceReviewSave,
      success: TraceReviewState,
      error: [...errors, TraceReviewConflict.pipe(HttpApiSchema.status(409))],
    }),
  )
  .add(
    HttpApiEndpoint.get("gates", "/api/extensions/traces/gates", {
      headers,
      success: Schema.Struct({
        tracesSurfaceEnabled: Schema.Boolean,
        promptModifiersEnabled: Schema.Boolean,
        captainsEnabled: Schema.optionalKey(Schema.Boolean),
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
