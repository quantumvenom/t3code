import "~/index.css";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@t3tools/shared/keybindings";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { RightPanelTabs, type RightPanelTabsProps } from "../../components/RightPanelTabs";
import { useRightPanelStore } from "../../rightPanelStore";
import TracesSurface from "./TracesSurface";
import { openTraces } from "./index";
import { recordTracesGate } from "../gateState";

const state = vi.hoisted(() => ({ workingReads: 0, enabled: true, resolved: true }));
vi.mock("../serverGates", () => ({
  useForkExtensionGates: () => ({
    resolved: state.resolved,
    tracesSurfaceEnabled: state.enabled,
    promptModifiersEnabled: true,
  }),
}));
vi.mock("../../state/threads", async () => {
  const { Atom, AsyncResult } = await import("effect/reactivity");
  const Option = await import("effect/Option");
  const family = Atom.make(AsyncResult.success({ threads: [], snapshotSequence: 0 }));
  return {
    environmentThreadShells: { threadShellAtom: () => Atom.make(null) },
    useEnvironmentThread: () => ({ data: Option.none(), status: "live" }),
    threadFamilies: { familyAtom: () => family },
  };
});
vi.mock("./workingTraces", async () => {
  const { Atom, AsyncResult } = await import("effect/reactivity");
  const summary = {
    id: "row-1",
    trace_id: "quote-1",
    split: "train",
    competency: "quote",
    action: "ask",
    conflict: null,
    as_of: null,
    snippet: "Vendor said 3 weeks",
  };
  const resolution = Atom.make(
    AsyncResult.success({
      status: "ready",
      active: "procurement",
      sources: [
        { name: "procurement", sourceId: "source", status: "ready", primeRunId: "run_test" },
      ],
      diagnostic: null,
    }),
  );
  const list = Atom.make(
    AsyncResult.success({ items: [summary], nextCursor: null, diagnostic: null }),
  );
  const detail = Atom.make(
    AsyncResult.success({
      summary,
      observations: [{ quote: "Vendor said 3 weeks" }],
      decision: "Confirm lead time?",
      metadata: { execution_status: "draft" },
      provenance: { file: "train.jsonl" },
    }),
  );
  const prime = Atom.make(
    AsyncResult.success({
      primeConfigured: false,
      items: [],
      nextCursor: null,
      diagnostic: "Set PRIME_API_KEY on the owning environment.",
    }),
  );
  return {
    resolutionQuery: () => {
      state.workingReads++;
      return resolution;
    },
    tracesQuery: () => list,
    traceDetailQuery: () => detail,
    primeRunsQuery: () => prime,
    primeTracesQuery: () => prime,
  };
});

const ref = { environmentId: EnvironmentId.make("local"), threadId: ThreadId.make("parent") };
function panelProps(): RightPanelTabsProps {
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
  state.workingReads = 0;
  state.enabled = true;
  await using screen = await render(<TracesSurface threadRef={ref} />);
  await expect.element(screen.getByText("No orchestration records yet.")).toBeVisible();
  expect(state.workingReads).toBe(0);
  await screen.getByRole("tab", { name: "Working & Prime Traces" }).click();
  await screen.getByRole("button", { name: /quote-1/ }).click();
  await expect.element(screen.getByText("Confirm lead time?")).toBeVisible();
  await expect
    .element(screen.getByText("Card Editor (read-only in Phase 1)").first())
    .toBeVisible();
  expect(
    screen
      .getByRole("link", { name: "Open linked run in Prime Traces" })
      .element()
      .getAttribute("href"),
  ).toContain("/dashboard/training/viewer/run_test/traces");
  await screen.getByRole("button", { name: "Prime Traces", exact: true }).click();
  await expect
    .element(screen.getByText("Set PRIME_API_KEY on the owning environment."))
    .toBeVisible();
});

it("opens the same singleton from the empty launcher and populated plus menu", async () => {
  recordTracesGate(ref.environmentId, true);
  useRightPanelStore.setState({ byThreadKey: {} });
  const props = panelProps();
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
  state.resolved = false;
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
  state.resolved = true;
  state.enabled = true;
  await screen.rerender(<TracesSurface threadRef={ref} />);
  await expect.element(screen.getByText("No orchestration records yet.")).toBeVisible();
  expect(useRightPanelStore.getState().byThreadKey[key]?.activeSurfaceId).toBe("traces");
  state.enabled = false;
  await screen.rerender(<TracesSurface threadRef={ref} />);
  await vi.waitFor(() =>
    expect(useRightPanelStore.getState().byThreadKey[key]?.activeSurfaceId).toBe("diff"),
  );
  state.enabled = true;
});
