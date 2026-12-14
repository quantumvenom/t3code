// oxlint-disable effecttsgo/node-builtin-import -- real temporary filesystem fixtures and boundary transport fakes.
import * as NodeFSP from "node:fs/promises";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeOS from "node:os";
import * as NodeCrypto from "node:crypto";
import * as NodeChildProcess from "node:child_process";
import { ThreadId, type TraceReviewSave } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { describe, expect, vi } from "vite-plus/test";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TracesService from "./TracesService.ts";
import * as PrimeBridge from "./primeBridge.ts";
import { traceDetail } from "./traceRows.ts";
import { saveReview } from "./reviewOverlays.ts";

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
  it.live(
    "serializes independent processes for first creation and updates without silent overwrites",
    () =>
      Effect.gen(function* () {
        const { workspace, payload } = yield* reviewFixture;
        const writer = new URL("./reviewOverlays.ts", import.meta.url).href;
        const directory = NodePath.join(workspace, ".t3/trace-review", payload.sourceId);
        let revision: string | null = null;
        for (const phase of ["create", "update"]) {
          let contentions = 0;
          const children: NodeChildProcess.ChildProcess[] = [];
          const launches = ["revise", "rejected"].map((status) => {
            const child = NodeChildProcess.spawn(
              process.execPath,
              [
                "--input-type=module",
                "--eval",
                `
              import fs from 'node:fs';
              import { syncBuiltinESMExports } from 'node:module';
              import { saveReview } from ${JSON.stringify(writer)};
              let release;
              const released = new Promise(resolve => { release = resolve; });
              process.on('message', message => { if (message === 'release') release(); });
              const open = fs.promises.open;
              fs.promises.open = async (path, ...args) => {
                if (String(path).endsWith('.tmp')) await released;
                try { return await open(path, ...args); }
                catch (error) {
                  if (String(path).endsWith('.lock') && error.code === 'EEXIST')
                    process.send({kind:'contended'});
                  throw error;
                }
              };
              syncBuiltinESMExports();
              process.once('message', async ({workspace, protectedRoots, payload}) => {
                try {
                  const value = await saveReview(workspace, protectedRoots, payload, new AbortController().signal);
                  process.send({kind:'saved', value});
                } catch (error) {
                  process.send({kind:error._tag ?? 'error', revision:error.currentRevision, overlay:error.currentOverlay, message:String(error)});
                } finally { process.disconnect(); }
              });
              process.send({kind:'ready'});
            `,
              ],
              {
                env: {
                  ...process.env,
                  T3_FORK_EXTENSIONS: "on",
                  T3_FORK_TRACES_ENABLED: "on",
                  T3_FORK_TRACES_CARD_WRITE: "on",
                },
                stdio: ["ignore", "ignore", "pipe", "ipc"],
              },
            );
            children.push(child);
            let ready!: () => void;
            const started = new Promise<void>((resolve) => {
              ready = resolve;
            });
            let result:
              | {
                  kind: string;
                  value?: { reviewRevision: string; overlay: unknown };
                  revision?: string;
                  overlay?: unknown;
                }
              | undefined;
            let stderr = "";
            child.stderr!.on("data", (data: Buffer) => {
              stderr += data.toString();
            });
            child.on("message", (message: typeof result) => {
              if (message?.kind === "ready") ready();
              else if (message?.kind === "contended") {
                contentions++;
                for (const process of children) process.send("release");
              } else result = message;
            });
            const completed = new Promise<NonNullable<typeof result>>((resolve, reject) => {
              child.once("error", reject);
              child.once("close", (code) => {
                ready();
                if (code === 0 && result) resolve(result);
                else reject(new Error(`Overlay subprocess failed (${code}): ${stderr}`));
              });
            });
            return { child, started, completed, status };
          });
          let results;
          try {
            yield* Effect.forEach(launches, (launch) => Effect.promise(() => launch.started), {
              concurrency: 2,
              discard: true,
            });
            for (const launch of launches)
              launch.child.send({
                workspace,
                protectedRoots: [NodePath.join(workspace, "curated")],
                payload: {
                  ...payload,
                  status: launch.status,
                  notes: phase + launch.status,
                  expectedRevision: revision,
                },
              });
            results = yield* Effect.forEach(
              launches,
              (launch) => Effect.promise(() => launch.completed),
              { concurrency: 2 },
            );
            expect(contentions).toBeGreaterThan(0);
          } finally {
            for (const child of children) if (child.exitCode === null) child.kill();
          }

          expect(results.map((result) => result.kind).sort()).toEqual([
            "TraceReviewConflict",
            "saved",
          ]);
          const saved = results.find((result) => result.kind === "saved")!.value!;
          const conflict = results.find((result) => result.kind === "TraceReviewConflict")!;
          expect(conflict.revision).toBe(saved.reviewRevision);
          expect(conflict.overlay).toEqual(saved.overlay);
          const files = yield* Effect.promise(() => NodeFSP.readdir(directory));
          expect(files).toHaveLength(1);
          const bytes = yield* read(NodePath.join(directory, files[0]!));
          expect(JSON.parse(bytes)).toEqual(saved.overlay);
          expect(NodeCrypto.createHash("sha256").update(bytes).digest("hex")).toBe(
            saved.reviewRevision,
          );
          revision = saved.reviewRevision;
        }
      }),
  );

  it.effect("keys equivalent verified card token spellings to one overlay and one revision", () =>
    Effect.gen(function* () {
      const { workspace, payload } = yield* reviewFixture;
      vi.stubEnv("T3_FORK_TRACES_CARD_WRITE", "on");
      yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllEnvs()));
      const identity = JSON.parse(Buffer.from(payload.cardId, "base64url").toString("utf8"));
      identity[0] = "./" + identity[0];
      const alternate = Buffer.from(JSON.stringify(identity, null, 2)).toString("base64url");
      expect(alternate).not.toBe(payload.cardId);
      const saved = yield* service((traces) =>
        traces.saveReview(workspace, { ...payload, cardId: alternate }),
      );
      expect(
        yield* Effect.flip(service((traces) => traces.saveReview(workspace, payload))),
      ).toMatchObject({ _tag: "TraceReviewConflict", currentRevision: saved.reviewRevision });
      const updated = yield* service((traces) =>
        traces.saveReview(workspace, {
          ...payload,
          expectedRevision: saved.reviewRevision,
          notes: "Same canonical card",
        }),
      );
      const detail = yield* service((traces) =>
        traces.detail(workspace, payload.sourceId, alternate),
      );
      expect(detail.summary.id).toBe(payload.cardId);
      expect(detail).toMatchObject(updated);
      expect(
        yield* Effect.promise(() =>
          NodeFSP.readdir(NodePath.join(workspace, ".t3/trace-review", payload.sourceId)),
        ),
      ).toHaveLength(1);
    }),
  );

  it.effect(
    "publishes first creation without replacing a target created after the revision check",
    () =>
      Effect.gen(function* () {
        const { workspace, payload } = yield* reviewFixture;
        vi.stubEnv("T3_FORK_TRACES_CARD_WRITE", "on");
        yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllEnvs()));
        const bytes = JSON.stringify({
          status: "rejected",
          notes: "Late independent creation",
          editedDecision: null,
          revisionPrompt: "",
          updatedAt: "2026-12-11T00:00:00Z",
        });
        const link = NodeFS.promises.link;
        using _restore = { [Symbol.dispose]: NodeModule.syncBuiltinESMExports };
        using _compete = vi
          .spyOn(NodeFS.promises, "link")
          .mockImplementation(async (source, target) => {
            await NodeFSP.writeFile(target, bytes, { flag: "wx" });
            return link(source, target);
          });
        NodeModule.syncBuiltinESMExports();
        expect(
          yield* Effect.flip(service((traces) => traces.saveReview(workspace, payload))),
        ).toMatchObject({
          _tag: "TraceReviewConflict",
          currentOverlay: { notes: "Late independent creation" },
        });
        const directory = NodePath.join(workspace, ".t3/trace-review", payload.sourceId);
        const files = yield* Effect.promise(() => NodeFSP.readdir(directory));
        expect(files).toHaveLength(1);
        expect(yield* read(NodePath.join(directory, files[0]!))).toBe(bytes);
      }),
  );

  it.effect("never steals an old lock or removes a different lockfile identity", () =>
    Effect.gen(function* () {
      const { workspace, payload } = yield* reviewFixture;
      vi.stubEnv("T3_FORK_TRACES_CARD_WRITE", "on");
      yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllEnvs()));
      const directory = NodePath.join(workspace, ".t3/trace-review", payload.sourceId);
      yield* Effect.promise(() => NodeFSP.mkdir(directory, { recursive: true }));
      const lock = NodePath.join(
        directory,
        NodeCrypto.createHash("sha256").update(payload.cardId).digest("hex") + ".json.lock",
      );
      yield* write(lock, "Uncertain owner");
      yield* Effect.promise(() => NodeFSP.utimes(lock, 0, 0));
      // oxlint-disable-next-line effecttsgo/abort-controller-in-effect -- cancels actual filesystem lock contention to prove the old lock remains untouched.
      const controller = new AbortController();
      const open = NodeFS.promises.open;
      using _restore = { [Symbol.dispose]: NodeModule.syncBuiltinESMExports };
      using _abort = vi.spyOn(NodeFS.promises, "open").mockImplementation(async (...args) => {
        if (String(args[0]) === lock) controller.abort();
        return open(...args);
      });
      NodeModule.syncBuiltinESMExports();
      yield* Effect.promise(async () => {
        await expect(
          saveReview(workspace, [NodePath.join(workspace, "curated")], payload, controller.signal),
        ).rejects.toMatchObject({ name: "AbortError" });
      });
      expect(yield* read(lock)).toBe("Uncertain owner");
      expect(yield* Effect.promise(() => NodeFSP.readdir(directory))).toEqual([
        NodePath.basename(lock),
      ]);
      yield* Effect.promise(() => NodeFSP.unlink(lock));
      _abort.mockRestore();
      using _replace = vi.spyOn(NodeFS.promises, "open").mockImplementation(async (...args) => {
        const handle = await open(...args);
        if (String(args[0]) === lock) {
          await NodeFSP.unlink(lock);
          await NodeFSP.writeFile(lock, "Different owner");
        }
        return handle;
      });
      NodeModule.syncBuiltinESMExports();
      expect(
        yield* Effect.flip(service((traces) => traces.saveReview(workspace, payload))),
      ).toMatchObject({ reason: "invalid_request" });
      expect(yield* read(lock)).toBe("Different owner");
      expect(yield* Effect.promise(() => NodeFSP.readdir(directory))).toEqual([
        NodePath.basename(lock),
      ]);
    }),
  );

  it.effect("refuses every protected root overlap before creating any overlay directory", () =>
    Effect.gen(function* () {
      const external = yield* fixture;
      const { payload } = yield* reviewFixture;
      vi.stubEnv("T3_FORK_TRACES_CARD_WRITE", "on");
      vi.stubEnv("T3_FORK_TRACES_ALLOWED_ROOTS", JSON.stringify([external]));
      yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllEnvs()));
      for (const layout of ["active", "inactive", "allowlist-only"]) {
        const workspace = NodePath.join(external, layout);
        yield* Effect.promise(() => NodeFSP.mkdir(workspace));
        const before = yield* Effect.promise(() => NodeFSP.readdir(external, { recursive: true }));
        yield* Effect.promise(async () => {
          await expect(
            saveReview(workspace, [external], payload, new AbortController().signal),
          ).rejects.toMatchObject({ reason: "invalid_request" });
        });
        expect(yield* Effect.promise(() => NodeFSP.readdir(external, { recursive: true }))).toEqual(
          before,
        );
        yield* Effect.promise(() => NodeFSP.mkdir(NodePath.join(workspace, ".t3")));
        const datasets = {
          local: { root: NodePath.join(external, "curated") },
          ...(layout === "allowlist-only" ? {} : { ancestor: { root: external } }),
        };
        yield* write(NodePath.join(external, "curated/card.jsonl"), '{"trace_id":"protected"}\n');
        yield* write(
          NodePath.join(workspace, ".t3/trace-pointers.json"),
          JSON.stringify({
            version: 1,
            active: layout === "active" ? "ancestor" : "local",
            datasets,
          }),
        );
        const snapshot = yield* Effect.promise(() =>
          NodeFSP.readdir(external, { recursive: true }),
        );
        const pointer = yield* read(NodePath.join(workspace, ".t3/trace-pointers.json"));
        const resolution = yield* service((traces) => traces.resolve(workspace));
        const source = resolution.sources.find((source) => source.name === resolution.active)!;
        const card = (yield* service((traces) => traces.list(workspace, source.sourceId)))
          .items[0]!;
        expect(
          yield* Effect.flip(
            service((traces) =>
              traces.saveReview(workspace, {
                ...payload,
                sourceId: source.sourceId,
                cardId: card.id,
              }),
            ),
          ),
        ).toMatchObject({ reason: "invalid_request" });
        expect(yield* Effect.promise(() => NodeFSP.readdir(external, { recursive: true }))).toEqual(
          snapshot,
        );
        expect(yield* read(NodePath.join(workspace, ".t3/trace-pointers.json"))).toBe(pointer);
        expect(yield* read(NodePath.join(external, "curated/card.jsonl"))).toBe(
          '{"trace_id":"protected"}\n',
        );
      }
      vi.stubEnv("T3_FORK_TRACES_ALLOWED_ROOTS", "[]");
      for (const root of [".", ".t3", ".t3/nested-dataset", ".t3/trace-review"]) {
        const { workspace, payload, file, bytes } = yield* reviewFixture;
        yield* Effect.promise(() =>
          NodeFSP.mkdir(NodePath.resolve(workspace, root), { recursive: true }),
        );
        const pointer = NodePath.join(workspace, ".t3/trace-pointers.json");
        yield* write(
          pointer,
          JSON.stringify({
            version: 1,
            active: "procurement",
            datasets: {
              procurement: { root: "./curated" },
              inactive: { root },
            },
          }),
        );
        const snapshot = yield* Effect.promise(() =>
          NodeFSP.readdir(workspace, { recursive: true }),
        );
        const pointerBytes = yield* read(pointer);
        expect(
          yield* Effect.flip(service((traces) => traces.saveReview(workspace, payload))),
        ).toMatchObject({ reason: "invalid_request" });
        expect(
          yield* Effect.promise(() => NodeFSP.readdir(workspace, { recursive: true })),
        ).toEqual(snapshot);
        expect(yield* read(pointer)).toBe(pointerBytes);
        expect(yield* read(file)).toBe(bytes);
      }
    }),
  );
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
  it.effect("pins source and ancestor directories through the closed-temp commit boundary", () =>
    Effect.gen(function* () {
      const platform = yield* HostProcess.Platform;
      const { workspace, payload } = yield* reviewFixture;
      const outside = yield* fixture;
      vi.stubEnv("T3_FORK_TRACES_CARD_WRITE", "on");
      yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllEnvs()));
      const open = NodeFS.promises.open;
      let blocked = 0;
      using _restore = { [Symbol.dispose]: NodeModule.syncBuiltinESMExports };
      using _swap = vi
        .spyOn(NodeFS.promises, "open")
        .mockImplementation(async (path, flags, mode) => {
          const handle = await open(path, flags, mode);
          if (String(path).endsWith(".tmp")) {
            const close = handle.close.bind(handle);
            handle.close = async () => {
              await close();
              const source = NodePath.dirname(String(path));
              for (const parent of [
                source,
                NodePath.dirname(source),
                NodePath.join(workspace, ".t3"),
                workspace,
              ]) {
                try {
                  await NodeFSP.rename(parent, parent + "-original");
                } catch (error) {
                  if (platform !== "win32" || (error as NodeJS.ErrnoException).code !== "EPERM")
                    throw error;
                  blocked++;
                  continue;
                }
                await NodeFSP.symlink(outside, parent, "junction");
                break;
              }
            };
          }
          return handle;
        });
      NodeModule.syncBuiltinESMExports();
      const result = yield* service((traces) => traces.saveReview(workspace, payload)).pipe(
        Effect.result,
      );
      if (platform === "win32") {
        expect(blocked).toBe(4);
        expect(result).toMatchObject({
          _tag: "Success",
          success: { overlay: { status: "approved" } },
        });
      } else
        expect(result).toMatchObject({ _tag: "Failure", failure: { reason: "invalid_request" } });
      expect(yield* Effect.promise(() => NodeFSP.readdir(outside))).toEqual([".t3", "curated"]);
    }),
  );
});

describe("working trace read boundary", () => {
  it.effect(
    "projects mixed timelines strictly before the cutoff in both list snippets and detail",
    () =>
      Effect.gen(function* () {
        const workspace = yield* fixture;
        const messages = [
          { role: "system", timestamp: "2026-12-01T09:00:00Z", content: "Compare the quote" },
          { role: "user", timestamp: "2026-12-01T10:00:00Z", content: "PRE-CUTOFF-EVIDENCE" },
          {
            role: "assistant",
            timestamp: "2026-12-01T09:30:00Z",
            content: "EARLY-ASSISTANT-OUTCOME",
          },
          { role: "assistant", timestamp: "2026-12-01T11:00:00Z", content: "POST-CUTOFF-SECRET" },
          { role: "user", timestamp: "2026-12-01T11:01:00Z", content: "LATER-USER-OUTCOME" },
          { role: "user", content: "UNVERIFIED-OUTCOME" },
          { role: "system", timestamp: "invalid", content: "INVALID-TIME-OUTCOME" },
        ];
        const row = { as_of: "2026-12-01T10:00:00Z", messages, completion: "FINAL-OUTCOME" };
        yield* write(NodePath.join(workspace, "curated/mixed.jsonl"), JSON.stringify(row) + "\n");
        const sourceId = (yield* service((traces) => traces.resolve(workspace))).sources[0]!
          .sourceId;
        const page = yield* service((traces) => traces.list(workspace, sourceId));
        const card = yield* service((traces) =>
          traces.detail(workspace, sourceId, page.items[0]!.id),
        );
        expect(card.observations).toEqual(messages.slice(0, 2));
        expect(page.items[0]!.snippet).toContain("PRE-CUTOFF-EVIDENCE");
        expect(page.items[0]!.snippet).not.toMatch(/OUTCOME|SECRET/);
        expect(card.summary.snippet).toBe(page.items[0]!.snippet);
        expect(card.decision).toBeNull();
        expect(card.outcome).toMatchObject({
          messages: messages.slice(2),
          completion: "FINAL-OUTCOME",
        });
        const answerOnly = traceDetail({ id: "training-1", answer: "HELD-BACK" }, "answer", null);
        expect(answerOnly.summary).toMatchObject({ answerOnly: true, snippet: "" });
        expect(JSON.stringify(answerOnly.summary)).not.toContain("HELD-BACK");
        expect(answerOnly.outcome).toMatchObject({ answer: "HELD-BACK" });
        expect(
          traceDetail({ prompt: "Review this", answer: "HELD-BACK" }, "both", null).summary,
        ).toMatchObject({ snippet: "Review this" });
        const withoutCutoff = traceDetail(
          { messages, output: "UNCLASSIFIED-OUTCOME" },
          "no-cutoff",
          null,
        );
        expect(withoutCutoff.observations).toEqual([]);
        expect(withoutCutoff.summary.snippet).toBe("[]");
        expect(withoutCutoff.outcome).toMatchObject({
          messages,
          output: "UNCLASSIFIED-OUTCOME",
        });
        const explicitAssistant = traceDetail(
          {
            as_of: "2026-03-02T09:00:00Z",
            observations: [
              { role: "assistant", timestamp: "2026-03-03T09:00:00Z", content: "Following day" },
            ],
          },
          "explicit-assistant",
          null,
        );
        expect(explicitAssistant.observations).toEqual([]);
        expect(explicitAssistant.summary.snippet).toBe("[]");
        expect(explicitAssistant.outcome).toMatchObject({
          observations: [
            { role: "assistant", timestamp: "2026-03-03T09:00:00Z", content: "Following day" },
          ],
        });
        const invalidDay = traceDetail(
          {
            as_of: "2026-03-02T09:00:00Z",
            messages: [
              { role: "user", timestamp: "2026-02-30T08:00:00Z", content: "Invalid date" },
            ],
          },
          "invalid-day",
          null,
        );
        expect(invalidDay.observations).toEqual([]);
        expect(invalidDay.summary.snippet).toBe("[]");
        const submsAfter = traceDetail(
          {
            as_of: "2026-03-02T09:00:00Z",
            messages: [
              { role: "user", timestamp: "2026-03-02T09:00:00.000000Z", content: "At cutoff" },
              { role: "user", timestamp: "2026-03-02T09:00:00.000001Z", content: "After cutoff" },
            ],
          },
          "subms",
          null,
        );
        expect(submsAfter.observations).toEqual([
          { role: "user", timestamp: "2026-03-02T09:00:00.000000Z", content: "At cutoff" },
        ]);
        expect(submsAfter.summary.snippet).not.toContain("After cutoff");
        const invalidCutoff = traceDetail({ ...row, as_of: "invalid" }, "invalid-cutoff", null);
        expect(invalidCutoff.observations).toEqual([]);
        expect(invalidCutoff.summary.snippet).toBe("[]");
        expect(invalidCutoff.outcome).toMatchObject({ messages });
      }),
  );
  it.effect(
    "blocks overlay writes into an unresolved inactive dataset path and frames CRLF rows canonically",
    () =>
      Effect.gen(function* () {
        yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllEnvs()));
        vi.stubEnv("T3_FORK_EXTENSIONS", "on");
        vi.stubEnv("T3_FORK_TRACES_ENABLED", "on");
        vi.stubEnv("T3_FORK_TRACES_CARD_WRITE", "on");
        const workspace = yield* fixture;
        const crlfRow = '{"trace_id":"crlf","prompt":"Check CRLF"}';
        yield* write(NodePath.join(workspace, "curated/crlf.jsonl"), `${crlfRow}\r\n`);
        yield* write(
          NodePath.join(workspace, ".t3/trace-pointers.json"),
          JSON.stringify({
            version: 1,
            active: "data",
            datasets: {
              data: { root: "./curated" },
              "future-review-dir": { root: "./.t3/trace-review" },
            },
          }),
        );
        const resolved = yield* service((traces) => traces.resolve(workspace));
        const sourceId = resolved.sources.find((s) => s.name === "data")!.sourceId;
        const page = yield* service((traces) => traces.list(workspace, sourceId));
        expect(page.items).toHaveLength(1);
        const canonicalId = page.items[0]!.id;
        // Forged token including trailing \r in byte length must be rejected.
        const withCr = Buffer.from(`${crlfRow}\r`, "utf8");
        const crHash = NodeCrypto.createHash("sha256").update(withCr).digest("hex").slice(0, 32);
        const forgedId = Buffer.from(
          JSON.stringify(["crlf.jsonl", 0, withCr.length, crHash]),
        ).toString("base64url");
        expect(
          yield* Effect.flip(service((traces) => traces.detail(workspace, sourceId, forgedId))),
        ).toMatchObject({ reason: "unavailable" });
        // Unresolved inactive dataset configured at ./.t3/trace-review must block overlay creation.
        expect(
          yield* Effect.flip(
            service((traces) =>
              traces.saveReview(workspace, {
                threadId: ThreadId.make("thread-crlf"),
                sourceId,
                cardId: canonicalId,
                expectedRevision: null,
                status: "approved",
                notes: "blocked",
              }),
            ),
          ),
        ).toMatchObject({ reason: "invalid_request" });
        expect(NodeFS.existsSync(NodePath.join(workspace, ".t3/trace-review"))).toBe(false);
      }),
  );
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
            if (url.pathname.startsWith("/api/v1/runs/")) {
              return {
                run_id: url.pathname.split("/").at(-1),
                trace_count: 2,
                model_ids: ["synthetic"],
                last_trace_created_at: "2026-12-01T00:00:00Z",
              };
            }
            return {
              items: [
                {
                  trace_id: "trace_test",
                  run_id: "run_test",
                  task_id: "po-review",
                  agent_name: "worker",
                  model: { id: "synthetic" },
                  created_at: "2026-12-01T00:00:00Z",
                  context: { note: "private context" },
                },
                { trace_id: "unrelated", run_id: "other" },
                { trace_id: "unattributed" },
              ],
              next_cursor: "next",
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
        const traces = yield* run(config, (bridge) => bridge.traces("run_test", "cursor"));
        expect(traces.items).toMatchObject([
          { trace_id: "trace_test", snippet: "po-review · worker · synthetic" },
        ]);
        expect(traces.nextCursor).toBe("next");
        expect(JSON.stringify(traces)).not.toContain("private context");
        expect(calls.map((call) => new URL(call.url).pathname)).toEqual([
          "/api/v1/runs/run_test",
          "/api/v1/traces",
        ]);
        expect(new URL(calls[1]!.url).searchParams.get("run_id")).toBe("run_test");
        expect(calls[0]!.headers).toEqual({
          Authorization: "Bearer synthetic-secret",
          "X-Prime-Team-ID": "synthetic-team",
        });
        expect(new URL(calls[1]!.url).searchParams.get("cursor")).toBe("cursor");
        expect((yield* run(config, (bridge) => bridge.traces("not_allowed"))).items).toEqual([]);
        expect((yield* run(config, (bridge) => bridge.runs("invalid"))).items).toEqual([]);
        expect(calls).toHaveLength(2);
        expect((yield* run(config, (bridge) => bridge.traces("run_test", "next"))).items).toEqual(
          [],
        );
        vi.stubEnv("T3_FORK_TRACES_PRIME_ALLOWED_RUNS", "a,b,c,d,e,e");
        const first = yield* run(config, (bridge) => bridge.runs());
        expect(first.items.map((row) => row.runId)).toEqual(["a", "b", "c", "d"]);
        expect(first.nextCursor).toBe("4");
        const second = yield* run(config, (bridge) => bridge.runs(first.nextCursor!));
        expect(second.items.map((row) => row.runId)).toEqual(["e"]);
        expect(second.nextCursor).toBeNull();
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
      const platform = yield* HostProcess.Platform;
      // Windows can briefly hold a directory handle after inventory. Retry only the
      // fixture rename, never the operation whose authorization we are testing.
      const moveDirectory = async (from: string, to: string) => {
        for (let attempt = 0; ; attempt++) {
          try {
            return await NodeFSP.rename(from, to);
          } catch (cause) {
            if (
              platform !== "win32" ||
              attempt >= 5 ||
              !(cause instanceof Error) ||
              !("code" in cause) ||
              (cause.code !== "EPERM" && cause.code !== "EBUSY")
            )
              throw cause;
          }
        }
      };
      let swaps = 0;
      const replaceAnchor = async () => {
        const old = anchor + "-old-" + swaps;
        await moveDirectory(anchor, old);
        await NodeFSP.mkdir(anchor);
        await moveDirectory(NodePath.join(old, "dataset"), dataset);
        swaps++;
      };
      yield* service((traces) =>
        Effect.gen(function* () {
          const source = (yield* traces.resolve(workspace)).sources[0]!.sourceId;
          const page = yield* traces.list(workspace, source);
          const open = NodeFS.promises.open;
          using _restoreExports = { [Symbol.dispose]: NodeModule.syncBuiltinESMExports };
          using _open = vi.spyOn(NodeFS.promises, "open").mockImplementation(async (...args) => {
            if (String(args[0]) === NodePath.join(dataset, "train.jsonl")) await replaceAnchor();
            return open(...args);
          });
          NodeModule.syncBuiltinESMExports();
          expect(
            yield* Effect.flip(traces.detail(workspace, source, page.items[0]!.id)),
          ).toMatchObject({ reason: "invalid_request" });
          expect(swaps).toBe(1);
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
              if (String(args[0]) === dataset) await replaceAnchor();
              return opendir(...args);
            });
          NodeModule.syncBuiltinESMExports();
          expect(yield* Effect.flip(traces.list(workspace, source))).toMatchObject({
            reason: "invalid_request",
          });
          expect(swaps).toBe(2);
        }),
      );
    }),
);
