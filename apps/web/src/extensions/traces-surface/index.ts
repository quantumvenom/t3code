import { msg } from "gt-react";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useRightPanelStore } from "../../rightPanelStore";
import { tracesSurfaceEnabled } from "../forkExtensions";
import { TracesIcon } from "./TracesIcon";

export type TracesSurfaceTab = { id: "traces"; kind: "traces" };

export function openTraces(threadRef: ScopedThreadRef) {
  if (tracesSurfaceEnabled) useRightPanelStore.getState().open(threadRef, "traces");
}

export function tracesLauncherActions(
  onClick: (() => void) | undefined,
  enabled = tracesSurfaceEnabled,
) {
  return enabled && onClick
    ? [
        {
          label: msg("Traces"),
          icon: TracesIcon,
          shortcut: "R",
          available: true,
          disabledReason: "",
          onClick,
        },
      ]
    : [];
}
