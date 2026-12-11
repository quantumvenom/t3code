import { describe, expect, it, vi } from "vite-plus/test";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import {
  applyPreset,
  presetInstructions,
  type PresetInput,
} from "@t3tools/shared/extensions/prompt-modifiers/applyPreset";
import {
  PROCUREMENT_ORCHESTRATOR,
  parsePreset,
  validatePresetCapabilities,
} from "@t3tools/shared/extensions/prompt-modifiers/presetSchema";
import { resolveMultipleModelTargets } from "../../components/chat/chatViewSend";
import {
  EnvironmentId,
  ThreadId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { deriveProviderInstanceEntries } from "../../providerInstances";
import { useComposerDraftStore } from "../../composerDraftStore";
import { readForkExtensionGates } from "../serverGates";
import { usePresetStore, presetScope, snapshotPresetForSend } from "./presetStore";
import { presetProviders } from "@t3tools/shared/extensions/prompt-modifiers/fixtures.testkit";
vi.mock("../forkExtensions", () => ({ tracesSurfaceEnabled: true, promptModifiersEnabled: true }));
vi.mock("../../state/server", async () => {
  const { Atom } = await import("effect/reactivity");
  const { presetProviders } =
    await import("@t3tools/shared/extensions/prompt-modifiers/fixtures.testkit");
  return { serverEnvironment: { providersValueAtom: () => Atom.make(presetProviders) } };
});

vi.mock("../serverGates", () => ({ readForkExtensionGates: vi.fn() }));

describe("run preset send contract", () => {
  it("clears even stale selections when the owning server disables presets and fails closed on unavailable gates", async () => {
    const environmentId = EnvironmentId.make("environment-a");
    const target = { environmentId, threadId: ThreadId.make("thread-a") };
    const scope = presetScope(environmentId, target);
    usePresetStore.setState({ definitions: {}, selections: {} });
    useComposerDraftStore.getState().setPrompt(target, "Original");
    usePresetStore.getState().select(scope, { ...PROCUREMENT_ORCHESTRATOR, revision: 99 });
    vi.mocked(readForkExtensionGates).mockResolvedValue(
      AsyncResult.success({ tracesSurfaceEnabled: true, promptModifiersEnabled: false }),
    );
    const disabled = await snapshotPresetForSend(environmentId, target, "Original");
    expect(disabled).toEqual({ preset: null });
    expect(usePresetStore.getState().selections[scope]).toBeUndefined();
    const input = { kind: "provider" as const, text: "Original" };
    expect(applyPreset(disabled.preset, input)).toBe(input);
    usePresetStore.getState().select(scope, PROCUREMENT_ORCHESTRATOR);
    vi.mocked(readForkExtensionGates).mockResolvedValue(AsyncResult.failure(Cause.die("offline")));
    expect(await snapshotPresetForSend(environmentId, target, input.text, false, "codex")).toEqual({
      error: "unavailable",
    });
    expect(await snapshotPresetForSend(environmentId, target, "/compact")).toEqual({
      preset: null,
      bypassed: true,
    });
    vi.mocked(readForkExtensionGates).mockClear();
    expect(await snapshotPresetForSend(environmentId, target, "Approval feedback", true)).toEqual({
      preset: null,
      bypassed: true,
    });
    expect(readForkExtensionGates).not.toHaveBeenCalled();
    vi.mocked(readForkExtensionGates).mockResolvedValue(
      AsyncResult.success({ tracesSurfaceEnabled: false, promptModifiersEnabled: true }),
    );
    expect(await snapshotPresetForSend(environmentId, target, input.text, false, "codex")).toEqual({
      preset: validatePresetCapabilities(PROCUREMENT_ORCHESTRATOR, presetProviders, "codex"),
    });
    expect(await snapshotPresetForSend(EnvironmentId.make("other"), target, input.text)).toEqual({
      preset: null,
    });
    usePresetStore.setState({ definitions: {}, selections: {} });
  });
  it("returns the original envelope and exact bytes when Off for all dispatch categories", () => {
    for (const kind of [
      "provider",
      "slash_command",
      "pending_question",
      "queue_control",
    ] as const) {
      for (const text of [
        "",
        "  Keep whitespace\n",
        "/compact",
        "$procurement-ops Quote",
        "x".repeat(32_000),
      ]) {
        const envelope = {
          kind,
          text,
          attachments: [{ id: "attachment" }],
          nativeModel: { id: "parent", effort: "high" },
        };
        expect(applyPreset(null, envelope)).toBe(envelope);
        expect(new TextEncoder().encode(applyPreset(null, envelope).text)).toEqual(
          new TextEncoder().encode(text),
        );
      }
    }
  });

  it("keeps slash commands, pending answers and queue controls byte-identical while active", () => {
    const providerSlash = { kind: "provider" as const, text: " /compact preserve focus" };
    expect(applyPreset(PROCUREMENT_ORCHESTRATOR, providerSlash)).toBe(providerSlash);
    for (const kind of ["slash_command", "pending_question", "queue_control"] as const) {
      const input = { kind, text: "/feedback answer" };
      expect(applyPreset(PROCUREMENT_ORCHESTRATOR, input)).toBe(input);
    }
  });

  it("uses exactly the previewed instructions once across retries without changing user text or native fields", () => {
    const input: PresetInput & { nativeOptions: object } = {
      kind: "provider",
      text: "Inspect this quote. $procurement-ops",
      nativeOptions: { effort: "low" },
    };
    const applied = applyPreset(PROCUREMENT_ORCHESTRATOR, input);
    expect(applied.text).toBe(
      `${input.text}\n\n${presetInstructions(PROCUREMENT_ORCHESTRATOR, input.text)}`,
    );
    expect(applied.nativeOptions).toBe(input.nativeOptions);
    expect(applyPreset(PROCUREMENT_ORCHESTRATOR, applied)).toBe(applied);
    expect(applied.text.match(/\$procurement-ops/g)).toHaveLength(1);
    expect(applied.text.match(/\$trace-pointers/g)).toBeNull();
    expect(applied.text).toContain("Parent skills: trace-pointers");
    const plain = applyPreset(PROCUREMENT_ORCHESTRATOR, {
      kind: "provider",
      text: "Inspect this quote.",
    });
    expect(plain.text).toContain("Parent skills: $procurement-ops $trace-pointers");
    expect(parsePreset({ ...PROCUREMENT_ORCHESTRATOR, skills: ["../../secret"] })).toBeNull();
  });

  it("refuses active presets for multiple parents while Off preserves native selections", () => {
    const provider: ServerProvider = {
      instanceId: ProviderInstanceId.make("codex"),
      driver: ProviderDriverKind.make("codex"),
      enabled: true,
      installed: true,
      version: null,
      status: "ready",
      auth: { status: "authenticated" },
      checkedAt: "2026-12-10T00:00:00Z",
      models: [],
      slashCommands: [],
      skills: [],
    };
    const selections = ["parent-a", "parent-b"].map((model) => ({
      instanceId: provider.instanceId,
      model,
    }));
    const input = {
      selections,
      providerInstanceEntries: deriveProviderInstanceEntries([provider]),
      messageText: "Inspect quote",
    };
    const raw = resolveMultipleModelTargets(input);
    expect(resolveMultipleModelTargets({ ...input, preset: null })).toEqual(raw);
    const active = resolveMultipleModelTargets({ ...input, preset: PROCUREMENT_ORCHESTRATOR });
    expect(active).toEqual([
      {
        error:
          "Run presets support one parent model. Turn off the preset to send to multiple models.",
      },
    ]);
  });
  it("validates installed models, exact efforts, instances and separate role skills", () => {
    const preset = {
      ...PROCUREMENT_ORCHESTRATOR,
      worker: { ...PROCUREMENT_ORCHESTRATOR.worker, skills: ["worker-skill"] },
      reviewer: { ...PROCUREMENT_ORCHESTRATOR.reviewer, skills: ["reviewer-skill"] },
    };
    const validated = validatePresetCapabilities(preset, presetProviders, "codex")!;
    expect(validated.worker).toMatchObject({
      instanceId: "codex",
      effortOptionId: "reasoning_effort",
      skills: ["worker-skill"],
    });
    expect(presetInstructions(validated)).toContain("Worker skills: worker-skill");
    expect(presetInstructions(validated)).toContain("Reviewer skills: reviewer-skill");
    for (const worker of [
      { ...preset.worker, model: "unknown" },
      { ...preset.worker, effort: "imaginary" },
      { ...preset.worker, instanceId: "uninstalled" },
      { ...preset.worker, skills: ["missing"] },
    ])
      expect(
        validatePresetCapabilities({ ...preset, worker }, presetProviders, "codex"),
      ).toBeNull();
    expect(validatePresetCapabilities(preset, [])).toBeNull();
    const foreign = {
      ...presetProviders[0]!,
      instanceId: ProviderInstanceId.make("foreign"),
      models: [],
      skills: [{ name: "foreign-only", enabled: true, path: "/synthetic/foreign-only" }],
    };
    expect(
      validatePresetCapabilities(
        { ...preset, skills: ["foreign-only"] },
        [...presetProviders, foreign],
        "codex",
      ),
    ).toBeNull();
  });
});
