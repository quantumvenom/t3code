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

const timestamp = (value: unknown): number | null => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(value))
    return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
};
const blindRoles = new Set(["system", "developer", "user", "prompt"]);
const classified = new Set([
  "pre_reply_observations",
  "observations",
  "messages",
  "prompt",
  "instruction",
  "decision",
  "draft",
  "draft_question",
  "metadata",
]);

export function traceDetail(value: Schema.Json, id: string, provenance: Schema.Json): TraceDetail {
  const row = record(value);
  const meta = record(row.metadata);
  const decision = record(row.decision);
  const task = record(row.task);
  const cutoffValue =
    row.as_of ??
    row.cutoff_at ??
    row.cutoff_timestamp ??
    row.cutoff ??
    meta.as_of ??
    meta.cutoff_at ??
    meta.cutoff_timestamp ??
    meta.cutoff;
  const cutoff = timestamp(cutoffValue);
  const before: Schema.Json[] = [];
  const after: Schema.Json[] = [];
  if (Array.isArray(row.messages)) {
    for (const message of row.messages) {
      const entry = record(message);
      const time = timestamp(entry.timestamp ?? entry.created_at ?? entry.time);
      const role = typeof entry.role === "string" ? entry.role.toLowerCase() : "";
      const preCutoff =
        cutoffValue === undefined || (cutoff !== null && time !== null && time <= cutoff);
      (blindRoles.has(role) && preCutoff ? before : after).push(message);
    }
  }
  const source =
    row.pre_reply_observations ??
    row.observations ??
    (Array.isArray(row.messages) ? before : undefined) ??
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
    as_of: label(cutoffValue ?? row.created_at),
    snippet: (typeof source === "string" ? source : JSON.stringify(source)).slice(0, 240),
  };
  return {
    overlay: null,
    reviewRevision: null,
    summary,
    observations: source,
    decision: row.decision ?? row.draft ?? row.draft_question ?? null,
    outcome: {
      ...Object.fromEntries(Object.entries(row).filter(([key]) => !classified.has(key))),
      ...(Array.isArray(row.messages) ? { messages: after } : {}),
    },
    metadata: row.metadata ?? null,
    provenance,
  };
}
