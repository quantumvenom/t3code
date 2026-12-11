import type { TraceDetail, TraceSummary } from "@t3tools/contracts";
import type * as Schema from "effect/Schema";

export const record = (value: unknown): Record<string, Schema.Json> =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, Schema.Json>)
    : {};

const label = (value: unknown): string | null =>
  typeof value === "string"
    ? value.slice(0, 256)
    : typeof value === "boolean" || typeof value === "number"
      ? String(value)
      : null;

export function traceDetail(value: Schema.Json, id: string, provenance: Schema.Json): TraceDetail {
  const row = record(value);
  const meta = record(row.metadata);
  const decision = record(row.decision);
  const task = record(row.task);
  const source =
    row.pre_reply_observations ??
    row.observations ??
    row.messages ??
    row.prompt ??
    row.instruction ??
    null;
  const summary: TraceSummary = {
    overlay: null,
    reviewRevision: null,
    id,
    trace_id: label(row.trace_id ?? row.id) ?? id,
    split: label(row.split ?? meta.split),
    competency: label(row.competency ?? task.competency ?? meta.competency),
    action: label(row.action ?? decision.proposed_action ?? decision.action ?? meta.action),
    conflict:
      label(row.conflict ?? meta.conflict) ??
      (Array.isArray(decision.conflicting_fields)
        ? decision.conflicting_fields
            .map((field) => (typeof field === "string" ? field : JSON.stringify(field)))
            .join(", ")
            .slice(0, 256) || null
        : null),
    as_of: label(row.as_of ?? row.created_at ?? meta.as_of),
    snippet: (typeof source === "string" ? source : JSON.stringify(source)).slice(0, 240),
  };
  return {
    overlay: null,
    reviewRevision: null,
    summary,
    observations: source,
    decision:
      row.decision ??
      row.draft ??
      row.draft_question ??
      row.chosen ??
      row.completion ??
      row.output ??
      null,
    metadata: row.metadata ?? row,
    provenance,
  };
}
