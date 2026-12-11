import "~/index.css";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { PROCUREMENT_ORCHESTRATOR } from "@t3tools/shared/extensions/prompt-modifiers/presetSchema";
import { applyPreset } from "@t3tools/shared/extensions/prompt-modifiers/applyPreset";
import { expect, it, vi } from "vite-plus/test";
import { render } from "../../test/render";
import { SidebarProvider, SidebarMenu } from "../components/ui/sidebar";
import { useRightPanelStore, migratePersistedRightPanelState } from "../rightPanelStore";
import { ForkExtensionsFooter } from "./ForkExtensionsFooter";
import { tracesSurfaceEnabled, promptModifiersEnabled } from "./forkExtensions";
import { openTraces, tracesLauncherActions } from "./traces-surface";
import { recordTracesGate } from "./gateState";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import TracesSurface from "./traces-surface/TracesSurface";
import { presetScope, snapshotPresetForSend, usePresetStore } from "./prompt-modifiers/presetStore";
import { reopenClosedView } from "../reopenClosedView";
import { buildKeybindingCommandOptions } from "../components/settings/KeybindingsSettings.logic";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@t3tools/shared/keybindings";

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
vi.mock("./serverGates", async () => {
  const flags = await import("./forkExtensions");
  return {
    useForkExtensionGates: () => ({ ...flags, resolved: true }),
    readForkExtensionGates: async () => ({ _tag: "Success", value: flags }),
  };
});
vi.mock("../state/threads", async () => {
  const { Atom, AsyncResult } = await import("effect/reactivity");
  const Option = await import("effect/Option");
  return {
    useEnvironmentThread: () => ({ data: Option.none(), status: "live" }),
    threadFamilies: {
      familyAtom: () => Atom.make(AsyncResult.success({ threads: [], snapshotSequence: 0 })),
    },
  };
});

it("honors startup build flags in the footer, launchers, persisted tabs and native send bytes", async () => {
  const expectedTraces = import.meta.env.VITE_FORK_EXPECT_TRACES !== "false";
  const expectedPresets = import.meta.env.VITE_FORK_EXPECT_PRESETS !== "false";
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
  openTraces(target);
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
