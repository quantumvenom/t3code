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

const ISO_TIMESTAMP =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|([+-])(\d{2}):(\d{2}))$/i;

interface Instant {
  readonly seconds: bigint;
  readonly fraction: string;
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28;
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

function parseInstant(value: unknown): Instant | null {
  if (typeof value !== "string") return null;
  const match = ISO_TIMESTAMP.exec(value);
  if (!match) return null;
  const [, ys, ms, ds, hhs, mms, sss, frac = "", tz = "", sign, oh = "0", om = "0"] = match;
  const year = Number(ys);
  const month = Number(ms);
  const day = Number(ds);
  const hour = Number(hhs);
  const minute = Number(mms);
  const second = Number(sss);
  const offsetHour = Number(oh);
  const offsetMinute = Number(om);
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > daysInMonth(year, month) ||
    hour > 23 ||
    minute > 59 ||
    second > 59 ||
    offsetHour > 23 ||
    offsetMinute > 59
  )
    return null;
  const epochMs = Date.UTC(year, month - 1, day, hour, minute, second);
  if (!Number.isFinite(epochMs)) return null;
  const offsetSeconds =
    tz.toUpperCase() === "Z"
      ? 0n
      : (sign === "+" ? 1n : -1n) * BigInt(offsetHour * 3600 + offsetMinute * 60);
  const seconds = BigInt(Math.trunc(epochMs / 1000)) - offsetSeconds;
  const fraction = frac.replace(/0+$/, "");
  return { seconds, fraction };
}

function instantLte(a: Instant, b: Instant): boolean {
  if (a.seconds !== b.seconds) return a.seconds < b.seconds;
  return a.fraction <= b.fraction;
}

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

function partitionObservations(
  items: ReadonlyArray<Schema.Json>,
  cutoffValue: Schema.Json | undefined,
  cutoff: Instant | null,
  requireCutoff: boolean,
): { readonly before: Schema.Json[]; readonly after: Schema.Json[] } {
  const before: Schema.Json[] = [];
  const after: Schema.Json[] = [];
  for (const item of items) {
    const entry = record(item);
    const hasRole = typeof entry.role === "string";
    const role = hasRole ? (entry.role as string).toLowerCase() : "";
    const rawTime = entry.timestamp ?? entry.created_at ?? entry.time;
    const hasTime = rawTime !== undefined && rawTime !== null;
    const parsedTime = hasTime ? parseInstant(rawTime) : null;
    const roleAllowed = requireCutoff
      ? hasRole && blindRoles.has(role)
      : !hasRole || blindRoles.has(role);
    let timeAllowed: boolean;
    if (requireCutoff) {
      timeAllowed = cutoff !== null && parsedTime !== null && instantLte(parsedTime, cutoff);
    } else if (cutoffValue !== undefined) {
      if (cutoff === null) timeAllowed = false;
      else if (hasTime) timeAllowed = parsedTime !== null && instantLte(parsedTime, cutoff);
      else timeAllowed = !hasRole;
    } else {
      timeAllowed = !hasTime || parsedTime !== null;
    }
    (roleAllowed && timeAllowed ? before : after).push(item);
  }
  return { before, after };
}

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
  const cutoff = parseInstant(cutoffValue);
  const messagesPartition = Array.isArray(row.messages)
    ? partitionObservations(row.messages, cutoffValue, cutoff, true)
    : null;
  const explicitKey =
    row.pre_reply_observations !== undefined
      ? "pre_reply_observations"
      : row.observations !== undefined
        ? "observations"
        : null;
  const explicitRaw = explicitKey ? row[explicitKey] : undefined;
  const explicitPartition = Array.isArray(explicitRaw)
    ? partitionObservations(explicitRaw, cutoffValue, cutoff, false)
    : null;
  const source: Schema.Json =
    (explicitPartition ? explicitPartition.before : explicitRaw) ??
    (messagesPartition ? messagesPartition.before : undefined) ??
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
    // Some training folders also contain answer keys. Never use the answer as preview text.
    ...(source === null && Object.hasOwn(row, "answer") ? { answerOnly: true } : {}),
    snippet:
      source === null
        ? ""
        : (typeof source === "string" ? source : JSON.stringify(source)).slice(0, 240),
  };
  return {
    overlay: null,
    reviewRevision: null,
    summary,
    observations: source,
    decision: row.decision ?? row.draft ?? row.draft_question ?? null,
    outcome: {
      ...Object.fromEntries(Object.entries(row).filter(([key]) => !classified.has(key))),
      ...(explicitKey && explicitPartition && explicitPartition.after.length > 0
        ? { [explicitKey]: explicitPartition.after }
        : {}),
      ...(messagesPartition ? { messages: messagesPartition.after } : {}),
    },
    metadata: row.metadata ?? null,
    provenance,
  };
}
