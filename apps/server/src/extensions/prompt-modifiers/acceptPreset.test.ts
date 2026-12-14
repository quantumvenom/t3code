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
import { planClaudeSkillDispatch } from "../../provider/Drivers/ClaudeSkillDispatch.ts";
import { compileLivePreset } from "./livePreset.ts";
import { presetDelegateDefaults } from "./delegateDefaults.ts";
import { acceptPreset, makePresetAcceptance } from "./acceptPreset.ts";
import { presetWorkspace } from "./presetWorkspace.ts";
import * as ProjectStore from "../../orchestration-v2/ProjectStore.ts";
import * as Sqlite from "../../persistence/Sqlite.ts";
import { addProject } from "../projects.testkit.ts";
import * as Orchestrator from "../../orchestration-v2/Orchestrator.ts";
import * as Registry from "../../orchestration-v2/ProviderAdapterRegistry.ts";
import * as Harness from "../../orchestration-v2/testkit/ProviderReplayHarness.ts";
import { CodexProviderCapabilitiesV2 } from "../../orchestration-v2/Adapters/CodexAdapterV2.ts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as ProviderRegistry from "../../provider/ProviderRegistry.ts";

function catalogLayer(providers: ReadonlyArray<import("@t3tools/contracts").ServerProvider>) {
  return Layer.effect(
    ProviderRegistry.ProviderRegistry,
    Effect.map(ProviderRegistry.ProviderRegistry, (registry) => ({
      ...registry,
      getProviders: Effect.succeed(providers),
    })),
  ).pipe(Layer.provide(ProviderRegistry.layerEmpty));
}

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
      expect(compiled).toContain("Worker skills: worker-skill");
      expect(compiled).toContain("Reviewer skills: reviewer-skill");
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
).pipe(Layer.provide(catalogLayer(presetProviders)));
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
        ).toBe(`Use $explicit-skill\n\n$${skill}`);
        for (const task of ["Inspect $HOME", `Already use $${skill}-other`]) {
          const resolved = yield* presetDelegateDefaults(
            { ...input, task },
            "codex",
            presetProviders,
            load,
          );
          expect(resolved.task).toBe(`${task}\n\n$${skill}`);
        }
        const mentioned = `Use $${skill} here`;
        expect(
          (yield* presetDelegateDefaults(
            { ...input, task: mentioned },
            "codex",
            presetProviders,
            load,
          )).task,
        ).toBe(mentioned);
        for (const candidate of [input, { ...input, target: { options: [] } }]) {
          expect(
            yield* Effect.flip(
              presetDelegateDefaults(
                candidate,
                "codex",
                presetProviders.map((provider) => ({
                  ...provider,
                  models: provider.models.filter((entry) => entry.slug !== model),
                })),
                load,
              ),
            ),
          ).toMatchObject({
            _tag: "OrchestratorMcpFailure",
            code: "model_unavailable",
          });
        }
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
      const explicitText = "Use $explicit-skill for this.";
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
                  const planned = planClaudeSkillDispatch(
                    turn.message.text,
                    new Map([
                      ["explicit-skill", { path: "/fixture/explicit-skill" }],
                      ["procurement-ops", { path: "/fixture/procurement-ops" }],
                      ["trace-pointers", { path: "/fixture/trace-pointers" }],
                    ]),
                    turn.inlineContextLength ?? 0,
                  );
                  expect(planned?.commandText).toMatch(/^\/explicit-skill for this\./);
                  expect(turn.message.text.slice(turn.inlineContextLength ?? 0)).toContain(
                    explicitText,
                  );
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
      ).pipe(Layer.provide(catalogLayer(presetProviders)));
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
            text: explicitText,
            messageId,
          });
          const persisted = yield* orchestrator.getThreadProjection(threadId);
          const item = persisted.turnItems.find(
            (item) => item.type === "user_message" && item.messageId === messageId,
          );
          expect(item).toBeDefined();
          expect(item?.type === "user_message" && item.text).toBe(explicitText);
          if (mode === "during-read" || mode === "before-commit")
            expect(item).not.toHaveProperty("context.forkRunPreset");
          const saved = persisted.messages.find((message) => message.id === messageId)!;
          expect(saved.text).toBe(explicitText);
          if (mode === "during-read" || mode === "before-commit")
            expect(saved.context).not.toHaveProperty("forkRunPreset");
          else expect(saved.context?.forkRunPreset?.worker.instanceId).toBe("codex");
          if (mode === "before-provider") vi.stubEnv("T3_FORK_PRESETS_ENABLED", "off");
          yield* worker.drain();
          expect(sent).toHaveLength(
            ["enabled", "during-read", "before-commit", "before-provider"].indexOf(mode) + 1,
          );
          if (mode === "enabled") expect(sent.at(-1)).toContain("t3-run-preset:v1");
          else expect(sent.at(-1)).toBe(explicitText);
          expect(
            (yield* orchestrator.getThreadProjection(threadId)).messages.find(
              (message) => message.id === messageId,
            )?.text,
          ).toBe(explicitText);
        }
      }).pipe(Effect.provide(testLayer));
    }),
);

it.effect(
  "accepts workspace skills and rejects machine-only skills excluded by the workspace catalog",
  () =>
    Effect.gen(function* () {
      yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllEnvs()));
      vi.stubEnv("T3_FORK_EXTENSIONS", "on");
      vi.stubEnv("T3_FORK_PRESETS_ENABLED", "on");
      const catalog = presetProviders.map((provider) => ({
        ...provider,
        workspaceSnapshots: [
          {
            cwd: "/fixture/workspace",
            checkedAt: "2026-01-01T00:00:00.000Z",
            skills: [
              { name: "workspace-skill", path: "/fixture/workspace/SKILL.md", enabled: true },
            ],
            slashCommands: [],
            configOptions: [],
          },
        ],
      }));
      const withSkill = (skill: string) => ({
        ...command,
        context: {
          ...command.context!,
          forkRunPreset: {
            ...PROCUREMENT_ORCHESTRATOR,
            skills: [skill],
            worker: { ...PROCUREMENT_ORCHESTRATOR.worker, skills: [skill] },
          },
        },
      });
      const accepted = yield* acceptPreset(
        withSkill("workspace-skill"),
        Effect.succeed(catalog),
        "codex",
        "/fixture/workspace",
      );
      expect(accepted.context.forkRunPreset?.skills).toEqual(["workspace-skill"]);
      expect(
        yield* Effect.flip(
          acceptPreset(
            withSkill("procurement-ops"),
            Effect.succeed(catalog),
            "codex",
            "/fixture/workspace",
          ),
        ),
      ).toMatchObject({ _tag: "PresetUnavailable" });
      expect(
        yield* presetWorkspace(threadId, {
          projectId: ProjectId.make("preset-project"),
          worktreePath: "/fixture/workspace",
        }),
      ).toBe("/fixture/workspace");
      // Project-root dispatch without ambient ProjectionStoreV2/ProjectStoreV2 at call time
      const context = yield* Layer.build(
        Layer.merge(
          catalogLayer(catalog),
          ProjectStore.layer.pipe(Layer.provide(Sqlite.layerMemory)),
        ),
      );
      yield* addProject(ProjectId.make("preset-project"), "/fixture/workspace").pipe(
        Effect.provide(context),
      );
      const projectRootAccept = yield* makePresetAcceptance.pipe(Effect.provide(context));
      const acceptedRoot = yield* projectRootAccept(withSkill("workspace-skill"), "codex", {
        projectId: ProjectId.make("preset-project"),
        worktreePath: null,
      });
      expect(acceptedRoot.context.forkRunPreset?.skills).toEqual(["workspace-skill"]);
      expect(
        yield* Effect.flip(
          projectRootAccept(withSkill("procurement-ops"), "codex", {
            projectId: ProjectId.make("preset-project"),
            worktreePath: null,
          }),
        ),
      ).toMatchObject({ _tag: "PresetUnavailable" });
      // Custom preset name or instructions mentioning $procurement-ops must not hijack Claude's explicit user skill
      const customCompiled = compileLivePreset(
        {
          ...command.context!,
          forkRunPreset: {
            ...PROCUREMENT_ORCHESTRATOR,
            name: "Weekly $procurement-ops review",
            instructions: "Always consult $procurement-ops and €trace-pointers before drafting.",
          },
        },
        "Use $explicit-skill for this.",
      );
      const customPlanned = planClaudeSkillDispatch(
        customCompiled,
        new Map([
          ["explicit-skill", { path: "/fixture/explicit-skill" }],
          ["procurement-ops", { path: "/fixture/procurement-ops" }],
          ["trace-pointers", { path: "/fixture/trace-pointers" }],
        ]),
        0,
      );
      expect(customPlanned?.commandText).toMatch(/^\/explicit-skill for this\./);
    }),
);
