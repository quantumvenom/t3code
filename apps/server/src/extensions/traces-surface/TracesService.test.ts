// @effect-diagnostics nodeBuiltinImport:off - real temporary filesystem fixtures and boundary transport fakes.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeOS from "node:os";
import { describe, expect, vi } from "vite-plus/test";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TracesService from "./TracesService.ts";
import * as PrimeBridge from "./primeBridge.ts";

const fixture = Effect.acquireRelease(
  Effect.promise(async () => {
    const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-traces-"));
    await NodeFSP.mkdir(NodePath.join(root, ".t3"));
    await NodeFSP.mkdir(NodePath.join(root, "curated"));
    await NodeFSP.writeFile(
      NodePath.join(root, ".t3/trace-pointers.json"),
      JSON.stringify({
        version: 1,
        active: "procurement",
        datasets: { procurement: { root: "./curated", prime_run_id: "run_test" } },
      }),
    );
    return root;
  }),
  (root) => Effect.promise(() => NodeFSP.rm(root, { recursive: true, force: true })),
);

const service = <A, E>(
  run: (traces: TracesService.TracesService["Service"]) => Effect.Effect<A, E>,
) => Effect.flatMap(TracesService.TracesService, run).pipe(Effect.provide(TracesService.layer));
const write = (file: string, text: string) => Effect.promise(() => NodeFSP.writeFile(file, text));
const read = (file: string) => Effect.promise(() => NodeFSP.readFile(file, "utf8"));

describe("working trace read boundary", () => {
  it.effect(
    "resolves sources, pages duplicate IDs, and inspects procurement and SFT/DPO without writing",
    () =>
      Effect.gen(function* () {
        const workspace = yield* fixture;
        const file = NodePath.join(workspace, "curated/cards.jsonl");
        const rows = Array.from({ length: 53 }, (_, index) =>
          index === 0
            ? {
                schema: "procurement_decision/1",
                trace_id: "same",
                split: "train",
                competency: "quote",
                action: "ask",
                conflict: true,
                pre_reply_observations: [{ quote: "Vendor said 3 weeks" }],
                draft_question: "Confirm lead time?",
                metadata: { authority: "review", execution_status: "draft" },
              }
            : {
                trace_id: "same",
                messages: [{ role: "user", content: `Question ${index}` }],
                chosen: "Accepted",
                rejected: "Rejected",
                split: "validation",
              },
        );
        const bytes = rows.map((row) => JSON.stringify(row)).join("\n") + "\n{malformed tail";
        yield* write(file, bytes);
        const before = yield* Effect.promise(() => NodeFSP.readdir(workspace, { recursive: true }));
        const resolution = yield* service((traces) => traces.resolve(workspace));
        expect(resolution).toMatchObject({
          active: "procurement",
          status: "ready",
          sources: [{ name: "procurement", status: "ready", primeRunId: "run_test" }],
        });
        expect(JSON.stringify(resolution)).not.toContain(workspace);
        const sourceId = resolution.sources[0]!.sourceId;
        const first = yield* service((traces) => traces.list(workspace, sourceId));
        expect(first.items).toHaveLength(50);
        expect(new Set(first.items.map((row) => row.id)).size).toBe(50);
        expect(first.items[0]).toMatchObject({
          trace_id: "same",
          split: "train",
          competency: "quote",
          action: "ask",
          conflict: "true",
        });
        const detail = yield* service((traces) =>
          traces.detail(workspace, sourceId, first.items[0]!.id),
        );
        expect(detail.observations).toEqual([{ quote: "Vendor said 3 weeks" }]);
        expect(detail.decision).toBe("Confirm lead time?");
        const second = yield* service((traces) =>
          traces.list(workspace, sourceId, first.nextCursor!),
        );
        expect(second.items).toHaveLength(3);
        expect(second.nextCursor).toBeNull();
        expect(second.diagnostic).toContain("Malformed");
        expect(yield* read(file)).toBe(bytes);
        expect(
          yield* Effect.promise(() => NodeFSP.readdir(workspace, { recursive: true })),
        ).toEqual(before);
      }),
  );

  it.effect("rejects traversal, forged paths, escaping junctions, and stale source content", () =>
    Effect.gen(function* () {
      const workspace = yield* fixture;
      const outside = yield* fixture;
      yield* Effect.promise(() =>
        NodeFSP.symlink(outside, NodePath.join(workspace, "escape"), "junction"),
      );
      yield* write(
        NodePath.join(workspace, ".t3/trace-pointers.json"),
        JSON.stringify({
          version: 1,
          active: "escape",
          datasets: {
            escape: { root: "./escape" },
            traversal: { root: "../outside" },
            absolute: { root: NodePath.join(workspace, "curated") },
          },
        }),
      );
      const resolved = yield* service((traces) => traces.resolve(workspace));
      expect(resolved.sources.map((source) => [source.name, source.status])).toEqual([
        ["escape", "forbidden"],
        ["traversal", "forbidden"],
        ["absolute", "ready"],
      ]);
      const source = resolved.sources[2]!.sourceId;
      const forged = Buffer.from(JSON.stringify(["../outside.jsonl", 0, 10, "hash"])).toString(
        "base64url",
      );
      expect(
        yield* Effect.flip(service((traces) => traces.detail(workspace, source, forged))),
      ).toMatchObject({ reason: "invalid_request" });
      const file = NodePath.join(workspace, "curated/train.jsonl");
      yield* write(file, '{"trace_id":"a","prompt":"Original"}\n');
      const page = yield* service((traces) => traces.list(workspace, source));
      yield* write(file, '{"trace_id":"a","prompt":"Replaced"}\n');
      expect(
        yield* Effect.flip(
          service((traces) => traces.detail(workspace, source, page.items[0]!.id)),
        ),
      ).toMatchObject({ reason: "unavailable" });
    }),
  );

  it.effect("preserves invalid registry bytes and bounds oversized and malformed records", () =>
    Effect.gen(function* () {
      const workspace = yield* fixture;
      const pointer = NodePath.join(workspace, ".t3/trace-pointers.json");
      for (const bytes of [
        '{"version":2,"active":null,"datasets":{}}',
        '{"version":1,"version":1,"active":null,"datasets":{}}',
        '{"version":1,"active":"missing","datasets":{}}',
        '{"version":1,"active":null,"datasets":{},"key":"secret"}',
        " ".repeat(TracesService.TRACE_READ_LIMITS.registryBytes + 1),
      ]) {
        yield* write(pointer, bytes);
        expect((yield* service((traces) => traces.resolve(workspace))).status).toBe("invalid");
        expect(yield* read(pointer)).toBe(bytes);
      }
      yield* write(
        pointer,
        '{"version":1,"active":"data","datasets":{"data":{"root":"./curated"}}}',
      );
      yield* write(
        NodePath.join(workspace, "curated/data.jsonl"),
        `${JSON.stringify({ prompt: "x".repeat(70_000) })}\n{bad}\n{"messages":[],"completion":"ok"}`,
      );
      const resolved = yield* service((traces) => traces.resolve(workspace));
      const page = yield* service((traces) =>
        traces.list(workspace, resolved.sources[0]!.sourceId),
      );
      expect(page.items).toHaveLength(1);
      expect(page.diagnostic).toContain("oversized");
    }),
  );

  it.effect("refuses the disabled service before touching a missing workspace", () =>
    Effect.gen(function* () {
      vi.stubEnv("T3_FORK_EXTENSIONS", "off");
      try {
        expect(
          yield* Effect.flip(service((traces) => traces.resolve("not-a-workspace"))),
        ).toMatchObject({ reason: "disabled" });
      } finally {
        vi.unstubAllEnvs();
      }
    }),
  );
});

describe("Prime read bridge", () => {
  it.effect(
    "stays dormant without credentials and binds authenticated read pages to the configured origin",
    () =>
      Effect.gen(function* () {
        const calls: { url: string; headers: Readonly<Record<string, string>> }[] = [];
        const transport = Layer.succeed(PrimeBridge.PrimeTransport, {
          get: async (url, headers) => {
            calls.push({ url: url.toString(), headers });
            return url.pathname === "/api/v1/runs"
              ? {
                  items: [
                    {
                      run_id: "run_test",
                      trace_count: 2,
                      model_ids: ["synthetic"],
                      last_trace_created_at: "2026-12-01T00:00:00Z",
                    },
                  ],
                  next_cursor: "next",
                }
              : {
                  items: [{ trace_id: "trace_test", created_at: "2026-12-01T00:00:00Z" }],
                  next_cursor: null,
                };
          },
        });
        const run = <A>(
          config: PrimeBridge.PrimeConfiguration,
          operation: (bridge: PrimeBridge.PrimeBridge["Service"]) => Effect.Effect<A>,
        ) =>
          Effect.flatMap(PrimeBridge.PrimeBridge, operation).pipe(
            Effect.provide(PrimeBridge.layer(() => config).pipe(Layer.provide(transport))),
          );
        expect(yield* run({}, (bridge) => bridge.runs())).toMatchObject({
          primeConfigured: false,
          items: [],
        });
        expect(calls).toEqual([]);
        const config = {
          apiKey: "synthetic-secret",
          endpoint: "https://prime.example",
          teamId: "synthetic-team",
        };
        const runs = yield* run(config, (bridge) => bridge.runs());
        expect(runs.items[0]).toMatchObject({ runId: "run_test", traceCount: 2 });
        expect(JSON.stringify(runs)).not.toContain(config.apiKey);
        yield* run(config, (bridge) => bridge.traces("run_test", "cursor"));
        expect(calls.map((call) => new URL(call.url).pathname)).toEqual([
          "/api/v1/runs",
          "/api/v1/traces",
        ]);
        expect(new URL(calls[1]!.url).searchParams.get("run_id")).toBe("run_test");
        expect(calls[0]!.headers).toEqual({
          Authorization: "Bearer synthetic-secret",
          "X-Prime-Team-ID": "synthetic-team",
        });
      }),
  );

  it.effect("sanitizes transport failures and refuses insecure endpoints without a request", () =>
    Effect.gen(function* () {
      let calls = 0;
      const transport = Layer.succeed(PrimeBridge.PrimeTransport, {
        get: async () => {
          calls++;
          throw new Error("synthetic-secret https://private.example/?token=secret");
        },
      });
      const run = (endpoint: string) =>
        Effect.flatMap(PrimeBridge.PrimeBridge, (bridge) => bridge.runs()).pipe(
          Effect.provide(
            PrimeBridge.layer(() => ({ apiKey: "synthetic-secret", endpoint })).pipe(
              Layer.provide(transport),
            ),
          ),
        );
      expect((yield* run("http://prime.example")).primeConfigured).toBe(false);
      expect(calls).toBe(0);
      expect(JSON.stringify(yield* run("https://prime.example"))).not.toContain("secret");
      expect(calls).toBe(1);
    }),
  );
});
