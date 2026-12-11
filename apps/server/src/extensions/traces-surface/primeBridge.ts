// @effect-diagnostics globalFetch:off - optional HTTP transport boundary, with redirects refused and byte budgets.
import { type PrimeRunsPage, type PrimeTracesPage } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Schema from "effect/Schema";
import { forkExtensions } from "../forkExtensions.ts";
import { record, traceDetail } from "./traceRows.ts";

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
        kind: "runs" | "traces",
        runId?: string,
        cursor?: string,
      ) {
        if (!configured() || (runId !== undefined && !allowedPrimeRuns().includes(runId)))
          return { items: [], next_cursor: null, diagnostic: setup };
        const config = configuration();
        const base = endpoint(config);
        if (!base) return { items: [], next_cursor: null, diagnostic: setup };
        if (cursor && cursor.length > 2048)
          return { items: [], next_cursor: null, diagnostic: "Invalid Prime cursor." };
        const url = new URL(`/api/v1/${kind}`, base);
        url.searchParams.set("limit", "50");
        if (runId) url.searchParams.set("run_id", runId);
        else url.searchParams.set("run_ids", allowedPrimeRuns().join(","));
        if (cursor) url.searchParams.set("cursor", cursor);
        const headers: Record<string, string> = { Authorization: `Bearer ${config.apiKey}` };
        if (config.teamId) headers["X-Prime-Team-ID"] = config.teamId;
        return yield* Effect.tryPromise({
          try: async (signal) => {
            const result = record(await transport.get(url, headers, signal));
            if (
              !Array.isArray(result.items) ||
              result.items.length > 50 ||
              !(result.next_cursor === null || typeof result.next_cursor === "string")
            )
              throw new Error("Invalid Prime page");
            if (
              result.next_cursor === cursor ||
              (typeof result.next_cursor === "string" && result.next_cursor.length > 2048)
            )
              throw new Error("Non-advancing Prime page");
            return { items: result.items, next_cursor: result.next_cursor, diagnostic: null };
          },
          catch: () =>
            "Prime Traces could not be read. Check read permission, endpoint, and account enablement.",
        }).pipe(
          Effect.catch((diagnostic) =>
            Effect.succeed({ items: [] as Schema.Json[], next_cursor: null, diagnostic }),
          ),
        );
      });
      return PrimeBridge.of({
        configured,
        runs: Effect.fn("PrimeBridge.runs")(function* (cursor) {
          const page = yield* read("runs", undefined, cursor);
          return {
            primeConfigured: configured(),
            items: page.items.flatMap((value) => {
              const row = record(value);
              if (
                typeof row.run_id !== "string" ||
                !allowedPrimeRuns().includes(row.run_id) ||
                !/^[A-Za-z0-9_-]{1,128}$/.test(row.run_id) ||
                typeof row.trace_count !== "number"
              )
                return [];
              return [
                {
                  runId: row.run_id,
                  traceCount: row.trace_count,
                  models: Array.isArray(row.model_ids)
                    ? row.model_ids
                        .filter((model): model is string => typeof model === "string")
                        .slice(0, 20)
                    : [],
                  asOf:
                    typeof row.last_trace_created_at === "string"
                      ? row.last_trace_created_at
                      : null,
                },
              ];
            }),
            nextCursor: page.next_cursor,
            diagnostic: page.diagnostic,
          };
        }),
        traces: Effect.fn("PrimeBridge.traces")(function* (runId, cursor) {
          const page = yield* read("traces", runId, cursor);
          return {
            primeConfigured: configured(),
            items: page.items.flatMap((value) => {
              const row = record(value);
              return typeof row.trace_id === "string"
                ? [traceDetail(value, row.trace_id, null).summary]
                : [];
            }),
            nextCursor: page.next_cursor,
            diagnostic: page.diagnostic,
          };
        }),
      });
    }),
  );
