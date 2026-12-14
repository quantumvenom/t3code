import {
  ENVIRONMENT_ID,
  renderConnected as render,
  serveExtensions,
  installFakeEnvironment,
  threadWithHistory,
} from "../environment.testkit";
import "~/index.css";
import { EnvironmentId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import { PROCUREMENT_ORCHESTRATOR } from "@t3tools/shared/extensions/prompt-modifiers/presetSchema";
import { applyPreset } from "@t3tools/shared/extensions/prompt-modifiers/applyPreset";
import { expect, it, vi } from "vite-plus/test";
import { PresetRecoveryControl } from "./PresetRecoveryControl";
import { snapshotPresetForSend } from "./presetStore";
import { readForkExtensionGates } from "../serverGates";
import { promptModifiersEnabled } from "../forkExtensions";
import { presetProviders } from "@t3tools/shared/extensions/prompt-modifiers/fixtures.testkit";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { serverEnvironment } from "../../state/server";
import { SidebarProvider, SidebarMenu, useSidebar } from "../../components/ui/sidebar";
import { useComposerDraftStore } from "../../composerDraftStore";
import { useRecordPresetParent } from "./parentProvider";
import { RunPresetsControl } from "./RunPresetsControl";
import { usePresetStore, presetScope, snapshotPreset } from "./presetStore";

function PresetControls({ environmentId, target }: Parameters<typeof RunPresetsControl>[0]) {
  useRecordPresetParent(environmentId, target, ProviderInstanceId.make("codex"));
  return <RunPresetsControl environmentId={environmentId} target={target} />;
}

async function ready() {
  const providers = serverEnvironment.providersValueAtom(ENVIRONMENT_ID);
  const release = appAtomRegistry.mount(providers);
  try {
    await vi.waitFor(() => expect(appAtomRegistry.get(providers)?.length).toBeGreaterThan(0));
    return { [Symbol.dispose]: release };
  } catch (error) {
    release();
    throw error;
  }
}

if (!promptModifiersEnabled) {
  it("does not expose preset recovery when the build disables presets", async () => {
    using _env = installFakeEnvironment([]);
    using _transport = serveExtensions(() => undefined);
    const target = { environmentId: ENVIRONMENT_ID, threadId: ThreadId.make("off") };
    usePresetStore.getState().select(presetScope(ENVIRONMENT_ID, target), PROCUREMENT_ORCHESTRATOR);
    await using screen = await render(
      <PresetRecoveryControl environmentId={ENVIRONMENT_ID} target={target} />,
    );
    expect(screen.container.textContent).toBe("");
    expect(snapshotPreset(ENVIRONMENT_ID, target)).toEqual({ preset: null });
  });
} else {
  it("applies an inspectable preset and turns it off with one click without changing the native draft", async () => {
    using _env = installFakeEnvironment([threadWithHistory("thread", 0)], {
      providers: presetProviders,
    });
    using _transport = serveExtensions(() => undefined);
    using _ready = await ready();
    const environmentId = ENVIRONMENT_ID;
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
    using _env = installFakeEnvironment([], { providers: presetProviders });
    using _transport = serveExtensions(() => new Response(null, { status: 503 }));
    using _ready = await ready();
    const environmentId = ENVIRONMENT_ID;
    const target = { environmentId, threadId: ThreadId.make("thread") };
    const scope = presetScope(environmentId, target);
    usePresetStore.setState({ definitions: {}, selections: {} });
    usePresetStore.getState().select(scope, PROCUREMENT_ORCHESTRATOR);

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
    using _env = installFakeEnvironment([], { providers: presetProviders });
    using _ready = await ready();
    const environmentId = ENVIRONMENT_ID;
    const target = { environmentId, threadId: ThreadId.make("thread") };
    const scope = presetScope(environmentId, target);
    for (const replacement of [
      { ...PROCUREMENT_ORCHESTRATOR, id: "other-preset" },
      { ...PROCUREMENT_ORCHESTRATOR, revision: 2 },
    ]) {
      usePresetStore.setState({ definitions: {}, selections: {} });
      usePresetStore.getState().select(scope, PROCUREMENT_ORCHESTRATOR);
      const gate = Promise.withResolvers<Response>();
      const requested = Promise.withResolvers<void>();
      using _transport = serveExtensions(() => {
        requested.resolve();
        return gate.promise;
      });
      const pending = snapshotPresetForSend(environmentId, target, "literal", false, "codex");
      await requested.promise;
      usePresetStore.getState().save(environmentId, replacement);
      usePresetStore.getState().select(scope, replacement);
      gate.resolve(Response.json({ tracesSurfaceEnabled: true, promptModifiersEnabled: true }));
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
    using _env = installFakeEnvironment([], { providers: presetProviders });
    let enabled = true;
    using _transport = serveExtensions(() =>
      Response.json({ tracesSurfaceEnabled: true, promptModifiersEnabled: enabled }),
    );
    using _ready = await ready();
    const environmentId = ENVIRONMENT_ID;
    const target = { environmentId, threadId: ThreadId.make("compact-off") };
    usePresetStore.getState().select(presetScope(environmentId, target), PROCUREMENT_ORCHESTRATOR);
    await using screen = await render(
      <SidebarProvider defaultOpen={false}>
        <ShowSidebar />
        <PresetRecoveryControl environmentId={environmentId} target={target} />
      </SidebarProvider>,
    );
    const control = screen.getByRole("button", { name: "Turn off run preset" });
    await expect.element(control).toBeVisible();
    await screen.getByRole("button", { name: "Show sidebar" }).click();
    await expect.element(control).not.toBeInTheDocument();
    enabled = false;
    await readForkExtensionGates(environmentId);
    expect(
      usePresetStore.getState().selections[presetScope(environmentId, target)],
    ).toBeUndefined();
  });

  it("clears stale selections on disable, preserves native controls offline and checks live capabilities", async () => {
    const environmentId = ENVIRONMENT_ID;
    using _env = installFakeEnvironment([], { providers: presetProviders });
    using _ready = await ready();
    let enabled = false;
    let offline = false;
    let reads = 0;
    using _transport = serveExtensions(() => {
      reads++;
      return offline
        ? new Response(null, { status: 503 })
        : Response.json({ tracesSurfaceEnabled: false, promptModifiersEnabled: enabled });
    });
    const target = { environmentId, threadId: ThreadId.make("thread-a") };
    const scope = presetScope(environmentId, target);
    usePresetStore.setState({ definitions: {}, selections: {} });
    useComposerDraftStore.getState().setPrompt(target, "Original");
    usePresetStore.getState().select(scope, { ...PROCUREMENT_ORCHESTRATOR, revision: 99 });
    expect(await snapshotPresetForSend(environmentId, target, "Original")).toEqual({
      preset: null,
    });
    expect(usePresetStore.getState().selections[scope]).toBeUndefined();
    usePresetStore.getState().select(scope, PROCUREMENT_ORCHESTRATOR);
    offline = true;
    expect(await snapshotPresetForSend(environmentId, target, "Original", false, "codex")).toEqual({
      error: "unavailable",
    });
    const before = reads;
    expect(await snapshotPresetForSend(environmentId, target, "/compact")).toEqual({
      preset: null,
      bypassed: true,
    });
    expect(await snapshotPresetForSend(environmentId, target, "Approval feedback", true)).toEqual({
      preset: null,
      bypassed: true,
    });
    expect(reads).toBe(before);
    offline = false;
    enabled = true;
    expect(
      await snapshotPresetForSend(environmentId, target, "Original", false, "codex"),
    ).toMatchObject({ preset: { id: PROCUREMENT_ORCHESTRATOR.id } });
    expect(await snapshotPresetForSend(EnvironmentId.make("other"), target, "Original")).toEqual({
      preset: null,
    });
  });
}
