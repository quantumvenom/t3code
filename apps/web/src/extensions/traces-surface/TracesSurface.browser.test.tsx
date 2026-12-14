import {
  ENVIRONMENT_ID,
  serveExtensions,
  renderConnected as render,
  installFakeEnvironment,
  threadWithHistory,
} from "../environment.testkit";
import "~/index.css";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  MessageId,
  NodeId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type TraceReviewSave,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { useComposerDraftStore, composerTargetKey } from "../../composerDraftStore";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@t3tools/shared/keybindings";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { readForkExtensionGates } from "../serverGates";
import { nativeTraces } from "./nativeTraces";
import { presetProviders } from "@t3tools/shared/extensions/prompt-modifiers/fixtures.testkit";
import { RightPanelTabs, type RightPanelTabsProps } from "../../components/RightPanelTabs";
import { useRightPanelStore } from "../../rightPanelStore";
import TracesSurface, { NativeTracesView } from "./TracesSurface";
import { openTraces } from "./index";
import { recordTracesGate } from "../gateState";

function nativeRows(threadId: ThreadId) {
  const runId = RunId.make("run:thread:thread%3Aproject%3Aabc:ordinal:1");
  const userMessageId = MessageId.make("user-1");
  const started = DateTime.makeUnsafe("2026-12-11T16:16:13.800Z");
  const completed = DateTime.makeUnsafe("2026-12-11T16:16:43.817Z");
  return nativeTraces({
    threadRef: { threadId, environmentId: ENVIRONMENT_ID },
    family: [],
    connected: true,
    thread: {
      id: threadId,
      title: "Orchestrator thread",
      lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
      modelSelection: {
        instanceId: ProviderInstanceId.make("codex"),
        model: "gpt-6.2-astra",
        options: [{ id: "reasoningEffort", value: "xhigh" }],
      },
    },
    runs: [
      {
        id: runId,
        ordinal: 1,
        userMessageId,
        modelSelection: {
          instanceId: ProviderInstanceId.make("codex"),
          model: "gpt-6.1-sol",
          options: [{ id: "reasoningEffort", value: "xhigh" }],
        },
        status: "completed",
        requestedAt: started,
        startedAt: started,
        completedAt: completed,
      },
    ],
    messages: [
      {
        id: userMessageId,
        runId,
        role: "user",
        text: "Create a quick multiple-choice quiz",
      },
      {
        id: MessageId.make("assistant-1"),
        runId,
        role: "assistant",
        text: "Done.",
      },
    ],
    subagents: [
      {
        id: NodeId.make("rev-1"),
        threadId,
        runId,
        parentNodeId: NodeId.make("root"),
        origin: "app_owned",
        model: "gpt-6.2-astra",
        modelSelection: {
          instanceId: ProviderInstanceId.make("codex"),
          model: "gpt-6.2-astra",
          options: [{ id: "reasoningEffort", value: "xhigh" }],
        },
        executedModel: undefined,
        childThreadId: ThreadId.make("child-rev"),
        title: "Reviewer verify quiz answers",
        prompt: "Verify quiz answers",
        result: "Verified.",
        status: "completed",
        startedAt: started,
        completedAt: completed,
        updatedAt: completed,
      },
    ],
  });
}

function setup(name: string) {
  const thread = threadWithHistory(name, 0);
  const ref = { environmentId: ENVIRONMENT_ID, threadId: thread.id };
  useComposerDraftStore.getState().setPrompt(ref, "");
  const environment = installFakeEnvironment([thread], { providers: presetProviders });
  const state = {
    workingReads: 0,
    primeReady: false,
    primeReads: 0,
    enabled: true,
    cardWrite: false,
    conflict: false,
    mixedTimeline: false,
    extraCard: false,
    writes: [] as TraceReviewSave[],
    pending: null as Promise<Response> | null,
  };
  const summary = {
    id: "row-1",
    trace_id: "quote-1",
    split: "train",
    competency: "quote",
    action: "ask",
    conflict: null,
    as_of: null,
    snippet: "Vendor said 3 weeks",
    overlay: null,
    reviewRevision: null,
  };
  const resolution = {
    status: "ready",
    active: "procurement",
    sources: [
      { name: "procurement", sourceId: "a".repeat(32), status: "ready", primeRunId: "run_test" },
    ],
    diagnostic: null,
  };
  const list = {
    items: [
      summary,
      { ...summary, id: "row-2", trace_id: "quote-2" },
      { ...summary, id: "answer", trace_id: "training-1", snippet: "", answerOnly: true },
    ],
    nextCursor: null,
    diagnostic: null,
  };
  const detail = {
    summary,
    observations: [{ quote: "Vendor said 3 weeks" }],
    decision: "Confirm lead time?",
    outcome: null,
    metadata: { outcome: "POST-CUTOFF-SECRET" },
    provenance: { file: "train.jsonl" },
  };
  const secondDetail = {
    summary: { ...summary, id: "row-2", trace_id: "quote-2" },
    observations: "Second prompt",
    decision: {
      action: "ask_vendor",
      conflicting_fields: ["lead_time"],
      verbatim_quotes: ["Three weeks"],
      draft_body: "Please confirm",
    },
    outcome: null,
    metadata: { outcome: "SECOND-OUTCOME" },
    provenance: null,
  };
  const thirdSummary = { ...summary, id: "row-3", trace_id: "quote-3" };
  const thirdDetail = {
    summary: thirdSummary,
    observations: "Third prompt",
    decision: null,
    outcome: null,
    metadata: null,
    provenance: null,
  };
  const threeCards = {
    items: [summary, { ...summary, id: "row-2", trace_id: "quote-2" }, thirdSummary],
    nextCursor: null,
    diagnostic: null,
  };
  const mixedMessages = [
    { role: "user", timestamp: "2026-12-01T10:00:00Z", content: "PRE-CUTOFF-EVIDENCE" },
    { role: "assistant", timestamp: "2026-12-01T11:00:00Z", content: "MIXED-TIMELINE-OUTCOME" },
    { role: "user", content: "UNVERIFIED-MESSAGE" },
  ];
  const mixed = {
    overlay: null,
    reviewRevision: null,
    summary: {
      ...summary,
      id: "row-mixed",
      trace_id: "mixed-timeline",
      as_of: "2026-12-01T10:00:00Z",
      snippet: JSON.stringify(mixedMessages.slice(0, 1)),
    },
    observations: mixedMessages.slice(0, 1),
    outcome: { messages: mixedMessages.slice(1) },
    decision: null,
    metadata: null,
    provenance: null,
  };
  const mixedDetail = mixed;
  const mixedList = { items: [mixed.summary], nextCursor: null, diagnostic: null };
  const prime = {
    primeConfigured: true,
    items: [{ runId: "run_test", models: ["synthetic-model"], traceCount: 1, asOf: null }],
    nextCursor: null,
    diagnostic: null,
  };
  const remote = {
    primeConfigured: true,
    items: [{ ...summary, trace_id: "remote-id", snippet: "synthetic-task" }],
    nextCursor: null,
    diagnostic: null,
  };

  const transport = serveExtensions(({ pathname }, request) => {
    if (pathname.endsWith("/gates"))
      return (
        state.pending ??
        Response.json({ tracesSurfaceEnabled: state.enabled, promptModifiersEnabled: true })
      );
    if (pathname.endsWith("/capabilities"))
      return Response.json({
        tracesEnabled: true,
        workingRead: true,
        version: 1,
        primeConfigured: state.primeReady,
        cardWrite: state.cardWrite,
      });
    if (pathname.endsWith("/resolve")) {
      state.workingReads++;
      return Response.json(resolution);
    }
    if (pathname.endsWith("/prime/runs")) {
      state.primeReads++;
      return Response.json(prime);
    }
    if (pathname.endsWith("/prime/runs/run_test/traces")) return Response.json(remote);
    if (pathname.endsWith("/traces"))
      return Response.json(state.mixedTimeline ? mixedList : state.extraCard ? threeCards : list);
    if (pathname.includes("/traces/sources/")) {
      const row = pathname.endsWith("/row-mixed")
        ? mixedDetail
        : pathname.endsWith("/row-3")
          ? thirdDetail
          : pathname.endsWith("/row-2")
            ? secondDetail
            : detail;
      return Response.json({ ...row, overlay: null, reviewRevision: null });
    }
    if (pathname.endsWith("/local/review"))
      return request.json().then((input: TraceReviewSave) => {
        state.writes.push(input);
        const reviewRevision = String(state.writes.length).padStart(64, "0");
        const overlay = {
          status: state.conflict ? "revise" : input.status,
          notes: state.conflict ? "Latest reviewer notes" : (input.notes ?? ""),
          editedDecision: input.editedDecision ?? null,
          revisionPrompt: input.revisionPrompt ?? "",
          updatedAt: "2026-12-11T00:00:00Z",
        };
        return state.conflict
          ? Response.json(
              {
                _tag: "TraceReviewConflict",
                currentRevision: reviewRevision,
                currentOverlay: overlay,
              },
              { status: 409 },
            )
          : Response.json({ reviewRevision, overlay });
      });
    return undefined;
  });
  return {
    ref,
    state,
    [Symbol.dispose]() {
      transport.mockRestore();
      environment[Symbol.dispose]();
    },
  };
}

function panelProps(ref: ReturnType<typeof setup>["ref"]): RightPanelTabsProps {
  const noop = () => {};
  return {
    mode: "inline",
    open: true,
    keybindings: DEFAULT_RESOLVED_KEYBINDINGS,
    getShortcutContext: () => ({
      terminalFocus: false,
      terminalOpen: false,
      previewFocus: false,
      previewOpen: false,
      isWeb: true,
      isDesktop: false,
    }),
    surfaces: [],
    environmentId: ref.environmentId,
    activeSurfaceId: null,
    pendingSurfaceIds: new Set(),
    previewSessions: {},
    desktopByTabId: {},
    terminalLabelsById: new Map(),
    onActivate: noop,
    onCloseSurface: noop,
    onCloseSelectedSurfaces: noop,
    onCloseOtherSurfaces: noop,
    onCloseSurfacesToRight: noop,
    onCloseAllSurfaces: noop,
    onCopyFilePath: noop,
    onAddBrowser: noop,
    onAddBrowserInProfile: noop,
    onAddTerminal: noop,
    onAddDiff: noop,
    onAddFiles: noop,
    onAddPullRequest: noop,
    onAddPullRequests: noop,
    onAddDevice: noop,
    onAddTraces: () => openTraces(ref),
    browserAvailable: false,
    terminalAvailable: false,
    diffAvailable: false,
    filesAvailable: false,
    pullRequestAvailable: false,
    pullRequestsAvailable: false,
    deviceAvailable: false,
    children: null,
  };
}

it("keeps native discovery independent of working pointers and opens a read-only trace inspector", async () => {
  using fixture = setup("native-inspector");
  const { ref, state } = fixture;

  await using screen = await render(<TracesSurface threadRef={ref} />);
  await expect.element(screen.getByText("No orchestration records yet.")).toBeVisible();
  expect(state.workingReads).toBe(0);
  await screen.getByRole("tab", { name: "Working & Prime Traces" }).click();
  await expect.element(screen.getByText("Answer only. This record has no prompt.")).toBeVisible();
  await screen.getByRole("button", { name: /quote-1/ }).click();
  await expect.element(screen.getByText("Confirm lead time?")).toBeVisible();
  await expect.element(screen.getByText("Read-only mode. Card writes are disabled.")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Approve (a)" })).toBeDisabled();
  await userEvent.keyboard("arx");
  expect(state.writes).toEqual([]);
  expect(
    screen
      .getByRole("link", { name: "Open linked run in Prime Traces" })
      .element()
      .getAttribute("href"),
  ).toContain("/dashboard/training/viewer/run_test/traces");
  await screen.getByRole("button", { name: "Prime Traces", exact: true }).click();
  await expect.element(screen.getByText(/Configure Prime on the server/)).toBeVisible();
  expect(state.primeReads).toBe(0);
  state.primeReady = true;
  await screen.getByRole("button", { name: "Working datasets" }).click();
  await screen.getByRole("button", { name: "Prime Traces", exact: true }).click();
  await screen.getByRole("button", { name: "View traces" }).click();
  await expect.element(screen.getByText("synthetic-task")).toBeVisible();
  expect(
    screen.getByRole("link", { name: "Open in Prime Traces" }).element().getAttribute("href"),
  ).toBe("https://app.primeintellect.ai/dashboard/training/viewer/run_test/traces");
  expect(state.writes).toEqual([]);
});

it("reviews cards blind, stages a draft, navigates with scoped shortcuts and reloads conflicts", async () => {
  using fixture = setup("blind-review");
  const { ref, state } = fixture;
  state.enabled = true;
  state.cardWrite = true;
  state.conflict = false;
  state.writes = [];
  await using screen = await render(<TracesSurface threadRef={ref} />);
  await screen.getByRole("tab", { name: "Working & Prime Traces" }).click();
  await screen.getByRole("button", { name: /quote-1/ }).click();
  await expect.element(screen.getByText(/POST-CUTOFF-SECRET/)).not.toBeVisible();
  await screen.getByText("Reveal post-cutoff outcome").click();
  await expect.element(screen.getByText(/POST-CUTOFF-SECRET/)).toBeVisible();
  const notes = screen.getByRole("textbox", { name: "Review notes" });
  await notes.fill("Clarify quantity");
  await userEvent.keyboard("arxjk");
  expect(state.writes).toEqual([]);
  await expect
    .element(screen.getByRole("button", { name: /quote-1/ }))
    .toHaveAttribute("aria-pressed", "true");
  await notes.fill("Clarify quantity");
  await screen.getByRole("textbox", { name: "Decision override (JSON)" }).fill("{bad");
  await expect.element(screen.getByRole("button", { name: "Approve (a)" })).toBeDisabled();
  await screen
    .getByRole("textbox", { name: "Decision override (JSON)" })
    .fill('{"action":"ask_vendor"}');
  await screen.getByRole("button", { name: "Stage revision prompt" }).click();
  expect(
    useComposerDraftStore.getState().draftsByThreadKey[composerTargetKey(ref)]?.prompt,
  ).toContain("Revise card quote-1");
  expect(state.writes).toHaveLength(0);
  screen.getByRole("region", { name: "Local card editor" }).element().focus();
  await userEvent.keyboard("a");
  await expect.element(screen.getByText("1 / 3 reviewed on this page")).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: /quote-1/ }).getByText("Approved"))
    .toBeVisible();
  expect(state.writes[0]).toMatchObject({
    status: "approved",
    notes: "Clarify quantity",
    editedDecision: { action: "ask_vendor" },
    expectedRevision: null,
  });
  await userEvent.keyboard("j");
  await expect.element(screen.getByText("Second prompt")).toBeVisible();
  await expect.element(screen.getByText(/SECOND-OUTCOME/)).not.toBeVisible();
  state.conflict = true;
  await userEvent.keyboard("r");
  await expect
    .element(screen.getByText("This card changed. Reload the latest saved overlay before saving."))
    .toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Approve (a)" })).toBeDisabled();
  await screen.getByRole("button", { name: "Reload saved overlay" }).click();
  await expect.element(notes).toHaveValue("Latest reviewer notes");
  state.conflict = false;
  screen.getByRole("region", { name: "Local card editor" }).element().focus();
  await userEvent.keyboard("x");
  await expect
    .element(screen.getByRole("button", { name: /quote-2/ }).getByText("Rejected"))
    .toBeVisible();
  expect(state.writes.at(-1)?.expectedRevision).toBe(String(2).padStart(64, "0"));
  await userEvent.keyboard("k");
  await expect
    .element(screen.getByRole("textbox", { name: "Review notes" }))
    .toHaveValue("Clarify quantity");
  await screen.getByRole("combobox", { name: "Review status" }).selectOptions("rejected");
  await expect.element(screen.getByRole("button", { name: /quote-1/ })).not.toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: /quote-2/ })).toBeVisible();
  state.cardWrite = false;
});

it("keeps mixed-timeline outcomes out of the snippet and blind editor until Reveal", async () => {
  using fixture = setup("blind-timeline");
  const { ref, state } = fixture;
  state.mixedTimeline = true;
  await using screen = await render(<TracesSurface threadRef={ref} />);
  await screen.getByRole("tab", { name: "Working & Prime Traces" }).click();
  const row = screen.getByRole("button", { name: /mixed-timeline/ });
  await expect.element(row).toBeVisible();
  expect(row.element().textContent).toContain("PRE-CUTOFF-EVIDENCE");
  expect(row.element().textContent).not.toMatch(/MIXED-TIMELINE-OUTCOME|UNVERIFIED-MESSAGE/);
  await row.click();
  const editor = screen.getByRole("region", { name: "Local card editor" });
  await expect.element(editor.getByText(/PRE-CUTOFF-EVIDENCE/)).toBeVisible();
  await expect.element(editor.getByText(/MIXED-TIMELINE-OUTCOME/)).not.toBeVisible();
  await expect.element(editor.getByText(/UNVERIFIED-MESSAGE/)).not.toBeVisible();
  await screen.getByText("Reveal post-cutoff outcome").click();
  await expect.element(editor.getByText(/MIXED-TIMELINE-OUTCOME/)).toBeVisible();
  await expect.element(editor.getByText(/UNVERIFIED-MESSAGE/)).toBeVisible();
  expect(row.element().textContent).not.toContain("MIXED-TIMELINE-OUTCOME");
});

it("preserves unsent drafts until Append or Replace is explicitly chosen and never sends", async () => {
  using fixture = setup("unsent-draft");
  const { ref, state } = fixture;
  useComposerDraftStore.getState().setPrompt(ref, "My unsent work");
  await using screen = await render(<TracesSurface threadRef={ref} />);
  await screen.getByRole("tab", { name: "Working & Prime Traces" }).click();
  await screen.getByRole("button", { name: /quote-1/ }).click();
  await screen.getByRole("button", { name: "Stage revision prompt" }).click();
  expect(useComposerDraftStore.getState().getComposerDraft(ref)?.prompt).toBe("My unsent work");
  await screen.getByRole("button", { name: "Cancel", exact: true }).click();
  expect(useComposerDraftStore.getState().getComposerDraft(ref)?.prompt).toBe("My unsent work");
  await screen.getByRole("button", { name: "Stage revision prompt" }).click();
  useComposerDraftStore.getState().setPrompt(ref, "My newer unsent work");
  await screen.getByRole("button", { name: "Append to draft", exact: true }).click();
  expect(useComposerDraftStore.getState().getComposerDraft(ref)?.prompt).toMatch(
    /^My newer unsent work\n\nRevise card quote-1/,
  );
  await screen.getByRole("button", { name: "Stage revision prompt" }).click();
  await screen.getByRole("button", { name: "Replace draft", exact: true }).click();
  expect(useComposerDraftStore.getState().getComposerDraft(ref)?.prompt).toMatch(
    /^Revise card quote-1/,
  );
  useComposerDraftStore.getState().setPrompt(ref, "  \n ");
  await screen.getByRole("button", { name: "Stage revision prompt" }).click();
  await expect
    .element(screen.getByRole("button", { name: "Append to draft" }))
    .not.toBeInTheDocument();
  expect(useComposerDraftStore.getState().getComposerDraft(ref)?.prompt).toMatch(
    /^Revise card quote-1/,
  );
  expect(state.writes).toEqual([]);
});

it("advances after approval leaves Pending, preserving next/previous navigation and empty state", async () => {
  using fixture = setup("pending-navigation");
  const { ref, state } = fixture;
  state.cardWrite = true;
  state.extraCard = true;
  await using screen = await render(<TracesSurface threadRef={ref} />);
  await screen.getByRole("tab", { name: "Working & Prime Traces" }).click();
  await screen.getByRole("combobox", { name: "Review status" }).selectOptions("pending");
  await screen.getByRole("button", { name: /quote-1/ }).click();
  await screen.getByRole("button", { name: "Approve (a)" }).click();
  await expect.element(screen.getByRole("button", { name: /quote-1/ })).not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("button", { name: /quote-2/ }))
    .toHaveAttribute("aria-pressed", "true");
  await expect.element(screen.getByRole("button", { name: "Next (j)" })).toBeEnabled();
  await userEvent.keyboard("j");
  await expect.element(screen.getByText("Third prompt")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Previous (k)" })).toBeEnabled();
  await screen.getByRole("button", { name: "Approve (a)" }).click();
  await expect.element(screen.getByText("Second prompt")).toBeVisible();
  await screen.getByRole("button", { name: "Approve (a)" }).click();
  await expect.element(screen.getByText("No traces in this page.")).toBeVisible();
  await expect
    .element(screen.getByRole("region", { name: "Local card editor" }))
    .not.toBeInTheDocument();
  expect(state.writes.map((write) => write.cardId)).toEqual(["row-1", "row-3", "row-2"]);
});

it("opens the same singleton from the empty launcher and populated plus menu", async () => {
  using fixture = setup("singleton");
  const { ref } = fixture;
  recordTracesGate(ref.environmentId, true);
  useRightPanelStore.setState({ byThreadKey: {} });
  const props = panelProps(ref);
  await using screen = await render(<RightPanelTabs {...props} />);
  await userEvent.keyboard("r");
  expect(useRightPanelStore.getState().byThreadKey).toMatchObject({
    [Object.keys(useRightPanelStore.getState().byThreadKey)[0]!]: {
      surfaces: [{ id: "traces", kind: "traces" }],
      activeSurfaceId: "traces",
    },
  });
  await screen.rerender(
    <RightPanelTabs
      {...props}
      surfaces={[{ id: "traces", kind: "traces" }]}
      activeSurfaceId="traces"
    />,
  );
  await screen.getByRole("button", { name: "Add panel surface" }).click();
  await page.getByRole("menuitem", { name: /Traces/ }).click();
  expect(Object.values(useRightPanelStore.getState().byThreadKey)[0]!.surfaces).toEqual([
    { id: "traces", kind: "traces" },
  ]);
  const icon = screen.container.querySelector('svg[viewBox="0 0 24 24"][stroke-width="1.75"]');
  expect(icon?.getAttribute("viewBox")).toBe("0 0 24 24");
  expect(icon?.getAttribute("stroke-width")).toBe("1.75");
});

it("drops a persisted surface when its server disables the extension", async () => {
  using fixture = setup("server-disabled");
  const { ref, state } = fixture;
  recordTracesGate(ref.environmentId, true);
  state.enabled = false;
  useRightPanelStore.setState({ byThreadKey: {} });
  openTraces(ref);
  await using screen = await render(<TracesSurface threadRef={ref} />);
  await vi.waitFor(() =>
    expect(
      Object.values(useRightPanelStore.getState().byThreadKey).flatMap((thread) => thread.surfaces),
    ).toEqual([]),
  );
  expect(screen.container.textContent).toBe("");
  state.enabled = true;
});

it("retains a mounted cold Traces tab until an authoritative response and renders after enable", async () => {
  using fixture = setup("cold-restore");
  const { ref, state } = fixture;
  const cold = Promise.withResolvers<Response>();
  state.pending = cold.promise;
  state.enabled = false;
  const key = scopedThreadKey(ref);
  useRightPanelStore.setState({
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
  });
  await using screen = await render(<TracesSurface threadRef={ref} />);
  expect(useRightPanelStore.getState().byThreadKey[key]?.activeSurfaceId).toBe("traces");
  state.enabled = true;
  state.pending = null;
  cold.resolve(Response.json({ tracesSurfaceEnabled: true, promptModifiersEnabled: true }));
  await readForkExtensionGates(ref.environmentId);
  await expect.element(screen.getByText("No orchestration records yet.")).toBeVisible();
  expect(useRightPanelStore.getState().byThreadKey[key]?.activeSurfaceId).toBe("traces");
  state.enabled = false;
  await readForkExtensionGates(ref.environmentId);
  await vi.waitFor(() =>
    expect(useRightPanelStore.getState().byThreadKey[key]?.activeSurfaceId).toBe("diff"),
  );
  state.enabled = true;
});

it("shows an explicit empty-state prompt on an unsent draft without reading working traces", async () => {
  using fixture = setup("empty-draft");
  const { state } = fixture;
  const draftId = "draft-traces-empty" as never;
  const draftRef = {
    environmentId: ENVIRONMENT_ID,
    threadId: ThreadId.make("draft-thread-id"),
  };
  useComposerDraftStore.setState((prev) => ({
    ...prev,
    draftThreadsByThreadKey: {
      ...prev.draftThreadsByThreadKey,
      [draftId]: {
        environmentId: draftRef.environmentId,
        threadId: draftRef.threadId,
        projectId: "proj-1" as never,
        createdAt: "2026-12-11T00:00:00.000Z",
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        envMode: "local",
      },
    },
  }));
  await using screen = await render(<TracesSurface threadRef={draftRef} />);
  await expect.element(screen.getByText("Open a thread to display traces.")).toBeVisible();
  expect(state.workingReads).toBe(0);
});

it("renders human-readable run prompts, friendly dates, model names with icons, and reviewer tags", async () => {
  using fixture = setup("run-presentation");
  await using screen = await render(
    <NativeTracesView
      rows={nativeRows(fixture.ref.threadId)}
      providers={presetProviders}
      connected
      onOpen={() => {}}
    />,
  );
  await expect.element(screen.getByText("Create a quick multiple-choice quiz")).toBeVisible();
  await expect.element(screen.getByText("Reviewer verify quiz answers")).toBeVisible();
  await expect.element(screen.getByText("reviewer", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("T3 managed", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("Friday, December 11th, 2026").first()).toBeVisible();
  expect(screen.container.textContent).not.toContain("run:thread:");
  expect(screen.container.textContent).not.toContain("Not reported");
  expect(screen.container.textContent).not.toContain("app_owned");
  expect(screen.container.textContent).toContain("xHigh");
});
