import "~/index.css";
import { EnvironmentId, ThreadId, type CaptainBoard } from "@t3tools/contracts";
import { PROCUREMENT_ORCHESTRATOR } from "@t3tools/shared/extensions/prompt-modifiers/presetSchema";
import { applyPreset } from "@t3tools/shared/extensions/prompt-modifiers/applyPreset";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "../../test/render";
import { SidebarProvider, SidebarMenu } from "../components/ui/sidebar";
import { useRightPanelStore, migratePersistedRightPanelState } from "../rightPanelStore";
import { ForkExtensionsFooter } from "./ForkExtensionsFooter";
import { tracesSurfaceEnabled, promptModifiersEnabled, captainsEnabled } from "./forkExtensions";
import { requestCaptains } from "./captains/commands";
import { SidebarContent } from "./captains/SidebarContent";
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
vi.mock(import("../state/primaryEnvironment"), async (original) => {
  const { Atom } = await import("effect/reactivity");
  const { EnvironmentId } = await import("@t3tools/contracts");
  return {
    ...(await original()),
    localEnvironmentIdAtom: Atom.make<EnvironmentId | null>(EnvironmentId.make("local")),
  };
});
vi.mock("./captains/commands", () => ({ requestCaptains: vi.fn() }));
vi.mock("./serverGates", async () => {
  const flags = await import("./forkExtensions");
  return {
    useForkExtensionGates: () => ({
      ...flags,
      captainsEnabled: flags.captainsEnabled && !gateState.disabled,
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
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    expect(useRightPanelStore.getState().byThreadKey[scopedThreadKey(target)]).toMatchObject({
      isOpen: true,
      activeSurfaceId: "traces",
    });
    await screen.rerender(<TracesSurface threadRef={target} />);
    await expect.element(screen.getByRole("tab", { name: "Working & Prime Traces" })).toBeVisible();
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

const exampleBoard: CaptainBoard = {
  online: true,
  detail: null,
  jobs: [],
  profiles: [
    {
      id: "agk-controller",
      name: "AGK Controller",
      role: "accounting",
      avatar: null,
      skills: [],
      revision: 0,
    },
  ],
  availableSkills: {
    accounting: ["agk-qbo-controller"],
    procurement: ["procurement-ops"],
    maintenance: [],
  },
};

it("requests Hermes only after opening Captains and shows the specialist handoff", async () => {
  const send = vi.mocked(requestCaptains);
  send.mockReset();
  const connection = Promise.withResolvers<CaptainBoard>();
  send.mockImplementation(async (_, input) => {
    if (input.action !== "start") return connection.promise;
    return {
      ...exampleBoard,
      jobs: [
        {
          id: input.id,
          role: input.role,
          profileId: input.profileId ?? input.role,
          title: input.brief,
          status: "running",
          created: 1797118758,
        },
      ],
      detail: {
        id: input.id,
        brief: input.brief,
        steps: [
          { role: input.role, status: "done", message: "Two units disputed." },
          { role: "review", status: "running", message: null },
          { role: "operations", status: "todo", message: null },
        ],
      },
    };
  });
  const sidebar = () => (
    <SidebarProvider key={String(gateState.disabled)}>
      <div className="flex h-150 w-72 flex-col bg-sidebar">
        <SidebarContent fixedHeader={<input aria-label="Search threads" />}>
          {Array.from({ length: 40 }, (_, index) => (
            <span className="block h-9 shrink-0" key={index}>
              Saved thread {index}
            </span>
          ))}
        </SidebarContent>
      </div>
    </SidebarProvider>
  );
  gateState.disabled = true;
  await using screen = await render(sidebar());
  expect(screen.container.querySelector('[aria-label="Captains"]')).toBeNull();
  gateState.disabled = false;
  await screen.rerender(sidebar());
  expect(send).not.toHaveBeenCalled();
  if (!captainsEnabled) return;
  expect(screen.container.querySelector('[aria-label="Captains"]')).not.toBeNull();
  await page.viewport(1230, 820);
  const threads = screen.getByRole("button", { name: "Threads" });
  const search = screen.getByLabelText("Search threads");
  await expect.element(threads).toHaveAttribute("aria-expanded", "true");
  await search.fill("retain me");
  const savedInput = search.element();
  const viewport = screen.container.querySelector<HTMLElement>(
    '[data-slot="scroll-area-viewport"]',
  )!;
  viewport.scrollTop = 120;
  expect(viewport.scrollTop).toBe(120);
  await screen.getByRole("button", { name: "Captains" }).click();
  await expect.element(threads).toHaveAttribute("aria-expanded", "true");
  await expect.element(search).toBeVisible();
  expect(savedInput.checkVisibility()).toBe(true);
  await screen.getByRole("button", { name: "AGK Controller", exact: true }).click();
  expect(send).toHaveBeenCalledExactlyOnceWith("local", { action: "list" });
  await expect
    .element(page.getByRole("dialog").getByRole("button", { name: "AGK Controller" }))
    .toHaveAttribute("aria-pressed", "true");
  await page.getByLabelText("Assignment brief").fill("Compare the invoice to the receipt.");
  await expect.element(page.getByRole("button", { name: "Start assignment" })).toBeDisabled();
  connection.resolve(exampleBoard);
  await expect.element(page.getByRole("dialog").getByText("Hermes online")).toBeVisible();
  await page.getByRole("button", { name: "Start assignment" }).click();
  await expect.element(page.getByText("Two units disputed.")).toBeVisible();
  await expect.element(page.getByText("Independent review")).toBeVisible();
  await expect.element(page.getByText("Operations Captain")).toBeVisible();
  expect(send).toHaveBeenLastCalledWith("local", {
    action: "start",
    id: expect.any(String),
    role: "accounting",
    profileId: "agk-controller",
    revision: 0,
    brief: "Compare the invoice to the receipt.",
  });
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  await expect.element(screen.getByText("Compare the invoice to the receipt.")).toBeVisible();
  await screen.getByRole("button", { name: "Captains" }).click();
  await expect
    .element(screen.getByRole("button", { name: "Captains" }))
    .toHaveAttribute("aria-expanded", "false");
  await expect.element(search).toBeVisible();
  await screen.getByRole("button", { name: "Captains" }).click();
  await expect.element(screen.getByText("Compare the invoice to the receipt.")).toBeVisible();
  await threads.click();
  expect(savedInput.checkVisibility()).toBe(false);
  await expect.element(screen.getByText("Hermes online")).toBeVisible();
  await threads.click();
  await expect.element(search).toBeVisible();
  expect(search.element()).toBe(savedInput);
  expect(viewport.scrollTop).toBe(120);
  await expect.element(search).toHaveValue("retain me");
  expect(send).toHaveBeenCalledTimes(2);
});

it("persists the selected worker picture and skills and uses that profile for a new job", async () => {
  if (!captainsEnabled) return;
  gateState.disabled = false;
  const send = vi.mocked(requestCaptains);
  send.mockReset();
  let board = exampleBoard;
  send.mockImplementation(async (_, input) => {
    if (input.action === "saveProfile") {
      board = { ...board, profiles: [{ ...input.profile, revision: 1 }] };
    }
    return board;
  });
  await using screen = await render(
    <SidebarProvider>
      <div className="flex h-150 w-72 flex-col bg-sidebar">
        <SidebarContent>
          <span>Thread</span>
        </SidebarContent>
      </div>
    </SidebarProvider>,
  );
  await screen.getByRole("button", { name: "Captains" }).click();
  await screen.getByRole("button", { name: "Edit profile · AGK Controller" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText("agk-qbo-controller").click();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 16;
  const image = await new Promise<Blob>((resolve) => canvas.toBlob((blob) => resolve(blob!)));
  const input = dialog.element().querySelector<HTMLInputElement>('input[type="file"]')!;
  await userEvent.upload(input, new File([image], "avatar.png", { type: "image/png" }));
  await dialog.getByRole("button", { name: "Save profile" }).click();
  await expect.element(dialog).not.toBeInTheDocument();
  expect(board.profiles[0]?.avatar).toMatch(/^data:image\/jpeg;base64,/);
  expect(board.profiles[0]?.skills).toEqual(["agk-qbo-controller"]);
  await screen.getByRole("button", { name: "AGK Controller", exact: true }).click();
  await expect.element(dialog.getByText("agk-qbo-controller")).toBeVisible();
  await dialog.getByLabelText("Assignment brief").fill("Example");
  await dialog.getByRole("button", { name: "Start assignment" }).click();
  expect(send).toHaveBeenLastCalledWith(
    "local",
    expect.objectContaining({ action: "start", profileId: "agk-controller", revision: 1 }),
  );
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
