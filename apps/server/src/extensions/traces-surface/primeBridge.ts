// oxlint-disable effecttsgo/global-fetch -- optional HTTP transport boundary, with redirects refused and byte budgets.
import { type PrimeRunsPage, type PrimeTracesPage } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { forkExtensions } from "../forkExtensions.ts";
import { record } from "./traceRows.ts";

export interface PrimeConfiguration {
  readonly apiKey?: string | undefined;
  readonly endpoint?: string | undefined;
  readonly teamId?: string | undefined;
}

export const primeEnabled = () => process.env.T3_FORK_TRACES_PRIME_ENABLED === "on";
export const allowedPrimeRuns = () =>
  (process.env.T3_FORK_TRACES_PRIME_ALLOWED_RUNS ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter((id) => /^[A-Za-z0-9_-]{1,128}$/.test(id))
    .slice(0, 128);

const setup =
  "The host must enable T3_FORK_TRACES_PRIME_ENABLED=on, set T3_FORK_TRACES_PRIME_ALLOWED_RUNS and PRIME_API_KEY, and grant orchestration access. Local traces remain available.";
const unavailable =
  "Prime Traces could not be read. Check read permission, endpoint, and account enablement.";
const invalidCursor = "Invalid Prime cursor.";
const runsPerPage = 4;
const maxBytes = 2 * 1024 * 1024;

export class PrimeTransport extends Context.Service<
  PrimeTransport,
  {
    readonly get: (
      url: URL,
      headers: Readonly<Record<string, string>>,
      signal: AbortSignal,
    ) => Promise<unknown>;
  }
>()("t3/extensions/traces-surface/primeBridge/PrimeTransport") {}

export const transportLayer = Layer.succeed(PrimeTransport, {
  get: async (url, headers, signal) => {
    const response = await fetch(url, {
      headers,
      signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
      redirect: "error",
    });
    if (!response.ok || !response.body) throw new Error("Prime read unavailable");
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        size += chunk.value.byteLength;
        if (size > maxBytes) throw new Error("Prime response exceeds read budget");
        chunks.push(chunk.value);
      }
    } finally {
      await reader.cancel();
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  },
});

export class PrimeBridge extends Context.Service<
  PrimeBridge,
  {
    readonly configured: () => boolean;
    readonly runs: (cursor?: string) => Effect.Effect<PrimeRunsPage>;
    readonly traces: (runId: string, cursor?: string) => Effect.Effect<PrimeTracesPage>;
  }
>()("t3/extensions/traces-surface/primeBridge") {}

function endpoint(config: PrimeConfiguration): URL | null {
  if (!config.apiKey) return null;
  try {
    const url = new URL(config.endpoint ?? "https://api.primeintellect.ai");
    return url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      url.pathname === "/"
      ? url
      : null;
  } catch {
    return null;
  }
}

export const layer = (
  configuration: () => PrimeConfiguration = () => ({
    apiKey: process.env.PRIME_API_KEY,
    endpoint: process.env.PRIME_TRACES_ENDPOINT,
    teamId: process.env.PRIME_TEAM_ID,
  }),
) =>
  Layer.effect(
    PrimeBridge,
    Effect.gen(function* () {
      const transport = yield* PrimeTransport;
      const configured = () =>
        forkExtensions().tracesSurfaceEnabled &&
        primeEnabled() &&
        allowedPrimeRuns().length > 0 &&
        endpoint(configuration()) !== null;
      const read = Effect.fn("PrimeBridge.read")(function* (
        runId: string,
        kind: "run" | "traces",
        cursor?: string,
      ) {
        const config = configuration();
        const base = endpoint(config);
        if (!configured() || !base || !allowedPrimeRuns().includes(runId))
          return yield* Effect.fail(setup);
        const url = new URL(
          kind === "run" ? "/api/v1/runs/" + encodeURIComponent(runId) : "/api/v1/traces",
          base,
        );
        if (kind === "traces") {
          url.searchParams.set("limit", "50");
          url.searchParams.set("run_id", runId);
          if (cursor) url.searchParams.set("cursor", cursor);
        }
        const headers: Record<string, string> = { Authorization: `Bearer ${config.apiKey}` };
        if (config.teamId) headers["X-Prime-Team-ID"] = config.teamId;
        return yield* Effect.tryPromise({
          try: async (signal) => record(await transport.get(url, headers, signal)),
          catch: () => unavailable,
        });
      });

      const runSummary = Effect.fn("PrimeBridge.runSummary")(function* (runId: string) {
        const row = yield* read(runId, "run");
        if (
          row.run_id !== runId ||
          typeof row.trace_count !== "number" ||
          !Number.isSafeInteger(row.trace_count) ||
          row.trace_count < 0
        )
          return yield* Effect.fail(unavailable);
        return {
          runId,
          traceCount: row.trace_count,
          models: Array.isArray(row.model_ids)
            ? row.model_ids
                .filter((model): model is string => typeof model === "string")
                .slice(0, 20)
            : [],
          asOf: typeof row.last_trace_created_at === "string" ? row.last_trace_created_at : null,
        };
      });

      return PrimeBridge.of({
        configured,
        runs: Effect.fn("PrimeBridge.runs")(function* (cursor) {
          const empty = { primeConfigured: configured(), items: [], nextCursor: null };
          if (!empty.primeConfigured) return { ...empty, diagnostic: setup };
          // Prime's run list cannot filter by ID. Page through the host allowlist instead.
          const ids = [...new Set(allowedPrimeRuns())];
          const offset = cursor === undefined ? 0 : Number(cursor);
          if (
            cursor !== undefined &&
            (!Number.isSafeInteger(offset) ||
              offset <= 0 ||
              offset % runsPerPage !== 0 ||
              offset >= ids.length ||
              String(offset) !== cursor)
          )
            return { ...empty, diagnostic: invalidCursor };
          const batch = ids.slice(offset, offset + runsPerPage);
          const rows = yield* Effect.forEach(
            batch,
            (id) => runSummary(id).pipe(Effect.orElseSucceed(() => null)),
            { concurrency: runsPerPage },
          );
          const items = rows.filter((row) => row !== null);
          const next = offset + runsPerPage;
          return {
            primeConfigured: true,
            items,
            nextCursor: next < ids.length ? String(next) : null,
            diagnostic: items.length === batch.length ? null : unavailable,
          };
        }),
        traces: Effect.fn("PrimeBridge.traces")(function* (runId, cursor) {
          const empty = { primeConfigured: configured(), items: [], nextCursor: null };
          if (!empty.primeConfigured || !allowedPrimeRuns().includes(runId))
            return { ...empty, diagnostic: setup };
          if (cursor !== undefined && (!cursor || cursor.length > 2048))
            return { ...empty, diagnostic: invalidCursor };
          const page = yield* read(runId, "traces", cursor).pipe(Effect.orElseSucceed(() => null));
          if (
            !page ||
            !Array.isArray(page.items) ||
            page.items.length > 50 ||
            !(
              page.next_cursor === null ||
              (typeof page.next_cursor === "string" &&
                page.next_cursor.length > 0 &&
                page.next_cursor.length <= 2048 &&
                page.next_cursor !== cursor)
            )
          )
            return { ...empty, diagnostic: unavailable };
          const items = page.items.flatMap((value) => {
            const row = record(value);
            if (row.run_id !== runId || typeof row.trace_id !== "string" || !row.trace_id)
              return [];
            const snippet = [row.task_id, row.agent_name, record(row.model).id]
              .filter((field): field is string => typeof field === "string" && !!field)
              .join(" · ")
              .slice(0, 240);
            return [
              {
                id: row.trace_id,
                trace_id: row.trace_id,
                as_of: typeof row.created_at === "string" ? row.created_at : null,
                snippet,
                split: null,
                competency: null,
                action: null,
                conflict: null,
                overlay: null,
                reviewRevision: null,
              },
            ];
          });
          return {
            primeConfigured: true,
            items,
            nextCursor: page.next_cursor,
            diagnostic: items.length === page.items.length ? null : unavailable,
          };
        }),
      });
    }),
  );
