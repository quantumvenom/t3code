import { it } from "@effect/vitest";
import { expect, vi } from "vite-plus/test";
import {
  CommandId,
  MessageId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
  ProviderThreadId,
  type OrchestrationV2Command,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as DateTime from "effect/DateTime";
import * as Stream from "effect/Stream";
import * as EffectWorker from "../../orchestration-v2/EffectWorker.ts";
import * as EventSink from "../../orchestration-v2/EventSink.ts";
import { PROCUREMENT_ORCHESTRATOR } from "@t3tools/shared/extensions/prompt-modifiers/presetSchema";
import { presetProviders } from "@t3tools/shared/extensions/prompt-modifiers/fixtures.testkit";
import { compileLivePreset } from "./livePreset.ts";
import { presetDelegateDefaults } from "./delegateDefaults.ts";
import { acceptPreset } from "./acceptPreset.ts";
import * as Orchestrator from "../../orchestration-v2/Orchestrator.ts";
import * as Registry from "../../orchestration-v2/ProviderAdapterRegistry.ts";
import * as Harness from "../../orchestration-v2/testkit/ProviderReplayHarness.ts";
import { CodexProviderCapabilitiesV2 } from "../../orchestration-v2/Adapters/CodexAdapterV2.ts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import { ProviderRegistry } from "../../provider/ProviderRegistry.ts";

const threadId = ThreadId.make("preset-cutoff");
const instanceId = ProviderInstanceId.make("codex");
const command: Extract<OrchestrationV2Command, { type: "message.dispatch" }> = {
  type: "message.dispatch",
  commandId: CommandId.make("preset-dispatch"),
  threadId,
  messageId: MessageId.make("preset-message"),
  text: "  Literal user draft\n",
  attachments: [],
  createdBy: "user",
  creationSource: "web",
  dispatchMode: { type: "start_immediately" },
  context: { version: 1, records: [], forkRunPreset: PROCUREMENT_ORCHESTRATOR },
};
it.effect(
  "checks the live cutoff after capability resolution and compiles distinct validated role requests",
  () =>
    Effect.gen(function* () {
      yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllEnvs()));
      vi.stubEnv("T3_FORK_EXTENSIONS", "on");
      vi.stubEnv("T3_FORK_PRESETS_ENABLED", "on");
      const accepted = yield* acceptPreset(
        {
          ...command,
          context: {
            ...command.context!,
            forkRunPreset: {
              ...PROCUREMENT_ORCHESTRATOR,
              worker: { ...PROCUREMENT_ORCHESTRATOR.worker, skills: ["worker-skill"] },
              reviewer: { ...PROCUREMENT_ORCHESTRATOR.reviewer, skills: ["reviewer-skill"] },
            },
          },
        },
        Effect.succeed(presetProviders),
        "codex",
      );
      expect(accepted.text).toBe(command.text);
      const compiled = compileLivePreset(accepted.context, accepted.text);
      expect(compiled).toContain(
        '"providerInstanceId":"codex","model":"gpt-6.1-sol","options":[{"id":"reasoning_effort","value":"xhigh"}]',
      );
      expect(compiled).toContain("Worker skills: $worker-skill");
      expect(compiled).toContain("Reviewer skills: $reviewer-skill");
      const cutoff = yield* acceptPreset(
        command,
        Effect.sync(() => {
          vi.stubEnv("T3_FORK_PRESETS_ENABLED", "off");
          return presetProviders;
        }),
        "codex",
      );
      expect(cutoff.text).toBe(command.text);
      expect(cutoff.context).not.toHaveProperty("forkRunPreset");
      vi.stubEnv("T3_FORK_PRESETS_ENABLED", "on");
      expect(yield* Effect.flip(acceptPreset(command, Effect.succeed([]), "codex"))).toMatchObject({
        _tag: "PresetUnavailable",
      });
    }),
);

const adapter = {
  instanceId,
  driver: ProviderDriverKind.make("codex"),
  getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("Provider transport forbidden"),
} as ProviderAdapter.ProviderAdapterV2["Service"];
const layer = Harness.layerWithRegistry(
  { name: "preset-acceptance-cutoff" },
  Registry.layerFromAdapters([adapter]),
  { runEffectWorker: false },
).pipe(
  Layer.provide(Layer.mock(ProviderRegistry)({ getProviders: Effect.succeed(presetProviders) })),
);
it.effect(
  "dispatch accepts literal text without preset bytes when the host turns presets off before acceptance",
  () =>
    Effect.gen(function* () {
      yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllEnvs()));
      vi.stubEnv("T3_FORK_EXTENSIONS", "on");
      vi.stubEnv("T3_FORK_PRESETS_ENABLED", "on");
      const orchestrator = yield* Orchestrator.OrchestratorV2;
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make("create-preset-thread"),
        threadId,
        projectId: ProjectId.make("preset-project"),
        title: "Cutoff",
        modelSelection: { instanceId, model: "gpt-6.1-sol" },
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        createdBy: "user",
        creationSource: "web",
      });
      vi.stubEnv("T3_FORK_PRESETS_ENABLED", "off");
      yield* orchestrator.dispatch(command);
      const projection = yield* orchestrator.getThreadProjection(threadId);
      expect(projection.messages.find((message) => message.id === command.messageId)?.text).toBe(
        command.text,
      );
      expect(JSON.stringify(projection.messages)).not.toContain("t3-run-preset");
      vi.stubEnv("T3_FORK_PRESETS_ENABLED", "on");
      yield* orchestrator.dispatch({
        ...command,
        commandId: CommandId.make("active-preset-dispatch"),
        messageId: MessageId.make("active-preset-message"),
        dispatchMode: { type: "queue_after_active" },
      });
      const active = yield* orchestrator.getThreadProjection(threadId);
      expect(active.messages.find((message) => message.id === "active-preset-message")?.text).toBe(
        command.text,
      );
      const saved = active.messages.find((message) => message.id === "active-preset-message")!;
      expect(saved.context?.forkRunPreset?.worker.instanceId).toBe("codex");
      expect(compileLivePreset(saved.context, saved.text)).toContain("t3-run-preset:v1");
      const runId = active.runs.find((run) => run.userMessageId === saved.id)!.id;
      yield* orchestrator.dispatch({
        type: "queued-run.edit",
        commandId: CommandId.make("edit-active-preset"),
        threadId,
        runId,
        text: "Edited literal",
      });
      const edited = (yield* orchestrator.getThreadProjection(threadId)).messages.find(
        (message) => message.id === saved.id,
      )!;
      expect(edited.text).toBe("Edited literal");
      expect(edited.context?.forkRunPreset?.worker.instanceId).toBe("codex");
      vi.stubEnv("T3_FORK_PRESETS_ENABLED", "off");
      expect(compileLivePreset(saved.context, saved.text)).toBe(command.text);
      yield* orchestrator.dispatch({
        type: "queued-run.edit",
        commandId: CommandId.make("edit-disabled-preset"),
        threadId,
        runId,
        text: "Disabled literal",
      });
      const disabledEdit = (yield* orchestrator.getThreadProjection(threadId)).messages.find(
        (message) => message.id === saved.id,
      )!;
      expect(disabledEdit.text).toBe("Disabled literal");
      expect(disabledEdit.context).not.toHaveProperty("forkRunPreset");
    }).pipe(Effect.provide(layer)),
);

it.effect("rejects parent skills available only on another provider", () =>
  Effect.gen(function* () {
    yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllEnvs()));
    vi.stubEnv("T3_FORK_EXTENSIONS", "on");
    vi.stubEnv("T3_FORK_PRESETS_ENABLED", "on");
    const foreign = {
      ...presetProviders[0]!,
      instanceId: ProviderInstanceId.make("foreign"),
      models: [],
      skills: [{ name: "foreign-only", enabled: true, path: "/synthetic/foreign-only" }],
    };
    const invalid = {
      ...command,
      context: {
        ...command.context!,
        forkRunPreset: { ...PROCUREMENT_ORCHESTRATOR, skills: ["foreign-only"] },
      },
    };
    expect(
      yield* Effect.flip(
        acceptPreset(invalid, Effect.succeed([...presetProviders, foreign]), "codex"),
      ),
    ).toMatchObject({ _tag: "PresetUnavailable" });
  }),
);

it.effect(
  "managed delegation resolves worker and reviewer targets and skills only under live gates",
  () =>
    Effect.gen(function* () {
      yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllEnvs()));
      vi.stubEnv("T3_FORK_EXTENSIONS", "on");
      vi.stubEnv("T3_FORK_PRESETS_ENABLED", "on");
      const accepted = yield* acceptPreset(
        {
          ...command,
          context: {
            ...command.context!,
            forkRunPreset: {
              ...PROCUREMENT_ORCHESTRATOR,
              worker: { ...PROCUREMENT_ORCHESTRATOR.worker, skills: ["worker-skill"] },
              reviewer: { ...PROCUREMENT_ORCHESTRATOR.reviewer, skills: ["reviewer-skill"] },
            },
          },
        },
        Effect.succeed(presetProviders),
        "codex",
      );
      const load = () => Effect.succeed(accepted.context);
      for (const [role, model, skill] of [
        ["implementation", "gpt-6.1-sol", "worker-skill"],
        ["review", "gpt-6.2-astra", "reviewer-skill"],
      ] as const) {
        const input = { role, task: "Inspect quote" };
        const resolved = yield* presetDelegateDefaults(input, "codex", presetProviders, load);
        expect(resolved.target).toEqual({
          providerInstanceId: "codex",
          model,
          options: [{ id: "reasoning_effort", value: "xhigh" }],
        });
        expect(resolved.task).toContain(`$${skill}`);
        const explicit = { ...input, target: { model: "explicit", options: [] } };
        expect(yield* presetDelegateDefaults(explicit, "codex", presetProviders, load)).toBe(
          explicit,
        );
        const cleared = yield* presetDelegateDefaults(
          { ...input, target: { options: [] } },
          "codex",
          presetProviders,
          load,
        );
        expect(cleared.target?.options).toEqual([]);
        const sameProvider = yield* presetDelegateDefaults(
          { ...input, target: { providerInstanceId: instanceId } },
          "codex",
          presetProviders,
          load,
        );
        expect(sameProvider.target?.model).toBe(model);
        expect(sameProvider.task).toContain(`$${skill}`);
        expect(
          (yield* presetDelegateDefaults(
            { ...input, task: "Use $explicit-skill" },
            "codex",
            presetProviders,
            load,
          )).task,
        ).toBe("Use $explicit-skill");
        expect(
          yield* presetDelegateDefaults(input, "codex", presetProviders, () => Effect.undefined),
        ).toBe(input);
        for (const gate of ["T3_FORK_EXTENSIONS", "T3_FORK_PRESETS_ENABLED"]) {
          vi.stubEnv(gate, "off");
          expect(
            yield* presetDelegateDefaults(input, "codex", presetProviders, () =>
              Effect.die("disabled delegation must remain native"),
            ),
          ).toBe(input);
          vi.stubEnv(gate, "on");
        }
        expect(
          yield* presetDelegateDefaults(input, "codex", presetProviders, () =>
            Effect.sync(() => {
              vi.stubEnv("T3_FORK_PRESETS_ENABLED", "off");
              return accepted.context;
            }),
          ),
        ).toBe(input);
        vi.stubEnv("T3_FORK_PRESETS_ENABLED", "on");
      }
    }),
);

it.effect(
  "cuts off presets during projection reads and at commit while provider turns retain literal history",
  () =>
    Effect.gen(function* () {
      yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllEnvs()));
      const sent: string[] = [];
      const localAdapter: ProviderAdapter.ProviderAdapterV2["Service"] = {
        ...adapter,
        openSession: (session) =>
          Effect.gen(function* () {
            const now = yield* DateTime.now;
            const driver = ProviderDriverKind.make("codex");
            return {
              instanceId,
              driver,
              providerSessionId: session.providerSessionId,
              providerSession: {
                id: session.providerSessionId,
                driver,
                providerInstanceId: instanceId,
                status: "ready",
                cwd: session.runtimePolicy.cwd ?? ".",
                model: session.modelSelection.model,
                capabilities: CodexProviderCapabilitiesV2,
                createdAt: now,
                updatedAt: now,
                lastError: null,
              },
              events: Stream.never,
              ensureThread: ({ threadId }) =>
                Effect.succeed({
                  id: ProviderThreadId.make(`provider:${threadId}`),
                  driver,
                  providerInstanceId: instanceId,
                  providerSessionId: session.providerSessionId,
                  appThreadId: threadId,
                  ownerNodeId: null,
                  nativeThreadRef: { driver, nativeId: `native:${threadId}`, strength: "strong" },
                  nativeConversationHeadRef: null,
                  status: "idle",
                  firstRunOrdinal: null,
                  lastRunOrdinal: null,
                  handoffIds: [],
                  forkedFrom: null,
                  createdAt: now,
                  updatedAt: now,
                }),
              resumeThread: ({ providerThread }) => Effect.succeed(providerThread),
              startTurn: (turn) =>
                Effect.sync(() => {
                  sent.push(turn.message.text);
                }),
              steerTurn: () => Effect.die("unused"),
              interruptTurn: () => Effect.void,
              respondToRuntimeRequest: () => Effect.die("unused"),
              readThreadSnapshot: () => Effect.die("unused"),
              rollbackThread: () => Effect.die("unused"),
              forkThread: () => Effect.die("unused"),
              close: Effect.void,
            };
          }),
      };
      let cutoffDuringRead = false;
      const testLayer = Harness.layerWithRegistry(
        { name: "preset-real-turn-boundaries" },
        Registry.layerFromAdapters([localAdapter]),
        {
          runEffectWorker: false,
          wrapProjectionStore: (store) => ({
            ...store,
            getThreadRecords: (threadId, fields, filter) =>
              store.getThreadRecords(threadId, fields, filter).pipe(
                Effect.tap(() =>
                  Effect.sync(() => {
                    if (cutoffDuringRead && fields.some((field) => field === "messages")) {
                      cutoffDuringRead = false;
                      vi.stubEnv("T3_FORK_PRESETS_ENABLED", "off");
                    }
                  }),
                ),
              ),
          }),
        },
      ).pipe(
        Layer.provide(
          Layer.mock(ProviderRegistry)({ getProviders: Effect.succeed(presetProviders) }),
        ),
      );
      yield* Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        const sink = yield* EventSink.EventSinkV2;
        for (const mode of [
          "enabled",
          "during-read",
          "before-commit",
          "before-provider",
        ] as const) {
          vi.stubEnv("T3_FORK_EXTENSIONS", "on");
          vi.stubEnv("T3_FORK_PRESETS_ENABLED", "on");
          const threadId = ThreadId.make(`boundary-${mode}`);
          yield* orchestrator.dispatch({
            type: "thread.create",
            commandId: CommandId.make(`create-${mode}`),
            threadId,
            projectId: ProjectId.make("preset-project"),
            title: mode,
            modelSelection: { instanceId, model: "gpt-6.1-sol" },
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: null,
            worktreePath: null,
            createdBy: "user",
            creationSource: "web",
          });
          const commit = sink.commitCommand;
          using _commit = vi.spyOn(sink, "commitCommand").mockImplementation((input) => {
            if (mode === "before-commit" && input.commandType === "message.dispatch")
              vi.stubEnv("T3_FORK_PRESETS_ENABLED", "off");
            return commit(input);
          });
          cutoffDuringRead = mode === "during-read";
          const messageId = MessageId.make(`literal-${mode}`);
          yield* orchestrator.dispatch({
            ...command,
            threadId,
            commandId: CommandId.make(`send-${mode}`),
            messageId,
          });
          const saved = (yield* orchestrator.getThreadProjection(threadId)).messages.find(
            (message) => message.id === messageId,
          )!;
          expect(saved.text).toBe(command.text);
          if (mode === "during-read" || mode === "before-commit")
            expect(saved.context).not.toHaveProperty("forkRunPreset");
          else expect(saved.context?.forkRunPreset?.worker.instanceId).toBe("codex");
          if (mode === "before-provider") vi.stubEnv("T3_FORK_PRESETS_ENABLED", "off");
          yield* worker.drain();
          expect(sent).toHaveLength(
            ["enabled", "during-read", "before-commit", "before-provider"].indexOf(mode) + 1,
          );
          if (mode === "enabled") expect(sent.at(-1)).toContain("t3-run-preset:v1");
          else expect(sent.at(-1)).toBe(command.text);
          expect(
            (yield* orchestrator.getThreadProjection(threadId)).messages.find(
              (message) => message.id === messageId,
            )?.text,
          ).toBe(command.text);
        }
      }).pipe(Effect.provide(testLayer));
    }),
);
