import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  renderConnected,
  serveExtensions,
  threadWithHistory,
} from "./environment.testkit";
import "~/index.css";
import {
  EnvironmentId,
  ThreadId,
  type CaptainBoard,
  type CaptainRequest,
} from "@t3tools/contracts";
import { PROCUREMENT_ORCHESTRATOR } from "@t3tools/shared/extensions/prompt-modifiers/presetSchema";
import { applyPreset } from "@t3tools/shared/extensions/prompt-modifiers/applyPreset";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { fakeTimers, render } from "../../test/render";
import { SidebarProvider, SidebarTrigger } from "../components/ui/sidebar";
import { useRightPanelStore, migratePersistedRightPanelState } from "../rightPanelStore";
import { createMemoryHistory } from "@tanstack/react-router";
import { AppRoot } from "../AppRoot";
import "../components/ChatView";
import { getRouter } from "../router";
import { __setClientSettingsForTests } from "../hooks/useSettings";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { tracesSurfaceEnabled, promptModifiersEnabled, captainsEnabled } from "./forkExtensions";
import { readForkExtensionGates } from "./serverGates";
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

async function mountThread() {
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: ["/" + ENVIRONMENT_ID + "/thread"] }),
  );
  await router.load();
  const container = document.createElement("div");
  container.style.height = "100dvh";
  await page.viewport(1440, 900);
  const screen = await render(<AppRoot router={router} />, { router: false, container });
  return { ...screen, router };
}

function boardTransport(execute: (input: CaptainRequest) => Promise<CaptainBoard>) {
  const calls: CaptainRequest[] = [];
  const gates = { tracesSurfaceEnabled: true, promptModifiersEnabled: true, captainsEnabled: true };
  const transport = serveExtensions((url, request) => {
    if (url.pathname.endsWith("/gates")) return Response.json(gates);
    if (url.pathname.endsWith("/captains"))
      return request.json().then(async (input: CaptainRequest) => {
        calls.push(input);
        return Response.json(await execute(input));
      });
    return undefined;
  });
  return { calls, gates, [Symbol.dispose]: () => transport.mockRestore() };
}

it("honors startup build flags in the footer, launchers, persisted tabs and native send bytes", async () => {
  using _environment = installFakeEnvironment([
    threadWithHistory("thread", 1),
    threadWithHistory("other", 1),
  ]);
  using transport = boardTransport(async () => exampleBoard);
  const expectedCaptains = import.meta.env.VITE_FORK_EXPECT_CAPTAINS !== "false";
  expect(captainsEnabled).toBe(expectedCaptains);
  const expectedTraces = import.meta.env.VITE_FORK_EXPECT_TRACES !== "false";
  const expectedPresets = import.meta.env.VITE_FORK_EXPECT_PRESETS === "true";
  expect({ tracesSurfaceEnabled, promptModifiersEnabled }).toEqual({
    tracesSurfaceEnabled: expectedTraces,
    promptModifiersEnabled: expectedPresets,
  });
  expect(buildKeybindingCommandOptions(DEFAULT_RESOLVED_KEYBINDINGS).includes("traces.open")).toBe(
    tracesSurfaceEnabled,
  );
  const environmentId = ENVIRONMENT_ID;
  const target = { environmentId, threadId: ThreadId.make("thread") };
  recordTracesGate(environmentId, true);
  usePresetStore.setState({ definitions: {}, selections: {} });
  usePresetStore.getState().select(presetScope(environmentId, target), PROCUREMENT_ORCHESTRATOR);
  useRightPanelStore.setState({ byThreadKey: {} });
  await using screen = await mountThread();
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();
  await readForkExtensionGates(environmentId);
  if (tracesSurfaceEnabled)
    await expect.element(screen.getByRole("button", { name: /^Traces/ }).first()).toBeVisible();
  if (captainsEnabled) {
    const button = screen.getByRole("button", { name: "Captains", exact: true });
    await button.click();
    await expect.element(screen.getByText("Hermes online")).toBeVisible();
    const headings = [
      button.element(),
      screen.getByRole("button", { name: "Threads", exact: true }).element(),
    ];
    const mutations: MutationRecord[] = [];
    const observer = new MutationObserver((records) => mutations.push(...records));
    for (const node of headings)
      observer.observe(node.parentElement!, {
        attributes: true,
        childList: true,
        subtree: true,
        characterData: true,
      });
    try {
      using intervals = vi.spyOn(window, "setInterval");
      await screen.getByText("Thread other", { exact: true }).first().click();
      await vi.waitFor(() => expect(screen.router.state.location.pathname).toContain("/other"));
      await screen.getByText("Thread thread", { exact: true }).first().click();
      await vi.waitFor(() => expect(screen.router.state.location.pathname).toContain("/thread"));
      expect(button.element()).toBe(headings[0]);
      expect(screen.getByRole("button", { name: "Threads", exact: true }).element()).toBe(
        headings[1],
      );
      expect(mutations).toEqual([]);
      expect(intervals.mock.calls.filter(([, delay]) => delay === 10000)).toEqual([]);
      expect(transport.calls).toEqual([{ action: "list" }]);
    } finally {
      observer.disconnect();
    }
  } else expect(screen.container.querySelector('[aria-label="Captains"]')).toBeNull();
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

    await expect.element(screen.getByRole("tab", { name: "Working & Prime Traces" })).toBeVisible();
    await screen.rerender(
      <AppAtomRegistryProvider>
        <TracesSurface threadRef={{ ...target, threadId: ThreadId.make("unrelated") }} />
      </AppAtomRegistryProvider>,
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
  const environmentId = ENVIRONMENT_ID;
  const target = { environmentId, threadId: ThreadId.make("thread") };
  using _environment = installFakeEnvironment([threadWithHistory("thread", 1)]);
  using transport = boardTransport(async () => exampleBoard);
  transport.gates.promptModifiersEnabled = false;
  usePresetStore.getState().select(presetScope(environmentId, target), PROCUREMENT_ORCHESTRATOR);
  await using screen = await mountThread();
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();
  await readForkExtensionGates(environmentId);
  await vi.waitFor(() =>
    expect(
      usePresetStore.getState().selections[presetScope(environmentId, target)],
    ).toBeUndefined(),
  );
  expect(screen.container.querySelector('[aria-label="Run Presets"]')).toBeNull();
  expect(screen.container.querySelector('[aria-label="Utilities"]')).toBeNull();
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
  conversation: null,
  jobs: [],
  profiles: [
    {
      id: "agk-controller",
      name: "AGK Controller",
      role: "accounting",
      avatar: null,
      description: "",
      alias: "",
      notifications: true,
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

it("requests Hermes only after opening Captains and preserves thread search and scroll", async () => {
  using _environment = installFakeEnvironment([]);
  using transport = boardTransport(async () => exampleBoard);
  const sidebar = () => (
    <SidebarProvider>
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
  transport.gates.captainsEnabled = false;
  await using screen = await renderConnected(sidebar());
  await readForkExtensionGates(ENVIRONMENT_ID);
  await vi.waitFor(() =>
    expect(screen.container.querySelector('[aria-label="Captains"]')).toBeNull(),
  );
  transport.gates.captainsEnabled = true;
  await readForkExtensionGates(ENVIRONMENT_ID);
  expect(transport.calls).toEqual([]);
  if (!captainsEnabled) return;
  await expect.element(screen.getByRole("button", { name: "Captains" })).toBeVisible();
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
  await expect.element(screen.getByRole("button", { name: "AGK Controller" })).toBeVisible();
  await expect.element(screen.getByText("Hermes online")).toBeVisible();
  await screen.getByRole("button", { name: "Captains" }).click();
  await expect
    .element(screen.getByRole("button", { name: "Captains" }))
    .toHaveAttribute("aria-expanded", "false");
  await expect.element(search).toBeVisible();
  await screen.getByRole("button", { name: "Captains" }).click();
  await threads.click();
  expect(savedInput.checkVisibility()).toBe(false);
  await expect.element(screen.getByText("Hermes online")).toBeVisible();
  await threads.click();
  await expect.element(search).toBeVisible();
  expect(search.element()).toBe(savedInput);
  expect(viewport.scrollTop).toBe(120);
  await expect.element(search).toHaveValue("retain me");
  expect(transport.calls).toEqual([{ action: "list" }]);
});

it("opens persistent Captain chat in the main pane and stops polling on the return to Threads", async () => {
  if (!captainsEnabled) return;
  using _environment = installFakeEnvironment([
    threadWithHistory("thread", 1),
    threadWithHistory("other", 1),
  ]);
  const profileId = "agk-controller";
  const empty = { text: "", version: "a".repeat(64) };
  let conversation: NonNullable<CaptainBoard["conversation"]> = {
    profileId,
    workspace: "/home/test/.hermes/kanban/boards/t3-captains/workspaces",
    instructions: { "AGENTS.md": empty, "CREW.md": empty },
    automations: [],
    entries: [],
    older: false,
  };
  let board = exampleBoard;
  using transport = boardTransport(async (input) => {
    if (input.action === "saveProfile")
      board = { ...board, profiles: [{ ...input.profile, revision: 1 }] };
    if (input.action === "saveInstruction")
      conversation = {
        ...conversation,
        instructions: {
          ...conversation.instructions,
          [input.file]: { text: input.text, version: "b".repeat(64) },
        },
      };
    if (input.action === "saveAutomation")
      conversation = { ...conversation, automations: [{ ...input.automation, revision: 0 }] };
    if (input.action === "start") {
      const job = {
        id: input.id,
        role: input.role,
        profileId,
        title: input.brief,
        status: "running" as const,
        created: 1797118758,
      };
      board = { ...board, jobs: [job] };
      conversation = {
        ...conversation,
        entries: [
          {
            id: job.id,
            created: job.created,
            brief: input.brief,
            status: job.status,
            thread: "chat",
            replies: [],
            steps: [
              { role: input.role, status: "done", message: "Two units disputed." },
              { role: "review", status: "running", message: null },
              { role: "operations", status: "todo", message: null },
            ],
          },
        ],
      };
    }
    return {
      ...board,
      conversation: input.action === "list" && !input.profileId ? null : conversation,
    };
  });
  await using screen = await mountThread();
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();
  await screen.getByRole("button", { name: "Captains", exact: true }).click();
  await screen.getByRole("button", { name: "AGK Controller", exact: true }).click();
  const chat = page
    .getByRole("main")
    .filter({ has: page.getByRole("heading", { name: "AGK Controller" }) });
  await expect.element(chat.getByRole("heading", { name: "AGK Controller" })).toBeVisible();
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  const settings = chat.getByRole("button", { name: "Settings", exact: true }).first();
  await settings.click();
  const dialog = page.getByRole("dialog");
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 16;
  const image = await new Promise<Blob>((resolve) => canvas.toBlob((blob) => resolve(blob!)));
  const input = dialog.element().querySelector<HTMLInputElement>('input[type="file"]')!;
  await userEvent.upload(input, new File([image], "avatar.png", { type: "image/png" }));
  await expect.element(dialog.getByRole("button", { name: "Remove picture" })).toBeVisible();
  await dialog.getByRole("button", { name: "Environment" }).click();
  await dialog.getByText("agk-qbo-controller").click();
  await dialog.getByRole("button", { name: "Save profile" }).click();
  await expect.element(dialog).not.toBeInTheDocument();
  expect(board.profiles[0]?.avatar).toMatch(/^data:image\/jpeg;base64,/);
  expect(board.profiles[0]?.skills).toEqual(["agk-qbo-controller"]);
  await settings.click();
  await dialog.getByRole("button", { name: "Instructions" }).click();
  await dialog.getByRole("button", { name: "Write it yourself" }).click();
  await dialog.getByLabelText("AGENTS.md").fill("Check the evidence.");
  await dialog.getByRole("button", { name: "CREW.md" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
  await expect.element(dialog.getByLabelText("AGENTS.md")).toHaveValue("Check the evidence.");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect.element(dialog.getByText("Markdown")).toBeVisible();
  await dialog.getByRole("button", { name: "Automations" }).click();
  await dialog.getByRole("button", { name: "Daily invoice & PO check" }).click();
  await dialog.getByRole("button", { name: "Manual run" }).click();
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect.element(dialog.getByRole("button", { name: "Run now" })).toBeVisible();
  expect(conversation.automations[0]?.trigger).toBe("manual");
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  const composer = chat.getByLabelText("Message AGK Controller");
  await composer.fill("/agents Cite the source.");
  await chat.getByRole("button", { name: "Save instructions" }).click();
  await expect.element(chat.getByText("Saved to AGENTS.md")).toBeVisible();
  expect(conversation.instructions["AGENTS.md"].text).toEqual(
    "Check the evidence.\n\nCite the source.",
  );
  await composer.fill("Compare the invoice to the receipt.");
  using _timers = fakeTimers({ shouldAdvanceTime: true });
  using starts = vi.spyOn(window, "setInterval");
  using stops = vi.spyOn(window, "clearInterval");
  await chat.getByRole("button", { name: "Send message" }).click();
  await expect.element(chat.getByText("Operations Captain")).toBeVisible();
  await expect.element(chat.getByText("Independent review")).toBeVisible();
  await chat.getByText("Accounting", { exact: true }).click();
  await expect.element(chat.getByText("Two units disputed.")).toBeVisible();
  expect(transport.calls.at(-1)).toEqual({
    action: "start",
    id: expect.any(String),
    profileId,
    role: "accounting",
    revision: 1,
    brief: "Compare the invoice to the receipt.",
  });
  await chat.getByRole("button", { name: "Crew", exact: true }).first().click();
  await expect.element(chat.getByRole("complementary", { name: "Crew" })).toBeVisible();
  await expect.element(composer).toBeVisible();
  const count = transport.calls.length;
  const pollIndex = starts.mock.calls.findIndex(([, delay]) => delay === 10000);
  expect(pollIndex).toBeGreaterThanOrEqual(0);
  const poll = starts.mock.results[pollIndex]!.value;
  await vi.advanceTimersByTimeAsync(10500);
  await vi.waitFor(() => expect(transport.calls).toHaveLength(count + 1));
  await screen.getByText("Thread other", { exact: true }).first().click();
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();
  await screen.getByText("Thread thread", { exact: true }).first().click();
  await vi.advanceTimersByTimeAsync(25000);
  expect(transport.calls).toHaveLength(count + 1);
  expect(stops).toHaveBeenCalledWith(poll);
  expect(starts.mock.calls.filter(([, delay]) => delay === 10000)).toHaveLength(1);
  await screen.getByRole("button", { name: "AGK Controller", exact: true }).click();
  await expect.element(chat.getByText("Independent review")).toBeVisible();
});

it("stops Captains polling when the application sidebar or document is hidden", async () => {
  if (!captainsEnabled) return;

  using _environment = installFakeEnvironment([]);
  const activeBoard: CaptainBoard = {
    ...exampleBoard,
    jobs: [
      {
        id: "11111111-2222-3333-4444-555555555555",
        role: "accounting",
        profileId: "agk-controller",
        title: "Verify vendor invoice",
        status: "running",
        created: 1797118758,
      },
    ],
  };
  using transport = boardTransport(async () => activeBoard);
  using _timers = fakeTimers({ shouldAdvanceTime: true });
  let hidden = false;
  const hiddenDescriptor = Object.getOwnPropertyDescriptor(Document.prototype, "hidden");
  Object.defineProperty(document, "hidden", {
    configurable: true,
    get: () => hidden,
  });
  try {
    await using screen = await renderConnected(
      <SidebarProvider>
        <SidebarTrigger aria-label="Toggle app sidebar" />
        <div className="flex h-150 w-72 flex-col bg-sidebar">
          <SidebarContent>
            <span>Thread</span>
          </SidebarContent>
        </div>
      </SidebarProvider>,
    );
    await screen.getByRole("button", { name: "Captains" }).click();
    await expect.element(screen.getByText("Hermes online")).toBeVisible();
    expect(transport.calls).toEqual([{ action: "list" }]);

    // Polling runs while sidebar and document are visible.
    await vi.advanceTimersByTimeAsync(10_500);
    await vi.waitFor(() => expect(transport.calls).toHaveLength(2));

    // Hiding the document clears the interval and stops polling.
    hidden = true;
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(25_000);
    expect(transport.calls).toHaveLength(2);

    // Restoring document visibility refreshes once and resumes polling.
    hidden = false;
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.waitFor(() => expect(transport.calls).toHaveLength(3));

    // Hiding the application sidebar stops polling even while Captains stays expanded.
    await screen.getByRole("button", { name: "Toggle app sidebar" }).click();
    await vi.advanceTimersByTimeAsync(25_000);
    expect(transport.calls).toHaveLength(3);
  } finally {
    if (hiddenDescriptor) Object.defineProperty(document, "hidden", hiddenDescriptor);
    else Reflect.deleteProperty(document, "hidden");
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
