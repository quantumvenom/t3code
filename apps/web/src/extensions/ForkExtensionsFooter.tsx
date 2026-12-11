import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { T, useGT } from "gt-react";
import { useShownThreadRouteTarget } from "../hooks/useShownThreadRouteTarget";
import { useComposerDraftStore } from "../composerDraftStore";
import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";
import { primaryServerKeybindingsAtom } from "../state/server";
import { shortcutLabelForCommand } from "../keybindings";
import { Popover, PopoverPopup, PopoverTrigger } from "../components/ui/popover";
import { SidebarMenuButton, SidebarMenuItem } from "../components/ui/sidebar";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { tracesSurfaceEnabled, promptModifiersEnabled } from "./forkExtensions";
import { openTraces } from "./traces-surface";
import { TracesIcon } from "./traces-surface/TracesIcon";
import { RunPresetsControl } from "./prompt-modifiers/RunPresetsControl";
import { useForkExtensionGates } from "./serverGates";

// Persistent-substrate UI stability principle: never hide or pop icons into/out of a
// persistent chrome bar (the home sidebar footer) based on whether a thread has been
// started elsewhere. Keep enabled icons spatially fixed and display an explicit empty
// state ("Open a thread to display traces.") when no saved thread is open yet.
export function ForkExtensionsFooter() {
  if (!tracesSurfaceEnabled && !promptModifiersEnabled) return null;
  return <EnabledFooter />;
}

function EnabledFooter() {
  const gt = useGT();
  const { shownTarget } = useShownThreadRouteTarget();
  const draftSession = useComposerDraftStore((state) =>
    shownTarget?.kind === "draft" ? state.getDraftSession(shownTarget.draftId) : null,
  );
  const primaryEnvironmentId = useAtomValue(primaryEnvironmentIdAtom);
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const shortcut = shortcutLabelForCommand(keybindings, "traces.open");
  const label = shortcut ? gt`Traces (${{ shortcut }})` : gt`Traces`;
  const environmentId =
    shownTarget?.kind === "server"
      ? shownTarget.threadRef.environmentId
      : (draftSession?.environmentId ?? primaryEnvironmentId);
  const threadRef =
    shownTarget?.kind === "server"
      ? shownTarget.threadRef
      : draftSession
        ? scopeThreadRef(draftSession.environmentId, draftSession.threadId)
        : null;
  const target = shownTarget?.kind === "server" ? shownTarget.threadRef : shownTarget?.draftId;
  const gates = useForkExtensionGates(environmentId ?? null);
  return (
    <>
      {gates.tracesSurfaceEnabled && (
        <SidebarMenuItem className="shrink-0">
          {threadRef ? (
            <SharedTooltipTrigger
              label={label}
              render={
                <SidebarMenuButton
                  size="icon"
                  aria-label={label}
                  onClick={() => openTraces(threadRef)}
                >
                  <TracesIcon className="size-4" />
                </SidebarMenuButton>
              }
            />
          ) : (
            <Popover>
              <PopoverTrigger
                render={
                  <SidebarMenuButton size="icon" aria-label={label}>
                    <TracesIcon className="size-4" />
                  </SidebarMenuButton>
                }
              />
              <PopoverPopup side="top" align="start" className="w-64">
                <p className="text-xs text-muted-foreground" role="status">
                  <T>Open a thread to display traces.</T>
                </p>
              </PopoverPopup>
            </Popover>
          )}
        </SidebarMenuItem>
      )}
      {promptModifiersEnabled && gates.promptModifiersEnabled && environmentId && target && (
        <RunPresetsControl environmentId={environmentId} target={target} />
      )}
    </>
  );
}
