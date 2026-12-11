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
import TracesSurface from "./traces-surface/TracesSurface";
import { presetScope, snapshotPresetForSend, usePresetStore } from "./prompt-modifiers/presetStore";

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
  const environmentId = EnvironmentId.make("local");
  const target = { environmentId, threadId: ThreadId.make("thread") };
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
      saved: {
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
  const snapshot = await snapshotPresetForSend(environmentId, target, envelope.text);
  expect(snapshot.error).toBeUndefined();
  const sent = applyPreset(snapshot.preset, envelope);
  if (!promptModifiersEnabled) {
    expect(sent).toBe(envelope);
    expect(new TextEncoder().encode(sent.text)).toEqual(new TextEncoder().encode(envelope.text));
  } else expect(sent.text).toContain("t3-run-preset:v1");
  if (!tracesSurfaceEnabled) {
    await screen.rerender(<TracesSurface threadRef={target} />);
    expect(screen.container.textContent).toBe("");
  }
});
