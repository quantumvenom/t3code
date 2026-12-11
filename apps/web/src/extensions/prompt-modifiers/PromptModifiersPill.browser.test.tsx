import "~/index.css";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { PROCUREMENT_ORCHESTRATOR } from "@t3tools/shared/extensions/prompt-modifiers/presetSchema";
import { applyPreset } from "@t3tools/shared/extensions/prompt-modifiers/applyPreset";
import { expect, it } from "vite-plus/test";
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
