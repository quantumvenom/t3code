import {
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import type { LimitPresentations } from "@t3tools/shared/usageLimits";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { render } from "../../../test/render";
import { SharedTooltipProvider } from "../ui/shared-tooltip";
import { Sidebar, SidebarFooter, SidebarProvider, useSidebar } from "../ui/sidebar";
import { SidebarProviderUsageRings } from "./SidebarProviderUsageRings";

const state = vi.hoisted(() => ({ presentations: new Map() as LimitPresentations }));
vi.mock("@effect/atom-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@effect/atom-react")>()),
  useAtomValue: () => state.presentations,
}));
vi.mock("../../state/presentation", () => ({
  environmentPresentations: { presentationsWithProvidersAtom: {} },
}));
vi.mock("../../hooks/useNowMinute", () => ({ useNowMinute: () => "2026-10-25T16:00" }));
vi.mock("../../hooks/useSettings", () => ({ useClientSettings: () => 0 }));

function setup() {
  const checkedAt = "2026-10-25T16:00:00.000Z";
  const claude: ServerProvider = {
    instanceId: ProviderInstanceId.make("claude"),
    driver: ProviderDriverKind.make("claudeAgent"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt,
    models: [],
    slashCommands: [],
    skills: [],
    usageLimits: {
      checkedAt,
      windows: [
        { id: "five_hour", label: "Session", kind: "session", usedPercent: 45 },
        {
          id: "seven_day",
          label: "Weekly",
          kind: "weekly",
          usedPercent: 28,
          resetsAt: "2026-10-29T16:00:00.000Z",
        },
      ],
    },
  };
  const codex: ServerProvider = {
    ...claude,
    instanceId: ProviderInstanceId.make("codex"),
    driver: ProviderDriverKind.make("codex"),
    usageLimits: {
      checkedAt,
      windows: [{ id: "secondary", label: "Weekly", kind: "weekly", usedPercent: 100 }],
    },
  };
  state.presentations = new Map([
    [
      EnvironmentId.make("desk"),
      { entry: { target: { label: "Desk" } }, serverConfig: { providers: [codex, claude] } },
    ],
  ]);
}

it("shows the provider rings in order with remaining quota and accessible tooltips", async () => {
  setup();
  await using screen = await render(
    <SidebarProvider>
      <SharedTooltipProvider>
        <SidebarProviderUsageRings />
      </SharedTooltipProvider>
    </SidebarProvider>,
  );

  const [claude, openAI, antigravity] = screen.container.querySelectorAll("button");
  expect([claude, openAI, antigravity].map((button) => button?.getAttribute("aria-label"))).toEqual(
    [
      "Claude. 72% left. 4 days until reset",
      "OpenAI. 0% left. Reset time unavailable",
      "Antigravity. No usage limits reported",
    ],
  );
  expect(
    [claude, openAI, antigravity].map((button) => button?.querySelectorAll("svg").length),
  ).toEqual([2, 2, 2]);
  const arc = claude?.querySelector("circle[pathLength]");
  expect(arc?.getAttribute("pathLength")).toBe("100");
  expect(arc?.getAttribute("stroke-dasharray")).toBe("72 100");
  expect(openAI?.querySelectorAll("circle")).toHaveLength(1);
  expect(openAI?.querySelector("circle")?.getAttribute("stroke-dasharray")).toBeNull();
  expect(antigravity?.querySelectorAll("circle")).toHaveLength(1);
  expect(antigravity?.querySelector("circle")?.getAttribute("stroke-dasharray")).toBe("2.5 2.5");

  await userEvent.tab();
  await expect.element(page.getByText("72% left", { exact: true })).toBeVisible();
  await expect.element(page.getByText("4 days until reset", { exact: true })).toBeVisible();
  await expect.element(page.getByText("Session: 55% left", { exact: true })).toBeVisible();

  await userEvent.hover(screen.getByRole("button", { name: /^Antigravity/ }));
  await expect.element(page.getByText("Antigravity", { exact: true })).toBeVisible();
  await expect.element(page.getByText("No usage limits reported", { exact: true })).toBeVisible();
});

async function setViewport(width: number, height: number) {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(width, height);
  return { [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height) };
}

it("keeps all three rings inside the collapsed icon rail", async () => {
  setup();
  await using _viewport = await setViewport(1280, 800);
  await using screen = await render(
    <SidebarProvider defaultOpen={false}>
      <Sidebar collapsible="icon">
        <SidebarFooter>
          <SidebarProviderUsageRings />
        </SidebarFooter>
      </Sidebar>
    </SidebarProvider>,
  );

  const buttons = screen.getByRole("button", { name: /^(Claude|OpenAI|Antigravity)/ });
  await expect.element(buttons.last()).toBeVisible();
  const bounds = buttons.elements().map((button) => button.getBoundingClientRect());
  expect(bounds.map(({ x }) => x)).toEqual([bounds[0]?.x, bounds[0]?.x, bounds[0]?.x]);
  const [claude, openAI, antigravity] = bounds;
  expect(claude!.bottom).toBeLessThanOrEqual(openAI!.top);
  expect(openAI!.bottom).toBeLessThanOrEqual(antigravity!.top);
});

function MobileSidebar() {
  const { openMobile, setOpenMobile } = useSidebar();
  return openMobile ? (
    <SidebarProviderUsageRings />
  ) : (
    <button type="button" onClick={() => setOpenMobile(true)}>
      Open sidebar
    </button>
  );
}

it("opens Usage and closes the mobile sidebar when a ring is clicked", async () => {
  setup();
  await using _viewport = await setViewport(390, 844);
  await using screen = await render(
    <SidebarProvider>
      <SharedTooltipProvider>
        <MobileSidebar />
      </SharedTooltipProvider>
    </SidebarProvider>,
  );

  await userEvent.click(screen.getByRole("button", { name: "Open sidebar" }));
  await userEvent.click(screen.getByRole("button", { name: /^OpenAI/ }));
  await vi.waitFor(() => expect(screen.router?.state.location.pathname).toBe("/usage"));
  await expect.element(screen.getByRole("button", { name: "Open sidebar" })).toBeVisible();
});
