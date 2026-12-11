import { tracesSurfaceEnabled } from "./forkExtensions";
import { parseScopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ThreadRightPanelState } from "../rightPanelStore";

const environments = new Map<string, boolean>();
const listeners = new Set<() => void>();
export const recordTracesGate = (environmentId: string, enabled: boolean) => {
  if (environments.get(environmentId) === enabled) return;
  environments.set(environmentId, enabled);
  for (const listener of listeners) listener();
};
export const tracesAllowed = (environmentId?: string) =>
  tracesSurfaceEnabled && !!environmentId && environments.get(environmentId) === true;

type Panel = {
  readonly surfaces: ReadonlyArray<{ readonly id: string; readonly kind: string }>;
  readonly activeSurfaceId: string | null;
  readonly isOpen: boolean;
};
const filtered = new WeakMap<Panel, Panel>();
export function filterTracesPanel<T extends Panel>(panel: T, environmentId?: string): T {
  if (
    (tracesSurfaceEnabled && (!environmentId || environments.get(environmentId) !== false)) ||
    !panel.surfaces.some((surface) => surface.kind === "traces")
  )
    return panel;
  const cached = filtered.get(panel);
  if (cached) return cached as T;
  const surfaces = panel.surfaces.filter((surface) => surface.kind !== "traces");
  const result = {
    ...panel,
    surfaces,
    isOpen: panel.isOpen && surfaces.length > 0,
    activeSurfaceId: surfaces.some((surface) => surface.id === panel.activeSurfaceId)
      ? panel.activeSurfaceId
      : (surfaces[0]?.id ?? null),
  };
  filtered.set(panel, result);
  return result as T;
}

type Panels = Record<string, ThreadRightPanelState>;
export function bindTracesPanelGates(store: {
  setState: (update: (state: { byThreadKey: Panels }) => { byThreadKey: Panels }) => void;
}) {
  listeners.add(() =>
    store.setState((state) => {
      const byThreadKey = filterPanels(state.byThreadKey);
      return byThreadKey === state.byThreadKey ? state : { byThreadKey };
    }),
  );
}

function filterPanels(panels: Panels) {
  const entries = Object.entries(panels).map(
    ([key, panel]) =>
      [key, filterTracesPanel(panel, parseScopedThreadKey(key)?.environmentId)] as const,
  );
  return entries.every(([key, panel]) => panels[key] === panel)
    ? panels
    : Object.fromEntries(entries);
}
export function mergeTracesPanels<T extends { byThreadKey: Panels }>(
  persisted: unknown,
  current: T,
): T {
  const merged = { ...current, ...(persisted as Partial<T>) };
  return { ...merged, byThreadKey: filterPanels(merged.byThreadKey) };
}

export function migrateTracesSurface(environmentId?: string) {
  return filterTracesPanel(
    {
      surfaces: [{ id: "traces" as const, kind: "traces" as const }],
      activeSurfaceId: "traces",
      isOpen: true,
    },
    environmentId,
  ).surfaces;
}
