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
    expect(await snapshotPresetForSend(environmentId, target, input.text)).toEqual({
      error: "unavailable",
    });
    expect(await snapshotPresetForSend(environmentId, target, "/compact")).toEqual({
      preset: null,
    });
    vi.mocked(readForkExtensionGates).mockResolvedValue(
      AsyncResult.success({ tracesSurfaceEnabled: false, promptModifiersEnabled: true }),
    );
    expect(await snapshotPresetForSend(environmentId, target, input.text)).toEqual({
      preset: PROCUREMENT_ORCHESTRATOR,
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
    expect(applied.text.match(/\$trace-pointers/g)).toHaveLength(1);
    expect(parsePreset({ ...PROCUREMENT_ORCHESTRATOR, skills: ["../../secret"] })).toBeNull();
  });

  it("shares one preset revision across multiple-model sends and preserves every native parent selection", () => {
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
    active.forEach((target, index) => {
      expect(target).toMatchObject({ selection: selections[index] });
      if ("text" in target)
        expect(target.text).toBe(
          applyPreset(PROCUREMENT_ORCHESTRATOR, { kind: "provider", text: input.messageText }).text,
        );
    });
  });
});
