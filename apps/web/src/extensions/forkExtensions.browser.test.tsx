import "~/index.css";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { PROCUREMENT_ORCHESTRATOR } from "@t3tools/shared/extensions/prompt-modifiers/presetSchema";
import { applyPreset } from "@t3tools/shared/extensions/prompt-modifiers/applyPreset";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "../../test/render";
import { SidebarProvider, SidebarMenu } from "../components/ui/sidebar";
import { useRightPanelStore, migratePersistedRightPanelState } from "../rightPanelStore";
import { ForkExtensionsFooter } from "./ForkExtensionsFooter";
import { tracesSurfaceEnabled, promptModifiersEnabled } from "./forkExtensions";
import { openTraces, tracesLauncherActions } from "./traces-surface";
import { recordTracesGate } from "./gateState";
import { tracesKeybindings, tracesCommandOptions } from "./traces-surface/keybindings";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import TracesSurface from "./traces-surface/TracesSurface";
import { presetScope, snapshotPresetForSend, usePresetStore } from "./prompt-modifiers/presetStore";
import { reopenClosedView } from "../reopenClosedView";
import {
  buildKeybindingRows,
  buildKeybindingCommandOptions,
} from "../components/settings/KeybindingsSettings.logic";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@t3tools/shared/keybindings";

vi.mock("./traces-surface/workingTraces", async () => {
  const { Atom, AsyncResult } = await import("effect/reactivity");
  const query = Atom.make(
    AsyncResult.success({
      primeConfigured: false,
      cardWrite: false,
      workingRead: true,
      version: 1,
      tracesEnabled: true,
    }),
  );
  return { capabilitiesQuery: () => query };
});
vi.mock("../hooks/useShownThreadRouteTarget", () => ({
  useShownThreadRouteTarget: () => ({
    shownTarget: { kind: "server", threadRef: { environmentId: "local", threadId: "thread" } },
  }),
}));
vi.mock("../state/server", async () => {
  const { Atom } = await import("effect/reactivity");
  const { DEFAULT_RESOLVED_KEYBINDINGS } = await import("@t3tools/shared/keybindings");
  return {
    primaryServerKeybindingsAtom: Atom.make(DEFAULT_RESOLVED_KEYBINDINGS),
    themeServerEnvironmentThemesAtom: Atom.make([]),
    serverEnvironment: { providersValueAtom: () => Atom.make([]) },
  };
});
const gateState = vi.hoisted(() => ({ disabled: false }));
vi.mock("./serverGates", async () => {
  const flags = await import("./forkExtensions");
  return {
    useForkExtensionGates: () => ({
      ...flags,
      promptModifiersEnabled: flags.promptModifiersEnabled && !gateState.disabled,
      resolved: true,
      failed: false,
    }),
    readForkExtensionGates: async () => ({ _tag: "Success", value: flags }),
  };
});
vi.mock("../state/threads", async () => {
  const { Atom, AsyncResult } = await import("effect/reactivity");
  const Option = await import("effect/Option");
  return {
    environmentThreadShells: { threadShellAtom: () => Atom.make(null) },
    useEnvironmentThread: () => ({ data: Option.none(), status: "live" }),
    threadFamilies: {
      familyAtom: () => Atom.make(AsyncResult.success({ threads: [], snapshotSequence: 0 })),
    },
  };
});

it("honors startup build flags in the footer, launchers, persisted tabs and native send bytes", async () => {
  const expectedTraces = import.meta.env.VITE_FORK_EXPECT_TRACES !== "false";
  const expectedPresets = import.meta.env.VITE_FORK_EXPECT_PRESETS === "true";
  expect({ tracesSurfaceEnabled, promptModifiersEnabled }).toEqual({
    tracesSurfaceEnabled: expectedTraces,
    promptModifiersEnabled: expectedPresets,
  });
  expect(buildKeybindingCommandOptions(DEFAULT_RESOLVED_KEYBINDINGS).includes("traces.open")).toBe(
    tracesSurfaceEnabled,
  );
  const environmentId = EnvironmentId.make("local");
  const target = { environmentId, threadId: ThreadId.make("thread") };
  recordTracesGate(environmentId, true);
  usePresetStore.setState({ definitions: {}, selections: {} });
  usePresetStore.getState().select(presetScope(environmentId, target), PROCUREMENT_ORCHESTRATOR);
  useRightPanelStore.setState({ byThreadKey: {} });
  await using screen = await render(
    <SidebarProvider>
      <SidebarMenu>
        <ForkExtensionsFooter />
      </SidebarMenu>
    </SidebarProvider>,
  );
  expect(screen.container.querySelector('[aria-label^="Traces"]') !== null).toBe(
    tracesSurfaceEnabled,
  );
  expect(screen.container.querySelector('[aria-label="Run Presets"]') !== null).toBe(
    promptModifiersEnabled,
  );
  expect(tracesLauncherActions(() => openTraces(target))).toHaveLength(
    tracesSurfaceEnabled ? 1 : 0,
  );
  if (tracesSurfaceEnabled) {
    const trigger = screen.getByRole("button", { name: /^Traces/ });
    await trigger.click();
    const dialog = page.getByRole("dialog", { name: "Traces settings" });
    await expect.element(dialog).toBeVisible();
    await dialog.getByRole("radio", { name: /Prime Traces/ }).click();
    await expect.element(dialog.getByText(/Configure Prime/)).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog).not.toBeInTheDocument();
    expect(useRightPanelStore.getState().byThreadKey).toEqual({});
    await trigger.click();
    await expect.element(dialog.getByRole("radio", { name: /Orchestration/ })).toBeChecked();
    await dialog.getByRole("radio", { name: /Prime Traces/ }).click();
    await dialog.getByRole("button", { name: "Open traces" }).click();
    await expect.element(dialog).not.toBeInTheDocument();
    await screen.rerender(<TracesSurface threadRef={target} />);
    await expect.element(screen.getByText(/Configure Prime/)).toBeVisible();
    await screen.rerender(
      <TracesSurface threadRef={{ ...target, threadId: ThreadId.make("unrelated") }} />,
    );
    await expect.element(screen.getByText("No orchestration records yet.")).toBeVisible();
  } else openTraces(target);
  expect(
    Object.values(useRightPanelStore.getState().byThreadKey).flatMap((thread) => thread.surfaces),
  ).toHaveLength(tracesSurfaceEnabled ? 1 : 0);
  const migrated = migratePersistedRightPanelState({
    byThreadKey: {
      [scopedThreadKey(target)]: {
        isOpen: true,
        activeSurfaceId: "traces",
        surfaces: [{ id: "traces", kind: "traces" }],
      },
    },
  });
  expect(Object.values(migrated.byThreadKey).flatMap((thread) => thread.surfaces)).toHaveLength(
    tracesSurfaceEnabled ? 1 : 0,
  );
  const envelope = {
    kind: "provider" as const,
    text: "  Raw draft\n",
    attachments: [{ id: "native" }],
  };
  if (promptModifiersEnabled)
    usePresetStore.getState().select(presetScope(environmentId, target), null);
  const snapshot = await snapshotPresetForSend(environmentId, target, envelope.text);
  expect(snapshot.error).toBeUndefined();
  const sent = applyPreset(snapshot.preset, envelope);
  if (!promptModifiersEnabled) {
    expect(sent).toBe(envelope);
    expect(new TextEncoder().encode(sent.text)).toEqual(new TextEncoder().encode(envelope.text));
  } else expect(sent).toBe(envelope);
  const stored = {
    state: {
      byThreadKey: {
        [scopedThreadKey(target)]: {
          isOpen: true,
          activeSurfaceId: "traces",
          surfaces: [
            { id: "diff", kind: "diff" },
            { id: "traces", kind: "traces" },
          ],
        },
      },
    },
    version: useRightPanelStore.persist.getOptions().version,
  };
  localStorage.setItem(useRightPanelStore.persist.getOptions().name!, JSON.stringify(stored));
  await useRightPanelStore.persist.rehydrate();
  const hydrated = useRightPanelStore.getState().byThreadKey[scopedThreadKey(target)]!;
  expect(hydrated.surfaces.map((surface) => surface.kind)).toEqual(
    tracesSurfaceEnabled ? ["diff", "traces"] : ["diff"],
  );
  if (!tracesSurfaceEnabled) expect(hydrated.activeSurfaceId).toBe("diff");
  recordTracesGate(environmentId, false);
  expect(
    await reopenClosedView(
      { kind: "panel-tab", threadRef: target, surface: { id: "traces", kind: "traces" } },
      {
        workspaceAvailable: true,
        openPreview: async () => {
          throw new Error("Preview forbidden");
        },
      },
    ),
  ).toBe(false);
  if (!tracesSurfaceEnabled) {
    await screen.rerender(<TracesSurface threadRef={target} />);
    expect(screen.container.textContent).toBe("");
  }
});

it("hides the entire preset footer after confirmed server disable despite a saved selection", async () => {
  const environmentId = EnvironmentId.make("local");
  const target = { environmentId, threadId: ThreadId.make("thread") };
  gateState.disabled = true;
  usePresetStore.getState().select(presetScope(environmentId, target), PROCUREMENT_ORCHESTRATOR);
  await using screen = await render(
    <SidebarProvider>
      <SidebarMenu>
        <ForkExtensionsFooter />
      </SidebarMenu>
    </SidebarProvider>,
  );
  expect(screen.container.querySelector('[aria-label="Run Presets"]')).toBeNull();
  expect(screen.container.querySelector('[aria-label="Utilities"]')).toBeNull();
  gateState.disabled = false;
});

it("holds cold persisted Traces until the first authoritative enabled or disabled answer", async () => {
  await using screen = await render(<div />);
  expect(screen.container).toBeDefined();
  for (const [enabled, version] of [
    [true, 17],
    [false, 17],
    [true, 16],
    [false, 16],
  ] as const) {
    const target = {
      environmentId: EnvironmentId.make(`cold-${enabled}-${version}`),
      threadId: ThreadId.make("thread"),
    };
    const key = scopedThreadKey(target);
    localStorage.setItem(
      useRightPanelStore.persist.getOptions().name!,
      JSON.stringify({
        version,
        state: {
          byThreadKey: {
            [key]: {
              isOpen: true,
              activeSurfaceId: "traces",
              surfaces: [
                { id: "diff", kind: "diff" },
                { id: "traces", kind: "traces" },
              ],
            },
          },
        },
      }),
    );
    await useRightPanelStore.persist.rehydrate();
    const pending = useRightPanelStore.getState().byThreadKey[key]!;
    expect(pending.surfaces.map((surface) => surface.kind)).toEqual(
      tracesSurfaceEnabled ? ["diff", "traces"] : ["diff"],
    );
    if (tracesSurfaceEnabled) expect(pending.activeSurfaceId).toBe("traces");
    recordTracesGate(target.environmentId, enabled);
    const confirmed = useRightPanelStore.getState().byThreadKey[key]!;
    expect(confirmed.surfaces.map((surface) => surface.kind)).toEqual(
      tracesSurfaceEnabled && enabled ? ["diff", "traces"] : ["diff"],
    );
    expect(confirmed.activeSurfaceId).toBe(tracesSurfaceEnabled && enabled ? "traces" : "diff");
  }
});

it("omits disabled Traces and its shortcut from displayed Settings rows and picker", () => {
  const rows = buildKeybindingRows(tracesKeybindings(DEFAULT_RESOLVED_KEYBINDINGS, false));
  expect(rows.some((row) => row.command === "traces.open" || row.key === "mod+shift+y")).toBe(
    false,
  );
  expect(
    tracesCommandOptions(buildKeybindingCommandOptions(DEFAULT_RESOLVED_KEYBINDINGS), false),
  ).not.toContain("traces.open");
});
