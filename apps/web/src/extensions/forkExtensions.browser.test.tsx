import { answerRpc } from "../../test/fakeEnvironment";
import {
  ENVIRONMENT_ID,
  installFakeEnvironment,
  renderConnected,
  serveExtensions,
  threadWithHistory,
} from "./environment.testkit";
import "~/index.css";
import { RegistryContext } from "@effect/atom-react";
import * as Effect from "effect/Effect";
import { AtomRegistry } from "effect/reactivity";
import {
  DEFAULT_CAPTAIN_MODEL,
  EnvironmentId,
  ORCHESTRATION_V2_WS_METHODS,
  ThreadId,
  type CaptainBoard,
  type CaptainDeck,
  type CaptainRequest,
} from "@t3tools/contracts";
import { PROCUREMENT_ORCHESTRATOR } from "@t3tools/shared/extensions/prompt-modifiers/presetSchema";
import { applyPreset } from "@t3tools/shared/extensions/prompt-modifiers/applyPreset";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { act, fakeTimers, render } from "../../test/render";
import { Sidebar, SidebarProvider, SidebarTrigger } from "../components/ui/sidebar";
import { toastManager } from "../components/ui/toast";
import { environmentCatalog } from "../connection/catalog";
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
import { Automations } from "./captains/Automations";
import { CaptainLanding } from "./captains/CaptainLanding";
import Captains from "./captains/Captains";
import { useBoard } from "./captains/useBoard";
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
      defaultModel: DEFAULT_CAPTAIN_MODEL,
      authorizedSubagents: [],
      hermesProfile: null,
      revision: 0,
    },
  ],
  availableSkills: {
    accounting: ["agk-qbo-controller"],
    procurement: ["procurement-ops"],
    maintenance: [],
  },
  availableProfiles: ["missive-router", "wsl-admin"],
  availableProfileMeta: {},
};

function chatBoard(
  profileId = "agk-controller",
  status: "running" | "blocked" | "done" = "running",
): CaptainBoard {
  const empty = { text: "", version: "a".repeat(64) };
  const procurement = profileId === "procurement";
  const job = {
    id: procurement
      ? "22222222-2222-3333-4444-555555555555"
      : "11111111-2222-3333-4444-555555555555",
    role: procurement ? ("procurement" as const) : ("accounting" as const),
    profileId,
    title: "Verify vendor invoice",
    status,
    created: 1797118758,
  };
  return {
    ...exampleBoard,
    profiles: [
      ...exampleBoard.profiles,
      { ...exampleBoard.profiles[0]!, id: "procurement", name: "Procurement", role: "procurement" },
    ],
    jobs: [job],
    conversation: {
      profileId,
      workspace: "/workspaces",
      instructions: { "AGENTS.md": empty, "CREW.md": empty },
      automations: [],
      older: false,
      entries: [
        {
          id: job.id,
          created: job.created,
          brief: job.title,
          status,
          thread: "chat",
          replies: [],
          steps: [
            { role: job.role, status, message: status === "blocked" ? "Which receipt?" : null },
            { role: "review", status: "todo", message: null },
            { role: "operations", status: "todo", message: null },
          ],
        },
      ],
    },
  };
}

it("falls back from a Captain deep link when discovery finishes without a local environment", async () => {
  if (!captainsEnabled) return;
  const landing = (isReady: boolean) => (
    <RegistryContext.Provider
      value={AtomRegistry.make({
        initialValues: [[environmentCatalog.catalogValueAtom, { isReady, entries: new Map() }]],
      })}
    >
      <CaptainLanding fallback={<span>Normal landing</span>} />
    </RegistryContext.Provider>
  );
  await using screen = await render(landing(false), { router: "/#captain/agk-controller" });
  await expect.element(screen.getByRole("main")).toHaveAttribute("aria-busy", "true");
  await screen.rerender(landing(true));
  await expect.element(screen.getByText("Normal landing")).toBeVisible();
});

it("keeps unsent messages and blocked replies separate across Captain switches until confirmed", async () => {
  if (!captainsEnabled) return;
  using _environment = installFakeEnvironment([threadWithHistory("thread", 1)]);
  let fail = true;
  using transport = boardTransport(async (input) => {
    if (input.action === "start" && fail) {
      fail = false;
      throw new Error("Lost send response");
    }
    return chatBoard("profileId" in input ? input.profileId : undefined, "blocked");
  });
  await using screen = await mountThread();
  await screen.getByRole("button", { name: "Captains", exact: true }).click();
  const visit = async (name: string) => {
    await screen.getByRole("button", { name, exact: true }).click();
    await expect.element(screen.getByRole("heading", { name, exact: true })).toBeVisible();
    await screen.getByRole("button", { name: /^Crew/ }).first().click();
    await expect.element(screen.getByLabelText("Reply", { exact: true })).toBeVisible();
  };
  const brief = screen.getByLabelText("Crew assignment brief", { exact: true });
  const reply = screen.getByLabelText("Reply", { exact: true });
  await visit("AGK Controller");
  await brief.fill("Reconcile payment");
  await reply.fill("Receipt A");
  const startBtn = screen.getByRole("button", { name: "Start assignment", exact: true });
  await startBtn.click();
  await expect.element(screen.getByText(/Couldn’t reach Captains/)).toBeVisible();
  await visit("Procurement");
  await expect.element(brief).toHaveValue("");
  await expect.element(reply).toHaveValue("");
  await brief.fill("Check order");
  await reply.fill("Receipt B");
  await visit("AGK Controller");
  await expect.element(brief).toHaveValue("Reconcile payment");
  await expect.element(reply).toHaveValue("Receipt A");
  await startBtn.click();
  await expect.element(brief).toHaveValue("");
  const sends = transport.calls.filter((input) => input.action === "start");
  expect(sends).toHaveLength(2);
  expect(sends[1]?.id).toBe(sends[0]?.id);
  await expect.element(reply).toHaveValue("Receipt A");
  await screen.getByRole("button", { name: "Reply and resume" }).click();
  await expect.element(reply).toHaveValue("");
  await visit("Procurement");
  await expect.element(brief).toHaveValue("Check order");
  await expect.element(reply).toHaveValue("Receipt B");
  await brief.fill("");
  await reply.fill("");
  await visit("AGK Controller");
  await expect.element(brief).toHaveValue("");
  await expect.element(reply).toHaveValue("");
});

it("pauses real Captain chat polling in Settings, while drafting and while hidden, then resumes", async () => {
  if (!captainsEnabled) return;
  using _environment = installFakeEnvironment([]);
  using transport = boardTransport(async () => chatBoard());
  using hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  using _timers = fakeTimers({ shouldAdvanceTime: true });
  await using screen = await renderConnected(
    <SidebarProvider defaultOpen={false}>
      <Sidebar>
        <SidebarTrigger aria-label="Close mobile sidebar" />
      </Sidebar>
      <Captains environmentId={ENVIRONMENT_ID} profileId="agk-controller" />
    </SidebarProvider>,
  );
  await expect.element(screen.getByText("Hermes online")).toBeVisible();
  await screen.getByRole("button", { name: "Settings", exact: true }).first().click();
  const dialog = page.getByRole("dialog");
  await expect.element(dialog).toBeVisible();
  await vi.advanceTimersByTimeAsync(25_000);
  expect(transport.calls).toHaveLength(1);
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect.element(dialog).not.toBeInTheDocument();
  await vi.advanceTimersByTimeAsync(10_500);
  await vi.waitFor(() => expect(transport.calls).toHaveLength(2));
  const composer = screen.getByLabelText("Message AGK Controller");
  await composer.fill("Draft");
  await vi.advanceTimersByTimeAsync(25_000);
  expect(transport.calls).toHaveLength(2);
  await composer.fill("");
  hidden.mockReturnValue(true);
  document.dispatchEvent(new Event("visibilitychange"));
  await vi.advanceTimersByTimeAsync(25_000);
  expect(transport.calls).toHaveLength(2);
  hidden.mockReturnValue(false);
  document.dispatchEvent(new Event("visibilitychange"));
  await vi.waitFor(() => expect(transport.calls).toHaveLength(3));
  await page.viewport(390, 820);
  await screen.getByRole("button", { name: "Toggle Sidebar" }).click();
  const close = page.getByRole("button", { name: "Close mobile sidebar" });
  await expect.element(close).toBeVisible();
  await vi.advanceTimersByTimeAsync(25_000);
  expect(transport.calls).toHaveLength(3);
  await close.click();
  await expect.element(screen.getByRole("button", { name: "Toggle Sidebar" })).toBeVisible();
  await vi.waitFor(() => expect(transport.calls).toHaveLength(4));
  await vi.advanceTimersByTimeAsync(10_500);
  await vi.waitFor(() => expect(transport.calls).toHaveLength(5));
  await page.viewport(1440, 900);
  expect(
    transport.calls.every(
      (input) => input.action === "list" && input.profileId === "agk-controller",
    ),
  ).toBe(true);
});

it("orders overlapping sidebar and chat reads and discards a completion after chat unmount", async () => {
  if (!captainsEnabled) return;
  using _environment = installFakeEnvironment([]);
  const first = Promise.withResolvers<CaptainBoard>();
  const last = Promise.withResolvers<CaptainBoard>();
  const responses = [first.promise, Promise.resolve(chatBoard()), last.promise];
  using transport = boardTransport(async () => responses.shift()!);
  using notifications = vi.spyOn(toastManager, "add");
  const requests: Promise<boolean>[] = [];
  function Reader({ profileId }: { profileId?: string }) {
    const { board, refresh } = useBoard(ENVIRONMENT_ID, false, false, profileId);
    return (
      <button type="button" onClick={() => requests.push(refresh())}>
        {profileId ?? "Sidebar"} {board?.jobs[0]?.status}
      </button>
    );
  }
  const readers = (open: boolean) => (
    <>
      <Reader />
      {open && <Reader profileId="agk-controller" />}
    </>
  );
  await using screen = await renderConnected(readers(true));
  const sidebar = screen.getByRole("button", { name: /^Sidebar/ });
  const chat = screen.getByRole("button", { name: /^agk-controller/ });
  await sidebar.click();
  await vi.waitFor(() => expect(transport.calls).toHaveLength(1));
  await chat.click();
  await expect.element(sidebar).toHaveTextContent("Sidebar running");
  await expect.element(chat).toHaveTextContent("agk-controller running");
  await act(async () => {
    first.resolve(chatBoard("agk-controller", "blocked"));
    await requests[0];
  });
  await expect.element(sidebar).toHaveTextContent("Sidebar running");
  await chat.click();
  await vi.waitFor(() => expect(transport.calls).toHaveLength(3));
  await screen.rerender(readers(false));
  await act(async () => {
    last.resolve(chatBoard("agk-controller", "done"));
    await requests[2];
  });
  await expect.element(sidebar).toHaveTextContent("Sidebar running");
  expect(notifications).not.toHaveBeenCalled();
});

it("revalidates a remounted Captain chat and sidebar when a write commits after switching away", async () => {
  if (!captainsEnabled) return;
  using _environment = installFakeEnvironment([]);
  const commit = Promise.withResolvers<void>();
  let committed: CaptainBoard | null = null;
  const emptyBoard = (profileId: string): CaptainBoard => ({
    ...exampleBoard,
    profiles: [
      ...exampleBoard.profiles,
      {
        id: "procurement",
        name: "Procurement",
        role: "procurement",
        description: "",
        alias: "",
        notifications: true,
        avatar: null,
        skills: [],
        defaultModel: DEFAULT_CAPTAIN_MODEL,
        authorizedSubagents: [],
        hermesProfile: null,
        revision: 0,
      },
    ],
    jobs: [],
    conversation: {
      profileId,
      workspace: "/home/test/.hermes/kanban/boards/t3-captains/workspaces",
      instructions: {
        "AGENTS.md": { text: "", version: "a".repeat(64) },
        "CREW.md": { text: "", version: "a".repeat(64) },
      },
      automations: [],
      entries: [],
      older: false,
    },
  });
  using transport = boardTransport(async (input) => {
    if (input.action === "start") {
      await commit.promise;
      committed = chatBoard("agk-controller", "running");
      return committed;
    }
    if (committed && input.action === "list" && input.profileId === "agk-controller")
      return committed;
    return emptyBoard(
      input.action === "list" ? (input.profileId ?? "agk-controller") : "agk-controller",
    );
  });
  function Switchable({ profileId }: { profileId: string }) {
    const { board } = useBoard(ENVIRONMENT_ID, false, false);
    return (
      <SidebarProvider>
        <div data-testid="sidebar-status">{board?.jobs[0]?.status ?? "empty"}</div>
        <Captains key={profileId} environmentId={ENVIRONMENT_ID} profileId={profileId} />
      </SidebarProvider>
    );
  }
  await using screen = await renderConnected(<Switchable profileId="agk-controller" />);
  await screen.getByRole("button", { name: /^Crew/ }).first().click();
  const brief = screen.getByLabelText("Crew assignment brief");
  await expect.element(brief).toBeVisible();
  await brief.fill("Verify vendor invoice");
  await screen.getByRole("button", { name: "Start assignment" }).click();
  await vi.waitFor(() => expect(transport.calls.some((c) => c.action === "start")).toBe(true));

  // Switch AGK -> Procurement -> AGK before the write finishes.
  await screen.rerender(<Switchable profileId="procurement" />);
  await expect.element(screen.getByLabelText("Message Procurement")).toBeVisible();
  await screen.rerender(<Switchable profileId="agk-controller" />);
  await expect.element(screen.getByTestId("sidebar-status")).toHaveTextContent("empty");

  // Commit the in-flight write; both sidebar and remounted AGK chat must reflect it.
  commit.resolve();
  await expect.element(screen.getByTestId("sidebar-status")).toHaveTextContent("running");
  await screen.getByRole("button", { name: /^Crew/ }).first().click();
  await expect.element(screen.getByText("Verify vendor invoice")).toBeVisible();
});

it("keeps newer writes ahead of late unmounted writes and revalidates chats revealed after hidden commits", async () => {
  if (!captainsEnabled) return;
  using _environment = installFakeEnvironment([]);
  const writes = [
    Promise.withResolvers<CaptainBoard>(),
    Promise.withResolvers<CaptainBoard>(),
    Promise.withResolvers<CaptainBoard>(),
  ];
  let latest: CaptainBoard = chatBoard("agk-controller", "blocked");
  let writeIndex = 0;
  using transport = boardTransport(async (input) => {
    if (input.action === "cancel") return writes[writeIndex++]!.promise;
    return latest;
  });
  const pendingWrites: Promise<boolean>[] = [];
  function FirstWriter() {
    const first = useBoard(ENVIRONMENT_ID, false, false, "procurement");
    return (
      <button
        type="button"
        onClick={() =>
          pendingWrites.push(
            first.request({
              action: "cancel",
              id: "11111111-2222-3333-4444-555555555555",
            }),
          )
        }
      >
        Write first
      </button>
    );
  }
  function Harness({ showFirst, secondVisible }: { showFirst: boolean; secondVisible: boolean }) {
    const sidebar = useBoard(ENVIRONMENT_ID, false, false);
    const second = useBoard(ENVIRONMENT_ID, secondVisible, false, "agk-controller");
    return (
      <>
        <div data-testid="sidebar-state">{sidebar.board?.jobs[0]?.status ?? "none"}</div>
        <div data-testid="second-state">{second.board?.jobs[0]?.status ?? "none"}</div>
        {showFirst && <FirstWriter />}
        <button
          type="button"
          onClick={() =>
            pendingWrites.push(
              second.request({
                action: "cancel",
                id: "11111111-2222-3333-4444-555555555555",
              }),
            )
          }
        >
          Write second
        </button>
      </>
    );
  }
  await using screen = await renderConnected(<Harness showFirst secondVisible />);
  await expect.element(screen.getByTestId("second-state")).toHaveTextContent("blocked");

  // Start write 1, unmount its caller, start newer write 2, then resolve write 1 before write 2.
  await screen.getByRole("button", { name: "Write first" }).click();
  await vi.waitFor(() => expect(writeIndex).toBe(1));
  await screen.rerender(<Harness showFirst={false} secondVisible={false} />);
  await screen.getByRole("button", { name: "Write second" }).click();
  await vi.waitFor(() => expect(writeIndex).toBe(2));

  await act(async () => {
    writes[0]!.resolve(chatBoard("agk-controller", "running"));
    await pendingWrites[0];
  });
  await act(async () => {
    writes[1]!.resolve(chatBoard("agk-controller", "done"));
    await pendingWrites[1];
  });
  // Newer write 2 ("done") must NOT be superseded by late unmounted write 1 ("running").
  await expect.element(screen.getByTestId("sidebar-state")).toHaveTextContent("done");

  // Now simulate a hidden chat receiving a cross-mount write commit, then revealing within 15s.
  latest = chatBoard("agk-controller", "done");
  await screen.rerender(<Harness showFirst secondVisible />);
  await expect.element(screen.getByTestId("second-state")).toHaveTextContent("done");
  await screen.rerender(<Harness showFirst secondVisible={false} />);
  const callsBeforeHiddenCommit = transport.calls.length;
  latest = chatBoard("agk-controller", "running");
  await screen.getByRole("button", { name: "Write first" }).click();
  await vi.waitFor(() => expect(writeIndex).toBe(3));
  await screen.rerender(<Harness showFirst={false} secondVisible={false} />);
  await act(async () => {
    writes[2]!.resolve(latest);
    await pendingWrites[2];
  });
  // While hidden, no extra list request fires yet.
  expect(
    transport.calls.slice(callsBeforeHiddenCommit).filter((c) => c.action === "list"),
  ).toHaveLength(0);
  // Revealing the chat immediately within 15s revalidates and shows "running".
  await screen.rerender(<Harness showFirst={false} secondVisible />);
  await expect.element(screen.getByTestId("second-state")).toHaveTextContent("running");
});

it("reuses a manual automation ID after a lost response until the run is confirmed or edited", async () => {
  if (!captainsEnabled) return;
  using _environment = installFakeEnvironment([]);
  const board = chatBoard("agk-controller", "done");
  const runs: string[] = [];
  let revision = 0;
  let instructions = "Review order";
  using _transport = boardTransport(async (input) => {
    if (input.action === "saveAutomation") {
      revision += 1;
      instructions = input.automation.instructions;
    }
    if (input.action === "runAutomation") {
      runs.push(input.id);
      if (runs.length === 1 || runs.length === 3) throw new Error("Lost run response");
    }
    return {
      ...board,
      conversation: {
        ...board.conversation!,
        automations: [
          {
            id: "33333333-2222-3333-4444-555555555555",
            revision,
            name: "Review",
            instructions,
            trigger: "manual",
            enabled: true,
            weekday: 0,
            time: "09:00",
            target: "standing",
          },
        ],
      },
    };
  });
  await using screen = await renderConnected(
    <SidebarProvider>
      <Captains environmentId={ENVIRONMENT_ID} profileId="agk-controller" />
    </SidebarProvider>,
  );
  const dialog = page.getByRole("dialog");
  async function openAutomations() {
    await screen.getByRole("button", { name: "Settings", exact: true }).first().click();
    await dialog.getByRole("button", { name: "Automations" }).click();
  }
  async function run() {
    await openAutomations();
    await dialog.getByRole("button", { name: "Run now" }).click();
  }
  await run();
  await expect.element(dialog.getByRole("alert")).toBeVisible();
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect.element(dialog).not.toBeInTheDocument();
  await run();
  await expect.element(dialog).not.toBeInTheDocument();
  expect(runs).toHaveLength(2);
  expect(runs[1]).toBe(runs[0]);

  // Fail once on revision 0, edit instructions to revision 1, and verify a fresh ID is used.
  await run();
  await expect.element(dialog.getByRole("alert")).toBeVisible();
  await dialog.getByRole("button", { name: /^Review/ }).click();
  await dialog.getByLabelText("Instructions", { exact: true }).fill("Review updated order");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await dialog.getByRole("button", { name: "Run now" }).click();
  await expect.element(dialog).not.toBeInTheDocument();
  expect(runs).toHaveLength(4);
  expect(runs[3]).not.toBe(runs[2]);
});

it("prefills all three automation briefs in the selected language", async () => {
  if (!captainsEnabled) return;
  const briefs: string[] = [];
  await using screen = await render(
    <Automations
      environmentId={ENVIRONMENT_ID}
      chat={chatBoard().conversation!}
      online
      rule={null}
      setRule={(rule) => {
        if (rule) briefs.push(rule.instructions);
      }}
      save={async () => false}
      writing={false}
      onRun={() => {}}
    />,
    { locale: "de" },
  );
  for (const name of [
    /Täglicher Rechnungs/,
    /Wöchentliche Prüfung/,
    /Synchronisierung des Forks/,
  ]) {
    await screen.getByRole("button", { name }).click();
  }
  expect(briefs).toEqual([
    expect.stringMatching(/^Vergleiche die vorgelegten Rechnungen/),
    expect.stringMatching(/^Prüfe die vorgelegte Fälligkeitsübersicht/),
    expect.stringMatching(/^Vergleiche die bereitgestellten Upstream/),
  ]);
});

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
    if (input.action === "saveAutomation") {
      conversation = { ...conversation, automations: [{ ...input.automation, revision: 0 }] };
      return { ...board, conversation, timerCleanupFailed: true };
    }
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
  await expect
    .element(dialog.getByText("A short handle shown below the Captain’s name."))
    .toBeVisible();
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
  expect(board.profiles[0]?.avatar).toMatch(/^data:image\/(?:webp|jpeg);base64,/);
  expect(board.profiles[0]?.skills).toEqual(["agk-qbo-controller"]);
  // Verify the uploaded avatar is cached and renders immediately without flashing initials while loading.
  const cachedRaw = localStorage.getItem("t3-captains-profiles:" + ENVIRONMENT_ID);
  expect(cachedRaw).toContain("data:image/");
  expect(chat.element().querySelector('img[src^="data:image/"]')).not.toBeNull();
  await settings.click();
  await dialog.getByRole("button", { name: "Instructions" }).click();
  await expect.element(dialog.getByText(/Type \/agents or \/crew/)).toBeVisible();
  await dialog.getByRole("button", { name: "Write it yourself" }).click();
  await dialog.getByLabelText("AGENTS.md").fill("Check the evidence.");
  await dialog.getByRole("button", { name: "CREW.md" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
  await expect.element(dialog.getByLabelText("AGENTS.md")).toHaveValue("Check the evidence.");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect.element(dialog.getByText("Markdown")).toBeVisible();
  await dialog.getByRole("button", { name: "Automations" }).click();
  await dialog.getByRole("button", { name: "Daily invoice & PO check" }).click();
  await expect
    .element(dialog.getByLabelText("Instructions", { exact: true }))
    .toHaveValue(
      "Compare the supplied invoices, POs and receipts. Flag discrepancies and missing source data.",
    );
  await dialog.getByLabelText("Ubuntu time").fill("");
  await expect.element(dialog.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await dialog.getByRole("button", { name: "Manual run" }).click();
  using notifications = vi.spyOn(toastManager, "add");
  await dialog.getByRole("button", { name: "Save", exact: true }).click();
  const run = dialog.getByRole("button", { name: "Run now" });
  await expect.element(run).toBeVisible();
  expect(conversation.automations[0]?.trigger).toBe("manual");
  expect(conversation.automations[0]?.time).toBe("09:00");
  expect(notifications).toHaveBeenCalledWith(
    expect.objectContaining({
      type: "warning",
      description: expect.stringContaining("t3-captains.timer"),
    }),
  );
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  const composer = chat.getByLabelText("Message AGK Controller");
  await composer.fill("/agents Cite the source.");
  await chat.getByRole("button", { name: "Save instructions" }).click();
  await expect.element(chat.getByText("Saved to AGENTS.md")).toBeVisible();
  expect(conversation.instructions["AGENTS.md"].text).toEqual(
    "Check the evidence.\n\nCite the source.",
  );
  // Open Crew to launch an explicit 3-stage assignment while keeping main chat composer visible.
  await chat.getByRole("button", { name: /^Crew/ }).first().click();
  await expect.element(chat.getByRole("complementary", { name: "Crew" })).toBeVisible();
  await expect.element(composer).toBeVisible();
  await chat.getByLabelText("Crew assignment brief").fill("Compare the invoice to the receipt.");
  using _timers = fakeTimers({ shouldAdvanceTime: true });
  using starts = vi.spyOn(window, "setInterval");
  using stops = vi.spyOn(window, "clearInterval");
  await chat.getByRole("button", { name: "Start assignment" }).click();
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
  await chat.getByRole("button", { name: /^Crew/ }).first().click();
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

it("renders Captain Deck in extended mode, toggles with Alt+D, and moves Kanban courts", async () => {
  if (!captainsEnabled) return;

  using _environment = installFakeEnvironment([]);
  const deckVersion = "a".repeat(64);
  const nextVersion = "b".repeat(64);
  const baseDeck = {
    version: deckVersion,
    title: "Procurement Deck",
    attention: "extended" as const,
    updatedAt: "2026-12-14T20:00:00-05:00",
    widgets: [
      {
        id: "delivery-board",
        kind: "table" as const,
        title: "Delivery Board",
        columns: ["Item", "Status"],
        rows: [
          {
            id: "po-101",
            cells: ["Backlit Mirrors", "In Transit"],
            badge: "UPS",
            tone: "info" as const,
            href: "https://www.ups.com/track?tracknum=1Z999",
            linkLabel: "Track",
          },
        ],
      },
      {
        id: "konover-wo",
        kind: "kanban" as const,
        title: "Konover Work Orders",
        columns: [
          {
            id: "sub",
            title: "In Sub's Court",
            tone: "warning" as const,
            cards: [
              {
                id: "kon-1",
                title: "Unit 204 vanity repair",
                meta: "588 Alfred St",
                court: "Hardpine",
                tone: "warning" as const,
              },
            ],
          },
          {
            id: "done",
            title: "Verified Complete",
            tone: "success" as const,
            cards: [],
          },
        ],
      },
    ],
  };
  let currentDeck: CaptainDeck = baseDeck;
  const makeBoard = (): CaptainBoard => ({
    online: true,
    profiles: [
      {
        id: "procurement",
        name: "Procurement",
        role: "procurement",
        description: "",
        alias: "",
        notifications: true,
        revision: 0,
        avatar: null,
        skills: [],
        defaultModel: DEFAULT_CAPTAIN_MODEL,
        authorizedSubagents: [],
        hermesProfile: null,
      },
    ],
    availableSkills: { accounting: [], procurement: [], maintenance: [] },
    availableProfiles: [],
    availableProfileMeta: {},
    jobs: [],
    detail: null,
    conversation: {
      profileId: "procurement",
      workspace: "/home/jay/.hermes/kanban/boards/t3-captains/workspaces",
      instructions: {
        "AGENTS.md": { version: "0".repeat(64), text: "" },
        "CREW.md": { version: "0".repeat(64), text: "" },
      },
      deck: currentDeck,
      automations: [],
      entries: [
        {
          id: "11111111-2222-3333-4444-555555555555",
          brief: "Update delivery board and Konover work orders",
          created: 1797118758,
          status: "done",
          thread: "chat",
          replies: [],
          steps: [
            { role: "procurement", status: "done", message: "Reviewed." },
            { role: "review", status: "done", message: "Approved." },
            {
              role: "operations",
              status: "done",
              message: 'Board refreshed.\n```deck\n{"title":"Procurement Deck"}\n```',
            },
          ],
        },
      ],
      older: false,
    },
  });

  using transport = boardTransport(async (input) => {
    if (input.action === "saveDeck") {
      currentDeck = { ...input.deck, version: nextVersion };
    }
    return makeBoard();
  });

  await using screen = await renderConnected(
    <SidebarProvider>
      <Captains environmentId={ENVIRONMENT_ID} profileId="procurement" />
    </SidebarProvider>,
  );

  const deckAside = screen.getByRole("complementary", { name: "Deck" });
  await expect.element(deckAside).toBeVisible();
  expect(deckAside.element().className).toContain("md:w-[26rem]");
  await expect.element(screen.getByText("Backlit Mirrors")).toBeVisible();

  // Switch to Konover Work Orders kanban tab and move card to Verified Complete.
  await screen.getByRole("tab", { name: /Konover Work Orders/ }).click();
  await expect.element(screen.getByText("Unit 204 vanity repair")).toBeVisible();
  const moveSelect = screen
    .getByLabelText("Move Unit 204 vanity repair")
    .element() as HTMLSelectElement;
  await userEvent.selectOptions(moveSelect, "done");
  await vi.waitFor(() =>
    expect(transport.calls.some((call) => call.action === "saveDeck")).toBe(true),
  );

  // Crew rail displays the handoff body and inline Open Deck notice.
  await screen.getByRole("button", { name: /^Crew/ }).first().click();
  await expect.element(screen.getByText("Board refreshed.")).toBeVisible();
  await expect.element(screen.getByText("Open Deck: Procurement Deck")).toBeVisible();

  // Alt+D toggles the Deck sidebar open and closed.
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "d", altKey: true, bubbles: true }));
  await expect.element(screen.getByRole("complementary", { name: "Deck" })).toBeVisible();
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "d", altKey: true, bubbles: true }));
  await expect.element(screen.getByRole("complementary", { name: "Deck" })).not.toBeInTheDocument();
});

it("auto-recovers from a transient Captains bridge failure while visible", async () => {
  if (!captainsEnabled) return;
  using _environment = installFakeEnvironment([]);
  let attempts = 0;
  using transport = boardTransport(async () => {
    attempts += 1;
    if (attempts === 1) throw new Error("Cold WSL startup timeout");
    return exampleBoard;
  });
  using _timers = fakeTimers({ shouldAdvanceTime: true });
  await using screen = await renderConnected(
    <SidebarProvider>
      <div className="flex h-150 w-72 flex-col bg-sidebar">
        <SidebarContent>
          <span>Thread</span>
        </SidebarContent>
      </div>
    </SidebarProvider>,
  );
  await screen.getByRole("button", { name: "Captains" }).click();
  await expect.element(screen.getByRole("alert")).toBeVisible();
  expect(transport.calls).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(2600);
  await expect.element(screen.getByText("Hermes online")).toBeVisible();
  await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
  expect(transport.calls).toHaveLength(2);
});

it("configures a Captain's default model and authorized subagents in settings", async () => {
  if (!captainsEnabled) return;
  using _environment = installFakeEnvironment([]);
  let current = chatBoard("agk-controller", "done");
  using transport = boardTransport(async (input) => {
    if (input.action === "saveProfile") {
      const updated = { ...input.profile, revision: input.profile.revision + 1 };
      current = {
        ...current,
        profiles: current.profiles.map((p) => (p.id === updated.id ? updated : p)),
      };
    }
    return current;
  });

  await using screen = await renderConnected(
    <SidebarProvider>
      <Captains environmentId={ENVIRONMENT_ID} profileId="agk-controller" />
    </SidebarProvider>,
  );

  await expect.element(screen.getByText(/GPT-6\.3[- ]Astra/)).toBeVisible();
  await screen.getByRole("button", { name: "Settings" }).first().click();
  await page.getByRole("button", { name: "Model & subagents" }).click();

  // Change default reasoning effort from Low to High.
  await page.getByLabelText("Default reasoning effort").click();
  await page.getByRole("option", { name: "High", exact: true }).click();

  // Authorize another Captain, a local Hermes profile, and a provider model.
  await page.getByRole("checkbox", { name: /Procurement/ }).click();
  await page.getByRole("checkbox", { name: "missive-router" }).click();
  await page.getByRole("button", { name: "Add", exact: true }).click();

  await page.getByRole("button", { name: "Save profile" }).click();

  await vi.waitFor(() =>
    expect(transport.calls.some((call) => call.action === "saveProfile")).toBe(true),
  );
  const saved = transport.calls.find(
    (call): call is Extract<CaptainRequest, { action: "saveProfile" }> =>
      call.action === "saveProfile",
  )!;
  expect(saved.profile.defaultModel).toEqual({
    provider: "",
    model: "gpt-6.3-astra",
    effort: "high",
  });
  expect(saved.profile.authorizedSubagents).toEqual([
    { kind: "captain", profileId: "procurement" },
    { kind: "profile", profile: "missive-router" },
    expect.objectContaining({ kind: "model", effort: "low" }),
  ]);
  await expect.element(screen.getByText("3 subagents")).toBeVisible();
});

it("chats directly with a Captain using T3 thread chat without starting Crew assignments", async () => {
  if (!captainsEnabled) return;
  localStorage.removeItem(`t3-captains-chat-thread:${ENVIRONMENT_ID}:agk-controller`);
  using _environment = installFakeEnvironment([threadWithHistory("thread", 1)], {
    acceptCommands: true,
  });
  const launched: Array<Record<string, unknown>> = [];
  using _launchRpc = answerRpc(ORCHESTRATION_V2_WS_METHODS.launchThread, (payload) => {
    const entry = payload as Record<string, unknown>;
    launched.push(entry);
    return Effect.succeed({ threadId: entry.threadId, sequence: 1 });
  });
  let boundThreadId: string | null = null;
  using transport = boardTransport(async (input) => {
    if (input.action === "setChatThread") boundThreadId = input.threadId;
    const base = chatBoard("agk-controller", "done");
    return {
      ...base,
      conversation: base.conversation
        ? { ...base.conversation, chatThreadId: boundThreadId }
        : null,
    };
  });

  await using screen = await mountThread();
  await screen.getByRole("button", { name: "Captains", exact: true }).click();
  await screen.getByRole("button", { name: "AGK Controller", exact: true }).click();
  await expect
    .element(screen.getByRole("heading", { name: "AGK Controller", exact: true }))
    .toBeVisible();

  const composer = screen.getByLabelText("Message AGK Controller");
  await expect.element(composer).toBeVisible();
  await composer.fill("Hello Captain, quick question");
  const sendButton = screen.getByRole("button", { name: "Send message" });
  await expect.element(sendButton).toBeEnabled();
  await sendButton.click();

  await vi.waitFor(() => expect(launched).toHaveLength(1));
  expect(launched[0]).toMatchObject({
    modelSelection: expect.objectContaining({ model: "gpt-6.3-astra" }),
    initialMessage: expect.objectContaining({ text: "Hello Captain, quick question" }),
  });
  // Sending a normal chat message must NOT start a Hermes Crew assignment.
  expect(transport.calls.some((call) => call.action === "start")).toBe(false);
  expect(transport.calls.some((call) => call.action === "setChatThread")).toBe(true);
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
