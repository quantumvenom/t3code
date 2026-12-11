import { it } from "@effect/vitest";
import { expect, vi } from "vite-plus/test";
import {
  CommandId,
  MessageId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
  type OrchestrationV2Command,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { PROCUREMENT_ORCHESTRATOR } from "@t3tools/shared/extensions/prompt-modifiers/presetSchema";
import { presetProviders } from "@t3tools/shared/extensions/prompt-modifiers/fixtures.testkit";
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
      );
      expect(accepted.text.startsWith(command.text)).toBe(true);
      expect(accepted.text).toContain(
        '"providerInstanceId":"codex","model":"gpt-6.1-sol","options":[{"id":"reasoning_effort","value":"xhigh"}]',
      );
      expect(accepted.text).toContain("Worker skills: $worker-skill");
      expect(accepted.text).toContain("Reviewer skills: $reviewer-skill");
      const cutoff = yield* acceptPreset(
        command,
        Effect.sync(() => {
          vi.stubEnv("T3_FORK_PRESETS_ENABLED", "off");
          return presetProviders;
        }),
      );
      expect(cutoff.text).toBe(command.text);
      expect(cutoff.context).not.toHaveProperty("forkRunPreset");
      vi.stubEnv("T3_FORK_PRESETS_ENABLED", "on");
      expect(yield* Effect.flip(acceptPreset(command, Effect.succeed([])))).toMatchObject({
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
      expect(
        active.messages.find((message) => message.id === "active-preset-message")?.text,
      ).toContain("t3-run-preset:v1");
    }).pipe(Effect.provide(layer)),
);
