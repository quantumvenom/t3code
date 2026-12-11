import "~/index.css";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { PROCUREMENT_ORCHESTRATOR } from "@t3tools/shared/extensions/prompt-modifiers/presetSchema";
import { applyPreset } from "@t3tools/shared/extensions/prompt-modifiers/applyPreset";
import { expect, it, vi } from "vite-plus/test";
import { PresetRecoveryControl } from "./PresetRecoveryControl";
import { snapshotPresetForSend } from "./presetStore";
import { readForkExtensionGates } from "../serverGates";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
vi.mock("../serverGates", () => ({ readForkExtensionGates: vi.fn() }));
vi.mock("../../state/server", async () => {
  const { Atom } = await import("effect/reactivity");
  const { presetProviders } =
    await import("@t3tools/shared/extensions/prompt-modifiers/fixtures.testkit");
  return {
    serverEnvironment: { providersValueAtom: () => Atom.make(presetProviders) },
    themeServerEnvironmentThemesAtom: Atom.make([]),
  };
});
import { render } from "../../../test/render";
import { SidebarProvider, SidebarMenu } from "../../components/ui/sidebar";
import { useComposerDraftStore } from "../../composerDraftStore";
import { RunPresetsControl } from "./RunPresetsControl";
import { usePresetStore, presetScope, snapshotPreset } from "./presetStore";

it("applies an inspectable preset and turns it off with one click without changing the native draft", async () => {
  const environmentId = EnvironmentId.make("local");
  const target = { environmentId, threadId: ThreadId.make("thread") };
  const scope = presetScope(environmentId, target);
  usePresetStore.setState({ definitions: {}, selections: {} });
  useComposerDraftStore.getState().setPrompt(target, "  Inspect quote\n");
  const before = useComposerDraftStore.getState().getComposerDraft(target);
  await using screen = await render(
    <SidebarProvider>
      <SidebarMenu>
        <RunPresetsControl environmentId={environmentId} target={target} />
      </SidebarMenu>
    </SidebarProvider>,
  );
  expect(screen.container.querySelector('[aria-label="Active run preset"]')).toBeNull();
  await screen.getByRole("button", { name: "Utilities", exact: true }).click();
  await screen.getByRole("button", { name: "Run Presets", exact: true }).click();
  await expect.element(screen.getByText("Prompt Modifiers / Added instructions")).toBeVisible();
  await screen.getByRole("button", { name: "Apply to this thread" }).click();
  await expect.element(screen.getByRole("button", { name: "Turn off run preset" })).toBeVisible();
  expect(snapshotPreset(environmentId, target).preset).toEqual(PROCUREMENT_ORCHESTRATOR);
  await screen.getByRole("button", { name: "Turn off run preset" }).click();
  expect(screen.container.querySelector('[aria-label="Active run preset"]')).toBeNull();
  expect(usePresetStore.getState().selections[scope]).toBeUndefined();
  expect(useComposerDraftStore.getState().getComposerDraft(target)).toBe(before);
  const envelope = { kind: "provider" as const, text: before!.prompt };
  expect(applyPreset(snapshotPreset(environmentId, target).preset, envelope)).toBe(envelope);
  expect(
    snapshotPreset(environmentId, { ...target, threadId: ThreadId.make("new") }).preset,
  ).toBeNull();
});

it("keeps one-click native recovery reachable without a sidebar during a failed gate read", async () => {
  const environmentId = EnvironmentId.make("offline");
  const target = { environmentId, threadId: ThreadId.make("thread") };
  const scope = presetScope(environmentId, target);
  usePresetStore.setState({ definitions: {}, selections: {} });
  usePresetStore.getState().select(scope, PROCUREMENT_ORCHESTRATOR);
  vi.mocked(readForkExtensionGates).mockResolvedValue(AsyncResult.failure(Cause.die("offline")));
  expect(await snapshotPresetForSend(environmentId, target, "literal")).toEqual({
    error: "unavailable",
  });
  await using screen = await render(
    <PresetRecoveryControl environmentId={environmentId} target={target} />,
  );
  await expect.element(screen.getByRole("button", { name: "Turn off run preset" })).toBeVisible();
  await screen.getByRole("button", { name: "Turn off run preset" }).click();
  expect(await snapshotPresetForSend(environmentId, target, "literal")).toEqual({ preset: null });
});
