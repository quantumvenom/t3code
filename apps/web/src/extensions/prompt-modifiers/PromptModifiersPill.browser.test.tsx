import "~/index.css";
import { EnvironmentId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { PROCUREMENT_ORCHESTRATOR } from "@t3tools/shared/extensions/prompt-modifiers/presetSchema";
import { applyPreset } from "@t3tools/shared/extensions/prompt-modifiers/applyPreset";
import { expect, it, vi } from "vite-plus/test";
import { PresetRecoveryControl } from "./PresetRecoveryControl";
import { snapshotPresetForSend } from "./presetStore";
import { readForkExtensionGates } from "../serverGates";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
const gateState = vi.hoisted(() => ({ failed: true, enabled: true }));
vi.mock("../forkExtensions", () => ({ tracesSurfaceEnabled: true, promptModifiersEnabled: true }));
vi.mock("../serverGates", () => ({
  readForkExtensionGates: vi.fn(),
  useForkExtensionGates: () => ({
    failed: gateState.failed,
    resolved: !gateState.failed,
    promptModifiersEnabled: gateState.enabled,
  }),
}));
vi.mock("../../state/threads", async () => {
  const Option = await import("effect/Option");
  return { useEnvironmentThread: () => ({ data: Option.none() }) };
});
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
import { SidebarProvider, SidebarMenu, useSidebar } from "../../components/ui/sidebar";
import { useComposerDraftStore } from "../../composerDraftStore";
import { useRecordPresetParent } from "./parentProvider";
import { RunPresetsControl } from "./RunPresetsControl";
import { usePresetStore, presetScope, snapshotPreset } from "./presetStore";

function PresetControls({ environmentId, target }: Parameters<typeof RunPresetsControl>[0]) {
  useRecordPresetParent(environmentId, target, ProviderInstanceId.make("codex"));
  return <RunPresetsControl environmentId={environmentId} target={target} />;
}

it("applies an inspectable preset and turns it off with one click without changing the native draft", async () => {
  const environmentId = EnvironmentId.make("local");
  const target = { environmentId, threadId: ThreadId.make("thread") };
  const scope = presetScope(environmentId, target);
  usePresetStore.setState({ definitions: {}, selections: {} });
  useComposerDraftStore.getState().setPrompt(target, "  Inspect quote\n");
  useComposerDraftStore.getState().setModelSelection(target, {
    instanceId: ProviderInstanceId.make("codex"),
    model: "gpt-6.1-sol",
  });
  const before = useComposerDraftStore.getState().getComposerDraft(target);
  await using screen = await render(
    <SidebarProvider>
      <SidebarMenu>
        <PresetControls environmentId={environmentId} target={target} />
      </SidebarMenu>
    </SidebarProvider>,
  );
  expect(screen.container.querySelector('[aria-label="Active run preset"]')).toBeNull();
  await screen.getByRole("button", { name: "Utilities", exact: true }).click();
  await screen.getByRole("button", { name: "Run Presets", exact: true }).click();
  await expect.element(screen.getByText("Prompt Modifiers / Added instructions")).toBeVisible();
  await screen.getByRole("button", { name: "Apply to this thread" }).click();
  await expect.element(screen.getByRole("button", { name: "Turn off run preset" })).toBeVisible();
  expect(snapshotPreset(environmentId, target).preset).toMatchObject({
    id: PROCUREMENT_ORCHESTRATOR.id,
  });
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
    <SidebarProvider defaultOpen={false}>
      <PresetRecoveryControl environmentId={environmentId} target={target} />
    </SidebarProvider>,
  );
  await expect.element(screen.getByRole("button", { name: "Turn off run preset" })).toBeVisible();
  await screen.getByRole("button", { name: "Turn off run preset" }).click();
  expect(await snapshotPresetForSend(environmentId, target, "literal")).toEqual({ preset: null });
});

it("requires another Send if the selected preset ID or revision changes during gate preflight", async () => {
  const environmentId = EnvironmentId.make("pending-send");
  const target = { environmentId, threadId: ThreadId.make("thread") };
  const scope = presetScope(environmentId, target);
  for (const replacement of [
    { ...PROCUREMENT_ORCHESTRATOR, id: "other-preset" },
    { ...PROCUREMENT_ORCHESTRATOR, revision: 2 },
  ]) {
    usePresetStore.setState({ definitions: {}, selections: {} });
    usePresetStore.getState().select(scope, PROCUREMENT_ORCHESTRATOR);
    const gate = Promise.withResolvers<Awaited<ReturnType<typeof readForkExtensionGates>>>();
    vi.mocked(readForkExtensionGates).mockReturnValue(gate.promise);
    const pending = snapshotPresetForSend(environmentId, target, "literal", false, "codex");
    usePresetStore.getState().save(environmentId, replacement);
    usePresetStore.getState().select(scope, replacement);
    gate.resolve(AsyncResult.success({ tracesSurfaceEnabled: true, promptModifiersEnabled: true }));
    expect(await pending).toEqual({ error: "stale" });
  }
});

function ShowSidebar() {
  const { setOpen, setOpenMobile } = useSidebar();
  return (
    <button
      onClick={() => {
        setOpen(true);
        setOpenMobile(true);
      }}
    >
      Show sidebar
    </button>
  );
}

it("shows compact Off only for a hidden sidebar or a transient gate failure", async () => {
  const environmentId = EnvironmentId.make("compact-off");
  const target = { environmentId, threadId: ThreadId.make("thread") };
  usePresetStore.getState().select(presetScope(environmentId, target), PROCUREMENT_ORCHESTRATOR);
  gateState.failed = false;
  gateState.enabled = true;
  await using screen = await render(
    <SidebarProvider defaultOpen>
      <ShowSidebar />
      <PresetRecoveryControl environmentId={environmentId} target={target} />
    </SidebarProvider>,
  );
  await screen.getByRole("button", { name: "Show sidebar" }).click();
  expect(screen.container.querySelector('[aria-label="Turn off run preset"]')).toBeNull();
  gateState.failed = true;
  await screen.rerender(
    <SidebarProvider defaultOpen>
      <ShowSidebar />
      <PresetRecoveryControl environmentId={environmentId} target={target} />
    </SidebarProvider>,
  );
  await expect.element(screen.getByRole("button", { name: "Turn off run preset" })).toBeVisible();
  gateState.failed = false;
  gateState.enabled = false;
  await screen.rerender(
    <SidebarProvider defaultOpen>
      <ShowSidebar />
      <PresetRecoveryControl environmentId={environmentId} target={target} />
    </SidebarProvider>,
  );
  expect(screen.container.querySelector('[aria-label="Turn off run preset"]')).toBeNull();
});
