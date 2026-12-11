// @effect-diagnostics nodeBuiltinImport:off - real temporary filesystem fixtures and boundary transport fakes.
import * as NodeFSP from "node:fs/promises";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeOS from "node:os";
import * as NodeCrypto from "node:crypto";
import { ThreadId, type TraceReviewSave } from "@t3tools/contracts";
import { describe, expect, vi } from "vite-plus/test";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TracesService from "./TracesService.ts";
import * as PrimeBridge from "./primeBridge.ts";
import { traceDetail } from "./traceRows.ts";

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
const reviewFixture = Effect.gen(function* () {
  const workspace = yield* fixture;
  const file = NodePath.join(workspace, "curated/cards.jsonl");
  const bytes = '{"trace_id":"review-card","prompt":"Before cutoff","decision":{"action":"ask"}}\n';
  yield* write(file, bytes);
  const sourceId = (yield* service((traces) => traces.resolve(workspace))).sources[0]!.sourceId;
  const cardId = (yield* service((traces) => traces.list(workspace, sourceId))).items[0]!.id;
  const payload: TraceReviewSave = {
    threadId: ThreadId.make("review-thread"),
    sourceId,
    cardId,
    expectedRevision: null,
    status: "approved",
    notes: "Confirm evidence",
    editedDecision: { action: "ask_vendor" },
  };
  return { workspace, file, bytes, payload };
});

describe("workspace review overlays", () => {
  it.effect(
    "keeps the independent write gate off by default and lets both kill switches dominate before I/O",
    () =>
      Effect.gen(function* () {
        const { workspace, payload } = yield* reviewFixture;
        yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllEnvs()));
        vi.stubEnv("T3_FORK_TRACES_CARD_WRITE", "off");
        expect(
          yield* Effect.flip(service((traces) => traces.saveReview(workspace, payload))),
        ).toMatchObject({ reason: "disabled" });
        vi.stubEnv("T3_FORK_TRACES_CARD_WRITE", "on");
        for (const flag of ["T3_FORK_EXTENSIONS", "T3_FORK_TRACES_ENABLED"]) {
          vi.stubEnv(flag, "off");
          expect(
            yield* Effect.flip(
              service((traces) => traces.saveReview("missing-workspace", payload)),
            ),
          ).toMatchObject({ reason: "disabled" });
          vi.stubEnv(flag, "on");
        }
        expect(
          yield* Effect.promise(() => NodeFSP.readdir(NodePath.join(workspace, ".t3"))),
        ).toEqual(["trace-pointers.json"]);
      }),
  );
  it.effect(
    "atomically saves, reloads and lists overlays while preserving exact source and pointer bytes",
    () =>
      Effect.gen(function* () {
        const { workspace, file, bytes, payload } = yield* reviewFixture;
        const pointer = NodePath.join(workspace, ".t3/trace-pointers.json");
        const pointerBytes = yield* read(pointer);
        vi.stubEnv("T3_FORK_TRACES_CARD_WRITE", "on");
        yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllEnvs()));
        const saved = yield* service((traces) => traces.saveReview(workspace, payload));
        expect(saved.reviewRevision).toMatch(/^[a-f0-9]{64}$/);
        const directory = NodePath.join(workspace, ".t3/trace-review", payload.sourceId);
        const files = yield* Effect.promise(() => NodeFSP.readdir(directory));
        expect(files).toHaveLength(1);
        expect(files[0]).toMatch(/^[a-f0-9]{64}\.json$/);
        const overlayBytes = yield* read(NodePath.join(directory, files[0]!));
        expect(NodeCrypto.createHash("sha256").update(overlayBytes).digest("hex")).toBe(
          saved.reviewRevision,
        );
        expect(
          (yield* service((traces) => traces.detail(workspace, payload.sourceId, payload.cardId)))
            .summary,
        ).toMatchObject(saved);
        expect(
          (yield* service((traces) => traces.list(workspace, payload.sourceId))).items[0],
        ).toMatchObject(saved);
        expect(yield* read(file)).toBe(bytes);
        expect(yield* read(pointer)).toBe(pointerBytes);
        expect(
          yield* Effect.flip(service((traces) => traces.saveReview(workspace, payload))),
        ).toMatchObject({
          _tag: "TraceReviewConflict",
          currentRevision: saved.reviewRevision,
          currentOverlay: saved.overlay,
        });
        expect(yield* read(NodePath.join(directory, files[0]!))).toBe(overlayBytes);
        const results = yield* Effect.forEach(
          ["revise", "rejected"],
          (status) =>
            service((traces) =>
              traces.saveReview(workspace, {
                ...payload,
                expectedRevision: saved.reviewRevision,
                status: status as "revise" | "rejected",
              }),
            ).pipe(Effect.result),
          { concurrency: "unbounded" },
        );
        expect(results.map((result) => result._tag).sort()).toEqual(["Failure", "Success"]);
      }),
  );
  it.effect("refuses traversal and prototype pollution before creating overlay storage", () =>
    Effect.gen(function* () {
      const { workspace, payload } = yield* reviewFixture;
      vi.stubEnv("T3_FORK_TRACES_CARD_WRITE", "on");
      yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllEnvs()));
      for (const forged of [
        { sourceId: "../outside" },
        { cardId: "../outside" },
        { notes: "bad\u0000text" },
        { notes: "x".repeat(8001) },
        { editedDecision: JSON.parse('{"__proto__":{"polluted":true}}') },
        { editedDecision: { constructor: {} } },
      ]) {
        expect(
          yield* Effect.flip(
            service((traces) => traces.saveReview(workspace, { ...payload, ...forged })),
          ),
        ).toMatchObject({ reason: "invalid_request" });
      }
      expect(yield* Effect.promise(() => NodeFSP.readdir(NodePath.join(workspace, ".t3")))).toEqual(
        ["trace-pointers.json"],
      );
    }),
  );
  it.effect(
    "detects an independent writer between staging and rename without changing its bytes",
    () =>
      Effect.gen(function* () {
        const { workspace, payload } = yield* reviewFixture;
        vi.stubEnv("T3_FORK_TRACES_CARD_WRITE", "on");
        yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllEnvs()));
        const saved = yield* service((traces) => traces.saveReview(workspace, payload));
        const directory = NodePath.join(workspace, ".t3/trace-review", payload.sourceId);
        const target = NodePath.join(
          directory,
          `${NodeCrypto.createHash("sha256").update(payload.cardId).digest("hex")}.json`,
        );
        const competingBytes = JSON.stringify({
          ...saved.overlay,
          status: "rejected",
          notes: "Independent writer",
        });
        const open = NodeFS.promises.open;
        using _restore = { [Symbol.dispose]: NodeModule.syncBuiltinESMExports };
        using _competing = vi
          .spyOn(NodeFS.promises, "open")
          .mockImplementation(async (path, flags, mode) => {
            if (String(path).endsWith(".tmp")) await NodeFSP.writeFile(target, competingBytes);
            return open(path, flags, mode);
          });
        NodeModule.syncBuiltinESMExports();
        expect(
          yield* Effect.flip(
            service((traces) =>
              traces.saveReview(workspace, {
                ...payload,
                expectedRevision: saved.reviewRevision,
                status: "revise",
              }),
            ),
          ),
        ).toMatchObject({
          _tag: "TraceReviewConflict",
          currentOverlay: { status: "rejected", notes: "Independent writer" },
          currentRevision: NodeCrypto.createHash("sha256").update(competingBytes).digest("hex"),
        });
        expect(yield* read(target)).toBe(competingBytes);
        expect(yield* Effect.promise(() => NodeFSP.readdir(directory))).toEqual([
          NodePath.basename(target),
        ]);
      }),
  );
  it.effect(
    "rejects junctions at every overlay component and a linked target without touching the destination",
    () =>
      Effect.gen(function* () {
        vi.stubEnv("T3_FORK_TRACES_CARD_WRITE", "on");
        yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllEnvs()));
        for (const component of [".t3", ".t3/trace-review", "source", "target"]) {
          const { workspace, payload } = yield* reviewFixture;
          const outside = yield* fixture;
          const directory = NodePath.join(workspace, ".t3/trace-review", payload.sourceId);
          if (component === ".t3") {
            yield* Effect.promise(() =>
              NodeFSP.rename(
                NodePath.join(workspace, ".t3"),
                NodePath.join(workspace, "original-control"),
              ),
            );
            yield* Effect.promise(() =>
              NodeFSP.symlink(outside, NodePath.join(workspace, ".t3"), "junction"),
            );
          } else if (component === ".t3/trace-review")
            yield* Effect.promise(() =>
              NodeFSP.symlink(outside, NodePath.join(workspace, component), "junction"),
            );
          else if (component === "source") {
            yield* Effect.promise(() => NodeFSP.mkdir(NodePath.dirname(directory)));
            yield* Effect.promise(() => NodeFSP.symlink(outside, directory, "junction"));
          } else {
            yield* Effect.promise(() => NodeFSP.mkdir(directory, { recursive: true }));
            const target = NodePath.join(
              directory,
              `${NodeCrypto.createHash("sha256").update(payload.cardId).digest("hex")}.json`,
            );
            yield* write(NodePath.join(outside, "protected.json"), "protected");
            yield* Effect.promise(() =>
              NodeFSP.symlink(NodePath.join(outside, "protected.json"), target),
            );
          }
          const before = yield* Effect.promise(() => NodeFSP.readdir(outside, { recursive: true }));
          yield* Effect.flip(service((traces) => traces.saveReview(workspace, payload)));
          expect(
            yield* Effect.promise(() => NodeFSP.readdir(outside, { recursive: true })),
          ).toEqual(before);
          if (component === "target")
            expect(yield* read(NodePath.join(outside, "protected.json"))).toBe("protected");
        }
      }),
  );
  it.effect(
    "reads an allowlisted external dataset but writes reviews only in its owning workspace",
    () =>
      Effect.gen(function* () {
        const workspace = yield* fixture;
        const other = yield* fixture;
        const external = yield* fixture;
        const pointer = NodePath.join(workspace, ".t3/trace-pointers.json");
        yield* write(NodePath.join(external, "curated/train.jsonl"), '{"trace_id":"external"}\n');
        yield* write(
          pointer,
          JSON.stringify({
            version: 1,
            active: "external",
            datasets: { external: { root: NodePath.join(external, "curated") } },
          }),
        );
        const pointerBytes = yield* read(pointer);
        const before = yield* Effect.promise(() => NodeFSP.readdir(external, { recursive: true }));
        vi.stubEnv("T3_FORK_TRACES_ALLOWED_ROOTS", JSON.stringify([external]));
        vi.stubEnv("T3_FORK_TRACES_CARD_WRITE", "on");
        yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllEnvs()));
        const sourceId = (yield* service((traces) => traces.resolve(workspace))).sources[0]!
          .sourceId;
        const cardId = (yield* service((traces) => traces.list(workspace, sourceId))).items[0]!.id;
        const payload: TraceReviewSave = {
          threadId: ThreadId.make("external"),
          sourceId,
          cardId,
          expectedRevision: null,
          status: "revise",
        };
        yield* service((traces) => traces.saveReview(workspace, payload));
        yield* Effect.flip(service((traces) => traces.detail(other, sourceId, cardId)));
        yield* Effect.flip(service((traces) => traces.saveReview(other, payload)));
        expect(
          yield* Effect.promise(() =>
            NodeFSP.readdir(NodePath.join(workspace, ".t3/trace-review")),
          ),
        ).toEqual([sourceId]);
        expect(yield* Effect.promise(() => NodeFSP.readdir(external, { recursive: true }))).toEqual(
          before,
        );
        expect(yield* read(NodePath.join(external, "curated/train.jsonl"))).toBe(
          '{"trace_id":"external"}\n',
        );
        expect(yield* read(pointer)).toBe(pointerBytes);
      }),
  );
  it.effect("fails closed when a parent is swapped after opening the temporary handle", () =>
    Effect.gen(function* () {
      const { workspace, payload } = yield* reviewFixture;
      const outside = yield* fixture;
      vi.stubEnv("T3_FORK_TRACES_CARD_WRITE", "on");
      yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllEnvs()));
      const open = NodeFS.promises.open;
      using _restore = { [Symbol.dispose]: NodeModule.syncBuiltinESMExports };
      using _swap = vi
        .spyOn(NodeFS.promises, "open")
        .mockImplementation(async (path, flags, mode) => {
          const handle = await open(path, flags, mode);
          if (String(path).endsWith(".tmp")) {
            const close = handle.close.bind(handle);
            handle.close = async () => {
              await close();
              const parent = NodePath.dirname(String(path));
              await NodeFSP.rename(parent, parent + "-original");
              await NodeFSP.symlink(outside, parent, "junction");
            };
          }
          return handle;
        });
      NodeModule.syncBuiltinESMExports();
      expect(
        yield* Effect.flip(service((traces) => traces.saveReview(workspace, payload))),
      ).toMatchObject({ reason: "invalid_request" });
      expect(yield* Effect.promise(() => NodeFSP.readdir(outside))).toEqual([".t3", "curated"]);
    }),
  );
});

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
            external: { root: outside },
            share: { root: "\\\\unapproved-host\\share" },
          },
        }),
      );
      const resolved = yield* service((traces) => traces.resolve(workspace));
      expect(resolved.sources.map((source) => [source.name, source.status])).toEqual([
        ["escape", "forbidden"],
        ["traversal", "forbidden"],
        ["absolute", "ready"],
        ["external", "forbidden"],
        ["share", "forbidden"],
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

  it.effect(
    "checks independent host authorization before I/O and never inspects inactive entries",
    () =>
      Effect.gen(function* () {
        const workspace = yield* fixture;
        const outside = yield* fixture;
        const pointer = NodePath.join(workspace, ".t3/trace-pointers.json");
        yield* write(
          pointer,
          JSON.stringify({
            version: 1,
            active: "data",
            datasets: {
              data: { root: "./curated" },
              inactive: { root: "./not-inspected" },
              external: { root: outside },
            },
          }),
        );
        using _restoreExports = { [Symbol.dispose]: NodeModule.syncBuiltinESMExports };
        using realpath = vi.spyOn(NodeFS.promises, "realpath");
        NodeModule.syncBuiltinESMExports();
        const first = yield* service((traces) => traces.resolve(workspace));
        expect(first.sources[2]?.status).toBe("forbidden");
        expect(
          realpath.mock.calls.some(
            ([path]) => String(path).includes("not-inspected") || String(path) === outside,
          ),
        ).toBe(false);
        vi.stubEnv("T3_FORK_TRACES_ALLOWED_ROOTS", JSON.stringify([outside]));
        try {
          yield* write(NodePath.join(outside, "curated/allowed.jsonl"), '{"prompt":"approved"}\n');
          yield* write(
            pointer,
            JSON.stringify({
              version: 1,
              active: "external",
              datasets: { external: { root: NodePath.join(outside, "curated") } },
            }),
          );
          const approved = yield* service((traces) => traces.resolve(workspace));
          expect(
            (yield* service((traces) => traces.list(workspace, approved.sources[0]!.sourceId)))
              .items,
          ).toHaveLength(1);
        } finally {
          vi.unstubAllEnvs();
        }
      }),
  );

  it.effect("pins canonical allowlist anchors and refuses redirected or replaced anchors", () =>
    Effect.gen(function* () {
      const workspace = yield* fixture;
      const outside = yield* fixture;
      const anchor = NodePath.join(outside, "approved");
      const other = NodePath.join(outside, "other");
      const alias = NodePath.join(outside, "alias");
      yield* Effect.promise(async () => {
        await NodeFSP.mkdir(anchor);
        await NodeFSP.mkdir(other);
        await NodeFSP.symlink(anchor, alias, "junction");
      });
      yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllEnvs()));
      yield* write(
        NodePath.join(workspace, ".t3/trace-pointers.json"),
        JSON.stringify({ version: 1, active: "data", datasets: { data: { root: alias } } }),
      );
      vi.stubEnv("T3_FORK_TRACES_ALLOWED_ROOTS", JSON.stringify([alias]));
      expect((yield* service((traces) => traces.resolve(workspace))).sources[0]?.status).toBe(
        "forbidden",
      );
      yield* write(
        NodePath.join(workspace, ".t3/trace-pointers.json"),
        JSON.stringify({ version: 1, active: "data", datasets: { data: { root: anchor } } }),
      );
      vi.stubEnv("T3_FORK_TRACES_ALLOWED_ROOTS", JSON.stringify([anchor + NodePath.sep + "."]));
      expect((yield* service((traces) => traces.resolve(workspace))).sources[0]?.status).toBe(
        "forbidden",
      );
      vi.stubEnv("T3_FORK_TRACES_ALLOWED_ROOTS", JSON.stringify([`${anchor} `]));
      expect((yield* service((traces) => traces.resolve(workspace))).sources[0]?.status).toBe(
        "forbidden",
      );
      vi.stubEnv("T3_FORK_TRACES_ALLOWED_ROOTS", JSON.stringify([anchor]));
      yield* service((traces) =>
        Effect.gen(function* () {
          const approved = yield* traces.resolve(workspace);
          expect(approved.sources[0]?.status).toBe("ready");
          yield* Effect.promise(async () => {
            await NodeFSP.rename(anchor, anchor + "-original");
            await NodeFSP.symlink(other, anchor, "junction");
          });
          expect((yield* traces.resolve(workspace)).sources[0]?.status).toBe("forbidden");
          expect(
            yield* Effect.flip(traces.list(workspace, approved.sources[0]!.sourceId)),
          ).toMatchObject({ reason: "invalid_request" });
          yield* Effect.promise(async () => {
            await NodeFSP.unlink(anchor);
            await NodeFSP.mkdir(anchor);
          });
          expect((yield* traces.resolve(workspace)).sources[0]?.status).toBe("forbidden");
          expect(
            yield* Effect.flip(traces.list(workspace, approved.sources[0]!.sourceId)),
          ).toMatchObject({ reason: "invalid_request" });
        }),
      );
    }),
  );

  it.effect("retries the exact first row of the next file when only eight page bytes remain", () =>
    Effect.gen(function* () {
      const workspace = yield* fixture;
      const first = '{"trace_id":"first"}\n';
      yield* write(
        NodePath.join(workspace, "curated/a.jsonl"),
        first +
          "x".repeat(TracesService.TRACE_READ_LIMITS.requestBytes - 8 - first.length - 1) +
          "\n",
      );
      yield* write(
        NodePath.join(workspace, "curated/b.jsonl"),
        '{"trace_id":"second"}\n{"trace_id":"third"}\n',
      );
      const resolved = yield* service((traces) => traces.resolve(workspace));
      const source = resolved.sources[0]!.sourceId;
      const page1 = yield* service((traces) => traces.list(workspace, source));
      expect(page1.items.map((row) => row.trace_id)).toEqual(["first"]);
      expect(JSON.parse(Buffer.from(page1.nextCursor!, "base64url").toString()).slice(1)).toEqual([
        1,
        0,
        false,
      ]);
      const page2 = yield* service((traces) => traces.list(workspace, source, page1.nextCursor!));
      expect([...page1.items, ...page2.items].map((row) => row.trace_id)).toEqual([
        "first",
        "second",
        "third",
      ]);
      expect(page2.nextCursor).toBeNull();
    }),
  );

  it.effect("rejects a different open handle even when the canonical pathname is unchanged", () =>
    Effect.gen(function* () {
      const workspace = yield* fixture;
      const file = NodePath.join(workspace, "curated/card.jsonl");
      const other = NodePath.join(workspace, "curated/other.jsonl");
      yield* write(file, '{"prompt":"authorized"}\n');
      yield* write(other, '{"prompt":"other-file"}\n');
      const resolved = yield* service((traces) => traces.resolve(workspace));
      const open = NodeFS.promises.open;
      using _restoreExports = { [Symbol.dispose]: NodeModule.syncBuiltinESMExports };
      using _swapped = vi
        .spyOn(NodeFS.promises, "open")
        .mockImplementation((path, flags, mode) =>
          open(String(path) === file ? other : path, flags, mode),
        );
      NodeModule.syncBuiltinESMExports();
      expect(
        yield* Effect.flip(
          service((traces) => traces.list(workspace, resolved.sources[0]!.sourceId)),
        ),
      ).toMatchObject({ reason: "invalid_request" });
    }),
  );

  it.effect("advances past a record larger than the request budget without losing later rows", () =>
    Effect.gen(function* () {
      const workspace = yield* fixture;
      yield* write(
        NodePath.join(workspace, "curated/large.jsonl"),
        '{"prompt":"' +
          "x".repeat(TracesService.TRACE_READ_LIMITS.requestBytes + 100) +
          '"}\n{"trace_id":"later"}\n',
      );
      const resolved = yield* service((traces) => traces.resolve(workspace));
      const first = yield* service((traces) =>
        traces.list(workspace, resolved.sources[0]!.sourceId),
      );
      expect(first.nextCursor).not.toBeNull();
      const second = yield* service((traces) =>
        traces.list(workspace, resolved.sources[0]!.sourceId, first.nextCursor!),
      );
      expect(second.items.map((item) => item.trace_id)).toEqual(["later"]);
      expect(second.nextCursor).toBeNull();
    }),
  );

  it.effect("extracts canonical procurement task and decision fields", () =>
    Effect.sync(() => {
      const card = {
        task: { competency: "vendor-expediting" },
        decision: { conflicting_fields: ["lead_time", "quantity"], proposed_action: "ask_vendor" },
        pre_reply_observations: [{ source: "quote" }],
      };
      expect(traceDetail(card, "card", null)).toMatchObject({
        summary: {
          competency: "vendor-expediting",
          action: "ask_vendor",
          conflict: "lead_time, quantity",
        },
        decision: card.decision,
      });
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
        expect((yield* run(config, (bridge) => bridge.runs())).primeConfigured).toBe(false);
        expect(calls).toEqual([]);
        vi.stubEnv("T3_FORK_TRACES_PRIME_ENABLED", "on");
        vi.stubEnv("T3_FORK_TRACES_PRIME_ALLOWED_RUNS", "run_test");
        yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllEnvs()));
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
      vi.stubEnv("T3_FORK_TRACES_PRIME_ENABLED", "on");
      vi.stubEnv("T3_FORK_TRACES_PRIME_ALLOWED_RUNS", "run_test");
      yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllEnvs()));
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

it.effect(
  "rechecks pinned anchors during inventory and post-read even when dataset files keep their identity",
  () =>
    Effect.gen(function* () {
      const workspace = yield* fixture;
      const outside = yield* fixture;
      const anchor = NodePath.join(outside, "approved");
      const dataset = NodePath.join(anchor, "dataset");
      yield* Effect.promise(async () => {
        await NodeFSP.mkdir(dataset, { recursive: true });
        await NodeFSP.writeFile(NodePath.join(dataset, "train.jsonl"), '{"trace_id":"pinned"}\n');
      });
      yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllEnvs()));
      yield* write(
        NodePath.join(workspace, ".t3/trace-pointers.json"),
        JSON.stringify({ version: 1, active: "data", datasets: { data: { root: dataset } } }),
      );
      vi.stubEnv("T3_FORK_TRACES_ALLOWED_ROOTS", JSON.stringify([anchor]));
      let swaps = 0;
      const replaceAnchor = async () => {
        const old = anchor + "-old-" + swaps++;
        await NodeFSP.rename(anchor, old);
        await NodeFSP.mkdir(anchor);
        await NodeFSP.rename(NodePath.join(old, "dataset"), dataset);
      };
      yield* service((traces) =>
        Effect.gen(function* () {
          const source = (yield* traces.resolve(workspace)).sources[0]!.sourceId;
          const page = yield* traces.list(workspace, source);
          const open = NodeFS.promises.open;
          using _restoreExports = { [Symbol.dispose]: NodeModule.syncBuiltinESMExports };
          using _open = vi.spyOn(NodeFS.promises, "open").mockImplementation(async (...args) => {
            if (String(args[0]).endsWith("train.jsonl")) await replaceAnchor();
            return open(...args);
          });
          NodeModule.syncBuiltinESMExports();
          expect(
            yield* Effect.flip(traces.detail(workspace, source, page.items[0]!.id)),
          ).toMatchObject({ reason: "invalid_request" });
        }),
      );
      yield* service((traces) =>
        Effect.gen(function* () {
          const source = (yield* traces.resolve(workspace)).sources[0]!.sourceId;
          const opendir = NodeFS.promises.opendir;
          using _restoreExports = { [Symbol.dispose]: NodeModule.syncBuiltinESMExports };
          using _directory = vi
            .spyOn(NodeFS.promises, "opendir")
            .mockImplementation(async (...args) => {
              await replaceAnchor();
              return opendir(...args);
            });
          NodeModule.syncBuiltinESMExports();
          expect(yield* Effect.flip(traces.list(workspace, source))).toMatchObject({
            reason: "invalid_request",
          });
        }),
      );
    }),
);
