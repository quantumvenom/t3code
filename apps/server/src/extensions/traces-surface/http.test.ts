// oxlint-disable effecttsgo/node-builtin-import -- temporary filesystem fixtures at the in-process HTTP boundary.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeOS from "node:os";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import { expect, vi } from "vite-plus/test";
import {
  AuthSessionId,
  CommandId,
  ProviderInstanceId,
  type AuthEnvironmentScope,
  EnvironmentAuthenticatedAuth,
  EnvironmentAuthenticatedPrincipal,
  EnvironmentHttpApi,
  ThreadId,
  ProjectId,
  TraceResolution,
  TracePage,
  TraceReviewState,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as Schema from "effect/Schema";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpServer from "effect/http/HttpServer";
import * as Harness from "../../orchestration-v2/testkit/ProviderReplayHarness.ts";
import * as Registry from "../../orchestration-v2/ProviderAdapterRegistry.ts";
import * as Orchestrator from "../../orchestration-v2/Orchestrator.ts";
import * as Sqlite from "../../persistence/Sqlite.ts";
import { addProject } from "../projects.testkit.ts";

import * as ProjectStore from "../../orchestration-v2/ProjectStore.ts";
import * as TracesHttp from "./http.ts";

class TracesTestApi extends HttpApi.make("environment").add(EnvironmentHttpApi.groups.forkTraces) {}
const resolution = Schema.decodeUnknownSync(TraceResolution);
const tracePage = Schema.decodeUnknownSync(TracePage);
const reviewState = Schema.decodeUnknownSync(TraceReviewState);

it.effect(
  "authorizes revision-checked workspace overlays at the HTTP boundary and preserves sources",
  () =>
    Effect.gen(function* () {
      using network = vi
        .spyOn(globalThis, "fetch")
        .mockRejectedValue(new Error("Network forbidden"));
      vi.stubEnv("PRIME_API_KEY", "");
      vi.stubEnv("T3_FORK_EXTENSIONS", "on");
      vi.stubEnv("T3_FORK_TRACES_ENABLED", "on");
      vi.stubEnv("T3_FORK_PRESETS_ENABLED", "on");
      vi.stubEnv("T3_FORK_TRACES_CARD_WRITE", "off");
      yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllEnvs()));
      const root = yield* Effect.acquireRelease(
        Effect.promise(() => NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "traces-http-"))),
        (path) => Effect.promise(() => NodeFSP.rm(path, { recursive: true, force: true })),
      );
      yield* Effect.promise(() => NodeFSP.mkdir(NodePath.join(root, ".t3")));
      yield* Effect.promise(() => NodeFSP.mkdir(NodePath.join(root, "data")));
      const pointer = NodePath.join(root, ".t3/trace-pointers.json");
      const card = NodePath.join(root, "data/cards.jsonl");
      const bytes = '{"trace_id":"local","prompt":"Original"}\n';
      yield* Effect.promise(() => NodeFSP.writeFile(card, bytes));
      const registry = (path: string) =>
        JSON.stringify({ version: 1, active: "data", datasets: { data: { root: path } } });
      yield* Effect.promise(() => NodeFSP.writeFile(pointer, registry("./data")));
      const threadId = ThreadId.make("known");
      let scopes = new Set<AuthEnvironmentScope>(["filesystem:read", "orchestration:read"]);

      const otherWorkspace = yield* Effect.acquireRelease(
        Effect.promise(() => NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "traces-http-other-"))),
        (path) => Effect.promise(() => NodeFSP.rm(path, { recursive: true, force: true })),
      );
      yield* Effect.promise(async () => {
        await NodeFSP.mkdir(NodePath.join(otherWorkspace, ".t3"));
        await NodeFSP.mkdir(NodePath.join(otherWorkspace, "data"));
        await NodeFSP.writeFile(
          NodePath.join(otherWorkspace, ".t3/trace-pointers.json"),
          registry("./data"),
        );
        await NodeFSP.writeFile(
          NodePath.join(otherWorkspace, "data/cards.jsonl"),
          '{"trace_id":"other-workspace"}\n',
        );
      });
      const services = Layer.merge(
        Harness.layerWithRegistry({ name: "extension-http" }, Registry.layerFromAdapters([]), {
          runEffectWorker: false,
        }),
        ProjectStore.layer.pipe(Layer.provide(Sqlite.layerMemory)),
      );
      const context = yield* Layer.build(services);
      const orchestrator = yield* Effect.provide(Orchestrator.OrchestratorV2, context);
      for (const [index, id, workspace] of [
        [1, "known", root],
        [2, "other", otherWorkspace],
        [3, "missing-root", NodePath.join(root, "missing")],
        [4, "missing-project", null],
      ] as const) {
        const projectId = ProjectId.make("project-" + id);
        if (workspace) yield* addProject(projectId, workspace, index).pipe(Effect.provide(context));
        yield* orchestrator.dispatch({
          type: "thread.create",
          commandId: CommandId.make("create-" + id),
          threadId: ThreadId.make(id),
          projectId,
          title: id,
          modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "test" },
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: null,
          createdBy: "user",
          creationSource: "web",
        });
      }
      const routes = HttpApiBuilder.layer(TracesTestApi).pipe(
        Layer.provide(TracesHttp.layer),
        Layer.provide(Layer.succeedContext(context)),
        Layer.provide(
          Layer.succeed(EnvironmentAuthenticatedAuth, (effect) =>
            Effect.suspend(() =>
              effect.pipe(
                Effect.provideService(EnvironmentAuthenticatedPrincipal, {
                  sessionId: AuthSessionId.make("traces-test"),
                  subject: "test",
                  method: "bearer-access-token",
                  scopes,
                }),
              ),
            ),
          ),
        ),
        Layer.provide(HttpServer.layerServices),
        Layer.provide(NodeServices.layer),
      );
      const { handler, dispose } = HttpRouter.toWebHandler(routes, { disableLogger: true });
      yield* Effect.addFinalizer(() => Effect.promise(dispose));
      const call = (path: string, method = "GET", body?: string) =>
        Effect.promise(() =>
          handler(
            new Request(`http://localhost/api/extensions/traces/${path}`, {
              method,
              ...(body === undefined
                ? {}
                : { body, headers: { "content-type": "application/json" } }),
            }),
          ),
        );
      const json = (response: Response) => Effect.promise(() => response.json());
      const captain = (body: string) => call("../captains", "POST", body);
      vi.stubEnv("T3_FORK_CAPTAINS_ENABLED", "on");
      for (const partialScopes of [
        ["filesystem:read"],
        ["filesystem:read", "orchestration:operate"],
        ["filesystem:read", "terminal:operate"],
        ["orchestration:operate", "terminal:operate"],
      ] as AuthEnvironmentScope[][]) {
        scopes = new Set(partialScopes);
        expect((yield* captain('{"action":"list"}')).status).toBe(403);
      }
      scopes = new Set(["filesystem:read", "orchestration:operate", "terminal:operate"]);
      expect((yield* captain('{"action":"cancel","id":"../board"}')).status).toBe(400);
      const invalid = [
        {
          action: "saveInstruction",
          profileId: "accounting",
          file: "../SOUL.md",
          version: "a".repeat(64),
          text: "test",
        },
        {
          action: "saveInstruction",
          profileId: "accounting",
          file: "CREW.md",
          version: "a".repeat(64),
          text: "a".repeat(8001),
        },
        { action: "list", command: "unexpected" },
        {
          action: "runAutomation",
          profileId: "../accounting",
          automationId: "1",
          id: "2",
          revision: 0,
        },
      ];
      for (const request of invalid)
        expect((yield* captain(JSON.stringify(request))).status).toBe(400);
      for (const flag of ["T3_FORK_EXTENSIONS", "T3_FORK_CAPTAINS_ENABLED"]) {
        vi.stubEnv(flag, "off");
        expect((yield* captain('{"action":"list"}')).status).toBe(503);
        expect(yield* json(yield* call("gates"))).toMatchObject({ captainsEnabled: false });
        vi.stubEnv(flag, "on");
      }
      scopes = new Set(["filesystem:read", "orchestration:read"]);
      expect(yield* json(yield* call("capabilities"))).toMatchObject({
        cardWrite: false,
        workingRead: true,
      });
      const resolved = resolution(
        yield* json(yield* call("resolve", "POST", '{"threadId":"known"}')),
      );
      const source = resolved.sources[0]!.sourceId;
      const path = `sources/${source}/traces?threadId=known`;
      const page = tracePage(yield* json(yield* call(path)));
      expect(page.items).toHaveLength(1);
      const saveBody = {
        threadId,
        sourceId: source,
        cardId: page.items[0]!.id,
        expectedRevision: null,
        status: "approved",
        notes: "Verified",
      };
      const save = (value = saveBody) => call("local/review", "POST", JSON.stringify(value));
      vi.stubEnv("T3_FORK_TRACES_CARD_WRITE", "on");
      expect(yield* json(yield* call("capabilities"))).toMatchObject({ cardWrite: false });
      expect((yield* save()).status).toBe(403);
      expect(yield* Effect.promise(() => NodeFSP.readdir(NodePath.join(root, ".t3")))).toEqual([
        "trace-pointers.json",
      ]);
      for (const allowed of [
        ["filesystem:write", "filesystem:read"],
        ["filesystem:write", "orchestration:read"],
      ] as AuthEnvironmentScope[][]) {
        scopes = new Set(allowed);
        expect((yield* save()).status).toBe(403);
      }
      scopes = new Set(["filesystem:read", "filesystem:write", "orchestration:read"]);
      expect(yield* json(yield* call("capabilities"))).toMatchObject({ cardWrite: true });
      for (const flag of [
        "T3_FORK_TRACES_CARD_WRITE",
        "T3_FORK_EXTENSIONS",
        "T3_FORK_TRACES_ENABLED",
      ]) {
        vi.stubEnv(flag, "off");
        expect((yield* save()).status).toBe(503);
        expect(yield* Effect.promise(() => NodeFSP.readdir(NodePath.join(root, ".t3")))).toEqual([
          "trace-pointers.json",
        ]);
        vi.stubEnv(flag, "on");
      }
      for (const invalid of [
        { status: "bogus" },
        { notes: "x".repeat(8001) },
        { notes: "bad\u0000" },
        { sourceId: "../outside" },
        { cardId: "../outside" },
        { editedDecision: JSON.parse('{"__proto__":{}}') },
        { editedDecision: { constructor: {} } },
        { workspace: otherWorkspace },
      ]) {
        expect(
          (yield* call("local/review", "POST", JSON.stringify({ ...saveBody, ...invalid }))).status,
          JSON.stringify(invalid),
        ).toBe(400);
      }
      const savedResponse = yield* save();
      expect(savedResponse.status).toBe(200);
      const saved = reviewState(yield* json(savedResponse));
      expect(saved).toMatchObject({
        overlay: { status: "approved", notes: "Verified" },
        reviewRevision: expect.stringMatching(/^[a-f0-9]{64}$/),
      });
      expect(tracePage(yield* json(yield* call(path))).items[0]).toMatchObject(saved);
      expect(
        yield* json(yield* call(`sources/${source}/traces/${page.items[0]!.id}?threadId=known`)),
      ).toMatchObject({ ...saved, summary: saved });
      const directory = NodePath.join(root, ".t3/trace-review", source);
      const overlayPath = NodePath.join(
        directory,
        (yield* Effect.promise(() => NodeFSP.readdir(directory)))[0]!,
      );
      const overlayBytes = yield* Effect.promise(() => NodeFSP.readFile(overlayPath, "utf8"));
      const conflict = yield* save();
      expect(conflict.status).toBe(409);
      expect(yield* json(conflict)).toMatchObject({
        currentRevision: saved.reviewRevision,
        currentOverlay: saved.overlay,
      });
      expect(yield* Effect.promise(() => NodeFSP.readFile(overlayPath, "utf8"))).toBe(overlayBytes);
      expect(
        (yield* call("local/review", "POST", JSON.stringify({ ...saveBody, threadId: "other" })))
          .status,
      ).toBe(503);
      expect(
        yield* Effect.promise(() => NodeFSP.readdir(NodePath.join(otherWorkspace, ".t3"))),
      ).toEqual(["trace-pointers.json"]);
      vi.stubEnv("T3_FORK_TRACES_CARD_WRITE", "off");
      scopes = new Set(["filesystem:read", "orchestration:read"]);
      expect((yield* call("resolve", "POST", "{bad")).status).toBe(400);
      expect((yield* call("resolve", "POST", '{"workspace":"/forged"}')).status).toBe(400);
      const forgedWorkspace = resolution(
        yield* json(
          yield* call("resolve", "POST", JSON.stringify({ threadId, workspace: otherWorkspace })),
        ),
      );
      expect(forgedWorkspace.sources[0]!.sourceId).toBe(source);
      const otherSource = resolution(
        yield* json(yield* call("resolve", "POST", '{"threadId":"other"}')),
      ).sources[0]!.sourceId;
      expect(otherSource).not.toBe(source);
      expect((yield* call(`sources/${source}/traces?threadId=other`)).status).toBe(503);
      expect((yield* call(`sources/${otherSource}/traces?threadId=known`)).status).toBe(503);
      expect(
        tracePage(yield* json(yield* call(`sources/${otherSource}/traces?threadId=other`))).items[0]
          ?.trace_id,
      ).toBe("other-workspace");
      vi.stubEnv("PRIME_API_KEY", "synthetic");
      vi.stubEnv("T3_FORK_TRACES_PRIME_ENABLED", "off");
      expect((yield* call("prime/runs")).status).toBe(503);
      vi.stubEnv("T3_FORK_TRACES_PRIME_ENABLED", "on");
      vi.stubEnv("T3_FORK_TRACES_PRIME_ALLOWED_RUNS", "run_approved");
      scopes = new Set(["filesystem:read"]);
      expect((yield* call("prime/runs")).status).toBe(403);
      scopes = new Set(["filesystem:read", "orchestration:operate"]);
      expect((yield* call("prime/runs/run_other/traces")).status).toBe(403);
      expect(network).not.toHaveBeenCalled();
      scopes = new Set(["filesystem:read", "orchestration:read"]);
      for (const id of ["missing", "../../outside"]) {
        expect((yield* call("resolve", "POST", JSON.stringify({ threadId: id }))).status).toBe(503);
      }
      for (const id of ["missing-root", "missing-project"]) {
        expect((yield* call("resolve", "POST", JSON.stringify({ threadId: id }))).status).toBe(503);
      }
      for (const allowed of [
        [],
        ["filesystem:read"],
        ["orchestration:read"],
      ] as AuthEnvironmentScope[][]) {
        scopes = new Set(allowed);
        expect((yield* call("resolve", "POST", '{"threadId":"known"}')).status).toBe(403);
      }
      scopes = new Set(["filesystem:read", "orchestration:read"]);
      for (const value of ["{malformed", registry("../outside")]) {
        yield* Effect.promise(() => NodeFSP.writeFile(pointer, value));
        const result = resolution(
          yield* json(yield* call("resolve", "POST", '{"threadId":"known"}')),
        );
        expect(result.status === "invalid" || result.sources[0]?.status === "forbidden").toBe(true);
        expect((yield* call(path)).status).toBe(503);
        expect(yield* Effect.promise(() => NodeFSP.readFile(pointer, "utf8"))).toBe(value);
      }
      const outside = yield* Effect.acquireRelease(
        Effect.promise(() => NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "traces-outside-"))),
        (path) => Effect.promise(() => NodeFSP.rm(path, { recursive: true, force: true })),
      );
      yield* Effect.promise(() =>
        NodeFSP.symlink(outside, NodePath.join(root, "linked"), "junction"),
      );
      yield* Effect.promise(() => NodeFSP.writeFile(pointer, registry("./linked")));
      expect(
        resolution(yield* json(yield* call("resolve", "POST", '{"threadId":"known"}'))).sources[0]
          ?.status,
      ).toBe("forbidden");
      expect((yield* call(path)).status).toBe(503);
      yield* Effect.promise(() => NodeFSP.writeFile(pointer, registry("./data")));
      const forged = Buffer.from(JSON.stringify(["../data/cards.jsonl", 0, 10, "hash"])).toString(
        "base64url",
      );
      expect((yield* call(`sources/${source}/traces/${forged}?threadId=known`)).status).toBe(503);
      for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
        const response = yield* call(
          `sources/${source}/traces/${page.items[0]!.id}?threadId=known`,
          method,
          "{}",
        );
        expect([404, 405]).toContain(response.status);
      }
      for (const flag of ["T3_FORK_EXTENSIONS", "T3_FORK_TRACES_ENABLED"]) {
        vi.stubEnv(flag, "off");
        for (const endpoint of ["capabilities", path, "prime/runs", "prime/runs/run_test/traces"]) {
          expect((yield* call(endpoint)).status).toBe(503);
        }
        expect((yield* call("resolve", "POST", '{"threadId":"known"}')).status).toBe(503);
        expect(yield* json(yield* call("gates"))).toMatchObject({ tracesSurfaceEnabled: false });
        vi.stubEnv(flag, "on");
      }
      vi.stubEnv("T3_FORK_PRESETS_ENABLED", "off");
      expect(yield* json(yield* call("gates"))).toEqual({
        tracesSurfaceEnabled: true,
        promptModifiersEnabled: false,
      });
      expect((yield* call("capabilities")).status).toBe(200);
      expect(yield* Effect.promise(() => NodeFSP.readFile(card, "utf8"))).toBe(bytes);
      expect(yield* Effect.promise(() => NodeFSP.readFile(pointer, "utf8"))).toBe(
        registry("./data"),
      );
      expect(network).not.toHaveBeenCalled();
    }).pipe(Effect.scoped),
);
